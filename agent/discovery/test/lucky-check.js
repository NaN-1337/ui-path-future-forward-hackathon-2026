// node agent/discovery/test/lucky-check.js
// Lucky mode ("I'm feeling lucky") end to end for Poteca (https://shop.bdycot.com):
// discover with brief.options.lucky=true -> competitors incl. inspiration sites (+ evidence) and research.json
// -> the test plays the user: approve 2 competitors + 2 inspiration sites -> capture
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-check-'));
process.env.RUNS_DIR = TMP; // before importing lib/paths.js
await import('../../../lib/env.js');
const { writeJson, readJson, now } = await import('../../../lib/contracts.js');
const { discover, capture, netStats } = await import('../index.js');

const SHOP_URL = 'https://shop.bdycot.com';
const KNOWN = ['https://www.4camping.ro', 'https://www.trisport.ro'];
const hr = (t) => console.log(`\n=== ${t}`);

// Count every real outbound fetch (Exa, Firecrawl, OpenRouter); Playwright launches are counted in netStats.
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
  known_competitors: KNOWN, options: { persona_count: 20, max_revise_rounds: 1, lucky: true }, created_at: '2026-11-13T09:00:00.000Z',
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
  console.log(`source=${c.source}  ${c.sites.length} sites`);
  for (const s of c.sites) {
    console.log(`  ${s.id.padEnd(26)} ${s.kind.padEnd(11)} ${s.country ? `${s.country.padEnd(3)}` : '   '}${s.score !== undefined ? `score=${s.score} ` : ''} ${s.url}\n    reason: ${s.reason}`);
    for (const e of s.evidence || []) console.log(`    evidence [${e.kind}] ${e.publisher}${e.year ? ` ${e.year}` : ''} — ${e.url}\n      "${cut(e.quote || '(no quote)', 160)}"`);
  }
}
function printResearch(r) {
  console.log(`${r.findings.length} findings from ${new Set(r.findings.flatMap((f) => f.sources.map((s) => s.url))).size} sources (${(r.queries || []).length} queries)`);
  console.log('id   type                 strength  pages                  practice');
  for (const f of r.findings) {
    console.log(`${f.id.padEnd(4)} ${f.pattern_type.padEnd(20)} ${f.strength.padEnd(9)} ${f.pages.join('/').padEnd(22)} ${f.practice}`);
    console.log(`     claim: ${f.claim}`);
    for (const s of f.sources) console.log(`     source [${s.kind}] ${s.publisher}${s.year ? ` ${s.year}` : ''} — ${s.url}`);
  }
}

const runA = 'lucky-check-a', runB = 'lucky-check-b';
const dirA = path.join(TMP, runA), dirB = path.join(TMP, runB);
fs.mkdirSync(dirA, { recursive: true });
writeJson(dirA, 'brief.json', brief(runA));
console.log(`tmp RUNS_DIR=${TMP}\nshop: ${SHOP_URL} (Poteca); known competitors: ${KNOWN.join(', ')}; lucky=true`);

// ---------------- ONLINE run ----------------
hr('1. discover with lucky=true (online; cache-warm calls are free)');
netReset();
const comps = await discover(dirA, { log: mkLog('discover-A') });
printCompetitors(comps);
console.log('decisions:'); printLogs('discover-A');
console.log('network during discover:', JSON.stringify(netSnapshot()), JSON.stringify(net.hosts));
const insp = comps.sites.filter((s) => s.kind === 'inspiration');
const niche = comps.sites.filter((s) => s.kind !== 'inspiration');
check(niche.length >= 3 && niche.length <= 5, `normal discovery unchanged: 3-5 competitor/reference sites (got ${niche.length})`);
check(KNOWN.every((u) => niche.some((s) => new URL(s.url).host === new URL(u).host)), 'known competitors included');
check(insp.length >= 1 && insp.length <= 3, `1-3 inspiration sites (got ${insp.length})`);
check(insp.every((s) => s.approved === null && s.reason && s.country && s.evidence?.length), 'every inspiration site has reason, country, evidence and approved=null');
check(insp.every((s) => s.evidence.some((e) => !['dataset'].includes(e.kind))), 'every inspiration site has a conversion/UX source (not traffic alone)');

hr('2. research.json');
const research = readJson(dirA, 'research.json');
printResearch(research);
check(research.findings.length >= 6 && research.findings.length <= 12, `6-12 findings (got ${research.findings.length})`);
// Every cited URL must be a page this run actually read: compare with the URLs logged by research_read / performance lookups.
const readUrls = new Set(logs.filter((l) => l.tag === 'discover-A' && l.decision === 'research_read').flatMap((l) => l.data?.read || []));
const citedResearch = research.findings.flatMap((f) => f.sources.map((s) => s.url));
check(citedResearch.every((u) => readUrls.has(u)), `every research source URL was fetched in this run (${citedResearch.length} citations, ${readUrls.size} pages read)`);
check(research.findings.every((f) => f.sources.every((s) => !s.quote || s.quote.length <= 300)), 'quotes are at most 300 characters');

hr('3. the test plays the user: approve 2 competitors + 2 inspiration sites');
const items = [...niche.filter((s) => s.kind === 'competitor').slice(0, 2).map((s) => s.id), ...insp.slice(0, 2).map((s) => s.id)];
const approvals = { competitors: { approved: true, by: 'lucky-check (plays the user)', at: now(), items } };
writeJson(dirA, 'approvals.json', approvals);
console.log('approved:', items.join(', '));

hr('4. capture (online)');
netReset();
const t0 = Date.now();
const capA = await capture(dirA, { log: mkLog('capture-A') });
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s`, JSON.stringify({ sites: capA.sites, blocked: capA.blocked, partial: capA.partial, pages_ok: capA.pages_ok }));
console.log('decisions (warnings and site summaries):'); printLogs('capture-A', (l) => l.level === 'warn' || l.level === 'error' || /^site_/.test(l.decision));
console.log('network during capture:', JSON.stringify(netSnapshot()));
const report = (dir) => {
  console.log('site                       kind         page      status   method      notes');
  const kinds = Object.fromEntries(readJson(dir, 'competitors.json').sites.map((s) => [s.id, s.kind]));
  for (const id of capA.sites) for (const p of ['home', 'category', 'product', 'cart']) {
    const j = readJson(dir, `captures/${id}/${p}.json`);
    console.log(`${id.padEnd(26)} ${(kinds[id] || 'self').padEnd(12)} ${p.padEnd(9)} ${j.status.padEnd(8)} ${j.method.padEnd(11)} ${j.status === 'ok' ? cut(j.url, 70) : ''}${j.error ? ` (${cut(j.error, 150)})` : ''}`);
  }
};
report(dirA);
check(capA.sites[0] === 'self' && capA.sites.length === items.length + 1, 'captured self + every approved site');
for (const s of insp.slice(0, 2)) {
  const recs = ['home', 'category', 'product', 'cart'].map((p) => readJson(dirA, `captures/${s.id}/${p}.json`));
  check(recs.some((r) => r.status === 'ok') || recs.every((r) => /international site/.test(r.error || '')), `${s.id}: captured, or every failure clearly marked as an international-site issue`);
}
const v1 = validate(runA); console.log('validate-run A:', v1.stdout.trim(), v1.stderr.trim());
check(v1.status === 0, 'validate-run passes (online run, includes research.json)');

// ---------------- OFFLINE replay ----------------
hr('5. OFFLINE=1 replay in a fresh run dir');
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
check(diff.length === 0, 'offline replay reproduces every file byte for byte (competitors.json, research.json, captures/**)');
check(JSON.stringify(capA.pages) === JSON.stringify(capB.pages), 'per-page statuses identical');
const v2 = validate(runB); console.log('validate-run B:', v2.stdout.trim(), v2.stderr.trim());
check(v2.status === 0, 'validate-run passes (offline run)');

console.log(`\n${failures.length ? `FAILED (${failures.length}):\n - ${failures.join('\n - ')}` : 'ALL CHECKS PASSED'}\nartifacts: ${TMP}`);
process.exit(failures.length ? 1 : 0);
