// node agent/lab/gen-pools.js [shop_id ...] [--count 100] [--dry]
// Pre-generates per-shop persona pools (agent/lab/personas/<shop_id>.json) from each registry shop's default brief — the same
// defaults the console's shop picker puts into a run (shop.json brief.category, country, language, price_positioning), so a
// run started from the console hashes to the same inputs and reuses the pool at zero cost. Poteca keeps its fixed pool.
// All calls are cached: rerunning (or OFFLINE=1) replays.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from '../../lib/env.js';
import { listShops } from '../../lib/shops.js';
import { resolvePool, poolInputs, inputsHash, poolSummary } from './pools.js';

/** Same mapping as console/lib/shop-directory.js briefDefaultsFor (Poteca: its fixed pool, the brief does not matter). */
export function defaultBrief(shop) {
  if (!shop.pack) return { shop_id: shop.id, shop_url: shop.public_url, category: 'echipament alergare și outdoor', country: 'RO', language: 'ro', price_positioning: 'mid' };
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, shop.pack, 'shop.json'), 'utf8'));
  return {
    shop_id: shop.id, shop_url: shop.public_url,
    category: String(s.brief?.category || shop.vertical || ''), country: String(s.country || 'RO'), language: String(s.language || 'ro'),
    price_positioning: ['budget', 'mid', 'premium'].includes(s.price_positioning) ? s.price_positioning : 'mid',
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const count = args.includes('--count') ? Number(args[args.indexOf('--count') + 1]) : 100;
  const ids = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--count');
  const shops = listShops().filter((s) => !ids.length || ids.includes(s.id));
  let total = 0;
  const results = await Promise.all(shops.map(async (shop) => {
    const brief = defaultBrief(shop);
    if (args.includes('--dry')) return console.log(shop.id, shop.pack ? inputsHash(poolInputs(brief, shop)) : 'legacy');
    const t0 = Date.now();
    try {
      const r = await resolvePool(brief, count);
      total += r.cost_usd;
      console.log(`${shop.id}: ${r.status}, ${r.pool.personas.length} personas, hash ${r.pool.inputs_hash}, $${r.cost_usd.toFixed(4)}, ${((Date.now() - t0) / 1000).toFixed(0)}s — ${poolSummary(r, count)}`);
      return r;
    } catch (e) { console.log(`${shop.id}: FAILED ${e.message}`); return null; }
  }));
  if (!args.includes('--dry')) console.log(`total generation cost $${total.toFixed(4)} (${results.filter(Boolean).length}/${shops.length} shops)`);
}
