// Image gallery for every screenshot in the console. Opening a thumbnail collects its group (the closest
// [data-gallery] container, in reading order) so you can move through it with the arrow buttons, ← / →,
// clicks on the left or right half of the image, or a swipe; Esc closes. Double-click (or Z, or the
// "Actual size" button) shows the image at 100%, and dragging pans around tall full-page screenshots.
import { esc } from './dom.js';
import { ICONS } from './ui.js';
import { xp } from './explain.js';

const svg = (d) => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" focusable="false">${d}</svg>`;
const PREV = svg('<path d="M10 3.5L5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/>');
const NEXT = svg('<path d="M6 3.5l4.5 4.5L6 12.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/>');
const ZOOM_IN = svg('<rect x="2.5" y="2.5" width="8" height="8" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 10.5l3 3M6.5 4.5v4M4.5 6.5h4" stroke="currentColor" stroke-width="1.5"/>');
const ZOOM_OUT = svg('<rect x="2.5" y="2.5" width="8" height="8" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 10.5l3 3M4.5 6.5h4" stroke="currentColor" stroke-width="1.5"/>');

/** The gallery a thumbnail belongs to: every lightbox trigger in its closest group, in DOM (reading) order. */
export function galleryFrom(el) {
  const root = el.closest('[data-gallery]') || el.closest('.panel') || el.closest('.stage') || document.body;
  const nodes = [...root.querySelectorAll('[data-action="lightbox"]')];
  const items = nodes.map((n) => ({ src: n.dataset.src, caption: n.dataset.caption || '', file: n.dataset.file || '' }));
  return { items, index: Math.max(0, nodes.indexOf(el)), group: root.dataset?.gallery || '', zoom: false };
}

export function renderLightbox(lb) {
  const it = lb.items[lb.index];
  if (!it) return '';
  const n = lb.items.length;
  const many = n > 1;
  return `<div class="lightbox${lb.zoom ? ' is-zoomed' : ''}" role="dialog" aria-modal="true" aria-label="Image viewer" data-key="lightbox">
    <header class="lb__bar">
      <p class="lb__count" aria-live="polite" id="lb-count"><b>${lb.index + 1}</b> / ${n}</p>
      <p class="lb__caption" id="lb-caption">${esc(it.caption)}${xp('gallery')}</p>
      <div class="lb__tools">
        <button type="button" class="lb__tool" data-action="lb-zoom" aria-pressed="${lb.zoom}" title="Double-click the image or press Z">${lb.zoom ? `${ZOOM_OUT}<span>Fit to screen</span>` : `${ZOOM_IN}<span>Actual size</span>`}</button>
        <a class="lb__tool" href="${esc(it.src)}" target="_blank" rel="noopener" title="${esc(it.file || it.src)}">${ICONS.external}<span>Open original</span></a>
        <button type="button" class="icon-btn lb__close" data-action="close-lightbox" aria-label="Close (Esc)">${ICONS.close}</button>
      </div>
    </header>
    <div class="lb__stage" id="lb-stage" data-action="close-lightbox">
      <img class="lb__img" id="lb-img" data-key="lb-${lb.index}-${esc(it.src)}" src="${esc(it.src)}" alt="${esc(it.caption)}" data-action="lb-img" draggable="false">
    </div>
    ${many ? `<button type="button" class="lb__nav lb__nav--prev" data-action="lb-step" data-dir="-1" aria-label="Previous image (←)">${PREV}</button><button type="button" class="lb__nav lb__nav--next" data-action="lb-step" data-dir="1" aria-label="Next image (→)">${NEXT}</button>` : ''}
    <p class="lb__hint" aria-hidden="true">${many ? '← → to move · ' : ''}double-click for 100% · Esc to close</p>
  </div>`;
}

/** Called after every render: reset the scroll when the image changed, preload the neighbours. */
let shownKey = '';
export function afterRender(lb) {
  const stage = document.getElementById('lb-stage');
  if (!lb || !stage) {
    shownKey = '';
    return;
  }
  const key = `${lb.index}:${lb.zoom}`;
  if (key === shownKey) return;
  const zoomChanged = shownKey && shownKey.split(':')[0] === String(lb.index);
  shownKey = key;
  if (!zoomChanged) stage.scrollTo(0, 0);
  else if (lb.zoom && lb.focus) {
    // keep the point you double-clicked under the pointer
    const img = document.getElementById('lb-img');
    const go = () => stage.scrollTo(lb.focus.fx * img.offsetWidth - lb.focus.cx, lb.focus.fy * img.offsetHeight - lb.focus.cy);
    if (img.complete) go();
    else img.addEventListener('load', go, { once: true });
  }
  for (const d of [-1, 1]) {
    const nb = lb.items[(lb.index + d + lb.items.length) % lb.items.length];
    if (nb) new Image().src = nb.src;
  }
}

/** Wire pointer, touch and double-click handling once. `api` = { get(), step(dir), zoom(focus), render() }. */
export function installGallery(api) {
  let clickTimer = 0;
  let drag = null;
  let suppressClick = false;
  let touch = null;

  // Single click on the image: left half = previous, right half = next (delayed so a double-click can zoom instead).
  api.onImageClick = (ev) => {
    const lb = api.get();
    if (!lb || suppressClick) return;
    if (lb.zoom || lb.items.length < 2) return;
    const r = ev.target.getBoundingClientRect();
    const dir = ev.clientX < r.left + r.width / 2 ? -1 : 1;
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => api.step(dir), 220);
  };
  document.addEventListener('dblclick', (ev) => {
    const img = ev.target.closest?.('#lb-img');
    if (!img) return;
    clearTimeout(clickTimer);
    const r = img.getBoundingClientRect();
    const stage = document.getElementById('lb-stage').getBoundingClientRect();
    api.zoom({ fx: (ev.clientX - r.left) / r.width, fy: (ev.clientY - r.top) / r.height, cx: ev.clientX - stage.left, cy: ev.clientY - stage.top });
  });
  // Drag to pan when zoomed (mouse or pen; touch scrolls natively).
  document.addEventListener('pointerdown', (ev) => {
    const stage = ev.target.closest?.('#lb-stage');
    if (!stage || !api.get()?.zoom || ev.pointerType === 'touch' || ev.button !== 0) return;
    drag = { x: ev.clientX, y: ev.clientY, sl: stage.scrollLeft, st: stage.scrollTop, moved: false, stage };
    stage.classList.add('is-dragging');
  });
  document.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const dx = ev.clientX - drag.x;
    const dy = ev.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    drag.stage.scrollLeft = drag.sl - dx;
    drag.stage.scrollTop = drag.st - dy;
  });
  document.addEventListener('pointerup', () => {
    if (!drag) return;
    drag.stage.classList.remove('is-dragging');
    if (drag.moved) {
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 0);
    }
    drag = null;
  });
  // Swipe left/right on touch screens (vertical moves keep scrolling the page).
  document.addEventListener(
    'touchstart',
    (ev) => {
      if (!ev.target.closest?.('#lb-stage') || api.get()?.zoom || ev.touches.length !== 1) return;
      touch = { x: ev.touches[0].clientX, y: ev.touches[0].clientY, t: Date.now() };
    },
    { passive: true },
  );
  document.addEventListener(
    'touchend',
    (ev) => {
      if (!touch) return;
      const t = ev.changedTouches[0];
      const dx = t.clientX - touch.x;
      const dy = t.clientY - touch.y;
      touch = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        suppressClick = true;
        setTimeout(() => (suppressClick = false), 400);
        api.step(dx < 0 ? 1 : -1);
      }
    },
    { passive: true },
  );
  api.suppressed = () => suppressClick;
  return api;
}
