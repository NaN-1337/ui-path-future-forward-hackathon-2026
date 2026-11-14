// node agent/discovery/test/discover-check.js [--no-blocked-demo] [--keep-shop-fallback]
// End-to-end check of the discovery workstream: discover -> approve (the test plays the user) -> capture
// -> OFFLINE rerun with zero network calls and identical outputs -> validate-run.
// Uses the default CACHE_DIR (so the cache stays warm for the demo) and a temp RUNS_DIR. Ports >= 4600 only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'disc-check-'));
process.env.RUNS_DIR = TMP; // before importing lib/paths.js
await import('../../../lib/env.js');
const { writeJson, readJson, now } = await import('../../../lib/contracts.js');
const { pngInfo } = await import('../png.js');
const { discover, capture, netStats } = await import('../index.js');
const { startBlockedShop, startStaticShop, close } = await import('./fake-servers.js');

const SHOP_PORT = 4610, BLOCKED_PORT = 4611, FALLBACK_PORT = 4612;
const DEMO_BLOCKED = !process.argv.includes('--no-blocked-demo');
const hr = (t) => console.log(`\n=== ${t}`);

// --- count every real outbound request (fetch to non-local hosts); Playwright launches are counted in netStats ---
const net = { fetch: 0, hosts: {} };
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const host = new URL(typeof input === 'string' ? input : input.url ?? String(input)).hostname;
  if (!['localhost', '127.0.0.1'].includes(host)) { net.fetch++; net.hosts[host] = (net.hosts[host] || 0) + 1; }
  return realFetch(input, init);
};
const netSnapshot = () => ({ fetch: net.fetch, firecrawl: netStats.byKind.firecrawl || 0, exa: netStats.byKind.exa || 0, playwright: netStats.byKind.playwright || 0 });
const netReset = () => { net.fetch = 0; net.hosts = {}; netStats.calls = 0; netStats.byKind = {}; };

// --- our shop: the real one if present, else a static stand-in ---
async function startShop() {
  const shopJs = path.join(ROOT, 'shop/server.js');
  if (fs.existsSync(shopJs)) {
    const env = { ...process.env, SHOP_PORT: String(SHOP_PORT), SHOP_DB: path.join(TMP, 'shop.sqlite'), EXPERIMENT_FILE: path.join(TMP, 'exp.json') };
    const child = spawn('node', [shopJs], { env, stdio: 'ignore' });
    for (let i = 0; i < 40; i++) {
      try { if ((await realFetch(`http://127.0.0.1:${SHOP_PORT}/`)).ok) return { url: `http://127.0.0.1:${SHOP_PORT}`, kind: 'shop/server.js', stop: async () => child.kill() }; } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 250));
    }
    child.kill();
    console.log('shop/server.js did not answer; using the static stand-in');
  }
  const s = await startStaticShop(FALLBACK_PORT);
  return { url: `http://127.0.0.1:${FALLBACK_PORT}`, kind: 'static stand-in', stop: () => close(s) };
}

const brief = (runId, shopUrl, known) => ({
  run_id: runId, shop_url: shopUrl, country: 'RO', language: 'ro', category: 'echipament alergare și outdoor', price_positioning: 'mid',
  known_competitors: known, options: { persona_count: 20, max_revise_rounds: 1 }, created_at: '2026-11-13T09:00:00.000Z',
});
const logs = [];
const mkLog = (tag) => (e) => logs.push({ tag, ...e });
const tree = (dir) => { const out = {}; const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out[path.relative(dir, f)] = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); }); walk(dir); return out; };
const validate = (runId) => spawnSync('node', ['scripts/validate-run.js', runId], { cwd: ROOT, env: { ...process.env, RUNS_DIR: TMP }, encoding: 'utf8' });
const printCompetitors = (c) => { console.log(`source=${c.source} generated_at=${c.generated_at}`); for (const s of c.sites) console.log(`  ${s.id.padEnd(22)} ${s.kind.padEnd(10)} ${s.abroad ? `abroad ${String(s.country || '?').padEnd(3)}` : 'domestic  '} score=${s.score}  ${s.url}\n    reason: ${s.reason}`); console.log(`left_out (${(c.left_out || []).length}):`); for (const x of c.left_out || []) console.log(`  ${x.stage.padEnd(9)} ${x.domain.padEnd(30)} ${x.score ?? '-'}  ${x.country || ''}  ${x.why}`); };
const printLogs = (tag) => logs.filter((l) => l.tag === tag).forEach((l) => console.log(`  [${l.level || 'info'}] ${l.step}/${l.decision}: ${l.reason}`));

const failures = [];
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures.push(msg); };

const shop = await startShop();
const blocked = DEMO_BLOCKED ? await startBlockedShop(BLOCKED_PORT) : null;
console.log(`tmp RUNS_DIR=${TMP}\nour shop: ${shop.url} (${shop.kind}); simulated blocked competitor: ${DEMO_BLOCKED ? `http://127.0.0.1:${BLOCKED_PORT}` : 'off'}`);

const known = ['https://www.4camping.ro', 'https://www.trisport.ro', ...(DEMO_BLOCKED ? [`http://127.0.0.1:${BLOCKED_PORT}`] : [])];
const runA = 'disc-check-a', runB = 'disc-check-b';
const dirA = path.join(TMP, runA), dirB = path.join(TMP, runB);
fs.mkdirSync(dirA, { recursive: true });
writeJson(dirA, 'brief.json', brief(runA, shop.url, known));

try {
  // ---------------- ONLINE run ----------------
  hr('1. discover (online; cache-warm calls are free)');
  netReset();
  const comps = await discover(dirA, { log: mkLog('discover-A') });
  printCompetitors(comps);
  console.log('decisions:'); printLogs('discover-A');
  console.log('network during discover:', JSON.stringify(netSnapshot()));
  const nComp = comps.sites.filter((s) => s.kind === 'competitor').length;
  check(comps.sites.length >= 3 && nComp <= 5 && comps.sites.length <= 6, `3-5 competitors + at most one reference (got ${nComp} + ${comps.sites.length - nComp})`);
  check(Array.isArray(comps.left_out) && comps.left_out.every((x) => x.domain && x.why && ['filtered', 'rejected', 'cap'].includes(x.stage)), `left_out recorded (${comps.left_out?.length ?? 0} candidates)`);
  check(comps.sites.filter((s) => s.abroad).length <= 2 || comps.sites.filter((s) => s.abroad === false).length < 3, 'abroad sites take at most 2 of 5 places (unless domestic ran short)');
  check(comps.sites.every((s) => s.reason && s.approved === null), 'every site has a reason and approved=null');
  check(known.every((u) => comps.sites.some((s) => new URL(s.url).host === new URL(u).host)), 'all known_competitors are included');
  check(comps.sites.filter((s) => s.kind === 'reference').length <= 2, 'references capped at 2');

  hr('2. the test plays the user: approve 3 real sites' + (DEMO_BLOCKED ? ' + the simulated blocked one' : ''));
  const real = comps.sites.filter((s) => !s.url.includes('127.0.0.1') && s.kind === 'competitor').slice(0, 3).map((s) => s.id);
  const items = [...real, ...comps.sites.filter((s) => s.url.includes('127.0.0.1')).map((s) => s.id)];
  const approvals = { competitors: { approved: true, by: 'discover-check (plays the user)', at: now(), items } };
  writeJson(dirA, 'approvals.json', approvals);
  console.log('approved:', items.join(', '));

  hr('3. capture (online)');
  netReset();
  const t0 = Date.now();
  const capA = await capture(dirA, { log: mkLog('capture-A') });
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s`, JSON.stringify({ sites: capA.sites, blocked: capA.blocked, partial: capA.partial, pages_ok: capA.pages_ok }));
  console.log('decisions:'); printLogs('capture-A');
  console.log('network during capture:', JSON.stringify(netSnapshot()), JSON.stringify(net.hosts));
  const report = (dir) => {
    console.log('site                   page      status   method      screenshot (w x h, KB)');
    for (const id of capA.sites) for (const p of ['home', 'category', 'product', 'cart']) {
      const j = readJson(dir, `captures/${id}/${p}.json`);
      const png = j.screenshot ? path.join(dir, j.screenshot) : null;
      const info = png ? pngInfo(fs.readFileSync(png)) : null;
      console.log(`${id.padEnd(22)} ${p.padEnd(9)} ${j.status.padEnd(8)} ${j.method.padEnd(11)} ${info ? `${info.width}x${info.height}, ${(fs.statSync(png).size / 1024).toFixed(0)} KB` : `- ${j.error ? `(${j.error.slice(0, 90)})` : ''}`}`);
    }
  };
  report(dirA);
  check(capA.sites[0] === 'self' && capA.sites.length === items.length + 1, 'captured self + every approved site');
  check(readJson(dirA, 'captures/self/home.json').status === 'ok', 'self home captured with Playwright');
  check(capA.pages_ok >= 8, `at least 8 pages captured (got ${capA.pages_ok})`);
  if (DEMO_BLOCKED) check(capA.blocked.some((id) => id.includes('127-0-0-1')), 'simulated blocked site reported in `blocked`, not a crash');
  const tallest = Math.max(...Object.keys(tree(dirA)).filter((f) => f.endsWith('.png')).map((f) => pngInfo(fs.readFileSync(path.join(dirA, f))).height));
  check(tallest <= 6000, `no screenshot taller than 6000px (tallest ${tallest})`);
  const v1 = validate(runA); console.log('validate-run A:', v1.stdout.trim(), v1.stderr.trim());
  check(v1.status === 0, 'validate-run passes (online run)');

  // ---------------- OFFLINE replay ----------------
  hr('4. OFFLINE=1 replay in a fresh run dir, with our shop and the blocked server STOPPED');
  await shop.stop(); if (blocked) await close(blocked);
  await new Promise((r) => setTimeout(r, 500));
  process.env.OFFLINE = '1';
  netReset();
  fs.mkdirSync(dirB, { recursive: true });
  writeJson(dirB, 'brief.json', brief(runB, shop.url, known));
  const compsB = await discover(dirB, { log: mkLog('discover-B') });
  writeJson(dirB, 'approvals.json', approvals);
  const capB = await capture(dirB, { log: mkLog('capture-B') });
  console.log('result:', JSON.stringify({ sites: capB.sites, blocked: capB.blocked, partial: capB.partial, pages_ok: capB.pages_ok }));
  const snap = netSnapshot();
  console.log('network during offline replay:', JSON.stringify(snap), 'non-local fetch hosts:', JSON.stringify(net.hosts));
  check(snap.fetch === 0 && snap.firecrawl === 0 && snap.exa === 0 && snap.playwright === 0, 'ZERO network calls offline (fetch, firecrawl, exa, playwright)');
  check(netStats.calls === 0, 'instrumented counter netStats.calls === 0');

  const tA = tree(dirA), tB = tree(dirB);
  delete tA['brief.json']; delete tB['brief.json']; // differs only by run_id
  const names = [...new Set([...Object.keys(tA), ...Object.keys(tB)])].sort();
  const diff = names.filter((n) => tA[n] !== tB[n]);
  console.log(`compared ${names.length} files (sha256) between run A and offline run B; differing: ${diff.length ? diff.join(', ') : 'none'}`);
  check(diff.length === 0, 'offline replay reproduces every file byte for byte (competitors.json, captures/**.json/png)');
  check(JSON.stringify(capA.pages) === JSON.stringify(capB.pages), 'per-page statuses identical');
  const v2 = validate(runB); console.log('validate-run B:', v2.stdout.trim(), v2.stderr.trim());
  check(v2.status === 0, 'validate-run passes (offline run)');
  void compsB;
} finally {
  await shop.stop().catch(() => {});
  if (blocked) await close(blocked).catch(() => {});
}
console.log(`\n${failures.length ? `FAILED (${failures.length}):\n - ${failures.join('\n - ')}` : 'ALL CHECKS PASSED'}\nartifacts: ${TMP}`);
process.exit(failures.length ? 1 : 0);
