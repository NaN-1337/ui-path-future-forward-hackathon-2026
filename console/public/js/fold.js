// Collapsible cards ("fold"): a card shows its essentials, and a "Details" button opens the rest underneath it.
// Open/closed is remembered per card for this browser tab (sessionStorage), so polling, moving between steps and coming
// back keep it. The body's content is rendered only while it is open, so Explain markers, lazy images and gallery items
// inside it exist only when they can be seen. Rules: console/DESIGN.md ("Fold").
import { esc } from './dom.js';
import { ICONS } from './ui.js';

const KEY = 'splitpath.folds';
const store = (() => {
  try {
    return globalThis.sessionStorage || null;
  } catch {
    return null;
  }
})();
let open = (() => {
  try {
    return JSON.parse(store?.getItem(KEY) || '{}') || {};
  } catch {
    return {};
  }
})();
const save = () => {
  try {
    store?.setItem(KEY, JSON.stringify(open));
  } catch {
    // private mode: keep it in memory only
  }
};

/** Is the card with this key open? Keys are stable per card, e.g. "pattern:<run>:<id>". */
export const isOpen = (key) => open[key] === true;
export function toggleFold(key) {
  if (open[key]) delete open[key];
  else open[key] = true;
  save();
}
/** Tests only: forget every remembered card. */
export function resetFolds(state = {}) {
  open = { ...state };
}

const domId = (key, where) => `fold-${where ? `${where}-` : ''}${String(key).replace(/[^a-zA-Z0-9_-]/g, '_')}`;

/**
 * The toggle: always the same size and place, so opening never moves the card's head. `name` says what it opens for a
 * screen reader ("Details: Homepage service bar"); `where` keeps DOM ids unique when the same card shows on the page and
 * in an approval panel at once.
 */
export function foldButton(key, { name = '', where = '', text = 'Details' } = {}) {
  const o = isOpen(key);
  return `<button type="button" class="btn btn--quiet btn--sm fold-btn" data-action="fold" data-fold="${esc(key)}" aria-expanded="${o}" aria-controls="${domId(key, where)}"${name ? ` aria-label="${esc(text)}: ${esc(name)}"` : ''}>${ICONS.chevron}<span>${esc(text)}</span></button>`;
}

/** The part that opens. Closed: an empty, hidden placeholder (the button's aria-controls target). */
export function foldBody(key, html, { where = '', cls = '' } = {}) {
  const o = isOpen(key);
  return `<div class="fold-body${cls ? ` ${cls}` : ''}" id="${domId(key, where)}" data-fold-body="${esc(key)}"${o ? '' : ' hidden'}>${o ? html : ''}</div>`;
}
