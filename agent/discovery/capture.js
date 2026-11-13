// capture(runDir, opts) -> captures/<site>/<page>.png + .json for every approved competitor plus our own shop (`self`).
// Per page: Firecrawl scrape (screenshot + markdown + links), falling back to local Playwright; our shop is Playwright only.
// Blocked / failed pages are recorded (status + error) and logged as decisions; this function never throws on a page.
import fs from 'node:fs';
import path from 'node:path';
import '../../lib/env.js';
import { readJson, writeJson } from '../../lib/contracts.js';
import { isOffline, cacheDir } from '../../lib/cache.js';
import * as fire from './firecrawl.js';
import * as browser from './browser.js';
import { normalizeLinks, findCart, rankCategories, rankProducts } from './links.js';
import { VIEWPORT, hostOf, originOf, MAX_MARKDOWN, clip } from './util.js';

const PAGES = ['home', 'category', 'product', 'cart'];
const errMsg = (e) => String(e?.message || e).split('\n')[0].slice(0, 200);

export async function capture(runDir, opts = {}) {
  const brief = readJson(runDir, 'brief.json');
  const comps = readJson(runDir, 'competitors.json');
  const approvals = readJson(runDir, 'approvals.json', {});
  if (!approvals.competitors?.approved) throw new Error('capture needs an approved competitors list in approvals.json (the runner waits for the user first)');
  const log = opts.log || (() => {});
  const offline = isOffline(opts);

  const wanted = approvals.competitors.items;
  const known = new Set(comps.sites.map((s) => s.id));
  for (const id of wanted) if (!known.has(id)) log({ step: 'capture', decision: 'skip_unknown_site', level: 'warn', reason: `Approved site id "${id}" is not in competitors.json; skipped.` });
  const sites = [{ id: 'self', url: brief.shop_url, name: 'our shop' }, ...comps.sites.filter((s) => wanted.includes(s.id))];

  const state = { fcDown: null }; // circuit breaker: set once Firecrawl fails at account level (auth/credits)
  const results = [];
  const queue = [...sites];
  const workers = Array.from({ length: Math.min(Number(process.env.DISCOVERY_CONCURRENCY || 3), sites.length) }, async () => {
    while (queue.length) {
      const site = queue.shift();
      try { results.push(await captureSite(runDir, site, brief, { ...opts, offline }, log, state)); }
      catch (e) { // a bug or crash inside one site must not take the others down
        log({ step: 'capture', decision: 'site_failed', level: 'error', reason: `${site.id}: unexpected error while capturing (${errMsg(e)}).` });
        results.push({ id: site.id, status: 'failed', pages: {}, ok: 0 });
      }
    }
  });
  await Promise.all(workers);
  await browser.closeBrowser();
  results.sort((a, b) => sites.findIndex((s) => s.id === a.id) - sites.findIndex((s) => s.id === b.id));

  // Reflect the outcome in competitors.json (discovery owns this file).
  const status = Object.fromEntries(results.map((r) => [r.id, r.status]));
  writeJson(runDir, 'competitors.json', { ...comps, sites: comps.sites.map((s) => (status[s.id] ? { ...s, capture_status: status[s.id] } : s)) });

  return {
    sites: results.map((r) => r.id),
    blocked: results.filter((r) => r.status === 'blocked' || r.status === 'failed').map((r) => r.id),
    partial: results.filter((r) => r.status === 'partial').map((r) => r.id),
    pages_ok: results.reduce((n, r) => n + r.ok, 0),
    pages: Object.fromEntries(results.map((r) => [r.id, r.pages])),
  };
}

// Inspiration sites (lucky mode) are usually abroad: visit as a US/English shopper and use English link heuristics.
const INTL_CATEGORY_WORDS = 'collections shop all new arrivals bestsellers';

async function captureSite(runDir, site, brief, opts, log, state) {
  const isSelf = site.id === 'self';
  const intl = site.kind === 'inspiration';
  if (intl) opts = { ...opts, intl: { country: site.country || 'abroad' } };
  const pages = {};
  const done = {}; // page -> record (with links)
  const origin = originOf(site.url);
  const attempt = (page, url, extra) => getPage(runDir, site, page, url, brief, opts, log, state, extra);

  // 1. home
  const home = await attempt('home', site.url);
  pages.home = home.status;
  if (home.status !== 'ok') {
    const why = `home page ${home.status}: ${home.error}`;
    log({ step: 'capture', decision: home.status === 'blocked' ? 'skip_blocked_site' : 'skip_failed_site', level: 'warn', reason: `${site.id} (${hostOf(site.url)}): ${why}. Skipping its other pages; the patterns stage will use the remaining sites.`, data: { site: site.id } });
    for (const p of PAGES.slice(1)) pages[p] = (await writeSkipped(runDir, site, p, site.url, home.status, `skipped: ${why}`, home.captured_at)).status;
    return finish(site, pages);
  }
  const homeLinks = normalizeLinks(home.url, home.links);
  const nav = new Set(homeLinks);

  // 2. category (try up to two candidates; map as a last resort for sites whose home exposes no category link)
  let cats = rankCategories(homeLinks, intl ? INTL_CATEGORY_WORDS : brief.category);
  if (!cats.length && !isSelf && fire.hasFirecrawl()) {
    try {
      const m = await fire.map(site.url, intl ? 'collections' : brief.category, opts);
      cats = rankCategories(normalizeLinks(home.url, m.links), intl ? INTL_CATEGORY_WORDS : brief.category);
      log({ step: 'capture', decision: 'map_fallback', reason: `${site.id}: home page links revealed no category; Firecrawl map found ${cats.length} candidate(s).`, data: { site: site.id } });
    } catch (e) { log({ step: 'capture', decision: 'map_failed', level: 'warn', reason: `${site.id}: could not map the site (${errMsg(e)}).` }); }
  }
  let category = null;
  let productLinks = [];
  for (const url of cats.slice(0, 2)) {
    const r = await attempt('category', url);
    if (r.status === 'ok') { category = r; productLinks = rankProducts(normalizeLinks(r.url, r.links), r.markdown, nav); break; }
    log({ step: 'capture', decision: 'try_next_category', level: 'warn', reason: `${site.id}: category page ${url} ${r.status} (${r.error}); trying another.`, data: { site: site.id } });
  }
  pages.category = category ? 'ok' : (await writeSkipped(runDir, site, 'category', origin, 'failed', cats.length ? 'all category candidates failed' : 'no category link found on the home page', home.captured_at)).status;
  if (!category) log({ step: 'capture', decision: 'no_category', level: 'warn', reason: `${site.id}: no usable category page; continuing with product and cart.` });

  // 3. product
  if (!productLinks.length) productLinks = rankProducts(homeLinks, home.markdown, new Set());
  let product = null;
  for (const url of productLinks.slice(0, 2)) {
    const r = await attempt('product', url);
    if (r.status === 'ok') { product = r; break; }
    log({ step: 'capture', decision: 'try_next_product', level: 'warn', reason: `${site.id}: product page ${url} ${r.status} (${r.error}); trying another.`, data: { site: site.id } });
  }
  pages.product = product ? 'ok' : (await writeSkipped(runDir, site, 'product', origin, 'failed', productLinks.length ? 'all product candidates failed' : 'no product link found', home.captured_at)).status;

  // 4. cart: our shop gets a product added first; competitors' carts are captured as-is (empty is fine)
  // No cart link on the home page: probe the usual paths (a 404 ends that probe, max 3 requests per site).
  const cartCandidates = findCart(homeLinks) ? [findCart(homeLinks)] : (intl ? ['/cart', '/bag', '/basket'] : ['/cart', '/cos', '/cos-de-cumparaturi']).map((p) => origin + p).slice(0, isSelf ? 1 : 3);
  let cart;
  for (const cartUrl of cartCandidates) {
    cart = await attempt('cart', cartUrl, isSelf && product ? { addToCartFrom: product.url } : {});
    if (cart.status === 'ok' || !/HTTP 404/.test(cart.error || '')) break;
  }
  pages.cart = cart.status;
  if (cart.status !== 'ok') log({ step: 'capture', decision: 'cart_unavailable', level: 'warn', reason: `${site.id}: cart ${cart.status} (${cart.error}); an empty or blocked cart is acceptable, continuing.`, data: { site: site.id } });
  return finish(site, pages);

  function finish(s, pg) {
    const ok = Object.values(pg).filter((v) => v === 'ok').length;
    const status = pg.home !== 'ok' ? (pg.home === 'blocked' ? 'blocked' : 'failed') : ok === PAGES.length ? 'ok' : 'partial';
    log({ step: 'capture', decision: `site_${status}`, level: status === 'ok' ? 'info' : 'warn', reason: `${s.id}: ${ok}/${PAGES.length} pages captured (${PAGES.map((p) => `${p}:${pg[p] ?? '-'}`).join(', ')}).`, data: { site: s.id, pages: pg } });
    return { id: s.id, status, pages: pg, ok };
  }
}

/** Capture one page with the fallback chain; always writes captures/<site>/<page>.json (+ .png when ok). */
async function getPage(runDir, site, page, url, brief, opts, log, state, extra = {}) {
  const isSelf = site.id === 'self';
  const direct = isSelf || /^(localhost|127\.|\[::1\])/.test(new URL(url).hostname); // Firecrawl cannot reach local servers
  const attempts = [];
  const fcWasDown = Boolean(state.fcDown); // already announced: do not repeat per page
  let res = null;
  let method = null;

  if (!direct && fire.hasFirecrawl() && !state.fcDown) {
    try {
      const r = await fire.scrape(url, opts);
      attempts.push({ method: 'firecrawl', status: r.status, error: r.error, at: r.captured_at, code: r.statusCode, finalUrl: r.finalUrl });
      if (r.status === 'ok') { res = r; method = 'firecrawl'; }
    } catch (e) {
      attempts.push({ method: 'firecrawl', status: 'failed', error: errMsg(e) });
      if (/firecrawl (401|402|403)/.test(errMsg(e)) && !state.fcDown) {
        state.fcDown = errMsg(e);
        log({ step: 'capture', decision: 'firecrawl_disabled', level: 'warn', reason: `Firecrawl is unusable for this run (${state.fcDown}); every remaining page goes straight to the local browser.`, data: { error: state.fcDown } });
      }
    }
  } else if (!direct) attempts.push({ method: 'firecrawl', status: 'failed', error: state.fcDown || 'FIRECRAWL_API_KEY not set' });

  const notFound = attempts.length === 1 && [404, 410].includes(attempts[0].code);
  if (!res && !notFound) {
    if (attempts.length && !fcWasDown) log({ step: 'capture', decision: 'fallback_playwright', level: 'warn', reason: `${site.id}/${page}: Firecrawl ${attempts[0].status} (${attempts[0].error}); retrying once with a local browser.`, data: { site: site.id, page } });
    try {
      // Our own shop changes between runs, so re-capture it live when online; the result still lands in the cache for replay.
      const key = isSelf ? `self:${new URL(url).pathname}${new URL(url).search}` : url;
      const r = await browser.capture(url, { ...opts, key, refresh: isSelf ? !opts.offline : opts.refresh, ...extra });
      attempts.push({ method: 'playwright', status: r.status, error: r.error, at: r.captured_at, code: r.statusCode, finalUrl: r.finalUrl });
      if (r.status === 'ok') { res = r; method = 'playwright'; }
    } catch (e) { attempts.push({ method: 'playwright', status: 'failed', error: errMsg(e) }); }
  }

  const rel = `captures/${site.id}/${page}`;
  const intlTag = opts.intl ? `international site (${opts.intl.country}, visited as a US/English shopper): ` : '';
  if (!res) {
    const blocked = attempts.some((a) => a.status === 'blocked');
    const status = blocked ? 'blocked' : 'failed';
    const geo = opts.intl ? attempts.map((a) => a.finalUrl).find((u) => u && hostOf(u) !== hostOf(url)) : null;
    const error = (intlTag + (geo ? `geo-redirected to ${geo}; ` : '') + attempts.map((a) => `${a.method}: ${a.error || a.status}`).join(' | ')).slice(0, 400);
    const at = attempts.map((a) => a.at).filter(Boolean).sort().at(-1) || new Date().toISOString(); // cached attempts replay their original time
    writeJson(runDir, `${rel}.json`, { site: site.id, page, url, captured_at: at, method: attempts.at(-1)?.method || 'playwright', status, error, screenshot: null });
    removeStale(runDir, `${rel}.png`);
    return { status, error, url, links: [], markdown: '', captured_at: at };
  }

  const src = path.join(cacheDir('screenshots'), res.screenshot);
  const dest = path.join(runDir, `${rel}.png`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  const record = {
    site: site.id, page, url, captured_at: res.captured_at, method, status: 'ok',
    title: res.title || '', screenshot: `${rel}.png`,
    viewport: { width: res.size?.width || VIEWPORT.width, height: res.size?.height || VIEWPORT.height },
    markdown: clip(res.markdown, MAX_MARKDOWN),
    structure: method === 'playwright' ? { kind: 'aria-snapshot', consent: res.consent, added_to_cart: res.added_to_cart ?? undefined, snapshot: res.structure } : outline(res),
    cache_key: res.cache_key,
  };
  // A page captured after a geo/locale redirect to another host is still usable, but say so (the console shows `error`).
  if (opts.intl && res.finalUrl && hostOf(res.finalUrl) !== hostOf(url)) {
    record.error = `${intlTag}note: geo-redirected to ${res.finalUrl}; this is the page a visitor from there sees (captured ok)`.slice(0, 400);
    log({ step: 'capture', decision: 'geo_redirect', level: 'warn', reason: `${site.id}/${page}: international site redirected ${url} to ${res.finalUrl}; captured that page.`, data: { site: site.id, page } });
  }
  writeJson(runDir, `${rel}.json`, record);
  return { status: 'ok', url, links: res.links, markdown: res.markdown, title: res.title, captured_at: res.captured_at };
}

function outline(res) {
  const headings = (res.markdown || '').split('\n').filter((l) => /^#{1,3}\s/.test(l)).map((l) => l.trim().slice(0, 120)).slice(0, 60);
  return { kind: 'markdown-outline', headings, link_count: res.links.length, links: res.links.slice(0, 60) };
}

async function writeSkipped(runDir, site, page, url, status, error, at) {
  const rel = `captures/${site.id}/${page}`;
  const tagged = site.kind === 'inspiration' && !error.includes('international site') ? `international site (${site.country || 'abroad'}): ${error}` : error;
  writeJson(runDir, `${rel}.json`, { site: site.id, page, url, captured_at: at || new Date().toISOString(), method: site.id === 'self' ? 'playwright' : 'firecrawl', status: status === 'blocked' ? 'blocked' : 'failed', error: tagged.slice(0, 400), screenshot: null });
  removeStale(runDir, `${rel}.png`);
  return { status: status === 'blocked' ? 'blocked' : 'failed' };
}
const removeStale = (runDir, relPath) => { try { fs.rmSync(path.join(runDir, relPath)); } catch { /* none */ } };
