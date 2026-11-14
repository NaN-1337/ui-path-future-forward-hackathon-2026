// Splitpath slide engine: review page (stacked, builds play as you scroll) and
// present mode (one slide, pixel-wipe or crossfade transitions, builds on enter).
// Only transform and opacity animate. prefers-reduced-motion swaps instantly.

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const items = [...document.querySelectorAll('.item')];
const frames = items.map((it) => it.querySelector('.frame'));
const isDeep = (i) => !!items[i].querySelector('.slide--deep');
const EASE_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)';
const EASE_IN_OUT = 'cubic-bezier(0.65, 0, 0.35, 1)';

/* ---------- tags shown above each option on the review page ---------- */
items.forEach((it) => {
  const p = document.createElement('p');
  p.className = 'item__tag';
  p.innerHTML = it.dataset.tag;
  it.prepend(p);
});

/* ---------- builds: split headlines into words, give every unit a kind and a delay ---------- */
const UNIT = '.brand, .lede, .shot, .note, .cta, .slot, .card, .tool, .node, .arm, .box, .num, .wire, .legend > span, [data-unit], p, h2, h3, .h4, .small, svg.ic';
const hasText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());

function splitWords(h) {
  const walker = document.createTreeWalker(h, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest('.uip-stop') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const frag = document.createDocumentFragment();
    for (const part of n.textContent.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) { frag.append(document.createTextNode(part)); continue; }
      const w = document.createElement('span'); w.className = 'w';
      const wi = document.createElement('span'); wi.className = 'wi'; wi.textContent = part;
      w.append(wi); frag.append(w);
    }
    n.replaceWith(frag);
  }
  return [...h.querySelectorAll('.wi')];
}

function collect(el, out) {
  for (const c of el.children) {
    if (c.matches('style, script, .foot, .uip-pixels, .h1')) continue;
    if (c.matches(UNIT) || hasText(c) || !c.children.length) out.push(c);
    else collect(c, out);
  }
  return out;
}

function prepare(slide) {
  const set = (el, d, kind) => { el.classList.add('anim'); el.style.setProperty('--d', `${Math.round(d)}ms`); if (kind) el.dataset.k = kind; };
  let t = 0;
  const big = slide.querySelector('.brand--xl');
  if (big) { set(big, 0); t = 220; }

  // headline: words rise in turn, the square stop lands after the last word
  const h = slide.querySelector('.h1');
  if (h) {
    const words = splitWords(h);
    const step = Math.min(60, 560 / Math.max(words.length, 1));
    words.forEach((w, i) => w.style.setProperty('--d', `${Math.round(t + i * step)}ms`));
    const stop = h.querySelector('.uip-stop');
    const end = t + words.length * step;
    if (stop) stop.style.setProperty('--d', `${Math.round(end + 180)}ms`);
    t = end + 120;
  }

  // everything else in reading order; wires and [data-late] draw after the boxes they join
  let units = collect(slide, []).filter((u) => u !== big && !u.closest('.h1'));
  const lanes = slide.querySelector('[data-order="x"]');
  if (lanes) {
    const inLanes = units.filter((u) => lanes.contains(u));
    const x = (u) => (u.closest('.cell') ? u.closest('.cell').offsetLeft : -1);
    inLanes.sort((a, b) => x(a) - x(b));
    const at = units.findIndex((u) => lanes.contains(u));
    const rest = units.filter((u) => !lanes.contains(u));
    units = [...rest.slice(0, at), ...inLanes, ...rest.slice(at)];
  }
  const late = units.filter((u) => u.matches('.wire, [data-late]'));
  units = [...units.filter((u) => !late.includes(u)), ...late];

  const step = Math.max(28, Math.min(95, 1100 / Math.max(units.length, 1)));
  units.forEach((u, i) => {
    let kind = u.dataset.k;
    if (!kind && u.matches('.shot')) kind = 'slide';
    if (!kind && u.matches('.wire')) kind = u.offsetHeight > u.offsetWidth ? 'draw-y' : 'draw-x';
    if (!kind && u.tagName === 'I') kind = 'pop';
    set(u, t + i * step, kind);
  });
  t += units.length * step;

  // the corner pixel cluster steps in last, one unit at a time
  slide.querySelectorAll('.uip-pixels > i').forEach((p, i) => set(p, t + 120 + i * 70, 'blink'));
}
items.forEach((it) => prepare(it.querySelector('.slide')));

const build = (i, offset = 0) => { items[i].style.setProperty('--o', `${offset}ms`); items[i].classList.add('is-built'); };
const unbuild = (i) => items[i].classList.remove('is-built');

/* ---------- scaling ---------- */
const wipe = document.createElement('div');
wipe.className = 'wipe';
const cells = Array.from({ length: 144 }, () => wipe.appendChild(document.createElement('i')));
document.body.append(wipe);
const progress = document.createElement('div');
progress.className = 'progress';
progress.innerHTML = '<i></i>';
document.body.append(progress);

function fit() {
  for (const f of frames) f.style.setProperty('--s', f.clientWidth / 1920);
  wipe.style.setProperty('--s', Math.min(innerWidth, (innerHeight * 16) / 9) / 1920);
}
new ResizeObserver(fit).observe(document.body);
addEventListener('resize', fit);
fit();

/* ---------- review page: builds play as each slide scrolls into view ---------- */
const io = new IntersectionObserver((entries) => {
  if (document.body.classList.contains('present')) return;
  for (const e of entries) {
    const i = items.indexOf(e.target);
    if (e.intersectionRatio >= 0.5) build(i);
    else if (!e.isIntersecting) unbuild(i);
  }
}, { threshold: [0, 0.5] });
items.forEach((it) => io.observe(it));

/* ---------- present mode ---------- */
let cur = 0;
let busy = false;
let pending = null;
const presenting = () => document.body.classList.contains('present');
const diag = (k, dir) => { const c = k % 16, r = Math.floor(k / 16); return (dir > 0 ? c : 15 - c) + r; };

function sweep(dir, from, to) {
  const anims = cells.map((cell, k) => cell.animate(
    [{ transform: `scale(${from})` }, { transform: `scale(${to})` }],
    { duration: 440, delay: diag(k, dir) * 20, easing: from < to ? EASE_IN_OUT : EASE_OUT, fill: 'forwards' },
  ));
  return Promise.all(anims.map((a) => a.finished)).then(() => anims);
}
const clearWipe = (anims) => { wipe.classList.remove('is-on'); anims?.forEach((a) => a.cancel()); };

async function transition(a, b) {
  const dir = b > a ? 1 : -1;
  const A = items[a], B = items[b];
  const swapIn = (offset) => { B.classList.add('is-on'); build(b, offset); };
  const swapOut = () => { A.classList.remove('is-on', 'is-out'); unbuild(a); };

  if (reduced) { swapOut(); swapIn(0); return; }

  if (isDeep(a) === isDeep(b)) {
    // same ground: the old slide fades off the top while the new one builds underneath
    A.classList.add('is-out');
    A.classList.remove('is-on');
    swapIn(160);
    const fade = frames[a].animate(
      [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translate3d(${-dir * 24}px,0,0)` }],
      { duration: 420, easing: EASE_OUT, fill: 'forwards' },
    );
    await fade.finished;
    swapOut();
    fade.cancel();
    return;
  }

  if (isDeep(b)) {
    // white to Deep Blue: pixels cover the old slide, then the new one builds on the same ground
    wipe.classList.add('is-on');
    const anims = await sweep(dir, 0, 1);
    swapOut();
    swapIn(60);
    clearWipe(anims);
    return;
  }

  // Deep Blue to white: the content fades, the ground breaks into pixels and clears
  const content = [...frames[a].querySelector('.slide').children].map((el) =>
    el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: EASE_OUT, fill: 'forwards' }));
  await Promise.all(content.map((c) => c.finished));
  cells.forEach((c) => { c.style.transform = 'scale(1)'; });
  wipe.classList.add('is-on');
  swapOut();
  content.forEach((c) => c.cancel());
  swapIn(380);
  const anims = await sweep(dir, 1, 0);
  cells.forEach((c) => { c.style.transform = ''; });
  clearWipe(anims);
}

/* ---------- video slides: play while on screen in present mode, pause everywhere else ---------- */
const videos = items.map((it) => [...it.querySelectorAll('video')]);
function media(active) {
  videos.forEach((vs, k) => vs.forEach((v) => {
    if (k === active) v.play?.().catch(() => {});
    else v.pause();
  }));
}

async function go(n) {
  n = Math.max(0, Math.min(items.length - 1, n));
  if (n === cur) return;
  if (busy) { pending = n; return; }
  busy = true;
  const from = cur;
  cur = n;
  media(n);
  progress.firstChild.style.transform = `scaleX(${(cur + 1) / items.length})`;
  history.replaceState(null, '', `#${cur + 1}`);
  await transition(from, n);
  busy = false;
  if (pending !== null) { const p = pending; pending = null; go(p); }
}

function present(i) {
  document.body.classList.add('present');
  items.forEach((it, k) => { it.classList.toggle('is-on', k === i); unbuild(k); });
  cur = i;
  fit();
  progress.firstChild.style.transform = `scaleX(${(cur + 1) / items.length})`;
  history.replaceState(null, '', `#${cur + 1}`);
  requestAnimationFrame(() => build(i, 120));
  media(i);
}

function leave() {
  media(-1);
  document.body.classList.remove('present');
  items.forEach((it) => it.classList.remove('is-on', 'is-out'));
  history.replaceState(null, '', location.pathname);
  fit();
  items[cur].scrollIntoView({ block: 'center' });
}

document.getElementById('present').addEventListener('click', () => {
  present(0);
  document.documentElement.requestFullscreen?.().catch(() => {});
});
frames.forEach((f, i) => f.addEventListener('click', () => { if (!presenting()) present(i); }));

addEventListener('keydown', (e) => {
  if (!presenting()) return;
  const next = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'];
  const prev = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'];
  if (next.includes(e.key)) { e.preventDefault(); go(cur + 1); }
  else if (prev.includes(e.key)) { e.preventDefault(); go(cur - 1); }
  else if (e.key === 'Home') go(0);
  else if (e.key === 'End') go(items.length - 1);
  else if (e.key === 'Escape') leave();
  else if (e.key === 'k' || e.key === 'K') videos[cur].forEach((v) => (v.paused ? v.play() : v.pause()));
  else if (e.key === 'f') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
});

// touch and mouse: swipe or tap the left/right half
let down = null;
// clicks on a video (its controls, scrubbing) belong to the video, not to slide navigation
addEventListener('pointerdown', (e) => { if (presenting() && !e.target.closest('video')) down = { x: e.clientX, y: e.clientY, t: Date.now() }; });
addEventListener('pointerup', (e) => {
  if (!presenting() || !down) return;
  const dx = e.clientX - down.x, dy = e.clientY - down.y;
  down = null;
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) go(cur + (dx < 0 ? 1 : -1));
  else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) go(cur + (e.clientX > innerWidth / 2 ? 1 : -1));
});
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && presenting()) leave(); });

// decode screenshots up front so nothing stutters mid-transition
document.querySelectorAll('.slide img').forEach((img) => img.decode?.().catch(() => {}));

const start = /^#(\d+)$/.exec(location.hash);
if (start) present(Math.max(0, Math.min(items.length - 1, Number(start[1]) - 1)));
