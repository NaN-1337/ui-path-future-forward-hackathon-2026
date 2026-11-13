// Tiny DOM helpers: HTML escaping and an in-place "morph" so polling never resets scroll, focus, open panels or typed input.

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Attribute helper: attr('checked', true) -> ' checked'; attr('value', 3) -> ' value="3"'. */
export const attr = (name, value) => (value === false || value == null ? '' : value === true ? ` ${name}` : ` ${name}="${esc(value)}"`);

const parser = typeof DOMParser !== 'undefined' ? new DOMParser() : null;
export function parseFragment(html) {
  const doc = parser.parseFromString(`<body>${html}</body>`, 'text/html');
  return doc.body;
}

/** Replace the children of `root` with `html`, reusing existing nodes where possible. */
export function morphInto(root, html) {
  const next = parseFragment(html);
  morphChildren(root, next);
}

const keyOf = (n) => (n && n.nodeType === 1 ? n.getAttribute('data-key') : null);
const same = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName;

function syncAttrs(from, to) {
  if (from.hasAttribute('data-morph-skip')) return;
  for (const { name, value } of [...to.attributes]) {
    if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  }
  for (const { name } of [...from.attributes]) {
    if (to.hasAttribute(name)) continue;
    // The user toggles <details>; keep their choice.
    if (name === 'open' && from.nodeName === 'DETAILS') continue;
    from.removeAttribute(name);
  }
  // Form state lives in the app store and is rendered as attributes; mirror it into the live properties.
  if (from.nodeName === 'INPUT' || from.nodeName === 'TEXTAREA' || from.nodeName === 'SELECT') {
    const focused = from === document.activeElement;
    if (from.type === 'checkbox' || from.type === 'radio') {
      const want = to.hasAttribute('checked');
      if (from.checked !== want) from.checked = want;
    } else if (!focused && from.nodeName !== 'SELECT') {
      const want = from.nodeName === 'TEXTAREA' ? to.textContent : to.getAttribute('value') ?? '';
      if (from.value !== want) from.value = want;
    }
  }
  if (from.nodeName === 'OPTION') {
    const want = to.hasAttribute('selected');
    if (from.selected !== want) from.selected = want;
  }
}

export function morph(from, to) {
  if (!same(from, to) || keyOf(from) !== keyOf(to)) {
    from.replaceWith(to);
    return to;
  }
  if (from.nodeType === 3 || from.nodeType === 8) {
    if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue;
    return from;
  }
  syncAttrs(from, to);
  if (from.hasAttribute('data-morph-skip')) return from;
  if (from.nodeName === 'TEXTAREA') return from;
  morphChildren(from, to);
  return from;
}

function morphChildren(from, to) {
  const newKids = [...to.childNodes];
  const keyed = new Map();
  for (const k of from.childNodes) {
    const key = keyOf(k);
    if (key) keyed.set(key, k);
  }
  let i = 0;
  for (const nk of newKids) {
    const key = keyOf(nk);
    const cur = from.childNodes[i] || null;
    let match = null;
    if (key) {
      match = keyed.get(key) || null;
      if (match) keyed.delete(key);
    } else if (cur && !keyOf(cur) && same(cur, nk)) {
      match = cur;
    }
    if (match) {
      if (match !== cur) from.insertBefore(match, cur);
      morph(match, nk);
    } else {
      from.insertBefore(nk, cur);
    }
    i++;
  }
  while (from.childNodes.length > i) from.lastChild.remove();
}
