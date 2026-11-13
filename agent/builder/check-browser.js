// Smoke and visibility checks in Chromium against a private shop instance (see shop-server.js).
// Details are normalised (no ports, no timings) because they feed the next attempt's prompt/cache key.
import '../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { ROOT } from '../../lib/env.js';

export const VIEWPORT = { width: 1280, height: 800 };
const SETTLE_MS = 1200;

export function pagePaths() {
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'shop/data/catalog.json'), 'utf8'));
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
  return { pass: problems.length === 0, detail: problems.length ? problems.map((x) => `- ${x}`).join('\n') : `ok: 4 pages render data-variant="${variantId}" with no console errors; ${notes.join('; ')}` };
}

/**
 * visibility({ browser, origin, variantId, pattern, shotAbs }) -> { pass, detail, box }
 * The [data-pattern] element is visible, non-trivial, not covered, above the fold when visibility==3. Saves a screenshot.
 */
export async function visibility({ browser, origin, variantId, pattern, shotAbs }) {
  const problems = [], external = new Set();
  const ctx = await newContext(browser, origin, external);
  const page = await ctx.newPage();
  let box = null;
  try {
    await page.goto(`${origin}${pagePaths()[pattern.page]}?variant=${variantId}`, { waitUntil: 'load', timeout: 15000 });
    await page.waitForTimeout(SETTLE_MS);
    const sel = `[data-pattern="${pattern.id}"]`;
    const n = await page.locator(sel).count();
    if (!n) problems.push(`no element ${sel} on the ${pattern.page} page`);
    else {
      const info = await page.evaluate((s) => {
        const el = document.querySelector(s);
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        let op = 1;
        for (let e = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
        const cx = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1), cy = Math.min(Math.max(r.top + Math.min(r.height / 2, 20), 0), innerHeight - 1);
        const hit = r.top < innerHeight && r.bottom > 0 ? document.elementFromPoint(cx, cy) : null;
        return { x: r.left, y: r.top + scrollY, w: r.width, h: r.height, display: cs.display, visibility: cs.visibility, opacity: op, covered: hit ? !(el === hit || el.contains(hit) || hit.contains(el)) : null, coverer: hit && !(el === hit || el.contains(hit)) ? `<${hit.tagName.toLowerCase()}${hit.className ? ` class="${String(hit.className).slice(0, 40)}"` : ''}>` : null, text: (el.innerText || '').trim().slice(0, 120) };
      }, sel);
      box = { x: Math.round(info.x), y: Math.round(info.y), w: Math.round(info.w), h: Math.round(info.h) };
      if (!(await page.locator(sel).first().isVisible())) problems.push(`${sel} is not visible (display:${info.display}, visibility:${info.visibility})`);
      if (info.opacity < 0.5) problems.push(`${sel} is transparent (effective opacity ${info.opacity.toFixed(2)})`);
      if (info.w < 40 || info.h < 16 || info.w * info.h < 3000) problems.push(`${sel} is too small (${box.w}x${box.h}px); it must be clearly visible`);
      if (box.x + box.w <= 0 || box.x >= VIEWPORT.width) problems.push(`${sel} is off-screen horizontally (x=${box.x})`);
      if (pattern.visibility >= 3 && !(box.y < VIEWPORT.height - 16)) problems.push(`${sel} starts at y=${box.y}px, below the fold (must start within the first ${VIEWPORT.height - 16}px)`);
      if (info.covered) problems.push(`${sel} is covered by ${info.coverer}`);
      if (!info.text && info.h < 30) problems.push(`${sel} has no visible text`);
    }
    if (shotAbs) {
      fs.mkdirSync(path.dirname(shotAbs), { recursive: true });
      const bottom = box ? box.y + box.h : 0;
      if (!box || bottom <= VIEWPORT.height) await page.screenshot({ path: shotAbs });
      else await page.screenshot({ path: shotAbs, fullPage: true, clip: { x: 0, y: 0, width: VIEWPORT.width, height: Math.min(bottom + 80, 4000) } });
    }
  } catch (e) {
    problems.push(`visibility check failed: ${pwError(e, origin)}`);
  } finally { await ctx.close(); }
  for (const u of external) problems.push(`external request blocked: ${u}`);
  return { pass: problems.length === 0, box, detail: problems.length ? problems.map((x) => `- ${x}`).join('\n') : `ok: [data-pattern="${pattern.id}"] visible on ${pattern.page} at y=${box.y}px, ${box.w}x${box.h}px${pattern.visibility >= 3 ? ', above the fold' : ''}` };
}
