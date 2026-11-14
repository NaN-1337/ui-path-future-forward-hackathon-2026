// Pure helpers for the agentic page finder (finder.js): compact link lists for the LLM, cheap page validators
// (is this a listing? a cart? — productSignals for products lives in links.js), JSON-LD and sitemap parsing.
// No network, no files: everything here is unit-tested in test/finder.test.js.
import { hostOf } from './util.js';
import { isActionUrl, isCartPath, isNonProductPath, isProductish, linksWithPrice, productSignals } from './links.js';

// ---------------------------------------------------------------- text helpers
export const PRICE_TEXT = /\d[\d.,\s]*\s?(?:€|\$|£|(?:lei|ron|eur|usd|gbp|chf)\b)|(?:[€$£]|\b(?:lei|ron|eur|usd|gbp|chf)\b)\s?\d/i;
const PRICE_ALL = /\d[\d.,]*\s?(?:€|\$|£|(?:lei|ron|eur|usd|gbp|chf)\b)|(?:[€$£]|\b(?:lei|ron|eur|usd|gbp|chf)\b)\s?\d/gi;
const decode = (s) => String(s).replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (m, n) => { try { return String.fromCodePoint(Number(n)); } catch { return ' '; } })
  .replace(/&#x([0-9a-f]+);/gi, (m, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch { return ' '; } });
const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
/** One attribute of a tag's source text (`<a href="x" class=y>` -> attr(src, 'href')). */
const attr = (src, name) => { const m = src.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i')); return m ? decode(m[1] ?? m[2] ?? m[3] ?? '') : null; };
const stripNoise = (html) => String(html || '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
/** Text a visitor reads in static HTML. */
export const visibleText = (html) => squash(decode(stripNoise(html).replace(/<[^>]+>/g, ' ')));

// ---------------------------------------------------------------- link lists
const CONTAINERS = new Set(['div', 'section', 'header', 'nav', 'footer', 'aside', 'main', 'article', 'ul', 'form']);
function regionOf(tag, src) {
  if (['header', 'nav', 'footer', 'aside', 'main'].includes(tag)) return tag === 'aside' ? 'aside' : tag;
  const role = (attr(src, 'role') || '').toLowerCase();
  if (role === 'banner') return 'header';
  if (role === 'navigation') return 'nav';
  if (role === 'contentinfo') return 'footer';
  if (role === 'main') return 'main';
  const ci = ` ${attr(src, 'id') || ''} ${attr(src, 'class') || ''} `.toLowerCase();
  if (/[\s_-](site-?|page-?|main-?)?header[\s_-]|masthead|[\s_-]top-?bar[\s_-]/.test(ci)) return 'header';
  if (/[\s_-](site-?|page-?)?footer[\s_-]/.test(ci)) return 'footer';
  if (/[\s_-](nav|navbar|navigation|mega-?menu|main-?menu|menu-?main|categories-?menu)[\s_-]/.test(ci)) return 'nav';
  return null;
}
// Cart words in a label / class / icon name (the cart is often only an icon: <a aria-label="Coș"><svg><use href="#icon-cart">).
export const CART_LABEL = /(^|[^a-z])(co[sș](ul)?|cart|basket|bag|shopping-?(cart|bag)|minicart|mini-cart|panier|warenkorb|carrito|carrello|winkelwagen|kosar|kosik|koszyk)([^a-z]|$)/i;
const NOT_CART = /add[-_ ]?to[-_ ]?(cart|bag|basket)|adaug[aă]|wishlist|favorit|compar/i;

/**
 * Every link of a server-rendered page, in document order: { href, text, label, region, img, price, n }.
 * region: header | nav | main | aside | footer | page (from <header>/<nav>/<footer>, ARIA roles, and header/footer/menu class names);
 * label: aria-label / title / icon class names (an icon-only cart link has no text); price: a price inside the link or right after it.
 * Also returns `buttons`: cart-like buttons without a link (a cart that only opens a drawer).
 */
export function extractLinks(html = '', base = '') {
  const h = stripNoise(html);
  const stack = [];
  const links = [];
  const buttons = [];
  let flat = '';
  let a = null;
  let btn = null;
  const region = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].region) return stack[i].region; return 'page'; };
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)|</g;
  let m;
  while ((m = re.exec(h))) {
    if (m[4] !== undefined || (!m[2] && m[0] === '<')) {
      const t = m[4] !== undefined ? decode(m[4]).replace(/\s+/g, ' ') : '';
      if (!t.trim()) { flat += ' '; continue; }
      flat += t;
      if (a) a.text += t;
      if (btn) btn.text += t;
      continue;
    }
    const close = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (!/^(span|b|strong|em|i|sup|sub|small)$/.test(tag)) flat += ' '; // block tags separate words ("499 lei</div><p>Text")
    const src = m[3] || '';
    if (!close) {
      if (tag === 'a') {
        if (a) links.push(finish(a));
        const hints = [attr(src, 'aria-label'), attr(src, 'title'), attr(src, 'data-testid')].filter(Boolean);
        const cls = attr(src, 'class') || '';
        a = { href: attr(src, 'href'), text: '', hints, cls, region: region(), img: false, start: flat.length };
      } else if (tag === 'img' && a) {
        a.img = true;
        const alt = attr(src, 'alt');
        if (alt) a.hints.push(alt);
      } else if (['svg', 'use', 'i', 'span', 'img'].includes(tag) && (a || btn)) {
        const icon = [attr(src, 'class'), attr(src, 'href'), attr(src, 'xlink:href'), attr(src, 'data-icon')].filter(Boolean).join(' ');
        if (icon && /icon|cart|cos|basket|bag/i.test(icon)) (a || btn).icon = squash(`${(a || btn).icon || ''} ${icon}`).slice(0, 80);
      } else if (tag === 'button' && !a) {
        btn = { text: '', hints: [attr(src, 'aria-label'), attr(src, 'title')].filter(Boolean), cls: attr(src, 'class') || '', id: attr(src, 'id') || '', region: region() };
      }
      if (CONTAINERS.has(tag) && !/\/\s*$/.test(src)) stack.push({ tag, region: regionOf(tag, src) });
    } else {
      if (tag === 'a' && a) { links.push(finish(a)); a = null; }
      else if (tag === 'button' && btn) {
        const label = squash([...btn.hints, btn.text, btn.cls, btn.id, btn.icon].join(' '));
        if (CART_LABEL.test(label) && !NOT_CART.test(label)) buttons.push({ label: label.slice(0, 100), region: btn.region });
        btn = null;
      } else if (CONTAINERS.has(tag)) {
        for (let i = stack.length - 1; i >= Math.max(0, stack.length - 8); i--) if (stack[i].tag === tag) { stack.length = i; break; }
      }
    }
  }
  if (a) links.push(finish(a));
  const out = [];
  links.forEach((l, k) => {
    // "price right after": up to the next link to another page (a card's price follows its image + name links, not the next card)
    const next = links.slice(k + 1).find((x) => x.href !== l.href);
    l.stop = Math.min(l.end + 160, next ? next.start : Infinity);
  });
  for (const l of links) {
    if (!l.href || /^(javascript:|mailto:|tel:|#)/i.test(l.href.trim())) continue;
    let u;
    try { u = new URL(l.href.trim(), base || undefined); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    u.hash = '';
    const text = squash(l.text).slice(0, 120);
    const after = flat.slice(l.start, l.stop);
    out.push({ href: u.href, text, label: squash([...l.hints, l.icon || ''].join(' ')).slice(0, 100), region: l.region, img: l.img, price: PRICE_TEXT.test(after), n: out.length });
  }
  return { links: out, buttons: buttons.slice(0, 10) };
  function finish(x) { x.end = flat.length; return x; }
}

/**
 * Links of a captured page (Firecrawl markdown `[text](url)`, or a browser capture's bare hrefs), in the same shape as extractLinks.
 * Markdown has no page regions: region is the position in the text (top / middle / bottom), which the prompt says is approximate.
 */
export function linksFromCapture({ markdown = '', links = [] } = {}, base = '') {
  const md = String(markdown || '');
  const out = [];
  const seen = new Set();
  const re = /\]\((https?:\/\/[^\s)]+)(?:\s+"[^"]*")?\)/g;
  let m;
  while ((m = re.exec(md))) {
    let depth = 1, i = m.index - 1;
    for (const stop = Math.max(0, m.index - 1500); i >= stop; i--) { const c = md[i]; if (c === ']') depth++; else if (c === '[' && !--depth) break; }
    if (depth) continue;
    const raw = md.slice(i + 1, m.index);
    if (md[i - 1] === '!') continue; // an image, not a link
    const alts = [...raw.matchAll(/!\[([^\]]*)\]\([^)]*\)/g)].map((x) => x[1]).filter(Boolean);
    const text = squash(raw.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\\/g, ' ')).slice(0, 120);
    const frac = m.index / Math.max(1, md.length);
    const after = md.slice(m.index, m.index + m[0].length + 200).replace(/\]\([^)]*\)/g, ' ');
    out.push({ href: m[1], text, label: alts.join(' ').slice(0, 100), region: frac < 0.15 ? 'top' : frac > 0.85 ? 'bottom' : 'middle', img: raw.includes('!['), price: PRICE_TEXT.test(text) || PRICE_TEXT.test(after.slice(0, 200)), n: out.length });
    seen.add(m[1].replace(/#.*$/, ''));
  }
  for (const l of links || []) {
    let u;
    try { u = new URL(l, base || undefined); } catch { continue; }
    u.hash = '';
    if (seen.has(u.href)) continue;
    seen.add(u.href);
    out.push({ href: u.href, text: '', label: '', region: 'unknown', img: false, price: false, n: out.length });
  }
  return { links: out, buttons: [] };
}

const JUNK = /\.(pdf|jpe?g|png|webp|svg|gif|zip|xml|css|js|ico|mp4)(\?|$)|\/(login|logare|autentificare|register|inregistrare|signin|sign-in|logout)(\/|$)|^(mailto|tel):/i;
/**
 * The compact numbered list the LLM picks from: same-site, no action links (add to cart / wishlist / nonces), no files, deduped;
 * at most `max` lines, chosen by what matters for the wanted page type, then shown in page order.
 * -> [{ i, href, line }] where line is "12 | header | img price | Coș — label | /checkout/cart"
 */
export function compactLinkList(items = [], base = '', kind = 'category', max = 140) {
  const host = hostOf(base);
  const byHref = new Map();
  for (const it of items) {
    let u;
    try { u = new URL(it.href); } catch { continue; }
    if (hostOf(u.href) !== host || isActionUrl(u.href) || JUNK.test(u.pathname) || JUNK.test(u.href)) continue;
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|gclid|fbclid|ref$|referer)/i.test(k)) u.searchParams.delete(k);
    const key = u.href.replace(/\/$/, '');
    if (key === String(base).replace(/\/$/, '')) continue;
    const prev = byHref.get(key);
    if (prev) { prev.text ||= it.text; prev.label ||= it.label; prev.img ||= it.img; prev.price ||= it.price; continue; }
    byHref.set(key, { ...it, href: u.href });
  }
  const all = [...byHref.values()];
  const prio = (it) => {
    const top = ['header', 'nav', 'top'].includes(it.region);
    const words = `${it.text} ${it.label}`;
    if (kind === 'cart') return (isCartPath(it.href) ? 10 : 0) + (CART_LABEL.test(words) && !NOT_CART.test(words) ? 6 : 0) + (top ? 3 : 0) + (it.region === 'footer' || it.region === 'bottom' ? -2 : 0);
    if (kind === 'product') return (it.price ? 4 : 0) + (it.img ? 2 : 0) + (isProductish(it.href) ? 2 : 0) + (['main', 'middle', 'page'].includes(it.region) ? 1 : 0) + (top ? -2 : 0) + (isNonProductPath(it.href) ? -4 : 0);
    return (top ? 3 : 0) + (it.text ? 1 : 0) + (isNonProductPath(it.href) ? -3 : 0) + (it.price ? -1 : 0) + (it.region === 'footer' || it.region === 'bottom' ? -1 : 0);
  };
  const keep = all.map((it) => ({ it, p: prio(it) })).sort((a, b) => b.p - a.p || a.it.n - b.it.n).slice(0, max).map((x) => x.it).sort((a, b) => a.n - b.n);
  return keep.map((it, i) => {
    const u = new URL(it.href);
    const flags = [it.img && 'img', it.price && 'price'].filter(Boolean).join(' ') || '-';
    const words = [it.text, it.label && it.label !== it.text ? `(${it.label})` : ''].filter(Boolean).join(' ').slice(0, 90) || '-';
    return { i: i + 1, href: it.href, line: `${i + 1} | ${it.region} | ${flags} | ${words} | ${(u.pathname + u.search).slice(0, 110)}` };
  });
}

/** Links whose own href / label / icon says "cart", from an extractLinks result: [{ href, why }] best first. */
export function cartLinks(items = [], base = '') {
  const host = hostOf(base);
  const out = [];
  for (const it of items) {
    if (hostOf(it.href) !== host || isActionUrl(it.href)) continue;
    const words = `${it.text} ${it.label} ${it.icon || ''}`;
    if (NOT_CART.test(words) || /wishlist|favorit|compare|account|cont-?ul|login/i.test(new URL(it.href).pathname)) continue;
    const byPath = isCartPath(it.href);
    const byLabel = CART_LABEL.test(words) && ['header', 'nav', 'top', 'page'].includes(it.region);
    if (byPath || byLabel) out.push({ href: it.href, why: byPath ? 'cart path' : `cart label "${squash(words).slice(0, 40)}"`, s: (byPath ? 2 : 0) + (byLabel ? 1 : 0) });
  }
  return out.sort((a, b) => b.s - a.s).filter((x, i, arr) => arr.findIndex((y) => y.href === x.href) === i);
}

// ---------------------------------------------------------------- validators
const CART_HEADING = /co[sș]ul (meu|t[aă]u|de cump[aă]r[aă]turi)|co[sș] de cump[aă]r[aă]turi|^co[sș](ul)?\b|shopping (cart|bag|basket)|(your|my) (shopping )?(cart|bag|basket)|^(cart|basket|bag)\b|\b(cart|basket)$|panier|warenkorb|carrito|carrello|winkelwagen|kosár|kosar/i;
const EMPTY_CART = /co[sș]ul (t[aă]u |meu |de cump[aă]r[aă]turi )?(este |e )?gol|nu (ai|ave[tț]i|exist[aă]) (niciun produs|produse)( ad[aă]ugate?)? [îi]n co[sș]|co[sș] gol|(cart|bag|basket) is (currently )?empty|nothing in your (cart|bag|basket)|no (items|products) in (your|the) (cart|bag|basket)|panier est vide|warenkorb ist leer|carrello [èe] vuoto|carrito est[aá] vac[ií]o|winkelwagen is leeg/i;
const TOTALS = /\b(subtotal|sub-total|total (produse|comand[aă]|de plat[aă]|cos)|order (total|summary)|estimated total|cart total|total)\b/i;
const CHECKOUT = /checkout|check out|finalizeaz[aă] comanda|finalizare comand[aă]|continu[aă] (cu )?comanda|plaseaz[aă] comanda|trimite comanda|proceed to (checkout|payment)|zur kasse|passer (la )?commande/i;
const headings = (html) => [...String(html).matchAll(/<(h[1-4]|title)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => ({ tag: m[1].toLowerCase(), text: squash(decode(m[2].replace(/<[^>]+>/g, ' '))) })).filter((x) => x.text);

/**
 * Is this page the shop's cart? -> { cart: true | false | null, signals }
 *  true  = an empty-cart message, or a cart heading (<title>/<h1>…) with totals / a checkout button, or a cart URL with a cart heading;
 *          drawer: true (a cart drawer opened on another page) also accepts totals + checkout, or a cart heading in h2–h4.
 *  false = a server-rendered page with plenty of text and none of that (the header's "Coș (0)" alone is on every page and does not count);
 *  null  = cannot tell (tiny / client-rendered HTML, bot wall).
 */
export function cartSignals({ html = '', text = null, url = '', drawer = false } = {}) {
  const body = text ?? visibleText(html);
  if (!html && !body) return { cart: null, signals: [] };
  const hs = headings(html);
  const top = hs.filter((x) => x.tag === 'title' || x.tag === 'h1');
  const signals = [];
  const heading = top.some((x) => CART_HEADING.test(x.text)) || (drawer && hs.some((x) => CART_HEADING.test(x.text)));
  if (heading) signals.push('cart heading');
  const empty = EMPTY_CART.test(body);
  if (empty) signals.push('empty-cart message');
  const totals = TOTALS.test(body);
  const checkout = CHECKOUT.test(body);
  if (totals) signals.push('totals');
  if (checkout) signals.push('checkout button');
  const path = url && isCartPath(url);
  if (path) signals.push('cart URL');
  if (empty || (heading && (totals || checkout)) || (path && heading) || (drawer && totals && checkout)) return { cart: true, signals };
  if (body.length >= 800 && !heading && !path) return { cart: false, signals: signals.length ? signals : ['no cart heading, empty-cart message or totals'] };
  return { cart: null, signals };
}

/**
 * Is this page a product listing (a category)? -> { listing: true | false | null, signals }
 *  From HTML: ItemList / CollectionPage data with products, several product cards with prices, several add-to-cart buttons -> true;
 *             a single product page, or plenty of text with almost no prices -> false.
 *  From a capture's markdown (no HTML): several links whose own text shows a price -> true; otherwise unknown (menus can fill the text).
 */
export function listingSignals({ html = '', markdown = '', base = '' } = {}) {
  if (html && html.length >= 200) {
    const ld = jsonLdCandidates(html, base);
    if (ld.listing) return { listing: true, signals: ['ItemList / CollectionPage data'] };
    const { links } = extractLinks(html, base);
    const cards = new Set(links.filter((l) => l.price && (l.img || l.text.length >= 12) && !['header', 'nav', 'footer'].includes(l.region)).map((l) => l.href)).size;
    if (cards >= 4) return { listing: true, signals: [`${cards} product cards with prices`] };
    const p = productSignals(html);
    if (p.product === false && /add-to-cart buttons/.test(p.signals[0] || '')) return { listing: true, signals: p.signals };
    if (p.product === true) return { listing: false, signals: [`a single product page (${p.signals[0]})`] };
    const text = visibleText(html);
    const prices = (text.match(PRICE_ALL) || []).length;
    if (prices >= 6) return { listing: true, signals: [`${prices} prices on the page`] };
    if (text.length >= 1500 && prices <= 1) return { listing: false, signals: ['no product prices on the page'] };
    return { listing: null, signals: [] };
  }
  const n = linksWithPrice(markdown).size;
  if (n >= 3) return { listing: true, signals: [`${n} product cards with prices`] };
  return { listing: null, signals: [] };
}

// ---------------------------------------------------------------- JSON-LD
const PRODUCT_T = /^(product|productgroup|productmodel|individualproduct)$/i;
/**
 * Page URLs named in the page's JSON-LD: products (Product.url, ItemList of products), categories (BreadcrumbList items except the
 * first (home) and the last (the page itself), SiteNavigationElement, OfferCatalog), and whether the page itself is a listing.
 */
export function jsonLdCandidates(html = '', base = '') {
  const products = new Set();
  const categories = new Set();
  let listing = false;
  const host = hostOf(base);
  const abs = (u) => { try { const x = new URL(String(u), base || undefined); x.hash = ''; return /^https?:$/.test(x.protocol) && (!host || hostOf(x.href) === host) ? x.href : null; } catch { return null; } };
  const typesOf = (o) => [].concat(o?.['@type'] || []).map((t) => String(t).toLowerCase());
  const urlOf = (o) => (typeof o === 'string' ? o : o?.url || o?.['@id'] || (typeof o?.item === 'string' ? o.item : o?.item?.url || o?.item?.['@id']));
  const walk = (o, depth = 0) => {
    if (!o || typeof o !== 'object' || depth > 7) return;
    if (Array.isArray(o)) { for (const x of o.slice(0, 200)) walk(x, depth + 1); return; }
    const t = typesOf(o);
    if (t.some((x) => PRODUCT_T.test(x))) { const u = abs(o.url || o.offers?.url); if (u) products.add(u); }
    if (t.includes('itemlist') || t.includes('collectionpage') || t.includes('offercatalog')) {
      const els = [].concat(o.itemListElement || o.mainEntity?.itemListElement || []);
      let prod = 0;
      for (const el of els.slice(0, 200)) {
        const item = el?.item && typeof el.item === 'object' ? el.item : el;
        const u = abs(urlOf(el) || urlOf(item));
        if (!u) continue;
        if (typesOf(item).some((x) => PRODUCT_T.test(x)) || (!t.includes('offercatalog') && isProductish(u))) { products.add(u); prod++; }
        else if (t.includes('offercatalog')) categories.add(u);
      }
      if (prod >= 3 && !t.includes('offercatalog')) listing = true;
    }
    if (t.includes('breadcrumblist')) {
      const els = [].concat(o.itemListElement || []).sort((a, b) => (Number(a?.position) || 0) - (Number(b?.position) || 0));
      for (const el of els.slice(1, -1)) { const u = abs(urlOf(el)); if (u) categories.add(u); }
    }
    if (t.includes('sitenavigationelement')) {
      for (const u of [].concat(o.url || [])) { const x = abs(u); if (x) categories.add(x); }
      for (const p of [].concat(o.hasPart || [])) { const x = abs(urlOf(p)); if (x) categories.add(x); }
    }
    for (const [k, v] of Object.entries(o)) if (v && typeof v === 'object' && k !== 'itemListElement') walk(v, depth + 1);
    if (o['@graph']) walk(o['@graph'], depth + 1);
  };
  for (const m of String(html).matchAll(/<script\b[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(m[1].replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '').trim())); } catch { /* broken JSON-LD is common; skip */ }
  }
  return { products: [...products], categories: [...categories], listing };
}

// ---------------------------------------------------------------- robots.txt / sitemaps
/** robots.txt -> { sitemaps: [url], disallow: [path] } (all user-agent groups; we only read it). */
export function parseRobots(text = '') {
  const sitemaps = [];
  const disallow = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.replace(/#.*$/, '').match(/^\s*(sitemap|disallow)\s*:\s*(\S+)/i);
    if (!m) continue;
    if (m[1].toLowerCase() === 'sitemap') sitemaps.push(m[2]);
    else disallow.push(m[2]);
  }
  return { sitemaps: [...new Set(sitemaps)], disallow: [...new Set(disallow)] };
}
/** sitemap.xml -> { sitemaps: [child sitemap urls] (a sitemap index), urls: [page urls] }. */
export function parseSitemap(xml = '') {
  const s = String(xml);
  const locs = (block) => [...s.matchAll(new RegExp(`<${block}\\b[^>]*>[\\s\\S]*?<loc>\\s*(?:<!\\[CDATA\\[)?\\s*([^<\\]\\s]+)`, 'gi'))].map((m) => decode(m[1]));
  return { sitemaps: locs('sitemap'), urls: locs('url') };
}
/** Child sitemaps worth opening for a page type, best first (product-sitemap.xml, sitemap_categories.xml …); never .gz. */
export function pickSitemaps(locs = [], kind = 'product') {
  const want = kind === 'product' ? /product|produs|item|artikel|article|catalog|goods|p-?sitemap/i : /categor|collection|taxonom|product_cat|departament|catalog|c-?sitemap/i;
  const avoid = /\.gz(\?|$)|image|video|blog|post|news|page-sitemap|pages|author|tag|brand|store|static|cms/i;
  return locs.filter((u) => !/\.gz(\?|$)/i.test(u)).map((u) => ({ u, s: (want.test(u) ? 2 : 0) - (avoid.test(u) ? 2 : 0) })).sort((a, b) => b.s - a.s).map((x) => x.u);
}
/**
 * Cart-like paths a robots.txt disallows (shops ask crawlers to skip /checkout/cart/, /cos/ …): absolute URLs, wildcards dropped.
 * A disallowed /checkout/ (Magento: flanco.ro, forit.ro) suggests its cart at /checkout/cart/ — a guess, validated before use.
 */
export function cartFromRobots(disallow = [], origin = '') {
  const out = [];
  const add = (u) => { if (!out.includes(u)) out.push(u); };
  for (const d of disallow) {
    if (/[*$?=]/.test(d)) continue;
    let u;
    try { u = new URL(d, origin); } catch { continue; }
    if (isCartPath(u.href)) add(u.href);
  }
  for (const d of disallow) if (/^\/checkout\/?$/i.test(d)) add(new URL('/checkout/cart/', origin).href);
  return out;
}
