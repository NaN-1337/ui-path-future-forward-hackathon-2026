// Console client: one store, a router, polling and in-place rendering. No framework, no build step.
import { morphInto, esc } from './dom.js';
import { ICONS, statusIcon, duration, GATE_COPY } from './ui.js';
import { renderOverview, renderRunsPage } from './views/overview.js';
import { renderSidebar, renderTopbar, renderRunPage, defaultView, RUN_VIEWS } from './views/run.js';
import { renderPanel, defaultForm } from './views/approvals.js';
import { feedEntries } from './views/feed.js';
import { wantedVotes } from './views/lab.js';
import { renderHow } from './views/how.js';
import { setExplain, renderXpCard, xpBar } from './explain.js';
import { galleryFrom, renderLightbox, afterRender as galleryAfterRender, installGallery } from './gallery.js';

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
  code: {},
  lastRunId: remembered('splitpath.lastRun', '') || null,
  fastUntil: 0,
  ui: {
    explain: remembered('splitpath.explain', '') === 'on',
    xp: null,
    xpPos: null,
    variantTab: 'overview',
    codeFile: {},
    refreshing: false,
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
  if (p === '/how') {
    const run = new URLSearchParams(location.search).get('run');
    return { name: 'how', runId: run && /^[a-z0-9][a-z0-9-]{0,63}$/.test(run) ? run : S.lastRunId || null };
  }
  const m = p.match(/^\/runs\/([^/]+)(?:\/([a-z]+))?$/);
  if (m) return { name: 'run', runId: decodeURIComponent(m[1]), view: m[2] || null };
  return { name: 'overview' };
}

function navigate(url, { replace = false } = {}) {
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  onRoute();
}

/** The run the current page is about: the run page's, or the one "How it works" shows. */
const currentRunId = () => (S.route.name === 'run' || S.route.name === 'how' ? S.route.runId || null : null);

function onRoute() {
  const prev = S.route;
  S.route = parseRoute();
  S.ui.navOpen = false;
  S.ui.xp = null;
  S.ui.lightbox = null;
  const q = new URLSearchParams(location.search);
  if (S.route.name === 'how') {
    if (S.route.runId && S.run?.run_id !== S.route.runId) {
      S.run = null;
      S.runRaw = '';
      S.results = null;
    }
    S.ui.panel = null;
    loadRun();
  } else if (S.route.name === 'run') {
    if (S.lastRunId !== S.route.runId) {
      S.lastRunId = S.route.runId;
      remember('splitpath.lastRun', S.route.runId);
    }
    if (S.run?.run_id !== S.route.runId || prev.runId !== S.route.runId) {
      S.run = null;
      S.runRaw = '';
      S.runMissing = false;
      S.results = null;
      S.ui.panel = null;
      S.ui.forms = {};
      S.ui.variantSel = null;
      S.ui.variantTab = 'overview';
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
let runSeq = 0; // every state read gets a number; an older answer never overwrites a newer one
let runSeqShown = 0;
async function loadRun({ fresh = false } = {}) {
  const id = currentRunId();
  if (!id || (runBusy && !fresh)) return;
  const seq = ++runSeq;
  runBusy = true;
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(id)}/state${fresh ? '?fresh=1' : ''}`, { cache: 'no-store' });
    if (currentRunId() !== id) return;
    if (res.status === 404) {
      S.runMissing = true;
      render();
      return;
    }
    ingestRun(id, await res.text(), seq);
  } catch {
    // network blip: try again on the next tick
  } finally {
    runBusy = false;
  }
}

/** Take a state answer (from polling, a refresh or an approval POST) and redraw if it changed. */
function ingestRun(id, text, seq) {
  if (seq < runSeqShown) return;
  runSeqShown = seq;
  try {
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
    ensureCode();
    if (needsResults()) loadResults();
  } catch {
    // a malformed answer: keep the last good state
  }
}

/** Poll fast (every 250 ms) for a while, so the runner's reaction to an approval shows within about a second. */
function burst(ms = 10000) {
  S.fastUntil = Date.now() + ms;
}

function needsResults() {
  const run = S.run;
  if (!run || !['run', 'how'].includes(S.route.name) || !run.approvals.golive?.approved) return false;
  return S.route.name === 'how' || S.view === 'live' || S.ui.panel === 'winner' || run.stages.find((s) => s.key === 'live')?.state === 'running';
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

/** Code of the selected variant, for the Code tab (read through the console's safe route). */
async function ensureCode({ force = false } = {}) {
  const run = S.run;
  if (!run || S.route.name !== 'run' || S.view !== 'variants' || S.ui.variantTab !== 'code') return;
  const ph = Object.values(run.phases);
  const vid = S.ui.variantSel && run.phases[S.ui.variantSel] ? S.ui.variantSel : ph[0]?.variant_id;
  const v = run.variants[vid];
  if (!vid || !v) return;
  const key = `${run.run_id}/${vid}`;
  const sig = `${v.revision}:${v.updated_at}:${JSON.stringify(run.publish?.variants || {}).length}`;
  const cur = S.code[key];
  if (!force && cur && (cur.loading || cur.sig === sig)) return;
  S.code[key] = { ...(cur || {}), loading: true, sig };
  render();
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(run.run_id)}/variants/${encodeURIComponent(vid)}/code`, { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    S.code[key] = { sig, loading: false, data, error: res.ok ? null : data.error || `HTTP ${res.status}` };
  } catch (err) {
    S.code[key] = { sig, loading: false, data: null, error: err.message };
  }
  render();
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
  setExplain(S.ui.explain && S.route.name === 'run');
  const sidebar = renderSidebar(S);
  const topbar = renderTopbar(S);
  const page =
    S.route.name === 'run'
      ? renderRunPage(S)
      : `<div class="workspace"><main class="main" id="main">${S.route.name === 'runs' ? renderRunsPage(S) : S.route.name === 'how' ? renderHow(S) : renderOverview(S)}</main></div>`;
  const feed = document.getElementById('feed');
  const feedCount = feed ? feed.children.length : -1;
  document.body.classList.toggle('is-explaining', S.ui.explain);
  morphInto(
    appEl,
    `${sidebar}<div class="frame${S.ui.navOpen ? ' nav-open' : ''}">${topbar}${S.ui.explain ? xpBar(S) : ''}${page}</div>${S.ui.navOpen ? '<div class="scrim scrim--nav" data-action="toggle-nav"></div>' : ''}`,
  );
  // An open explain card follows its marker; if the marker is gone (other view), the card closes.
  const markers = [...appEl.querySelectorAll('.xp[data-xp]')];
  if (S.ui.xp && !markers.some((m) => m.dataset.xp === S.ui.xp)) S.ui.xp = null;
  for (const m of markers) m.setAttribute('aria-expanded', String(m.dataset.xp === S.ui.xp));
  const xpIndex = S.ui.xp ? markers.findIndex((m) => m.dataset.xp === S.ui.xp) + 1 : 0;
  morphInto(overlayEl, overlays({ n: xpIndex, total: markers.length }));
  placeXp();
  galleryAfterRender(S.ui.lightbox);
  document.title = S.route.name === 'run' && S.run ? `${S.run.pendingGate ? '(1) ' : ''}${S.run.run_id} | ${S.config.product}` : S.route.name === 'how' ? `How it works | ${S.config.product}` : S.config.product;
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

function overlays(xpInfo) {
  let out = '';
  if (S.ui.panel && S.run) out += renderPanel(S.run, S);
  if (S.ui.xp && S.run) out += renderXpCard(S.run, S, xpInfo);
  if (S.ui.file) out += fileViewer(S.ui.file);
  if (S.ui.lightbox) out += renderLightbox(S.ui.lightbox);
  return out;
}

/**
 * Keep the open explain card next to what it explains, without covering it: below the region, else above it,
 * else just under the marker. Right after opening, the page scrolls (once) to make room below the region.
 */
function placeXp() {
  const card = overlayEl.querySelector('.xp-card');
  if (!card || !S.ui.xp) return;
  const marker = appEl.querySelector(`.xp[data-xp="${S.ui.xp}"]`);
  if (!marker) return;
  const host = marker.classList.contains('xp--corner') ? marker.parentElement : marker.closest('h2, h3, .card__head, .subtabs, .lab-verdict__num, .live-summary__cta') || marker;
  const w = card.offsetWidth;
  const h = card.offsetHeight;
  const pad = 12;
  const top0 = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
  let hr = host.getBoundingClientRect();
  if (S.ui.xpScroll) {
    S.ui.xpScroll = false;
    const pageFlow = !marker.closest('.rail, .panel');
    const room = innerHeight - top0 - pad * 2;
    if (pageFlow && (hr.top < top0 + pad || hr.bottom + 8 + h > innerHeight - pad)) {
      const anchor = hr.height + 8 + h <= room ? hr.top : marker.getBoundingClientRect().top;
      window.scrollBy(0, anchor - top0 - 16);
      hr = host.getBoundingClientRect();
    }
  }
  const mr = marker.getBoundingClientRect();
  let left = Math.min(Math.max(pad, Math.min(hr.left, mr.left - 4)), innerWidth - w - pad);
  let top;
  if (hr.bottom + 8 + h <= innerHeight - pad) top = hr.bottom + 8;
  else if (hr.top - 8 - h >= top0 + pad) top = hr.top - 8 - h;
  else top = mr.bottom + 8;
  top = Math.max(Math.min(top, innerHeight - h - pad), top0 + pad);
  left = Math.round(left);
  top = Math.round(top);
  S.ui.xpPos = { left, top };
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}
let placeRaf = 0;
const placeSoon = () => {
  if (placeRaf || !S.ui.xp) return;
  placeRaf = requestAnimationFrame(() => {
    placeRaf = 0;
    placeXp();
  });
};
window.addEventListener('resize', placeSoon);
document.addEventListener('scroll', placeSoon, true);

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
    const seq = ++runSeq;
    const data = await post(`/api/runs/${encodeURIComponent(run.run_id)}/approve/${gate}`, body);
    S.ui.panel = null;
    toast(approved ? `${approvedText(gate, form)} The agent picks it up in a moment.` : 'Run stopped. Nothing more will be built or sent live.', approved ? 'done' : 'stopped');
    // The answer carries the fresh state: draw it now, then poll fast while the runner reacts.
    S.runRaw = '';
    if (data.state) ingestRun(run.run_id, JSON.stringify(data.state), seq);
    burst();
    loadRun();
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
    ensureCode();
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
    S.ui.lightbox = galleryFrom(el);
    S.ui.xp = null;
    render();
  },
  'close-lightbox': () => {
    if (gallery.suppressed()) return;
    S.ui.lightbox = null;
    render();
  },
  'lb-step': (el) => gallery.step(Number(el.dataset.dir)),
  'lb-zoom': () => gallery.zoom(null),
  'lb-img': (el, ev) => gallery.onImageClick(ev),
  'toggle-explain': () => toggleExplain(),
  'xp-open': (el) => {
    S.ui.xp = S.ui.xp === el.dataset.xp ? null : el.dataset.xp;
    S.ui.xpScroll = Boolean(S.ui.xp);
    render();
  },
  'xp-close': () => {
    S.ui.xp = null;
    render();
  },
  'xp-step': (el) => stepXp(Number(el.dataset.dir)),
  'xp-tour': () => stepXp(0),
  refresh: () => refreshNow(),
  'variant-tab': (el) => {
    S.ui.variantTab = el.dataset.tab;
    render();
    ensureCode();
  },
  'code-file': (el) => {
    S.ui.codeFile[el.dataset.variant] = el.dataset.file;
    render();
  },
  'code-reload': () => ensureCode({ force: true }),
  'open-file': (el) => {
    S.ui.xp = null;
    openFile(el.dataset.filePath);
  },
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
  // A click anywhere outside the open explain card (and its marker) closes it.
  if (S.ui.xp && !ev.target.closest('.xp-card, .xp[data-xp]')) {
    S.ui.xp = null;
    render();
  }
  const a = ev.target.closest('a[data-nav]');
  if (a && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
    ev.preventDefault();
    const url = new URL(a.href, location.href);
    navigate(url.pathname + url.search);
    return;
  }
  const el = ev.target.closest('[data-action]');
  if (el && ACTIONS[el.dataset.action]) {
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
    if (S.route.name === 'how') navigate(el.value ? `/how?run=${encodeURIComponent(el.value)}` : '/how');
    else if (el.value) navigate(`/runs/${encodeURIComponent(el.value)}`);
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

const typing = (el) => el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
document.addEventListener('keydown', (ev) => {
  if (S.ui.lightbox && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      ev.preventDefault();
      gallery.step(ev.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (ev.key === 'z' || ev.key === 'Z') {
      gallery.zoom(null);
      return;
    }
  }
  if (ev.key === '?' && !typing(ev.target) && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
    ev.preventDefault();
    toggleExplain();
    return;
  }
  if (ev.key === 'Escape') {
    if (S.ui.lightbox) S.ui.lightbox = null;
    else if (S.ui.xp) S.ui.xp = null;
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

// ---------- explain mode ----------
function toggleExplain() {
  S.ui.explain = !S.ui.explain;
  S.ui.xp = null;
  remember('splitpath.explain', S.ui.explain ? 'on' : '');
  render();
}
/** Walk the markers in screen order: dir -1 / +1 from the open one, 0 = start at the first. */
function stepXp(dir) {
  const markers = [...appEl.querySelectorAll('.xp[data-xp]')];
  if (!markers.length) return;
  const i = markers.findIndex((m) => m.dataset.xp === S.ui.xp);
  const next = markers[dir === 0 || i < 0 ? 0 : Math.min(markers.length - 1, Math.max(0, i + dir))];
  S.ui.xp = next.dataset.xp;
  S.ui.xpScroll = true;
  render();
}

// ---------- manual refresh: skip every cache, on the server and in the browser ----------
async function refreshNow() {
  if (S.ui.refreshing) return;
  S.ui.refreshing = true;
  render();
  try {
    S.runRaw = '';
    await Promise.all([currentRunId() ? loadRun({ fresh: true }) : null, loadRuns(), S.run?.approvals?.golive?.approved ? loadResults() : null]);
    if (S.route.name === 'run' && S.view === 'variants' && S.ui.variantTab === 'code') ensureCode({ force: true });
    toast('Up to date. Read straight from the run files.', 'done');
  } finally {
    S.ui.refreshing = false;
    render();
  }
}

// ---------- gallery ----------
const gallery = installGallery({
  get: () => S.ui.lightbox,
  step(dir) {
    const lb = S.ui.lightbox;
    if (!lb || lb.items.length < 2) return;
    lb.index = (lb.index + dir + lb.items.length) % lb.items.length;
    lb.zoom = false;
    render();
  },
  zoom(focus) {
    const lb = S.ui.lightbox;
    if (!lb) return;
    lb.zoom = !lb.zoom;
    lb.focus = focus;
    render();
  },
});

// ---------- start ----------
onRoute();
setInterval(loadRuns, 3000);
setInterval(loadRun, 1500);
// After an approval: poll every 250 ms for a while, so the runner's reaction shows within about a second.
setInterval(() => {
  if (Date.now() < S.fastUntil) loadRun();
}, 250);
setInterval(() => {
  if (needsResults()) loadResults();
}, 3000);
setInterval(tickElapsed, 1000);

export { S, RUN_VIEWS, GATE_COPY };

// New deploy → reload once, keeping the URL, so open tabs never run an old console.
(() => {
  let seen = null;
  const check = async () => {
    try {
      const { build } = await (await fetch('/api/build', { cache: 'no-store' })).json();
      if (seen && build !== seen) location.reload();
      seen = build;
    } catch {}
  };
  check();
  setInterval(check, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
})();
