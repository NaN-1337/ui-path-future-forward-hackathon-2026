// Shared bits of UI: status icons, pills, chips, formatting, human names for steps and models.
import { esc } from './dom.js';
import { shortLine } from './labwords.js';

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
// Log steps that are pipeline steps use the pipeline's names (Competitors, Captures, Patterns, Variants, Lab, Live test).
export const STEP_NAMES = {
  start: 'Start',
  discovery: 'Competitors',
  research: 'Research',
  approval: 'Approval',
  capture: 'Captures',
  patterns: 'Patterns',
  build: 'Variants',
  lab: 'Lab',
  decide: 'Decide',
  revise: 'Revise',
  golive: 'Go live',
  live: 'Live test',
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
/** Where a pattern idea came from (patterns.json origin, lucky mode). */
export const ORIGIN_COPY = {
  niche: { label: 'Niche', tone: 'neutral', title: 'Seen on competitors in your niche' },
  cross_niche: { label: 'New for your niche', tone: 'cross', title: 'Seen on top shops outside your niche; no competitor does it yet' },
  research: { label: 'From research', tone: 'research', title: 'Recommended by published research, maybe not seen on any shop' },
};
export const STRENGTH_COPY = {
  strong: { label: 'Strong evidence', tone: 'done', title: 'A controlled study or a large benchmark' },
  moderate: { label: 'Moderate evidence', tone: 'warn', title: 'A case study' },
  weak: { label: 'Weak evidence', tone: 'neutral', title: 'Expert opinion' },
};
export const OUTCOME_COPY = {
  adopted: { label: 'Adopted', tone: 'people' },
  won_live: { label: 'Won live', tone: 'done' },
  beat_control_not_picked: { label: 'Beat current shop, not picked', tone: 'done' },
  lost_live: { label: 'Lost live', tone: 'fail' },
  promoted_not_live: { label: 'Promoted, not sent live', tone: 'done' },
  inconclusive: { label: 'Inconclusive', tone: 'warn' },
  dropped: { label: 'Dropped', tone: 'fail' },
  proposed_only: { label: 'Suggested only', tone: 'neutral' },
  new: { label: 'New', tone: 'neutral' },
};
/** Only http(s) links from data files become clickable. */
export const safeHref = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);

/** The seven pipeline steps as a compact stepper with state colours (Shops page, runs). */
export function miniSteps(stages, { labels = true } = {}) {
  if (!stages?.length) return '';
  const words = { pending: 'not started', running: 'working', waiting: 'needs you', done: 'done', failed: 'failed', stopped: 'stopped', paused: 'paused' };
  return `<ol class="msteps${labels ? '' : ' msteps--bare'}" aria-label="Pipeline">${stages
    .map((s) => `<li class="msteps__s msteps__s--${esc(s.state)}" title="${esc(s.label || s.key)}: ${esc(words[s.state] || s.state)}"><i aria-hidden="true"></i>${labels ? `<span>${esc(s.label || s.key)}</span>` : `<span class="sr-only">${esc(s.label || s.key)}: ${esc(words[s.state] || s.state)}</span>`}</li>`)
    .join('')}</ol>`;
}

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

// ---------- honest lab numbers (lab v3: effect in points, confidence grouped by model family) ----------
/** Confidence word: how far from an even split (0.50 = no idea). high ≥0.90 or ≤0.10, medium ≥0.80 or ≤0.20, else low. */
export function confidenceLevel(c) {
  if (c == null || !Number.isFinite(c)) return null;
  const d = Math.abs(c - 0.5);
  return d >= 0.4 - 1e-9 ? 'high' : d >= 0.3 - 1e-9 ? 'medium' : 'low';
}
/** "+0.8" / "−1.2" / "0.0": one decimal, real minus sign. */
export const signedPoints = (x) => (x == null || !Number.isFinite(x) ? '–' : `${x > 0.049 ? '+' : x < -0.049 ? '−' : ''}${Math.abs(x).toFixed(1)}`);
/**
 * The lab's result for one variant in one plain line (a lab file, a log entry's input or a history event's data):
 * "Clear win · rated it higher (+1.4 out of 10)" — the overall verdict (labwords.js: votes and browsing together, the
 * number the decision used) and the rating difference. Results scored before lab v3: "… · scored before the lab measured
 * how sure it is". The old `probability` is never shown as a chance. Effect falls back to mean_diff × 10.
 */
export function labScore(r) {
  if (!r || typeof r !== 'object') return { effect: null, confidence: null, level: null, computed: false, flags: [], text: '–' };
  const effect = Number.isFinite(r.effect_points) ? r.effect_points : Number.isFinite(r.mean_diff) ? Math.round(r.mean_diff * 1000) / 100 : null;
  // Lab v3 always writes both. A confidence without an effect is an old result relabelled (the runner logs
  // `confidence: result.confidence ?? result.probability`), so it is not computed.
  const computed = Number.isFinite(r.confidence) && Number.isFinite(r.effect_points);
  const confidence = computed ? r.confidence : null;
  const level = confidenceLevel(confidence);
  return { effect, confidence, level, computed, flags: Array.isArray(r.flags) ? r.flags : [], text: shortLine(r) };
}
/** Short labels for the lab's warning flags (agent/lab verdict.js), shown as amber chips. */
export const FLAG_LABEL = {
  stale_panel: ['Built for another shop', 'These shoppers were generated for another shop: rescore with this shop’s own panel'],
  low_relevance: ['Neither page relevant', 'Shoppers rated both pages 2.5/10 or less: check the shopper panel'],
  few_valid_votes: ['Few usable votes', 'Too few valid answers: read the result loosely'],
  families_disagree: ['Model families disagree', 'The AI model families disagree on the direction'],
  majority_no_difference: ['Most saw no difference', 'Most shoppers saw no real difference between the pages'],
  small_effect: ['Small difference', 'Shoppers rated it less than +0.5 out of 10 higher: too small to recommend it'],
};
export const flagChips = (flags) =>
  (flags || []).map((f) => chip(FLAG_LABEL[f]?.[0] || String(f).replace(/_/g, ' '), 'warn', ` title="${esc(FLAG_LABEL[f]?.[1] || '')}" data-flag="${esc(f)}"`)).join('');
/** One inline line: "Clear win · rated it higher (+0.8 out of 10)" plus amber flag chips. */
export const labScoreHtml = (r) => {
  const s = labScore(r);
  return `<span class="labscore${s.computed ? '' : ' labscore--old'}" data-labscore>${esc(s.text)}</span>${flagChips(s.flags)}`;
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
  person: svg('<rect x="5.5" y="2.5" width="5" height="5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3 14v-3h10v3" fill="none" stroke="currentColor" stroke-width="1.5"/>'),
  agent: svg('<rect x="2.5" y="4.5" width="11" height="8" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="5.3" y="7.3" width="1.8" height="1.8" fill="currentColor"/><rect x="8.9" y="7.3" width="1.8" height="1.8" fill="currentColor"/><path d="M8 2v2.5" stroke="currentColor" stroke-width="1.5"/>'),
  menu: svg('<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" stroke-width="1.6"/>'),
  activity: svg('<path d="M1.5 8.5h3l2-5 3 9 2-4h3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square"/>'),
  arrowDown: svg('<path d="M8 3v9M4 8.5l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/>'),
  plus: svg('<path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.8"/>'),
  minus: svg('<path d="M3 8h10" stroke="currentColor" stroke-width="1.8"/>'),
  lock: svg('<rect x="3.5" y="7" width="9" height="6.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.5 7V4.5h5V7" fill="none" stroke="currentColor" stroke-width="1.5"/>'),
  unlock: svg('<rect x="3.5" y="7" width="9" height="6.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.5 7V4.5h5V5.5" fill="none" stroke="currentColor" stroke-width="1.5"/>'),
  shop: svg('<path d="M2.5 6.5h11V13.5h-11zM2 6.5l1.5-3.5h9L14 6.5" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="6.5" y="9.5" width="3" height="4" fill="none" stroke="currentColor" stroke-width="1.4"/>'),
  history: svg('<path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v3h3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/><path d="M8 5v3.5l2.5 1.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/>'),
  plug: svg('<path d="M6 2.5v3M10 2.5v3M4.5 5.5h7v3a3.5 3.5 0 0 1-7 0zM8 12v2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/>'),
  research: svg('<path d="M3 2.5h7l3 3v8H3z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 7h5M5.5 9.5h5M5.5 12h3" stroke="currentColor" stroke-width="1.3"/>'),
  reload: svg('<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square"/>'),
  more: svg('<rect x="2.5" y="7" width="2.2" height="2.2" fill="currentColor"/><rect x="6.9" y="7" width="2.2" height="2.2" fill="currentColor"/><rect x="11.3" y="7" width="2.2" height="2.2" fill="currentColor"/>'),
  dashboard: svg('<rect x="2.5" y="2.5" width="4.5" height="4.5" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="9" y="2.5" width="4.5" height="4.5" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="2.5" y="9" width="4.5" height="4.5" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="9" y="9" width="4.5" height="4.5" fill="none" stroke="currentColor" stroke-width="1.4"/>'),
  calendar: svg('<rect x="2.5" y="3.5" width="11" height="10" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" stroke="currentColor" stroke-width="1.4"/><rect x="9" y="9" width="2.2" height="2.2" fill="currentColor"/>'),
  quote: svg('<path d="M3 4h4v4H5v3H3zM9 4h4v4h-2v3H9z" fill="currentColor"/>'),
  // Overview and Shops (same square-cut line style)
  globe: svg('<rect x="2.5" y="2.5" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.5 8h11M8 2.5c-2 2-2 9 0 11M8 2.5c2 2 2 9 0 11" fill="none" stroke="currentColor" stroke-width="1.3"/>'),
  server: svg('<rect x="2.5" y="2.5" width="11" height="4.5" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="2.5" y="9" width="11" height="4.5" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="4.5" y="4.1" width="1.6" height="1.4" fill="currentColor"/><rect x="4.5" y="10.6" width="1.6" height="1.4" fill="currentColor"/>'),
  bolt: svg('<path d="M9.5 1.5L3.5 9h4l-1 5.5 6-7.5h-4z" fill="none" stroke="currentColor" stroke-width="1.4"/>'),
  live: svg('<rect x="6.5" y="6.5" width="3" height="3" fill="currentColor"/><path d="M4.2 4.2a5.4 5.4 0 0 0 0 7.6M11.8 4.2a5.4 5.4 0 0 1 0 7.6M2.1 2.1a8.4 8.4 0 0 0 0 11.8M13.9 2.1a8.4 8.4 0 0 1 0 11.8" fill="none" stroke="currentColor" stroke-width="1.4"/>'),
  coin: svg('<rect x="2.5" y="3.5" width="11" height="9" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 5v6M9.8 6.3H7.1a1.1 1.1 0 0 0 0 2.2h1.8a1.1 1.1 0 0 1 0 2.2H6.2" fill="none" stroke="currentColor" stroke-width="1.3"/>'),
  search: svg('<rect x="2.5" y="2.5" width="8" height="8" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 10.5l3 3" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/>'),
  inbox: svg('<path d="M2.5 8.5l2-5.5h7l2 5.5v5h-11zM2.5 8.5h3.5l.8 1.6h2.4l.8-1.6h3.5" fill="none" stroke="currentColor" stroke-width="1.4"/>'),
  sliders: svg('<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" stroke-width="1.3"/><rect x="9" y="3" width="2.6" height="3" fill="currentColor"/><rect x="4.2" y="6.5" width="2.6" height="3" fill="currentColor"/><rect x="8" y="10" width="2.6" height="3" fill="currentColor"/>'),
  shield: svg('<path d="M8 1.8l5.2 2v4c0 3.2-2.3 5.2-5.2 6.4C5.1 13 2.8 11 2.8 7.8v-4z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.6 8l1.8 1.8 3.2-3.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/>'),
  palette: svg('<rect x="2.5" y="2.5" width="5" height="5" fill="currentColor"/><rect x="8.5" y="2.5" width="5" height="5" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="2.5" y="8.5" width="5" height="5" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="8.5" y="8.5" width="5" height="5" fill="currentColor"/>'),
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

/** Placeholder in the shape of content that is still loading (DESIGN.md, "Loading states"). Hidden from screen readers. */
export function skeleton({ lines = 3, title = true, block = false } = {}) {
  return `<div class="skel-stack" aria-hidden="true">${title ? '<span class="skel skel--title"></span>' : ''}${block ? '<span class="skel skel--block"></span>' : ''}<div>${'<span class="skel skel--line"></span>'.repeat(lines)}</div></div>`;
}

/**
 * Who started a run: "Scheduled · weekly" (calendar, teal: the console's scheduler) or "Manual" (person, ink: you).
 * Takes a run summary, a run state or a brief; briefs without `trigger` are manual.
 */
export function triggerBadge(r, { short = false } = {}) {
  const b = r?.brief || r || {};
  const scheduled = (r?.trigger || b.trigger) === 'scheduled';
  if (!scheduled) return `<span class="tag tag--people" title="Started by hand (Start a run now)">${ICONS.person}<span>Manual</span></span>`;
  const text = String(b.schedule || r?.schedule || '');
  const every = /^Every day/.test(text) ? 'daily' : /^Every week/.test(text) ? 'weekly' : /^Every 2 weeks/.test(text) ? 'every 2 weeks' : /^Every month/.test(text) ? 'monthly' : '';
  // Autopilot (the owner's standing approval) shows on the badge; a run the owner took over says so.
  const rule = Boolean(b.options?.autopilot?.enabled);
  const on = rule && r?.autopilot !== false;
  const mode = on ? 'autopilot' : rule ? 'you took over' : every;
  return `<span class="tag tag--agent" title="${esc(`${text ? `Started by the schedule: ${text}` : 'Started by the schedule'}${on ? '. Autopilot: steps are approved for you when their checks pass' : rule ? '. You took it over from autopilot' : ''}`)}">${ICONS.calendar}<span>${short || !mode ? 'Scheduled' : `Scheduled · ${mode}`}</span></span>`;
}

/**
 * A shop's home page in a small browser frame (components/frame.css). thumb: /api/shops/<id>/thumb (shops on this server);
 * without it the frame shows the name's initial on a light ground and a globe (a site that is not on this server).
 * The 10-minute bucket matches the server's thumbnail cache and keeps the URL stable between polls.
 */
export function siteFrame({ thumb = null, host: h = '', name = '', small = false, cls = '' } = {}) {
  const bar = `<span class="site-frame__bar" aria-hidden="true"><i></i><i></i><i></i><span class="site-frame__host">${esc(h)}</span></span>`;
  if (!thumb) {
    const letter = esc(String(name || h || '?').trim().charAt(0).toUpperCase());
    return `<span class="site-frame site-frame--blank${small ? ' site-frame--sm' : ''}${cls ? ` ${cls}` : ''}">${bar}<span class="site-frame__view" role="img" aria-label="${esc(`No preview of ${name || h}`)}"><span>${letter}</span>${ICONS.globe}</span></span>`;
  }
  const bucket = Math.floor(Date.now() / 600000);
  return `<span class="site-frame${small ? ' site-frame--sm' : ''}${cls ? ` ${cls}` : ''}">${bar}<span class="site-frame__view"><img src="${esc(thumb)}?t=${bucket}" alt="${esc(`Home page of ${name || h}`)}" loading="lazy" decoding="async" width="320" height="200"></span></span>`;
}

