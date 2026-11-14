// Link heuristics: from a page's links (+ markdown) pick category, product and cart URLs. Pure functions.
import { fold, hostOf } from './util.js';

const SKIP_PATH = /(news|journal|stories|articles?|advice|conseils|ratgeber|login|logare|autentificare|account|cont(ul)?(-meu)?$|register|inregistrare|wishlist|favorite|contact|blog|stiri|about|despre|termen|conditii|politic|faq|intrebari|newsletter|cookie|gdpr|confidential|retur|livrare|plata|garantie|ghid|cariere|magazine$|stores|sitemap|search|cauta|javascript|mailto|tel:|\.(pdf|jpe?g|png|webp|svg|gif|zip|xml|css|js)(\?|$))/i;
const CART_PATH = /(^|\/)(cart|cos|cosul-meu|cos-de-cumparaturi|shopping-cart|basket|checkout\/cart)(\/|$)/i;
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
const isProductish = (u) => PRODUCT_HINT.test(new URL(u).pathname) || SHOP_DEEP.test(new URL(u).pathname) || /\.html?$/.test(new URL(u).pathname) || /-\d{4,}(\/|$)/.test(new URL(u).pathname) || /\/\d{5,}(\/|$)/.test(new URL(u).pathname);

export function findCart(links) {
  return links.find((u) => CART_PATH.test(new URL(u).pathname)) || null;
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

/** Product-page candidates from a category page's links and markdown (price next to the link scores). */
export function rankProducts(links, markdown = '', navLinks = new Set()) {
  const md = markdown || '';
  return links
    .filter((u) => { const p = new URL(u).pathname; return !SKIP_PATH.test(p) && !CART_PATH.test(p) && segs(u).length >= 1 && !isActionUrl(u); })
    .map((u) => {
      const path = new URL(u).pathname;
      let s = 0;
      if (PRODUCT_HINT.test(path)) s += 3;
      else if (SHOP_DEEP.test(path)) s += 1; // with isProductish below: +3, like an explicit /product/ path
      if (/^\/(magazin|shop|store|produse|products?)\/?$/i.test(path)) s -= 3; // the shop root is a listing
      if (isProductish(u)) s += 2;
      if (lastSeg(u).length >= 18) s += 1;
      if (navLinks.has(u)) s -= 3;
      const at = md.indexOf(u);
      if (at >= 0 && PRICE_RE.test(md.slice(Math.max(0, at - 200), at + 300))) s += 2;
      return { u, s };
    })
    .filter((x) => x.s >= 2)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.u);
}

/**
 * Cheap check of a fetched product candidate's HTML: true when the page says it is a product (JSON-LD @type Product,
 * og:type product, an add-to-cart button or form), false when it clearly is not, null when we cannot tell.
 */
export function productSignals(html = '') {
  const h = String(html || '');
  if (!h || h.length < 200) return { product: null, signals: [] };
  const signals = [];
  if (/"@type"\s*:\s*(\[[^\]]*)?"Product(Group|Model)?"/i.test(h) || /itemtype=["']https?:\/\/schema\.org\/Product["']/i.test(h)) signals.push('json-ld Product');
  if (/<meta[^>]+property=["']product:price:amount["']/i.test(h)) signals.push('product price meta');
  if (/<meta[^>]+property=["']og:type["'][^>]+content=["'](og:)?product/i.test(h) || /<meta[^>]+content=["'](og:)?product["'][^>]+property=["']og:type/i.test(h)) signals.push('og:type product');
  if (/single_add_to_cart_button|name=["']add-to-cart["']|data-(action|role)=["']add-?to-?cart|id=["']add-?to-?cart|class=["'][^"']*\b(add-?to-?cart|btn-cart|buy-?now)\b/i.test(h) || /<(button|input)[^>]*>\s*(adaug[ăa]\s+[îi]n\s+co[sș]|add to (cart|bag|basket)|in den warenkorb|kosárba)/i.test(h)) signals.push('add-to-cart');
  if (/<meta[^>]+property=["']og:type["'][^>]+content=["']article/i.test(h) || /"@type"\s*:\s*"(Article|BlogPosting|NewsArticle)"/i.test(h)) return { product: false, signals: ['an article (og:type article / BlogPosting)'] };
  if (signals.length) return { product: true, signals };
  // "Not a product" only on positive evidence of a listing: many pages render product markup client-side, so a page with
  // no markers in its static HTML is unknown (captured as before), not rejected.
  const carts = (h.match(/add[-_]to[-_]cart=|name=["']add-to-cart["']|ajax_add_to_cart|data-product_id=/gi) || []).length;
  if (/"@type"\s*:\s*"(ItemList|CollectionPage|OfferCatalog)"/i.test(h) || carts >= 3) return { product: false, signals: [carts >= 3 ? `${carts} add-to-cart buttons (a listing)` : 'listing markup'] };
  return { product: null, signals };
}
