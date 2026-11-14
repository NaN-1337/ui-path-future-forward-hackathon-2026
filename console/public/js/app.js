import { FEATURES } from './features.js';
// Console client: one store, a router, polling and in-place rendering. No framework, no build step.
import { morphInto, esc } from './dom.js';
import './dropdown.js';
import { ICONS, statusIcon, duration, GATE_COPY } from './ui.js';
import { renderOverview, renderRunsPage, OPTIONS_ERROR } from './views/overview.js';
import { renderHistory } from './views/history.js';
import { renderConnections } from './views/connections.js';
import { rebalance, addArm, removeArm, evenSplit } from './split.js';
import { shoppersValue, SHOPPERS_MIN, SHOPPERS_MAX, competitorsValue, COMPETITORS_MIN, COMPETITORS_MAX } from './estimate.js';
import { renderSidebar, renderTopbar, renderRunPage, defaultView, RUN_VIEWS, isPhone } from './views/run.js';
import { renderPanel, defaultForm } from './views/approvals.js';
import { feedEntries, logExport } from './views/feed.js';
import { wantedVotes } from './views/lab.js';
import { renderHow } from './views/how.js';
import { setExplain, renderXpCard, xpBar, TOPICS } from './explain.js';
import { galleryFrom, renderLightbox, afterRender as galleryAfterRender, installGallery } from './gallery.js';
import { followDecision } from './follow.js';
import { toggleFold } from './fold.js';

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
  personas: {}, // run_id -> the run's shopper panel (lab/personas/pool.json, or the old fixed pool)
  votes: {},
  results: null,
  code: {},
  shops: null,
  detect: null,
  connections: null,
  vercel: null,
  historyIndex: null,
  history: {},
  lastRunId: remembered('splitpath.lastRun', '') || null,
  fastUntil: 0,
  ui: {
    explain: remembered('splitpath.explain', '') === 'on',
    // Follow the agent: the run page moves to each new step (default on, remembered per browser).
    follow: remembered('splitpath.follow', 'on') !== 'off',
    lastManualNav: 0,
    autoNav: false,
    focus: null,
    xp: null,
    xpPos: null,
    variantTab: 'overview',
    codeFile: {},
    refreshing: false,
    by: remembered('splitpath.by', 'owner'),
    newRun: { shop_url: '', shop_id: '', category: '', country: 'RO', language: 'ro', price_positioning: 'mid', persona_count: 20, known_competitors: '', run_id: '', max_competitors: 5, competitors_abroad: true, capture_pages: ['home', 'category', 'product', 'cart'], capture_category: 1, capture_product: 1 },
    vercel: { token: '', team: '', busy: false, error: '' },
    historyShop: remembered('splitpath.historyShop', '') || null,
    newRunError: '',
    creating: false,
    briefOpen: false,
    optionsOpen: false,
    addingBack: null,
    feedFollow: true,
    feedSeen: {},
    railHidden: remembered('splitpath.rail', '') === 'hidden',
    railOpen: false, // phone: the activity rail open over the page (never remembered)
    // Runs in the sidebar: open unless the owner folded the list (remembered per browser).
    runsNav: remembered('splitpath.runsNav', 'open') !== 'closed',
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
const SHOP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
function parseRoute() {
  const p = location.pathname.replace(/\/+$/, '') || '/';
  const q = new URLSearchParams(location.search);
  if (p === '/runs') return { name: 'runs' };
  // The earlier layout is back: /new and /shops are the Overview (old links keep working, the address becomes /).
  if (p === '/new' || p === '/shops') {
    history.replaceState(null, '', `/${location.search}`);
    return { name: 'overview' };
  }
  if (p === '/connections') return FEATURES.vercel ? { name: 'connections' } : { name: 'overview' };
  if (p === '/history') {
    const shop = q.get('shop');
    return { name: 'history', shopId: shop && SHOP_ID.test(shop) ? shop : S.ui.historyShop || 'poteca' };
  }
  if (p === '/how') {
    const run = new URLSearchParams(location.search).get('run');
    return { name: 'how', runId: run && /^[a-z0-9][a-z0-9-]{0,63}$/.test(run) ? run : S.lastRunId || null };
  }
  const m = p.match(/^\/runs\/([^/]+)(?:\/([a-z]+))?$/);
  // The Activity log page is gone (the rail is the run's log and exports it): old /log links open the run.
  if (m && m[2] === 'log') {
    history.replaceState(null, '', `/runs/${m[1]}${location.search}`);
    return { name: 'run', runId: decodeURIComponent(m[1]), view: null };
  }
  if (m) return { name: 'run', runId: decodeURIComponent(m[1]), view: m[2] || null };
  return { name: 'overview' };
}

function navigate(url, { replace = false, auto = false } = {}) {
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  S.ui.autoNav = auto;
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
    // A view picked by the owner (a click, a link, the back button, a deep link) holds auto-follow off for 15 s.
    if (S.route.view && !S.ui.autoNav) S.ui.lastManualNav = Date.now();
    if (S.run?.run_id !== S.route.runId || prev.runId !== S.route.runId) {
      S.ui.focus = null;
      for (const t of toastEl.querySelectorAll('.toast--act')) t.remove(); // a "Go to …" offer belongs to the run it came from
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
  if (S.route.name === 'overview') {
    // /?shop=<id> or /?url=<address> (old /new links, Vercel, an external site) prefill the form.
    loadRuns();
    const shop = q.get('shop');
    const url = q.get('url');
    if (shop && SHOP_ID.test(shop)) S.ui.pendingPick = shop;
    if (url && /^https?:\/\//i.test(url)) pickUrl(url);
    loadDetect();
    loadConnections();
  }
  if (S.route.name === 'connections') {
    loadConnections();
    loadDetect();
  }
  if (S.route.name === 'history') {
    S.ui.historyShop = S.route.shopId;
    remember('splitpath.historyShop', S.route.shopId);
    loadHistory(S.route.shopId);
  }
  S.ui.autoNav = false;
  S.ui.scrollHash = location.hash ? location.hash.slice(1) : null;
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

const busy = new Set();
/** GET a JSON endpoint once at a time per key; `apply` stores it. */
async function getJson(key, url, apply) {
  if (busy.has(key)) return;
  busy.add(key);
  try {
    const res = await fetch(url, { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    apply(data, res);
    render();
  } catch {
    // keep the last good answer
  } finally {
    busy.delete(key);
  }
}
const loadDetect = () =>
  getJson('detect', '/api/shops/detect', (d, res) => {
    if (!res.ok) return;
    S.detect = d;
    if (S.ui.pendingPick) {
      const id = S.ui.pendingPick;
      S.ui.pendingPick = null;
      pickShop(id);
    }
  });
const loadConnections = () =>
  getJson('connections', '/api/connections', (d, res) => {
    if (!res.ok) return;
    S.connections = d;
    if (d.vercel?.connected && !S.vercel && ['overview', 'connections'].includes(S.route.name)) loadVercel();
    if (!d.vercel?.connected) S.vercel = null;
  });
async function loadVercel({ fresh = false } = {}) {
  S.vercel = { ...(S.vercel || {}), loading: true, error: null };
  render();
  try {
    const res = await fetch(`/api/connections/vercel/projects${fresh ? '?fresh=1' : ''}`, { cache: 'no-store' });
    const d = await res.json().catch(() => ({}));
    S.vercel = res.ok ? { ...d, loading: false } : { projects: [], loading: false, error: d.error || `HTTP ${res.status}` };
  } catch (err) {
    S.vercel = { projects: [], loading: false, error: err.message };
  }
  render();
}
function loadHistory(id) {
  getJson('history-index', '/api/history', (d, res) => res.ok && (S.historyIndex = d));
  getJson(`history-${id}`, `/api/history/${encodeURIComponent(id)}`, (d, res) => res.ok && (S.history[id] = d));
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
    // Follow the agent: a new step (or an approval it waits for) moves the page there, unless the owner just picked a
    // view themselves or switched following off; then a toast offers the jump.
    if (S.route.name === 'run') {
      const d = followDecision({
        prevFocus: first ? null : S.ui.focus,
        next: S.run,
        follow: S.ui.follow,
        lastManualAt: S.ui.lastManualNav,
        currentView: S.view,
        busy: Boolean(S.ui.panel || S.ui.lightbox || S.ui.file || S.ui.xp), // never pull the page from under an open panel or note
      });
      S.ui.focus = d.focus;
      if (d.action === 'navigate') {
        toast(`${d.text}. Following the agent.`, 'running');
        navigate(`/runs/${encodeURIComponent(id)}/${d.view}`, { replace: true, auto: true });
      } else if (d.action === 'toast') toast(d.text, d.text.startsWith('Your turn') ? 'waiting' : 'running', { view: d.view, cta: d.cta });
    }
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
  // The run's own shopper panel (lab/personas/pool.json); re-read when that file changes.
  const pf = run.files.find((x) => x.path === 'lab/personas/pool.json');
  const psig = pf ? `${pf.size}:${pf.mtime}` : 'fallback';
  const cur = S.personas[run.run_id];
  if (!cur || (cur.sig !== psig && !cur.loading)) {
    S.personas[run.run_id] = { ...(cur || { segments: [], personas: [] }), sig: psig, loading: true };
    try {
      const res = await fetch(`/api/runs/${encodeURIComponent(run.run_id)}/personas`, { cache: 'no-store' });
      S.personas[run.run_id] = res.ok ? { ...(await res.json()), sig: psig, loading: false } : { segments: [], personas: [], sig: psig, loading: false, error: `HTTP ${res.status}` };
    } catch (err) {
      S.personas[run.run_id] = { segments: [], personas: [], sig: psig, loading: false, error: err.message };
    }
    render();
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

const PAGES = { overview: renderOverview, runs: renderRunsPage, how: renderHow, history: renderHistory, connections: renderConnections };
const TITLES = { overview: 'Overview', runs: 'Runs', how: 'How it works', history: 'History', connections: 'Connections' };

function draw() {
  if (S.route.name === 'run' && S.run && !S.view) S.view = defaultView(S.run);
  // Explain markers on every page; approval panels and the screenshot viewer carry their own.
  setExplain(S.ui.explain);
  const sidebar = renderSidebar(S);
  const topbar = renderTopbar(S);
  const page =
    S.route.name === 'run'
      ? renderRunPage(S)
      : `<div class="workspace"><main class="main" id="main">${(PAGES[S.route.name] || renderOverview)(S)}</main></div>`;
  const feed = document.getElementById('feed');
  const feedCount = feed ? feed.children.length : -1;
  document.body.classList.toggle('is-explaining', S.ui.explain);
  morphInto(
    appEl,
    `${sidebar}<div class="frame${S.ui.navOpen ? ' nav-open' : ''}">${topbar}${S.ui.explain ? xpBar(S) : ''}${page}</div>${S.ui.navOpen ? '<div class="scrim scrim--nav" data-action="toggle-nav"></div>' : ''}`,
  );
  // An open explain card follows its marker; if the marker is gone (other view), the card closes. While a panel or the
  // image viewer is open, only its own markers count (numbered from 1, see .panel/.lightbox counter-reset).
  const panelHtml = S.ui.panel && S.run ? renderPanel(S.run, S) : '';
  const lightboxHtml = S.ui.lightbox ? renderLightbox(S.ui.lightbox) : '';
  const modalHtml = S.ui.file ? ' ' : lightboxHtml || panelHtml;
  const keys = modalHtml ? [...modalHtml.matchAll(/data-action="xp-open" data-xp="([^"]+)"/g)].map((m) => m[1]) : [...appEl.querySelectorAll('.xp[data-xp]')].map((m) => m.dataset.xp);
  if (S.ui.xp && !keys.includes(S.ui.xp)) S.ui.xp = null;
  const xpIndex = S.ui.xp ? keys.indexOf(S.ui.xp) + 1 : 0;
  morphInto(overlayEl, overlays({ n: xpIndex, total: keys.length }, panelHtml, lightboxHtml));
  for (const m of document.querySelectorAll('.xp[data-xp]')) m.setAttribute('aria-expanded', String(m.dataset.xp === S.ui.xp));
  placeXp();
  galleryAfterRender(S.ui.lightbox);
  document.title = S.route.name === 'run' && S.run ? `${S.run.pendingGate ? '(1) ' : ''}${S.run.run_id} | ${S.config.product}` : TITLES[S.route.name] ? `${TITLES[S.route.name]} | ${S.config.product}` : S.config.product;
  // A link with #anchor (a research finding, a pattern) scrolls there once it has rendered.
  if (S.ui.scrollHash) {
    const target = document.getElementById(S.ui.scrollHash);
    if (target) {
      S.ui.scrollHash = null;
      target.scrollIntoView({ block: 'start' });
      window.scrollBy(0, -72);
    }
  }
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

function overlays(xpInfo, panelHtml, lightboxHtml) {
  let out = panelHtml;
  if (S.ui.file) out += fileViewer(S.ui.file);
  out += lightboxHtml;
  // The card goes last so it sits above a panel or the image viewer.
  if (S.ui.xp && (S.run || TOPICS[S.ui.xp]?.noRun)) out += renderXpCard(['run', 'how'].includes(S.route.name) ? S.run : TOPICS[S.ui.xp]?.noRun ? null : S.run, S, xpInfo);
  return out;
}
/** Where the explain markers live right now: the image viewer, else an open panel, else the page. */
const markerRoot = () => overlayEl.querySelector('.lightbox') || overlayEl.querySelector('.panel') || appEl;

/**
 * Keep the open explain card next to what it explains, without covering it: below the region, else above it,
 * else just under the marker. Right after opening, the page scrolls (once) to make room below the region.
 */
function placeXp() {
  const card = overlayEl.querySelector('.xp-card');
  if (!card || !S.ui.xp) return;
  const marker = markerRoot().querySelector(`.xp[data-xp="${S.ui.xp}"]`);
  if (!marker) return;
  // A region can name itself the anchor (data-xp-host): the note then sits below or above all of it, never on top of it.
  const host = marker.classList.contains('xp--corner') ? marker.parentElement : marker.closest('[data-xp-host]') || marker.closest('h2, h3, .card__head, .subtabs, .lab-verdict__num, .live-summary__cta') || marker;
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
  else {
    // Neither below nor above fits. For a wide region (a card, a table) keep its start readable: pin the note to the
    // right edge, over the activity rail, level with the marker. Small regions keep the note just under the marker.
    top = mr.bottom + 8;
    if (hr.width > w + 120 && !marker.closest('.panel, .lightbox')) left = innerWidth - w - pad;
  }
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
/** A short note at the bottom. With `cta`, it carries one button that opens `view` of the current run (non-blocking). */
function toast(text, tone = 'done', { view = null, cta = null } = {}) {
  const el = document.createElement('div');
  el.className = `toast toast--${tone}${cta ? ' toast--act' : ''}`;
  el.innerHTML = `${statusIcon(tone, { size: 'sm', label: false })}<span>${esc(text)}</span>${cta && view ? `<button type="button" class="toast__act" data-action="goto" data-view="${esc(view)}">${esc(cta)}</button>` : ''}`;
  if (cta) for (const old of toastEl.querySelectorAll('.toast--act')) old.remove(); // one offer at a time: the newest
  toastEl.appendChild(el);
  const life = cta ? 7000 : 3800;
  setTimeout(() => el.classList.add('is-leaving'), life);
  setTimeout(() => el.remove(), life + 500);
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
    // Percentages, stored as weights (approvals.golive.split); they add up to 100.
    body.split = Object.fromEntries(['control', ...form.items].map((id) => [id, Number(form.pct[id] ?? 0)]));
  }
  if (gate === 'winner' && approved && form.items[0] !== 'control') body.adopt = form.adopt !== false;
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
    winner: form.items[0] !== 'control' && form.adopt !== false ? 'Winner picked and made permanent.' : 'Winner picked.',
  })[gate] || 'Approved.';

/** Add a site the agent left out back to the competitors list (only while that gate waits), then tick it in the panel. */
async function addBack(domain) {
  const run = S.run;
  if (!run || !domain || S.ui.addingBack) return;
  S.ui.addingBack = domain;
  S.ui.panelError = '';
  render();
  try {
    const seq = ++runSeq;
    const data = await post(`/api/runs/${encodeURIComponent(run.run_id)}/competitors/add-back`, { domain, by: S.ui.by || 'owner' });
    S.runRaw = '';
    if (data.state) ingestRun(run.run_id, JSON.stringify(data.state), seq);
    const f = S.ui.forms.competitors;
    if (f && data.site && !f.items.includes(data.site.id)) f.items = [...f.items, data.site.id];
    toast(`${domain} is back on the list${f ? ' and ticked' : ''}. Untick it if you change your mind.`, 'done');
  } catch (err) {
    S.ui.panelError = err.message;
    if (!S.ui.panel) toast(err.message, 'failed');
  } finally {
    S.ui.addingBack = null;
    render();
  }
}

async function createRun({ lucky = false } = {}) {
  const f = S.ui.newRun;
  if (!f.shop_url.trim()) {
    S.ui.newRunError = 'Pick a shop or paste its URL to start.';
    render();
    document.getElementById('shop_url')?.focus();
    return;
  }
  if (competitorsValue(f.max_competitors) == null) {
    S.ui.newRunError = `Competitors to propose must be a whole number from ${COMPETITORS_MIN} to ${COMPETITORS_MAX}.`;
    S.ui.optionsOpen = true;
    render();
    document.getElementById('max_competitors')?.focus();
    return;
  }
  if (!(f.capture_pages || []).length) {
    S.ui.newRunError = 'Pick at least one page type to capture.';
    S.ui.optionsOpen = true;
    render();
    return;
  }
  if (shoppersValue(f.persona_count) == null) {
    S.ui.newRunError = `Shoppers in the lab must be a whole number from ${SHOPPERS_MIN} to ${SHOPPERS_MAX}.`;
    render();
    document.getElementById('persona_count')?.focus();
    return;
  }
  S.ui.creating = lucky ? 'lucky' : 'plain';
  S.ui.newRunError = '';
  render();
  try {
    const data = await post('/api/runs', {
      ...f,
      persona_count: Number(f.persona_count),
      lucky,
      max_competitors: Number(f.max_competitors),
      competitors_abroad: f.competitors_abroad !== false,
      capture_pages: f.capture_pages,
      capture_category: Number(f.capture_category) || 1,
      capture_product: Number(f.capture_product) || 1,
    });
    S.ui.newRun = { ...S.ui.newRun, shop_url: '', shop_id: '', run_id: '', known_competitors: '' };
    toast(lucky ? 'Run started. Feeling lucky: the agent also looks beyond your niche and at published research.' : 'Run started. The agent is looking for shops like yours.', 'running');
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

/** Fill the form from a shop on this server (one click on its card). */
function pickShop(id) {
  const s = S.detect?.shops?.find((x) => x.id === id);
  if (!s) return;
  const d = s.defaults || {};
  S.ui.newRun = {
    ...S.ui.newRun,
    shop_url: s.public_url,
    shop_id: s.id,
    category: d.category || '',
    known_competitors: (d.known_competitors || []).join('\n'),
    country: d.country || 'RO',
    language: d.language || 'ro',
    price_positioning: d.price_positioning || 'mid',
    run_id: '',
  };
  S.ui.newRunError = '';
  S.ui.briefOpen = true;
  render();
}
/** Fill the form from an external address (a Vercel project, a site on the Shops page). */
function pickUrl(url) {
  S.ui.newRun = { ...S.ui.newRun, shop_url: url, shop_id: '', run_id: '' };
  S.ui.newRunError = '';
  render();
}
function setShoppers(n) {
  S.ui.newRun.persona_count = Math.min(SHOPPERS_MAX, Math.max(SHOPPERS_MIN, n));
  if (/Shoppers/.test(S.ui.newRunError)) S.ui.newRunError = '';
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
    el.closest('.toast')?.remove();
    if (el.dataset.variant) {
      S.ui.labVariant = el.dataset.variant;
      S.ui.variantSel = el.dataset.variant;
    }
    if (el.closest('.panel')) S.ui.panel = null; // a link out of an approval panel (go-live "See what happened"); the form is kept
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
  'reload-data': () => refreshNow(),
  'pick-shop': (el) => pickShop(el.dataset.shop),
  'pick-url': (el) => pickUrl(el.dataset.url),
  'shoppers-step': (el) => {
    const cur = shoppersValue(S.ui.newRun.persona_count) ?? 20;
    setShoppers(cur + Number(el.dataset.dir));
  },
  'shoppers-preset': (el) => setShoppers(Number(el.dataset.n)),
  'competitors-step': (el) => {
    const cur = competitorsValue(S.ui.newRun.max_competitors) ?? 5;
    S.ui.newRun.max_competitors = Math.min(COMPETITORS_MAX, Math.max(COMPETITORS_MIN, cur + Number(el.dataset.dir)));
    if (OPTIONS_ERROR.test(S.ui.newRunError)) S.ui.newRunError = '';
    render();
  },
  'add-back': (el) => addBack(el.dataset.domain),
  'create-run-lucky': () => createRun({ lucky: true }),
  'split-lock': (el) => {
    const f = S.ui.forms.golive;
    if (!f) return;
    f.locked[el.dataset.arm] = !f.locked[el.dataset.arm];
    render();
  },
  'split-even': () => {
    const f = S.ui.forms.golive;
    if (!f) return;
    f.pct = evenSplit(['control', ...f.items]);
    f.locked = {};
    f.touched = false;
    render();
  },
  'vercel-disconnect': async () => {
    if (!window.confirm('Disconnect Vercel? The stored token is deleted from this server.')) return;
    try {
      const res = await fetch('/api/connections/vercel', { method: 'DELETE' });
      S.connections = await res.json();
      S.vercel = null;
      toast('Vercel disconnected. The token is deleted.', 'done');
    } catch (err) {
      toast(err.message, 'failed');
    }
    render();
  },
  'vercel-refresh': () => loadVercel({ fresh: true }),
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
  'stop-run': async (el) => {
    if (!window.confirm('Stop this run?\n\nNothing more will be built or tested. If a live test is running, it ends and every visitor sees your current shop again. You can start a new run any time.')) return;
    el.classList.add('is-busy'); el.disabled = true; el.lastChild.textContent = 'Stopping…';
    try {
      await post(`/api/runs/${encodeURIComponent(el.dataset.run)}/stop`, { by: S.ui.by || 'owner' });
      toast('Run stopped. Nothing more will happen in it.', 'done');
      S.runRaw = '';
      loadRun({ fresh: true });
      loadRuns();
    } catch (err) {
      el.classList.remove('is-busy'); el.disabled = false; el.lastChild.textContent = 'Stop run';
      toast(err.message, 'failed');
    }
  },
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
  'toggle-nav': () => {
    S.ui.navOpen = !S.ui.navOpen;
    render();
  },
  'toggle-runs-nav': () => {
    S.ui.runsNav = !S.ui.runsNav;
    remember('splitpath.runsNav', S.ui.runsNav ? 'open' : 'closed');
    render();
  },
  fold: (el) => {
    toggleFold(el.dataset.fold);
    render();
  },
  'toggle-rail': () => {
    // Phone: the rail opens over the page (not remembered). Wider: a column, shown or hidden per browser.
    if (isPhone()) S.ui.railOpen = !S.ui.railOpen;
    else {
      S.ui.railHidden = !S.ui.railHidden;
      remember('splitpath.rail', S.ui.railHidden ? 'hidden' : '');
    }
    render();
  },
  'export-log': (el) => {
    if (!S.run) return;
    const x = logExport(S.run);
    const csv = el.dataset.format === 'csv';
    const blob = new Blob([csv ? `\ufeff${x.csv}` : x.json], { type: csv ? 'text/csv;charset=utf-8' : 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${x.base}.${csv ? 'csv' : 'json'}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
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
    navigate(url.pathname + url.search + url.hash);
    return;
  }
  const el = ev.target.closest('[data-action]');
  if (el && ACTIONS[el.dataset.action]) {
    if (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'DETAILS') return;
    // A marker inside a <summary> or <label> must not also toggle the disclosure or the checkbox.
    if (el.tagName === 'A' || (el.dataset.action === 'xp-open' && el.closest('summary, label'))) ev.preventDefault();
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
  if (ev.target.matches('[data-form="vercel-connect"]')) {
    ev.preventDefault();
    connectVercel();
  }
});

async function connectVercel() {
  const v = S.ui.vercel;
  if (!v.token.trim()) {
    v.error = 'Paste your Vercel token first.';
    render();
    return;
  }
  v.busy = true;
  v.error = '';
  render();
  try {
    S.connections = await post('/api/connections/vercel', { token: v.token.trim(), team: v.team.trim() });
    v.token = ''; // the browser forgets it; only the server keeps it
    const tokenInput = document.getElementById('vercel-token');
    if (tokenInput) tokenInput.value = '';
    toast(`Vercel connected as ${S.connections.vercel.account?.username || 'your account'}.`, 'done');
    loadVercel({ fresh: true });
  } catch (err) {
    v.error = err.message;
  } finally {
    v.busy = false;
    render();
  }
}

function onInput(ev) {
  const el = ev.target;
  if (el.dataset.bind) {
    const v = el.type === 'checkbox' ? el.checked : el.value;
    if (el.dataset.bind === 'by') {
      S.ui.by = v;
      remember('splitpath.by', v.trim() || 'owner');
    } else setPath(S.ui, el.dataset.bind, v);
    if (el.dataset.bind.startsWith('newRun.')) S.ui.newRunError = '';
    // Typing another address drops the picked shop: the run then targets that address.
    if (el.dataset.bind === 'newRun.shop_url' && S.ui.newRun.shop_id) {
      const picked = S.detect?.shops?.find((s) => s.id === S.ui.newRun.shop_id);
      if (!picked || v.trim().replace(/\/+$/, '') !== picked.public_url.replace(/\/+$/, '')) S.ui.newRun.shop_id = '';
    }
    if (el.dataset.bind === 'forms.winner.adopt' && S.ui.forms.winner) S.ui.forms.winner.touched = true;
    if (el.dataset.bind.startsWith('vercel.')) S.ui.vercel.error = '';
    render();
    return;
  }
  if (el.dataset.capturePage) {
    const all = ['home', 'category', 'product', 'cart'];
    const cur = new Set(S.ui.newRun.capture_pages || all);
    if (el.checked) cur.add(el.dataset.capturePage);
    else cur.delete(el.dataset.capturePage);
    S.ui.newRun.capture_pages = all.filter((p) => cur.has(p));
    if (OPTIONS_ERROR.test(S.ui.newRunError)) S.ui.newRunError = '';
    render();
    return;
  }
  if (el.dataset.gateItem) {
    const gate = el.dataset.gateItem;
    const f = S.ui.forms[gate];
    if (!f) return;
    if (gate === 'golive') {
      // An arm joins or leaves the split: even again while untouched, else proportional and locks respected.
      if (el.checked === f.items.includes(el.value)) return; // input and change both fire for a checkbox
      const before = ['control', ...f.items];
      f.items = el.checked ? [...new Set([...f.items, el.value])] : f.items.filter((x) => x !== el.value);
      const after = ['control', ...f.items];
      if (!el.checked) delete f.locked[el.value];
      f.pct = !f.touched ? evenSplit(after) : el.checked ? addArm(before, f.pct, f.locked, el.value) : removeArm(before, f.pct, f.locked, el.value);
      render();
      return;
    }
    if (el.type === 'radio') f.items = [el.value];
    else f.items = el.checked ? [...new Set([...f.items, el.value])] : f.items.filter((x) => x !== el.value);
    f.touched = true;
    render();
    return;
  }
  if (el.dataset.split) {
    // A share was typed: the other unlocked arms absorb the change, from the values when editing began.
    const f = S.ui.forms.golive;
    if (!f || el.value === '') return;
    const ids = ['control', ...f.items];
    const base = f.editBase && f.editBase.id === el.dataset.split ? f.editBase.pct : f.pct;
    const r = rebalance(ids, base, f.locked, el.dataset.split, Number(el.value));
    f.pct = r.split;
    f.touched = true;
    render();
    return;
  }
  if (el.dataset.filter) {
    S.ui.logFilter[el.dataset.filter] = el.value;
    render();
    return;
  }
  if (el.dataset.action === 'toggle-agent-follow') {
    S.ui.follow = el.checked;
    remember('splitpath.follow', el.checked ? 'on' : 'off');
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
  if (el.dataset.action === 'history-shop' && ev.type === 'change') {
    navigate(`/history?shop=${encodeURIComponent(el.value)}`);
    return;
  }
  if (el.dataset.action === 'switch-run' && ev.type === 'change') {
    if (S.route.name === 'how') navigate(el.value ? `/how?run=${encodeURIComponent(el.value)}` : '/how');
    else if (el.value) navigate(`/runs/${encodeURIComponent(el.value)}`);
    else navigate('/');
  }
}
document.addEventListener('input', onInput);
// While a share is being typed, rebalance from the values it started with (no drift between keystrokes).
document.addEventListener('focusin', (ev) => {
  const el = ev.target;
  const f = S.ui.forms.golive;
  if (el.dataset?.split && f) f.editBase = { id: el.dataset.split, pct: { ...f.pct } };
});
document.addEventListener('focusout', (ev) => {
  const el = ev.target;
  const f = S.ui.forms.golive;
  if (!el.dataset?.split || !f) return;
  f.editBase = null;
  render(); // show the value that was actually kept (e.g. capped by locks)
});
document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (el.type === 'checkbox' || el.type === 'radio' || el.tagName === 'SELECT') onInput(ev);
});
document.addEventListener(
  'toggle',
  (ev) => {
    if (ev.target.matches?.('details[data-action="toggle-brief"]')) S.ui.briefOpen = ev.target.open;
    if (ev.target.matches?.('details[data-action="toggle-options"]')) S.ui.optionsOpen = ev.target.open;
    if (ev.target.matches?.('details[data-left-out]')) S.ui.leftOutOpen = ev.target.open;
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
    if (S.ui.xp) S.ui.xp = null;
    else if (S.ui.lightbox) S.ui.lightbox = null;
    else if (S.ui.file) S.ui.file = null;
    else if (S.ui.panel) S.ui.panel = null;
    else if (S.ui.navOpen) S.ui.navOpen = false;
    else if (S.ui.railOpen) S.ui.railOpen = false;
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
  const markers = [...markerRoot().querySelectorAll('.xp[data-xp]')];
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
setInterval(() => {
  if (['overview', 'connections'].includes(S.route.name)) loadDetect();
  if (S.route.name === 'history' && S.route.shopId) loadHistory(S.route.shopId);
}, 15000);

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
