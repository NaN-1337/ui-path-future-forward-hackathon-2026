// Local Playwright capture: the fallback for competitors and the only path for our own shop.
// Same result shape as firecrawl.scrape(). Chromium libs load via lib/env.js (import it first).
// Rate-limited answers (HTTP 429 …) carry rate_limited: true and are not cached; every other outcome (blocked, 404 …) is.
import fs from 'node:fs';
import path from 'node:path';
import '../../lib/env.js';
import { cached, cacheDir, hashKey } from '../../lib/cache.js';
import { VIEWPORT, MAX_SHOT_HEIGHT, MAX_MARKDOWN, DISMISS_JS, DETECT_OVERLAYS_JS, countNet, politely, hostOf, detectBlock, clip, parseOverlayResult } from './util.js';
import { pngInfo } from './png.js';
import { productSignals, isActionUrl, CART_PATH_SOURCE } from './links.js';
import { cartSignals } from './signals.js';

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
 * click: 'cart' | 'product' — navigation fallback of the page finder (finder.js): on `url`, click the header cart icon / the first
 *   product card like a visitor, then capture what that shows (the cart page, a cart drawer over `url`, or the product page).
 *   chooseTarget({ kind, candidates }) -> { index } | null is asked (an LLM pick) when no cart icon is recognised. Never types, never
 *   submits a form, never follows add-to-cart / wishlist / compare links. Result: + clicked { label, href, navigated, by }, validation
 *   { product, cart } (productSignals / cartSignals of the page reached), or status failed + nothing_to_click + clickables.
 */
export async function capture(url, opts = {}) {
  const input = { v: VERSION, key: opts.key || url, viewport: VIEWPORT, maxHeight: MAX_SHOT_HEIGHT, addToCart: Boolean(opts.addToCartFrom), ...(opts.intl && { locale: 'en-US' }), ...(opts.click && { click: opts.click }) };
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
      // Navigation fallback: click the cart icon / first product card, then capture the page (or drawer) that shows.
      let clicked = null;
      let drawer = false;
      if (opts.click) {
        // A bot wall (Cloudflare "Just a moment…", HTTP 403/429): nothing a visitor could click; report it as blocked.
        const t0 = await page.title().catch(() => '');
        const b0 = detectBlock({ statusCode, text: await page.evaluate(() => document.body?.innerText || '').catch(() => ''), title: t0 });
        if (b0.blocked || statusCode >= 400) return { status: b0.blocked ? 'blocked' : 'failed', error: b0.reason || `HTTP ${statusCode}`, ...(b0.rateLimited && { rate_limited: true }), statusCode, captured_at, title: t0, markdown: '', links: [], screenshot: null, finalUrl: page.url() };
        const r = await clickTarget(page, opts, navTimeout, (code) => { statusCode = code; });
        if (!r.ok) return { status: 'failed', error: r.error, nothing_to_click: true, clickables: r.candidates || [], statusCode, captured_at, title: await page.title().catch(() => ''), markdown: '', links: [], screenshot: null, finalUrl: page.url() };
        clicked = r.clicked;
        drawer = !clicked.navigated;
        if (!drawer) { await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {}); overlays.dismissed.push(...(await dismissOverlays(page))); }
      }
      // Scroll through the page so lazy-loaded images render, then return to the top (not with a cart drawer open: it would close).
      if (!drawer) await page.evaluate(async (max) => {
        const h = Math.min(document.documentElement.scrollHeight, max);
        for (let y = 0; y < h; y += 700) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 150)); }
        window.scrollTo(0, 0);
      }, MAX_SHOT_HEIGHT).catch(() => {});
      if (!drawer) overlays.dismissed.push(...(await dismissOverlays(page))); // popups that appear after a scroll
      const consent = overlays.dismissed.find((x) => x.kind === 'cookie')?.how || 'none';
      await page.waitForTimeout(500);
      const title = await page.title().catch(() => '');
      const text = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
      const block = detectBlock({ statusCode, text, title });
      const links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.href)).catch(() => []);
      const structure = await page.locator('body').ariaSnapshot({ timeout: 8000 }).catch(() => '');
      const height = await page.evaluate(() => document.documentElement.scrollHeight).catch(() => VIEWPORT.height);
      // A cart drawer is a viewport-sized overlay: screenshot what the visitor sees, not the whole page under it.
      const buf = drawer
        ? await page.screenshot({ fullPage: false, timeout: 30000 }).catch(() => null)
        : await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: VIEWPORT.width, height: Math.max(200, Math.min(height, MAX_SHOT_HEIGHT)) }, timeout: 30000 }).catch(() => null);
      let screenshot = null;
      if (buf) { screenshot = `pw-${cache_key}.png`; fs.writeFileSync(path.join(cacheDir('screenshots'), screenshot), buf); }
      let validation;
      if (opts.click) {
        const html = (await page.content().catch(() => '')).slice(0, 800000);
        validation = { product: productSignals(html).product, cart: cartSignals({ html, text, url: page.url(), drawer }).cart };
      }
      const base = { statusCode, captured_at, title, markdown: clip(text), links, screenshot, structure: clip(structure), consent, added_to_cart: added, finalUrl: page.url(), overlays, ...(clicked && { clicked, validation }) };
      if (block.blocked) return { ...base, status: 'blocked', error: block.reason, ...(block.rateLimited && { rate_limited: true }) };
      if (statusCode >= 400) return { ...base, status: 'failed', error: `HTTP ${statusCode}${statusCode === 404 ? ' (page not found)' : ''}` };
      if (!buf) return { ...base, status: 'failed', error: 'screenshot failed' };
      return { ...base, status: 'ok' };
    } finally {
      await ctx.close().catch(() => {});
    }
  }, { ...opts, shouldCache: (v) => !v.rate_limited }); // a "slow down" answer (HTTP 429 …) is not a verdict: never cached, a later run tries again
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

/**
 * In the page: find what a visitor would click. kind 'cart': the header cart icon / link (aria-label, title, icon class, cart path;
 * add-to-cart, wishlist, compare, login never); kind 'product': the first product card of the grid (an image link with a price in
 * its card, outside header / menus / footer). Marks it data-ab-pick="1". Not found: the header's clickable elements (for an LLM pick).
 * Runs inside the browser (serialised by Playwright), so it must stay self-contained.
 */
export function findTarget({ kind, cartRe }) {
  const CARTP = new RegExp(cartRe, 'i');
  const vw = innerWidth;
  const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width < 4 || r.height < 4) return false; const s = getComputedStyle(e); return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05; };
  const cls = (e) => (typeof e.className === 'string' ? e.className : e.getAttribute('class') || '');
  const words = (e) => [e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('data-testid'), e.id, cls(e), (e.innerText || '').trim().slice(0, 60),
    ...[...e.querySelectorAll('img[alt],svg,use,i,span[class]')].slice(0, 6).map((x) => [x.getAttribute('alt'), x.getAttribute('class'), x.getAttribute('href'), x.getAttribute('xlink:href')].filter(Boolean).join(' '))]
    .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  const pathOf = (h) => { try { return new URL(h, location.href).pathname; } catch { return ''; } };
  const sameHost = (h) => { try { return new URL(h, location.href).host === location.host; } catch { return false; } };
  const ACTION = /[?&](add[-_]to[-_](cart|wishlist|compare)|add-to-cart|remove_item|wishlist|compare|action|nonce|_wpnonce|quantity)=/i;
  const BAD = /add[-_ ]?to[-_ ]?(cart|bag|basket)|adaug[aă]|wishlist|favorit|compar|newsletter|abon|login|logare|autentific|account|contul|sign ?in/i;
  document.querySelectorAll('[data-ab-pick]').forEach((e) => e.removeAttribute('data-ab-pick'));
  const out = (e, label, href, list) => { e.setAttribute('data-ab-pick', '1'); return { found: true, label: String(label || '').slice(0, 80), href: href || null, tag: e.tagName.toLowerCase(), candidates: list }; };
  if (kind === 'cart') {
    const CART = /(^|[^a-z])(co[sș](ul)?|cart|basket|bag|shopping|minicart|mini-cart|panier|warenkorb|carrito|carrello|winkelwagen|kosar)([^a-z]|$)|cart|basket|minicart/i;
    const els = [...document.querySelectorAll('a[href],button,[role=button],[onclick],[data-toggle],[data-bs-toggle],[class*=cart i],[class*=basket i],[id*=cart i]')].filter(vis);
    const header = [];
    const scored = [];
    for (const e of els) {
      const r = e.getBoundingClientRect();
      if (r.top + scrollY > 260 || r.width > 420 || r.height > 200) continue; // the header, icon-sized
      if ((e.tagName === 'BUTTON' || e.tagName === 'INPUT') && e.type === 'submit' && e.closest('form')) continue; // never submit a form
      const href = e.tagName === 'A' ? e.href : '';
      if (href && (!sameHost(href) || ACTION.test(href))) continue;
      const l = words(e);
      const short = (e.getAttribute('aria-label') || e.getAttribute('title') || (e.innerText || '').trim()).replace(/\s+/g, ' ').slice(0, 60);
      const clickable = /^(A|BUTTON)$/.test(e.tagName) || e.getAttribute('role') === 'button';
      if (clickable && !BAD.test(l)) header.push({ e, tag: e.tagName.toLowerCase(), label: (short || l).slice(0, 80), href });
      if (!CART.test(l) || BAD.test(short) || /wishlist|favorit|compar/i.test(l)) continue;
      let s = 1;
      if (href && CARTP.test(pathOf(href))) s += 3;
      if (CART.test(e.getAttribute('aria-label') || '') || CART.test(e.getAttribute('title') || '')) s += 2;
      if (/minicart|mini-cart|header-cart|cart-icon|cart-toggle|cart-link|cart-trigger|shopping-cart|icon-cart|cart-btn|btn-cart|cart-count/i.test(l)) s += 2;
      if (r.left > vw * 0.5) s += 1;
      if (clickable) s += 1;
      scored.push({ e, s, l, href, short });
    }
    scored.sort((a, b) => b.s - a.s);
    window.__abCands = header.slice(0, 30);
    const list = window.__abCands.map((c) => ({ tag: c.tag, label: c.label, href: c.href || null, region: 'header' }));
    if (scored.length && scored[0].s >= 3) { const b = scored[0]; return out(b.e, b.short || b.l, b.href, list); }
    return { found: false, candidates: list };
  }
  const PRICE = /\d[\d.,\s]*\s?(€|\$|£|lei|ron|eur)|(€|\$|£)\s?\d/i;
  const anchors = [...document.querySelectorAll('a[href]')].filter((a) => vis(a) && sameHost(a.href) && !ACTION.test(a.href) && !a.closest('header,nav,footer,[role=navigation],[class*=menu i],[class*=breadcrumb i]'));
  const cands = [];
  for (const a of anchors) {
    const p = pathOf(a.href);
    if (p === location.pathname || p === '/' || BAD.test(a.innerText || '') || BAD.test(a.getAttribute('aria-label') || '')) continue;
    let card = a;
    for (let k = 0; k < 5 && card.parentElement; k++) { const up = card.parentElement; if (new Set([...up.querySelectorAll('a[href]')].map((x) => x.href)).size > 4) break; card = up; }
    const img = Boolean(a.querySelector('img,picture') || card.querySelector('img,picture'));
    const price = PRICE.test(card.innerText || '');
    const r = a.getBoundingClientRect();
    if (img && price) cands.push({ a, y: Math.round(r.top + scrollY), x: r.left });
  }
  cands.sort((p, q) => p.y - q.y || p.x - q.x);
  if (cands.length) { const c = cands[0]; return out(c.a, (c.a.innerText || c.a.getAttribute('title') || c.a.querySelector('img')?.alt || '').trim().replace(/\s+/g, ' '), c.a.href, []); }
  return { found: false, candidates: [] };
}
function markCandidate(i) {
  const c = (window.__abCands || [])[i];
  if (!c || !c.e.isConnected) return { found: false };
  document.querySelectorAll('[data-ab-pick]').forEach((e) => e.removeAttribute('data-ab-pick'));
  c.e.setAttribute('data-ab-pick', '1');
  return { found: true, label: c.label, href: c.href || null, tag: c.tag };
}

/** Find and click the target (finder navigation). -> { ok, clicked } | { ok: false, error, candidates } */
async function clickTarget(page, opts, navTimeout, setStatus) {
  const kind = opts.click;
  if (kind === 'product') { // product grids are often rendered on scroll
    await page.evaluate(async () => { for (let y = 0; y < 2400; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 200)); } window.scrollTo(0, 0); }).catch(() => {});
    await page.waitForTimeout(800);
  }
  let t = await page.evaluate(findTarget, { kind, cartRe: CART_PATH_SOURCE }).catch((e) => ({ found: false, candidates: [], error: String(e?.message || e) }));
  let by = 'heuristic';
  if (!t.found && kind === 'cart' && opts.chooseTarget && t.candidates?.length) {
    const ch = await opts.chooseTarget({ kind, candidates: t.candidates }).catch(() => null);
    if (ch && Number.isInteger(ch.index) && ch.index >= 0) { t = await page.evaluate(markCandidate, ch.index).catch(() => ({ found: false })); by = 'llm'; }
  }
  if (!t.found) return { ok: false, error: kind === 'cart' ? 'no cart icon or link to click in the page header' : 'no product card (image + price) to click on the page', candidates: t.candidates };
  const before = page.url().replace(/#.*$/, '');
  await page.waitForTimeout(1100); // politeness: the click loads another page of this site
  const onResp = (r) => { try { if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) setStatus(r.status()); } catch { /* ignore */ } };
  page.on('response', onResp);
  try {
    const href = t.href && !/^javascript:/i.test(t.href) ? t.href.replace(/#.*$/, '') : '';
    if (href && href !== before && hostOf(href) === hostOf(page.url()) && !isActionUrl(href)) {
      const resp = await page.goto(href, { waitUntil: 'domcontentloaded', timeout: navTimeout }).catch(() => null);
      if (!resp) return { ok: false, error: `the page behind the ${kind === 'cart' ? 'cart icon' : 'product card'} did not load` };
      setStatus(resp.status());
    } else {
      await page.locator('[data-ab-pick="1"]').first().click({ timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(1500);
      await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
    }
  } finally { page.off('response', onResp); }
  const navigated = page.url().replace(/#.*$/, '') !== before;
  return { ok: true, clicked: { kind, label: t.label || '', href: t.href || null, navigated, by } };
}
