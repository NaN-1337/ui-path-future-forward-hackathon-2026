// node --test agent/discovery/test/finder.test.js — the page finder's pure parts (no network, no files):
// link lists for the LLM, cart / listing validators, JSON-LD, robots.txt / sitemap parsing, cart paths, category confidence, notes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractLinks, linksFromCapture, compactLinkList, cartLinks, cartSignals, listingSignals, jsonLdCandidates, parseRobots, parseSitemap, pickSitemaps, cartFromRobots } from '../signals.js';
import { isCartPath, findCart, categoryConfidence, rankCategories } from '../links.js';
import { foundNote, foundLine, siteBudget } from '../finder.js';

const BASE = 'https://www.shop.ro/';
const pad = '<p>' + 'Text despre magazin. '.repeat(60) + '</p>';
const HOME = `<!doctype html><html><head><title>Shop</title></head><body>
<div class="top-bar"><a href="/contact">Contact</a></div>
<header class="site-header">
  <a href="/"><img alt="Shop logo" src="/logo.svg"></a>
  <a href="/account/wishlists/" aria-label="Favorite"><svg class="icon-heart"></svg></a>
  <a href="/checkout/cart/" aria-label="Coșul meu"><svg class="icon icon-cart"><use xlink:href="#icon-cart"></use></svg><span class="count">0</span></a>
  <button class="minicart-toggle" aria-label="Coș">Coș 0 produse</button>
</header>
<div class="mega-menu"><a href="/telefoane/">Telefoane</a><a href="/audio/">Audio</a><a href="/casa-smart/">Casă smart</a></div>
<main>
  <div class="product"><a href="/telefoane/telefon-x-4247378.html"><img alt="Telefon X" src="/x.jpg"></a><a href="/telefoane/telefon-x-4247378.html">Telefon X 128GB</a><span class="price">1.299,00 lei</span>
    <a href="/?add-to-cart=11">Adaugă în coș</a> <a href="/?add_to_wishlist=11">♡</a></div>
  <div class="product"><a href="/audio/casti-y-998877.html"><img alt="Căști Y" src="/y.jpg"></a><span>349 lei</span></div>
  <a href="https://facebook.com/shop">Facebook</a>
</main>
${pad}
<footer><a href="/termeni">Termeni</a><a href="/cos">Coș</a> <a href="mailto:x@y.ro">mail</a> <a href="javascript:void(0)">x</a></footer>
<script>var s = '<a href="/hidden">no</a>';</script>
</body></html>`;

test('extractLinks: regions, icon-only cart link labels, images, prices; scripts / mailto / javascript ignored', () => {
  const { links, buttons } = extractLinks(HOME, BASE);
  const by = (p) => links.find((l) => new URL(l.href).pathname === p);
  assert.equal(by('/contact').region, 'header', 'top-bar counts as header');
  const cart = by('/checkout/cart/');
  assert.equal(cart.region, 'header');
  assert.match(cart.label, /Coșul meu/);
  assert.match(cart.label, /icon-cart/, 'the icon class / use href is kept as a hint');
  assert.equal(by('/telefoane/').region, 'nav', 'mega-menu class -> nav');
  const prod = links.filter((l) => l.href.endsWith('telefon-x-4247378.html'));
  assert.ok(prod.some((l) => l.img) && prod.every((l) => l.price), 'card links: image + price right after');
  assert.equal(by('/termeni').region, 'footer');
  assert.ok(!links.some((l) => /hidden|mailto|javascript/.test(l.href)), 'no links from scripts, mailto or javascript:');
  assert.equal(buttons.length, 1, 'the minicart button (no link) is reported as a cart button');
  assert.match(buttons[0].label, /Coș/);
});

test('compactLinkList: same-site, no action links, deduped, numbered; the cart kind puts header cart links in', () => {
  const { links } = extractLinks(HOME, BASE);
  const list = compactLinkList(links, BASE, 'cart', 140);
  assert.ok(list.every((x, i) => x.i === i + 1), 'numbered 1..n');
  assert.ok(!list.some((x) => /add-to-cart|add_to_wishlist|facebook\.com/.test(x.href)), 'no action / off-site links');
  assert.equal(new Set(list.map((x) => x.href)).size, list.length, 'deduped');
  const line = list.find((x) => x.href.endsWith('/checkout/cart/')).line;
  assert.match(line, /^\d+ \| header \| - \| .*Coș.* \| \/checkout\/cart\/$/);
  // the budget keeps the most relevant lines for the page type, in page order
  const tiny = compactLinkList(links, BASE, 'cart', 2);
  assert.equal(tiny.length, 2);
  assert.ok(tiny.some((x) => x.href.endsWith('/checkout/cart/')) && tiny.some((x) => x.href.endsWith('/cos')));
  const prods = compactLinkList(links, BASE, 'product', 2);
  assert.ok(prods.every((x) => /\d{6}\.html$/.test(x.href)), prods.map((x) => x.line).join('\n'));
  assert.match(prods[0].line, /img price/);
});

test('cartLinks: icon-only links by aria-label / icon / path; wishlist and add-to-cart never', () => {
  const { links } = extractLinks(HOME, BASE);
  const c = cartLinks(links, BASE);
  assert.equal(new URL(c[0].href).pathname, '/checkout/cart/', JSON.stringify(c));
  assert.ok(!c.some((x) => /wishlist|add-to-cart/.test(x.href)));
});

test('linksFromCapture: markdown cards (image + price), positions top / middle / bottom, bare hrefs appended', () => {
  const md = `[Coș](https://www.shop.ro/cos)\n\n${'Lorem ipsum dolor. '.repeat(40)}\n[![Telefon X](https://www.shop.ro/x.jpg)\nTelefon X\n1.299 lei](https://www.shop.ro/telefon-x-4247378.html)\n${'Lorem ipsum dolor. '.repeat(40)}\n[Termeni](https://www.shop.ro/termeni)`;
  const { links } = linksFromCapture({ markdown: md, links: ['https://www.shop.ro/extra'] }, BASE);
  const by = (p) => links.find((l) => new URL(l.href).pathname === p);
  assert.equal(by('/cos').region, 'top');
  assert.deepEqual([by('/telefon-x-4247378.html').region, by('/telefon-x-4247378.html').img, by('/telefon-x-4247378.html').price], ['middle', true, true]);
  assert.equal(by('/termeni').region, 'bottom');
  assert.equal(by('/extra').region, 'unknown');
  assert.ok(!links.some((l) => l.href.endsWith('.jpg')), 'image sources are not links');
});

test('cartSignals: empty-cart messages, cart heading + totals / checkout, drawers; a page with "Coș (0)" in its header is not a cart', () => {
  const page = (title, body) => `<html><head><title>${title}</title></head><body><header><a href="/cos">Coș (0)</a></header><main>${body}</main></body></html>`;
  assert.equal(cartSignals({ html: page('Coșul meu', '<h1>Coșul de cumpărături</h1><p>Coșul tău este gol.</p>') }).cart, true);
  assert.equal(cartSignals({ html: page('Shopping Cart | REI', '<h1>Cart</h1><p>Your cart is empty</p>') }).cart, true);
  assert.equal(cartSignals({ html: page('Warenkorb', '<p>Ihr Warenkorb ist leer</p>') }).cart, true);
  assert.equal(cartSignals({ html: page('Coș de cumpărături - Flanco', '<h1>Coș de cumpărături</h1><div>Total produse 1.299 lei</div><button>Finalizează comanda</button>') }).cart, true);
  assert.equal(cartSignals({ html: page('Telefon X 128GB - Shop', `<h1>Telefon X</h1>${pad}<button>Adaugă în coș</button>`) }).cart, false, 'a product page');
  assert.equal(cartSignals({ html: '<html><body><div id="app"></div></body></html>' }).cart, null, 'client-rendered shell: unknown');
  // a drawer over the home page: no cart title, but its own heading + totals + checkout
  assert.equal(cartSignals({ html: page('Shop - electronice', `${pad}<aside class="drawer"><h3>Coșul meu</h3><div>Subtotal 0 lei</div><a>Checkout</a></aside>`), drawer: true }).cart, true);
  assert.equal(cartSignals({ html: page('Shop - electronice', `${pad}<aside class="drawer"><h3>Coșul meu</h3><div>Subtotal 0 lei</div><a>Checkout</a></aside>`) }).cart, false, 'the same page, not opened as a drawer, is a home page');
});

test('listingSignals: ItemList data or several priced cards = a listing; a product page is not; markdown cards count too', () => {
  const ld = `<script type="application/ld+json">{"@type":"ItemList","itemListElement":[${[1, 2, 3].map((i) => `{"@type":"ListItem","position":${i},"url":"https://www.shop.ro/p/item-${i}"}`).join(',')}]}</script>`;
  assert.equal(listingSignals({ html: `<html><body>${ld}${pad}</body></html>`, base: BASE }).listing, true);
  const cards = [1, 2, 3, 4].map((i) => `<div class="card"><a href="/telefon-${i}-12345${i}.html"><img alt="t${i}"></a><span>${i}99 lei</span></div>`).join('');
  assert.equal(listingSignals({ html: `<html><body><main>${cards}</main>${pad}</body></html>`, base: BASE }).listing, true);
  assert.equal(listingSignals({ html: `<html><head><meta property="og:type" content="product"></head><body>${pad}</body></html>`, base: BASE }).listing, false);
  assert.equal(listingSignals({ html: `<html><body><h1>Despre noi</h1>${pad}${pad}</body></html>`, base: BASE }).listing, false, 'an about page');
  const md = [1, 2, 3].map((i) => `[![x](https://www.shop.ro/${i}.jpg) Telefon ${i} ${i}99 lei](https://www.shop.ro/telefon-${i}.html)`).join('\n');
  assert.equal(listingSignals({ markdown: md }).listing, true);
  assert.equal(listingSignals({ markdown: '[Telefoane](https://www.shop.ro/telefoane/)' }).listing, null);
});

test('jsonLdCandidates: breadcrumb categories (not home, not the page itself), ItemList products, navigation, broken JSON ignored', () => {
  const html = `
<script type="application/ld+json">{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[
 {"@type":"ListItem","position":1,"item":{"@id":"https://www.shop.ro/","name":"Acasă"}},
 {"@type":"ListItem","position":2,"item":{"@id":"https://www.shop.ro/telefoane/","name":"Telefoane"}},
 {"@type":"ListItem","position":3,"item":"https://www.shop.ro/telefoane/smartphone/"},
 {"@type":"ListItem","position":4,"name":"Telefon X"}]}</script>
<script type="application/ld+json">{"@graph":[{"@type":"ItemList","itemListElement":[
 {"@type":"ListItem","position":1,"item":{"@type":"Product","url":"/a-1.html"}},{"@type":"ListItem","position":2,"url":"https://www.shop.ro/p/b"},
 {"@type":"ListItem","position":3,"url":"https://other.ro/p/c"}]},
 {"@type":"SiteNavigationElement","name":["Audio"],"url":["https://www.shop.ro/audio/"]}]}</script>
<script type="application/ld+json">{ broken json </script>`;
  const r = jsonLdCandidates(html, BASE);
  assert.deepEqual(r.categories.sort(), ['https://www.shop.ro/audio/', 'https://www.shop.ro/telefoane/', 'https://www.shop.ro/telefoane/smartphone/'].sort());
  assert.deepEqual(r.products.sort(), ['https://www.shop.ro/a-1.html', 'https://www.shop.ro/p/b'].sort(), 'off-site product dropped');
  assert.equal(r.listing, false, 'two products is not yet a listing');
});

test('robots.txt and sitemaps: sitemap lines, Disallow cart paths, sitemap index -> product / category sitemaps first', () => {
  const r = parseRobots('User-agent: *\nDisallow: /checkout/cart/\nDisallow: /cos-cumparaturi\nDisallow: /*?sort=\nDisallow: /account\nSitemap: https://www.shop.ro/sitemap_index.xml # main\nsitemap: https://www.shop.ro/sitemap-img.xml');
  assert.deepEqual(r.sitemaps, ['https://www.shop.ro/sitemap_index.xml', 'https://www.shop.ro/sitemap-img.xml']);
  assert.deepEqual(cartFromRobots(r.disallow, 'https://www.shop.ro'), ['https://www.shop.ro/checkout/cart/', 'https://www.shop.ro/cos-cumparaturi']);
  assert.deepEqual(cartFromRobots(['/checkout/', '/customer/'], 'https://www.flanco.ro'), ['https://www.flanco.ro/checkout/cart/'], 'Magento: /checkout/ disallowed -> /checkout/cart/');
  const idx = parseSitemap('<?xml version="1.0"?><sitemapindex><sitemap><loc>https://www.shop.ro/page-sitemap.xml</loc></sitemap><sitemap><loc><![CDATA[https://www.shop.ro/product-sitemap1.xml]]></loc></sitemap><sitemap><loc>https://www.shop.ro/product_cat-sitemap.xml</loc></sitemap><sitemap><loc>https://www.shop.ro/product-sitemap2.xml.gz</loc></sitemap></sitemapindex>');
  assert.equal(idx.sitemaps.length, 4);
  assert.equal(pickSitemaps(idx.sitemaps, 'product')[0], 'https://www.shop.ro/product-sitemap1.xml');
  assert.equal(pickSitemaps(idx.sitemaps, 'category')[0], 'https://www.shop.ro/product_cat-sitemap.xml');
  assert.ok(!pickSitemaps(idx.sitemaps, 'product').some((u) => u.endsWith('.gz')));
  const set = parseSitemap('<urlset><url><loc>https://www.shop.ro/telefon-x.html</loc><lastmod>2026</lastmod></url><url><loc>https://www.shop.ro/a&amp;b</loc></url></urlset>');
  assert.deepEqual(set.urls, ['https://www.shop.ro/telefon-x.html', 'https://www.shop.ro/a&b']);
});

test('cart paths: /checkout/cart, /basket, /shopping-bag, /cos-cumparaturi, /ShoppingCart, /cart.html; not /bags/ or /cosmetice', () => {
  for (const p of ['/checkout/cart', '/checkout/cart/', '/basket', '/shopping-bag', '/cos-cumparaturi', '/cosul-de-cumparaturi', '/ShoppingCart', '/cart.html', '/cos/', '/panier', '/warenkorb', '/cart/sendOrder']) assert.equal(isCartPath(`https://x.ro${p}`), true, p);
  for (const p of ['/bags/', '/cosmetice', '/cartofi', '/comanda-telefonica', '/basketball', '/smart-audio/']) assert.equal(isCartPath(`https://x.ro${p}`), false, p);
  assert.equal(findCart(['https://www.rei.com/c/camping', 'https://www.rei.com/ShoppingCart']), 'https://www.rei.com/ShoppingCart');
});

test('categoryConfidence: a product URL full of category words is doubtful (evomag), real categories are not', () => {
  const cat = 'electronice și gadgeturi (telefoane, audio, casă smart)';
  const evomagProduct = 'https://www.evomag.ro/telefoane-tablete-accesorii-accesorii-telefoane-casti-bluetooth-wireless-airpods-si-audio/apple-casti-true-wireless-in-ear-apple-airpods-pro-3-bluetooth-anc-incarcare-carcasa-magsafe-usb-c-control-tactil-alb-4247378.html';
  assert.equal(categoryConfidence(evomagProduct, cat), 0.2);
  assert.equal(categoryConfidence('https://www.evomag.ro/telefoane-tablete-accesorii/', cat), 0.9);
  assert.equal(categoryConfidence('https://www.4camping.ro/c/activitati/', cat), 0.75);
  assert.equal(categoryConfidence('https://www.forit.ro/resigilate/', cat), 0.5);
  assert.equal(categoryConfidence('https://x.ro/12345-boxa-x.html', cat), 0.5, 'id first, no -digits suffix: not certain');
  assert.equal(categoryConfidence('https://x.ro/p/telefon-x', cat), 0.2);
  // the ranking itself is unchanged: the evomag product still ranks first, capture.js tries the confident ones before it
  const ranked = rankCategories([evomagProduct, 'https://www.evomag.ro/telefoane-tablete-accesorii/'], cat);
  assert.equal(ranked.length, 2);
});

test('found notes and log lines; the site budget counts LLM calls per page type', () => {
  assert.equal(foundNote({ by: 'llm', confidence: 0.8123, reason: 'The header link "Coș" leads to the cart.', validated: true }), 'Found by llm (confidence 0.81, page check passed): The header link "Coș" leads to the cart.');
  assert.equal(foundNote({ by: 'sitemap', confidence: 0.48, reason: 'listed in the sitemap', validated: null }), 'Found by sitemap (confidence 0.48, page check not possible): listed in the sitemap.');
  assert.equal(foundLine('evomag-ro', 'cart', { found_by: 'navigation', url: 'https://www.evomag.ro/cart', confidence: 0.85 }), 'evomag-ro: found its cart by clicking the cart icon (https://www.evomag.ro/cart, confidence 0.85).');
  const b = siteBudget(20000);
  assert.equal(b.left(), 20000, 'the clock starts with the first fallback');
  b.start();
  assert.ok(b.left() <= 20000 && b.left() > 19000);
  b.pause();
  const frozen = b.left();
  assert.equal(b.left(), frozen, 'paused while a found page is being captured');
  b.useLlm('cart'); b.useLlm('cart');
  assert.equal(b.llmLeft('cart'), 0);
  assert.equal(b.llmLeft('product'), 2);
});
