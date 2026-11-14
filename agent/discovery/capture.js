// capture(runDir, opts) -> captures/<site>/<page>.png + .json for every approved competitor plus our own shop (`self`).
// brief.options.capture picks the page types (default all four) and how many category / product pages per site (1–3, default 1):
// extra pages are <page>-<n>.png/.json with `index: n`; the first stays <page>.png. Our shop follows the same settings.
// Per page: Firecrawl scrape (screenshot + markdown + links), falling back to local Playwright; our shop is Playwright only.
// Blocked / failed pages are recorded (status + error, raw provider text in the top-level `debug`) and logged as decisions; this function never throws on a page.
// When the heuristics find no page of a type (or only a doubtful category), the agentic finder (finder.js) looks for it: structured
// data, sitemap / robots.txt, Firecrawl map, an LLM pick from the page's links, and finally a browser that clicks the cart icon or the
// first product card. How a page was found goes into the capture's top-level `found_by` / `confidence` / `validated` (every captured page has them:
// heuristic pages too, validated null when no check ran), a human `note` for finder pages, and the log.
// A shop that answers 429 (or Firecrawl's 803 / "too many requests") is slowing us down, not blocking us for good: that outcome is never cached,
// the log says so in one line, and a later run tries again. A cart that is only a drawer is opened through Firecrawl `actions` when the local
// browser cannot get in (finder.js, navigation step).
// Speed: sites are captured in parallel (pages of one site stay sequential, ≤ 1 request/s per host); a site that fails on its home page,
// on 2 pages, or that runs past its time budget is dropped for the rest of the run with a short reason, so one slow shop cannot hold the others.
import fs from 'node:fs';
import path from 'node:path';
import '../../lib/env.js';
import { readJson, writeJson } from '../../lib/contracts.js';
import { isOffline, cacheDir, cached, OfflineMiss } from '../../lib/cache.js';
import * as fire from './firecrawl.js';
import * as browser from './browser.js';
import { normalizeLinks, findCart, rankCategories, rankProducts, categoryConfidence, isCartPath } from './links.js';
import { findPage, siteBudget, foundNote, foundLine, probeProduct } from './finder.js';
import { categoryInEnglish } from './discover.js';
import { VIEWPORT, hostOf, originOf, MAX_MARKDOWN, clip, politely, countNet, describeDismissed, RATE_LIMIT_LINE } from './util.js';

const PAGES = ['home', 'category', 'product', 'cart'];
const errMsg = (e) => String(e?.message || e).split('\n')[0].slice(0, 200);
const round2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  // Every site at once by default (one worker per site, up to 12): the per-host politeness gap is what spaces the requests, not the worker count.
  const workers = Array.from({ length: Math.max(1, Math.min(Number(process.env.DISCOVERY_CONCURRENCY) || MAX_PARALLEL_SITES, sites.length)) }, async () => {
    while (queue.length) {
      const site = queue.shift();
      const t0 = Date.now();
      try { results.push(await captureSite(runDir, site, brief, { ...opts, offline }, log, state)); }
      catch (e) { // a bug or crash inside one site must not take the others down
        log({ step: 'capture', decision: 'site_failed', level: 'error', reason: `${site.id}: unexpected error while capturing (${errMsg(e)}).` });
        results.push({ id: site.id, status: 'failed', pages: {}, ok: 0, seconds: Math.round((Date.now() - t0) / 100) / 10 });
      }
    }
  });
  const tAll = Date.now();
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
    seconds: Object.fromEntries(results.map((r) => [r.id, r.seconds])), // wall time per site
    total_seconds: Math.round((Date.now() - tAll) / 100) / 10,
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

const MAX_PARALLEL_SITES = 12;
const MAX_SITE_FAILURES = 2; // pages of one site that may fail (404s do not count) before its remaining pages are skipped
const SITE_BUDGET_MS = Number(process.env.CAPTURE_SITE_BUDGET_MS || 180000); // wall time one site may use
const TIMEOUT_RE = /\b408\b|timed? ?out|timeout|aborted/i;
const FALLBACK_NAV_MS = 15000; // local-browser retry after a Firecrawl timeout: the site is slow, do not wait the full 25 s again
const MAX_PROBES = 8;
export { probeProduct }; // moved to finder.js (same cache namespace and key)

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
  // A site is given up on after MAX_SITE_FAILURES failed pages (a 404 is an answer, not a failure) or when it runs past its time budget:
  // `halt` then holds the short reason and every page not yet captured is recorded as skipped instead of being waited for.
  const t0 = Date.now();
  let failures = 0;
  let limited = 0; // of those failures, pages the site answered with "slow down" (429 …): counted, but not a block
  let lastCause = '';
  let halt = null;
  const checkHalt = () => {
    if (halt) return halt;
    let why = null;
    if (failures >= MAX_SITE_FAILURES) {
      // Rate limiting counts toward giving up (we stop asking a site that is throttling us) but is said for what it is: temporary, nothing cached.
      if (limited > 0 && limited >= failures) { halt = `${RATE_LIMIT_LINE(hostOf(site.url))}.`; why = halt; }
      else halt = `${failures} pages of this site already failed${lastCause ? ` (last: ${lastCause})` : ''}${limited ? ` — ${limited} of them were "too many requests" answers (${hostOf(site.url)} is limiting automated visits right now; not cached, a later run will try again)` : ''}`;
    } else if (Date.now() - t0 > SITE_BUDGET_MS) halt = `the site used up its ${Math.round(SITE_BUDGET_MS / 1000)} s time budget`;
    if (halt) log({ step: 'capture', decision: 'site_given_up', level: 'warn', reason: why ? `${site.id}: ${why}` : `${site.id} (${hostOf(site.url)}): ${halt}; skipping its remaining pages so the run keeps moving.`, data: { site: site.id, ...(limited && { rate_limited: limited }), seconds: Math.round((Date.now() - t0) / 100) / 10 } });
    return halt;
  };
  const skipNote = () => `Not tried: ${halt}`;
  const attempt = async (page, url, extra = {}) => {
    const r = await getPage(runDir, site, page, url, brief, opts, log, state, extra);
    if (r.status !== 'ok' && !r.notFound && !r.nothingToClick) {
      failures++;
      if (r.rateLimited) { limited++; lastCause = 'rate-limited (HTTP 429 / too many requests)'; }
      else lastCause = stripTail(r.error).replace(/^.*?(?:The shop's \w+ page|The shop's address)\s*/i, '').slice(0, 80) || lastCause;
    }
    return r;
  };
  // Abroad competitors: rank links with the category in English (cached from discovery), not only the brief's language.
  const en = site.abroad && !intl ? await categoryInEnglish(brief, opts).catch(() => null) : null;
  const catWords = intl ? INTL_CATEGORY_WORDS : site.abroad ? `${en || ''} ${brief.category} ${INTL_CATEGORY_WORDS}`.trim() : brief.category;

  // 1. home (always fetched: the other pages are found from its links)
  const heur = (confidence, validated = null) => ({ confidence: isSelf ? 1 : round2(confidence), validated });
  const home = await attempt('home', site.url, { quiet: !want('home'), heuristic: heur(1) });
  if (want('home')) pages.home = home.status;
  if (home.status !== 'ok') {
    const why = home.rateLimited ? `${hostOf(site.url)} is limiting automated visits right now (HTTP 429)` : stripTail(home.error);
    if (home.rateLimited) log({ step: 'capture', decision: 'skip_rate_limited_site', level: 'warn', reason: `${site.id}: ${RATE_LIMIT_LINE(hostOf(site.url))}. Not cached; the patterns stage uses the remaining sites.`, data: { site: site.id, rate_limited: true, ...(home.debug && { debug: home.debug }) } });
    else log({ step: 'capture', decision: home.status === 'blocked' ? 'skip_blocked_site' : 'skip_failed_site', level: 'warn', reason: `${site.id} (${hostOf(site.url)}): ${why}. Skipping its other pages; the patterns stage uses the remaining sites.`, data: { site: site.id, ...(home.debug && { debug: home.debug }) } });
    for (const s of slots) if (s.page !== 'home') pages[s.key] = (await writeSkipped(runDir, site, s.page, site.url, home.status, `Not tried: ${why[0].toLowerCase()}${why.slice(1)}, so the other pages were skipped — the run continues.`, home.captured_at, s.index)).status;
    return finish(site, pages, home.status);
  }
  const homeLinks = normalizeLinks(home.url, home.links);
  const nav = new Set(homeLinks);
  // The agentic finder: one wall-time / LLM budget for the whole site; never for our own shop (its pages are known).
  const budget = siteBudget();
  const find = async (kind, extra) => {
    if (isSelf || checkHalt()) return null;
    const f = await findPage(kind, { site, home, brief, catWords, opts, log, budget, ...extra });
    if (f.result) log({ step: 'capture', decision: 'page_found', reason: foundLine(site.id, kind, f), data: { site: site.id, page: kind, found_by: f.found_by, confidence: f.confidence, validated: f.validated ?? null, url: f.url, tried: f.tried } });
    else log({ step: 'capture', decision: 'page_not_found', level: 'warn', reason: `${site.id}: the agent could not find a ${kind} page either (${f.tried.slice(-3).join('; ') || 'nothing to try'}).`, data: { site: site.id, page: kind, tried: f.tried } });
    return f;
  };

  // 2. categories: N distinct ones (try N+1 candidates, at least 2; map as a last resort when the home page shows none)
  const needCategory = want('category') || want('product') || (isSelf && want('cart'));
  const nCat = want('category') ? cfg.per.category : 1;
  let cats = needCategory ? rankCategories(homeLinks, catWords) : [];
  // A candidate that looks like a product page (an id in the path, /p/ …) is tried only after the real-looking categories.
  cats = [...cats.filter((u) => categoryConfidence(u, catWords) >= 0.4), ...cats.filter((u) => categoryConfidence(u, catWords) < 0.4)];
  let mapDone = false;
  let catsFromMap = false;
  if (needCategory && !cats.length && !isSelf && fire.hasFirecrawl()) {
    mapDone = true;
    catsFromMap = true;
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
    if (categories.length >= nCat || tried >= Math.max(2, nCat + 1) || checkHalt()) break;
    if (!categories.length && categoryConfidence(url, catWords) < 0.4) break; // only doubtful ones left: let the finder look first
    tried++;
    const r = await attempt('category', url, { index: categories.length + 1, quiet: !want('category'), heuristic: { by: catsFromMap ? 'map' : 'heuristic', ...heur(categoryConfidence(url, catWords)) } });
    if (r.status === 'ok') categories.push(r);
    else if ((lastCatFail = r)) log({ step: 'capture', decision: 'try_next_category', level: 'warn', reason: `${site.id}: category page ${url}: ${stripTail(r.error).replace(/^The shop's category page /, '')}; trying another.`, data: { site: site.id, ...(r.debug && { debug: r.debug }) } });
  }
  // Finder: no category (none linked, only doubtful ones, or none could be read).
  let catFound = null;
  if (needCategory && !categories.length && !checkHalt()) {
    catFound = await find('category', { attempt: (u, extra) => attempt('category', u, { ...extra, index: 1, quiet: !want('category') }), exclude: cats.slice(0, tried), mapDone });
    if (catFound?.result) categories.push(catFound.result);
    // the doubtful heuristic candidates, as before, when the finder found nothing
    for (const url of catFound?.result ? [] : cats.filter((u) => categoryConfidence(u, catWords) < 0.4)) {
      if (categories.length || tried >= Math.max(2, nCat + 1) || checkHalt()) break;
      tried++;
      const r = await attempt('category', url, { index: 1, quiet: !want('category'), heuristic: { by: catsFromMap ? 'map' : 'heuristic', ...heur(categoryConfidence(url, catWords)) } });
      if (r.status === 'ok') categories.push(r); else lastCatFail = r;
    }
  }
  if (want('category')) {
    for (let i = 1; i <= nCat; i++) {
      const key = slotKey('category', i);
      if (categories[i - 1]) { pages[key] = 'ok'; continue; }
      const why = halt && !categories[i - 1] && !(i === 1 && lastCatFail) ? skipNote() : i === 1 ? (lastCatFail?.rateLimited ? lastCatFail.error : lastCatFail ? `${stripTail(lastCatFail.error)} (tried ${tried} category ${tried === 1 ? 'page' : 'pages'})` : cats.length ? 'no category page could be read' : 'no category link found on the home page') : `only ${categories.length} distinct category page(s) found`;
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
  let notProducts = 0;
  tried = 0;
  for (const url of needProduct ? productLinks : []) {
    if (products.length >= nProd || tried >= Math.max(2, nProd + 1) || checkHalt()) break;
    if (products.some((p) => samePage(p.url, url))) continue;
    let pr = null;
    if (!isSelf && probes < MAX_PROBES) {
      probes++;
      pr = await probeProduct(url, opts);
      if (pr.product === false) {
        notProducts++;
        log({ step: 'capture', decision: 'not_a_product', level: 'info', reason: `${site.id}: ${url} is not a product page (${pr.signals?.[0] || 'no JSON-LD Product, og:type product, or price with add-to-cart'}); skipped without capturing it.`, data: { site: site.id, url } });
        continue;
      }
    }
    tried++;
    const r = await attempt('product', url, { index: products.length + 1, quiet: !want('product'), heuristic: heur(pr?.product === true ? 0.85 : 0.6, pr ? pr.product : null) });
    if (r.status === 'ok') products.push(r);
    else if ((lastProdFail = r)) log({ step: 'capture', decision: 'try_next_product', level: 'warn', reason: `${site.id}: product page ${url}: ${stripTail(r.error).replace(/^The shop's product page /, '')}; trying another.`, data: { site: site.id, ...(r.debug && { debug: r.debug }) } });
  }
  // Finder: no product page captured from the heuristic candidates (none linked, all articles / listings, or unreadable).
  if (needProduct && !products.length && !checkHalt()) {
    const f = await find('product', { category: categories[0] || null, attempt: (u, extra) => attempt('product', u, { ...extra, index: 1, quiet: !want('product') }), exclude: productLinks.slice(0, probes) });
    if (f?.result) products.push(f.result);
  }
  if (want('product')) {
    for (let i = 1; i <= nProd; i++) {
      const key = slotKey('product', i);
      if (products[i - 1]) { pages[key] = 'ok'; continue; }
      const why = halt && !products[i - 1] && !(i === 1 && lastProdFail) ? skipNote() : i === 1 ? (lastProdFail?.rateLimited ? lastProdFail.error : lastProdFail ? `${stripTail(lastProdFail.error)} (tried ${tried} product ${tried === 1 ? 'page' : 'pages'})` : productLinks.length ? (notProducts ? `none of the ${notProducts} product candidate(s) looked like a product page (articles or listings), so none was captured` : 'no product page could be read') : 'no product link found') : `only ${products.length} distinct product page(s) found`;
      pages[key] = (await writeSkipped(runDir, site, 'product', origin, lastProdFail?.status === 'blocked' && i === 1 ? 'blocked' : 'failed', why, home.captured_at, i, i === 1 ? lastProdFail?.debug : null)).status;
    }
    if (products.length && products.length < nProd) log({ step: 'capture', decision: 'fewer_pages', level: 'warn', reason: `${site.id}: ${products.length} of ${nProd} product pages captured (no more distinct products linked).`, data: { site: site.id, page: 'product' } });
  }

  // 4. cart: our shop gets a product added first; competitors' carts are captured as-is (empty is fine)
  // No cart link on the home page: probe the usual paths (a 404 ends that probe, max 3 requests per site).
  if (want('cart') && checkHalt()) {
    pages.cart = (await writeSkipped(runDir, site, 'cart', origin, 'failed', skipNote(), home.captured_at)).status;
  } else if (want('cart')) {
    const probes = intl || site.abroad ? ['/cart', '/bag', '/basket'] : ['/cart', '/cos', '/cos-de-cumparaturi'];
    const linked = findCart(homeLinks);
    let cart;
    // No cart link on the home page: the finder first (icon-only links, robots.txt, an LLM pick, clicking the cart icon), then the usual paths.
    if (!linked && !isSelf) {
      const f = await find('cart', { attempt: (u, extra) => attempt('cart', u, extra) });
      if (f?.result) cart = f.result;
    }
    const cartCandidates = cart ? [] : linked ? [linked] : probes.map((p) => origin + p).slice(0, isSelf ? 1 : 3);
    for (const cartUrl of cartCandidates) {
      if (checkHalt()) break;
      cart = await attempt('cart', cartUrl, { heuristic: heur(linked ? (isCartPath(cartUrl) ? 0.9 : 0.6) : 0.4), ...(isSelf && products[0] ? { addToCartFrom: products[0].url } : {}) });
      if (cart.status === 'ok' || !/HTTP 404/.test(cart.error || '')) break;
    }
    if (!cart) cart = { ...(await writeSkipped(runDir, site, 'cart', origin, 'failed', skipNote(), home.captured_at)), error: skipNote() };
    pages.cart = cart.status;
    if (cart.status !== 'ok') log({ step: 'capture', decision: 'cart_unavailable', level: 'warn', reason: `${site.id}: ${stripTail(cart.error)}; an empty or blocked cart is acceptable, continuing.`, data: { site: site.id, ...(cart.debug && { debug: cart.debug }) } });
  }
  return finish(site, pages, 'ok');

  function finish(s, pg, homeStatus) {
    const keys = slots.map((x) => x.key);
    const ok = keys.filter((k) => pg[k] === 'ok').length;
    const status = homeStatus !== 'ok' ? (homeStatus === 'blocked' ? 'blocked' : 'failed') : ok === keys.length ? 'ok' : 'partial';
    log({ step: 'capture', decision: `site_${status}`, level: status === 'ok' ? 'info' : 'warn', reason: `${s.id}: ${ok}/${keys.length} pages captured in ${((Date.now() - t0) / 1000).toFixed(1)} s (${keys.map((k) => `${k}:${pg[k] ?? '-'}`).join(', ')}).`, data: { site: s.id, pages: pg, seconds: Math.round((Date.now() - t0) / 100) / 10 } });
    return { id: s.id, status, pages: pg, ok, seconds: Math.round((Date.now() - t0) / 100) / 10 };
  }
}

/**
 * Capture one page with the fallback chain; writes captures/<site>/<page>[-<n>].json (+ .png when ok),
 * nothing when `quiet` (a page type fetched only for its links).
 */
async function getPage(runDir, site, page, url, brief, opts, log, state, { index = 1, quiet = false, found = null, heuristic = null, ...extra } = {}) {
  const isSelf = site.id === 'self';
  // Firecrawl cannot reach local servers; a click-through (finder navigation) needs the local browser, except the cart drawer opened
  // through Firecrawl actions (`via: 'firecrawl'`, tried when the local browser could not get in): that one never falls back to the browser.
  const viaFire = extra.click === 'cart' && extra.via === 'firecrawl';
  const direct = isSelf || /^(localhost|127\.|\[::1\])/.test(new URL(url).hostname) || (Boolean(extra.click) && !viaFire);
  const attempts = [];
  const fcWasDown = Boolean(state.fcDown); // already announced: do not repeat per page
  let res = null;
  let method = null;

  // Firecrawl only when it has a free slot (or the page is already cached); otherwise straight to the local browser.
  const fcCached = !direct && fire.hasFirecrawl() && !state.fcDown && (viaFire ? fire.isCachedCartOpen(url, opts) : fire.isCachedScrape(url, opts));
  let fcSlot = !direct && fire.hasFirecrawl() && !state.fcDown && !fcCached && !opts.offline && process.env.OFFLINE !== '1' && fire.tryAcquireSlot();
  // The cart drawer has no local fallback, so it waits (up to 20 s) for a free Firecrawl slot instead of giving up.
  if (viaFire && !fcSlot && !fcCached && !direct && fire.hasFirecrawl() && !state.fcDown && !opts.offline && process.env.OFFLINE !== '1') for (let i = 0; i < 40 && !fcSlot; i++) { await sleep(500); fcSlot = fire.tryAcquireSlot(); }
  if (fcCached || fcSlot || (!direct && fire.hasFirecrawl() && !state.fcDown && (opts.offline || process.env.OFFLINE === '1'))) {
    try {
      const r = await (viaFire ? fire.openCart(url, opts) : fire.scrape(url, opts)).finally(() => { if (fcSlot) fire.releaseSlot(); });
      attempts.push({ method: 'firecrawl', status: r.status, error: r.error, at: r.captured_at, code: r.statusCode, finalUrl: r.finalUrl, nothingToClick: r.nothing_to_click, ...(r.rate_limited && { rateLimited: true, transient: true }) });
      if (r.status === 'ok') { res = r; method = 'firecrawl'; }
    } catch (e) {
      // Thrown = transient or an offline cache miss: not cached, so it must not shape what is written (replays stay identical).
      attempts.push({ method: 'firecrawl', status: 'failed', error: errMsg(e), transient: true });
      if (/firecrawl (401|402|403)/.test(errMsg(e)) && !state.fcDown) {
        state.fcDown = errMsg(e);
        log({ step: 'capture', decision: 'firecrawl_disabled', level: 'warn', reason: `Firecrawl is unusable for this run (${state.fcDown}); every remaining page goes straight to the local browser.`, data: { error: state.fcDown } });
      }
    }
  } else if (!direct && (state.fcDown || !fire.hasFirecrawl())) attempts.push({ method: 'firecrawl', status: 'failed', error: state.fcDown || 'FIRECRAWL_API_KEY not set' });
  // (Firecrawl busy: no attempt recorded — the page simply goes to the local browser, no fallback warning.)

  const notFound = attempts.length === 1 && [404, 410].includes(attempts[0].code);
  if (!res && !notFound && !viaFire) {
    if (attempts.length && !fcWasDown) log({ step: 'capture', decision: 'fallback_playwright', level: 'warn', reason: `${site.id}/${page}: ${shortCause(attempts[0])} through Firecrawl; retrying once with a local browser.`, data: { site: site.id, page, debug: { method: attempts[0].method, error: attempts[0].error, code: attempts[0].code ?? null } } });
    try {
      // Our own shop changes between runs, so re-capture it live when online; the result still lands in the cache for replay.
      const key = isSelf ? `self:${new URL(url).pathname}${new URL(url).search}` : url;
      // Firecrawl timed out: the site is slow, the local retry gets a shorter navigation limit (15 s instead of 25 s).
      const slow = attempts.some((a) => a.method === 'firecrawl' && TIMEOUT_RE.test(`${a.status} ${a.error || ''}`));
      const r = await browser.capture(url, { ...opts, key, refresh: isSelf ? !opts.offline : opts.refresh, ...(slow && { navTimeout: FALLBACK_NAV_MS }), ...extra });
      attempts.push({ method: 'playwright', status: r.status, error: r.error, at: r.captured_at, code: r.statusCode, finalUrl: r.finalUrl, nothingToClick: r.nothing_to_click && !(r.statusCode >= 400), ...(r.rate_limited && { rateLimited: true, transient: true }) });
      if (r.status === 'ok') { res = r; method = 'playwright'; }
    } catch (e) { attempts.push({ method: 'playwright', status: 'failed', error: errMsg(e) }); }
  }

  const rel = `captures/${site.id}/${slotKey(page, index)}`;
  const idx = index > 1 ? { index } : {};
  const intlTag = opts.intl ? `This is an international site (${opts.intl.country}, visited as a US/English shopper). ` : '';
  if (!res) {
    // A rate limit (429, 803 …) is the site slowing us down, not a block: status failed, said as such, never cached (a later run asks again).
    const limited = attempts.some((a) => a.rateLimited);
    const blocked = attempts.some((a) => a.status === 'blocked' && !a.rateLimited);
    const rateLimited = limited && !blocked && !attempts.some((a) => [404, 410].includes(a.code));
    const status = blocked ? 'blocked' : 'failed';
    const geo = opts.intl ? attempts.map((a) => a.finalUrl).find((u) => u && hostOf(u) !== hostOf(url)) : null;
    // Short and human for the owner; the raw provider text goes to the top-level `debug` of the capture file.
    const error = (intlTag + (geo ? `It redirected to ${geo}. ` : '') + (rateLimited ? `${RATE_LIMIT_LINE(hostOf(url))}.` : humanError(page, attempts))).slice(0, 400);
    const debug = debugText(attempts);
    const rawText = attempts.map((a) => a.error || '').join(' | ');
    const at = attempts.map((a) => a.at).filter(Boolean).sort().at(-1) || new Date().toISOString(); // cached attempts replay their original time
    if (!quiet) {
      writeJson(runDir, `${rel}.json`, { site: site.id, page, url, captured_at: at, method: attempts.at(-1)?.method || 'playwright', status, error, screenshot: null, debug, ...idx });
      removeStale(runDir, `${rel}.png`);
      removeStale(runDir, `${rel}-popup.png`);
    }
    return { status, error, debug, rawText, url, links: [], markdown: '', captured_at: at, rateLimited, notFound: attempts.some((a) => [404, 410].includes(a.code)), nothingToClick: attempts.some((a) => a.nothingToClick) };
  }

  // A click-through that navigated (cart icon -> /checkout/cart, product card -> its page) is recorded under the page it reached.
  const pageUrl = extra.click && res.clicked?.navigated && res.finalUrl ? res.finalUrl : url;
  const extras = { shot: res.screenshot, ...(res.clicked && { clicked: res.clicked, validation: res.validation }) };
  if (quiet) return { status: 'ok', url: pageUrl, links: res.links, markdown: res.markdown, title: res.title, captured_at: res.captured_at, ...extras };
  const src = path.join(cacheDir('screenshots'), res.screenshot);
  const dest = path.join(runDir, `${rel}.png`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  const record = {
    site: site.id, page, url: pageUrl, captured_at: res.captured_at, method, status: 'ok',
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
    record.popup = { screenshot: popupRel, kind: res.overlays.popup_kind || 'newsletter', text: String(res.overlays.popup_text || '').slice(0, 300) };
    notes.push(`The ${res.overlays.popup_kind === 'newsletter' ? 'newsletter/discount popup' : 'popup'} is saved separately as ${popupRel}.`);
    log({ step: 'capture', decision: 'popup_saved', reason: `${site.id}/${slotKey(page, index)}: a newsletter/discount popup was open; saved it as its own screenshot, then closed it for the page screenshot.`, data: { site: site.id, page, popup: popupRel } });
  } else removeStale(runDir, `${rel}-popup.png`);
  // A page captured after a geo/locale redirect to another host is still usable, but say so.
  if (opts.intl && res.finalUrl && hostOf(res.finalUrl) !== hostOf(url)) {
    notes.unshift(`${intlTag}It redirected to ${res.finalUrl}; this is the page a visitor from there sees.`);
    log({ step: 'capture', decision: 'geo_redirect', level: 'warn', reason: `${site.id}/${page}: international site redirected ${url} to ${res.finalUrl}; captured that page.`, data: { site: site.id, page } });
  }
  // How the page was found when the link heuristics could not (finder.js), until the schema has `found_by` / `confidence`.
  // A click-through whose page passed the cart / product check is surer than one that could not be checked.
  const f = found && found.by === 'navigation' ? { ...found, validated: res.validation?.[page] ?? null, confidence: res.validation?.[page] === true ? Math.max(found.confidence, 0.85) : found.confidence } : found;
  if (f) notes.unshift(`${foundNote(f)}${res.clicked?.via === 'firecrawl' ? ` Clicked ${res.clicked.label ? `"${res.clicked.label}"` : 'the cart control'} on the home page; the screenshot shows the drawer.` : extra.click && res.clicked && !res.clicked.navigated ? ' The cart opened as a drawer over that page; the screenshot shows the drawer.' : ''}`);
  // found_by / confidence / validated on every captured page: the finder's record, else the heuristic's (validated null = no check ran).
  const fb = f ? { by: f.by, confidence: f.confidence, validated: f.validated } : { by: heuristic?.by || 'heuristic', confidence: heuristic?.confidence ?? (isSelf ? 1 : 0.5), validated: heuristic?.validated };
  record.found_by = fb.by;
  record.confidence = round2(fb.confidence);
  record.validated = typeof fb.validated === 'boolean' ? fb.validated : null;
  if (notes.length) record.note = notes.join(' ').slice(0, 600);
  writeJson(runDir, `${rel}.json`, record);
  return { status: 'ok', url: pageUrl, links: res.links, markdown: res.markdown, title: res.title, captured_at: res.captured_at, ...extras };
}

function outline(res) {
  const headings = (res.markdown || '').split('\n').filter((l) => /^#{1,3}\s/.test(l)).map((l) => l.trim().slice(0, 120)).slice(0, 60);
  return { kind: 'markdown-outline', headings, link_count: res.links.length, links: res.links.slice(0, 60) };
}

/** Raw attempt text for `debug` (never shown to the owner): "firecrawl 408: timed out | playwright: navigation failed …". */
function debugText(attempts) {
  return attempts.map((a) => `${a.method}${a.code ? ` ${a.code}` : ''} ${a.status}: ${a.rateLimited ? RATE_NOTE : a.transient ? TRANSIENT_NOTE : String(a.error || '').slice(0, 400)}`).join(' | ').slice(0, 1500);
}

async function writeSkipped(runDir, site, page, url, status, error, at, index = 1, debug = null) {
  const rel = `captures/${site.id}/${slotKey(page, index)}`;
  const human = /[.!?]$/.test(error) ? error : `${error[0].toUpperCase()}${error.slice(1)} — skipped, the run continues.`;
  const tagged = site.kind === 'inspiration' && !human.includes('international site') ? `This is an international site (${site.country || 'abroad'}). ${human}` : human;
  writeJson(runDir, `${rel}.json`, { site: site.id, page, url, captured_at: at || new Date().toISOString(), method: site.id === 'self' ? 'playwright' : 'firecrawl', status: status === 'blocked' ? 'blocked' : 'failed', error: tagged.slice(0, 400), screenshot: null, ...(debug && { debug }), ...(index > 1 && { index }) });
  removeStale(runDir, `${rel}.png`);
  return { status: status === 'blocked' ? 'blocked' : 'failed' };
}
const RATE_NOTE = 'the site answered "slow down" (HTTP 429 / 803 / too many requests); not cached, retried live on the next run';
const TRANSIENT_NOTE = 'Firecrawl failed transiently (not cached, retried live on the next run); the raw text is in log.jsonl';
const PAGE_WORD = { home: 'home', category: 'category', product: 'product', cart: 'cart' };
const raw = (a) => `${a.status || ''} ${a.code || ''} ${a.error || ''}`;
/** One attempt in a few words: "timed out", "HTTP 503", "bot protection" … */
function shortCause(a) {
  if (a.rateLimited) return 'rate-limited (the site is limiting automated visits right now)';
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
 * not found > server error > bot protection > slow > unreachable. Raw provider text goes to the capture file's top-level `debug`.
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
const stripTail = (e) => String(e || 'could not be read').replace(/ — skipped, the run continues\.$/, '').replace(/\.$/, '');

const removeStale = (runDir, relPath) => { try { fs.rmSync(path.join(runDir, relPath)); } catch { /* none */ } };
