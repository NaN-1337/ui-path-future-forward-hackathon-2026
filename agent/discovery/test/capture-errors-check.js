// node agent/discovery/test/capture-errors-check.js
// Local only (ports 4625/4626, temp RUNS_DIR and CACHE_DIR, no network): a "competitor" whose home page works but whose
// category, product and cart pages answer HTTP 503 with an empty body. Checks:
//  - capture json `error` is one short human sentence ("… errors for new visitors (HTTP 503) — skipped, the run continues.")
//    and the raw provider/browser text is kept in the top-level `debug` string;
//  - after two failed pages the site is given up on (logged, `site_given_up`): the rest of its pages are skipped with a short reason, not waited for;
//  - SPEED: a site whose home page never answers costs one navigation limit (25 s), not minutes: the whole capture run stays under 45 s
//    (sites run in parallel); a site that answers its home page but hangs on every later page is dropped after 2 hangs;
//  - action links (?add_to_wishlist=, ?add-to-cart=) on the home page are never requested;
//  - log reasons carry no raw provider text, the raw text is in data.debug;
//  - RATE LIMITS (run 3, port 4629): a shop answering HTTP 429 is "limiting automated visits right now", not blocking us: capture status
//    failed (never blocked), one human log line, nothing cached (no browser cache entry for a 429), counted toward the 2-failure give-up but
//    said as rate limiting; when the shop stops limiting, the very next run (same cache) captures the pages.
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

  // ---- run 3: a shop that answers HTTP 429 ("too many requests") on its inner pages, then calms down ----
  const limiter = { on: true, hits: [] };
  const limit = http.createServer((req, res) => {
    limiter.hits.push(req.url);
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><html lang="ro"><head><title>Limit Shop</title></head><body><header><a href="/">Limit</a> <a href="/c/alergare">Alergare</a> <a href="/cos">Coș</a></header><main style="min-height:900px"><h1>Echipament alergare</h1>
        <a href="/magazin/alergare/pantofi/pantofi-limit-a/">Pantofi A</a> 199 lei <a href="/magazin/alergare/pantofi/pantofi-limit-b/">Pantofi B</a> 249 lei</main></body></html>`);
    }
    if (limiter.on && req.url !== '/favicon.ico') { res.writeHead(429, { 'retry-after': '30', 'content-type': 'text/plain' }); return res.end('Too Many Requests'); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="ro"><head><title>Pagina ${req.url}</title></head><body><header><a href="/">Limit</a></header><main style="min-height:900px"><h1>${req.url}</h1><p>Pantofi trail 199 lei</p></main></body></html>`);
  });
  await new Promise((r) => limit.listen(4629, '127.0.0.1', r));
  try {
    const dir3 = path.join(TMP, 'errors3');
    fs.mkdirSync(dir3, { recursive: true });
    const setup3 = (d) => {
      writeJson(d, 'brief.json', { run_id: path.basename(d), shop_url: 'http://127.0.0.1:4626', country: 'RO', language: 'ro', category: 'echipament alergare', price_positioning: 'mid', known_competitors: ['http://127.0.0.1:4629'], options: { persona_count: 20, max_revise_rounds: 1 }, created_at: now() });
      writeJson(d, 'competitors.json', { generated_at: now(), source: 'user', sites: [site('limiter', 4629)] });
      writeJson(d, 'approvals.json', { competitors: { approved: true, by: 'capture-errors-check (plays the user)', at: now(), items: ['limiter'] } });
    };
    setup3(dir3);
    const logs3 = [];
    const r3 = await capture(dir3, { log: (e) => logs3.push(e) });
    console.log(`\nrun 3 (inner pages answer 429): pages ${JSON.stringify(r3.pages.limiter)}  requests: ${limiter.hits.join(' ')}`);
    for (const e of logs3.filter((x) => x.data?.site === 'limiter' || /limiter/.test(x.reason))) console.log(`  [${e.level || 'info'}] ${e.decision}: ${e.reason}`);
    const cat = readJson(dir3, 'captures/limiter/category.json');
    const prod = readJson(dir3, 'captures/limiter/product.json');
    const cart3 = readJson(dir3, 'captures/limiter/cart.json');
    console.log(`  category: ${cat.status} — ${cat.error}\n    debug: ${cat.debug}\n  cart: ${cart3.status} — ${cart3.error}`);
    check(cat.status === 'failed' && /127\.0\.0\.1:4629 is limiting automated visits right now — skipped this time, a later run will try again\.$/.test(cat.error), 'category: failed (not "blocked") and said as rate limiting, with the host and "a later run will try again"');
    check(prod.status === 'failed' && prod.error === cat.error, 'product: the same sentence');
    check(typeof cat.debug === 'string' && /slow down|429/.test(cat.debug), 'category: raw text in the top-level debug');
    const gave = logs3.find((e) => e.decision === 'site_given_up' && e.data?.site === 'limiter');
    check(Boolean(gave) && /is limiting automated visits right now — skipped this time, a later run will try again\.$/.test(gave.reason) && gave.data.rate_limited >= 2, 'two 429 pages: the give-up is logged as rate limiting (counted, with its reason), not as a block');
    check(/^Not tried: .* is limiting automated visits right now/.test(cart3.error) && cart3.status === 'failed', 'the cart is skipped with the same reason');
    const cacheBrowser = path.join(process.env.CACHE_DIR, 'browser');
    const cached429 = fs.existsSync(cacheBrowser) ? fs.readdirSync(cacheBrowser).map((f) => JSON.parse(fs.readFileSync(path.join(cacheBrowser, f), 'utf8'))).filter((e) => e.value?.statusCode === 429 || /429/.test(e.value?.error || '')) : [];
    check(cached429.length === 0, `no HTTP 429 outcome was cached (browser cache entries with 429: ${cached429.length})`);
    check(logs3.filter((e) => e.step === 'capture').every((e) => !/blocked|bot protection/i.test(e.reason) || !/limiter/.test(e.reason)), 'nothing about limiter is logged as blocked / bot protection');
    // The shop calms down: the next run (same cache) retries and captures the pages, because nothing was remembered.
    limiter.on = false;
    const dir3b = path.join(TMP, 'errors3b');
    fs.mkdirSync(dir3b, { recursive: true });
    setup3(dir3b);
    const r3b = await capture(dir3b, { log: () => {} });
    console.log(`  later run: pages ${JSON.stringify(r3b.pages.limiter)}`);
    check(readJson(dir3b, 'captures/limiter/category.json').status === 'ok' && readJson(dir3b, 'captures/limiter/product.json').status === 'ok', 'a later run captures the pages that answered 429 before (nothing cached)');
    // A home page that answers 429: skipped with the one human line, status failed.
    limiter.on = true;
    const limitHome = http.createServer((req, res) => { res.writeHead(429, { 'content-type': 'text/plain' }); res.end('Too Many Requests'); });
    await new Promise((r) => limitHome.listen(4630, '127.0.0.1', r));
    try {
      const dir4 = path.join(TMP, 'errors4');
      fs.mkdirSync(dir4, { recursive: true });
      writeJson(dir4, 'brief.json', { run_id: 'errors4', shop_url: 'http://127.0.0.1:4626', country: 'RO', language: 'ro', category: 'echipament alergare', price_positioning: 'mid', known_competitors: ['http://127.0.0.1:4630'], options: { persona_count: 20, max_revise_rounds: 1 }, created_at: now() });
      writeJson(dir4, 'competitors.json', { generated_at: now(), source: 'user', sites: [site('limithome', 4630)] });
      writeJson(dir4, 'approvals.json', { competitors: { approved: true, by: 'capture-errors-check (plays the user)', at: now(), items: ['limithome'] } });
      const logs4 = [];
      const r4 = await capture(dir4, { log: (e) => logs4.push(e) });
      const h = readJson(dir4, 'captures/limithome/home.json');
      console.log(`  429 home: ${h.status} — ${h.error}`);
      for (const e of logs4.filter((x) => x.data?.site === 'limithome')) console.log(`  [${e.level || 'info'}] ${e.decision}: ${e.reason}`);
      check(h.status === 'failed' && /is limiting automated visits right now/.test(h.error) && r4.sites.includes('limithome'), 'home 429: failed + one human sentence');
      check(logs4.some((e) => e.decision === 'skip_rate_limited_site' && /127\.0\.0\.1:4630 is limiting automated visits right now — skipped this time, a later run will try again/.test(e.reason)), 'home 429: the log line says the site is limiting automated visits and a later run will try again');
      check(readJson(dir4, 'captures/limithome/category.json').error.startsWith('Not tried: 127.0.0.1:4630 is limiting'), 'home 429: the other pages carry the same short reason');
    } finally { limitHome.closeAllConnections?.(); limitHome.close(); }
  } finally { limit.closeAllConnections?.(); limit.close(); }
} finally {
  flaky.close();
  for (const srv of [slowHome, slowMid]) { srv.closeAllConnections?.(); srv.close(); }
  await close(ours);
}
console.log(`${failures.length ? `FAILED (${failures.length})` : 'ALL CHECKS PASSED'}  artifacts: ${TMP}`);
process.exit(failures.length ? 1 : 0);
