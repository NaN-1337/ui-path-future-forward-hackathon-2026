// Vision extraction: tile a full-page screenshot, ask the vision model for pattern instances per tile,
// map tile boxes back to page pixels and merge duplicates from overlapping tiles.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chat, imagePart, untrusted } from '../../lib/openrouter.js';
import { cached } from '../../lib/cache.js';
import { tileRects, pngSize } from './image.js';
import { EXTRACT_SCHEMA, PROMPT_VERSION, TYPES, extractMessages } from './prompt.js';

// Instances below this confidence are dropped (they were mostly nav bars or icons mislabelled as patterns).
export const MIN_CONFIDENCE = Number(process.env.PATTERNS_MIN_CONF || 0.85);
export const TILE = { tileH: Number(process.env.PATTERNS_TILE_H || 1400), overlap: 200, maxTiles: Number(process.env.PATTERNS_MAX_TILES || 6) };
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 24);

export const iou = (a, b) => {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
};
const overlapOfSmaller = (a, b) => {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  return (Math.max(0, x2 - x1) * Math.max(0, y2 - y1)) / Math.min(a.w * a.h, b.w * b.h || 1);
};
const union = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };

/** Normalized 0-1000 box from the model -> page pixels. Returns null for unusable boxes. */
export function toPageBox(inst, tile) {
  let { xmin, ymin, xmax, ymax } = inst;
  if (xmin > xmax) [xmin, xmax] = [xmax, xmin];
  if (ymin > ymax) [ymin, ymax] = [ymax, ymin];
  const c = (v) => Math.max(0, Math.min(1000, v));
  [xmin, ymin, xmax, ymax] = [c(xmin), c(ymin), c(xmax), c(ymax)];
  const box = { x: tile.x + (xmin / 1000) * tile.w, y: tile.y + (ymin / 1000) * tile.h, w: ((xmax - xmin) / 1000) * tile.w, h: ((ymax - ymin) / 1000) * tile.h };
  if (box.w < 20 || box.h < 12) return null;
  return box;
}

/**
 * One page (`page` = page type, `label` = file label such as "product-2") -> { instances: [{ type, bbox:{x,y,w,h}, what, claims, confidence, tile }], tiles, cost_usd, calls, errors }
 * Cached per (screenshot hash, tile rect, model, prompt version): offline replays without re-encoding tiles.
 */
export async function extractPage({ file, capture, site, page, label = page, model, imager, tmpDir, offline, popup = false }) {
  const size = pngSize(file);
  const rects = tileRects(size, TILE);
  const hash = sha(file);
  const pageText = untrusted(popup ? `${site}/${page} popup text` : `${site}/${page} page text`, (capture.markdown || '').slice(0, 3000));
  const out = { instances: [], tiles: rects.length, cost_usd: 0, calls: 0, errors: [], height: size.height, width: size.width };
  await Promise.all(rects.map(async (tile, i) => {
    const key = { v: PROMPT_VERSION, model, hash, tile, text: pageText.length, schema: 1, ...(popup && { popup: true }) }; // popup prompts differ: their own cache entries
    let res;
    try {
      res = await cached('patterns-extract', key, async () => {
        const tilePng = path.join(tmpDir, `${site}-${label}-${i}.png`);
        const r = await imager.crop(file, { x: tile.x, y: tile.y, w: tile.w, h: tile.h }, tilePng, { checkBlank: false });
        if (!r.ok) throw new Error(`tile crop failed: ${r.reason}`);
        const messages = extractMessages({ imagePart: imagePart(tilePng), pageText, page, popup, tileInfo: popup ? `${i + 1}/${rects.length} (a screenshot of the browser window while a popup was open)` : `${i + 1}/${rects.length} (page y ${tile.y}-${tile.y + tile.h} of ${size.height})` });
        const c = await chat({ model, messages, schema: EXTRACT_SCHEMA, temperature: 0, max_tokens: 6000, cacheTag: `patterns:${site}/${label}/${i}` }, { offline });
        const json = parseInstances(c);
        // Not cached here when unparseable: the raw reply stays in the openrouter cache, so a parser fix replays for free.
        if (!json) throw new Error(`unparseable model output: ${JSON.stringify(String(c.content).slice(0, 120))}`);
        return { json, cost_usd: c.cost_usd, model: c.model };
      }, { offline });
    } catch (e) {
      out.errors.push(`tile ${i}: ${e.message.slice(0, 200)}`);
      return;
    }
    out.calls++;
    out.cost_usd += res.cost_usd || 0;
    const parsed = parseInstances({ json: res.json });
    if (!parsed) { out.errors.push(`tile ${i}: unparseable cached output`); return; }
    for (const inst of parsed.instances) {
      if (!TYPES.includes(inst.type)) continue;
      if (popup && inst.type !== 'popup') continue; // the page behind the popup is read from the clean screenshot
      const bbox = toPageBox(inst, tile);
      if (!bbox) continue;
      if ((Number(inst.confidence) || 0) < MIN_CONFIDENCE) continue;
      // A box that fills most of a tile is the model boxing "the page", not an element.
      if (bbox.w * bbox.h > 0.7 * tile.w * tile.h && !['takeover', 'popup'].includes(inst.type)) continue;
      out.instances.push({ type: inst.type, bbox, what: String(inst.what || '').slice(0, 200), claims: Array.isArray(inst.claims) ? inst.claims : [], confidence: Number(inst.confidence) || 0.5, tile: i });
    }
  }));
  out.instances = mergeInstances(out.instances);
  return out;
}

/** Accepts {instances:[...]}, a bare array (some models ignore the schema wrapper) or JSON inside prose/code fences. */
export function parseInstances(c) {
  const ok = (j) => (Array.isArray(j) ? { instances: j } : j && Array.isArray(j.instances) ? j : null);
  if (ok(c.json)) return ok(c.json);
  const text = String(c.content || '').replace(/```(?:json)?/g, '');
  for (const [a, b] of [['{', '}'], ['[', ']']]) {
    const i = text.indexOf(a), j = text.lastIndexOf(b);
    if (i >= 0 && j > i) { try { const r = ok(JSON.parse(text.slice(i, j + 1))); if (r) return r; } catch { /* try next */ } }
  }
  return null;
}

/** Merge same-type boxes that are the same element seen in two overlapping tiles. */
export function mergeInstances(list) {
  const sorted = [...list].sort((a, b) => a.bbox.y - b.bbox.y || b.confidence - a.confidence);
  const kept = [];
  for (const inst of sorted) {
    const dup = kept.find((k) => k.type === inst.type && (iou(k.bbox, inst.bbox) > 0.4 || (k.tile !== inst.tile && overlapOfSmaller(k.bbox, inst.bbox) > 0.6)));
    if (!dup) { kept.push({ ...inst }); continue; }
    if (dup.tile !== inst.tile) dup.bbox = union(dup.bbox, inst.bbox); // element cut by a tile edge: take the union
    dup.claims = [...new Set([...dup.claims, ...inst.claims])];
    dup.confidence = Math.max(dup.confidence, inst.confidence);
  }
  return kept.map((k) => ({ ...k, bbox: { x: Math.round(k.bbox.x), y: Math.round(k.bbox.y), w: Math.round(k.bbox.w), h: Math.round(k.bbox.h) } }));
}
