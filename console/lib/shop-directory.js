// The shops this console can run on: the test shops of this server (shops/registry.json via lib/shops.js), each with live
// health, what it already has (pack builtins + adopted winners) and the brief defaults that fill the "Start a run" form.
// Sites that are not on this server (a pasted URL, a Vercel project) are "analysis only": discovery, patterns and the
// lab's screenshot comparison work; building and live tests need the Splitpath engine or snippet.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SHOP_URL } from '../../lib/env.js';
import { listShops, shopPaths } from '../../lib/shops.js';

/** Where the console reaches a registry shop from this machine. Poteca honours SHOP_URL like the rest of the console. */
export const localUrlFor = (shop) => (shop.pack ? shopPaths(shop).localUrl : SHOP_URL).replace(/\/+$/, '');

const readJsonFile = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

/** Patterns the shop already has: one folder per builtin, variant.json carries pattern_type and title. */
export function builtinsFor(shop) {
  const dir = shop.pack ? path.join(ROOT, shop.pack, 'builtins') : path.join(ROOT, 'shop', 'builtins');
  return readVariantFolders(dir).map((m) => ({ id: m.id, pattern_type: m.pattern_type || null, title: typeof m.title === 'string' ? m.title : m.id }));
}

/** Adopted winners on disk (runner copies them here). Packs: <pack>/runtime/adopted; Poteca: ADOPTED_DIR or shop/data/adopted. */
export function adoptedDirFor(shop) {
  return shop.pack ? path.join(ROOT, shop.pack, 'runtime', 'adopted') : process.env.ADOPTED_DIR || path.join(ROOT, 'shop', 'data', 'adopted');
}
export function adoptedFor(shop, healthIds = []) {
  const disk = readVariantFolders(adoptedDirFor(shop)).map((m) => ({
    id: m.id,
    pattern_type: m.pattern_type || null,
    title: typeof m.title === 'string' ? m.title : m.id,
    run_id: m.adopted_from?.run_id || null,
    at: m.adopted_from?.at || null,
  }));
  for (const id of healthIds) if (typeof id === 'string' && !disk.some((d) => d.id === id)) disk.push({ id, pattern_type: null, title: id, run_id: null, at: null });
  return disk;
}

function readVariantFolders(dir) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => readJsonFile(path.join(dir, e.name, 'variant.json')))
    .filter((m) => m && typeof m.id === 'string')
    .sort((a, b) => a.id.localeCompare(b.id));
}

// Poteca has no shop.json; these match the brief its real runs used (runs/int-1).
const POTECA_DEFAULTS = {
  category: 'echipament alergare și outdoor',
  known_competitors: ['https://www.4camping.ro', 'https://www.trisport.ro'],
  country: 'RO',
  language: 'ro',
  price_positioning: 'mid',
};

/** What one click on a shop card puts into the "Start a run" form. */
export function briefDefaultsFor(shop) {
  if (!shop.pack) return { ...POTECA_DEFAULTS };
  const s = readJsonFile(path.join(ROOT, shop.pack, 'shop.json')) || {};
  return {
    category: String(s.brief?.category || shop.vertical || ''),
    known_competitors: Array.isArray(s.brief?.known_competitors) ? s.brief.known_competitors.filter((u) => typeof u === 'string') : [],
    country: String(s.country || 'RO'),
    language: String(s.language || 'ro'),
    price_positioning: ['budget', 'mid', 'premium'].includes(s.price_positioning) ? s.price_positioning : 'mid',
  };
}

// ---------- design cues ----------
// Poteca has no shop.json theme; these are the values of shop/public/style.css (:root) and its two font families.
const POTECA_THEME = { palette: { bg: '#f0f2ef', surface: '#ebefea', ink: '#1f2b26', accent: '#2d4a3b', accent_ink: '#ffffff', extra: '#c8322b' }, font_heading: 'Barlow Semi Condensed', font_body: 'Barlow', layout: 'outdoor' };
const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
/**
 * A shop's own look, for the Shops catalogue: its palette (background, surface, ink, accent and one extra brand colour),
 * its two font names and a mark (its initial on its accent colour). Read-only, from <pack>/shop.json "theme" (our own
 * test shops' data). null when a value is missing or not a plain hex colour.
 */
export function designCues(shop) {
  const s = shop.pack ? readJsonFile(path.join(ROOT, shop.pack, 'shop.json')) : null;
  const t = shop.pack ? s?.theme : POTECA_THEME;
  if (!t?.palette) return null;
  const p = t.palette;
  const extraKey = Object.keys(p).find((k) => !['bg', 'surface', 'ink', 'muted', 'accent', 'accent_ink', 'line'].includes(k));
  const colors = [
    ['Background', p.bg],
    ['Text', p.ink],
    ['Accent', p.accent],
    [extraKey ? extraKey.charAt(0).toUpperCase() + extraKey.slice(1).replace(/_/g, ' ') : 'Surface', extraKey ? p[extraKey] : p.surface],
  ]
    .filter(([, hex]) => typeof hex === 'string' && HEX.test(hex))
    .map(([name, hex]) => ({ name: name === 'Extra' ? 'Brand' : name, hex: hex.toLowerCase() }));
  if (!colors.length) return null;
  const font = (f) => (typeof f === 'string' && f.length <= 40 ? f : null);
  return {
    colors,
    font_heading: font(t.font_heading),
    font_body: font(t.font_body),
    mark: HEX.test(p.accent || '') ? { bg: p.accent.toLowerCase(), ink: HEX.test(p.accent_ink || '') ? p.accent_ink.toLowerCase() : '#ffffff', letter: String(shop.name || '?').trim().charAt(0).toUpperCase() } : null,
    tagline: typeof s?.tagline === 'string' ? s.tagline.slice(0, 140) : null,
  };
}

// ---------- health ----------
const healthCache = new Map(); // url -> { at, value }
const HEALTH_TTL_MS = 5000;
/** GET <url>/healthz. ok only for a 200 answer with { ok: true }. Cached a few seconds (pages poll). */
export async function checkHealth(url, { fetchImpl = fetch, timeoutMs = 1500, fresh = false } = {}) {
  const hit = healthCache.get(url);
  if (!fresh && hit && Date.now() - hit.at < HEALTH_TTL_MS) return hit.value;
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let value;
  try {
    const res = await fetchImpl(`${url}/healthz`, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    const body = await res.json().catch(() => null);
    const ok = res.ok && body?.ok === true;
    value = {
      ok,
      ms: Date.now() - t0,
      error: ok ? null : `HTTP ${res.status}${body?.ok === true ? '' : ', not a Splitpath shop answer'}`,
      variants: Array.isArray(body?.variants) ? body.variants.filter((v) => typeof v === 'string') : [],
      adopted: Array.isArray(body?.adopted) ? body.adopted.filter((v) => typeof v === 'string') : [],
    };
  } catch (err) {
    value = { ok: false, ms: Date.now() - t0, error: err?.name === 'AbortError' ? 'No answer within 1.5 s' : 'Not running', variants: [], adopted: [] };
  } finally {
    clearTimeout(timer);
  }
  value.checked_at = new Date().toISOString();
  healthCache.set(url, { at: Date.now(), value });
  return value;
}

/** Every shop on this server, with health, builtins, adopted winners and form defaults. */
export async function detectShops({ shops, fetchImpl, fresh = false } = {}) {
  const list = shops || listShops();
  return Promise.all(
    list.map(async (shop) => {
      const local = localUrlFor(shop);
      const health = await checkHealth(local, { fetchImpl, fresh });
      return {
        id: shop.id,
        name: shop.name,
        vertical: shop.vertical || '',
        public_url: shop.public_url,
        local_url: local,
        port: shop.port,
        engine: shop.pack ? 'pack' : 'poteca',
        capability: 'full',
        health,
        builtins: builtinsFor(shop),
        adopted: adoptedFor(shop, health.adopted),
        defaults: briefDefaultsFor(shop),
        thumb: `/api/shops/${encodeURIComponent(shop.id)}/thumb`,
        cues: designCues(shop),
      };
    }),
  );
}

// ---------- which shop a run belongs to ----------
const norm = (u) => {
  try {
    const x = new URL(u);
    return `${x.protocol}//${x.host}`.replace('127.0.0.1', 'localhost');
  } catch {
    return null;
  }
};
export const hostOf = (u) => {
  try {
    return new URL(u).host.replace(/^www\./, '');
  } catch {
    return String(u || '');
  }
};
/**
 * The registry shop a brief targets: brief.shop_id, else its URL matched against public_url / localhost:<port>
 * (the same rules as lib/shops.js shopForBrief). null when the URL is not one of our shops — lib/shops.js would fall
 * back to Poteca there, but on the Shops page such a run belongs to its own external site.
 */
export function registryShopIdFor(brief, shops = listShops()) {
  if (brief?.shop_id && shops.some((s) => s.id === brief.shop_id)) return brief.shop_id;
  const u = norm(brief?.shop_url);
  if (!u) return null;
  return shops.find((s) => norm(s.public_url) === u || norm(`http://localhost:${s.port}`) === u || (!s.pack && norm(SHOP_URL) === u))?.id || null;
}
