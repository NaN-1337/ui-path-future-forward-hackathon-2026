// Motion helpers for the Overview and Shops (console/DESIGN.md §6, Geist-style: quick, ease-out, only when data changes).
// countUp(): a KPI value ([data-count]) counts from its previous value (0 the first time) to the new one. It runs only when
// the number changed since the last render, so polling never replays it. Reduced motion: the value is simply shown.

const seen = new WeakMap(); // element -> the number it last counted to
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = (n, kind) => (kind === 'money' ? (n === 0 ? '$0' : n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`) : Math.round(n).toLocaleString('en-US'));

/** Count up every [data-count] under root whose value changed. data-format: int (default) or money. */
export function countUp(root = document, ms = 600) {
  for (const el of root.querySelectorAll('[data-count]')) {
    const to = Number(el.dataset.count);
    if (!Number.isFinite(to)) continue;
    const from = seen.has(el) ? seen.get(el) : 0;
    if (from === to) continue;
    seen.set(el, to);
    if (reduced() || to === 0) continue;
    const kind = el.dataset.format || 'int';
    const final = el.textContent;
    const t0 = performance.now();
    const step = (t) => {
      // A newer render may count this element to another value: then this animation stops.
      if (seen.get(el) !== to || !el.isConnected) return;
      const k = Math.min(1, (t - t0) / ms);
      const e = 1 - (1 - k) ** 3; // ease-out cubic
      el.textContent = k >= 1 ? final : fmt(from + (to - from) * e, kind);
      if (k < 1) requestAnimationFrame(step);
    };
    el.textContent = fmt(from, kind);
    requestAnimationFrame(step);
  }
}
