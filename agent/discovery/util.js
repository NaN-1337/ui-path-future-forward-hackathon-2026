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
/** -> { blocked: boolean, reason?: string } from HTTP status and visible text. */
export function detectBlock({ statusCode, text = '', title = '' }) {
  if (statusCode === 401 || statusCode === 403 || statusCode === 429 || statusCode === 451) return { blocked: true, reason: `HTTP ${statusCode} from the site` };
  const probe = `${title}\n${text.slice(0, 4000)}`;
  if (BLOCK_RE.test(probe) && text.length < 3500) return { blocked: true, reason: `bot-protection or captcha page ("${(probe.match(BLOCK_RE) || [''])[0]}")` };
  if (statusCode >= 500 && text.length < 500) return { blocked: true, reason: `HTTP ${statusCode} with an empty body` };
  return { blocked: false };
}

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
