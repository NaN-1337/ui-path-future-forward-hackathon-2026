// Smoke, visibility and mobile checks in Chromium against a private shop instance (see shop-server.js).
// Details are normalised (no ports, no timings) because they feed the next attempt's prompt/cache key.
import '../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { ROOT } from '../../lib/env.js';
import { builtinName } from './placement.js';
import { humanDetail, passDetail } from './messages.js';

export const VIEWPORT = { width: 1280, height: 800 };
const SETTLE_MS = 1200;

export function pagePaths() {
  const catalog = JSON.parse(fs.readFileSync(process.env.SHOP_PACK ? path.resolve(ROOT, process.env.SHOP_PACK, 'catalog.json') : path.join(ROOT, 'shop/data/catalog.json'), 'utf8'));
  return { home: '/', category: `/c/${catalog.categories[0].slug}`, product: `/p/${catalog.products[0].slug}`, cart: '/cart' };
}
export const launchBrowser = () => chromium.launch({ headless: true });

const clean = (s, origin) => String(s ?? '').split(origin).join('').replace(/127\.0\.0\.1:\d+|localhost:\d+/g, '<shop>');
function pwError(e, origin) {
  const lines = clean(e?.message || e, origin).split('\n').map((l) => l.trim());
  const first = lines[0].replace(/Timeout \d+ms exceeded/, 'timed out');
  const why = [...new Set(lines.filter((l) => /intercepts pointer events|not visible|not enabled|detached|outside of the viewport/.test(l)).map((l) => l.replace(/^- /, '').replace(/^\d+ × /, '')))];
  return [first, ...why.slice(0, 3)].join(' | ').slice(0, 600);
}

async function newContext(browser, origin, external) {
  const ctx = await browser.newContext({ viewport: VIEWPORT, locale: 'ro-RO', reducedMotion: 'reduce' });
  await ctx.addCookies([{ name: 'ab_popups', value: 'off', url: origin }]); // shop's own popups must not cover what we check (SHOP-PACKS.md)
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    external.add(u.slice(0, 80));
    return route.abort();
  });
  return ctx;
}
function watch(page, origin, sink) {
  page.on('console', (m) => { if (m.type() === 'error') sink.push(`console error: ${clean(m.text(), origin)}${m.location()?.url ? ` (${clean(m.location().url, origin)})` : ''}`); });
  page.on('pageerror', (e) => sink.push(`uncaught exception: ${clean(e.message, origin).split('\n')[0]}`));
}

/**
 * smoke({ browser, origin, variantId }) -> { pass, detail }
 * Every page renders data-variant=<id> without console errors; #add-to-cart still adds to the cart.
 */
export async function smoke({ browser, origin, variantId }) {
  const problems = [], notes = [], external = new Set();
  const ctx = await newContext(browser, origin, external);
  try {
    for (const [name, p] of Object.entries(pagePaths())) {
      const page = await ctx.newPage();
      const errors = [];
      watch(page, origin, errors);
      try {
        const res = await page.goto(`${origin}${p}?variant=${variantId}`, { waitUntil: 'load', timeout: 15000 });
        if (!res || res.status() >= 400) problems.push(`${name} page: HTTP ${res?.status()}`);
        await page.waitForTimeout(400);
        const dv = await page.getAttribute('html', 'data-variant');
        if (dv !== variantId) problems.push(`${name} page rendered data-variant="${dv}" instead of "${variantId}" (the shop ignored the variant: check variant.json)`);
        if (name === 'product') {
          const before = Number((await page.textContent('#cart-count').catch(() => '')) || 0);
          try {
            await page.click('#add-to-cart', { timeout: 5000 });
            await page.waitForFunction((b) => Number(document.querySelector('#cart-count')?.textContent || 0) > b, before, { timeout: 5000 });
            notes.push(`add-to-cart ok (cart ${before}→${await page.textContent('#cart-count')})`);
          } catch (e) {
            problems.push(`product page: clicking #add-to-cart did not add to the cart: ${pwError(e, origin)}`);
          }
        }
      } catch (e) {
        problems.push(`${name} page failed to load: ${pwError(e, origin)}`);
      }
      for (const er of [...new Set(errors)]) problems.push(`${name} page ${er}`);
      await page.close();
    }
  } finally { await ctx.close(); }
  for (const u of external) problems.push(`external request blocked: ${u}`);
  const raw = problems.length ? problems.map((x) => `- ${x}`).join('\n') : `ok: 4 pages render data-variant="${variantId}" with no console errors; ${notes.join('; ')}`;
  return { pass: problems.length === 0, raw, detail: problems.length ? humanDetail('smoke', problems) : passDetail('smoke', { pages: 4 }) };
}

/**
 * In-page: the box to judge for [data-pattern] (document coordinates; vy = viewport top). For an overlay whose
 * root covers most of the screen, the panel inside it (largest opaque or role=dialog descendant). Marks the
 * chosen element with data-ab-focus (for the review close-up outline).
 */
export function focusRect({ sel, overlay }) {
  const el = document.querySelector(sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const VA = innerWidth * innerHeight;
  let target = el;
  if (overlay && r.width * r.height >= 0.6 * VA) {
    let best = null, bestA = 0;
    for (const d of el.querySelectorAll('*')) {
      const dr = d.getBoundingClientRect();
      const a = dr.width * dr.height;
      if (a <= 0.02 * VA || a >= 0.6 * VA) continue;
      const cs = getComputedStyle(d);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const opaque = cs.backgroundColor && !/^rgba\(.*,\s*0\)$|^transparent$/.test(cs.backgroundColor);
      if (!(opaque || d.getAttribute('role') === 'dialog' || d.hasAttribute('aria-modal'))) continue;
      if (a > bestA) { best = d; bestA = a; }
    }
    if (best) target = best;
  }
  document.querySelectorAll('[data-ab-focus]').forEach((x) => x.removeAttribute('data-ab-focus'));
  target.setAttribute('data-ab-focus', '');
  const t = target.getBoundingClientRect();
  return { x: Math.round(t.left), y: Math.round(t.top + scrollY), vy: Math.round(t.top), w: Math.round(t.width), h: Math.round(t.height), panel: target !== el };
}

/**
 * In-page: is [data-pattern] covered at its sample points, and does it collide with a builtin?
 * The pattern's own pointer-events are forced on during the hit test, so an overlay with pointer-events:none
 * is tested by what is painted, not by what takes clicks. Returns structured info for human messages.
 */
function coverInfo({ sel, overlay }) {
  const el = document.querySelector(sel);
  const firstText = (n) => {
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) { const s = t.textContent.replace(/\s+/g, ' ').trim(); if (s.length >= 2) return s.slice(0, 40); }
    return '';
  };
  const describe = (hit) => {
    const tag = `<${hit.tagName.toLowerCase()}${hit.className && typeof hit.className === 'string' ? ` class="${hit.className.trim().slice(0, 40)}"` : ''}>`;
    const b = hit.closest('[data-builtin]');
    if (b) return { kind: 'builtin', type: b.dataset.builtin, slot: b.closest('[data-slot]')?.dataset.slot || '', text: firstText(b), tag };
    if (hit.closest('[data-slot]')) return { kind: 'variant', tag };
    if (hit.closest('header, .site-header, .utility-bar')) return { kind: 'header', tag };
    if (hit.closest('footer')) return { kind: 'footer', tag };
    return { kind: 'other', tag };
  };
  const style = document.createElement('style');
  style.textContent = `${sel}, ${sel} * { pointer-events: auto !important; }`;
  document.head.appendChild(style);
  try {
    const target = document.querySelector('[data-ab-focus]') || el;
    const r = target.getBoundingClientRect();
    const out = { covered: null, collision: null };
    if (r.top < innerHeight && r.bottom > 0) {
      const cx = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1);
      const pts = [[cx, r.top + Math.min(r.height / 2, 20)], [cx, r.top + r.height / 2]].map(([x, y]) => [x, Math.min(Math.max(y, 0), innerHeight - 1)]);
      for (const [x, y] of pts) {
        const hit = document.elementFromPoint(x, y);
        if (hit && !(el === hit || el.contains(hit) || hit.contains(el))) { out.covered = describe(hit); break; }
      }
    }
    if (!overlay) {
      const pr = el.getBoundingClientRect();
      for (const b of document.querySelectorAll('[data-builtin]')) {
        if (b.contains(el) || el.contains(b)) continue;
        for (const x of [b, ...b.querySelectorAll('*')]) {
          const br = x.getBoundingClientRect();
          if (!br.width || !br.height) continue;
          const ix = Math.min(br.right, pr.right) - Math.max(br.left, pr.left), iy = Math.min(br.bottom, pr.bottom) - Math.max(br.top, pr.top);
          if (ix > 2 && iy > 2) { out.collision = { ...describe(x), ix: Math.round(ix), iy: Math.round(iy) }; break; }
        }
        if (out.collision) break;
      }
    }
    return out;
  } finally { style.remove(); }
}

/** One problem line for a coverer/collision: technical text, then " ⟂ " and the owner's sentence. */
export function coverLine({ info, kind, sel, page, shopName }) {
  const who = info.kind === 'builtin' ? builtinName(info, shopName)
    : info.kind === 'variant' ? 'Another part of this variant'
    : info.kind === 'header' ? "The shop's header"
    : info.kind === 'footer' ? "The shop's footer"
    : 'Something else on the page';
  if (kind === 'collision') return `${sel} overlaps ${info.tag}${info.kind === 'builtin' ? ` (builtin ${info.type} in ${info.slot})` : ''} by ${info.ix}x${info.iy}px ⟂ This block overlaps ${who.replace(/^The /, 'the ').replace(/^Another/, 'another').replace(/^Something/, 'something')} on the ${page} page`;
  return `${sel} is covered by ${info.tag}${info.kind === 'builtin' ? ` (builtin ${info.type} in ${info.slot})` : ''} ⟂ ${who} covers this block on the ${page} page`;
}

/** Is the overlay open? (visible, has area, not transparent) */
async function overlayOpen(page, sel) {
  return page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    let op = 1;
    for (let e = el; e; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') return false; op *= Number(cs.opacity); }
    return op > 0.1;
  }, sel).catch(() => false);
}

/**
 * Overlay behaviour (popups): close button, Esc, backdrop click, once per visitor, focus, product page free.
 * Each probe runs in a fresh context so one does not influence the next. -> { hasClose, close, esc, backdrop, once, focus, atcFree }
 */
export async function overlayProbe({ browser, origin, variantId, pattern }) {
  const sel = `[data-pattern="${pattern.id}"]`;
  const url = `${origin}${pagePaths()[pattern.page]}?variant=${variantId}`;
  const closeSel = `${sel} [data-close], ${sel} button[aria-label*="nchide" i], ${sel} button[aria-label*="close" i]`;
  const out = { hasClose: null, close: null, esc: null, backdrop: null, once: null, focus: null, atcFree: null };
  const fresh = async (fn) => {
    const ctx = await newContext(browser, origin, new Set());
    try { const page = await ctx.newPage(); await page.goto(url, { waitUntil: 'load', timeout: 15000 }); await page.waitForTimeout(SETTLE_MS); return await fn(page, ctx); } finally { await ctx.close(); }
  };
  await fresh(async (page) => {
    if (!(await overlayOpen(page, sel))) return;
    out.focus = await page.evaluate((s) => { const el = document.querySelector(s); return !!el && el.contains(document.activeElement) && document.activeElement !== document.body; }, sel);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    out.esc = !(await overlayOpen(page, sel));
    if (!out.esc) { await page.locator(closeSel).first().click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(300); }
    if (await overlayOpen(page, sel)) return; // could not close it at all: "once" stays untested
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(SETTLE_MS);
    out.once = !(await overlayOpen(page, sel));
  });
  await fresh(async (page) => {
    if (!(await overlayOpen(page, sel))) return;
    const btn = page.locator(closeSel).first();
    out.hasClose = (await btn.count()) > 0 && (await btn.isVisible().catch(() => false));
    if (!out.hasClose) return;
    await btn.click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(300);
    out.close = !(await overlayOpen(page, sel));
  });
  if (pattern.page !== 'product') {
    await fresh(async (page) => {
      if (!(await overlayOpen(page, sel))) return;
      await page.mouse.click(6, VIEWPORT.height - 6);
      await page.waitForTimeout(300);
      out.backdrop = !(await overlayOpen(page, sel));
    });
  }
  // The product page in a fresh context: the overlay must not sit over add-to-cart there.
  {
    const ctx = await newContext(browser, origin, new Set());
    try {
      const page = await ctx.newPage();
      await page.goto(`${origin}${pagePaths().product}?variant=${variantId}`, { waitUntil: 'load', timeout: 15000 });
      await page.waitForTimeout(SETTLE_MS);
      out.atcFree = await page.evaluate(() => {
        const atc = document.querySelector('#add-to-cart');
        if (!atc) return null;
        atc.scrollIntoView({ block: 'center' });
        const b = atc.getBoundingClientRect();
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return !!hit && (hit === atc || atc.contains(hit));
      });
    } finally { await ctx.close(); }
  }
  return out;
}

/**
 * visibility({ browser, origin, variantId, pattern, shotAbs, shopName, mode }) -> { pass, detail, raw, box, probe }
 * The [data-pattern] element is visible, non-trivial, not covered (the coverer named in human words when it is a
 * builtin), above the fold when visibility==3, does not collide with a builtin (inline mode), and an overlay can
 * be closed (mode 'overlay', see overlayProbe). Saves a screenshot.
 */
export async function visibility({ browser, origin, variantId, pattern, shotAbs, shopName = '', mode = 'inline' }) {
  const problems = [], external = new Set();
  const overlay = mode === 'overlay';
  const ctx = await newContext(browser, origin, external);
  const page = await ctx.newPage();
  const sel = `[data-pattern="${pattern.id}"]`;
  let box = null, probe = null;
  try {
    await page.goto(`${origin}${pagePaths()[pattern.page]}?variant=${variantId}`, { waitUntil: 'load', timeout: 15000 });
    await page.waitForTimeout(SETTLE_MS);
    const n = await page.locator(sel).count();
    if (!n) problems.push(`no element ${sel} on the ${pattern.page} page`);
    else {
      const info = await page.evaluate((s) => {
        const el = document.querySelector(s);
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        let op = 1;
        for (let e = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
        return { x: r.left, y: r.top + scrollY, w: r.width, h: r.height, display: cs.display, visibility: cs.visibility, opacity: op, text: (el.innerText || '').trim().slice(0, 120) };
      }, sel);
      box = { x: Math.round(info.x), y: Math.round(info.y), w: Math.round(info.w), h: Math.round(info.h) };
      if (!(await page.locator(sel).first().isVisible())) problems.push(`${sel} is not visible (display:${info.display}, visibility:${info.visibility})`);
      if (info.opacity < 0.5) problems.push(`${sel} is transparent (effective opacity ${info.opacity.toFixed(2)})`);
      if (info.w < 40 || info.h < 16 || info.w * info.h < 3000) problems.push(`${sel} is too small (${box.w}x${box.h}px); it must be clearly visible`);
      if (box.x + box.w <= 0 || box.x >= VIEWPORT.width) problems.push(`${sel} is off-screen horizontally (x=${box.x})`);
      if (pattern.visibility >= 3 && !(box.y < VIEWPORT.height - 16)) problems.push(`${sel} starts at y=${box.y}px, below the fold (must start within the first ${VIEWPORT.height - 16}px)`);
      await page.evaluate(focusRect, { sel, overlay });
      const cov = await page.evaluate(coverInfo, { sel, overlay });
      if (cov.covered) problems.push(coverLine({ info: cov.covered, kind: 'covered', sel, page: pattern.page, shopName }));
      if (cov.collision) problems.push(coverLine({ info: cov.collision, kind: 'collision', sel, page: pattern.page, shopName }));
      if (!info.text && info.h < 30) problems.push(`${sel} has no visible text`);
    }
    if (shotAbs) {
      fs.mkdirSync(path.dirname(shotAbs), { recursive: true });
      const bottom = box ? box.y + box.h : 0;
      if (!box || bottom <= VIEWPORT.height || overlay) await page.screenshot({ path: shotAbs });
      else await page.screenshot({ path: shotAbs, fullPage: true, clip: { x: 0, y: 0, width: VIEWPORT.width, height: Math.min(bottom + 80, 4000) } });
    }
  } catch (e) {
    problems.push(`visibility check failed: ${pwError(e, origin)}`);
  } finally { await ctx.close(); }
  if (overlay && box && !problems.length) {
    probe = await overlayProbe({ browser, origin, variantId, pattern }).catch(() => null);
    if (probe && probe.close !== true && probe.esc !== true) problems.push(`${sel}: popup cannot be closed (close button ${probe.hasClose ? 'does not close it' : 'not found'}; Esc does not close it)`);
  }
  for (const u of external) problems.push(`external request blocked: ${u}`);
  const how = probe ? ['close button', 'Esc', 'a click on the backdrop'].filter((_, i) => [probe.close, probe.esc, probe.backdrop][i]).join(', ') : '';
  const raw = problems.length ? problems.map((x) => `- ${x}`).join('\n') : `ok: ${sel} visible on ${pattern.page} at y=${box.y}px, ${box.w}x${box.h}px${pattern.visibility >= 3 ? ', above the fold' : ''}${probe ? `; overlay closes with: ${how || 'nothing'}; stays closed after reload: ${probe.once}` : ''}`;
  return {
    pass: problems.length === 0, box, probe, raw,
    detail: problems.length ? humanDetail('visibility', problems, { page: pattern.page }) : passDetail('visibility', { page: pattern.page, overlay, closes: how && `with its ${how.replace(/, ([^,]*)$/, ' or $1')}`, aboveFold: pattern.visibility >= 3, w: box.w, h: box.h }),
  };
}

export const MOBILE_VIEWPORT = { width: 390, height: 844 };
export const MIN_FONT_PX = 11;

/** In-page measurements of the pattern element at the current viewport (runs inside the browser). */
function measureMobile({ sel, minFont, width, overlay = false }) {
  // Fixed phone width, not innerWidth: with isMobile Chromium widens the layout viewport to fit wide content.
  const W = width;
  const desc = (e) => `<${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? ` class="${e.className.trim().slice(0, 40)}"` : ''}>`;
  const out = { iw: W, sw: document.documentElement.scrollWidth, el: null, problems: [], atc: null };
  const el = document.querySelector(sel);
  if (el) {
    const r = el.getBoundingClientRect();
    out.el = { x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height), text: (el.innerText || '').trim().slice(0, 80) };
    if (r.width > W + 1) out.problems.push(`${sel} is ${Math.round(r.width)}px wide, wider than the ${W}px phone screen`);
    else if (r.left < -1 || r.right > W + 1) out.problems.push(`${sel} sticks out of the ${W}px phone screen (left ${Math.round(r.left)}px, right ${Math.round(r.right)}px)`);
    // Text-bearing elements: not clipped (scrollWidth > clientWidth), not too small, not off-screen, not overlapping each other.
    const seen = new Set(), rects = [], small = [], clipped = [], offscreen = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!t.textContent.trim()) continue;
      const host = t.parentElement;
      const cs = getComputedStyle(host);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const range = document.createRange(); range.selectNodeContents(t);
      const rs = [...range.getClientRects()].filter((x) => x.width > 0 && x.height > 0);
      if (!rs.length) continue;
      const label = `"${t.textContent.trim().replace(/\s+/g, ' ').slice(0, 30)}"`;
      if (parseFloat(cs.fontSize) < minFont && !seen.has(`f${label}`)) { seen.add(`f${label}`); small.push(`${label} (${parseFloat(cs.fontSize)}px)`); }
      for (const x of rs) if ((x.left < -1 || x.right > W + 1) && !seen.has(`o${label}`)) { seen.add(`o${label}`); offscreen.push(label); }
      rects.push({ label, rs });
      // Walk up to the pattern root: any block box that scrolls/clips horizontally clips this text.
      for (let e = host; e && el.contains(e); e = e.parentElement) {
        const ecs = getComputedStyle(e);
        if (ecs.display === 'inline' || seen.has(e)) continue;
        if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0) { seen.add(e); clipped.push(`${desc(e)} needs ${e.scrollWidth}px but is ${e.clientWidth}px wide (text “${(e.innerText || '').trim().split('\n')[0].replace(/”/g, '"').slice(0, 40)}”)`); }
      }
    }
    const overlaps = [];
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const hit = rects[i].rs.some((a) => rects[j].rs.some((b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3));
      if (hit && overlaps.length < 3) overlaps.push(`${rects[i].label} and ${rects[j].label}`);
    }
    if (clipped.length) out.problems.push(`text does not fit (clipped/overflowing): ${clipped.slice(0, 3).join('; ')}`);
    if (offscreen.length) out.problems.push(`text runs off the ${W}px screen: ${offscreen.slice(0, 3).join(', ')}`);
    if (overlaps.length) out.problems.push(`text overlaps other text: ${overlaps.join('; ')}`);
    if (small.length) out.problems.push(`text smaller than ${minFont}px is unreadable on a phone: ${small.slice(0, 3).join(', ')}`);
  }
  if (el && !overlay) {
    const pr = el.getBoundingClientRect();
    out.collision = null;
    for (const b of document.querySelectorAll('[data-builtin]')) {
      if (b.contains(el) || el.contains(b)) continue;
      for (const x of [b, ...b.querySelectorAll('*')]) {
        const br = x.getBoundingClientRect();
        if (!br.width || !br.height) continue;
        const ix = Math.min(br.right, pr.right) - Math.max(br.left, pr.left), iy = Math.min(br.bottom, pr.bottom) - Math.max(br.top, pr.top);
        if (ix > 2 && iy > 2) {
          const tw = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
          let text = '';
          for (let t = tw.nextNode(); t && !text; t = tw.nextNode()) { const q = t.textContent.replace(/\s+/g, ' ').trim(); if (q.length >= 2) text = q.slice(0, 40); }
          out.collision = { kind: 'builtin', type: b.dataset.builtin, slot: b.closest('[data-slot]')?.dataset.slot || '', text, tag: desc(x), ix: Math.round(ix), iy: Math.round(iy) };
          break;
        }
      }
      if (out.collision) break;
    }
  }
  const atc = document.querySelector('#add-to-cart');
  if (atc) {
    const a = atc.getBoundingClientRect();
    out.atc = { x: a.left, y: a.top + scrollY, w: a.width, h: a.height };
    if (el && !el.contains(atc) && !atc.contains(el)) {
      const r = el.getBoundingClientRect();
      const ix = Math.min(a.right, r.right) - Math.max(a.left, r.left), iy = Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top);
      const pos = getComputedStyle(el).position;
      // Normal-flow neighbours never overlap; a fixed/absolute/sticky element over the button does.
      if (ix > 2 && iy > 2 && pos !== 'static') out.problems.push(`${sel} (position:${pos}) covers #add-to-cart on the phone screen`);
    }
    // Scroll the button in the way a shopper meets it (bottom edge first, then centred) and hit-test it.
    const y0 = scrollY;
    for (const block of ['end', 'center']) {
      atc.scrollIntoView({ block, inline: 'nearest' });
      const b = atc.getBoundingClientRect();
      for (const fx of [0.15, 0.5, 0.85]) {
        const hit = document.elementFromPoint(b.left + b.width * fx, b.top + b.height / 2);
        if (hit && !(hit === atc || atc.contains(hit))) {
          const msg = `#add-to-cart is covered by ${desc(hit)}${el && el.contains(hit) ? ` (part of ${sel})` : ''} when a phone user scrolls to it`;
          if (!out.problems.includes(msg)) out.problems.push(msg);
          break;
        }
      }
    }
    scrollTo(0, y0);
  }
  return out;
}

/**
 * mobile({ browser, origin, variantId, pattern, shotAbs }) -> { pass, detail, box }
 * At 390x844 (touch, phone UA metrics): no horizontal page overflow on the pattern page and the product
 * page, [data-pattern] visible and within the screen width, its text not clipped/overlapping/too small,
 * it does not cover #add-to-cart, and #add-to-cart still adds to the cart. Saves a phone screenshot.
 */
export async function mobile({ browser, origin, variantId, pattern, shotAbs, shopName = '', mode = 'inline' }) {
  const problems = [], notes = [], external = new Set(), errors = [];
  const ctx = await browser.newContext({ viewport: MOBILE_VIEWPORT, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ro-RO', reducedMotion: 'reduce' });
  await ctx.addCookies([{ name: 'ab_popups', value: 'off', url: origin }]); // shop's own popups must not cover what we check (SHOP-PACKS.md)
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    external.add(u.slice(0, 80));
    return route.abort();
  });
  const sel = `[data-pattern="${pattern.id}"]`;
  const W = MOBILE_VIEWPORT.width;
  let box = null;
  const pages = pattern.page === 'product' ? ['product'] : [pattern.page, 'product'];
  try {
    for (const name of pages) {
      const page = await ctx.newPage();
      const errs = [];
      watch(page, origin, errs);
      try {
        await page.goto(`${origin}${pagePaths()[name]}?variant=${variantId}`, { waitUntil: 'load', timeout: 15000 });
        await page.waitForTimeout(name === pattern.page ? SETTLE_MS : 400);
        const m = await page.evaluate(measureMobile, { sel, minFont: MIN_FONT_PX, width: W, overlay: mode === 'overlay' });
        if (m.sw > W + 1) problems.push(`${name} page scrolls sideways on a ${W}px phone: content is ${m.sw}px wide (something in the variant is wider than the screen; use max-width:100%, flex-wrap or a @media (max-width: 600px) rule)`);
        if (name === pattern.page) {
          if (!m.el) problems.push(`no element ${sel} on the ${name} page at phone width`);
          else {
            box = m.el;
            if (!(await page.locator(sel).first().isVisible())) problems.push(`${sel} is not visible at phone width (hidden by a media query or display:none?)`);
            else if (m.el.w < 40 || m.el.h < 16) problems.push(`${sel} is too small at phone width (${m.el.w}x${m.el.h}px)`);
          }
          for (const p of m.problems) problems.push(p);
          if (m.collision) problems.push(coverLine({ info: m.collision, kind: 'collision', sel, page: name, shopName }).replace(' ⟂ This block', ' (phone) ⟂ On a phone this block'));
          if (shotAbs) {
            fs.mkdirSync(path.dirname(shotAbs), { recursive: true });
            const bottom = box ? box.y + box.h : 0;
            if (!box || bottom <= MOBILE_VIEWPORT.height) await page.screenshot({ path: shotAbs });
            else await page.screenshot({ path: shotAbs, fullPage: true, clip: { x: 0, y: 0, width: W, height: Math.min(bottom + 80, 3000) } });
          }
        } else {
          for (const p of m.problems) if (/#add-to-cart/.test(p)) problems.push(p);
        }
        if (name === 'product') {
          if (!m.atc) problems.push('product page: #add-to-cart is missing at phone width');
          else if (m.atc.w > W + 1 || m.atc.x < -1 || m.atc.x + m.atc.w > W + 1) problems.push(`product page: #add-to-cart no longer fits the phone screen (${Math.round(m.atc.w)}px wide at x=${Math.round(m.atc.x)})`);
          const before = Number((await page.textContent('#cart-count').catch(() => '')) || 0);
          try {
            await page.tap('#add-to-cart', { timeout: 5000 });
            await page.waitForFunction((b) => Number(document.querySelector('#cart-count')?.textContent || 0) > b, before, { timeout: 5000 });
            notes.push(`tap on #add-to-cart ok (cart ${before}→${await page.textContent('#cart-count')})`);
          } catch (e) {
            problems.push(`product page: tapping #add-to-cart on a phone did not add to the cart: ${pwError(e, origin)}`);
          }
        }
      } catch (e) {
        problems.push(`${name} page failed at phone width: ${pwError(e, origin)}`);
      }
      for (const er of [...new Set(errs)]) problems.push(`${name} page (phone) ${er}`);
      await page.close();
    }
  } finally { await ctx.close(); }
  for (const u of external) problems.push(`external request blocked: ${u}`);
  const uniq = [...new Set(problems)];
  const raw = uniq.length ? uniq.map((x) => `- ${x}`).join('\n') : `ok at ${W}x${MOBILE_VIEWPORT.height}: no sideways scroll on ${pages.join(' + ')}; ${sel} ${box.w}x${box.h}px at y=${box.y}px, text fits (≥${MIN_FONT_PX}px); ${notes.join('; ')}`;
  return { pass: uniq.length === 0, box, raw, detail: uniq.length ? humanDetail('mobile', uniq, { page: pattern.page }) : passDetail('mobile', { w: box.w, h: box.h }) };
}
