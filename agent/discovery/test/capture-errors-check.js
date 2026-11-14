// node agent/discovery/test/capture-errors-check.js
// Local only (ports 4625/4626, temp RUNS_DIR and CACHE_DIR, no network): a "competitor" whose home page works but whose
// category, product and cart pages answer HTTP 503 with an empty body. Checks:
//  - capture json `error` is one short human sentence ("… errors for new visitors (HTTP 503) — skipped, the run continues.")
//    and the raw provider/browser text is kept in structure.debug;
//  - after two overload answers in a row the site gets a back-off (logged), instead of being hammered;
//  - action links (?add_to_wishlist=, ?add-to-cart=) on the home page are never requested;
//  - log reasons carry no raw provider text, the raw text is in data.debug.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-errors-'));
process.env.RUNS_DIR = TMP;
process.env.CACHE_DIR = path.join(TMP, 'cache');
process.env.DISCOVERY_BACKOFF_MS = '300';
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

const failures = [];
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures.push(msg); };
const logs = [];
try {
  const dir = path.join(TMP, 'errors');
  fs.mkdirSync(dir, { recursive: true });
  writeJson(dir, 'brief.json', { run_id: 'errors', shop_url: 'http://127.0.0.1:4626', country: 'RO', language: 'ro', category: 'echipament alergare', price_positioning: 'mid', known_competitors: ['http://127.0.0.1:4625'], options: { persona_count: 20, max_revise_rounds: 1 }, created_at: now() });
  writeJson(dir, 'competitors.json', { generated_at: now(), source: 'user', sites: [{ id: 'flaky', url: 'http://127.0.0.1:4625', name: 'Flaky', reason: 'test', kind: 'competitor', approved: true }] });
  writeJson(dir, 'approvals.json', { competitors: { approved: true, by: 'capture-errors-check (plays the user)', at: now(), items: ['flaky'] } });
  const r = await capture(dir, { log: (e) => logs.push(e) });
  for (const e of logs.filter((x) => x.data?.site === 'flaky' || /flaky/.test(x.reason))) console.log(`  [${e.level || 'info'}] ${e.decision}: ${e.reason}`);
  console.log('pages:', JSON.stringify(r.pages.flaky), '\nrequests to the flaky site:', hits.join(' '));
  for (const p of ['category', 'product', 'cart']) {
    const j = readJson(dir, `captures/flaky/${p}.json`);
    console.log(`  ${p}: ${j.status} — ${j.error}\n    debug: ${String(JSON.stringify(j.structure?.debug)).slice(0, 160)}`);
    check(/^The shop's \w+ page (errors for new visitors \(HTTP 503\)|took too long to load|is behind bot protection|could not be read)[^|]* — skipped, the run continues\.$/.test(j.error), `${p}: short human error`);
    check(!/playwright|firecrawl|empty body|\|/i.test(j.error), `${p}: no raw provider text in the owner-facing error`);
    check(Array.isArray(j.structure?.debug?.attempts) && j.structure.debug.attempts.some((a) => /503/.test(`${a.code} ${a.error}`)), `${p}: raw attempt text kept in structure.debug`);
  }
  check(readJson(dir, 'captures/flaky/category.json').error.includes('HTTP 503'), 'the 503 is named in the sentence');
  check(logs.some((e) => e.decision === 'backoff' && e.data?.site === 'flaky'), 'two overload answers in a row -> back-off logged');
  check(!hits.some((u) => /add_to_wishlist|add-to-cart/.test(u)), 'action links (?add_to_wishlist=, ?add-to-cart=) never requested');
  check(hits.some((u) => u.startsWith('/magazin/alergare/pantofi/')), 'the WooCommerce-style /magazin/<cat>/<sub>/<product>/ link was tried as the product');
  check(logs.filter((e) => e.step === 'capture').every((e) => !/HTTP 503 with an empty body|playwright:/.test(e.reason)), 'log reasons carry no raw provider text (it is in data.debug)');
  check(readJson(dir, 'captures/self/home.json').status === 'ok', 'our own shop still captured');
  const v = (await import('node:child_process')).spawnSync('node', ['scripts/validate-run.js', 'errors'], { cwd: path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..'), env: { ...process.env, RUNS_DIR: TMP }, encoding: 'utf8' });
  console.log('validate-run:', v.stdout.trim(), v.stderr.trim());
  check(v.status === 0, 'validate-run passes');
} finally {
  flaky.close();
  await close(ours);
}
console.log(`${failures.length ? `FAILED (${failures.length})` : 'ALL CHECKS PASSED'}  artifacts: ${TMP}`);
process.exit(failures.length ? 1 : 0);
