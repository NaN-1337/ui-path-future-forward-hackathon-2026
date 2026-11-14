// node --test agent/discovery/test/cart-open.test.js
// The cart drawer opened through Firecrawl `actions` (cart-open.js, firecrawl.js openCart) and the "slow down" outcomes (429 / 803) that must not be cached.
// No real network, no real Firecrawl key: a fake Firecrawl (globalThis.fetch) plays the actions for real in a local Chromium on a flanco.ro-like fixture
// (Magento minicart: the cart is a header link whose click opens a drawer; /checkout/cart/ is a 404), so the page-side scripts are the ones that ship.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-open-'));
process.env.CACHE_DIR = path.join(TMP, 'cache');
process.env.FIRECRAWL_API_KEY = 'test-key-not-real';
process.env.DISCOVERY_MIN_GAP_MS = '0';
process.env.DISCOVERY_FINDER_LLM = '0';
await import('../../../lib/env.js');
const { chromium } = await import('playwright');
const fire = await import('../firecrawl.js');
const { judgeCartOpen, parseCartReturns } = await import('../cart-open.js');
const { detectBlock, isRateLimited } = await import('../util.js');
const { findPage, siteBudget } = await import('../finder.js');
const { pngInfo } = await import('../png.js');

const ORIGIN = 'https://shop.fixture.test';
const COOKIE = '<div id="cookies" style="position:fixed;left:0;right:0;bottom:0;background:#eee;padding:16px;z-index:99">Folosim cookie-uri. <button onclick="this.parentNode.remove()">Accept toate</button></div>';
const pad = `<p>${'Cele mai bune oferte la electronice. '.repeat(30)}</p>`;
// The hidden drawer is in the HTML from the start (display:none) with the empty-cart message: a markdown-only check would accept it without any click.
const drawer = '<div id="minicart" class="block-minicart" style="display:none;position:fixed;top:0;right:0;width:380px;height:100vh;background:#fff;padding:24px;z-index:50"><h3>Coșul meu</h3><p>Nu ai produse în coș.</p><p>Subtotal 0 lei</p></div>';
const shell = (header, extra = '') => `<!doctype html><html lang="ro"><head><meta charset="utf-8"><title>Fixture Shop</title></head><body style="margin:0;font-family:sans-serif">
<header style="display:flex;gap:16px;padding:12px 24px;background:#123;color:#fff"><a href="/" style="color:#fff">Fixture</a><a href="/telefoane/" style="color:#fff">Telefoane</a>${header}</header>
<main style="padding:24px;min-height:1000px"><h1>Electronice</h1>${pad}</main>${extra}${COOKIE}</body></html>`;
const PAGES = {
  // Magento-like: icon link to /checkout/cart/ that opens the drawer (preventDefault), counter "0".
  drawer: shell(`<a class="action showcart" style="margin-left:auto;color:#fff" href="${ORIGIN}/checkout/cart/" title="Coș" onclick="event.preventDefault();document.getElementById('minicart').style.display='block'"><span class="text">Coș</span> <span class="counter">0</span></a>`, drawer),
  // A cart control whose click does nothing visible: the empty-cart text sits in the hidden drawer only.
  dead: shell(`<a class="action showcart" style="margin-left:auto;color:#fff" href="${ORIGIN}/checkout/cart/" title="Coș" onclick="event.preventDefault()"><span class="text">Coș</span> <span class="counter">0</span></a>`, drawer),
  // No cart control anywhere.
  none: shell(''),
  // A plain link that navigates to /checkout/cart/, which is a 404 here.
  to404: shell(`<a style="margin-left:auto;color:#fff" href="${ORIGIN}/checkout/cart/" title="Coș">Coș</a>`),
};

// ---- fake Firecrawl: runs the requested actions in Chromium on a fixture page
let browser;
const calls = { scrape: 0, shots: 0 };
const shots = new Map();
let fixture = 'drawer';
let override = null; // () => ({ status, json }) to answer instead of the fixture
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url ?? String(input);
  if (url.startsWith('https://fc-shots.test/')) { const b = shots.get(url); return new Response(b, { status: b ? 200 : 404, headers: { 'content-type': 'image/png' } }); }
  if (url !== 'https://api.firecrawl.dev/v2/scrape') throw new TypeError(`fetch failed (test: no network): ${url}`);
  calls.scrape++;
  if (override) { const o = override(); return new Response(JSON.stringify(o.json), { status: o.status ?? 200, headers: { 'content-type': 'application/json' } }); }
  const body = JSON.parse(init.body);
  browser ||= await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== ORIGIN) return route.fulfill({ status: 404, body: '' });
    if (u.pathname === '/') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: PAGES[fixture] });
    return route.fulfill({ status: 404, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>404</title><h1>Pagina nu a fost găsită</h1><p>Ne pare rău.</p>' });
  });
  const javascriptReturns = [];
  const screenshots = [];
  try {
    await page.goto(body.url, { waitUntil: 'domcontentloaded' });
    for (const a of body.actions) {
      if (a.type === 'wait') await page.waitForTimeout(Math.min(a.milliseconds, 150));
      else if (a.type === 'executeJavascript') javascriptReturns.push({ type: 'executeJavascript', value: await page.evaluate(a.script) });
      else if (a.type === 'press') await page.keyboard.press(a.key);
      else if (a.type === 'screenshot') { const u = `https://fc-shots.test/${++calls.shots}.png`; shots.set(u, await page.screenshot({ fullPage: Boolean(a.fullPage) })); screenshots.push(u); }
    }
    const fmt = body.formats.find((f) => f?.type === 'screenshot');
    const finalShot = fmt ? `https://fc-shots.test/${++calls.shots}.png` : null;
    if (finalShot) shots.set(finalShot, await page.screenshot({ fullPage: Boolean(fmt.fullPage) }));
    const data = { screenshot: finalShot, markdown: await page.evaluate(() => document.body.innerText), links: await page.evaluate(() => [...document.links].map((l) => l.href)), metadata: { statusCode: 200, title: await page.title(), url: page.url() }, actions: { javascriptReturns, screenshots } };
    return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'content-type': 'application/json' } });
  } finally { await ctx.close(); }
};
test.after(async () => { await browser?.close(); globalThis.fetch = realFetch; });

test('openCart: header cart control -> drawer opens -> cart signals in the VISIBLE text, screenshot of the drawer; cached', async () => {
  fixture = 'drawer';
  const r = await fire.openCart(`${ORIGIN}/`);
  assert.equal(r.status, 'ok', r.error);
  assert.equal(r.clicked.kind, 'cart');
  assert.equal(r.clicked.via, 'firecrawl');
  assert.equal(r.clicked.navigated, false, 'a drawer, not a page');
  assert.match(r.clicked.label, /Coș/);
  assert.deepEqual(r.validation, { product: null, cart: true });
  assert.match(r.markdown, /^## cart drawer \(visible text\)\n.*Nu ai produse în coș/s);
  const png = fs.readFileSync(path.join(process.env.CACHE_DIR, 'screenshots', r.screenshot));
  assert.deepEqual([pngInfo(png).width, pngInfo(png).height], [1366, 900], 'a viewport screenshot (the drawer is an overlay)');
  assert.equal(r.overlays.dismissed.some((d) => d.kind === 'cookie'), true, 'the cookie banner was dismissed first');
  assert.equal(fire.isCachedCartOpen(`${ORIGIN}/`), true);
  const before = calls.scrape;
  const again = await fire.openCart(`${ORIGIN}/`);
  assert.equal(calls.scrape, before, 'second call is a cache hit: no Firecrawl request');
  assert.equal(again.screenshot, r.screenshot);
  assert.equal(again.status, 'ok');
});

test('openCart: a hidden drawer that never opens is NOT accepted (empty-cart text in the DOM is not evidence)', async () => {
  fixture = 'dead';
  const r = await fire.openCart(`${ORIGIN}/?dead`);
  assert.equal(r.status, 'failed');
  assert.match(r.error, /nothing opened after the click/);
  assert.equal(r.screenshot, null);
});

test('openCart: no cart control -> nothing_to_click; a link to a 404 page -> failed, no cart signals', async () => {
  fixture = 'none';
  const a = await fire.openCart(`${ORIGIN}/?none`);
  assert.equal(a.status, 'failed');
  assert.equal(a.nothing_to_click, true);
  fixture = 'to404';
  const b = await fire.openCart(`${ORIGIN}/?to404`);
  assert.equal(b.status, 'failed');
  assert.match(b.error, /no cart signals/);
});

test('judgeCartOpen: empty message or totals + checkout button in the visible text; nothing else', () => {
  const click = { found: true, clicked: true, label: 'Coș', href: null, url: `${ORIGIN}/`, before: '' };
  const read = (drawer, extra = {}) => ({ url: `${ORIGIN}/`, title: 'x', drawer, text: drawer, ...extra });
  assert.equal(judgeCartOpen({ click, read: read('Coșul tău este gol'), homeUrl: `${ORIGIN}/` }).ok, true);
  assert.equal(judgeCartOpen({ click, read: read('Produs X 199 lei Subtotal 199 lei Finalizează comanda'), homeUrl: `${ORIGIN}/` }).ok, true);
  assert.equal(judgeCartOpen({ click, read: read('Coș (0) Telefoane Audio'), homeUrl: `${ORIGIN}/` }).ok, false, 'a header with "Coș (0)" is not a cart');
  assert.equal(judgeCartOpen({ click, read: read(''), homeUrl: `${ORIGIN}/` }).ok, false);
  assert.equal(judgeCartOpen({ click: { ...click, before: 'Nu aveti produse in cos.' }, read: read('Nu aveti produse in cos.'), homeUrl: `${ORIGIN}/` }).ok, true, 'flanco.ro through Firecrawl: unstyled page, the minicart text is visible before and after the click; no diacritics');
  const nav = judgeCartOpen({ click, read: { url: `${ORIGIN}/cos`, title: 'Coș', drawer: '', text: 'Coșul tău este gol' }, homeUrl: `${ORIGIN}/` });
  assert.equal(nav.ok, true);
  assert.equal(nav.clicked.navigated, true);
  assert.equal(nav.finalUrl, `${ORIGIN}/cos`);
  assert.equal(judgeCartOpen({ click: { found: false }, read: null, homeUrl: `${ORIGIN}/` }).nothingToClick, true);
  assert.deepEqual(Object.keys(parseCartReturns([{ type: 'x', value: '{"step":"click","found":true}' }, { value: '{"found":[]}' }, { value: '{"step":"read"}' }])), ['click', 'read']);
});

test('rate limits: 429, non-HTTP 803 and "too many requests" are slow-down answers, not blocks', () => {
  assert.equal(isRateLimited({ statusCode: 429 }), true);
  assert.equal(isRateLimited({ statusCode: 803 }), true);
  assert.equal(isRateLimited({ statusCode: 200, text: 'Too Many Requests. Please slow down.' }), true);
  assert.equal(isRateLimited({ statusCode: 200, text: `${'Produs. '.repeat(900)} rate limit` }), false, 'a long normal page that mentions it is not a rate-limit page');
  assert.equal(isRateLimited({ statusCode: 403 }), false);
  const b = detectBlock({ statusCode: 429, text: '' });
  assert.deepEqual([b.blocked, b.rateLimited], [true, true]);
  assert.equal(detectBlock({ statusCode: 403, text: '' }).rateLimited, undefined, 'a 403 is a real block');
  assert.equal(detectBlock({ statusCode: 200, text: 'Just a moment...', title: 'Just a moment...' }).rateLimited, undefined);
});

test('Firecrawl scrape: a page answering 803 is returned as rate_limited and NOT cached; the next call asks again', async () => {
  let n = 0;
  override = () => { n++; return { status: 200, json: { success: true, data: { markdown: '', links: [], metadata: { statusCode: 803, title: '' } } } }; };
  const url = `${ORIGIN}/limited-page`;
  const a = await fire.scrape(url);
  assert.equal(a.status, 'blocked');
  assert.equal(a.rate_limited, true);
  assert.equal(fire.isCachedScrape(url), false, 'nothing written to the cache');
  const before = calls.scrape;
  await fire.scrape(url);
  assert.equal(calls.scrape, before + 1, 'asked again, not replayed from the cache');
  // the shop calms down: the same URL now works and is cached normally
  fixture = 'drawer';
  override = null;
  override = () => ({ status: 200, json: { success: true, data: { markdown: 'Pagina', links: [], metadata: { statusCode: 200, title: 'Pagina' }, screenshot: 'https://fc-shots.test/1.png' } } });
  const ok = await fire.scrape(url);
  assert.equal(ok.status, 'ok');
  assert.equal(fire.isCachedScrape(url), true);
  override = null;
  assert.equal(n, 2);
});

test('Firecrawl scrape: HTTP 429 / credit errors from Firecrawl itself throw (transient) and a real 403 is cached as blocked', async () => {
  override = () => ({ status: 429, json: { error: 'Rate limit exceeded' } });
  await assert.rejects(fire.scrape(`${ORIGIN}/a`), /firecrawl 429/);
  override = () => ({ status: 400, json: { success: false, error: 'Insufficient credits to perform this request' } });
  await assert.rejects(fire.scrape(`${ORIGIN}/b`), /credits/);
  assert.equal(fire.isCachedScrape(`${ORIGIN}/a`) || fire.isCachedScrape(`${ORIGIN}/b`), false);
  override = () => ({ status: 200, json: { success: false, error: 'Forbidden: site blocks scraping (403)' } });
  const blocked = await fire.scrape(`${ORIGIN}/c`);
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.rate_limited, undefined);
  assert.equal(fire.isCachedScrape(`${ORIGIN}/c`), true, 'a deterministic refusal is cached');
  override = null;
});

test('finder: the local browser is blocked -> the cart is found by navigation through Firecrawl (found_by navigation, note says Firecrawl)', async () => {
  fixture = 'drawer';
  const home = { url: `${ORIGIN}/`, links: [`${ORIGIN}/telefoane/`], markdown: 'Fixture', shot: null };
  const asked = [];
  const attempt = async (url, extra) => {
    asked.push(extra.via === 'firecrawl' ? 'firecrawl' : extra.click ? 'local-click' : 'plain');
    if (extra.click && extra.via !== 'firecrawl') return { status: 'blocked', error: 'HTTP 403 from the site', url };
    if (extra.via === 'firecrawl') { const r = await fire.openCart(url); return { status: r.status, url, clicked: r.clicked, validation: r.validation, error: r.error }; }
    return { status: 'failed', error: 'HTTP 404', notFound: true, url }; // any other candidate: 404, like /checkout/cart/
  };
  const f = await findPage('cart', { site: { id: 'fixture', url: `${ORIGIN}/` }, home, catWords: 'electronice', brief: { category: 'electronice' }, opts: {}, budget: siteBudget(), exclude: [], attempt });
  assert.ok(f.result, JSON.stringify(f.tried));
  assert.equal(f.found_by, 'navigation');
  assert.equal(f.validated, true);
  assert.equal(f.confidence, 0.85);
  assert.match(f.reason, /opened the cart drawer via Firecrawl/);
  assert.deepEqual(asked.filter((x) => x !== 'plain'), ['local-click', 'firecrawl'], 'the local browser first, Firecrawl only after it was blocked');
  assert.ok(f.tried.some((t) => /navigation via Firecrawl: clicked "Coș \(0\)|navigation via Firecrawl: clicked "Coș/.test(t)), f.tried.join(' | '));
});

test('finder: a local browser that simply finds nothing to click does not spend a Firecrawl request', async () => {
  const home = { url: `${ORIGIN}/`, links: [], markdown: '', shot: null };
  const asked = [];
  const attempt = async (url, extra) => { asked.push(extra.via === 'firecrawl' ? 'firecrawl' : extra.click ? 'local-click' : 'plain'); return extra.click ? { status: 'failed', error: 'no cart icon', nothingToClick: true, url } : { status: 'failed', error: 'HTTP 404', notFound: true, url }; };
  const f = await findPage('cart', { site: { id: 'fixture', url: `${ORIGIN}/` }, home, catWords: 'electronice', brief: { category: 'electronice' }, opts: {}, budget: siteBudget(), exclude: [], attempt });
  assert.equal(f.result, null);
  assert.equal(asked.includes('firecrawl'), false);
});
