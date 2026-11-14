// Link heuristics: from a page's links (+ markdown) pick category, product and cart URLs. Pure functions.
import { fold, hostOf } from './util.js';

const SKIP_PATH = /(news|journal|stories|articles?|advice|conseils|ratgeber|login|logare|autentificare|account|cont(ul)?(-meu)?$|register|inregistrare|wishlist|favorite|contact|blog|stiri|about|despre|termen|conditii|politic|faq|intrebari|newsletter|cookie|gdpr|confidential|retur|livrare|plata|garantie|ghid|cariere|magazine$|stores|sitemap|search|cauta|javascript|mailto|tel:|\.(pdf|jpe?g|png|webp|svg|gif|zip|xml|css|js)(\?|$))/i;
// Cart pages by name, in the languages our shops and their competitors use (rei.com /ShoppingCart, Magento /checkout/cart, /cos-cumparaturi …).
const CART_PATH = /(^|\/)(cart|cos|cosul-meu|cosul-tau|cosul-de-cumparaturi|cos-de-cumparaturi|cos-cumparaturi|shopping-?cart|shopping-?bag|shopping-?basket|basket|view-?cart|my-?cart|checkout\/cart|panier|warenkorb|carrito|carrello|winkelwagen|winkelmand|koszyk|kosik|kosar)(\.(html?|php|aspx?))?(\/|$)/i;
export const CART_PATH_SOURCE = CART_PATH.source;
/** True when the URL's path names a cart page. */
export const isCartPath = (u) => { try { return CART_PATH.test(new URL(u).pathname); } catch { return false; } };
const PRODUCT_HINT = /\/(p|produs|produse|product|products|pd|item|articol)\/[^/]+/i;
const CATEGORY_HINT = /\/(c|cat|category|categorie|categorii|collections?|colectii|shop)\/[^/]+/i;
// Shop-prefixed deep paths are product pages on many platforms (WooCommerce: /magazin/<cat>/<sub>/<product>/).
const SHOP_DEEP = /^\/(magazin|shop|store|produse|products?)\/[^/]+\/[^/]+/i;
// Three or more segments under a shop prefix is a product page, never a category (/magazin/<cat>/<sub>/<product>/).
const SHOP_PRODUCT = /^\/(magazin|shop|store|produse|products?)\/[^/]+\/[^/]+\/[^/]+/i;
// Links that DO something (add to cart / wishlist / compare, remove, nonce-protected actions). Following them mutates
// state on someone else's shop and is bad netiquette; they are never followed.
const ACTION_PARAM = /^(add[-_]to[-_](wishlist|cart|compare)|remove[-_]item|remove_from_wishlist|wishlist|compare|action|nonce|_wpnonce|quantity)$/i;
export const isActionUrl = (u) => { try { return [...new URL(u).searchParams.keys()].some((k) => ACTION_PARAM.test(k)); } catch { return false; } };
const PRICE_RE = /\d[\d.,\s]*\s?(lei|ron|eur|€|\$|£)\b|\b(lei|ron|eur|€|\$|£)\s?\d/i;
// A price inside a card's own link text ("... 160 €Au lieu de 160 €118 €"): the mark of a product-grid link, never of an article teaser.
const PRICE_IN_TEXT = /\d[\d.,\s]*\s?(?:€|\$|£|(?:lei|ron|eur|usd|gbp|chf)\b)|(?:[€$£]|\b(?:lei|ron|eur|usd|gbp|chf)\b)\s?\d/i;
const PRICE_LIMIT = /\b(under|over|below|above|up to|less than|more than|from|starting at|between)\s+[€$£]?\s?\d/i;
// Content, not catalogue: blog / guide / article / help sections (any directory of the path) and "how to ...", "what is ..." slugs.
// Directory names are exact segments so a product slug that merely contains "guide" is not caught.
const NON_PRODUCT_DIR = /^(blogs?|news(room)?|journal|stories|story|articles?|guides?|advice|tips|help|help-center|support|faq|faqs|learn|learning|magazine|inspiration|editorial|press|about(-us)?|customer-(service|care)|useful-information|information|info|pages?|partners?|affiliate|content|community|resources|knowledge(-base)?|how-to|ghid(uri)?|sfaturi|noutati|articole|ratgeber|conseils)$/i;
const NON_PRODUCT_SLUG = /^(how|what|why|when|which|who|should|can|does|are|is)-[a-z0-9]+-|^\d+-(tips|ways|reasons|things|best|mistakes|exercises|steps)\b|^(guide|guides|tips)-|-(guide|tips|review|reviews|story|faq|faqs)(\.html?)?$|^(affiliate|partners?|cashback|referral|gift-?cards?|carte-cadeau|student-discount|secure-payment|redeem)(-|\.|$)/i;
/** True for blog / guide / article / help paths: pages that explain, not pages that sell. Never a product candidate. */
export function isNonProductPath(u) {
  let p;
  try { p = new URL(u).pathname; } catch { return false; }
  const parts = p.split('/').filter(Boolean);
  if (parts.slice(0, -1).some((x) => NON_PRODUCT_DIR.test(x)) || (parts.length === 1 && NON_PRODUCT_DIR.test(parts[0].replace(/\.html?$/, '')))) return true;
  return parts.length > 0 && NON_PRODUCT_SLUG.test(parts.at(-1));
}

/** Same-site, fragment-free, absolute, deduped; action links (add to cart / wishlist, nonces) are dropped. */
export function normalizeLinks(base, links) {
  const host = hostOf(base);
  const seen = new Set();
  const out = [];
  for (const l of links || []) {
    let u;
    try { u = new URL(l, base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || hostOf(u.href) !== host || isActionUrl(u.href)) continue;
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|gclid|fbclid|ref|referer)/i.test(k)) u.searchParams.delete(k);
    const s = u.href.replace(/\/$/, '');
    if (seen.has(s) || s === base.replace(/\/$/, '')) continue;
    seen.add(s);
    out.push(u.href);
  }
  return out;
}

const segs = (u) => new URL(u).pathname.split('/').filter(Boolean);
const lastSeg = (u) => segs(u).at(-1) || '';
export const isProductish = (u) => PRODUCT_HINT.test(new URL(u).pathname) || SHOP_DEEP.test(new URL(u).pathname) || /\.html?$/.test(new URL(u).pathname) || /-\d{4,}(\/|$)/.test(new URL(u).pathname) || /\/\d{5,}(\/|$)/.test(new URL(u).pathname);

export function findCart(links) {
  return links.find((u) => CART_PATH.test(new URL(u).pathname)) || null;
}

/**
 * How sure the link heuristics are that a ranked category candidate is a category (0–1): the brief's category words in the
 * path 0.9, a /c/ /category/ /collections/ path 0.75, a plain path 0.5, a path that looks like a product page 0.2.
 * Below 0.4 the agentic finder (finder.js) looks for a better one.
 */
export function categoryConfidence(u, category = '') {
  if (!u) return 0;
  const kw = [...new Set(fold(category).split(/[^a-z0-9]+/).filter((w) => w.length >= 4).map((w) => w.slice(0, 5)))];
  const p = fold(new URL(u).pathname);
  // A product id in the path (-4247378.html, /12345/), a /p/ path or a very long slug: a product page, whatever words it holds.
  const product = PRODUCT_HINT.test(p) || SHOP_PRODUCT.test(p) || /-\d{4,}(\.html?)?(\/|$)/.test(p) || /\/\d{5,}(\/|$)/.test(p) || lastSeg(u).length >= 50;
  if (product && !CATEGORY_HINT.test(p)) return 0.2;
  if (kw.some((w) => p.includes(w))) return 0.9;
  if (CATEGORY_HINT.test(p)) return 0.75;
  return 0.5;
}

/** Best category-page candidates, best first. `category` is the brief's free-text category. */
export function rankCategories(links, category = '') {
  const kw = [...new Set(fold(category).split(/[^a-z0-9]+/).filter((w) => w.length >= 4).map((w) => w.slice(0, 5)))];
  return links
    .filter((u) => { const p = new URL(u).pathname; return !SKIP_PATH.test(p) && !CART_PATH.test(p) && segs(u).length >= 1 && segs(u).length <= 4 && !PRODUCT_HINT.test(p) && !SHOP_PRODUCT.test(p); })
    .map((u) => {
      const p = fold(new URL(u).pathname);
      const kwHits = kw.filter((w) => p.includes(w)).length;
      const d = segs(u).length;
      // + 0.5 when the category's first word matches: breaks ties toward the main thing the shop sells (running > outdoor toys)
      return { u, s: 3 * kwHits + (kw[0] && p.includes(kw[0]) ? 0.5 : 0) + (CATEGORY_HINT.test(p) ? 2 : 0) + (d === 2 ? 1 : d === 1 ? 0.5 : 0) + (isProductish(u) ? -2 : 0) + (new URL(u).search ? -1 : 0) };
    })
    .sort((a, b) => b.s - a.s)
    .map((x) => x.u);
}

/**
 * URLs whose markdown link text `[...](url)` contains a price: product cards of a listing grid. Walks back from each `](url)`
 * to its matching `[` (card text holds nested images `![alt](img)`), so a price that merely sits next to a link does not count.
 */
export function linksWithPrice(md = '') {
  const out = new Set();
  const re = /\]\((https?:\/\/[^\s)]+)(?:\s+"[^"]*")?\)/g;
  let m;
  while ((m = re.exec(md))) {
    let depth = 1, i = m.index - 1;
    for (const stop = Math.max(0, m.index - 1500); i >= stop; i--) {
      const c = md[i];
      if (c === ']') depth++;
      else if (c === '[' && !--depth) break;
    }
    if (depth) continue;
    const raw = md.slice(i + 1, m.index);
    const text = raw.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\\\s*$/gm, ' ').replace(/\s+/g, ' ').trim();
    // A card has an image or a name next to the price; "Gifts under $25" in a menu is a navigation link, not a card.
    if (PRICE_IN_TEXT.test(text) && !PRICE_LIMIT.test(text) && (raw.includes('![') || text.length >= 30)) out.add(m[1]);
  }
  return out;
}

/** Product-page candidates from a category page's links and markdown (price next to the link scores). */
export function rankProducts(links, markdown = '', navLinks = new Set()) {
  const md = markdown || '';
  const cardPrice = linksWithPrice(md);
  return links
    .filter((u) => { const p = new URL(u).pathname; return !SKIP_PATH.test(p) && !CART_PATH.test(p) && segs(u).length >= 1 && !isActionUrl(u) && !isNonProductPath(u); })
    .map((u) => {
      const path = new URL(u).pathname;
      let s = 0;
      if (PRODUCT_HINT.test(path)) s += 3;
      else if (SHOP_DEEP.test(path)) s += 1; // with isProductish below: +3, like an explicit /product/ path
      if (/^\/(magazin|shop|store|produse|products?)\/?$/i.test(path)) s -= 3; // the shop root is a listing
      if (isProductish(u)) s += 2;
      if (lastSeg(u).length >= 18) s += 1;
      if (navLinks.has(u) && !cardPrice.has(u)) s -= 3; // a menu link; a product card that the home page also shows is not
      const at = md.indexOf(u);
      if (at >= 0 && PRICE_RE.test(md.slice(Math.max(0, at - 200), at + 300))) s += 2;
      if (cardPrice.has(u)) s += 3; // the link IS a product card (its own text shows a price): the listing's product grid
      return { u, s };
    })
    .filter((x) => x.s >= 2)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.u);
}

const ARTICLE_TYPES = /^(article|blogposting|newsarticle|techarticle|scholarlyarticle|reportage|liveblogposting)$/i;
const PRODUCT_TYPES = /^(product|productgroup|productmodel|individualproduct|vehicle)$/i;
const CART_WORDS = /\b(add to (cart|bag|basket|trolley)|adaug[ăa] [îi]n co[sș]|buy now|in den warenkorb|ajouter au panier|aggiungi al carrello|a[ñn]adir al carrito|kosárba)\b/gi;
/** Every JSON-LD / microdata-ish "@type" value on the page, lower-cased. */
const typesIn = (h) => [...h.matchAll(/"@type"\s*:\s*(\[[^\]]*\]|"[^"]*")/g)].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1].toLowerCase()));
/** Text a visitor would read in the static HTML (scripts, styles and tags removed). */
const visibleText = (h) => h.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Check of a fetched product candidate's HTML. -> { product: true | false | null, signals: [...] }
 *  true  = positive product evidence: JSON-LD Product / Offer, og:type product, a product price meta, or a price together with an
 *          add-to-cart control (one control: several mean a listing);
 *  false = positive evidence it is not a product: Article / BlogPosting JSON-LD, og:type article, a listing (ItemList, many add-to-cart
 *          buttons), or a server-rendered page with plenty of text and none of the product evidence above;
 *  null  = cannot tell (empty or tiny static HTML: the page is probably rendered client-side).
 */
export function productSignals(html = '') {
  const h = String(html || '');
  if (!h || h.length < 200) return { product: null, signals: [] };
  const signals = [];
  const types = typesIn(h);
  const text = visibleText(h);
  const hasProductLd = types.some((t) => PRODUCT_TYPES.test(t)) || /itemtype=["']https?:\/\/schema\.org\/Product["']/i.test(h);
  if (hasProductLd) signals.push('json-ld Product');
  else if (types.some((t) => t === 'offer' || t === 'aggregateoffer')) signals.push('json-ld Offer');
  if (/<meta[^>]+property=["']product:price:amount["']/i.test(h)) signals.push('product price meta');
  if (/<meta[^>]+property=["']og:type["'][^>]+content=["'](og:)?product/i.test(h) || /<meta[^>]+content=["'](og:)?product["'][^>]+property=["']og:type/i.test(h)) signals.push('og:type product');
  const articleMeta = /<meta[^>]+property=["']og:type["'][^>]+content=["']article/i.test(h) || /<meta[^>]+content=["']article["'][^>]+property=["']og:type/i.test(h);
  const isArticle = articleMeta || types.some((t) => ARTICLE_TYPES.test(t));
  // A category page lists its items as ItemList + several Product entries: that is a listing, not one product.
  const listingLd = types.some((t) => ['itemlist', 'collectionpage', 'offercatalog'].includes(t));
  if (listingLd && !signals.includes('og:type product') && types.filter((t) => PRODUCT_TYPES.test(t)).length >= 3) return { product: false, signals: ['listing markup (ItemList with several products)'] };
  // Hard product evidence wins even when the page also carries Article data (a product page with a review block).
  if (signals.length) return { product: true, signals };
  if (isArticle) return { product: false, signals: ['an article (og:type article / Article or BlogPosting data)'] };
  const carts = (h.match(/add[-_]to[-_]cart=|name=["']add-to-cart["']|ajax_add_to_cart|data-product_id=/gi) || []).length;
  const cartWords = (text.match(CART_WORDS) || []).length;
  if (listingLd || carts >= 3 || cartWords >= 4) return { product: false, signals: [carts >= 3 || cartWords >= 4 ? `${Math.max(carts, cartWords)} add-to-cart buttons (a listing)` : 'listing markup'] };
  const control = /single_add_to_cart_button|name=["']add-to-cart["']|data-(action|role)=["']add-?to-?cart|id=["']add-?to-?cart|class=["'][^"']*\b(add-?to-?cart|btn-cart|buy-?now)\b/i.test(h) || cartWords >= 1;
  const price = PRICE_IN_TEXT.test(text) || /itemprop=["']price["']/i.test(h);
  if (control && (price || /single_add_to_cart_button|name=["']add-to-cart["']/i.test(h))) return { product: true, signals: [price ? 'price + add-to-cart' : 'add-to-cart'] };
  // No product evidence at all in a page that did render its text on the server: not a product page (a guide, a help page, a landing page).
  // Tiny static HTML (client-rendered shell) stays unknown and is captured as before.
  if (text.length >= 800) return { product: false, signals: ['no product evidence on the page (no Product data, price or add-to-cart)'] };
  return { product: null, signals };
}
