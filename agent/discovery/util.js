// Small shared helpers for the discovery workstream: domains, slugs, polite throttling, block detection.
import fs from 'node:fs';
import path from 'node:path';

export const VIEWPORT = { width: 1366, height: 900 };
export const MAX_SHOT_HEIGHT = Number(process.env.DISCOVERY_MAX_SHOT_HEIGHT || 6000);
export const MAX_MARKDOWN = 40000;

/** Network call counter. Offline replays must leave it at zero (the check script reads it). */
export const netStats = { calls: 0, byKind: {} };
export function countNet(kind) {
  netStats.calls++;
  netStats.byKind[kind] = (netStats.byKind[kind] || 0) + 1;
}

/** Hostname without www; local test servers keep their port so two servers on 127.0.0.1 stay distinct. */
export const hostOf = (url) => {
  try { const u = new URL(url); const h = u.hostname.toLowerCase().replace(/^www\./, ''); return /^(localhost|127\.|\[::1\])/.test(h) && u.port ? `${h}:${u.port}` : h; } catch { return null; }
};
export const originOf = (url) => { try { return new URL(url).origin; } catch { return null; } };
export const slugify = (s, max = 40) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/g, '') || 'site';
export const siteIdFor = (url, taken = new Set()) => {
  let id = slugify(hostOf(url) || url);
  if (id === 'self') id = 'self-site';
  let n = 2;
  const base = id;
  while (taken.has(id)) id = `${base.slice(0, 36)}-${n++}`;
  return id;
};
/** Fold diacritics and lower-case so "alergare", "ALERGĂRI" and "alergari" compare alike. */
export const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// --- politeness: at most one real request per second per host, counted only when we hit the network ---
const lastHit = new Map();
export async function politely(host, minGapMs = Number(process.env.DISCOVERY_MIN_GAP_MS || 1100)) {
  if (!host || /^(localhost|127\.|\[::1\])/.test(host)) return;
  const wait = (lastHit.get(host) || 0) + minGapMs - Date.now();
  lastHit.set(host, Math.max(Date.now(), (lastHit.get(host) || 0) + minGapMs)); // reserve the slot before sleeping so parallel callers queue
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

// --- block / cookie wall detection ---
const BLOCK_RE = /just a moment|checking your browser|cf-chl|captcha|access denied|unusual traffic|verify (that )?you are (a )?human|attention required|are you a robot|pardon our interruption|request blocked|akamai|bot detection|incapsula|datadome|perimeterx|blocked by/i;
/**
 * A "slow down" answer, not a verdict about the shop: HTTP 429, a non-HTTP status such as 803 (a protection layer throttling us;
 * seen on evomag.ro through Firecrawl), or a short "too many requests" page. Such an outcome is transient: it is never cached
 * (a later run must try again) and it does not mean the shop blocks automated visits for good.
 */
const RATE_RE = /too many requests|rate.?limit(ed)?|prea multe cereri|zu viele anfragen|trop de requ[eê]tes/i;
export function isRateLimited({ statusCode, text = '', title = '' } = {}) {
  if (statusCode === 429 || statusCode >= 600) return true;
  const probe = `${title}\n${String(text).slice(0, 2000)}`;
  return String(text).length < 3500 && RATE_RE.test(probe);
}
/** -> { blocked: boolean, reason?: string, rateLimited?: boolean } from HTTP status and visible text. */
export function detectBlock({ statusCode, text = '', title = '' }) {
  if (isRateLimited({ statusCode, text, title })) return { blocked: true, rateLimited: true, reason: statusCode === 429 ? 'HTTP 429 from the site (too many requests)' : statusCode >= 600 ? `HTTP ${statusCode} from the site (throttling)` : 'the site says too many requests' };
  if (statusCode === 401 || statusCode === 403 || statusCode === 451) return { blocked: true, reason: `HTTP ${statusCode} from the site` };
  const probe = `${title}\n${text.slice(0, 4000)}`;
  if (BLOCK_RE.test(probe) && text.length < 3500) return { blocked: true, reason: `bot-protection or captcha page ("${(probe.match(BLOCK_RE) || [''])[0]}")` };
  if (statusCode >= 500 && text.length < 500) return { blocked: true, reason: `HTTP ${statusCode} with an empty body` };
  return { blocked: false };
}
/** The one human line for a rate-limited site (log, capture error, give-up reason). */
export const RATE_LIMIT_LINE = (host) => `${host} is limiting automated visits right now — skipped this time, a later run will try again`;

/** Browser-side script that clicks a cookie/consent accept button if one is visible. Returns what it clicked. */
export const CONSENT_JS = `(() => {
  const sel = ['#onetrust-accept-btn-handler','#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll','#CybotCookiebotDialogBodyButtonAccept','button[id*="accept" i][id*="cookie" i]','.cc-allow','.cc-dismiss','#cookie-accept','[data-testid="cookie-accept"]','button[aria-label*="accept" i]'];
  const visible = (e) => e && e.getClientRects().length > 0;
  for (const s of sel) { const e = document.querySelector(s); if (visible(e)) { e.click(); return 'selector:' + s; } }
  const re = /^(accept(ă|a)?( toate)?( cookie-?uri(le)?)?|accepta toate|sunt de acord|de acord|permite( toate)?|allow all|accept all( cookies)?|i agree|agree|am înțeles|ok|got it)$/i;
  const b = [...document.querySelectorAll('button,a,[role=button],input[type=button]')].find((e) => re.test(((e.innerText || e.value || '')).trim()) && visible(e));
  if (b) { b.click(); return 'text:' + (b.innerText || b.value).trim(); }
  return 'none';
})()`;

export const clip = (s, n = MAX_MARKDOWN) => (s && s.length > n ? s.slice(0, n) + '\n…[truncated]' : s || '');

/** Write a file only when content differs, so reruns do not touch mtimes needlessly. */
export function writeFileIfChanged(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file) && fs.readFileSync(file).equals(buf)) return;
  fs.writeFileSync(file, buf);
}

/**
 * Browser-side overlay handling, scoped: it only ever clicks buttons INSIDE a detected overlay (cookie banner, newsletter /
 * discount modal, region selector, open navigation drawer, generic modal), so it can never open a menu on the page itself.
 * Chat widgets are hidden, not clicked. An overlay that has no usable button gets Escape, then its backdrop, then is hidden.
 * dismissScript(false) only detects. Both return JSON: { found: [{ kind, label }], dismissed: [{ kind, how }], promo: bool }.
 */
export const dismissScript = (act = true) => `(() => {
  const ACT = ${act ? 'true' : 'false'};
  const vw = innerWidth, vh = innerHeight;
  const vis = (e) => { if (!e || !e.isConnected) return false; const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05 && r.bottom > 0 && r.top < vh; };
  const label = (e) => ((e.getAttribute('aria-label') || '') + ' ' + (e.innerText || e.value || '') + ' ' + (e.title || '')).replace(/\\s+/g, ' ').trim().toLowerCase();
  const sig = (e) => ((e.id || '') + ' ' + (typeof e.className === 'string' ? e.className : '') + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.innerText || '').slice(0, 500)).toLowerCase();
  const kindOf = (e) => {
    const t = sig(e);
    if (/cookie|consent|gdpr|onetrust|cookiebot|didomi|cmp-|privacy|confidențialitate|confidentialitate/.test(t)) return 'cookie';
    if (/chat|messenger|intercom|tawk|zendesk|livechat|crisp|tidio|drift|hubspot|whatsapp/.test(t) || e.querySelector?.('iframe[src*="chat" i],iframe[title*="chat" i]')) return 'chat';
    if (/newsletter|abon|subscribe|discount|reducere|cod de|voucher|cupon|coupon|sign ?up|înscrie|inscrie|% off|-\\d+ ?%|\\d+ ?% ?(off|reducere)/.test(t)) return 'newsletter';
    if (/drawer|offcanvas|off-canvas|side-?menu|mobile-?menu|nav-?menu|menu-?open|navigation|hamburger/.test(t)) return 'drawer';
    if (/countr|region|select your (location|language)|language|limba|țara|ţara|shipping to|deliver to|choose your/.test(t)) return 'region';
    return 'modal';
  };
  const isHeaderBar = (e, r) => (/^(header|nav)$/i.test(e.tagName) || /banner|navigation/.test(e.getAttribute('role') || '') || /header|navbar|topbar|top-bar/.test(sig(e).slice(0, 120))) && r.top <= 2 && r.height < 220;
  const found = [];
  const seen = new Set();
  const add = (e) => {
    for (const f of found) if (f.el.contains(e)) return; // keep the outermost
    for (let i = found.length - 1; i >= 0; i--) if (e.contains(found[i].el)) found.splice(i, 1);
    found.push({ el: e, kind: kindOf(e) });
  };
  for (const e of document.querySelectorAll('[role=dialog],[role=alertdialog],[aria-modal=true],dialog[open],#onetrust-banner-sdk,#CybotCookiebotDialog,#didomi-host,.cc-window,[class*=cookie i][class*=banner i],[id*=cookie i][id*=banner i]')) if (vis(e)) add(e);
  let n = 0;
  for (const e of document.body ? document.body.getElementsByTagName('*') : []) {
    if (++n > 6000) break;
    const s = getComputedStyle(e);
    if (s.position !== 'fixed') continue;
    if (!vis(e) || seen.has(e)) continue;
    seen.add(e);
    const r = e.getBoundingClientRect();
    if (isHeaderBar(e, r)) continue;
    const area = (Math.min(r.right, vw) - Math.max(r.left, 0)) * (Math.min(r.bottom, vh) - Math.max(r.top, 0)) / (vw * vh);
    const k = kindOf(e);
    if (area > 0.12 || (k === 'cookie' && r.width > vw * 0.5) || k === 'chat' || (k === 'drawer' && r.height > vh * 0.5)) add(e);
  }
  // An open off-canvas menu that is not position:fixed (transform-based drawers)
  for (const e of document.querySelectorAll('[class*=drawer i],[class*=offcanvas i],[class*=off-canvas i],[class*=side-menu i],[class*=mobile-menu i]')) {
    if (!vis(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.height > vh * 0.6 && r.width < vw * 0.6 && r.width > 150 && (r.left <= 2 || r.right >= vw - 2) && /open|active|visible|show|is-open|expanded/.test(sig(e).slice(0, 200) + ' ' + (e.getAttribute('aria-hidden') === 'false' ? 'open' : ''))) add(e);
  }
  const out = { found: found.map((f) => ({ kind: f.kind, label: sig(f.el).replace(/\\s+/g, ' ').slice(0, 60), ...(f.kind === 'newsletter' && { text: (f.el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 300) }) })), dismissed: [], promo: found.some((f) => f.kind === 'newsletter') };
  if (!ACT) return JSON.stringify(out);
  const ACCEPT = /^(accept(ă|a|ati|ați)?( toate| tot(ul)?| all)?( cookie-?uri(le)?| cookies)?|accepta toate|accept all( cookies)?|allow( all)?( cookies)?|permite( toate)?|sunt de acord|de acord|i agree|agree|am înțeles|am inteles|ok|got it|înțeleg|inteleg)$/;
  const CLOSE = /^(×|✕|✖|x|close|închide|inchide|închideți|inchideti|dismiss|nu,? mulțumesc|nu,? multumesc|no,? thanks|no thank you|mai târziu|mai tarziu|later|not now|continue|continuă|continua|stay|rămâi|rami|skip|sari peste)$/;
  const CLOSE_ATTR = /close|închide|inchide|dismiss|închidere/;
  const buttons = (root) => [...root.querySelectorAll('button,a[role=button],[role=button],input[type=button],input[type=submit],span[class*=close i],div[class*=close i],a[class*=close i],svg[class*=close i]')].filter(vis);
  const click = (b) => { try { b.click(); return true; } catch { return false; } };
  const gone = (e) => !vis(e);
  for (const f of found) {
    const e = f.el;
    let how = '';
    if (f.kind === 'chat') { e.style.setProperty('display', 'none', 'important'); how = 'hidden'; }
    else {
      const bs = buttons(e);
      const pick = f.kind === 'cookie'
        ? bs.find((b) => ACCEPT.test(label(b))) || bs.find((b) => CLOSE.test(label(b)) || CLOSE_ATTR.test((b.getAttribute('aria-label') || '') + ' ' + (typeof b.className === 'string' ? b.className : '')))
        : bs.find((b) => CLOSE_ATTR.test(((b.getAttribute('aria-label') || '') + ' ' + (b.title || '')).toLowerCase())) || bs.find((b) => CLOSE.test(label(b))) || bs.find((b) => /close|dismiss/.test((typeof b.className === 'string' ? b.className : '').toLowerCase()));
      if (pick && click(pick)) how = f.kind === 'cookie' && ACCEPT.test(label(pick)) ? 'accepted' : 'closed';
    }
    f.how = how;
  }
  // Escape for whatever is still open (drawers, modals), then a backdrop click, then hide as a last resort.
  const left = () => found.filter((f) => f.kind !== 'chat' && !gone(f.el));
  if (left().length) for (const t of [document.activeElement || document.body, document, window]) { try { t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })); } catch {} }
  for (const f of left()) {
    const back = [...document.querySelectorAll('[class*=backdrop i],[class*=overlay i],[class*=mask i]')].find((b) => vis(b) && !b.contains(f.el) && !f.el.contains(b) && getComputedStyle(b).position === 'fixed');
    if (back && click(back) && gone(f.el)) { f.how = 'backdrop'; continue; }
    if (!gone(f.el)) { f.el.style.setProperty('display', 'none', 'important'); f.how = f.how ? f.how + '+hidden' : 'hidden'; }
  }
  for (const f of found) if (!f.how && gone(f.el)) f.how = 'escape';
  if (found.length) { for (const el of [document.documentElement, document.body]) { el.style.removeProperty('overflow'); if (getComputedStyle(el).overflow === 'hidden') el.style.setProperty('overflow', 'visible', 'important'); } }
  out.dismissed = found.map((f) => ({ kind: f.kind, how: f.how || 'hidden' }));
  return JSON.stringify(out);
})()`;
export const DISMISS_JS = dismissScript(true);
export const DETECT_OVERLAYS_JS = dismissScript(false);
const KIND_NAME = { cookie: 'cookie banner', newsletter: 'newsletter/discount popup', chat: 'chat widget', region: 'country/language selector', drawer: 'open navigation drawer', modal: 'popup' };
/** "cookie banner (accepted), newsletter/discount popup (closed)" from a dismiss result. */
export const describeDismissed = (list = []) => list.filter((d, i) => list.findIndex((x) => x.kind === d.kind) === i).map((d) => `${KIND_NAME[d.kind] || d.kind} (${d.how})`).join(', ');
export const parseOverlayResult = (v) => { try { const o = typeof v === 'string' ? JSON.parse(v) : v; return o && Array.isArray(o.found) ? o : null; } catch { return null; } };
