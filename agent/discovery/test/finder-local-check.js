// node agent/discovery/test/finder-local-check.js
// The page finder's browser navigation on a local fixture shop (ports 4640/4641, temp RUNS_DIR and CACHE_DIR, no network, no LLM):
//  - the cart has no link anywhere: only a header button that opens a cart drawer -> found by clicking it (found_by navigation, drawer);
//  - the category page renders its product grid with JavaScript (the static HTML has no product links, like forit.ro)
//    -> the product is found by clicking the first product card in a browser;
//  - action links (?add_to_wishlist=) and the blind cart probes (/cart, /cos) are never requested once the finder found the cart;
//  - OFFLINE=1 replay: zero network, byte-identical capture files; validate-run passes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'finder-local-'));
process.env.RUNS_DIR = TMP;
process.env.CACHE_DIR = path.join(TMP, 'cache');
process.env.FIRECRAWL_API_KEY = '';
process.env.DISCOVERY_FINDER_LLM = '0';
await import('../../../lib/env.js');
const { writeJson, readJson, now } = await import('../../../lib/contracts.js');
const { capture, netStats } = await import('../index.js');
const { startStaticShop, close } = await import('./fake-servers.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const hits = [];
const IMG = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22200%22 height=%22200%22%3E%3Crect width=%22200%22 height=%22200%22 fill=%22%23ccd%22/%3E%3C/svg%3E';
const shell = (title, body) => `<!doctype html><html lang="ro"><head><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;font-family:sans-serif} header{display:flex;gap:16px;align-items:center;padding:12px 24px;background:#123;color:#fff} header a{color:#fff}
.header-cart{margin-left:auto;background:none;border:0;color:#fff;font-size:20px;cursor:pointer} .cart-drawer{position:fixed;top:0;right:0;width:360px;height:100vh;background:#fff;box-shadow:0 0 30px #0006;padding:24px;display:none;z-index:50}
.cart-drawer.open{display:block} main{padding:24px;min-height:1200px} .grid{display:grid;grid-template-columns:repeat(3,220px);gap:16px} .card{border:1px solid #ddd;padding:8px}</style></head><body>
<header><a href="/">Volt Fixture</a><nav><a href="/telefoane/">Telefoane</a> <a href="/despre-noi/">Despre noi</a></nav>
<button class="header-cart" aria-label="Coș" onclick="document.querySelector('.cart-drawer').classList.add('open')"><svg class="icon-cart" width="20" height="20"><rect width="20" height="20" fill="#fff"/></svg> 0</button></header>
<aside class="cart-drawer"><h3>Coșul meu</h3><p>Coșul tău este gol.</p><p>Subtotal 0 lei</p><a href="#" onclick="return false">Finalizează comanda</a></aside>
<main>${body}</main><footer><a href="/termeni/">Termeni</a></footer></body></html>`;
const PRODUCTS = [['telefon-volt-x-12345', 'Telefon Volt X 128GB', '1.299'], ['casti-volt-y-12346', 'Căști Volt Y', '349'], ['boxa-volt-z-12347', 'Boxă Volt Z', '199']];
const shop = http.createServer((req, res) => {
  hits.push(req.url);
  const u = new URL(req.url, 'http://x');
  const send = (code, html) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); };
  if (u.pathname === '/') return send(200, shell('Volt Fixture — electronice', `<h1>Electronice și gadgeturi</h1><p>${'Cele mai bune gadgeturi. '.repeat(40)}</p><a href="/?add_to_wishlist=7">♡</a>`));
  if (u.pathname === '/telefoane/') return send(200, shell('Telefoane — Volt Fixture', `<h1>Telefoane</h1><div class="grid" id="grid">Se încarcă…</div>
<script>setTimeout(() => { document.getElementById('grid').innerHTML = ${JSON.stringify(PRODUCTS.map(([slug, name, price]) => `<div class="card"><a href="/${slug}.html"><img src="${IMG}" alt="${name}" width="200" height="200"></a><a href="/${slug}.html">${name}</a><div class="price">${price},00 lei</div><button>Adaugă în coș</button></div>`).join(''))}; }, 300);</script>`));
  const p = PRODUCTS.find(([slug]) => u.pathname === `/${slug}.html`);
  if (p) return send(200, shell(`${p[1]} — Volt Fixture`, `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":${JSON.stringify(p[1])},"offers":{"@type":"Offer","price":"${p[2]}","priceCurrency":"RON"}}</script><h1>${p[1]}</h1><img src="${IMG}" alt=""><p class="price">${p[2]},00 lei</p><button id="add-to-cart">Adaugă în coș</button>`));
  send(404, shell('Pagina nu există', '<h1>404</h1>'));
});
await new Promise((r) => shop.listen(4640, '127.0.0.1', r));
const ours = await startStaticShop(4641);

const failures = [];
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures.push(msg); };
const tree = (dir) => { const out = {}; const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out[path.relative(dir, f)] = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); }); walk(dir); return out; };
const setup = (runId) => {
  const dir = path.join(TMP, runId);
  fs.mkdirSync(dir, { recursive: true });
  writeJson(dir, 'brief.json', { run_id: runId, shop_url: 'http://127.0.0.1:4641', country: 'RO', language: 'ro', category: 'electronice și gadgeturi (telefoane, audio, casă smart)', price_positioning: 'mid', known_competitors: ['http://127.0.0.1:4640'], options: { persona_count: 20, max_revise_rounds: 1 }, created_at: '2026-11-14T09:00:00.000Z' });
  writeJson(dir, 'competitors.json', { generated_at: '2026-11-14T09:00:00.000Z', source: 'user', sites: [{ id: 'volt-fixture', url: 'http://127.0.0.1:4640', name: 'volt fixture', reason: 'finder check', kind: 'competitor', approved: true }] });
  writeJson(dir, 'approvals.json', { competitors: { approved: true, by: 'finder-local-check (plays the user)', at: '2026-11-14T09:00:00.000Z', items: ['volt-fixture'] } });
  return dir;
};
try {
  const dirA = setup('finder-a');
  const logs = [];
  const t0 = Date.now();
  const r = await capture(dirA, { log: (e) => logs.push(e) });
  console.log(`capture: ${((Date.now() - t0) / 1000).toFixed(1)} s  pages ${JSON.stringify(r.pages['volt-fixture'])}`);
  for (const e of logs.filter((x) => x.data?.site === 'volt-fixture' || /volt-fixture/.test(x.reason))) console.log(`  [${e.level || 'info'}] ${e.decision}: ${e.reason}`);
  console.log(`requests to the fixture: ${hits.join(' ')}`);
  const j = (p) => readJson(dirA, `captures/volt-fixture/${p}.json`);
  for (const p of ['home', 'category', 'product', 'cart']) console.log(`  ${p.padEnd(8)} ${j(p).status} ${j(p).method} ${j(p).url}${j(p).note ? `\n           note: ${j(p).note}` : ''}${j(p).error ? `\n           error: ${j(p).error}` : ''}`);
  check(j('category').status === 'ok' && j('category').url.endsWith('/telefoane/'), 'category: /telefoane/ by the heuristics (no finder note)');
  check(!/Found by/.test(j('category').note || ''), 'heuristic pages carry no "Found by" note');
  check(j('product').status === 'ok' && /\/telefon-volt-x-12345\.html$/.test(j('product').url), 'product: the local browser renders the JS grid, so the heuristics find the first card');
  // The product click-through itself (what the finder does when a capture shows no product links, e.g. forit.ro through Firecrawl)
  const browser = await import('../browser.js');
  const nav = await browser.capture('http://127.0.0.1:4640/telefoane/', { click: 'product', navTimeout: 12000 });
  console.log(`  click product: ${nav.status} ${nav.finalUrl} clicked=${JSON.stringify(nav.clicked)} validation=${JSON.stringify(nav.validation)}`);
  check(nav.status === 'ok' && nav.clicked?.navigated && /\/telefon-volt-x-12345\.html$/.test(nav.finalUrl) && nav.validation?.product === true, 'click product: first card of the JS grid -> its product page, validated as a product (JSON-LD)');
  const none = await browser.capture('http://127.0.0.1:4640/', { click: 'product', navTimeout: 12000 });
  check(none.status === 'failed' && none.nothing_to_click, `click product on a page without cards: nothing to click (${none.error})`);
  check(j('cart').status === 'ok' && j('cart').url === 'http://127.0.0.1:4640', 'cart: captured on the home page (the drawer)');
  check(/^Found by navigation \(confidence 0\.85, page check passed\): clicked the cart icon on the home page\. The cart opened as a drawer/.test(j('cart').note || ''), 'cart note: found by navigation, drawer');
  // found_by / confidence / validated are top-level fields on every captured page (heuristic pages too; validated null = no check ran)
  const fields = (p) => `${j(p).found_by}/${j(p).confidence}/${j(p).validated}`;
  console.log(`  found_by/confidence/validated: ${['home', 'category', 'product', 'cart'].map((p) => `${p}=${fields(p)}`).join('  ')}`);
  check(j('home').found_by === 'heuristic' && j('home').confidence === 1 && j('home').validated === null, 'home: found_by heuristic, confidence 1, validated null');
  check(j('category').found_by === 'heuristic' && j('category').confidence >= 0.4 && j('category').validated === null, 'category (link heuristic): found_by heuristic, its confidence, validated null (no check ran)');
  check(j('product').found_by === 'heuristic' && j('product').confidence > 0 && [true, null].includes(j('product').validated), 'product (link heuristic): found_by heuristic, validated = the cheap probe (true / null)');
  check(j('cart').found_by === 'navigation' && j('cart').confidence === 0.85 && j('cart').validated === true, 'cart (finder, drawer): found_by navigation, confidence 0.85, validated true');
  for (const f of ['home', 'category', 'product', 'cart']) check(['heuristic', 'jsonld', 'sitemap', 'map', 'llm', 'navigation'].includes(j(f).found_by) && typeof j(f).confidence === 'number' && (typeof j(f).validated === 'boolean' || j(f).validated === null), `${f}: found_by / confidence / validated present and valid`);
  const png = fs.readFileSync(path.join(dirA, 'captures/volt-fixture/cart.png'));
  check(png.readUInt32BE(20) === 900, `cart drawer screenshot is the viewport (${png.readUInt32BE(16)}x${png.readUInt32BE(20)})`);
  check(logs.some((e) => e.decision === 'page_found' && e.data?.page === 'cart' && /found its cart by clicking the cart icon/.test(e.reason)), 'one human log line for the cart ("… found its cart by clicking the cart icon …")');
  check(!hits.some((u) => /add_to_wishlist|add-to-cart/.test(u)), 'action links never requested');
  check(!hits.some((u) => /^\/(cart|cos|cos-de-cumparaturi|basket|bag)\b/.test(u)), 'no blind cart probes once the finder found the cart');
  check(r.seconds['volt-fixture'] < 60, `site wall time ${r.seconds['volt-fixture']} s`);
  const v = spawnSync('node', ['scripts/validate-run.js', 'finder-a'], { cwd: ROOT, env: { ...process.env, RUNS_DIR: TMP }, encoding: 'utf8' });
  console.log('validate-run:', v.stdout.trim(), v.stderr.trim());
  check(v.status === 0, 'validate-run passes');

  // ---- OFFLINE replay from the same cache: zero network, identical files
  process.env.OFFLINE = '1';
  netStats.calls = 0; netStats.byKind = {};
  const before = hits.length;
  const dirB = setup('finder-b');
  await capture(dirB, { log: () => {} });
  await (await import('../browser.js')).capture('http://127.0.0.1:4640/telefoane/', { click: 'product', navTimeout: 12000 }); // cached too
  delete process.env.OFFLINE;
  const tA = tree(path.join(dirA, 'captures')), tB = tree(path.join(dirB, 'captures'));
  const names = [...new Set([...Object.keys(tA), ...Object.keys(tB)])].filter((n) => !n.startsWith('self/')); // our shop is re-captured live by design
  const diff = names.filter((n) => tA[n] !== tB[n]);
  console.log(`offline: network ${JSON.stringify(netStats.byKind)}, fixture requests ${hits.length - before}; compared ${names.length} files, differing: ${diff.join(', ') || 'none'}`);
  check(netStats.calls === 0 && hits.length === before, 'offline replay: zero network (no fetch, no browser, no fixture request)');
  check(diff.length === 0, 'offline replay: identical capture files for the competitor');
} finally {
  shop.closeAllConnections?.(); shop.close();
  await close(ours);
}
console.log(`${failures.length ? `FAILED (${failures.length})` : 'ALL CHECKS PASSED'}  artifacts: ${TMP}`);
process.exit(failures.length ? 1 : 0);
