// Link heuristics: from a page's links (+ markdown) pick category, product and cart URLs. Pure functions.
import { fold, hostOf } from './util.js';

const SKIP_PATH = /(login|logare|autentificare|account|cont(ul)?(-meu)?$|register|inregistrare|wishlist|favorite|contact|blog|stiri|about|despre|termen|conditii|politic|faq|intrebari|newsletter|cookie|gdpr|confidential|retur|livrare|plata|garantie|ghid|cariere|magazine$|stores|sitemap|search|cauta|javascript|mailto|tel:|\.(pdf|jpe?g|png|webp|svg|gif|zip|xml|css|js)(\?|$))/i;
const CART_PATH = /(^|\/)(cart|cos|cosul-meu|cos-de-cumparaturi|shopping-cart|basket|checkout\/cart)(\/|$)/i;
const PRODUCT_HINT = /\/(p|produs|produse|product|products|pd|item|articol)\/[^/]+/i;
const CATEGORY_HINT = /\/(c|cat|category|categorie|categorii|collections?|colectii|shop)\/[^/]+/i;
const PRICE_RE = /\d[\d.,\s]*\s?(lei|ron|eur|€|\$|£)\b|\b(lei|ron|eur|€|\$|£)\s?\d/i;

/** Same-site, fragment-free, absolute, deduped. */
export function normalizeLinks(base, links) {
  const host = hostOf(base);
  const seen = new Set();
  const out = [];
  for (const l of links || []) {
    let u;
    try { u = new URL(l, base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || hostOf(u.href) !== host) continue;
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
const isProductish = (u) => PRODUCT_HINT.test(new URL(u).pathname) || /\.html?$/.test(new URL(u).pathname) || /-\d{4,}(\/|$)/.test(new URL(u).pathname) || /\/\d{5,}(\/|$)/.test(new URL(u).pathname);

export function findCart(links) {
  return links.find((u) => CART_PATH.test(new URL(u).pathname)) || null;
}

/** Best category-page candidates, best first. `category` is the brief's free-text category. */
export function rankCategories(links, category = '') {
  const kw = fold(category).split(/[^a-z0-9]+/).filter((w) => w.length >= 4).map((w) => w.slice(0, 5));
  return links
    .filter((u) => { const p = new URL(u).pathname; return !SKIP_PATH.test(p) && !CART_PATH.test(p) && segs(u).length >= 1 && segs(u).length <= 4 && !PRODUCT_HINT.test(p); })
    .map((u) => {
      const p = fold(new URL(u).pathname);
      const kwHits = kw.filter((w) => p.includes(w)).length;
      const d = segs(u).length;
      return { u, s: 3 * kwHits + (CATEGORY_HINT.test(p) ? 2 : 0) + (d === 2 ? 1 : d === 1 ? 0.5 : 0) + (isProductish(u) ? -2 : 0) + (new URL(u).search ? -1 : 0) };
    })
    .sort((a, b) => b.s - a.s)
    .map((x) => x.u);
}

/** Product-page candidates from a category page's links and markdown (price next to the link scores). */
export function rankProducts(links, markdown = '', navLinks = new Set()) {
  const md = markdown || '';
  return links
    .filter((u) => { const p = new URL(u).pathname; return !SKIP_PATH.test(p) && !CART_PATH.test(p) && segs(u).length >= 1; })
    .map((u) => {
      const path = new URL(u).pathname;
      let s = 0;
      if (PRODUCT_HINT.test(path)) s += 3;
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
