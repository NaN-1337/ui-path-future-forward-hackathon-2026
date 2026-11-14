// node agent/discovery/test/beauty-recapture.js
// Regression check for run lumina-j35q: beautycosmetics.ro (WooCommerce) product + cart in a temp run.
// Before the fix, product capture followed ?add_to_wishlist= links and failed; this captures only product and cart
// (home and category are fetched quietly for their links), politely, and prints what was picked and why.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'beauty-recap-'));
process.env.RUNS_DIR = TMP;
await import('../../../lib/env.js');
const { writeJson, readJson, now } = await import('../../../lib/contracts.js');
const { capture, netStats } = await import('../index.js');
const dir = path.join(TMP, 'beauty');
fs.mkdirSync(dir, { recursive: true });
writeJson(dir, 'brief.json', { run_id: 'beauty', shop_url: 'https://shop.bdycot.com', country: 'RO', language: 'ro', category: 'cosmetice', price_positioning: 'mid', known_competitors: ['https://www.beautycosmetics.ro'], options: { persona_count: 20, max_revise_rounds: 1, capture: { pages: ['product', 'cart'] } }, created_at: now() });
writeJson(dir, 'competitors.json', { generated_at: now(), source: 'user', sites: [{ id: 'beautycosmetics-ro', url: 'https://www.beautycosmetics.ro', name: 'beautycosmetics.ro', reason: 'regression check', kind: 'competitor', approved: true }] });
writeJson(dir, 'approvals.json', { competitors: { approved: true, by: 'beauty-recapture (plays the user)', at: now(), items: ['beautycosmetics-ro'] } });
const logs = [];
const r = await capture(dir, { log: (e) => logs.push(e) });
for (const e of logs) console.log(`[${e.level || 'info'}] ${e.decision}: ${e.reason.slice(0, 300)}`);
console.log(JSON.stringify(r.pages));
for (const id of r.sites) for (const p of ['product', 'cart']) { const j = readJson(dir, `captures/${id}/${p}.json`, null); console.log(id.padEnd(20), p.padEnd(8), j?.status, j?.method, j?.url, j?.error ? `(${j.error.slice(0, 160)})` : ''); }
console.log('network:', JSON.stringify(netStats.byKind), 'artifacts:', TMP);
const p = readJson(dir, 'captures/beautycosmetics-ro/product.json', null);
const ok = p?.status === 'ok' && !/[?&](add[-_]to|wishlist)/.test(p.url);
console.log(ok ? 'PASS  beautycosmetics.ro product captured from a real product URL' : 'FAIL  beautycosmetics.ro product not captured');
process.exit(ok ? 0 : 1);
