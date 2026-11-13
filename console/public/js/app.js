// Console client: one store, a router, polling and in-place rendering. No framework, no build step.
import { morphInto, esc } from './dom.js';
import { ICONS, statusIcon, duration, GATE_COPY } from './ui.js';
import { renderOverview, renderRunsPage } from './views/overview.js';
import { renderSidebar, renderTopbar, renderRunPage, defaultView, RUN_VIEWS } from './views/run.js';
import { renderPanel, defaultForm } from './views/approvals.js';
import { feedEntries } from './views/feed.js';
import { wantedVotes } from './views/lab.js';

const store = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();
const remembered = (k, d) => {
  try {
    return store?.getItem(k) || d;
  } catch {
    return d;
  }
};
const remember = (k, v) => {
  try {
    store?.setItem(k, v);
  } catch {
    // private mode: keep it in memory only
  }
};

const S = {
  config: window.__CONSOLE__ || { product: 'Splitpath', publicShopUrl: '', shopUrl: '' },
  route: { name: 'overview' },
  view: null,
  runs: null,
  actionRequired: [],
  run: null,
  runRaw: '',
  runMissing: false,
  personas: null,
  votes: {},
  results: null,
  ui: {
    by: remembered('splitpath.by', 'owner'),
    newRun: { shop_url: '', category: '', country: 'RO', language: 'ro', price_positioning: 'mid', persona_count: 20, known_competitors: '', run_id: '', offline: false },
    newRunError: '',
    creating: false,
    briefOpen: false,
    feedFollow: true,
    feedSeen: {},
    railHidden: remembered('splitpath.rail', '') === 'hidden',
    navOpen: false,
    panel: null,
    panelError: '',
    submitting: false,
    forms: {},
    variantSel: null,
    labVariant: null,
    labRound: {},
    labPersona: null,
    patternsAll: false,
    logFilter: { step: '', variant: '', kind: '' },
    lightbox: null,
    file: null,
  },
};
window.__STATE__ = S; // handy when debugging in the browser console

const appEl = document.getElementById('app');
const overlayEl = document.getElementById('overlay-root');
const toastEl = document.getElementById('toast-root');

// ---------- routing ----------
function parseRoute() {
  const p = location.pathname.replace(/\/+$/, '') || '/';
  if (p === '/runs') return { name: 'runs' };
  const m = p.match(/^\/runs\/([^/]+)(?:\/([a-z]+))?$/);
  if (m) return { name: 'run', runId: decodeURIComponent(m[1]), view: m[2] || null };
  return { name: 'overview' };
}

function navigate(url, { replace = false } = {}) {
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  onRoute();
}

function onRoute() {
  const prev = S.route;
  S.route = parseRoute();
  S.ui.navOpen = false;
  const q = new URLSearchParams(location.search);
  if (S.route.name === 'run') {
    if (prev.runId !== S.route.runId) {
      S.run = null;
      S.runRaw = '';
      S.runMissing = false;
      S.results = null;
      S.ui.panel = null;
      S.ui.forms = {};
      S.ui.variantSel = null;
      S.ui.labVariant = null;
      S.ui.labPersona = null;
    }
    S.ui.pendingApproveParam = q.get('approve') || null;
    S.view = S.route.view || (S.run ? defaultView(S.run) : null);
    loadRun();
  } else {
    S.ui.panel = null;
  }
  window.scrollTo(0, 0);
  document.querySelector('.main')?.scrollTo?.(0, 0);
  render();
  loadRuns();
}

// ---------- data ----------
let runsBusy = false;
async function loadRuns() {
  if (runsBusy) return;
  runsBusy = true;
  try {
    const res = await fetch('/api/runs', { cache: 'no-store' });
    const data = await res.json();
    S.runs = data.runs;
    S.actionRequired = data.actionRequired || [];
    render();
  } catch {
    // keep the last good list
  } finally {
    runsBusy = false;
  }
}

let runBusy = false;
async function loadRun() {
  if (S.route.name !== 'run' || runBusy) return;
  const id = S.route.runId;
  runBusy = true;
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(id)}/state`, { cache: 'no-store' });
    if (S.route.runId !== id) return;
    if (res.status === 404) {
      S.runMissing = true;
      render();
      return;
    }
    const text = await res.text();
    if (text === S.runRaw) return;
    const first = !S.run || S.run.run_id !== id;
    S.runRaw = text;
    S.run = JSON.parse(text);
    S.runMissing = false;
    if (first) {
      S.ui.feedSeen[id] ??= feedEntries(S.run).length;
      if (!S.route.view) S.view = defaultView(S.run);
    }
    // The route's own view wins; otherwise follow the step that needs the user.
    if (!S.route.view && S.run.pendingGate && S.ui.lastGate !== `${id}:${S.run.pendingGate}`) S.view = defaultView(S.run);
    S.ui.lastGate = `${id}:${S.run.pendingGate}`;
    const want = S.ui.pendingApproveParam;
    if (want && S.run.pendingGate === want) {
      S.ui.pendingApproveParam = null;
      openGate(want);
    }
    if (S.ui.panel && !S.run.pendingGate && !S.ui.submitting && !S.run.approvals[S.ui.panel]) S.ui.panel = null;
    render();
    ensureLabData();
    if (needsResults()) loadResults();
  } catch {
    // network blip: try again on the next tick
  } finally {
    runBusy = false;
  }
}

function needsResults() {
  const run = S.run;
  if (!run || S.route.name !== 'run' || !run.approvals.golive?.approved) return false;
  return S.view === 'live' || S.ui.panel === 'winner' || run.stages.find((s) => s.key === 'live')?.state === 'running';
}
let resultsBusy = false;
async function loadResults() {
  if (resultsBusy || !S.run) return;
  resultsBusy = true;
  const id = S.run.run_id;
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(id)}/results`, { cache: 'no-store' });
    const data = await res.json();
    if (S.run?.run_id !== id) return;
    S.results = data;
    if (S.ui.panel === 'winner' && !S.ui.forms.winner?.touched) S.ui.forms.winner = { ...defaultForm(S.run, 'winner', data), touched: false };
    render();
  } catch {
    // ignore
  } finally {
    resultsBusy = false;
  }
}

async function ensureLabData() {
  const run = S.run;
  if (!run || S.view !== 'lab') return;
  if (!S.personas) {
    try {
      S.personas = await (await fetch('/api/personas')).json();
      render();
    } catch {
      S.personas = { segments: [], personas: [] };
    }
  }
  for (const p of wantedVotes(run, S)) {
    const f = run.files.find((x) => x.path === p);
    const sig = f ? `${f.size}:${f.mtime}` : 'missing';
    if (S.votes[p]?.sig === sig || S.votes[p]?.loading) continue;
    if (!f) {
      S.votes[p] = { sig, missing: true };
      continue;
    }
    S.votes[p] = { ...(S.votes[p] || {}), loading: true };
    try {
      const text = await (await fetch(`/runs/${encodeURIComponent(run.run_id)}/files/${p.split('/').map(encodeURIComponent).join('/')}`)).text();
      const rows = text
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      S.votes[p] = { sig, rows };
    } catch {
      S.votes[p] = { sig, missing: true };
    }
    render();
  }
}

// ---------- rendering ----------
let raf = 0;
function render() {
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    draw();
  });
}

function draw() {
  if (S.route.name === 'run' && S.run && !S.view) S.view = defaultView(S.run);
  const page =
    S.route.name === 'run'
      ? renderRunPage(S)
      : `<div class="workspace"><main class="main" id="main">${S.route.name === 'runs' ? renderRunsPage(S) : renderOverview(S)}</main></div>`;
  const feed = document.getElementById('feed');
  const feedCount = feed ? feed.children.length : -1;
  morphInto(
    appEl,
    `${renderSidebar(S)}<div class="frame${S.ui.navOpen ? ' nav-open' : ''}">${renderTopbar(S)}${page}</div>${S.ui.navOpen ? '<div class="scrim scrim--nav" data-action="toggle-nav"></div>' : ''}`,
  );
  morphInto(overlayEl, overlays());
  document.title = S.route.name === 'run' && S.run ? `${S.run.pendingGate ? '(1) ' : ''}${S.run.run_id} | ${S.config.product}` : S.config.product;
  document.body.classList.toggle('has-overlay', Boolean(S.ui.panel || S.ui.lightbox || S.ui.file));
  // Keep the newest event in view.
  const f2 = document.getElementById('feed');
  if (f2 && S.ui.feedFollow && (f2.children.length !== feedCount || f2.dataset.followed !== '1')) {
    programmaticScroll = true;
    f2.scrollTop = f2.scrollHeight;
    f2.dataset.followed = '1';
    requestAnimationFrame(() => (programmaticScroll = false));
  }
  tickElapsed();
}

function overlays() {
  let out = '';
  if (S.ui.panel && S.run) out += renderPanel(S.run, S);
  if (S.ui.file) out += fileViewer(S.ui.file);
  if (S.ui.lightbox) {
    out += `<div class="lightbox" role="dialog" aria-modal="true" aria-label="${esc(S.ui.lightbox.caption)}" data-action="close-lightbox">
      <button type="button" class="icon-btn icon-btn--light" data-action="close-lightbox" aria-label="Close">${ICONS.close}</button>
      <figure><img src="${esc(S.ui.lightbox.src)}" alt="${esc(S.ui.lightbox.caption)}"><figcaption>${esc(S.ui.lightbox.caption)}</figcaption></figure>
    </div>`;
  }
  return out;
}

function fileViewer(f) {
  const raw = `/runs/${encodeURIComponent(S.run?.run_id || '')}/files/${f.path.split('/').map(encodeURIComponent).join('/')}`;
  let body;
  if (f.image) body = `<img class="viewer__img" src="${esc(raw)}" alt="${esc(f.path)}">`;
  else if (f.loading) body = `<div class="loader-row pad">${statusIcon('running')}<span>Loading…</span></div>`;
  else body = `<pre class="code code--viewer" id="artifact-modal-body">${esc(f.text)}</pre>`;
  return `<div class="scrim" data-action="close-file"></div>
  <section class="modal" role="dialog" aria-modal="true" aria-labelledby="viewer-title" id="artifact-modal" open>
    <header class="modal__head"><h2 class="h3" id="viewer-title">${esc(f.path)}</h2>
      <div class="row-gap"><a class="btn btn--ghost btn--sm" href="${esc(raw)}" target="_blank" rel="noopener">Open raw${ICONS.external}</a>
      <button type="button" class="icon-btn" id="artifact-modal-close" data-action="close-file" aria-label="Close">${ICONS.close}</button></div></header>
    <div class="modal__body">${body}</div>
  </section>`;
}

function tickElapsed() {
  for (const el of document.querySelectorAll('[data-elapsed-from]')) {
    const from = new Date(el.dataset.elapsedFrom);
    const to = el.dataset.elapsedTo ? new Date(el.dataset.elapsedTo) : new Date();
    const t = duration(to - from);
    if (el.textContent !== t) el.textContent = t;
  }
}

// ---------- toasts ----------
function toast(text, tone = 'done') {
  const el = document.createElement('div');
  el.className = `toast toast--${tone}`;
  el.innerHTML = `${statusIcon(tone, { size: 'sm', label: false })}<span>${esc(text)}</span>`;
  toastEl.appendChild(el);
  setTimeout(() => el.classList.add('is-leaving'), 3800);
  setTimeout(() => el.remove(), 4300);
}

// ---------- actions ----------
function openGate(gate) {
  if (!S.run) return;
  if (!S.ui.forms[gate]) S.ui.forms[gate] = defaultForm(S.run, gate, S.results);
  S.ui.panel = gate;
  S.ui.panelError = '';
  render();
  if (gate === 'winner') loadResults();
  requestAnimationFrame(() => document.querySelector('.panel .panel__body')?.focus?.());
}

async function post(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function submitGate(gate, approved) {
  const run = S.run;
  const form = S.ui.forms[gate];
  if (!run || !form) return;
  if (!approved && !window.confirm('Stop the run here? The agent stops at this step and nothing more is built or sent live.')) return;
  const body = { approved, by: S.ui.by || 'owner', comment: form.comment || '', items: approved ? form.items : [] };
  if (gate === 'golive' && approved) {
    body.split = Object.fromEntries(['control', ...form.items].map((id) => [id, Number(form.weights[id] ?? 1)]));
  }
  S.ui.submitting = true;
  S.ui.panelError = '';
  render();
  try {
    await post(`/api/runs/${encodeURIComponent(run.run_id)}/approve/${gate}`, body);
    S.ui.panel = null;
    toast(approved ? `${approvedText(gate, form)} The agent picks it up in a moment.` : 'Run stopped. Nothing more will be built or sent live.', approved ? 'done' : 'stopped');
    S.runRaw = '';
    await loadRun();
    loadRuns();
  } catch (err) {
    S.ui.panelError = err.message;
  } finally {
    S.ui.submitting = false;
    render();
  }
}
const approvedText = (gate, form) =>
  ({
    competitors: `Approved ${form.items.length} shops.`,
    patterns: `Building ${form.items.length} ideas.`,
    golive: 'Go-live approved.',
    winner: 'Winner picked.',
  })[gate] || 'Approved.';

async function createRun() {
  const f = S.ui.newRun;
  if (!f.shop_url.trim()) {
    S.ui.newRunError = 'Add your shop URL to start.';
    render();
    document.getElementById('shop_url')?.focus();
    return;
  }
  S.ui.creating = true;
  S.ui.newRunError = '';
  render();
  try {
    const data = await post('/api/runs', { ...f });
    S.ui.newRun = { ...S.ui.newRun, shop_url: '', run_id: '', known_competitors: '' };
    toast('Run started. The agent is looking for shops like yours.', 'running');
    navigate(`/runs/${encodeURIComponent(data.run_id)}`);
  } catch (err) {
    S.ui.newRunError = err.message;
  } finally {
    S.ui.creating = false;
    render();
  }
}

async function openFile(p) {
  const image = /\.(png|jpe?g|webp|svg)$/i.test(p);
  S.ui.file = { path: p, image, loading: !image, text: '' };
  render();
  if (image) return;
  try {
    const res = await fetch(`/runs/${encodeURIComponent(S.run.run_id)}/files/${p.split('/').map(encodeURIComponent).join('/')}`);
    let text = await res.text();
    if (/\.json$/i.test(p)) {
      try {
        text = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // show as is
      }
    } else if (/\.jsonl$/i.test(p)) {
      text = text
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.stringify(JSON.parse(l), null, 2);
          } catch {
            return l;
          }
        })
        .join('\n\n');
    }
    if (S.ui.file?.path === p) S.ui.file = { path: p, image: false, loading: false, text: text.length > 400000 ? `${text.slice(0, 400000)}\n…(truncated)` : text };
  } catch (err) {
    if (S.ui.file?.path === p) S.ui.file = { path: p, image: false, loading: false, text: `Could not load: ${err.message}` };
  }
  render();
}

function setPath(obj, pathStr, value) {
  const keys = pathStr.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ??= {};
  o[keys.at(-1)] = value;
}

const ACTIONS = {
  goto(el) {
    const v = el.dataset.view;
    if (el.dataset.variant) {
      S.ui.labVariant = el.dataset.variant;
      S.ui.variantSel = el.dataset.variant;
    }
    if (S.run) navigate(`/runs/${encodeURIComponent(S.run.run_id)}/${v}`);
  },
  'open-gate': (el) => openGate(el.dataset.gate),
  'close-panel': () => {
    S.ui.panel = null;
    render();
  },
  approve: (el) => submitGate(el.dataset.gate, true),
  reject: (el) => submitGate(el.dataset.gate, false),
  'feed-latest': () => {
    S.ui.feedFollow = true;
    const f = document.getElementById('feed');
    if (f) f.dataset.followed = '0';
    render();
  },
  'select-variant': (el) => {
    S.ui.variantSel = el.dataset.variant;
    render();
  },
  'lab-variant': (el) => {
    S.ui.labVariant = el.dataset.variant;
    S.ui.labPersona = null;
    render();
    ensureLabData();
  },
  'lab-round': (el) => {
    S.ui.labRound[el.dataset.variant] = Number(el.dataset.round);
    S.ui.labPersona = null;
    render();
    ensureLabData();
  },
  'select-persona': (el) => {
    S.ui.labPersona = el.dataset.persona;
    render();
  },
  'toggle-patterns': () => {
    S.ui.patternsAll = !S.ui.patternsAll;
    render();
  },
  'gate-show-all': () => {
    const f = S.ui.forms.patterns;
    if (f) f.showAll = !f.showAll;
    render();
  },
  lightbox: (el) => {
    S.ui.lightbox = { src: el.dataset.src, caption: el.dataset.caption || '' };
    render();
  },
  'close-lightbox': () => {
    S.ui.lightbox = null;
    render();
  },
  'open-file': (el) => openFile(el.dataset.filePath),
  'close-file': () => {
    S.ui.file = null;
    render();
  },
  'create-run': () => createRun(),
  resume: async (el) => {
    try {
      const r = await post(`/api/runs/${encodeURIComponent(el.dataset.run)}/resume`);
      toast(r.alreadyRunning ? 'The agent is already running.' : 'Resumed. The agent picks up where it left off.', 'running');
      S.runRaw = '';
      loadRun();
      loadRuns();
    } catch (err) {
      toast(err.message, 'failed');
    }
  },
  replay: async (el) => {
    try {
      const r = await post(`/api/runs/${encodeURIComponent(el.dataset.run)}/replay`);
      toast('Offline replay started from cached data.', 'running');
      navigate(`/runs/${encodeURIComponent(r.run_id)}`);
    } catch (err) {
      toast(err.message, 'failed');
    }
  },
  'toggle-nav': () => {
    S.ui.navOpen = !S.ui.navOpen;
    render();
  },
  'toggle-rail': () => {
    S.ui.railHidden = !S.ui.railHidden;
    remember('splitpath.rail', S.ui.railHidden ? 'hidden' : '');
    render();
  },
};

document.addEventListener('click', (ev) => {
  if (ev.defaultPrevented || ev.button !== 0) return;
  const a = ev.target.closest('a[data-nav]');
  if (a && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
    ev.preventDefault();
    const url = new URL(a.href, location.href);
    navigate(url.pathname + url.search);
    return;
  }
  const el = ev.target.closest('[data-action]');
  if (el && ACTIONS[el.dataset.action]) {
    // Clicks inside the lightbox image or the panel itself must not close them.
    if (el.classList.contains('lightbox') && ev.target.closest('img')) return;
    if (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'DETAILS') return;
    if (el.tagName === 'A') ev.preventDefault();
    ACTIONS[el.dataset.action](el, ev);
    return;
  }
  const row = ev.target.closest('tr[data-href]');
  if (row && !ev.target.closest('a,button,input,label')) navigate(row.dataset.href);
});

document.addEventListener('submit', (ev) => {
  if (ev.target.matches('[data-form="new-run"]')) {
    ev.preventDefault();
    createRun();
  }
});

function onInput(ev) {
  const el = ev.target;
  if (el.dataset.bind) {
    const v = el.type === 'checkbox' ? el.checked : el.value;
    if (el.dataset.bind === 'by') {
      S.ui.by = v;
      remember('splitpath.by', v.trim() || 'owner');
    } else setPath(S.ui, el.dataset.bind, el.type === 'radio' && el.name === 'persona_count' ? Number(v) : v);
    if (el.dataset.bind.startsWith('newRun.')) S.ui.newRunError = '';
    render();
    return;
  }
  if (el.dataset.gateItem) {
    const gate = el.dataset.gateItem;
    const f = S.ui.forms[gate];
    if (!f) return;
    if (el.type === 'radio') f.items = [el.value];
    else f.items = el.checked ? [...new Set([...f.items, el.value])] : f.items.filter((x) => x !== el.value);
    f.touched = true;
    render();
    return;
  }
  if (el.dataset.weight) {
    const f = S.ui.forms.golive;
    if (f) f.weights[el.dataset.weight] = el.value === '' ? 0 : Math.max(0, Number(el.value));
    render();
    return;
  }
  if (el.dataset.filter) {
    S.ui.logFilter[el.dataset.filter] = el.value;
    render();
    return;
  }
  if (el.dataset.action === 'toggle-follow') {
    S.ui.feedFollow = el.checked;
    const f = document.getElementById('feed');
    if (f) f.dataset.followed = '0';
    render();
    return;
  }
  if (el.dataset.action === 'switch-run' && ev.type === 'change') {
    if (el.value) navigate(`/runs/${encodeURIComponent(el.value)}`);
    else navigate('/');
  }
}
document.addEventListener('input', onInput);
document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (el.type === 'checkbox' || el.type === 'radio' || el.tagName === 'SELECT') onInput(ev);
});
document.addEventListener(
  'toggle',
  (ev) => {
    if (ev.target.matches?.('details[data-action="toggle-brief"]')) S.ui.briefOpen = ev.target.open;
  },
  true,
);

let programmaticScroll = false;
document.addEventListener(
  'scroll',
  (ev) => {
    if (ev.target.id !== 'feed' || programmaticScroll) return;
    const f = ev.target;
    const atBottom = f.scrollHeight - f.scrollTop - f.clientHeight < 24;
    if (atBottom !== S.ui.feedFollow) {
      S.ui.feedFollow = atBottom;
      render();
    }
  },
  true,
);

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    if (S.ui.lightbox) S.ui.lightbox = null;
    else if (S.ui.file) S.ui.file = null;
    else if (S.ui.panel) S.ui.panel = null;
    else if (S.ui.navOpen) S.ui.navOpen = false;
    else return;
    render();
  }
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches?.('tr[data-action="select-variant"]')) {
    ev.preventDefault();
    ACTIONS['select-variant'](ev.target);
  }
});

window.addEventListener('popstate', onRoute);

// ---------- start ----------
onRoute();
setInterval(loadRuns, 3000);
setInterval(loadRun, 1500);
setInterval(() => {
  if (needsResults()) loadResults();
}, 3000);
setInterval(tickElapsed, 1000);

export { S, RUN_VIEWS, GATE_COPY };
