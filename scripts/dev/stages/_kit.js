// Shared helpers of the dev-mode stages (scripts/dev/stages). These are rich stand-ins for the paid stages: they write
// valid, realistic run files by copying real fixture runs from dev/runs (screenshots, patterns, lab shots...), no keys needed.
// Loaded through STAGES_DIR by agent/runner/index.js; nothing in agent/ is modified.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../../lib/env.js';

export const TEMPLATE = 'prod-e2e-202611132215'; // niche run: competitors, captures, patterns, builds, lab results
export const LUCKY = 'patterns-lucky-history'; // lucky run: inspiration sites, research.json
export const tplDir = (id = TEMPLATE) => path.join(ROOT, 'dev/runs', id);
export const readTpl = (rel, id = TEMPLATE, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(path.join(tplDir(id), rel), 'utf8')); } catch { return fallback; }
};
export const isLucky = (brief) => Boolean(brief?.options?.lucky);
export const templateFor = (brief) => (isLucky(brief) ? LUCKY : TEMPLATE);
export function copyInto(src, dstRoot, rel) {
  const dst = path.join(dstRoot, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (fs.existsSync(src)) fs.copyFileSync(src, dst);
  return fs.existsSync(dst);
}
export const hashPick = (s, list) => list[[...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % list.length];
export const slugify = (s) => String(s).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'site';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
