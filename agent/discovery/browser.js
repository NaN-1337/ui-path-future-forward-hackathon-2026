// Local Playwright capture: the fallback for competitors and the only path for our own shop.
// Same result shape as firecrawl.scrape(). Chromium libs load via lib/env.js (import it first).
import fs from 'node:fs';
import path from 'node:path';
import '../../lib/env.js';
import { cached, cacheDir, hashKey } from '../../lib/cache.js';
import { VIEWPORT, MAX_SHOT_HEIGHT, MAX_MARKDOWN, DISMISS_JS, DETECT_OVERLAYS_JS, countNet, politely, hostOf, detectBlock, clip, parseOverlayResult } from './util.js';
import { pngInfo } from './png.js';

const VERSION = 2; // scoped overlay dismissal + popup screenshot
// Navigation gives up after 25 s (a retry after a Firecrawl timeout: 15 s, see capture.js); DISCOVERY_NAV_TIMEOUT_MS overrides for tests.
const navLimit = () => Number(process.env.DISCOVERY_NAV_TIMEOUT_MS || 25000);
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 ab-research-bot';

let browserPromise = null;
async function getBrowser() {
  if (!browserPromise) browserPromise = import('playwright').then((pw) => pw.chromium.launch({ headless: true }));
  return browserPromise;
}
export async function closeBrowser() {
  if (!browserPromise) return;
  const b = await browserPromise.catch(() => null);
  browserPromise = null;
  await b?.close();
}

/**
 * capture(url, { key?, addToCart?, refresh?, offline? }) -> same shape as firecrawl.scrape()
 * key: stable cache identity (default the URL). Our own shop passes a key without host so replays survive a port change.
 * addToCartFrom: a product URL; visit it, click add-to-cart (best effort), then capture `url` (the cart) in the same session.
 */
export async function capture(url, opts = {}) {
  const input = { v: VERSION, key: opts.key || url, viewport: VIEWPORT, maxHeight: MAX_SHOT_HEIGHT, addToCart: Boolean(opts.addToCartFrom), ...(opts.intl && { locale: 'en-US' }) };
  const cache_key = hashKey(input);
  const value = await cached('browser', input, async () => {
    await politely(hostOf(url));
    countNet('playwright');
    const browser = await getBrowser();
    const ctx = await browser.newContext({ viewport: VIEWPORT, userAgent: UA, locale: opts.intl ? 'en-US' : 'ro-RO', ...(opts.intl && { extraHTTPHeaders: { 'Accept-Language': 'en-US,en;q=0.9' } }), ignoreHTTPSErrors: false });
    const page = await ctx.newPage();
    const navTimeout = Math.min(opts.navTimeout || navLimit(), navLimit());
    const captured_at = new Date().toISOString();
    try {
      let statusCode = null;
      let added = null;
      if (opts.addToCartFrom) {
        try { await page.goto(opts.addToCartFrom, { waitUntil: 'domcontentloaded', timeout: navTimeout }); await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {}); await dismissOverlays(page); added = await tryAddToCart(page); } catch { added = false; }
      }
      try {
        const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: navTimeout });
        statusCode = resp?.status() ?? null;
      } catch (e) {
        return { status: 'failed', error: `navigation failed: ${e.message.split('\n')[0].slice(0, 160)}`, statusCode, captured_at, title: '', markdown: '', links: [], screenshot: null };
      }
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      // Overlays: detect; screenshot a newsletter/discount modal before closing it (patterns can still learn it); dismiss.
      const overlays = { dismissed: [], popup: null, popup_kind: null, popup_text: '' };
      const seen = parseOverlayResult(await page.evaluate(DETECT_OVERLAYS_JS).catch(() => null));
      if (seen?.promo) {
        const pbuf = await page.screenshot({ fullPage: false, timeout: 15000 }).catch(() => null);
        if (pbuf) { overlays.popup = `pw-${cache_key}-popup.png`; overlays.popup_kind = 'newsletter'; overlays.popup_text = seen.found.find((f) => f.kind === 'newsletter')?.text || ''; fs.writeFileSync(path.join(cacheDir('screenshots'), overlays.popup), pbuf); }
      }
      overlays.dismissed.push(...(await dismissOverlays(page)));
      await page.waitForTimeout(400);
      // Scroll through the page so lazy-loaded images render, then return to the top.
      await page.evaluate(async (max) => {
        const h = Math.min(document.documentElement.scrollHeight, max);
        for (let y = 0; y < h; y += 700) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 150)); }
        window.scrollTo(0, 0);
      }, MAX_SHOT_HEIGHT).catch(() => {});
      overlays.dismissed.push(...(await dismissOverlays(page))); // popups that appear after a scroll
      const consent = overlays.dismissed.find((x) => x.kind === 'cookie')?.how || 'none';
      await page.waitForTimeout(500);
      const title = await page.title().catch(() => '');
      const text = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
      const block = detectBlock({ statusCode, text, title });
      const links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.href)).catch(() => []);
      const structure = await page.locator('body').ariaSnapshot({ timeout: 8000 }).catch(() => '');
      const height = await page.evaluate(() => document.documentElement.scrollHeight).catch(() => VIEWPORT.height);
      const buf = await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: VIEWPORT.width, height: Math.max(200, Math.min(height, MAX_SHOT_HEIGHT)) }, timeout: 30000 }).catch(() => null);
      let screenshot = null;
      if (buf) { screenshot = `pw-${cache_key}.png`; fs.writeFileSync(path.join(cacheDir('screenshots'), screenshot), buf); }
      const base = { statusCode, captured_at, title, markdown: clip(text), links, screenshot, structure: clip(structure), consent, added_to_cart: added, finalUrl: page.url(), overlays };
      if (block.blocked) return { ...base, status: 'blocked', error: block.reason };
      if (statusCode >= 400) return { ...base, status: 'failed', error: `HTTP ${statusCode}${statusCode === 404 ? ' (page not found)' : ''}` };
      if (!buf) return { ...base, status: 'failed', error: 'screenshot failed' };
      return { ...base, status: 'ok' };
    } finally {
      await ctx.close().catch(() => {});
    }
  }, opts);
  return { ...value, cache_key, size: value.screenshot ? pngInfo(fs.readFileSync(path.join(cacheDir('screenshots'), value.screenshot))) : null };
}

/** Run the scoped overlay script, then a real Escape key when something modal was there. -> [{ kind, how }] */
async function dismissOverlays(page) {
  const r = parseOverlayResult(await page.evaluate(DISMISS_JS).catch(() => null));
  if (r?.dismissed?.some((d) => d.kind !== 'chat' && d.kind !== 'cookie')) await page.keyboard.press('Escape').catch(() => {});
  return r?.dismissed || [];
}

async function tryAddToCart(page) {
  const sel = ['#add-to-cart', 'button[name="add-to-cart"]', 'button.add-to-cart', '[data-action="add-to-cart"]', 'button:has-text("Adaugă în coș")', 'button:has-text("Add to cart")'];
  for (const s of sel) {
    const el = page.locator(s).first();
    if (await el.count().catch(() => 0)) {
      await el.click({ timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(800);
      return true;
    }
  }
  return false;
}
