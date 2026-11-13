// Desktop screenshots of our shop per ?variant= for the lab. Shots are stored in runs/<id>/lab/shots/ and reused:
// a later (or offline) run never re-shoots an existing file, so cached votes keep matching their images byte for byte.
// The PNG is what people see in the console; the models get a 1024 px wide JPEG copy (lab/shots/llm/<name>.jpg, fewer tokens).
import '../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { cached, isOffline, OfflineMiss } from '../../lib/cache.js';

export const VIEWPORT = { width: 1366, height: 900 };
export const MAX_HEIGHT = Number(process.env.LAB_SHOT_MAX_HEIGHT || 1800);
const SETTLE_MS = Number(process.env.LAB_SHOT_SETTLE_MS || 1200);
export const stats = { browserLaunches: 0, shots: 0 };

const PAGE_PATHS = { home: '/', cart: '/cart' };
const LINK_PREFIX = { category: '/c/', product: '/p/' };

const withQuery = (base, p, variant) => {
  const u = new URL(base.replace(/\/$/, '') + p);
  u.searchParams.set('variant', variant);
  return u.toString();
};

/** Page path for a page type: fixed for home/cart; category/product from the preview_url hint or the first matching link on home. */
async function resolvePath(browser, base, page, hint) {
  if (PAGE_PATHS[page]) return PAGE_PATHS[page];
  const prefix = LINK_PREFIX[page];
  if (hint) {
    try { const p = new URL(hint, base).pathname; if (p.startsWith(prefix)) return p; } catch {}
  }
  const ctx = await browser.newContext({ viewport: VIEWPORT });
  try {
    const tab = await ctx.newPage();
    await tab.goto(withQuery(base, '/', 'control'), { waitUntil: 'networkidle', timeout: 30000 });
    const href = await tab.evaluate((pre) => [...document.querySelectorAll('a[href]')].map((a) => new URL(a.href, location.href).pathname).find((h) => h.startsWith(pre)) ?? null, prefix);
    if (!href) throw new Error(`no ${prefix}* link on ${base}/ to screenshot the ${page} page`);
    return href;
  } finally { await ctx.close(); }
}

async function capture(browser, url, file, { prep } = {}) {
  const ctx = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, locale: 'ro-RO', reducedMotion: 'reduce' });
  await ctx.addCookies([
    { name: 'ab_popups', value: 'off', url: new URL(url).origin }, // shop's own popups would hide the difference (SHOP-PACKS.md)
    { name: 'ab_internal', value: '1', url: new URL(url).origin }, // our automated traffic, excluded from analytics
  ]);
  try {
    const tab = await ctx.newPage();
    if (prep) await prep(tab);
    const res = await tab.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
    if (!res || res.status() >= 400) throw new Error(`screenshot ${url}: HTTP ${res?.status()}`);
    await tab.evaluate(() => document.fonts?.ready);
    await tab.waitForTimeout(SETTLE_MS);
    const { rendered, height } = await tab.evaluate(() => ({
      rendered: document.documentElement.getAttribute('data-variant'),
      height: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
    }));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await tab.screenshot({ path: file, fullPage: true, clip: { x: 0, y: 0, width: VIEWPORT.width, height: Math.min(MAX_HEIGHT, height) }, animations: 'disabled', caret: 'hide' });
    stats.shots++;
    return rendered;
  } finally { await ctx.close(); }
}

export const LLM_WIDTH = 1024;
export const llmShotPath = (png) => path.join(path.dirname(png), 'llm', path.basename(png).replace(/\.png$/, '.jpg'));
/** Image the models see: the JPEG copy when it exists (older runs only have the PNG). */
export const llmImage = (png) => (fs.existsSync(llmShotPath(png)) ? llmShotPath(png) : png);

/** Downscale a saved PNG to a LLM_WIDTH-wide JPEG by rendering it in the browser (no image library needed). */
async function toJpeg(browser, png) {
  const jpg = llmShotPath(png);
  const ctx = await browser.newContext({ viewport: { width: LLM_WIDTH, height: 800 }, deviceScaleFactor: 1 });
  try {
    const tab = await ctx.newPage();
    await tab.setContent(`<html><body style="margin:0"><img id="i" style="display:block;width:${LLM_WIDTH}px" src="data:image/png;base64,${fs.readFileSync(png).toString('base64')}"></body></html>`);
    await tab.waitForFunction(() => document.getElementById('i').complete);
    const h = Math.ceil(await tab.evaluate(() => document.getElementById('i').getBoundingClientRect().height));
    fs.mkdirSync(path.dirname(jpg), { recursive: true });
    await tab.screenshot({ path: jpg, type: 'jpeg', quality: 70, fullPage: true, clip: { x: 0, y: 0, width: LLM_WIDTH, height: h } });
  } finally { await ctx.close(); }
}

/**
 * ensureShots(runDir, shopUrl, page, specs, opts) -> { [name]: absPath }
 * specs: [{ name, variant, hint? }]. Existing files are reused; missing ones need the shop (never in offline mode).
 */
export async function ensureShots(runDir, shopUrl, page, specs, opts = {}) {
  const out = {};
  const missing = [];
  for (const s of specs) {
    const file = path.join(runDir, 'lab/shots', `${s.name}.png`);
    out[s.name] = file;
    if (!fs.existsSync(file) || opts.refreshShots) missing.push({ ...s, file });
  }
  // The JPEG copy is made only when a shot is taken: shots that already exist (older runs: PNG only) are never changed, so
  // their cached votes stay valid.
  if (!missing.length) return out;
  if (isOffline(opts)) throw new OfflineMiss(`offline: lab screenshots missing (${missing.map((m) => m.name).join(', ')}) and the shop may not be called`);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  stats.browserLaunches++;
  try {
    const p = await resolvePath(browser, shopUrl, page, missing.find((m) => m.hint)?.hint);
    let prep;
    if (page === 'cart') {
      // An empty cart shows nothing worth comparing: add the first product (in the same variant) before the shot.
      const product = await resolvePath(browser, shopUrl, 'product');
      prep = (variant) => async (tab) => {
        await tab.goto(withQuery(shopUrl, product, variant), { waitUntil: 'networkidle', timeout: 30000 });
        const btn = tab.locator('#add-to-cart');
        if (await btn.count()) { await btn.first().click(); await tab.waitForLoadState('networkidle'); }
      };
    }
    for (const m of missing) {
      const url = withQuery(shopUrl, p, m.variant);
      const rendered = await capture(browser, url, m.file, { prep: prep?.(m.variant) });
      if (rendered && rendered !== m.variant) {
        fs.rmSync(m.file, { force: true });
        throw new Error(`shop rendered data-variant="${rendered}" for ${url}; variant ${m.variant} is unknown or disabled`);
      }
      await toJpeg(browser, m.file);
    }
    return out;
  } finally { await browser.close(); }
}

/**
 * Where browsing sessions start for a pattern page: home for home/cart patterns (an empty cart is no landing page), else the
 * same category/product page the vote screenshots show. Cached (lab-browse-start) so an offline replay needs no browser.
 */
export async function browseStartPath(shopUrl, page, hint, opts = {}) {
  if (page === 'home' || page === 'cart' || !LINK_PREFIX[page]) return '/';
  return cached('lab-browse-start', { origin: new URL(shopUrl).origin, page, hint: hint ?? null }, async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    stats.browserLaunches++;
    try { return await resolvePath(browser, shopUrl, page, hint); } finally { await browser.close(); }
  }, opts);
}
