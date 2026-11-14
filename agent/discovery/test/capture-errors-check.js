// node agent/discovery/test/capture-errors-check.js
// Local only (ports 4625/4626, temp RUNS_DIR and CACHE_DIR, no network): a "competitor" whose home page works but whose
// category, product and cart pages answer HTTP 503 with an empty body. Checks:
//  - capture json `error` is one short human sentence ("… errors for new visitors (HTTP 503) — skipped, the run continues.")
//    and the raw provider/browser text is kept in the top-level `debug` string;
//  - after two failed pages the site is given up on (logged, `site_given_up`): the rest of its pages are skipped with a short reason, not waited for;
//  - SPEED: a site whose home page never answers costs one navigation limit (25 s), not minutes: the whole capture run stays under 45 s
//    (sites run in parallel); a site that answers its home page but hangs on every later page is dropped after 2 hangs;
//  - action links (?add_to_wishlist=, ?add-to-cart=) on the home page are never requested;
//  - log reasons carry no raw provider text, the raw text is in data.debug.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-errors-'));
process.env.RUNS_DIR = TMP;
process.env.CACHE_DIR = path.join(TMP, 'cache');
process.env.FIRECRAWL_API_KEY = ''; // local servers go straight to the browser anyway
await import('../../../lib/env.js');
const { writeJson, readJson, now } = await import('../../../lib/contracts.js');
const { capture } = await import('../index.js');
const { startStaticShop, close } = await import('./fake-servers.js');

const hits = [];
const flaky = http.createServer((req, res) => {
  hits.push(req.url);
  if (req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html lang="ro"><head><title>Flaky Shop</title></head><body><header><a href="/">Flaky</a> <a href="/c/alergare">Alergare</a> <a href="/cos">Coș</a></header>
      <main style="min-height:900px"><h1>Echipament alergare</h1>
      <a href="/magazin/alergare/pantofi/pantofi-trail-flaky-x/">Pantofi trail Flaky X</a> 299 lei <a href="/?add_to_wishlist=11">♡</a> <a href="/?add-to-cart=11">Adaugă în coș</a>
      <a href="/magazin/alergare/pantofi/pantofi-road-flaky-y/">Pantofi road Flaky Y</a> 259 lei <a href="/?add_to_wishlist=12">♡</a></main></body></html>`);
  }
  res.writeHead(503); // overloaded: empty body
  res.end();
});
await new Promise((r) => flaky.listen(4625, '127.0.0.1', r));
const ours = await startStaticShop(4626);
// A shop that accepts the connection and never answers (the slow competitor that used to add minutes to a run).
const slowHits = [];
const hang = (port, home) => new Promise((r) => {
  const srv = http.createServer((req, res) => {
    slowHits.push(`${port}${req.url}`);
    if (home && req.url === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(home); }
    // never answers
  });
  srv.listen(port, '127.0.0.1', () => r(srv));
});
const slowHome = await hang(4627);
const slowMid = await hang(4628, `<!doctype html><html lang="ro"><head><title>Slow Shop</title></head><body><header><a href="/c/alergare">Alergare</a> <a href="/cos">Coș</a></header><main style="min-height:900px"><h1>Echipament alergare</h1>
  <a href="/magazin/alergare/pantofi/pantofi-slow-a/">Pantofi A</a> 199 lei <a href="/magazin/alergare/pantofi/pantofi-slow-b/">Pantofi B</a> 249 lei</main></body></html>`);

const failures = [];
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures.push(msg); };
const logs = [];
const SKIP_RE = /^Not tried: \d pages of this site already failed .* — skipped, the run continues\.$/;
try {
  const dir = path.join(TMP, 'errors');
  fs.mkdirSync(dir, { recursive: true });
  const site = (id, port) => ({ id, url: `http://127.0.0.1:${port}`, name: id, reason: 'test', kind: 'competitor', approved: true });
  writeJson(dir, 'brief.json', { run_id: 'errors', shop_url: 'http://127.0.0.1:4626', country: 'RO', language: 'ro', category: 'echipament alergare', price_positioning: 'mid', known_competitors: ['http://127.0.0.1:4625'], options: { persona_count: 20, max_revise_rounds: 1 }, created_at: now() });
  writeJson(dir, 'competitors.json', { generated_at: now(), source: 'user', sites: [site('flaky', 4625), site('slowhome', 4627)] });
  writeJson(dir, 'approvals.json', { competitors: { approved: true, by: 'capture-errors-check (plays the user)', at: now(), items: ['flaky', 'slowhome'] } });

  // ---- run 1: a flaky shop (503 on every inner page) and a shop whose home page never answers, default 25 s navigation limit ----
  const t0 = Date.now();
  const r = await capture(dir, { log: (e) => logs.push(e) });
  const secs = (Date.now() - t0) / 1000;
  for (const e of logs.filter((x) => ['flaky', 'slowhome'].includes(x.data?.site) || /flaky|slowhome/.test(x.reason))) console.log(`  [${e.level || 'info'}] ${e.decision}: ${e.reason}`);
  console.log('pages:', JSON.stringify(r.pages), `\nrequests to the flaky site: ${hits.join(' ')}\ncapture wall time: ${secs.toFixed(1)} s (per site: ${JSON.stringify(r.seconds)})`);
  for (const p of ['category', 'product']) {
    const j = readJson(dir, `captures/flaky/${p}.json`);
    console.log(`  ${p}: ${j.status} — ${j.error}\n    debug: ${String(j.debug).slice(0, 160)}`);
    check(/^The shop's \w+ page (errors for new visitors \(HTTP 503\)|took too long to load|is behind bot protection|could not be read)[^|]* — skipped, the run continues\.$/.test(j.error), `${p}: short human error`);
    check(!/playwright|firecrawl|empty body|\|/i.test(j.error), `${p}: no raw provider text in the owner-facing error`);
    check(typeof j.debug === 'string' && /503/.test(j.debug) && !j.structure?.debug, `${p}: raw attempt text kept in the top-level debug string`);
  }
  check(readJson(dir, 'captures/flaky/category.json').error.includes('HTTP 503'), 'the 503 is named in the sentence');
  const cartJ = readJson(dir, 'captures/flaky/cart.json');
  console.log(`  cart: ${cartJ.status} — ${cartJ.error}`);
  check(SKIP_RE.test(cartJ.error), 'after 2 failed pages the cart is skipped with a short "Not tried" reason');
  check(!hits.some((u) => /^\/(cart|cos|bag|basket)/.test(u)), 'the cart URLs of the given-up site were never requested');
  check(logs.some((e) => e.decision === 'site_given_up' && e.data?.site === 'flaky'), 'two failed pages -> site_given_up logged');
  check(!hits.some((u) => /add_to_wishlist|add-to-cart/.test(u)), 'action links (?add_to_wishlist=, ?add-to-cart=) never requested');
  check(hits.some((u) => u.startsWith('/magazin/alergare/pantofi/')), 'the WooCommerce-style /magazin/<cat>/<sub>/<product>/ link was tried as the product');
  check(logs.filter((e) => e.step === 'capture').every((e) => !/HTTP 503 with an empty body|playwright:/.test(e.reason)), 'log reasons carry no raw provider text (it is in data.debug)');
  check(readJson(dir, 'captures/self/home.json').status === 'ok', 'our own shop still captured');
  // the slow shop
  const sh = readJson(dir, 'captures/slowhome/home.json');
  console.log(`  slowhome home: ${sh.status} — ${sh.error}`);
  check(sh.status === 'failed' && /took too long to load/.test(sh.error), 'slowhome: home page "took too long to load" (one navigation limit, no retry chain)');
  for (const p of ['category', 'product', 'cart']) check(readJson(dir, `captures/slowhome/${p}.json`).status === 'failed' && /home page|other pages were skipped/i.test(readJson(dir, `captures/slowhome/${p}.json`).error), `slowhome/${p}: skipped with a short reason (the home page failed)`);
  check(slowHits.filter((u) => u.startsWith('4627')).length === 1, `slowhome received exactly one request (${slowHits.filter((u) => u.startsWith('4627')).join(' ')})`);
  check(secs <= 45, `whole capture run (self + flaky + a site that never answers) took ${secs.toFixed(1)} s <= 45 s`);
  check((r.seconds.slowhome ?? 99) <= 40 && r.seconds.slowhome >= 20, `per-site wall time is reported (slowhome ${r.seconds.slowhome} s)`);
  check(logs.some((e) => e.decision === 'site_failed' || /pages captured in [\d.]+ s/.test(e.reason)), 'site summary lines carry their wall time');
  const v = (await import('node:child_process')).spawnSync('node', ['scripts/validate-run.js', 'errors'], { cwd: path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..'), env: { ...process.env, RUNS_DIR: TMP }, encoding: 'utf8' });
  console.log('validate-run:', v.stdout.trim(), v.stderr.trim());
  check(v.status === 0, 'validate-run passes');

  // ---- run 2: the home page answers, every later page hangs (navigation limit lowered to 2 s to keep the test short) ----
  process.env.DISCOVERY_NAV_TIMEOUT_MS = '2000';
  const dir2 = path.join(TMP, 'errors2');
  fs.mkdirSync(dir2, { recursive: true });
  writeJson(dir2, 'brief.json', { run_id: 'errors2', shop_url: 'http://127.0.0.1:4626', country: 'RO', language: 'ro', category: 'echipament alergare', price_positioning: 'mid', known_competitors: ['http://127.0.0.1:4628'], options: { persona_count: 20, max_revise_rounds: 1 }, created_at: now() });
  writeJson(dir2, 'competitors.json', { generated_at: now(), source: 'user', sites: [site('slowmid', 4628)] });
  writeJson(dir2, 'approvals.json', { competitors: { approved: true, by: 'capture-errors-check (plays the user)', at: now(), items: ['slowmid'] } });
  slowHits.length = 0;
  const logs2 = [];
  const t1 = Date.now();
  const r2 = await capture(dir2, { log: (e) => logs2.push(e) });
  const secs2 = (Date.now() - t1) / 1000;
  console.log(`\nrun 2 (home ok, later pages hang): pages ${JSON.stringify(r2.pages.slowmid)}  ${secs2.toFixed(1)} s\nrequests: ${slowHits.join(' ')}`);
  for (const e of logs2.filter((x) => x.data?.site === 'slowmid')) console.log(`  [${e.level || 'info'}] ${e.decision}: ${e.reason}`);
  check(readJson(dir2, 'captures/slowmid/home.json').status === 'ok', 'slowmid: home page captured');
  check(logs2.some((e) => e.decision === 'site_given_up' && e.data?.site === 'slowmid'), 'slowmid: given up after 2 hanging pages');
  check(SKIP_RE.test(readJson(dir2, 'captures/slowmid/cart.json').error), 'slowmid: cart skipped with the short reason');
  check(slowHits.filter((u) => u.startsWith('4628/') && u !== '4628/').length === 2, `slowmid: exactly 2 inner pages were tried (${slowHits.filter((u) => u !== '4628/').join(' ')})`);
  check(secs2 < 20, `slowmid: ${secs2.toFixed(1)} s (2 pages x 2 s limit, not 25 s each)`);
  delete process.env.DISCOVERY_NAV_TIMEOUT_MS;
} finally {
  flaky.close();
  for (const srv of [slowHome, slowMid]) { srv.closeAllConnections?.(); srv.close(); }
  await close(ours);
}
console.log(`${failures.length ? `FAILED (${failures.length})` : 'ALL CHECKS PASSED'}  artifacts: ${TMP}`);
process.exit(failures.length ? 1 : 0);
