// node --test agent/discovery/test/unit.test.js — pure functions only (no network, no files).
// Two scoring pools (domestic / abroad), the cap with the abroad share, left_out rebuilt from old cached decisions,
// capture options and slots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreCandidate, poolOf, selectSites, discoveryOptions, abroadQuota, leftOutFromDecisions, DEFAULT_MAX } from '../discover.js';
import { captureOptions, captureSlots, slotKey } from '../capture.js';

const v = (category_match, language_match = true, extra = {}) => ({ is_online_shop: true, category_match, language_match, reason: 'x', ...extra });

test('domestic score is the v3 formula, byte for byte, with abroad on or off', () => {
  const cases = [
    { host: 'shop-a.ro', verdict: v(0.8), hits: 2 },
    { host: 'shop-b.com', verdict: v(0.55), hits: 1 },
    { host: 'shop-c.ro', verdict: v(0.4), hits: 3 },
    { host: 'shop-d.ro', verdict: null, hits: 1, keywordRel: 0.5 },
  ];
  for (const c of cases) {
    // the v3 expression, copied from the old discover.js
    const rel = c.verdict ? 0.6 * c.verdict.category_match + 0.4 * (c.verdict.language_match ? 1 : 0) : c.keywordRel;
    const v3 = Math.round((0.6 * rel + 0.25 * (Math.min(c.hits, 3) / 3) + 0.15 * (c.host.endsWith('.ro') ? 1 : 0)) * 100) / 100;
    const off = scoreCandidate({ pool: poolOf({ verdict: c.verdict, host: c.host, cc: 'ro', abroadOn: false }), host: c.host, cc: 'ro', verdict: c.verdict, hits: c.hits, keywordRel: c.keywordRel });
    // abroad on: the same candidate also found by a search beyond the country (abroadHits +1) must not move
    const on = scoreCandidate({ pool: poolOf({ verdict: c.verdict, host: c.host, cc: 'ro', abroadOn: true }), host: c.host, cc: 'ro', verdict: c.verdict, hits: c.hits, abroadHits: c.hits + 1, keywordRel: c.keywordRel });
    assert.equal(off.pool, 'domestic');
    assert.equal(on.pool, 'domestic');
    assert.equal(off.score, v3, `${c.host} abroad off`);
    assert.equal(on.score, v3, `${c.host} abroad on`);
  }
});

test('pool: abroad only when the option is on and the judge (or, unjudged, the TLD) says another market', () => {
  assert.equal(poolOf({ verdict: v(0.9, false, { abroad: true }), host: 'x.de', cc: 'ro', abroadOn: false }), 'domestic');
  assert.equal(poolOf({ verdict: v(0.9, false, { abroad: true }), host: 'x.de', cc: 'ro', abroadOn: true }), 'abroad');
  assert.equal(poolOf({ verdict: v(0.9, false), host: 'x.com', cc: 'ro', abroadOn: true }), 'abroad'); // other-language storefront
  assert.equal(poolOf({ verdict: v(0.9, true, { abroad: false }), host: 'x.com', cc: 'ro', abroadOn: true }), 'domestic');
  assert.equal(poolOf({ verdict: null, host: 'x.de', cc: 'ro', abroadOn: true }), 'abroad');
  assert.equal(poolOf({ verdict: null, host: 'x.com', cc: 'ro', abroadOn: true }), 'domestic');
});

test('abroad formula: 0.75·category_match + 0.25·search_hits, no language or TLD penalty', () => {
  const great = scoreCandidate({ pool: 'abroad', host: 'trailshop.de', cc: 'ro', verdict: v(0.9, false, { abroad: true }), hits: 1, abroadHits: 1 });
  assert.equal(great.score, Math.round((0.75 * 0.9 + 0.25 / 3) * 100) / 100); // 0.76
  assert.equal(great.parts.language_match, false); // recorded, not penalised
  const mediocreDomestic = scoreCandidate({ pool: 'domestic', host: 'meh.ro', cc: 'ro', verdict: v(0.45), hits: 1 });
  // In the old single formula the foreign shop would have scored 0.6·(0.6·0.9 + 0) + 0.25/3 = 0.41 < the mediocre domestic 0.46
  assert.ok(mediocreDomestic.score > 0.41 && mediocreDomestic.score < great.score, `${mediocreDomestic.score} vs ${great.score}`);
  // not a shop -> 0 category credit
  assert.equal(scoreCandidate({ pool: 'abroad', host: 'blog.de', cc: 'ro', verdict: { ...v(0.9), is_online_shop: false }, hits: 0, abroadHits: 0 }).score, 0);
});

const S = (host, pool, score, extra = {}) => ({ host, pool, score, isKnown: false, marketplace: false, ...extra });

test('selection: domestic first, abroad at most round(0.4·max); excellent foreign shops do not displace domestic ones beyond the share', () => {
  const dom = [S('d1.ro', 'domestic', 0.62), S('d2.ro', 'domestic', 0.55), S('d3.ro', 'domestic', 0.5), S('d4.ro', 'domestic', 0.46), S('d5.ro', 'domestic', 0.45)];
  const abr = [S('a1.de', 'abroad', 0.9, { country: 'DE' }), S('a2.fr', 'abroad', 0.85, { country: 'FR' }), S('a3.it', 'abroad', 0.8, { country: 'IT' })];
  const r = selectSites([...abr, ...dom], { max: 5 });
  assert.equal(abroadQuota(5), 2);
  assert.deepEqual(r.chosen.map((s) => s.host), ['d1.ro', 'd2.ro', 'd3.ro', 'a1.de', 'a2.fr']);
  // inside its own pool the best foreign shop ranks first, whatever the domestic scores are
  assert.equal(r.chosen.filter((s) => s.pool === 'abroad')[0].host, 'a1.de');
  const capped = Object.fromEntries(r.capped.map(({ s, why }) => [s.host, why]));
  assert.deepEqual(Object.keys(capped).sort(), ['a3.it', 'd4.ro', 'd5.ro']);
  assert.match(capped['a3.it'], /at most 2 of 5/);
  // max 7 -> quota 3
  const r7 = selectSites([...abr, ...dom], { max: 7 });
  assert.equal(r7.chosen.filter((s) => s.pool === 'abroad').length, 3);
  assert.equal(r7.chosen.filter((s) => s.pool === 'domestic').length, 4);
});

test('selection: abroad fills beyond its share only when domestic runs short; known competitors always in', () => {
  const r = selectSites([S('d1.ro', 'domestic', 0.6), S('a1.de', 'abroad', 0.9), S('a2.de', 'abroad', 0.8), S('a3.de', 'abroad', 0.7), S('a4.de', 'abroad', 0.6)], { max: 5 });
  assert.deepEqual(r.chosen.map((s) => s.host), ['d1.ro', 'a1.de', 'a2.de', 'a3.de', 'a4.de']);
  const k = selectSites([S('k.ro', 'domestic', 0.1, { isKnown: true }), S('kde.de', 'abroad', 0.2, { isKnown: true }), S('d1.ro', 'domestic', 0.9), S('a1.de', 'abroad', 0.9), S('a2.de', 'abroad', 0.85)], { max: 3 });
  // known in first; the known foreign shop uses the abroad share (round(1.2) = 1), so a1/a2 wait
  assert.deepEqual(k.chosen.map((s) => s.host), ['k.ro', 'kde.de', 'd1.ro']);
  // max 1: quota 0, a domestic one wins
  assert.deepEqual(selectSites([S('a1.de', 'abroad', 0.99), S('d1.ro', 'domestic', 0.3)], { max: 1 }).chosen.map((s) => s.host), ['d1.ro']);
});

test('selection: one marketplace as a reference on top of the cap', () => {
  const r = selectSites([S('d1.ro', 'domestic', 0.6), S('emag.ro', 'domestic', 0.7, { marketplace: true }), S('olx.ro', 'domestic', 0.5, { marketplace: true })], { max: 1 });
  assert.deepEqual(r.chosen.map((s) => s.host), ['d1.ro']);
  assert.equal(r.reference.host, 'emag.ro');
  assert.deepEqual(r.capped.map(({ s }) => s.host), ['olx.ro']);
});

test('options: defaults and bounds', () => {
  assert.deepEqual(discoveryOptions({}), { max: DEFAULT_MAX, abroad: true });
  assert.deepEqual(discoveryOptions({ options: { max_competitors: 7, competitors_abroad: false } }), { max: 7, abroad: false });
  assert.deepEqual(discoveryOptions({ options: { max_competitors: 11 } }), { max: 5, abroad: true });
  const def = captureOptions({ options: {} });
  assert.deepEqual(captureSlots(def).map((s) => s.key), ['home', 'category', 'product', 'cart']);
  const c = captureOptions({ options: { capture: { pages: ['cart', 'product', 'home'], per_type: { product: 3, category: 2 } } } });
  assert.deepEqual(captureSlots(c).map((s) => s.key), ['home', 'product', 'product-2', 'product-3', 'cart']);
  assert.equal(slotKey('category', 1), 'category');
});

test('left_out rebuilt from the log decisions of an older cached assembly', () => {
  const lo = leftOutFromDecisions([
    { decision: 'filter_candidates', data: { dropped: [{ domain: 'x.de', why: 'country-code domain .de is not RO' }] } },
    { decision: 'reject_candidates', data: { rejected: [{ domain: 'blog.ro', why: 'not an online shop' }] } },
    { decision: 'cap_candidates', data: { left_out: [{ domain: 'z.ro', score: 0.41 }] } },
  ]);
  assert.deepEqual(lo.map((x) => [x.domain, x.stage, x.score]), [['x.de', 'filtered', null], ['blog.ro', 'rejected', null], ['z.ro', 'cap', 0.41]]);
  assert.equal(lo[0].country, 'DE');
  assert.match(lo[2].why, /^A match \(41%\)/);
});

// ---- links: action URLs and WooCommerce-style product pages (bug from run lumina-j35q, beautycosmetics.ro) ----
import { normalizeLinks, rankProducts, rankCategories, isActionUrl, productSignals, isNonProductPath, linksWithPrice } from '../links.js';

const BC_CATEGORY = 'https://www.beautycosmetics.ro/categorie/cecile-vegan/';
const BC_LINKS = [
  'https://www.beautycosmetics.ro/categorie/cecile-vegan/?add_to_wishlist=4281',
  'https://www.beautycosmetics.ro/magazin/cecile-vegan/ruj-stick-vegan/ruj-de-buze-vegan-cecile/',
  'https://www.beautycosmetics.ro/categorie/cecile-vegan/?add_to_wishlist=4120',
  'https://www.beautycosmetics.ro/magazin/cecile-vegan/blush-vegan/fard-de-obraz-vegan-cecile/',
  'https://www.beautycosmetics.ro/categorie/cecile-vegan/?add-to-cart=4072',
  'https://www.beautycosmetics.ro/magazin/',
  'https://www.beautycosmetics.ro/categorie/ingrijire-ten/',
  'https://www.beautycosmetics.ro/wishlist/',
];
const BC_MD = BC_LINKS.map((u) => `[item](${u}) 49,00 lei`).join('\n');

test('action links (add_to_wishlist, add-to-cart, nonces, …) are never followed', () => {
  for (const u of [
    'https://www.beautycosmetics.ro/categorie/cecile-vegan/?add_to_wishlist=4281',
    'https://www.beautycosmetics.ro/categorie/cecile-vegan/?add_to_wishlist=4120',
    'https://www.beautycosmetics.ro/categorie/cecile-vegan/?add-to-cart=4072',
    'https://x.ro/p?add_to_cart=1', 'https://x.ro/cart/?remove_item=abc&_wpnonce=1', 'https://x.ro/?add_to_compare=3',
    'https://x.ro/c?action=yith-woocompare-add-product&id=3', 'https://x.ro/p?nonce=9', 'https://x.ro/p?quantity=2', 'https://x.ro/p?wishlist=1', 'https://x.ro/p?compare=1',
  ]) assert.equal(isActionUrl(u), true, u);
  assert.equal(isActionUrl('https://www.beautycosmetics.ro/magazin/cecile-vegan/ruj-stick-vegan/ruj-de-buze-vegan-cecile/'), false);
  assert.equal(isActionUrl('https://x.ro/c/alergare?page=2'), false);
  const n = normalizeLinks(BC_CATEGORY, BC_LINKS);
  assert.ok(n.every((u) => !isActionUrl(u)), n.join(' '));
  assert.ok(!rankProducts(BC_LINKS, BC_MD, new Set()).some(isActionUrl), 'rankProducts never returns an action link, even unnormalised');
});

test('WooCommerce product pages (/magazin/<cat>/<sub>/<product>/) are recognised and ranked first', () => {
  const ranked = rankProducts(normalizeLinks(BC_CATEGORY, BC_LINKS), BC_MD, new Set());
  assert.deepEqual(ranked.slice(0, 2), [
    'https://www.beautycosmetics.ro/magazin/cecile-vegan/ruj-stick-vegan/ruj-de-buze-vegan-cecile/',
    'https://www.beautycosmetics.ro/magazin/cecile-vegan/blush-vegan/fard-de-obraz-vegan-cecile/',
  ]);
  assert.ok(!ranked.includes('https://www.beautycosmetics.ro/magazin/'), 'the shop root is not a product');
  // and they are not picked as categories ahead of a real category
  const cats = rankCategories(normalizeLinks('https://www.beautycosmetics.ro/', BC_LINKS), 'cosmetice');
  assert.equal(cats[0], 'https://www.beautycosmetics.ro/categorie/ingrijire-ten/');
});

test('productSignals: JSON-LD Product, og:type product, add-to-cart form; listing pages are not products', () => {
  const pad = ' '.repeat(300);
  assert.deepEqual(productSignals(`<html>${pad}<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Ruj"}</script></html>`).signals, ['json-ld Product']);
  assert.equal(productSignals(`<html><head><meta property="og:type" content="product">${pad}</head></html>`).product, true);
  assert.equal(productSignals(`<form class="cart"><button type="submit" name="add-to-cart" value="4291" class="single_add_to_cart_button button alt">Adaugă în coș</button></form>${pad}`).product, true);
  assert.equal(productSignals(`<html><head><meta property="og:type" content="website"></head><body>${pad}<ul class="products"><li>49 lei</li></ul></body></html>`).product, null, 'no markers: unknown, captured as before');
  assert.equal(productSignals(`<html>${pad}<a href="?add-to-cart=1">x</a><a href="?add-to-cart=2">x</a><a href="?add-to-cart=3">x</a></html>`).product, false, 'a listing');
  assert.equal(productSignals(`<html>${pad}<script type="application/ld+json">{"@type":"BreadcrumbList"}</script></html>`).product, null, 'i-run.com model page: client-rendered, unknown');
  assert.equal(productSignals('').product, null);
});

// ---- graded judge (v2): scores discriminate, ties break deterministically, market comes from the page ----
import { gradedRelevance, marketOf, GRADES } from '../discover.js';
const gv = (o = {}) => ({ is_online_shop: true, shop_type: 'specialist', assortment_overlap: 'all', price_match: 'same', size: 'medium', language_match: true, serves_our_country: true, country: 'RO', reason: 'x', ...o });

test('graded domestic score: the lumina-j35q case no longer ties at 0.83', () => {
  // Five .ro beauty shops that the v1 judge all rated category 1.0 / language true / one search -> 0.83 each.
  const shops = [
    ['sephora.ro', gv({ shop_type: 'generalist', size: 'large', price_match: 'adjacent' }), 1, 0],
    ['douglas.ro', gv({ shop_type: 'generalist', size: 'large' }), 2, 1],
    ['makeup.ro', gv({ shop_type: 'generalist', size: 'large', assortment_overlap: 'most' }), 1, 3],
    ['beautycosmetics.ro', gv({ size: 'small' }), 1, 6],
    ['cosmetology.ro', gv({ size: 'small', price_match: 'different' }), 1, 8],
  ].map(([host, v, hits, rank]) => ({ host, ...scoreCandidate({ pool: 'domestic', host, cc: 'ro', verdict: v, hits, rank }) }));
  const scores = shops.map((x) => x.score);
  assert.ok(new Set(scores).size >= 4, `scores discriminate: ${scores.join(', ')}`);
  const douglas = shops.find((x) => x.host === 'douglas.ro');
  assert.ok(douglas.score > shops.find((x) => x.host === 'cosmetology.ro').score, 'a major same-tier retailer found twice beats a small off-price shop');
  // components are explained
  assert.deepEqual(Object.keys(douglas.parts).sort(), ['assortment_overlap', 'best_rank', 'formula', 'language_match', 'price_match', 'relevance', 'search', 'search_hits', 'serves_our_country', 'shop_type', 'size', 'tld_match'].sort());
  assert.equal(douglas.parts.best_rank, 2);
});

test('graded: domestic score identical with abroad on/off; abroad formula has no language or TLD term', () => {
  const v = gv({ size: 'large' });
  const a = scoreCandidate({ pool: poolOf({ verdict: v, host: 'x.ro', cc: 'ro', abroadOn: false }), host: 'x.ro', cc: 'ro', verdict: v, hits: 2, abroadHits: 3, rank: 2 });
  const b = scoreCandidate({ pool: poolOf({ verdict: v, host: 'x.ro', cc: 'ro', abroadOn: true }), host: 'x.ro', cc: 'ro', verdict: v, hits: 2, abroadHits: 3, rank: 2 });
  assert.equal(a.score, b.score);
  assert.equal(a.raw, b.raw);
  const g = gradedRelevance(v);
  const search = 0.6 * (2 / 3) + 0.4 * (1 - 2 / 10);
  assert.equal(a.raw, 0.6 * g.relevance + 0.25 * search + 0.15);
  const de = gv({ language_match: false, serves_our_country: false, country: 'DE', assortment_overlap: 'all', size: 'large' });
  const ab = scoreCandidate({ pool: 'abroad', host: 'trail.de', cc: 'ro', verdict: de, hits: 0, abroadHits: 1, rank: 0 });
  assert.equal(ab.raw, 0.75 * gradedRelevance(de).relevance + 0.25 * (0.6 / 3 + 0.4));
  assert.equal('tld_match' in ab.parts, false);
});

test('graded: ties break deterministically by unrounded score, overlap, distinct queries, Exa rank, domain', () => {
  const mk = (host, o) => ({ host, pool: 'domestic', isKnown: false, marketplace: false, score: 0.8, raw: 0.8, overlap: 1, hitsN: 1, rank: 5, ...o });
  const list = [mk('c.ro', {}), mk('b.ro', { rank: 2 }), mk('a.ro', {}), mk('d.ro', { hitsN: 2 }), mk('e.ro', { overlap: 0.75, hitsN: 3 }), mk('f.ro', { raw: 0.8049 })];
  const order = selectSites(list, { max: 6 }).chosen.map((s) => s.host);
  assert.deepEqual(order, ['f.ro', 'd.ro', 'b.ro', 'a.ro', 'c.ro', 'e.ro']);
  assert.deepEqual(selectSites([...list].reverse(), { max: 6 }).chosen.map((s) => s.host), order, 'input order does not matter');
});

test('market from the page, not the TLD: a Romanian storefront on .com/.hr is domestic; sephora.hr in Croatian is abroad', () => {
  assert.equal(marketOf({ verdict: gv(), host: 'shop.com', cc: 'ro' }), 'domestic');
  assert.equal(marketOf({ verdict: gv({ country: 'RO' }), host: 'brand.hr', cc: 'ro' }), 'domestic');
  assert.equal(marketOf({ verdict: gv({ language_match: false, serves_our_country: false, country: 'HR' }), host: 'sephora.hr', cc: 'ro' }), 'abroad');
  assert.equal(marketOf({ verdict: gv({ serves_our_country: false }), host: 'x.com', cc: 'ro' }), 'abroad');
  assert.equal(marketOf({ verdict: null, host: 'sephora.hr', cc: 'ro' }), 'abroad', 'unjudged: TLD fallback');
  assert.equal(GRADES.overlap.some, 0.5);
});

// ---- short human capture errors (raw provider text goes to structure.debug) ----
import { humanError } from '../capture.js';
test('humanError: one short sentence, the most telling cause wins', () => {
  const fc408 = { method: 'firecrawl', status: 'blocked', error: 'firecrawl 408: The scrape operation timed out before completing. This happens when a page takes too long to load, render, or process. Possible causes: (1) The website is slow' };
  const pw503 = { method: 'playwright', status: 'blocked', code: 503, error: 'HTTP 503 with an empty body' };
  assert.equal(humanError('cart', [fc408, pw503]), "The shop's cart page errors for new visitors (HTTP 503) — skipped, the run continues.");
  assert.equal(humanError('product', [fc408]), "The shop's product page took too long to load — skipped, the run continues.");
  assert.equal(humanError('home', [{ method: 'playwright', status: 'blocked', code: 403, error: 'HTTP 403 from the site' }]), "The shop's home page is behind bot protection — skipped, the run continues.");
  assert.equal(humanError('cart', [{ method: 'firecrawl', status: 'failed', code: 404, error: 'HTTP 404 (page not found)' }]), "The shop's cart page was not found (HTTP 404) — skipped, the run continues.");
  for (const a of [[fc408, pw503], [fc408]]) assert.ok(!/firecrawl|playwright|Possible causes|empty body/i.test(humanError('cart', a)));
});
test('a /magazin/<cat>/<sub>/<product>/ URL is never a category candidate', () => {
  const links = ['https://x.ro/magazin/alergare/pantofi/pantofi-trail-x/', 'https://x.ro/categorie/alergare/'];
  assert.deepEqual(rankCategories(links, 'alergare'), ['https://x.ro/categorie/alergare/']);
});
test('category ranking: ties go to the category\'s first word (rei.com: running, not outdoor toys)', () => {
  const links = ['https://www.rei.com/c/outdoor-toys', 'https://www.rei.com/c/running', 'https://www.rei.com/c/kids'];
  assert.equal(rankCategories(links, 'Running & Outdoor Gear echipament alergare și outdoor collections shop all')[0], 'https://www.rei.com/c/running');
});
test('news/journal pages are never category or product candidates; articles are not products', () => {
  const links = ['https://www.i-run.com/running/news/', 'https://www.i-run.com/running/', 'https://www.i-run.com/running/news/runner-tale-marathon-2024.html'];
  assert.equal(rankCategories(links, 'Running & Outdoor Gear')[0], 'https://www.i-run.com/running/');
  assert.ok(!rankProducts(links, '', new Set()).some((u) => u.includes('/news/')));
  assert.equal(productSignals(`<html><head><meta property="og:type" content="article"></head>${' '.repeat(300)}</html>`).product, false);
});

// ---- English / abroad stores (wide-check: i-run.com's guide article was captured as the product page) ----
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const IRUN_ARTICLE = 'https://www.i-run.com/running/how-to-take-care-of-running-shoes.html';
const IRUN_PRODUCT = 'https://www.i-run.com/man/shoes/running/nike/Pegasus-Plus-2_fiche_148094.html'; // a real product page, linked from i-run.com/running/
const IRUN_CARD = 'https://www.i-run.com/man/shoes/running/brooks/Adrenaline-GTS-25_fiche_145664.html';
const BR = String.fromCharCode(92, 92); // markdown hard line break as Firecrawl writes it: a double backslash

test('blog / guide / article / help paths are never product candidates', () => {
  for (const u of [IRUN_ARTICLE, 'https://www.i-run.com/sports-electronics/headlamps/how-to-choose-running-headlamp.html', 'https://www.i-run.com/running/6-tips-to-start-running.html',
    'https://x.com/blogs/news/spring-lookbook', 'https://x.com/pages/size-guide', 'https://x.com/help/returns', 'https://x.com/learn/how-to-lace-shoes',
    'https://x.com/nike/nike-pegasus/nike-pegasus-plus-review.html', 'https://www.i-run.com/partners/marathon-du-mont-blanc.html', 'https://www.i-run.com/affiliate-marketing-program.html']) assert.equal(isNonProductPath(u), true, u);
  for (const u of [IRUN_PRODUCT, IRUN_CARD, 'https://www.rei.com/product/C18384/rabbit-ez-tee-long-sleeve-mockneck-shirt-womens', 'https://x.com/products/trail-guide-backpack', 'https://www.4camping.ro/p/incaltaminte-de-alergat-pentru-barbati-altra-lone-peak-9', 'https://x.com/products/best-friend-socks']) assert.equal(isNonProductPath(u), false, u);
});

test('productSignals: i-run.com article is not a product, a real i-run.com product page is', () => {
  const article = productSignals(fs.readFileSync(path.join(FIX, 'i-run-article.html'), 'utf8'));
  assert.equal(article.product, false);
  assert.match(article.signals[0], /article/i);
  const product = productSignals(fs.readFileSync(path.join(FIX, 'i-run-product.html'), 'utf8'));
  assert.equal(product.product, true);
  assert.ok(product.signals.includes('og:type product'));
  // JSON-LD ProductGroup + Offer, as on the live page
  assert.deepEqual(productSignals(`<html>${' '.repeat(300)}<script type="application/ld+json">[{"@type":"ProductGroup","name":"Nike Pegasus Plus 2","hasVariant":[{"@type":"Product","offers":{"@type":"Offer","price":"150"}}]}]</script></html>`).signals, ['json-ld Product']);
});

test('productSignals: positive evidence is required when the page text is visible; client-rendered shells stay unknown', () => {
  const prose = '<p>' + 'Running tips for every distance and every season. '.repeat(30) + '</p>';
  const guide = productSignals(`<html><head><meta property="og:type" content="website"></head><body><main>${prose}</main></body></html>`);
  assert.equal(guide.product, false, 'a server-rendered page with no Product data, no price and no add-to-cart is not a product');
  assert.match(guide.signals[0], /no product evidence/);
  assert.equal(productSignals(`<html><head></head><body><div id="root"></div><script>${'x'.repeat(5000)}</script></body></html>`).product, null, 'an empty client-rendered shell: cannot tell');
  assert.equal(productSignals(`<html><body><main>${prose}<button class="btn">Add to cart</button> <span>$129.00</span></main></body></html>`).product, true, 'a price together with an add-to-cart control');
  assert.equal(productSignals(`<html><body><main>${prose}<span>$129.00</span></main></body></html>`).product, false, 'a price alone (no cart control, no Product data) is not enough');
  const cards = Array.from({ length: 5 }, (_, i) => `<li><span>$${i + 10}.00</span> <button>Add to cart</button></li>`).join('');
  assert.equal(productSignals(`<html><body><main>${prose}<ul>${cards}</ul></main></body></html>`).product, false, 'many add-to-cart buttons: a listing');
  const items = Array.from({ length: 4 }, (_, i) => `{"@type":"Product","name":"P${i}"}`).join(',');
  assert.equal(productSignals(`<html>${' '.repeat(300)}<script type="application/ld+json">{"@type":"ItemList","itemListElement":[${items}]}</script></html>`).product, false, 'an ItemList of products is a category page');
  assert.equal(productSignals(`<html>${' '.repeat(300)}<script type="application/ld+json">{"@type":["BlogPosting","Article"]}</script></html>`).product, false);
});

const card = (img, lines, url) => `[![${img}](https://img/${img}.jpg)${BR}\n${lines.join(`${BR}\n${BR}\n`)}](${url})`;
test('linksWithPrice: a price inside the card link counts, one in a menu entry or a guide teaser does not', () => {
  const md = [
    card('shoe', ['Brooks', 'Adrenaline GTS 25 ', '160 €Au lieu de 160 €118 €Vendu 118 €'], IRUN_CARD),
    card('guide', ['Running Guide', '**How to lace your running shoes?**', '➔'], 'https://www.i-run.com/running/how-to-lace-running-shoes.html'),
    '[Gifts under $25](https://www.rei.com/s/gifts-under-25)',
  ].join('\n\n');
  assert.deepEqual([...linksWithPrice(md)], [IRUN_CARD]);
});

test('i-run.com /running/: product cards beat guide teasers even when the home page also shows the cards', () => {
  const cat = 'https://www.i-run.com/running/';
  const guides = ['how-to-lace-running-shoes', 'how-to-choose-a-pair-of-shoes-to-start-running', 'what-are-good-shoes-for-heavy-runners', 'how-to-take-care-of-running-shoes', 'get-ready-for-your-first-10k-beginners'].map((g) => `https://www.i-run.com/running/${g}.html`);
  const cards = [IRUN_CARD, 'https://www.i-run.com/man/shoes/running/saucony/Omni-23-ST_fiche_146371.html', 'https://www.i-run.com/woman/shoes/running/asics/Novablast-6-Junior_fiche_148034.html'];
  const md = [...guides.slice(0, 2).map((u) => card('g', ['Running Guide', '**How to read this**', '➔'], u)),
    ...cards.map((u, i) => card(`s${i}`, ['Brand', `Model ${i} `, `${150 + i} €`], u)),
    ...guides.slice(2).map((u) => card('g', ['Shoe Advice', '**Learn how to choose**', '➔'], u))].join('\n\n');
  const links = normalizeLinks(cat, [...guides, ...cards, 'https://www.i-run.com/useful-information/returns.html', 'https://www.i-run.com/partners/marathon-du-mont-blanc.html']);
  const nav = new Set(cards); // the home page shows the same cards: that used to cost them 3 points each and hand the win to the articles
  const ranked = rankProducts(links, md, nav);
  assert.deepEqual(ranked.slice(0, 3).sort(), [...cards].sort());
  assert.ok(!ranked.some((u) => isNonProductPath(u)), 'guides and partner pages never come back as product candidates');
});

test('cart.html is a cart path (i-run.com links /cart.html, not /cart)', async () => {
  const { findCart } = await import('../links.js');
  assert.equal(findCart(['https://www.i-run.com/running/', 'https://www.i-run.com/cart.html']), 'https://www.i-run.com/cart.html');
  assert.ok(!rankProducts(['https://www.i-run.com/cart.html'], '', new Set()).length);
});
