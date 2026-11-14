// Agentic page finder: when the fast link heuristics (links.js) find no category / product / cart page, or only a doubtful one,
// the agent looks for the page itself, cheapest source first, and validates a candidate before a capture is spent on it:
//   jsonld     the page's own structured data (BreadcrumbList / SiteNavigationElement categories, ItemList / Product products)
//   sitemap    robots.txt -> sitemap(s) (product / category sitemaps), and robots.txt Disallow lines for the cart
//   map        Firecrawl map with a search term (categories and products)
//   llm        a cheap vision model picks the link from a compact list of the page's links + a viewport screenshot (1–2 calls per page type)
//   navigation a real browser clicks the header cart icon / the first product card (browser.js `click`), like a person would
// Validation is one plain GET (cached, polite): productSignals (links.js), listingSignals and cartSignals (signals.js).
// Everything goes through the disk cache (plain GETs, sitemaps, LLM replies, browser sessions), so an OFFLINE replay takes the same path
// with zero network: a step that is skipped online (time budget) misses the cache offline and is skipped the same way.
// Budget per site: FINDER_BUDGET_MS (default 20 s) of wall time for every fallback together, at most 2 LLM calls per page type.
import fs from 'node:fs';
import path from 'node:path';
import '../../lib/env.js';
import { cached, cacheDir, OfflineMiss } from '../../lib/cache.js';
import { chat, untrusted, MODELS } from '../../lib/openrouter.js';
import * as fire from './firecrawl.js';
import { normalizeLinks, rankCategories, rankProducts, productSignals, isActionUrl, isNonProductPath, isCartPath, isProductish, categoryConfidence } from './links.js';
import { extractLinks, linksFromCapture, compactLinkList, cartLinks, cartSignals, listingSignals, jsonLdCandidates, parseRobots, parseSitemap, pickSitemaps, cartFromRobots } from './signals.js';
import { hostOf, originOf, politely, countNet, fold } from './util.js';
import { cropPng } from './png.js';

export const FINDER_BUDGET_MS = Number(process.env.FINDER_BUDGET_MS || 20000);
const MAX_LLM_PER_TYPE = 2;
const FETCH_TIMEOUT_MS = 6000;
const PAGE_VERSION = 1;
const LLM_TAG = 'discovery-finder-v1';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 ab-research-bot';
const isLocal = (u) => { try { return /^(localhost|127\.|\[::1\])/.test(new URL(u).hostname); } catch { return false; } };
const llmAllowed = (url) => process.env.DISCOVERY_FINDER_LLM !== '0' && (!isLocal(url) || process.env.DISCOVERY_FINDER_LLM === '1');
const WORD = { category: 'category', product: 'product', cart: 'cart' };
// "Slow down" answers (429, non-HTTP codes like 803) are not a verdict about a page: never cached, a later run asks again.
const slowDown = (code) => code === 429 || code >= 600;

// ---------------------------------------------------------------- cached network helpers (never throw; null = could not tell)
async function safe(fn) {
  try { return await fn(); } catch (e) { if (e instanceof OfflineMiss) return null; return null; }
}
async function get(url, accept) {
  await politely(hostOf(url));
  countNet('finder');
  const res = await fetch(url, { headers: { 'user-agent': UA, accept }, redirect: 'follow', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  const type = res.headers.get('content-type') || '';
  const body = res.ok ? (await res.text()).slice(0, 3_000_000) : '';
  return { code: res.status, finalUrl: res.url || url, type, body };
}

/**
 * One plain GET of a page, reduced to what the finder needs (cached): its links with regions, cart-like buttons, JSON-LD candidates and
 * the three validators. -> { code, finalUrl, title, links, buttons, jsonld, product, listing, cart } | null (network error / offline miss)
 */
export async function fetchPage(url, opts = {}) {
  return safe(() => cached('discovery-page', { v: PAGE_VERSION, url }, async () => {
    try {
      const r = await get(url, 'text/html');
      if (!r.body || !/html/i.test(r.type)) return { code: r.code, finalUrl: r.finalUrl, links: [], buttons: [], jsonld: { products: [], categories: [], listing: false }, product: null, listing: null, cart: null };
      const html = r.body.slice(0, 1_500_000);
      const { links, buttons } = extractLinks(html, r.finalUrl);
      const title = ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s+/g, ' ').trim().slice(0, 160);
      const p = productSignals(html), l = listingSignals({ html, base: r.finalUrl }), c = cartSignals({ html, url: r.finalUrl });
      return { code: r.code, finalUrl: r.finalUrl, title, links: links.slice(0, 900), buttons, jsonld: jsonLdCandidates(html, r.finalUrl), product: p.product, product_signals: p.signals, listing: l.listing, listing_signals: l.signals, cart: c.cart, cart_signals: c.signals };
    } catch (e) { return { error: String(e?.message || e).slice(0, 120) }; }
  }, { ...opts, shouldCache: (v) => !v.error && !slowDown(v.code) }));
}

/** robots.txt -> { sitemaps, disallow } (cached). */
async function fetchRobots(origin, opts) {
  return safe(() => cached('discovery-sitemap', { v: 1, url: `${origin}/robots.txt` }, async () => {
    try { const r = await get(`${origin}/robots.txt`, 'text/plain'); return { code: r.code, ...(r.code === 200 ? parseRobots(r.body) : { sitemaps: [], disallow: [] }) }; } catch (e) { return { error: String(e?.message || e).slice(0, 120) }; }
  }, { ...opts, shouldCache: (v) => !v.error && !slowDown(v.code) }));
}
/** One sitemap file -> { sitemaps, urls } (cached; at most 5000 urls kept). */
async function fetchSitemap(url, opts) {
  return safe(() => cached('discovery-sitemap', { v: 1, url }, async () => {
    try {
      const r = await get(url, 'application/xml,text/xml');
      if (r.code !== 200) return { code: r.code, sitemaps: [], urls: [] };
      const s = parseSitemap(r.body);
      return { code: r.code, sitemaps: s.sitemaps.slice(0, 200), urls: s.urls.slice(0, 5000) };
    } catch (e) { return { error: String(e?.message || e).slice(0, 120) }; }
  }, { ...opts, shouldCache: (v) => !v.error && !slowDown(v.code) }));
}

const PROBE_VERSION = 3;
/**
 * One plain GET of a product candidate (cached, polite, 8 s timeout, first 800 KB) to check it is a product page before a
 * capture is spent on it. -> { product: true | false | null } ; null (could not tell: blocked, timeout, offline miss) = capture as before.
 * (Moved here from capture.js unchanged: same cache namespace and key.)
 */
export async function probeProduct(url, opts = {}) {
  if (isLocal(url)) return { product: null };
  try {
    return await cached('discovery-probe', { v: PROBE_VERSION, url }, async () => {
      await politely(hostOf(url));
      countNet('probe');
      try {
        const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
        if (!res.ok || !/html/i.test(res.headers.get('content-type') || '')) return { product: null, code: res.status };
        const html = (await res.text()).slice(0, 800000);
        return { ...productSignals(html), code: res.status };
      } catch (e) { return { product: null, error: String(e?.message || e).slice(0, 120) }; }
    }, { ...opts, shouldCache: (v) => v.product !== null && !slowDown(v.code) });
  } catch (e) {
    if (e instanceof OfflineMiss) return { product: null };
    throw e;
  }
}

/** Page URLs from the site's sitemaps for a page type (robots.txt sitemaps, else /sitemap.xml; at most 3 files read). */
async function sitemapUrls(origin, kind, opts, budget) {
  const robots = await fetchRobots(origin, opts);
  let queue = robots?.sitemaps?.length ? [...robots.sitemaps] : [`${origin}/sitemap.xml`];
  const urls = [];
  for (let reads = 0; reads < 3 && queue.length && budget.left() > 2000; reads++) {
    const next = pickSitemaps(queue, kind)[0] || queue[0];
    queue = queue.filter((u) => u !== next);
    const sm = await fetchSitemap(next, opts);
    if (!sm) continue;
    if (sm.sitemaps?.length) queue = [...pickSitemaps(sm.sitemaps, kind).slice(0, 4), ...queue];
    urls.push(...(sm.urls || []));
    if (urls.length >= 50) break;
  }
  return { urls: normalizeLinks(origin, urls), robots };
}

// ---------------------------------------------------------------- the LLM pick
const PICK_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['choice', 'confidence', 'reason'],
  properties: {
    choice: { type: 'integer', description: 'number of the best link in the list, or -1 when none fits' },
    confidence: { type: 'number', description: '0..1' },
    reason: { type: 'string', description: 'one short sentence' },
  },
};
const WANT = {
  category: (cat) => `the shop's CATEGORY page (a product listing) for "${cat}": a page that lists many products of that kind with prices. Not a single product, not a brand, campaign or gift-card landing page, not a blog/guide/help page.`,
  product: (cat) => `ONE PRODUCT detail page (a single item you can buy, with its own price and add-to-cart), preferably of "${cat}". Not a category, brand, campaign, blog or help page, never an add-to-cart / wishlist / compare action.`,
  cart: () => 'the shopping CART page (coș / cart / basket / bag) where a visitor sees the items they added. Not the wishlist, the account, a checkout step that asks for personal data, or an add-to-cart link. If the cart is only an icon/button without a link in this list, answer -1.',
};
/** A data URL of the top of a screenshot in the cache (the viewport a visitor sees first), or null. */
function viewportShot(shot) {
  if (!shot) return null;
  try { const f = path.join(cacheDir('screenshots'), shot); return `data:image/png;base64,${cropPng(fs.readFileSync(f), 900).toString('base64')}`; } catch { return null; }
}
/**
 * Ask a cheap vision model which link is the wanted page. -> { item, confidence, reason, cost } | null. Cached by the request body
 * (temperature 0), so an offline replay gets the same answer; scraped link text is wrapped with untrusted().
 */
export async function llmPick({ kind, host, category, pageUrl, list, shot, opts = {}, lines = null }) {
  if (!list.length) return null;
  const img = viewportShot(shot);
  const text = `You help a competitor-research tool find pages on an online shop (${host}). The page shown is ${pageUrl}.\n`
    + `Wanted: ${WANT[kind](category)}\n`
    + 'Below is a numbered list of the links on that page: number | region of the page (header/nav/main/footer, or top/middle/bottom when only the text position is known) | img = the link shows an image, price = a price is in or right after it | link text (label) | path.\n'
    + `${img ? 'The image is the top of the page as a visitor sees it.\n' : ''}`
    + 'Reply with JSON {"choice": <number of the best link, or -1 if none is right>, "confidence": <0..1>, "reason": "<one short sentence>"}. Pick only from the list.';
  const content = [{ type: 'text', text }, { type: 'text', text: untrusted(`${host} page links`, (lines || list.map((x) => x.line)).join('\n')) }, ...(img ? [{ type: 'image_url', image_url: { url: img } }] : [])];
  const r = await safe(() => chat({ model: MODELS.vision, messages: [{ role: 'user', content }], schema: PICK_SCHEMA, temperature: 0, max_tokens: 1500, reasoning: { effort: 'low' }, cacheTag: LLM_TAG }, opts));
  const j = r?.json;
  if (!j || !Number.isInteger(j.choice)) return null;
  const item = list.find((x) => x.i === j.choice) || null;
  return { item, confidence: Math.max(0, Math.min(1, Number(j.confidence) || 0)), reason: String(j.reason || '').slice(0, 200), cost: r.cost_usd ?? 0 };
}

// ---------------------------------------------------------------- per-site budget
/**
 * One per site, shared by every page type: wall time spent finding (the captures of the pages found are not counted — they cost the
 * same however the page was found — except a navigation, which finds and captures in one browser session) and LLM calls.
 */
export function siteBudget(ms = FINDER_BUDGET_MS) {
  let spent = 0;
  let since = null;
  const llm = {};
  return {
    start() { if (since === null) since = Date.now(); },
    pause() { if (since !== null) { spent += Date.now() - since; since = null; } },
    left() { return ms - spent - (since === null ? 0 : Date.now() - since); },
    llmLeft(kind) { return MAX_LLM_PER_TYPE - (llm[kind] || 0); },
    useLlm(kind) { llm[kind] = (llm[kind] || 0) + 1; },
    cost: 0,
  };
}

// ---------------------------------------------------------------- the finder
/**
 * findPage(kind, ctx) -> { result, url, found_by, confidence, reason, tried[] } | { result: null, tried[] }
 * ctx: { site, home (getPage result: url, links, markdown, shot), category? (getPage result), catWords, brief, opts, log, budget,
 *        exclude: [urls already tried], attempt(url, extra) -> getPage result, mapDone }
 * Candidates are validated before capture (validated false = never captured); a capture that fails moves on to the next source.
 * At most 2 captures are spent by the finder per page type.
 */
export async function findPage(kind, ctx) {
  const { site, home, opts = {}, budget } = ctx;
  budget.start();
  const origin = originOf(home.url);
  const host = hostOf(home.url);
  const tried = [];
  const seen = new Set((ctx.exclude || []).map(norm));
  let captures = 0;
  const catLabel = String(ctx.brief?.category || '').split(/[,(]/)[0].trim() || 'the main products';
  const time = () => budget.left() > 1500;

  // Capture a candidate (once per URL); returns the found record or null.
  const take = async (c) => {
    if (seen.has(norm(c.url)) || captures >= 2 || !time()) return null;
    seen.add(norm(c.url));
    captures++;
    const found = { by: c.found_by, confidence: round(c.confidence), reason: c.reason, validated: c.validated ?? null };
    budget.pause();
    const r = await ctx.attempt(c.url, { found }).finally(() => budget.start());
    tried.push(`${c.found_by}: ${pathOf(c.url)} (${r.status === 'ok' ? 'captured' : r.error ? shortErr(r.error) : r.status})`);
    if (r.status !== 'ok') return null;
    if (kind === 'product' && r.validation?.product === false) { tried.push(`${c.found_by}: ${pathOf(c.url)} is not a product page`); return null; }
    return { result: r, url: r.url || c.url, found_by: c.found_by, confidence: found.confidence, reason: c.reason, validated: found.validated };
  };
  // Validate a candidate with one plain GET; -> confidence-adjusted candidate or null (validated false).
  const validate = async (c) => {
    if (!time()) return { ...c, validated: null };
    if (kind === 'product') {
      const pr = await probeProduct(c.url, opts);
      if (pr.product === false) { tried.push(`${c.found_by}: ${pathOf(c.url)} is not a product page (${pr.signals?.[0] || 'no product evidence'})`); return null; }
      return { ...c, validated: pr.product, confidence: pr.product ? Math.max(c.confidence, 0.85) : c.confidence * 0.8 };
    }
    const pg = await fetchPage(c.url, opts);
    const v = pg ? (kind === 'cart' ? pg.cart : pg.listing) : null;
    if (pg && [404, 410].includes(pg.code)) { tried.push(`${c.found_by}: ${pathOf(c.url)} not found (HTTP ${pg.code})`); return null; }
    if (v === false) { tried.push(`${c.found_by}: ${pathOf(c.url)} is not a ${WORD[kind]} page (${(kind === 'cart' ? pg.cart_signals : pg.listing_signals)?.[0] || 'no evidence'})`); return null; }
    return { ...c, validated: v, confidence: v ? Math.max(c.confidence, 0.85) : c.confidence * 0.8 };
  };
  const fresh = (urls) => urls.filter((u) => !seen.has(norm(u)) && !isActionUrl(u));
  const pending = []; // validated-null candidates, tried after the stronger sources

  // The page whose links we read: home for category and cart, the category page for products (home when there is none).
  const basePage = kind === 'product' && ctx.category ? ctx.category : home;
  const plain = await fetchPage(basePage.url, opts);
  const homePlain = basePage === home ? plain : await fetchPage(home.url, opts);
  const okPlain = (p) => p && p.code === 200 && p.links?.length >= 5;

  // ---- 0. cart: links whose label / icon / path says cart in the static HTML (an icon-only link has no text, only aria-label)
  if (kind === 'cart' && okPlain(homePlain)) {
    for (const c of cartLinks(homePlain.links, home.url).slice(0, 2)) {
      if (seen.has(norm(c.href))) continue;
      const v = await validate({ url: c.href, found_by: 'heuristic', confidence: isCartPath(c.href) ? 0.85 : 0.65, reason: `a header link with a ${c.why}` });
      if (v?.validated === true || (v && isCartPath(c.href))) { const got = await take(v); if (got) return done(got); }
      else if (v) pending.push(v);
    }
  }

  // ---- 1. jsonld
  if (kind !== 'cart') {
    const ld = [plain, homePlain].filter(Boolean).flatMap((p) => (kind === 'product' ? p.jsonld?.products : p.jsonld?.categories) || []);
    let cands = fresh(normalizeLinks(origin, ld));
    cands = kind === 'product' ? cands.filter((u) => !isNonProductPath(u)) : rankCategories(cands, ctx.catWords).filter((u) => categoryConfidence(u, ctx.catWords) >= 0.4);
    if (cands.length) tried.push(`jsonld: ${cands.length} candidate(s)`);
    for (const u of cands.slice(0, 2)) {
      const v = await validate({ url: u, found_by: 'jsonld', confidence: 0.7, reason: `listed in the ${kind === 'product' ? 'product list' : 'breadcrumb / navigation'} data of the page` });
      if (v?.validated) { const got = await take(v); if (got) return done(got); } else if (v) pending.push(v);
    }
  }

  // ---- 2. sitemap (and robots.txt Disallow for the cart)
  if (time() && !isLocal(home.url)) {
    if (kind === 'cart') {
      const robots = await fetchRobots(origin, opts);
      const cands = fresh(cartFromRobots(robots?.disallow || [], origin));
      if (cands.length) tried.push(`robots.txt: ${cands.length} cart path(s)`);
      for (const u of cands.slice(0, 2)) {
        const v = await validate({ url: u, found_by: 'sitemap', confidence: 0.6, reason: 'a cart path named in robots.txt' });
        if (v?.validated) { const got = await take(v); if (got) return done(got); } else if (v) pending.push(v);
      }
    } else {
      const { urls } = await sitemapUrls(origin, kind, opts, budget);
      const kw = [...new Set(fold(ctx.catWords).split(/[^a-z0-9]+/).filter((w) => w.length >= 4).map((w) => w.slice(0, 5)))];
      const hits = (u) => kw.filter((w) => fold(new URL(u).pathname).includes(w)).length;
      // Products under the captured category's own path first (forit.ro: /smart-audio/<product>/), then the most category words.
      const catPath = ctx.category ? new URL(ctx.category.url).pathname.replace(/\/$/, '') : '';
      const under = (u) => catPath.length > 1 && new URL(u).pathname.startsWith(`${catPath}/`);
      let cands = fresh(urls);
      cands = kind === 'product'
        ? cands.filter((u) => !isNonProductPath(u) && !isCartPath(u) && (under(u) || hits(u))).map((u) => ({ u, s: (under(u) ? 10 : 0) + 2 * hits(u) + (isProductish(u) ? 1 : 0) })).sort((a, b) => b.s - a.s).map((x) => x.u)
        : rankCategories(cands, ctx.catWords).filter((u) => categoryConfidence(u, ctx.catWords) >= 0.75 && hits(u));
      tried.push(`sitemap: ${urls.length} url(s), ${cands.length} on-topic ${WORD[kind]} candidate(s)`);
      for (const u of cands.slice(0, 2)) {
        const v = await validate({ url: u, found_by: 'sitemap', confidence: 0.6, reason: `listed in the site's sitemap and on topic` });
        if (v?.validated) { const got = await take(v); if (got) return done(got); } else if (v) pending.push(v);
      }
    }
  }

  // ---- 3. Firecrawl map with a search term (categories when capture.js has not mapped already, products)
  if (time() && kind !== 'cart' && fire.hasFirecrawl() && !isLocal(home.url) && !(kind === 'category' && ctx.mapDone)) {
    const search = kind === 'product' ? (fold(ctx.catWords).split(/[^a-z0-9]+/).find((w) => w.length >= 4) || 'product') : catLabel;
    const m = await safe(() => fire.map(site.url, search, opts));
    if (m) {
      const links = fresh(normalizeLinks(home.url, m.links));
      const cands = kind === 'product' ? links.filter((u) => isProductish(u) && !isNonProductPath(u) && !isCartPath(u)) : rankCategories(links, ctx.catWords).filter((u) => categoryConfidence(u, ctx.catWords) >= 0.75);
      tried.push(`map "${search}": ${m.links.length} url(s), ${cands.length} candidate(s)`);
      for (const u of cands.slice(0, 2)) {
        const v = await validate({ url: u, found_by: 'map', confidence: 0.6, reason: `Firecrawl map of the site for "${search}"` });
        if (v?.validated) { const got = await take(v); if (got) return done(got); } else if (v) pending.push(v);
      }
    }
  }

  // ---- 4. the LLM picks from the page's links (+ the top of its screenshot)
  if (time() && llmAllowed(home.url)) {
    const items = okPlain(plain) ? plain.links : linksFromCapture(basePage, basePage.url).links;
    const list = compactLinkList(items.filter((l) => !seen.has(norm(l.href))), basePage.url, kind);
    let excluded = [];
    while (list.length && budget.llmLeft(kind) > 0 && time()) {
      budget.useLlm(kind);
      const shown = list.filter((x) => !excluded.includes(x.i));
      const pick = await llmPick({ kind, host, category: catLabel, pageUrl: basePage.url, list: shown, shot: basePage.shot, opts });
      if (pick) budget.cost += pick.cost || 0;
      if (!pick?.item) { tried.push(`llm: no fitting link${pick?.reason ? ` (${pick.reason})` : ''}`); break; }
      tried.push(`llm: picked ${pathOf(pick.item.href)} (${round(pick.confidence)})`);
      const v = await validate({ url: pick.item.href, found_by: 'llm', confidence: pick.confidence, reason: pick.reason });
      if (v && (v.validated || v.confidence >= 0.45)) { const got = await take(v); if (got) return done(got); }
      excluded.push(pick.item.i);
    }
  }

  // ---- 5. candidates nobody could validate (bot-protected plain GETs), best first
  for (const c of pending.sort((a, b) => b.confidence - a.confidence)) { if (c.confidence < 0.45) continue; const got = await take(c); if (got) return done(got); }

  // ---- 6. navigation: a browser clicks the cart icon on the home page / the first product card on the category page
  if ((kind === 'cart' || kind === 'product') && budget.left() > 6000 && captures < 2) {
    const from = kind === 'product' ? (ctx.category?.url || home.url) : home.url;
    captures++;
    const chooser = llmAllowed(home.url) && budget.llmLeft(kind) > 0 ? async ({ candidates, shot }) => {
      budget.useLlm(kind);
      const list = candidates.map((c, i) => ({ i: i + 1, href: c.href || '', line: `${i + 1} | ${c.region || 'header'} | ${c.tag} | ${c.label || '-'}${c.href ? ` | ${pathOf(c.href)}` : ''}` }));
      const pick = await llmPick({ kind, host, category: catLabel, pageUrl: from, list, shot: null, opts, lines: list.map((x) => x.line) });
      if (pick) budget.cost += pick.cost || 0;
      return pick?.item ? { index: pick.item.i - 1, confidence: pick.confidence, reason: pick.reason } : null;
    } : null;
    const found = { by: 'navigation', confidence: kind === 'cart' ? 0.75 : 0.7, reason: kind === 'cart' ? 'clicked the cart icon on the home page' : `clicked the first product card on ${from === home.url ? 'the home page' : 'the category page'}` };
    let r = await ctx.attempt(from, { click: kind === 'cart' ? 'cart' : 'product', chooseTarget: chooser, found, navTimeout: 12000 });
    const describe = (x) => (x.clicked ? `${x.clicked.label ? `"${x.clicked.label}"` : 'an element'}${x.clicked.navigated ? ` -> ${pathOf(x.url)}` : ' (opened a drawer)'}` : '');
    tried.push(`navigation: ${r.status === 'ok' ? `clicked ${describe(r)}` : shortErr(r.error || r.status)}`);
    // The local browser could not get in (bot wall, 403 / 429, unreachable) and the cart may be only a drawer (flanco.ro: Magento minicart,
    // /checkout/cart 404s for the scraper, Cloudflare blocks our browser): Firecrawl opens the home page, clicks the cart control and screenshots the drawer.
    if (kind === 'cart' && r.status !== 'ok' && !r.nothingToClick && fire.hasFirecrawl() && !isLocal(home.url)) {
      budget.pause();
      const viaFire = await ctx.attempt(from, { click: 'cart', via: 'firecrawl', found: { ...found, reason: 'opened the cart drawer via Firecrawl' } }).finally(() => budget.start());
      tried.push(`navigation via Firecrawl: ${viaFire.status === 'ok' ? `clicked ${describe(viaFire)}` : shortErr(viaFire.error || viaFire.status)}`);
      if (viaFire.status === 'ok') r = viaFire;
    }
    const how = describe(r);
    const valid = kind === 'cart' ? r.validation?.cart : r.validation?.product;
    if (r.status === 'ok' && valid !== false) {
      const conf = valid ? 0.85 : found.confidence;
      const viaFire = r.clicked?.via === 'firecrawl';
      return done({ result: r, url: r.url, found_by: 'navigation', confidence: conf, validated: valid ?? null, reason: viaFire ? 'opened the cart drawer via Firecrawl' : r.clicked?.navigated ? `${found.reason} (${how})` : `${found.reason}; the cart opened as a drawer on that page` });
    }
    if (r.status === 'ok' && valid === false) tried.push(`navigation: the page reached is not a ${WORD[kind]} page`);
  }
  budget.pause();
  return { result: null, tried };

  function done(x) { budget.pause(); return { ...x, tried }; }
}

const norm = (u) => { try { const x = new URL(u); return `${x.host.replace(/^www\./, '')}${x.pathname.replace(/\/$/, '')}${x.search}`; } catch { return String(u); } };
const pathOf = (u) => { try { const x = new URL(u); return (x.pathname + x.search).slice(0, 80) || '/'; } catch { return String(u).slice(0, 80); } };
const round = (x) => Math.round((Number(x) || 0) * 100) / 100;
const shortErr = (e) => String(e || '').replace(/ — skipped, the run continues\.$/, '').replace(/^The shop's \w+ page /, '').slice(0, 80);

/** "Found by llm (confidence 0.8): <reason>." — the capture json `note` text until the schema has `found_by` / `confidence`. */
export const foundNote = (f) => (f ? `Found by ${f.by} (confidence ${round(f.confidence)}${f.validated === true ? ', page check passed' : f.validated === false ? ', page check failed' : f.validated === null ? ', page check not possible' : ''})${f.reason ? `: ${String(f.reason).replace(/[.\s]+$/, '')}` : ''}.` : '');
const SAY = {
  heuristic: (k) => `found its ${k} from a link in the page header`,
  jsonld: (k) => `found its ${k} in the page's structured data`,
  sitemap: (k) => `found its ${k} in the site's sitemap / robots.txt`,
  map: (k) => `found its ${k} by mapping the site`,
  llm: (k) => `found its ${k} by asking the model to pick the right link`,
  navigation: (k) => (k === 'cart' ? 'found its cart by clicking the cart icon' : 'found a product by clicking the first product card'),
};
/** One human line for the log: "Found evomag-ro's cart by clicking the cart icon (https://…, confidence 0.85)." */
export const foundLine = (siteId, kind, f) => `${siteId}: ${SAY[f.found_by]?.(WORD[kind]) || `found its ${WORD[kind]}`} (${f.url}, confidence ${round(f.confidence)}).`;
