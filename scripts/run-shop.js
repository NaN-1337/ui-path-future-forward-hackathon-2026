// Start the shop engine for one registered shop: node scripts/run-shop.js <shop_id>
// Sets SHOP_PORT / SHOP_PACK / PUBLIC_SHOP_URL from shops/registry.json (contracts/SHOP-PACKS.md).
import '../lib/env.js';
import { getShop, shopEnv } from '../lib/shops.js';
const shop = getShop(process.argv[2] || 'poteca');
const env = shopEnv(shop);
for (const k of ['SHOP_DB', 'EXPERIMENT_FILE', 'SHOP_VARIANTS_DIR']) if (env.SHOP_PACK) delete process.env[k]; // pack defaults live in the pack
Object.assign(process.env, env);
await import('../shop/server.js');
