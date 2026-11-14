// Open a cart that is only a drawer, through Firecrawl `actions` (for shops whose cart page 404s for the scraper and whose
// cart drawer the local browser cannot reach because it is blocked, e.g. flanco.ro: Magento minicart, Cloudflare in front):
//   open the home page, dismiss overlays (as every capture does), click the header cart control (the same finder the local browser
//   uses: aria-label / title / text / icon class with coș, cos, cart, basket, bag …, or an icon link to /checkout/cart), wait,
//   read the VISIBLE text of the cart drawer (innerText, so a hidden drawer in the HTML never counts), screenshot the viewport.
// It is accepted only when that visible text shows cart signals (empty-cart message, or totals + checkout button).
// The page-side scripts and the judging are here so they can be tested on a fixture without Firecrawl.
import { findTarget } from './browser.js';
import { CART_PATH_SOURCE } from './links.js';
import { cartSignals } from './signals.js';

// Visible text of whatever looks like an open cart drawer / mini-cart / dialog (innerText skips display:none, so a closed drawer is empty).
const DRAWER_TEXT_FN = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width < 4 || r.height < 4) return false; const s = getComputedStyle(e); return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
  const sel = '[class*=minicart i],[class*=mini-cart i],[class*=cart-drawer i],[class*=cart-sidebar i],[class*=cart-flyout i],[class*=cart-popup i],[class*=cart-modal i],[class*=cart-dropdown i],[class*=dropdown-cart i],[class*=block-minicart i],[id*=cart i],[role=dialog],[aria-modal=true]';
  const els = [...document.querySelectorAll(sel)].filter((e) => { if (!vis(e)) return false; const r = e.getBoundingClientRect(); return r.width >= 120 && r.height >= 60; });
  const outer = els.filter((e) => !els.some((o) => o !== e && o.contains(e)));
  return outer.map((e) => (e.innerText || '').replace(/\\s+/g, ' ').trim()).filter(Boolean).join(' || ').slice(0, 4000);
})`;

/** Page-side: find the cart control, remember what a drawer showed BEFORE the click, click it. Returns JSON { step: 'click', found, clicked, label, href, tag, url, before, candidates }. */
export const CART_CLICK_JS = `(() => {
  const drawerText = ${DRAWER_TEXT_FN};
  const find = ${findTarget.toString()};
  const before = drawerText();
  const t = find({ kind: 'cart', cartRe: ${JSON.stringify(CART_PATH_SOURCE)} });
  let clicked = false;
  const el = t.found ? document.querySelector('[data-ab-pick="1"]') : null;
  if (el) { try { el.click(); clicked = true; } catch (e) { clicked = false; } }
  return JSON.stringify({ step: 'click', found: Boolean(t.found), clicked, label: t.label || '', href: t.href || null, tag: t.tag || '', url: location.href, before, candidates: (t.candidates || []).slice(0, 12).map((c) => ({ tag: c.tag, label: c.label, href: c.href })) });
})()`;
/** Page-side, after the wait: where we are and what the drawer (or the page we landed on) shows. JSON { step: 'read', url, title, drawer, text }. */
export const CART_READ_JS = `(() => {
  const drawerText = ${DRAWER_TEXT_FN};
  return JSON.stringify({ step: 'read', url: location.href, title: document.title, drawer: drawerText(), text: (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').trim().slice(0, 6000) });
})()`;

const parse = (v) => { try { const o = typeof v === 'string' ? JSON.parse(v) : v; return o && typeof o === 'object' ? o : null; } catch { return null; } };
/** The click / read results among Firecrawl's `actions.javascriptReturns` (values are JSON strings, found by their `step`). */
export function parseCartReturns(returns = []) {
  const all = returns.map((x) => parse(x?.value ?? x)).filter(Boolean);
  return { click: all.find((o) => o.step === 'click') || null, read: all.find((o) => o.step === 'read') || null };
}

const noHash = (u) => String(u || '').replace(/#.*$/, '').replace(/\/$/, '');
/**
 * Did the click open a cart? -> { ok, reason, clicked: { kind, label, href, navigated, by, via }, text, finalUrl, signals, nothingToClick? }
 * ok only when the visible text after the click (the drawer, or the page the click led to) shows cart signals.
 */
export function judgeCartOpen({ click, read, homeUrl }) {
  if (!click?.found) return { ok: false, nothingToClick: true, reason: 'no cart icon or link to click in the page header' };
  if (!click.clicked) return { ok: false, reason: 'the cart control could not be clicked' };
  if (!read) return { ok: false, reason: 'the page could not be read after the click' };
  const navigated = noHash(read.url) !== noHash(click.url || homeUrl);
  const text = navigated ? read.text : read.drawer;
  const clicked = { kind: 'cart', label: String(click.label || '').slice(0, 80), href: click.href || null, navigated, by: 'heuristic', via: 'firecrawl' };
  // (No "was it already open" test: through Firecrawl some shops render unstyled and the minicart is in the page flow before and after the click;
  //  what counts is that it is VISIBLE text with cart signals - a hidden or off-screen drawer has no innerText on screen.)
  if (!text) return { ok: false, clicked, reason: 'nothing opened after the click (no cart drawer on the page)' };
  const sig = cartSignals({ text, url: read.url, drawer: true });
  if (sig.cart !== true) return { ok: false, clicked, text, reason: `what opened after the click shows no cart signals (${sig.signals.join(', ') || 'no empty-cart message, totals or checkout button'})`, signals: sig.signals };
  return { ok: true, clicked, text, finalUrl: navigated ? read.url : homeUrl, signals: sig.signals };
}
