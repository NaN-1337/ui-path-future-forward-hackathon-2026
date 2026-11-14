// Dropdown: the console's only select control (DESIGN.md, "Dropdown"). Never render a bare <select>.
// Markup is a pure function of the store, so polling and morphInto() keep working. A hidden native <select>
// carries the data-* attributes and fires the usual bubbling "change" event, so app.js handlers stay as they were.
// While open, the root holds data-morph-skip: a poll cannot close or reset it under the user's pointer.
import { esc, attr } from './dom.js';
import { ICONS } from './ui.js';

/**
 * @param {object} o
 * @param {string} o.id        stable id (aria-controls), unique on the page
 * @param {string} o.label     accessible name (and the visible label when `visibleLabel` is set)
 * @param {string} o.value     current value
 * @param {{value:string,label:string,hint?:string,group?:string,button?:string}[]} o.options
 *        adjacent options with the same `group` form one titled group; `button` = text for the closed state (replaces label + hint there)
 * @param {string} [o.attrs]   attributes for the native select, e.g. 'data-action="switch-run"'
 * @param {'md'|'sm'} [o.size] md = form field (38px), sm = toolbar (34px)
 * @param {string} [o.cls]     extra classes on the root (layout only, e.g. width)
 * @param {boolean} [o.visibleLabel]  render the label above (stacked) the button
 * @param {string} [o.labelledby]  id of a label already on the page (instead of visibleLabel)
 */
export function dropdown({ id, label, value, options, attrs = '', size = 'md', cls = '', visibleLabel = false, labelledby = '' }) {
  const cur = options.find((o) => o.value === value) || options[0] || { value: '', label: '' };
  const native = `<select class="dd__native" tabindex="-1" aria-hidden="true" ${attrs}>${options
    .map((o) => `<option value="${esc(o.value)}"${attr('selected', o.value === cur.value)}>${esc(o.label)}</option>`)
    .join('')}</select>`;
  let lastGroup;
  let inGroup = false;
  const items = options
    .map((o, i) => {
      let head = '';
      if (o.group !== lastGroup) {
        if (inGroup) head += '</div>';
        inGroup = o.group !== undefined;
        if (inGroup) head += `<div class="dd__group" role="group" aria-label="${esc(o.group)}"><p class="dd__group-label" aria-hidden="true">${esc(o.group)}</p>`;
      }
      lastGroup = o.group;
      const sel = o.value === cur.value;
      return `${head}<div class="dd__opt${sel ? ' is-selected' : ''}" role="option" id="${esc(id)}-o${i}" data-value="${esc(o.value)}"${o.button ? ` data-button="${esc(o.button)}"` : ''} aria-selected="${sel}">
        <span class="dd__opt-label">${esc(o.label)}</span>${o.hint ? `<span class="dd__opt-hint">${esc(o.hint)}</span>` : ''}<span class="dd__tick">${ICONS.check}</span></div>`;
    })
    .join('');
  const named = labelledby || (visibleLabel ? `${id}-l` : '');
  return `<div class="dd dd--${size}${cls ? ` ${cls}` : ''}" data-dd>
    ${visibleLabel ? `<span class="dd__label" id="${esc(id)}-l">${esc(label)}</span>` : ''}
    <button type="button" class="dd__btn" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="${esc(id)}" ${named ? `aria-labelledby="${esc(named)} ${esc(id)}-v"` : `aria-label="${esc(label)}"`}>
      <span class="dd__value" id="${esc(id)}-v">${esc(cur.button || cur.label)}</span>${cur.hint && !cur.button ? `<span class="dd__hint">${esc(cur.hint)}</span>` : ''}${ICONS.down}
    </button>
    <div class="dd__pop" id="${esc(id)}" role="listbox" aria-label="${esc(label)}" hidden>${items}${inGroup ? '</div>' : ''}</div>
    ${native}
  </div>`;
}

// ---------- behaviour (one set of delegated listeners for every dropdown) ----------
const opts = (dd) => [...dd.querySelectorAll('.dd__opt')];
const btnOf = (dd) => dd.querySelector('.dd__btn');
const popOf = (dd) => dd.querySelector('.dd__pop');
const isOpen = (dd) => dd.classList.contains('is-open');
let typed = '';
let typedAt = 0;

function setActive(dd, el, { scroll = true } = {}) {
  for (const o of opts(dd)) o.classList.toggle('is-active', o === el);
  const btn = btnOf(dd);
  if (el) {
    btn.setAttribute('aria-activedescendant', el.id);
    if (scroll) el.scrollIntoView({ block: 'nearest' });
  } else btn.removeAttribute('aria-activedescendant');
}

function open(dd) {
  for (const other of document.querySelectorAll('.dd.is-open')) if (other !== dd) close(other);
  const pop = popOf(dd);
  dd.setAttribute('data-morph-skip', '');
  dd.classList.add('is-open');
  pop.hidden = false;
  btnOf(dd).setAttribute('aria-expanded', 'true');
  // Open upwards when the space below cannot hold the list.
  const r = dd.getBoundingClientRect();
  const want = Math.min(pop.scrollHeight, 320);
  dd.classList.toggle('dd--up', window.innerHeight - r.bottom < want + 12 && r.top > window.innerHeight - r.bottom);
  // Align to the right edge when the list would run off the screen.
  dd.classList.remove('dd--end');
  dd.classList.toggle('dd--end', pop.getBoundingClientRect().right > document.documentElement.clientWidth - 8);
  setActive(dd, dd.querySelector('.dd__opt.is-selected') || opts(dd)[0]);
}

function close(dd, { focus = false } = {}) {
  dd.classList.remove('is-open', 'dd--up', 'dd--end');
  popOf(dd).hidden = true;
  const btn = btnOf(dd);
  btn.setAttribute('aria-expanded', 'false');
  setActive(dd, null);
  dd.removeAttribute('data-morph-skip');
  if (focus) btn.focus();
}

function choose(dd, el) {
  const native = dd.querySelector('.dd__native');
  const changed = native.value !== el.dataset.value;
  for (const o of opts(dd)) {
    o.classList.toggle('is-selected', o === el);
    o.setAttribute('aria-selected', String(o === el));
  }
  dd.querySelector('.dd__value').textContent = el.dataset.button || el.querySelector('.dd__opt-label').textContent;
  dd.querySelector('.dd__hint')?.remove();
  close(dd, { focus: true });
  if (!changed) return;
  native.value = el.dataset.value;
  native.dispatchEvent(new Event('change', { bubbles: true }));
}

function move(dd, step) {
  const list = opts(dd);
  const i = list.findIndex((o) => o.classList.contains('is-active'));
  const next = step === 'first' ? 0 : step === 'last' ? list.length - 1 : Math.max(0, Math.min(list.length - 1, i + step));
  setActive(dd, list[next]);
}

function typeahead(dd, ch) {
  const now = Date.now();
  clearTimeout(typeahead.t);
  typeahead.t = setTimeout(() => (typed = ''), 700);
  typed = now - typedAt > 700 ? ch : typed + ch;
  typedAt = now;
  const list = opts(dd);
  const hit = list.find((o) => o.textContent.trim().toLowerCase().startsWith(typed)) || list.find((o) => o.textContent.toLowerCase().includes(typed));
  if (hit) {
    if (!isOpen(dd)) open(dd);
    setActive(dd, hit);
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.dd__btn');
    if (btn) {
      const dd = btn.closest('.dd');
      isOpen(dd) ? close(dd) : open(dd);
      return;
    }
    const opt = ev.target.closest('.dd__opt');
    if (opt) choose(opt.closest('.dd'), opt);
  });
  document.addEventListener('pointerdown', (ev) => {
    for (const dd of document.querySelectorAll('.dd.is-open')) if (!dd.contains(ev.target)) close(dd);
  });
  document.addEventListener('pointermove', (ev) => {
    const opt = ev.target.closest?.('.dd__opt');
    if (opt && !opt.classList.contains('is-active')) setActive(opt.closest('.dd'), opt, { scroll: false });
  });
  // Capture phase: the dropdown handles its keys before app.js shortcuts ("?" = Explain, Escape = close panel).
  document.addEventListener('keydown', (ev) => {
    const btn = ev.target.closest?.('.dd__btn');
    if (!btn) return;
    const dd = btn.closest('.dd');
    const k = ev.key;
    const char = k.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey;
    const take = () => {
      ev.preventDefault();
      ev.stopPropagation();
    };
    if (!isOpen(dd)) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(k)) {
        take();
        open(dd);
      } else if (char) {
        take();
        typeahead(dd, k.toLowerCase());
      }
      return;
    }
    const keys = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8, Home: 'first', End: 'last' };
    if (k in keys) {
      take();
      move(dd, keys[k]);
    } else if (k === 'Enter' || (k === ' ' && !typed)) {
      take();
      const a = dd.querySelector('.dd__opt.is-active');
      if (a) choose(dd, a);
    } else if (k === 'Escape') {
      take();
      close(dd, { focus: true });
    } else if (k === 'Tab') close(dd);
    else if (char) {
      take();
      typeahead(dd, k.toLowerCase());
    }
  }, true);
  window.addEventListener('resize', () => document.querySelectorAll('.dd.is-open').forEach((dd) => close(dd)));
}
