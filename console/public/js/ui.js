// Shared bits of UI: status icons, pills, chips, formatting, human names for steps and models.
import { esc } from './dom.js';

// ---------- formatting ----------
export const pct = (x, digits = 0) => (x == null || !Number.isFinite(x) ? '–' : `${(x * 100).toFixed(digits)}%`);
export const money = (x) => (x == null || !Number.isFinite(x) ? '–' : x === 0 ? '$0' : x < 0.0005 ? '<$0.001' : x < 0.1 ? `$${x.toFixed(3)}` : `$${x.toFixed(2)}`);
export const num = (x) => (x == null || !Number.isFinite(Number(x)) ? '–' : Number(x).toLocaleString('en-US'));
export const prob = (p) => (p == null ? '–' : p >= 0.995 || p <= 0.005 ? p.toFixed(3) : p.toFixed(2));

export function clock(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
export function dateTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return sameDay ? `Today, ${time}` : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
}
export function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '–';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m) return `${m}m ${String(sec).padStart(2, '0')}s`;
  return `${sec}s`;
}
export function ago(ts) {
  if (!ts) return '';
  const s = Math.round((Date.now() - new Date(ts).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return dateTime(ts);
}
export const host = (url) => {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return String(url || '');
  }
};

// ---------- names ----------
export const STEP_NAMES = {
  start: 'Start',
  discovery: 'Discover',
  approval: 'Approval',
  capture: 'Capture',
  patterns: 'Patterns',
  build: 'Build',
  lab: 'Lab',
  decide: 'Decide',
  revise: 'Revise',
  golive: 'Go live',
  live: 'Live',
  winner: 'Winner',
  done: 'Done',
  error: 'Error',
};
export const GATE_COPY = {
  competitors: { n: 1, title: 'Pick the shops to learn from', cta: 'Approve shops', short: 'Pick shops', banner: 'pick the shops to learn from' },
  patterns: { n: 2, title: 'Pick 3–4 ideas to build', cta: 'Build these', short: 'Pick ideas', banner: 'pick the ideas to build' },
  golive: { n: 3, title: 'Choose what goes live', cta: 'Go live', short: 'Approve go-live', banner: 'choose what goes live' },
  winner: { n: 4, title: 'Pick the winner', cta: 'Pick winner', short: 'Pick winner', banner: 'pick the winner' },
};
export const PAGE_NAMES = { home: 'Home', category: 'Category', product: 'Product', cart: 'Cart' };
export const TYPE_NAMES = {
  banner: 'Banner',
  catalogue_highlight: 'Catalogue highlight',
  popup: 'Popup',
  rewards: 'Rewards',
  offer_framing: 'Offer framing',
  takeover: 'Takeover',
  benefits: 'Benefits',
  carousel: 'Carousel',
  proof: 'Social proof',
};
export const DECISION_COPY = {
  promote: { label: 'Promote', words: 'Shoppers clearly prefer it. We recommend it for the live test.', tone: 'done' },
  revise: { label: 'Revise', words: 'Shoppers are split. We improve it with their objections and test it again.', tone: 'warn' },
  drop: { label: 'Drop', words: 'Shoppers prefer your current shop. We recommend leaving it out.', tone: 'fail' },
  ask: { label: 'Your call', words: 'Still unclear after a revision, so you decide whether it goes live.', tone: 'wait' },
};

/** "anthropic/claude-haiku-5.5" -> "Claude Haiku 5.5" */
export function modelName(id) {
  if (!id) return 'unknown model';
  const base = String(id).split('/').pop();
  return base
    .split('-')
    .map((w) => (/^gpt$/i.test(w) ? 'GPT' : /^\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
    .replace(/GPT (\d)/, 'GPT-$1');
}

// ---------- icons (simple square-cut line glyphs; the UiPath icon library is not bundled) ----------
const svg = (body, cls = 'ic', vb = '0 0 16 16') => `<svg class="${cls}" viewBox="${vb}" aria-hidden="true" focusable="false">${body}</svg>`;
export const ICONS = {
  check: svg('<path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square"/>'),
  cross: svg('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square"/>'),
  bang: svg('<path d="M8 3.5v6" stroke="currentColor" stroke-width="2.2"/><rect x="6.9" y="11.2" width="2.2" height="2.2" fill="currentColor"/>'),
  dash: svg('<path d="M4 8h8" stroke="currentColor" stroke-width="2"/>'),
  pause: svg('<path d="M5.5 4v8M10.5 4v8" stroke="currentColor" stroke-width="2.2"/>'),
  chevron: svg('<path d="M6 3.5l4.5 4.5L6 12.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/>'),
  down: svg('<path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/>'),
  close: svg('<path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/>'),
  external: svg('<path d="M9 3h4v4M13 3L7.5 8.5M11 9.5V13H3V5h3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square"/>'),
  file: svg('<path d="M4 2.5h5l3 3v8H4z M9 2.5v3h3" fill="none" stroke="currentColor" stroke-width="1.4"/>'),
  image: svg('<rect x="2.5" y="3.5" width="11" height="9" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 11l3.5-3.5 2.5 2.5 1.5-1.5L13 11" fill="none" stroke="currentColor" stroke-width="1.4"/>'),
  phone: svg('<rect x="5" y="2" width="6" height="12" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="7.2" y="11.3" width="1.6" height="1.2" fill="currentColor"/>'),
  desktop: svg('<rect x="2" y="3" width="12" height="8" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6 13.5h4M8 11v2.5" stroke="currentColor" stroke-width="1.4"/>'),
  play: svg('<path d="M5 3.5v9l7-4.5z" fill="currentColor"/>'),
  replay: svg('<path d="M3.5 8a4.5 4.5 0 1 0 1.4-3.3M3.5 2.5v3h3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square"/>'),
  person: svg('<rect x="5.5" y="2.5" width="5" height="5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3 14v-3h10v3" fill="none" stroke="currentColor" stroke-width="1.5"/>'),
  agent: svg('<rect x="2.5" y="4.5" width="11" height="8" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="5.3" y="7.3" width="1.8" height="1.8" fill="currentColor"/><rect x="8.9" y="7.3" width="1.8" height="1.8" fill="currentColor"/><path d="M8 2v2.5" stroke="currentColor" stroke-width="1.5"/>'),
  menu: svg('<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" stroke-width="1.6"/>'),
  activity: svg('<path d="M1.5 8.5h3l2-5 3 9 2-4h3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square"/>'),
  arrowDown: svg('<path d="M8 3v9M4 8.5l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/>'),
};

/** Square status icon. state: pending | running | waiting | done | failed | stopped | paused | warn | queued */
export function statusIcon(state, { label = true, size = '' } = {}) {
  const map = {
    pending: ['pending', '', 'Not started'],
    queued: ['pending', '', 'Queued'],
    running: ['running', '<i></i><i></i><i></i><i></i>', 'Running'],
    voting: ['running', '<i></i><i></i><i></i><i></i>', 'Voting'],
    building: ['running', '<i></i><i></i><i></i><i></i>', 'Building'],
    waiting: ['waiting', ICONS.bang, 'Needs you'],
    done: ['done', ICONS.check, 'Done'],
    failed: ['failed', ICONS.cross, 'Failed'],
    error: ['failed', ICONS.cross, 'Error'],
    stopped: ['stopped', ICONS.dash, 'Stopped'],
    paused: ['paused', ICONS.pause, 'Paused'],
    warn: ['warn', ICONS.bang, 'Warning'],
  };
  const [cls, inner, text] = map[state] || map.pending;
  return `<span class="si si--${cls}${size ? ` si--${size}` : ''}" role="img"${label ? ` aria-label="${esc(text)}"` : ' aria-hidden="true"'}>${inner}</span>`;
}

export const RUN_STATUS = {
  running: ['running', 'Running'],
  waiting: ['waiting', 'Needs you'],
  done: ['done', 'Done'],
  stopped: ['stopped', 'Stopped'],
  error: ['failed', 'Failed'],
  paused: ['paused', 'Paused'],
};
export function statusPill(status, id = '') {
  const [state, text] = RUN_STATUS[status] || ['pending', status];
  return `<span class="pill pill--${state}"${id ? ` id="${id}"` : ''} data-status="${esc(status)}">${statusIcon(state, { label: false, size: 'sm' })}<span>${esc(text)}</span></span>`;
}

export const chip = (text, tone = '', extra = '') => `<span class="chip${tone ? ` chip--${tone}` : ''}"${extra}>${esc(text)}</span>`;

/** Short, human name of a variant: its pattern title. */
export function variantName(run, vid) {
  if (!vid) return '';
  if (vid === 'control') return 'Current shop';
  const ph = run?.phases?.[vid];
  if (ph?.title) return ph.title;
  const v = run?.variants?.[vid];
  const p = run?.patterns?.patterns?.find((x) => x.id === v?.pattern_id || vid.startsWith(`v-${x.id}-`));
  return p?.title || vid;
}

export const fileUrl = (runId, p) => `/runs/${encodeURIComponent(runId)}/files/${String(p).split('/').map(encodeURIComponent).join('/')}`;

/** Diagonal stepped pixel run (one unit size), used sparingly as the brand's structural motif. */
export function pixels(cells, cls = '') {
  return `<div class="px ${cls}" aria-hidden="true">${cells.map(([c, r, tone]) => `<i style="--c:${c};--r:${r}"${tone ? ` class="${tone}"` : ''}></i>`).join('')}</div>`;
}

export const headline = (text, tag = 'h1', cls = 'h1') => {
  const t = String(text);
  const body = t.endsWith('.') ? `${esc(t.slice(0, -1))}<span class="uip-stop">.</span>` : esc(t);
  return `<${tag} class="${cls}">${body}</${tag}>`;
};
