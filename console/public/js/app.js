import { FEATURES } from './features.js';
// Console client: one store, a router, polling and in-place rendering. No framework, no build step.
import { morphInto, esc } from './dom.js';
import './dropdown.js';
import { ICONS, statusIcon, duration, GATE_COPY } from './ui.js';
import { renderOverview, renderRunsPage } from './views/overview.js';
import { renderShops, renderShop, settingsForm, scheduleForm, guardForm, autopilotForm, CONNECT_DEFAULT, serverShopFor, guessLocale, catalogue } from './views/shops.js';
import { countUp } from './motion.js';
import { renderHistory } from './views/history.js';
import { renderConnections } from './views/connections.js';
import { rebalance, addArm, removeArm, evenSplit } from './split.js';
import { shoppersValue, SHOPPERS_MIN, SHOPPERS_MAX } from './estimate.js';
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
  shops: null, // the Shops page: registry shops + connected sites, each with its schedule (/api/shops)
  shop: {}, // shop id -> its page (/api/shops/<id>): settings, schedule, triggers, runs, cost; null = unknown shop
  overview: null, // the Overview dashboard's server numbers (/api/overview)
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
    connect: { ...CONNECT_DEFAULT }, // "Add a shop" drawer on /shops (open, source, three-step stepper)
    shopsFilter: 'all', // Shops catalogue: all | full | analysis | scheduled
    shopsQuery: '', // Shops catalogue: find by name, vertical or address
    shopForm: {}, // shop id -> run settings being edited ({ persona_count, lucky, known_competitors, competitors_abroad, dirty })
    schedForm: {}, // shop id -> schedule being edited ({ every, weekday, day, time, dirty })
    apForm: {}, // shop id -> autopilot of scheduled runs being edited (on/off, the winner toggle, its numbers)
    guardForm: {}, // shop id -> thresholds of scheduled runs being edited (budget, cool-down, spend limit, idea quality)
    shopBusy: {}, // shop id -> 'settings' | 'schedule' | 'guards' | 'resume' | 'start' while that request is in flight
    shopError: {}, // shop id -> { settings, schedule, guards, start } error sentences
    runsFilter: 'all', // Runs page: all | manual | scheduled
    vercel: { token: '', team: '', busy: false, error: '' },
    historyShop: remembered('splitpath.historyShop', '') || null,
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
  // Runs start from a shop: old /new links open Shops; /new?shop=<id> (or /shops?shop=<id>) opens that shop's page.
  if (p === '/new' || p === '/shops') {
    const shop = q.get('shop');
    if (shop && SHOP_ID.test(shop)) {
      history.replaceState(null, '', `/shops/${encodeURIComponent(shop)}`);
      return { name: 'shop', shopId: shop };
    }
    if (p === '/new') history.replaceState(null, '', `/shops${location.search}`);
    return { name: 'shops' };
  }
  const sm = p.match(/^\/shops\/([^/]+)$/);
  if (sm && SHOP_ID.test(decodeURIComponent(sm[1]))) return { name: 'shop', shopId: decodeURIComponent(sm[1]) };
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
    ensureLabData(); // moving to the Lab of a run already loaded: its shopper panel starts loading right away
  } else {
    S.ui.panel = null;
  }
  if (S.route.name === 'overview') {
    loadOverview();
    loadShops(); // the server's time zone for "next scheduled run"
  }
  if (S.route.name === 'shops') {
    // /shops?url=<address> (Connections, an old /new?url= link) starts the stepper with that address.
    const url = q.get('url');
    if (url && /^https?:\/\//i.test(url) && S.ui.connect.shop_url !== url) S.ui.connect = { ...CONNECT_DEFAULT, open: true, source: 'url', shop_url: url };
    else if (q.get('add') === '1' && !S.ui.connect.open) S.ui.connect = { ...CONNECT_DEFAULT, open: true };
    if (q.has('url') || q.has('add')) history.replaceState(null, '', '/shops');
    if (S.ui.connect.open) openedDrawer();
    loadShops();
  }
  if (S.route.name === 'shop') {
    loadShop(S.route.shopId);
    loadShops(); // health for the shop's header
  }
  if (S.route.name !== 'shops') S.ui.connect.open = false;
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
  });
const loadShops = () => getJson('shops', '/api/shops', (d, res) => res.ok && (S.shops = d));
const loadOverview = () => getJson('overview', '/api/overview', (d, res) => res.ok && (S.overview = d));
/** A shop's page. Forms follow the saved values until the owner edits them (then they keep the edit). */
const loadShop = (id) =>
  getJson(`shop-${id}`, `/api/shops/${encodeURIComponent(id)}`, (d, res) => {
    if (res.status === 404) {
      S.shop[id] = null;
      return;
    }
    if (res.ok) applyShop(id, d);
  });
function applyShop(id, d) {
  S.shop[id] = d;
  if (!S.ui.shopForm[id]?.dirty) S.ui.shopForm[id] = settingsForm(d.shop);
  if (!S.ui.schedForm[id]?.dirty) S.ui.schedForm[id] = scheduleForm(d.shop);
  if (!S.ui.guardForm[id]?.dirty) S.ui.guardForm[id] = guardForm(d.shop);
  if (!S.ui.apForm[id]?.dirty) S.ui.apForm[id] = autopilotForm(d.shop);
}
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
    if (text === S.runRaw) {
      // Same answer as before (a finished run): still fetch what the view needs (the Lab's shopper panel, the code).
      ensureLabData();
      ensureCode();
      return;
    }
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

const PAGES = { overview: renderOverview, shops: renderShops, shop: renderShop, runs: renderRunsPage, how: renderHow, history: renderHistory, connections: renderConnections };
const TITLES = { overview: 'Overview', shops: 'Shops', shop: 'Shop', runs: 'Runs', how: 'How it works', history: 'History', connections: 'Connections' };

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
  countUp(appEl); // KPI figures count up when their value changed (js/motion.js)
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
  document.body.classList.toggle('has-overlay', Boolean(S.ui.panel || S.ui.lightbox || S.ui.file || (S.route.name === 'shops' && S.ui.connect.open)));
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

// ---------- shops: connect, settings, schedule, start a run now ----------
const putJson = async (url, body) => {
  const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
};
const shopErr = (id, key, msg) => {
  S.ui.shopError[id] = { ...(S.ui.shopError[id] || {}), [key]: msg };
};
function setShoppers(id, n) {
  const f = S.ui.shopForm[id];
  if (!f) return;
  f.persona_count = Math.min(SHOPPERS_MAX, Math.max(SHOPPERS_MIN, n));
  f.dirty = true;
  shopErr(id, 'settings', '');
  render();
}
/** Stepper: 1 address (a shop on this server is named, not duplicated), 2 about the shop, 3 confirm. */
function connectNext(step) {
  const c = S.ui.connect;
  c.error = '';
  if (step === 1) {
    const raw = c.shop_url.trim();
    let url;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
      if (!/^https?:$/.test(url.protocol) || (!url.hostname.includes('.') && url.hostname !== 'localhost')) throw new Error('bad');
    } catch {
      c.error = raw ? `"${raw}" is not a web address. Try something like https://myshop.ro.` : 'Add your shop’s address to continue.';
      render();
      document.getElementById('connect-url')?.focus();
      return;
    }
    c.shop_url = url.origin;
    const m = serverShopFor(c.shop_url, S.shops?.shops || S.detect?.shops);
    if (m && m.in_catalogue === false) {
      // One of our shops that is not in the catalogue yet: the server path, with what the server knows about it.
      Object.assign(c, { path: 'server', pick: m.id, step: 2 });
      render();
      focusDrawer();
      return;
    }
    if (m) {
      c.match = { id: m.id, name: m.name };
      render();
      return;
    }
    c.path = 'url';
    const loc = guessLocale(c.shop_url);
    if (loc && !c.touchedLocale) [c.country, c.language] = loc;
    c.step = 2;
  } else if (step === 2 && c.path === 'server') {
    c.step = 3;
  } else if (step === 2) {
    if (!c.category.trim()) c.error = 'Say what the shop sells, so the agent can find shops like it.';
    else if (!/^[a-z]{2}$/i.test(c.country.trim())) c.error = 'Country must be a two-letter code, like RO or DE.';
    else if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(c.language.trim())) c.error = 'Language must be a code like ro or en.';
    if (c.error) {
      render();
      return;
    }
    c.step = 3;
  }
  render();
  focusDrawer();
}
/** Focus the first field of the drawer's current step (or its first button). */
function focusDrawer() {
  requestAnimationFrame(() => document.querySelector('#add-drawer .shp-connect__body input:not([type="radio"]), #add-drawer .shp-src__opt.is-on, #add-drawer .drawer__foot button[type="submit"], #add-drawer .icon-btn')?.focus());
}
let drawerReturn = null; // where focus goes back to when the drawer closes
function openedDrawer() {
  drawerReturn = document.activeElement?.closest?.('button, a') || null;
  if (S.ui.connect.source === 'hosting') loadHosting();
  focusDrawer();
}
function closeDrawer() {
  S.ui.connect = { ...CONNECT_DEFAULT };
  render();
  requestAnimationFrame(() => (drawerReturn?.isConnected ? drawerReturn : document.querySelector('.shp-addbtn'))?.focus());
}
/** "From your hosting": the connection, then its projects (only with CONSOLE_FEATURES=vercel). */
function loadHosting() {
  if (!FEATURES.vercel) return;
  if (!S.connections) {
    getJson('connections', '/api/connections', (d, res) => {
      if (!res.ok) return;
      S.connections = d;
      if (d.vercel?.connected && !S.vercel) loadVercel();
    });
  } else if (S.connections.vercel?.connected && !S.vercel) loadVercel();
}
async function connectSave() {
  const c = S.ui.connect;
  if (c.busy) return;
  c.busy = true;
  c.error = '';
  render();
  try {
    const server = c.path === 'server' && c.pick;
    const d = await post('/api/shops/connect', server ? { shop_id: c.pick } : { shop_url: c.shop_url, name: c.name, category: c.category, country: c.country, language: c.language, price_positioning: c.price_positioning });
    S.ui.connect = { ...CONNECT_DEFAULT };
    if (d.shop) applyShop(d.id, d);
    toast(server ? `${d.shop?.name || 'The shop'} is in your catalogue. Choose its run settings next.` : d.existing ? `${d.shop?.name || 'That shop'} is already here.` : `${d.shop?.name || 'Shop'} added. Choose its run settings next.`, 'done');
    loadShops();
    navigate(`/shops/${encodeURIComponent(d.id)}`);
  } catch (err) {
    c.error = err.message;
  } finally {
    c.busy = false;
    render();
  }
}
async function saveShopSettings(id) {
  const f = S.ui.shopForm[id];
  if (!f || S.ui.shopBusy[id]) return;
  if (shoppersValue(f.persona_count) == null) {
    shopErr(id, 'settings', `Shoppers in the lab must be a whole number from ${SHOPPERS_MIN} to ${SHOPPERS_MAX}.`);
    render();
    return;
  }
  S.ui.shopBusy[id] = 'settings';
  shopErr(id, 'settings', '');
  render();
  try {
    const d = await putJson(`/api/shops/${encodeURIComponent(id)}/settings`, { persona_count: Number(f.persona_count), lucky: Boolean(f.lucky), known_competitors: f.known_competitors, competitors_abroad: f.competitors_abroad !== false });
    S.ui.shopForm[id] = settingsForm(d.shop);
    applyShop(id, d);
    toast('Run settings saved. Every run of this shop uses them from now on.', 'done');
  } catch (err) {
    shopErr(id, 'settings', err.message);
  } finally {
    S.ui.shopBusy[id] = null;
    render();
  }
}
async function saveShopSchedule(id) {
  const f = S.ui.schedForm[id];
  if (!f || S.ui.shopBusy[id]) return;
  S.ui.shopBusy[id] = 'schedule';
  shopErr(id, 'schedule', '');
  render();
  try {
    const d = await putJson(`/api/shops/${encodeURIComponent(id)}/schedule`, { every: f.every, weekday: Number(f.weekday), day: Number(f.day), time: f.time, by: S.ui.by || 'owner' });
    S.ui.schedForm[id] = scheduleForm(d.shop);
    applyShop(id, d);
    toast(d.shop.schedule.every === 'off' ? 'Automatic runs are off.' : `Saved. ${d.shop.schedule_text}.`, 'done');
    loadShops();
  } catch (err) {
    shopErr(id, 'schedule', err.message);
  } finally {
    S.ui.shopBusy[id] = null;
    render();
  }
}
async function saveShopGuards(id) {
  const f = S.ui.guardForm[id];
  if (!f || S.ui.shopBusy[id]) return;
  S.ui.shopBusy[id] = 'guards';
  shopErr(id, 'guards', '');
  render();
  try {
    const { dirty, ...body } = f;
    const d = await putJson(`/api/shops/${encodeURIComponent(id)}/guards`, body);
    S.ui.guardForm[id] = guardForm(d.shop);
    applyShop(id, d);
    toast('Thresholds saved. The next scheduled run is checked against them.', 'done');
  } catch (err) {
    shopErr(id, 'guards', err.message);
  } finally {
    S.ui.shopBusy[id] = null;
    render();
  }
}
async function resumeShopSchedule(id) {
  if (S.ui.shopBusy[id]) return;
  S.ui.shopBusy[id] = 'resume';
  render();
  try {
    const d = await post(`/api/shops/${encodeURIComponent(id)}/schedule/resume`, {});
    applyShop(id, d);
    toast(`Schedule resumed. ${d.shop.schedule_text}.`, 'done');
    loadOverview();
  } catch (err) {
    shopErr(id, 'schedule', err.message);
  } finally {
    S.ui.shopBusy[id] = null;
    render();
  }
}
async function saveShopAutopilot(id) {
  const f = S.ui.apForm[id];
  const d = S.shop[id];
  if (!f || !d || S.ui.shopBusy[id]) return;
  const winnerOn = f.enabled === 'on' && f.auto_adopt_winner && !d.shop.autopilot.auto_adopt_winner;
  if (winnerOn && !window.confirm(`Turn on “Automatically make a clear winner permanent” for ${d.shop.name}?\n\nThis is your standing approval, recorded as set by “${S.ui.by || 'owner'}”: in scheduled runs, a version that clearly beats your shop with real visitors is made permanent without asking you.`)) return;
  S.ui.shopBusy[id] = 'autopilot';
  shopErr(id, 'autopilot', '');
  render();
  try {
    const r = await putJson(`/api/shops/${encodeURIComponent(id)}/autopilot`, {
      enabled: f.enabled === 'on',
      auto_adopt_winner: f.enabled === 'on' ? Boolean(f.auto_adopt_winner) : d.shop.autopilot.auto_adopt_winner,
      max_ideas: Number(f.max_ideas),
      min_confidence: Number(f.min_confidence) / 100,
      min_visitors_per_version: Number(f.min_visitors_per_version),
      max_live_days: Number(f.max_live_days),
      by: S.ui.by || 'owner',
    });
    S.ui.apForm[id] = autopilotForm(r.shop);
    applyShop(id, r);
    toast(r.shop.autopilot.enabled ? `Scheduled runs go on their own${r.shop.autopilot.auto_adopt_winner ? ', and a clear winner is made permanent' : '; you pick every winner'}.` : 'Scheduled runs ask you at every step.', 'done');
  } catch (err) {
    shopErr(id, 'autopilot', err.message);
  } finally {
    S.ui.shopBusy[id] = null;
    render();
  }
}
async function startShopRun(id) {
  // From the shop's page, or from its card in the catalogue (then the card's own "would wait" sentence).
  const entry = catalogue(S.shops).find((x) => x.id === id);
  const d = S.shop[id] || (entry ? { busy: entry.profile?.busy || null } : null);
  if (!d || S.ui.shopBusy[id]) return;
  if (d.busy && !window.confirm(`${d.busy}\n\nStart another run of this shop anyway? Only one live test per shop can run at a time.`)) return;
  S.ui.shopBusy[id] = 'start';
  shopErr(id, 'start', '');
  render();
  try {
    const r = await post(`/api/shops/${encodeURIComponent(id)}/runs`, {});
    toast('Run started with this shop’s settings. The agent is looking for shops like it.', 'running');
    loadRuns();
    navigate(`/runs/${encodeURIComponent(r.run_id)}`);
  } catch (err) {
    shopErr(id, 'start', err.message);
  } finally {
    S.ui.shopBusy[id] = null;
    render();
  }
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
  'shoppers-step': (el) => {
    const cur = shoppersValue(S.ui.shopForm[el.dataset.shop]?.persona_count) ?? 20;
    setShoppers(el.dataset.shop, cur + Number(el.dataset.dir));
  },
  'shoppers-preset': (el) => setShoppers(el.dataset.shop, Number(el.dataset.n)),
  'connect-next': (el) => connectNext(Number(el.dataset.step)),
  'connect-back': (el) => {
    const c = S.ui.connect;
    c.step = Number(el.dataset.step) || 1;
    c.error = '';
    c.match = null;
    if (c.step === 1) c.path = null;
    render();
    focusDrawer();
  },
  'connect-open': () => {
    S.ui.connect = { ...CONNECT_DEFAULT, open: true };
    openedDrawer();
    render();
    focusDrawer();
  },
  'connect-close': () => closeDrawer(),
  'connect-source': (el) => {
    const c = S.ui.connect;
    c.source = el.dataset.source;
    c.error = '';
    c.match = null;
    if (c.source === 'hosting') loadHosting();
    render();
    requestAnimationFrame(() => (c.source === 'url' ? document.getElementById('connect-url') : document.querySelector(`.shp-src__opt[data-source="${c.source}"]`))?.focus());
  },
  // A shop on this server: step 2 shows what the server already knows about it.
  'connect-pick': (el) => {
    Object.assign(S.ui.connect, { path: 'server', pick: el.dataset.shop, step: 2, error: '' });
    render();
    focusDrawer();
  },
  // A hosting project: its address and name are filled in, then the same steps as an address.
  'connect-hosting': (el) => {
    Object.assign(S.ui.connect, { source: 'hosting', shop_url: el.dataset.url, name: el.dataset.name || '', error: '', match: null });
    connectNext(1);
  },
  'connect-save': () => connectSave(),
  'shop-save-settings': (el) => saveShopSettings(el.dataset.shop),
  'shop-save-schedule': (el) => saveShopSchedule(el.dataset.shop),
  'shop-start-run': (el) => startShopRun(el.dataset.shop),
  'shop-save-guards': (el) => saveShopGuards(el.dataset.shop),
  'shop-save-autopilot': (el) => saveShopAutopilot(el.dataset.shop),
  'take-over': async (el) => {
    if (!window.confirm('Take this run over from autopilot?\n\nFrom now on every step of this run waits for you. The shop’s schedule keeps running on its own.')) return;
    el.classList.add('is-busy');
    el.disabled = true;
    try {
      const seq = ++runSeq;
      const data = await post(`/api/runs/${encodeURIComponent(el.dataset.run)}/autopilot`, { enabled: false, by: S.ui.by || 'owner' });
      S.runRaw = '';
      if (data.state) ingestRun(el.dataset.run, JSON.stringify(data.state), seq);
      toast('You took over. Every next step of this run waits for you.', 'done');
      loadRuns();
    } catch (err) {
      el.classList.remove('is-busy');
      el.disabled = false;
      toast(err.message, 'failed');
    }
  },
  'shop-resume-schedule': (el) => resumeShopSchedule(el.dataset.shop),
  'add-back': (el) => addBack(el.dataset.domain),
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
  if (ev.target.matches('[data-form="connect"]')) {
    ev.preventDefault();
    const step = S.ui.connect.step;
    if (step < 3) connectNext(step);
    else connectSave();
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
    const [form, shopId] = el.dataset.bind.split('.');
    if (form === 'connect') {
      S.ui.connect.error = '';
      if (el.dataset.bind === 'connect.shop_url') S.ui.connect.match = null;
      if (/^connect\.(country|language)$/.test(el.dataset.bind)) S.ui.connect.touchedLocale = true;
    }
    if (['shopForm', 'schedForm', 'guardForm', 'apForm'].includes(form) && S.ui[form][shopId]) {
      S.ui[form][shopId].dirty = true;
      shopErr(shopId, { shopForm: 'settings', schedForm: 'schedule', guardForm: 'guards', apForm: 'autopilot' }[form], '');
    }
    if (el.dataset.bind === 'forms.winner.adopt' && S.ui.forms.winner) S.ui.forms.winner.touched = true;
    if (el.dataset.bind.startsWith('vercel.')) S.ui.vercel.error = '';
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
  // The Add a shop drawer keeps Tab inside itself (an open Explain card, which sits outside it, still gets focus).
  if (ev.key === 'Tab' && S.ui.connect.open && !S.ui.xp) {
    const box = document.getElementById('add-drawer');
    const f = box ? [...box.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea, [tabindex]:not([tabindex="-1"])')].filter((e) => e.offsetParent !== null) : [];
    if (f.length) {
      const i = f.indexOf(document.activeElement);
      if (ev.shiftKey && (i <= 0)) {
        ev.preventDefault();
        f.at(-1).focus();
      } else if (!ev.shiftKey && (i === f.length - 1 || i < 0)) {
        ev.preventDefault();
        f[0].focus();
      }
    }
  }
  if (ev.key === 'Escape') {
    if (S.ui.xp) S.ui.xp = null;
    else if (S.ui.lightbox) S.ui.lightbox = null;
    else if (S.ui.file) S.ui.file = null;
    else if (S.ui.panel) S.ui.panel = null;
    else if (S.ui.connect.open) return closeDrawer();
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
  if (S.route.name === 'connections') loadDetect();
  if (S.route.name === 'shops') loadShops();
  if (S.route.name === 'history' && S.route.shopId) loadHistory(S.route.shopId);
}, 15000);
// Overview and a shop's page follow runs and the scheduler (a scheduled run starting, a skipped time).
setInterval(() => {
  if (S.route.name === 'overview') loadOverview();
  if (S.route.name === 'shop') loadShop(S.route.shopId);
}, 5000);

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
