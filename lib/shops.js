// Shop registry (contracts/SHOP-PACKS.md): which test shop a run targets, and where its files live.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.js';

const REGISTRY = path.join(ROOT, 'shops/registry.json');
export function listShops() {
  return JSON.parse(fs.readFileSync(REGISTRY, 'utf8')).shops;
}
export function getShop(id) {
  const s = listShops().find((x) => x.id === id);
  if (!s) throw new Error(`unknown shop ${id}`);
  return s;
}
const norm = (u) => { try { const x = new URL(u); return `${x.protocol}//${x.host}`.replace('127.0.0.1', 'localhost'); } catch { return null; } };
/** Resolve the shop of a brief: brief.shop_id wins, else match shop_url; default Poteca. */
export function shopForBrief(brief) {
  const shops = listShops();
  if (brief?.shop_id) return getShop(brief.shop_id);
  const u = norm(brief?.shop_url);
  return shops.find((s) => norm(s.public_url) === u || norm(`http://localhost:${s.port}`) === u) || shops[0];
}
/** Absolute paths and env for one shop. */
export function shopPaths(shop) {
  const legacy = !shop.pack;
  const base = legacy ? path.join(ROOT, 'shop') : path.join(ROOT, shop.pack);
  return {
    id: shop.id,
    pack: legacy ? null : base,
    factsFile: legacy ? path.join(ROOT, 'shop/data/facts.json') : path.join(base, 'facts.json'),
    variantsDir: legacy ? path.join(ROOT, 'shop/variants') : path.join(base, 'variants'),
    experimentFile: legacy ? (process.env.EXPERIMENT_FILE || path.join(ROOT, 'shop/data/experiment.json')) : path.join(base, 'runtime/experiment.json'),
    db: legacy ? path.join(ROOT, 'shop/data/events.sqlite') : path.join(base, 'runtime/events.sqlite'),
    localUrl: `http://localhost:${shop.port}`,
    publicUrl: shop.public_url,
  };
}
/** Env for starting the engine for this shop (shop/server.js). */
export function shopEnv(shop) {
  const p = shopPaths(shop);
  return { SHOP_PORT: String(shop.port), PUBLIC_SHOP_URL: shop.public_url, ...(p.pack && { SHOP_PACK: path.relative(ROOT, p.pack) }) };
}
