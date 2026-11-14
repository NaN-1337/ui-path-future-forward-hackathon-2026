// node agent/discovery/test/wide-check.js
// Wider discovery + configurable captures, end to end for Poteca (https://shop.bdycot.com):
// brief.options { max_competitors: 7, competitors_abroad: true, capture: { per_type: { product: 2 } } }
// -> discover: domestic + abroad pools, left_out[] -> the test plays the user: approve 2 domestic + up to 2 abroad
// -> capture (home, category, product, product-2, cart for self and each site)
// -> OFFLINE=1 replay in a fresh run dir: zero network, byte-identical files -> validate-run on both.
// Temp RUNS_DIR, default CACHE_DIR (keeps the cache warm). No local servers are started.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wide-check-'));
process.env.RUNS_DIR = TMP; // before importing lib/paths.js
await import('../../../lib/env.js');
const { writeJson, readJson, now } = await import('../../../lib/contracts.js');
const { discover, capture, netStats } = await import('../index.js');
const { captureOptions, captureSlots } = await import('../capture.js');
const { abroadQuota } = await import('../discover.js');
const { isNonProductPath } = await import('../links.js');

const SHOP_URL = 'https://shop.bdycot.com';
const KNOWN = ['https://www.4camping.ro', 'https://www.trisport.ro'];
const OPTIONS = { persona_count: 20, max_revise_rounds: 1, max_competitors: 7, competitors_abroad: true, capture: { per_type: { product: 2 } } };
const hr = (t) => console.log(`\n=== ${t}`);

const net = { fetch: 0, hosts: {} };
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const host = new URL(typeof input === 'string' ? input : input.url ?? String(input)).hostname;
  net.fetch++; net.hosts[host] = (net.hosts[host] || 0) + 1;
  return realFetch(input, init);
};
const netSnapshot = () => ({ fetch: net.fetch, firecrawl: netStats.byKind.firecrawl || 0, exa: netStats.byKind.exa || 0, playwright: netStats.byKind.playwright || 0 });
const netReset = () => { net.fetch = 0; net.hosts = {}; netStats.calls = 0; netStats.byKind = {}; };

const brief = (runId) => ({
  run_id: runId, shop_url: SHOP_URL, country: 'RO', language: 'ro', category: 'echipament alergare și outdoor', price_positioning: 'mid',
  known_competitors: KNOWN, options: OPTIONS, created_at: '2026-11-14T09:00:00.000Z',
});
const logs = [];
const mkLog = (tag) => (e) => logs.push({ tag, ...e });
const printLogs = (tag, filter = () => true) => logs.filter((l) => l.tag === tag && filter(l)).forEach((l) => console.log(`  [${l.level || 'info'}] ${l.step}/${l.decision}: ${l.reason}`));
const tree = (dir) => { const out = {}; const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out[path.relative(dir, f)] = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); }); walk(dir); return out; };
const validate = (runId) => spawnSync('node', ['scripts/validate-run.js', runId], { cwd: ROOT, env: { ...process.env, RUNS_DIR: TMP }, encoding: 'utf8' });
const failures = [];
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures.push(msg); };
const cut = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

function printCompetitors(c) {
  console.log(`source=${c.source}  ${c.sites.length} sites proposed`);
  console.log('  id                         kind        pool      country score  url');
  for (const s of c.sites) console.log(`  ${s.id.padEnd(26)} ${s.kind.padEnd(11)} ${(s.abroad ? 'abroad' : 'domestic').padEnd(9)} ${String(s.country || '').padEnd(7)} ${String(s.score ?? '-').padEnd(6)} ${s.url}\n    reason: ${cut(s.reason, 160)}`);
  console.log(`left_out (${(c.left_out || []).length}):`);
  console.log('  stage     domain                         score country why');
  for (const x of c.left_out || []) console.log(`  ${x.stage.padEnd(9)} ${cut(x.domain, 30).padEnd(30)} ${String(x.score ?? '-').padEnd(5)} ${String(x.country || '').padEnd(7)} ${cut(x.why, 150)}`);
}

const runA = 'wide-check-a', runB = 'wide-check-b';
const dirA = path.join(TMP, runA), dirB = path.join(TMP, runB);
fs.mkdirSync(dirA, { recursive: true });
writeJson(dirA, 'brief.json', brief(runA));
console.log(`tmp RUNS_DIR=${TMP}\nshop: ${SHOP_URL} (Poteca); known: ${KNOWN.join(', ')}; options: ${JSON.stringify(OPTIONS)}`);

// ---------------- ONLINE run ----------------
hr('1. discover (max_competitors 7, abroad on)');
netReset();
const comps = await discover(dirA, { log: mkLog('discover-A') });
printCompetitors(comps);
console.log('decisions:'); printLogs('discover-A');
console.log('network during discover:', JSON.stringify(netSnapshot()), JSON.stringify(net.hosts));
const compSites = comps.sites.filter((s) => s.kind === 'competitor');
const abroad = compSites.filter((s) => s.abroad);
const domestic = compSites.filter((s) => !s.abroad);
check(compSites.length <= 7 && compSites.length >= 3, `3-7 competitors (got ${compSites.length}; references extra: ${comps.sites.length - compSites.length})`);
check(KNOWN.every((u) => comps.sites.some((s) => new URL(s.url).host === new URL(u).host)), 'known competitors included');
check(compSites.every((s) => typeof s.abroad === 'boolean'), 'every competitor carries its pool (abroad true/false)');
check(abroad.every((s) => s.country && s.country !== 'RO'), `abroad sites tagged with a non-RO country (${abroad.map((s) => `${s.id}:${s.country}`).join(', ') || 'none'})`);
check(abroad.length <= abroadQuota(7) || domestic.length < 7 - abroadQuota(7), `abroad take at most ${abroadQuota(7)} of 7 unless domestic ran short (${abroad.length} abroad, ${domestic.length} domestic)`);
check(Array.isArray(comps.left_out) && comps.left_out.length > 0 && comps.left_out.every((x) => x.domain && x.url && x.why && ['filtered', 'rejected', 'cap'].includes(x.stage)), `left_out lists every candidate not proposed (${comps.left_out?.length ?? 0})`);
const proposed = new Set(comps.sites.map((s) => new URL(s.url).hostname.replace(/^www\./, '')));
check(comps.left_out.every((x) => !proposed.has(x.domain)), 'no proposed site is also in left_out');
const parts = logs.find((l) => l.tag === 'discover-A' && l.decision === 'candidates_ready')?.data?.score_parts;
console.log('score components (candidates_ready log entry):');
for (const [h, p] of Object.entries(parts || {})) console.log(`  ${h.padEnd(30)} ${JSON.stringify(p)}`);

hr('2. the test plays the user: approve 2 domestic + up to 2 abroad competitors');
const items = [...domestic.slice(0, 2), ...abroad.slice(0, 2)].map((s) => s.id);
const approvals = { competitors: { approved: true, by: 'wide-check (plays the user)', at: now(), items } };
writeJson(dirA, 'approvals.json', approvals);
console.log('approved:', items.join(', '));

hr('3. capture (online): every page type, 2 product pages per site');
netReset();
const t0 = Date.now();
const capA = await capture(dirA, { log: mkLog('capture-A') });
const captureSecs = (Date.now() - t0) / 1000;
console.log(`done in ${captureSecs.toFixed(1)}s`, JSON.stringify({ sites: capA.sites, blocked: capA.blocked, partial: capA.partial, pages_ok: capA.pages_ok }));
console.log(`CAPTURE WALL TIME ${captureSecs.toFixed(1)} s (per site, in parallel: ${JSON.stringify(capA.seconds)})`);
console.log('decisions (warnings and site summaries):'); printLogs('capture-A', (l) => l.level === 'warn' || l.level === 'error' || /^site_/.test(l.decision) || l.decision === 'fewer_pages');
console.log('network during capture:', JSON.stringify(netSnapshot()));
const slots = captureSlots(captureOptions(brief(runA)));
const report = (dir) => {
  console.log('site                       file        index status   method      url / error');
  for (const id of capA.sites) for (const s of slots) {
    const j = readJson(dir, `captures/${id}/${s.key}.json`, null);
    if (!j) { console.log(`${id.padEnd(26)} ${s.key.padEnd(11)} (missing)`); continue; }
    console.log(`${id.padEnd(26)} ${s.key.padEnd(11)} ${String(j.index ?? '').padEnd(5)} ${j.status.padEnd(8)} ${j.method.padEnd(11)} ${j.status === 'ok' ? cut(j.url, 70) : ''}${j.error ? ` (${cut(j.error, 110)})` : ''}`);
  }
};
report(dirA);
check(capA.sites[0] === 'self' && capA.sites.length === items.length + 1, 'captured self + every approved site');
check(capA.sites.every((id) => slots.every((s) => fs.existsSync(path.join(dirA, `captures/${id}/${s.key}.json`)))), 'every slot (incl. product-2) has a record for every site');
const p2 = capA.sites.map((id) => readJson(dirA, `captures/${id}/product-2.json`, null)).filter((j) => j?.status === 'ok');
check(p2.length >= 2 && p2.every((j) => j.index === 2 && j.screenshot.endsWith('/product-2.png')), `product-2 captured with index 2 on ${p2.length} site(s)`);
const productUrls = capA.sites.flatMap((id) => ['product', 'product-2'].map((k) => readJson(dirA, `captures/${id}/${k}.json`, null)).filter((j) => j?.status === 'ok').map((j) => j.url));
check(productUrls.length > 0 && productUrls.every((u) => !isNonProductPath(u)), `no product page is a blog / guide / article path (${productUrls.length} checked; i-run.com: ${productUrls.filter((u) => /i-run/.test(u)).map((u) => new URL(u).pathname.split('/').pop()).join(', ')})`);
check(capA.sites.every((id) => { const a = readJson(dirA, `captures/${id}/product.json`, null); const b = readJson(dirA, `captures/${id}/product-2.json`, null); return !(a?.status === 'ok' && b?.status === 'ok') || a.url !== b.url; }), 'product and product-2 are different pages');
check(readJson(dirA, 'captures/self/product-2.json', null)?.status === 'ok', 'our own shop follows the same settings (self product-2 ok)');
const v1 = validate(runA); console.log('validate-run A:', v1.stdout.trim(), v1.stderr.trim());
check(v1.status === 0, 'validate-run passes (online run)');

// ---------------- OFFLINE replay ----------------
hr('4. OFFLINE=1 replay in a fresh run dir');
process.env.OFFLINE = '1';
netReset();
fs.mkdirSync(dirB, { recursive: true });
writeJson(dirB, 'brief.json', brief(runB));
await discover(dirB, { log: mkLog('discover-B') });
writeJson(dirB, 'approvals.json', approvals);
const capB = await capture(dirB, { log: mkLog('capture-B') });
const snap = netSnapshot();
console.log('network during offline replay:', JSON.stringify(snap), 'fetch hosts:', JSON.stringify(net.hosts));
check(snap.fetch === 0 && snap.firecrawl === 0 && snap.exa === 0 && snap.playwright === 0, 'ZERO network calls offline (fetch incl. OpenRouter, firecrawl, exa, playwright)');
const tA = tree(dirA), tB = tree(dirB);
delete tA['brief.json']; delete tB['brief.json']; // differs only by run_id
const names = [...new Set([...Object.keys(tA), ...Object.keys(tB)])].sort();
const diff = names.filter((n) => tA[n] !== tB[n]);
console.log(`compared ${names.length} files (sha256) between run A and offline run B; differing: ${diff.length ? diff.join(', ') : 'none'}`);
check(diff.length === 0, 'offline replay reproduces every file byte for byte (competitors.json incl. left_out, captures/** incl. product-2)');
check(JSON.stringify(capA.pages) === JSON.stringify(capB.pages), 'per-page statuses identical');
const v2 = validate(runB); console.log('validate-run B:', v2.stdout.trim(), v2.stderr.trim());
check(v2.status === 0, 'validate-run passes (offline run)');

console.log(`\n${failures.length ? `FAILED (${failures.length}):\n - ${failures.join('\n - ')}` : 'ALL CHECKS PASSED'}\nartifacts: ${TMP}`);
process.exit(failures.length ? 1 : 0);
