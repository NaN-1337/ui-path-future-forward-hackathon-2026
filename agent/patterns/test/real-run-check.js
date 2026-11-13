// node agent/patterns/test/real-run-check.js <source run dir> [--keep] [--lucky-off]
// --lucky-off: brief.options.lucky=false in the copy (research.json and inspiration sites stay on disk and must be ignored).
// Runs the patterns stage on a copy of a real run (e.g. a lucky-mode discovery output). The source is never written:
// its brief/competitors/approvals/research/captures are copied into a temp RUNS_DIR (patterns output is not copied).
// History book: empty temp HISTORY_DIR unless HISTORY_DIR is set. OFFLINE=1 replays from cache (any fetch throws).
// Prints the ranked table with origin/novelty/research/history, a fingerprint, and validates every contract file.
import '../../../lib/env.js';
if (process.env.NODE_TEST_CONTEXT) { console.log('# skipped: run this script directly, not via node --test'); process.exit(0); }

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const [src, ...flags] = process.argv.slice(2);
if (!src || !fs.existsSync(path.join(src, 'brief.json'))) { console.error('usage: real-run-check.js <run dir with brief.json> [--keep]'); process.exit(2); }
let fetchCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (...a) => { fetchCalls++; if (process.env.OFFLINE === '1') throw new Error(`network call in offline mode: ${a[0]}`); return realFetch(...a); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'patterns-real-'));
process.env.RUNS_DIR = path.join(tmp, 'runs');
if (!process.env.HISTORY_DIR) process.env.HISTORY_DIR = path.join(tmp, 'history');

const { readJson, validate, schemaFor } = await import('../../../lib/contracts.js');
const { run } = await import('../index.js');
const runId = path.basename(src);
const dir = path.join(process.env.RUNS_DIR, runId);
fs.mkdirSync(dir, { recursive: true });
for (const f of ['brief.json', 'competitors.json', 'approvals.json', 'research.json', 'captures']) {
  if (fs.existsSync(path.join(src, f))) fs.cpSync(path.join(src, f), path.join(dir, f), { recursive: true });
}
if (flags.includes('--lucky-off')) { // stale research.json + approved inspiration sites stay in the copy; the stage must ignore them
  const b = JSON.parse(fs.readFileSync(path.join(dir, 'brief.json'), 'utf8'));
  b.options = { ...b.options, lucky: false };
  fs.writeFileSync(path.join(dir, 'brief.json'), JSON.stringify(b, null, 2));
}
const brief = readJson(dir, 'brief.json');
const comps = readJson(dir, 'competitors.json');
const kind = Object.fromEntries(comps.sites.map((s) => [s.id, s.kind]));
console.log(`source ${src} (read-only) -> ${dir}\nlucky=${brief.options?.lucky === true}  research.json=${fs.existsSync(path.join(dir, 'research.json'))}  approved=${(readJson(dir, 'approvals.json', {}).competitors?.items || []).map((id) => `${id}(${kind[id]})`).join(', ')}`);

const t0 = Date.now();
const logs = [];
const out = await run(dir, { offline: process.env.OFFLINE === '1', log: (e) => logs.push(e) });
const pad = (s, n) => String(s).padEnd(n);
console.log(`\n== ${runId}  ${((Date.now() - t0) / 1000).toFixed(1)}s  model=${out.model}`);
console.log(`self_audit: ${out.self_audit.notes}`);
console.log(`\n${pad('rank', 5)}${pad('type', 20)}${pad('page', 9)}${pad('origin', 12)}${pad('freq', 6)}${pad('nov', 6)}${pad('research', 12)}${pad('have', 5)}${pad('facts', 6)}${pad('ev', 4)}${pad('history', 14)}${pad('score', 7)}title`);
for (const p of out.patterns) console.log(`${pad(p.rank, 5)}${pad(p.type, 20)}${pad(p.page, 9)}${pad(p.origin ?? '-', 12)}${pad(p.frequency.toFixed(2), 6)}${pad(p.novelty?.toFixed(2) ?? '-', 6)}${pad(p.research?.join(',') || '-', 12)}${pad(p.we_have ? 'yes' : 'no', 5)}${pad(p.needs_facts ? 'YES' : 'no', 6)}${pad(p.evidence.length, 4)}${pad(p.history?.outcome ?? '-', 14)}${pad(p.score.toFixed(3), 7)}${p.title}`);
console.log('\nNew for the niche / research-only:');
for (const p of out.patterns.filter((x) => x.origin && x.origin !== 'niche')) console.log(`  #${p.rank} [${p.origin}] ${p.description}  (evidence: ${p.evidence.map((e) => `${e.site}/${e.page}`).join(', ') || 'none'})`);
const { pages, ...rest } = out.summary;
console.log(`\nsummary: ${JSON.stringify({ ...rest, pages: pages.length, text_sources: [...new Set(rest.text_sources)] })}`);
for (const l of logs) console.log(`log: ${l.decision}: ${l.reason}`);

// Checks + validation of every contract file in the copy.
const fails = [];
const check = (ok, msg) => { if (!ok) fails.push(msg); console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); };
console.log('\nchecks:');
const P = out.patterns;
check(!out.summary.frequency_sites.some((id) => kind[id] !== 'competitor'), 'frequency counts competitor sites only');
if (brief.options?.lucky === true) {
  check(P.every((p) => p.origin && typeof p.novelty === 'number' && Array.isArray(p.research)), 'lucky: every pattern has origin/novelty/research');
  check(P.filter((p) => p.origin === 'cross_niche').every((p) => p.frequency === 0 && p.evidence.every((e) => kind[e.site] === 'inspiration')), 'cross_niche evidence comes from inspiration sites only');
  check(P.filter((p) => p.origin === 'research').every((p) => !p.evidence.length && p.research.length), 'research-only patterns cite findings, no screenshots');
  check(P.filter((p) => p.origin !== 'niche').every((p) => /competitor/i.test(p.description)), 'cross_niche/research descriptions say what is new for the niche');
} else {
  check(P.every((p) => p.origin === undefined && p.research === undefined), 'lucky off: no origin/novelty/research fields (research.json ignored)');
  check(P.every((p) => p.evidence.every((e) => kind[e.site] !== 'inspiration')), 'lucky off: inspiration sites ignored');
  check(!out.summary.lucky, 'lucky off: no lucky summary');
}
const names = comps.sites.flatMap((s) => [s.name, s.id.split('-')[0]]).filter((n) => n && n.length > 3);
check(!P.some((p) => names.some((n) => `${p.title} ${p.description}`.toLowerCase().includes(n.toLowerCase()))), 'no site names in titles/descriptions');
let bad = 0, n = 0;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
  const f = path.join(d, e.name);
  if (e.isDirectory()) return walk(f);
  const s = schemaFor(path.relative(dir, f).split(path.sep).join('/'));
  if (!s) return;
  n++; try { validate(s, JSON.parse(fs.readFileSync(f, 'utf8'))); } catch (err) { bad++; console.log(`invalid ${f}: ${err.message}`); }
});
walk(dir);
check(!bad, `contract files valid (${n - bad}/${n})`);

const h = crypto.createHash('sha256');
const pj = JSON.parse(fs.readFileSync(path.join(dir, 'patterns.json'), 'utf8'));
delete pj.generated_at;
h.update(JSON.stringify(pj));
for (const f of fs.readdirSync(path.join(dir, 'patterns/evidence')).sort()) h.update(f).update(fs.readFileSync(path.join(dir, 'patterns/evidence', f)));
console.log(`\nfingerprint: ${h.digest('hex').slice(0, 16)}   cost from cache records: $${out.summary.cost_usd}   fetch calls: ${fetchCalls}   offline=${process.env.OFFLINE === '1'}`);
if (flags.includes('--keep')) console.log(`kept: ${dir}`); else fs.rmSync(tmp, { recursive: true, force: true });
process.exit(fails.length ? 1 : 0);
