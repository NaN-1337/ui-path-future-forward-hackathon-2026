// capture(runDir, opts) -> captures/<site>/<page>.png + .json for every approved competitor plus our own shop (`self`).
// brief.options.capture picks the page types (default all four) and how many category / product pages per site (1–3, default 1):
// extra pages are <page>-<n>.png/.json with `index: n`; the first stays <page>.png. Our shop follows the same settings.
// Per page: Firecrawl scrape (screenshot + markdown + links), falling back to local Playwright; our shop is Playwright only.
// Blocked / failed pages are recorded (status + error) and logged as decisions; this function never throws on a page.
import fs from 'node:fs';
import path from 'node:path';
import '../../lib/env.js';
import { readJson, writeJson } from '../../lib/contracts.js';
import { isOffline, cacheDir, cached, OfflineMiss } from '../../lib/cache.js';
import * as fire from './firecrawl.js';
import * as browser from './browser.js';
import { normalizeLinks, findCart, rankCategories, rankProducts, productSignals } from './links.js';
import { categoryInEnglish } from './discover.js';
import { VIEWPORT, hostOf, originOf, MAX_MARKDOWN, clip, politely, countNet, describeDismissed } from './util.js';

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

/** brief.options.capture -> { pages, per } with the defaults (all four types, one page each). */
export function captureOptions(brief) {
  const c = brief?.options?.capture || {};
  const pages = Array.isArray(c.pages) && c.pages.length ? PAGES.filter((p) => c.pages.includes(p)) : [...PAGES];
  const n = (x) => (Number.isInteger(x) && x >= 1 && x <= 3 ? x : 1);
  return { pages, per: { home: 1, category: n(c.per_type?.category), product: n(c.per_type?.product), cart: 1 } };
}
/** File stem of the n-th page of a type: product, product-2, product-3. */
export const slotKey = (page, index = 1) => (index > 1 ? `${page}-${index}` : page);
/** Every capture slot the options ask for, in reading order: [{ page, index, key }]. */
export const captureSlots = (cfg) => cfg.pages.flatMap((page) => Array.from({ length: cfg.per[page] }, (_, i) => ({ page, index: i + 1, key: slotKey(page, i + 1) })));
const samePage = (a, b) => { try { const x = new URL(a), y = new URL(b); return x.host === y.host && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, ''); } catch { return a === b; } };
const distinct = (urls) => urls.filter((u, i) => urls.findIndex((v) => samePage(u, v)) === i);

const OVERLOAD_RE = /firecrawl 408|HTTP 50[234]|HTTP 429|timed? ?out/i;
const BACKOFF_MS = Number(process.env.DISCOVERY_BACKOFF_MS || 10000);
const MAX_PROBES = 6;
const PROBE_VERSION = 3;
const PROBE_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 ab-research-bot';

/**
 * One plain GET of a product candidate (cached, polite, 8 s timeout, first 800 KB) to check it is a product page before a
 * capture is spent on it. -> { product: true | false | null } ; null (could not tell: blocked, timeout, offline miss) = capture as before.
 */
export async function probeProduct(url, opts = {}) {
  if (/^(localhost|127\.|\[::1\])/.test(new URL(url).hostname)) return { product: null };
  try {
    return await cached('discovery-probe', { v: PROBE_VERSION, url }, async () => {
      await politely(hostOf(url));
      countNet('probe');
      try {
        const res = await fetch(url, { headers: { 'user-agent': PROBE_UA, accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
        if (!res.ok || !/html/i.test(res.headers.get('content-type') || '')) return { product: null, code: res.status };
        const html = (await res.text()).slice(0, 800000);
        return { ...productSignals(html), code: res.status };
      } catch (e) { return { product: null, error: String(e?.message || e).slice(0, 120) }; }
    }, { ...opts, shouldCache: (v) => v.product !== null });
  } catch (e) {
    if (e instanceof OfflineMiss) return { product: null };
    throw e;
  }
}

async function captureSite(runDir, site, brief, opts, log, state) {
  const isSelf = site.id === 'self';
  const intl = site.kind === 'inspiration';
  if (intl) opts = { ...opts, intl: { country: site.country || 'abroad' } };
  const cfg = captureOptions(brief);
  const slots = captureSlots(cfg);
  const want = (p) => cfg.pages.includes(p);
  const pages = {}; // slot key -> status
  const origin = originOf(site.url);
  // quiet: fetched only to find links (a page type the owner did not ask for); nothing is written for it.
  // Back off after 2 consecutive overload answers (503 / 408 / 429) from one site instead of hammering it.
  let overloadStreak = 0;
  const attempt = async (page, url, extra = {}) => {
    const r = await getPage(runDir, site, page, url, brief, opts, log, state, extra);
    const rawErr = `${r.error || ''} ${r.rawText || ''}`;
    if (r.status !== 'ok' && OVERLOAD_RE.test(rawErr)) overloadStreak++;
    else overloadStreak = 0;
    if (overloadStreak >= 2) {
      overloadStreak = 0;
      const ms = opts.offline ? 0 : BACKOFF_MS;
      log({ step: 'capture', decision: 'backoff', level: 'warn', reason: `${site.id}: two overload answers in a row (${rawErr.match(OVERLOAD_RE)?.[0] || 'timeout'}); waiting ${BACKOFF_MS < 1000 ? (BACKOFF_MS / 1000).toFixed(1) : Math.round(BACKOFF_MS / 1000)} s before the next page so we don't hammer the site.`, data: { site: site.id, page } });
      if (ms) await new Promise((res) => setTimeout(res, ms));
    }
    return r;
  };
  // Abroad competitors: rank links with the category in English (cached from discovery), not only the brief's language.
  const en = site.abroad && !intl ? await categoryInEnglish(brief, opts).catch(() => null) : null;
  const catWords = intl ? INTL_CATEGORY_WORDS : site.abroad ? `${en || ''} ${brief.category} ${INTL_CATEGORY_WORDS}`.trim() : brief.category;

  // 1. home (always fetched: the other pages are found from its links)
  const home = await attempt('home', site.url, { quiet: !want('home') });
  if (want('home')) pages.home = home.status;
  if (home.status !== 'ok') {
    const why = stripTail(home.error);
    log({ step: 'capture', decision: home.status === 'blocked' ? 'skip_blocked_site' : 'skip_failed_site', level: 'warn', reason: `${site.id} (${hostOf(site.url)}): ${why}. Skipping its other pages; the patterns stage uses the remaining sites.`, data: { site: site.id, ...(home.debug && { debug: home.debug }) } });
    for (const s of slots) if (s.page !== 'home') pages[s.key] = (await writeSkipped(runDir, site, s.page, site.url, home.status, `Not tried: ${why[0].toLowerCase()}${why.slice(1)}, so the other pages were skipped — the run continues.`, home.captured_at, s.index)).status;
    return finish(site, pages, home.status);
  }
  const homeLinks = normalizeLinks(home.url, home.links);
  const nav = new Set(homeLinks);

  // 2. categories: N distinct ones (try N+1 candidates, at least 2; map as a last resort when the home page shows none)
  const needCategory = want('category') || want('product') || (isSelf && want('cart'));
  const nCat = want('category') ? cfg.per.category : 1;
  let cats = needCategory ? rankCategories(homeLinks, catWords) : [];
  if (needCategory && !cats.length && !isSelf && fire.hasFirecrawl()) {
    try {
      const m = await fire.map(site.url, intl ? 'collections' : brief.category, opts);
      cats = rankCategories(normalizeLinks(home.url, m.links), catWords);
      log({ step: 'capture', decision: 'map_fallback', reason: `${site.id}: home page links revealed no category; Firecrawl map found ${cats.length} candidate(s).`, data: { site: site.id } });
    } catch (e) { log({ step: 'capture', decision: 'map_failed', level: 'warn', reason: `${site.id}: could not map the site (${errMsg(e)}).` }); }
  }
  const categories = [];
  let lastCatFail = null;
  let tried = 0;
  for (const url of cats) {
    if (categories.length >= nCat || tried >= Math.max(2, nCat + 1)) break;
    tried++;
    const r = await attempt('category', url, { index: categories.length + 1, quiet: !want('category') });
    if (r.status === 'ok') categories.push(r);
    else if ((lastCatFail = r)) log({ step: 'capture', decision: 'try_next_category', level: 'warn', reason: `${site.id}: category page ${url}: ${stripTail(r.error).replace(/^The shop's category page /, '')}; trying another.`, data: { site: site.id, ...(r.debug && { debug: r.debug }) } });
  }
  if (want('category')) {
    for (let i = 1; i <= nCat; i++) {
      const key = slotKey('category', i);
      if (categories[i - 1]) { pages[key] = 'ok'; continue; }
      const why = i === 1 ? (lastCatFail ? `${stripTail(lastCatFail.error)} (tried ${tried} category ${tried === 1 ? 'page' : 'pages'})` : cats.length ? 'no category page could be read' : 'no category link found on the home page') : `only ${categories.length} distinct category page(s) found`;
      pages[key] = (await writeSkipped(runDir, site, 'category', origin, lastCatFail?.status === 'blocked' && i === 1 ? 'blocked' : 'failed', why, home.captured_at, i, i === 1 ? lastCatFail?.debug : null)).status;
    }
    if (!categories.length) log({ step: 'capture', decision: 'no_category', level: 'warn', reason: `${site.id}: no usable category page; continuing with product and cart.` });
    else if (categories.length < nCat) log({ step: 'capture', decision: 'fewer_pages', level: 'warn', reason: `${site.id}: ${categories.length} of ${nCat} category pages captured (no more distinct categories on the home page).`, data: { site: site.id, page: 'category' } });
  }

  // 3. products: N distinct ones, linked from the first category (then other categories, then home)
  const needProduct = want('product') || (isSelf && want('cart'));
  const nProd = want('product') ? cfg.per.product : 1;
  const fromCat = (r) => rankProducts(normalizeLinks(r.url, r.links), r.markdown, nav);
  let productLinks = categories[0] ? fromCat(categories[0]) : [];
  const homeProducts = () => rankProducts(homeLinks, home.markdown, new Set());
  if (!productLinks.length) productLinks = homeProducts();
  if (nProd > 1) productLinks = distinct([...productLinks, ...categories.slice(1).flatMap(fromCat), ...homeProducts()]);
  const products = [];
  let lastProdFail = null;
  let probes = 0;
  tried = 0;
  for (const url of needProduct ? productLinks : []) {
    if (products.length >= nProd || tried >= Math.max(2, nProd + 1)) break;
    if (products.some((p) => samePage(p.url, url))) continue;
    if (!isSelf && probes < MAX_PROBES) {
      probes++;
      const pr = await probeProduct(url, opts);
      if (pr.product === false) {
        log({ step: 'capture', decision: 'not_a_product', level: 'info', reason: `${site.id}: ${url} has no product markers (JSON-LD Product, og:type product, add-to-cart); skipped without capturing it.`, data: { site: site.id, url } });
        continue;
      }
    }
    tried++;
    const r = await attempt('product', url, { index: products.length + 1, quiet: !want('product') });
    if (r.status === 'ok') products.push(r);
    else if ((lastProdFail = r)) log({ step: 'capture', decision: 'try_next_product', level: 'warn', reason: `${site.id}: product page ${url}: ${stripTail(r.error).replace(/^The shop's product page /, '')}; trying another.`, data: { site: site.id, ...(r.debug && { debug: r.debug }) } });
  }
  if (want('product')) {
    for (let i = 1; i <= nProd; i++) {
      const key = slotKey('product', i);
      if (products[i - 1]) { pages[key] = 'ok'; continue; }
      const why = i === 1 ? (lastProdFail ? `${stripTail(lastProdFail.error)} (tried ${tried} product ${tried === 1 ? 'page' : 'pages'})` : productLinks.length ? 'no product page could be read' : 'no product link found') : `only ${products.length} distinct product page(s) found`;
      pages[key] = (await writeSkipped(runDir, site, 'product', origin, lastProdFail?.status === 'blocked' && i === 1 ? 'blocked' : 'failed', why, home.captured_at, i, i === 1 ? lastProdFail?.debug : null)).status;
    }
    if (products.length && products.length < nProd) log({ step: 'capture', decision: 'fewer_pages', level: 'warn', reason: `${site.id}: ${products.length} of ${nProd} product pages captured (no more distinct products linked).`, data: { site: site.id, page: 'product' } });
  }

  // 4. cart: our shop gets a product added first; competitors' carts are captured as-is (empty is fine)
  // No cart link on the home page: probe the usual paths (a 404 ends that probe, max 3 requests per site).
  if (want('cart')) {
    const probes = intl || site.abroad ? ['/cart', '/bag', '/basket'] : ['/cart', '/cos', '/cos-de-cumparaturi'];
    const cartCandidates = findCart(homeLinks) ? [findCart(homeLinks)] : probes.map((p) => origin + p).slice(0, isSelf ? 1 : 3);
    let cart;
    for (const cartUrl of cartCandidates) {
      cart = await attempt('cart', cartUrl, isSelf && products[0] ? { addToCartFrom: products[0].url } : {});
      if (cart.status === 'ok' || !/HTTP 404/.test(cart.error || '')) break;
    }
    pages.cart = cart.status;
    if (cart.status !== 'ok') log({ step: 'capture', decision: 'cart_unavailable', level: 'warn', reason: `${site.id}: ${stripTail(cart.error)}; an empty or blocked cart is acceptable, continuing.`, data: { site: site.id, ...(cart.debug && { debug: cart.debug }) } });
  }
  return finish(site, pages, 'ok');

  function finish(s, pg, homeStatus) {
    const keys = slots.map((x) => x.key);
    const ok = keys.filter((k) => pg[k] === 'ok').length;
    const status = homeStatus !== 'ok' ? (homeStatus === 'blocked' ? 'blocked' : 'failed') : ok === keys.length ? 'ok' : 'partial';
    log({ step: 'capture', decision: `site_${status}`, level: status === 'ok' ? 'info' : 'warn', reason: `${s.id}: ${ok}/${keys.length} pages captured (${keys.map((k) => `${k}:${pg[k] ?? '-'}`).join(', ')}).`, data: { site: s.id, pages: pg } });
    return { id: s.id, status, pages: pg, ok };
  }
}

/**
 * Capture one page with the fallback chain; writes captures/<site>/<page>[-<n>].json (+ .png when ok),
 * nothing when `quiet` (a page type fetched only for its links).
 */
async function getPage(runDir, site, page, url, brief, opts, log, state, { index = 1, quiet = false, ...extra } = {}) {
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
      // Thrown = transient or an offline cache miss: not cached, so it must not shape what is written (replays stay identical).
      attempts.push({ method: 'firecrawl', status: 'failed', error: errMsg(e), transient: true });
      if (/firecrawl (401|402|403)/.test(errMsg(e)) && !state.fcDown) {
        state.fcDown = errMsg(e);
        log({ step: 'capture', decision: 'firecrawl_disabled', level: 'warn', reason: `Firecrawl is unusable for this run (${state.fcDown}); every remaining page goes straight to the local browser.`, data: { error: state.fcDown } });
      }
    }
  } else if (!direct) attempts.push({ method: 'firecrawl', status: 'failed', error: state.fcDown || 'FIRECRAWL_API_KEY not set' });

  const notFound = attempts.length === 1 && [404, 410].includes(attempts[0].code);
  if (!res && !notFound) {
    if (attempts.length && !fcWasDown) log({ step: 'capture', decision: 'fallback_playwright', level: 'warn', reason: `${site.id}/${page}: ${shortCause(attempts[0])} through Firecrawl; retrying once with a local browser.`, data: { site: site.id, page, debug: { method: attempts[0].method, error: attempts[0].error, code: attempts[0].code ?? null } } });
    try {
      // Our own shop changes between runs, so re-capture it live when online; the result still lands in the cache for replay.
      const key = isSelf ? `self:${new URL(url).pathname}${new URL(url).search}` : url;
      const r = await browser.capture(url, { ...opts, key, refresh: isSelf ? !opts.offline : opts.refresh, ...extra });
      attempts.push({ method: 'playwright', status: r.status, error: r.error, at: r.captured_at, code: r.statusCode, finalUrl: r.finalUrl });
      if (r.status === 'ok') { res = r; method = 'playwright'; }
    } catch (e) { attempts.push({ method: 'playwright', status: 'failed', error: errMsg(e) }); }
  }

  const rel = `captures/${site.id}/${slotKey(page, index)}`;
  const idx = index > 1 ? { index } : {};
  const intlTag = opts.intl ? `This is an international site (${opts.intl.country}, visited as a US/English shopper). ` : '';
  if (!res) {
    const blocked = attempts.some((a) => a.status === 'blocked');
    const status = blocked ? 'blocked' : 'failed';
    const geo = opts.intl ? attempts.map((a) => a.finalUrl).find((u) => u && hostOf(u) !== hostOf(url)) : null;
    // Short and human for the owner; the raw provider text stays in structure.debug.
    const error = (intlTag + (geo ? `It redirected to ${geo}. ` : '') + humanError(page, attempts)).slice(0, 400);
    const debug = { attempts: attempts.map((a) => ({ method: a.method, status: a.status, ...(a.code && { code: a.code }), error: a.transient ? TRANSIENT_NOTE : String(a.error || '').slice(0, 500) })) };
    const rawText = attempts.map((a) => a.error || '').join(' | ');
    const at = attempts.map((a) => a.at).filter(Boolean).sort().at(-1) || new Date().toISOString(); // cached attempts replay their original time
    if (!quiet) {
      writeJson(runDir, `${rel}.json`, { site: site.id, page, url, captured_at: at, method: attempts.at(-1)?.method || 'playwright', status, error, screenshot: null, structure: { debug }, ...idx });
      removeStale(runDir, `${rel}.png`);
      removeStale(runDir, `${rel}-popup.png`);
    }
    return { status, error, debug, rawText, url, links: [], markdown: '', captured_at: at };
  }

  if (quiet) return { status: 'ok', url, links: res.links, markdown: res.markdown, title: res.title, captured_at: res.captured_at };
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
    ...idx,
  };
  // Overlays dismissed before the screenshot, and the promo popup kept as its own screenshot (the patterns stage can learn it).
  const notes = [];
  const dismissed = res.overlays?.dismissed || [];
  if (dismissed.length) {
    record.structure.overlays = dismissed;
    notes.push(`Dismissed before the screenshot: ${describeDismissed(dismissed)}.`);
  }
  if (res.overlays?.popup) {
    const popupRel = `${rel}-popup.png`;
    fs.copyFileSync(path.join(cacheDir('screenshots'), res.overlays.popup), path.join(runDir, popupRel));
    record.structure.popup = { screenshot: popupRel, kind: res.overlays.popup_kind || 'newsletter' };
    notes.push(`The ${res.overlays.popup_kind === 'newsletter' ? 'newsletter/discount popup' : 'popup'} is saved separately as ${popupRel}.`);
    log({ step: 'capture', decision: 'popup_saved', reason: `${site.id}/${slotKey(page, index)}: a newsletter/discount popup was open; saved it as its own screenshot, then closed it for the page screenshot.`, data: { site: site.id, page, popup: popupRel } });
  } else removeStale(runDir, `${rel}-popup.png`);
  // A page captured after a geo/locale redirect to another host is still usable, but say so.
  if (opts.intl && res.finalUrl && hostOf(res.finalUrl) !== hostOf(url)) {
    notes.unshift(`${intlTag}It redirected to ${res.finalUrl}; this is the page a visitor from there sees.`);
    log({ step: 'capture', decision: 'geo_redirect', level: 'warn', reason: `${site.id}/${page}: international site redirected ${url} to ${res.finalUrl}; captured that page.`, data: { site: site.id, page } });
  }
  if (notes.length) record.note = notes.join(' ').slice(0, 600);
  writeJson(runDir, `${rel}.json`, record);
  return { status: 'ok', url, links: res.links, markdown: res.markdown, title: res.title, captured_at: res.captured_at };
}

function outline(res) {
  const headings = (res.markdown || '').split('\n').filter((l) => /^#{1,3}\s/.test(l)).map((l) => l.trim().slice(0, 120)).slice(0, 60);
  return { kind: 'markdown-outline', headings, link_count: res.links.length, links: res.links.slice(0, 60) };
}

async function writeSkipped(runDir, site, page, url, status, error, at, index = 1, debug = null) {
  const rel = `captures/${site.id}/${slotKey(page, index)}`;
  const human = /[.!?]$/.test(error) ? error : `${error[0].toUpperCase()}${error.slice(1)} — skipped, the run continues.`;
  const tagged = site.kind === 'inspiration' && !human.includes('international site') ? `This is an international site (${site.country || 'abroad'}). ${human}` : human;
  writeJson(runDir, `${rel}.json`, { site: site.id, page, url, captured_at: at || new Date().toISOString(), method: site.id === 'self' ? 'playwright' : 'firecrawl', status: status === 'blocked' ? 'blocked' : 'failed', error: tagged.slice(0, 400), screenshot: null, ...(debug && { structure: { debug } }), ...(index > 1 && { index }) });
  removeStale(runDir, `${rel}.png`);
  return { status: status === 'blocked' ? 'blocked' : 'failed' };
}
const TRANSIENT_NOTE = 'Firecrawl failed transiently (not cached, retried live on the next run); the raw text is in log.jsonl';
const PAGE_WORD = { home: 'home', category: 'category', product: 'product', cart: 'cart' };
const raw = (a) => `${a.status || ''} ${a.code || ''} ${a.error || ''}`;
/** One attempt in a few words: "timed out", "HTTP 503", "bot protection" … */
function shortCause(a) {
  const t = raw(a);
  const code = a.code >= 400 ? a.code : Number((t.match(/HTTP (\d{3})/) || [])[1]) || null;
  if (code === 404 || code === 410) return 'not found';
  if (code >= 500) return `server error (HTTP ${code})`;
  if (/captcha|bot-?protection|just a moment|access denied|HTTP 40[13]|HTTP 429|forbidden|blocked/i.test(t) && !/408|timed? ?out|timeout/i.test(t)) return 'blocked by bot protection';
  if (/408|timed? ?out|timeout/i.test(t)) return 'timed out';
  if (/ENOTFOUND|getaddrinfo|ERR_NAME|ECONNREFUSED|ERR_CONNECTION/i.test(t)) return 'address not reachable';
  if (/FIRECRAWL_API_KEY|firecrawl (401|402|403)/i.test(t)) return 'capture service unavailable';
  return 'could not be read';
}
/**
 * The owner-facing sentence for a page that could not be captured. The most telling attempt wins:
 * not found > server error > bot protection > slow > unreachable. Raw provider text goes to structure.debug.
 */
export function humanError(page, attempts = []) {
  const what = `The shop's ${PAGE_WORD[page] || page} page`;
  const causes = attempts.filter((a) => !a.transient).map(shortCause);
  const pick = ['not found', 'server error', 'blocked by bot protection', 'timed out', 'address not reachable', 'capture service unavailable'].map((p) => causes.find((c) => c.startsWith(p))).find(Boolean) || 'could not be read';
  const say = {
    'not found': `${what} was not found (HTTP 404)`,
    'blocked by bot protection': `${what} is behind bot protection`,
    'timed out': `${what} took too long to load`,
    'address not reachable': "The shop's address could not be reached",
    'capture service unavailable': `${what} could not be read: the capture service is unavailable`,
    'could not be read': `${what} could not be read`,
  };
  const msg = pick.startsWith('server error') ? `${what} errors for new visitors (${pick.match(/HTTP \d{3}/)[0]})` : say[pick];
  return `${msg} — skipped, the run continues.`;
}
const stripTail = (e) => String(e || 'could not be read').replace(/ — skipped, the run continues\.$/, '');

const removeStale = (runDir, relPath) => { try { fs.rmSync(path.join(runDir, relPath)); } catch { /* none */ } };
