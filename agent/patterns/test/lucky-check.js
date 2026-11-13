// node agent/patterns/test/lucky-check.js
// Lucky mode ("I'm feeling lucky") check: builds a run from the outdoor fixtures + one inspiration site
// (fixtures/inspiration/captures, a non-niche international shop) + a hand-written research.json
// (fixtures/inspiration/research.json — a TEST FIXTURE, its sources are fictitious example.org links),
// runs the patterns stage with brief.options.lucky = true and prints the ranked table with origin/novelty/research.
// Asserts the lucky rules and prints a fingerprint so an OFFLINE=1 rerun can be compared.
// Env: RUN_ID (default patterns-lucky-check), OFFLINE=1 (cache only; any fetch throws),
//      WITH_HISTORY=1 (also write a synthetic history book for the run's shop into the temp HISTORY_DIR: adopted / lost / dropped / inconclusive ideas).
import '../../../lib/env.js';
// `node --test` (npm test) globs **/test/**/*.js: never spend credits from the test runner.
if (process.env.NODE_TEST_CONTEXT) { console.log('# skipped: run this script directly, not via node --test'); process.exit(0); }

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

let fetchCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (...a) => { fetchCalls++; if (process.env.OFFLINE === '1') throw new Error(`network call in offline mode: ${a[0]}`); return realFetch(...a); };

// Deterministic: an empty history book unless HISTORY_DIR is given (the real ledger would change the ranking run to run).
if (!process.env.HISTORY_DIR) process.env.HISTORY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'patterns-history-'));
const { runDir: runDirFor } = await import('../../../lib/paths.js');
const { writeJson, now } = await import('../../../lib/contracts.js');
const { run } = await import('../index.js');
const { appendHistory } = await import('../../../lib/history.js');
const { shopForBrief } = await import('../../../lib/shops.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, 'fixtures');
const RUN_ID = process.env.RUN_ID || 'patterns-lucky-check';
const dir = runDirFor(RUN_ID);
const offline = process.env.OFFLINE === '1';

// 1. Fresh run dir: niche fixtures + inspiration captures + research fixture.
fs.rmSync(dir, { recursive: true, force: true });
fs.cpSync(path.join(FIX, 'captures'), path.join(dir, 'captures'), { recursive: true });
fs.cpSync(path.join(FIX, 'inspiration/captures'), path.join(dir, 'captures'), { recursive: true });
const research = JSON.parse(fs.readFileSync(path.join(FIX, 'inspiration/research.json'), 'utf8'));
writeJson(dir, 'research.json', research);
const COMPETITORS = [
  { id: 'outdoorshop', url: 'https://outdoorshop.ro/', name: 'Outdoor Shop' },
  { id: 'sportano', url: 'https://sportano.ro/', name: 'Sportano' },
  { id: '4camping', url: 'https://www.4camping.ro/', name: '4camping' },
];
const INSPIRATION = [{ id: 'glossier', url: 'https://www.glossier.com/', name: 'Glossier' }];
writeJson(dir, 'brief.json', { run_id: RUN_ID, shop_url: 'http://localhost:4300', country: 'RO', language: 'ro', category: 'outdoor', price_positioning: 'mid', known_competitors: COMPETITORS.map((s) => s.url), options: { persona_count: 20, offline, max_revise_rounds: 1, lucky: true }, created_at: now() });
writeJson(dir, 'competitors.json', {
  generated_at: now(), source: 'mixed', sites: [
    ...COMPETITORS.map((s) => ({ ...s, reason: 'test fixture: Romanian outdoor/sports shop', kind: 'competitor', approved: true, capture_status: 'ok' })),
    ...INSPIRATION.map((s) => ({ ...s, reason: 'test fixture: international beauty shop outside our niche, often cited for its conversion-focused design', kind: 'inspiration', approved: true, capture_status: 'ok',
      evidence: [{ title: '[TEST FIXTURE] Why this shop is an inspiration (fictitious)', url: 'https://example.org/test-fixture/inspiration-evidence', publisher: 'Test fixture — not a real source', kind: 'article' }] })),
  ],
});
writeJson(dir, 'captures/4camping/cart.json', { site: '4camping', page: 'cart', url: 'https://www.4camping.ro/cos/', captured_at: now(), method: 'playwright', status: 'blocked', error: 'HTTP 403 (synthetic, test)', screenshot: null });
// The test plays the user here; the stage itself never writes approvals.json.
writeJson(dir, 'approvals.json', { competitors: { approved: true, by: 'lucky-check (test user)', at: now(), items: [...COMPETITORS, ...INSPIRATION].map((s) => s.id) } });

if (process.env.WITH_HISTORY === '1') {
  // Synthetic ledger (TEST FIXTURE) for earlier runs on this shop, written the way the runner would.
  const shop = shopForBrief({ shop_url: 'http://localhost:4300' }).id;
  const ev = (run_id, event, extra = {}) => appendHistory(shop, { run_id, event, ...extra });
  ev('hist-1', 'patterns_proposed', { data: { patterns: [['banner@home', 'Free delivery announcement banner'], ['benefits@product', 'Product page service benefits block'], ['popup@home', 'Email signup popup'], ['proof@product', 'Customer reviews on product pages']].map(([key, title]) => ({ key, title })) } });
  ev('hist-1', 'lab_scored', { pattern_key: 'banner@home', variant_id: 'v1', data: { probability: 0.7, decision: 'promote' } });
  ev('hist-1', 'lab_scored', { pattern_key: 'benefits@product', variant_id: 'v2', data: { probability: 0.6, decision: 'promote' } });
  ev('hist-1', 'live_final', { data: { arms: [{ variant_id: 'control', visitors: 120, add_to_cart: 12, rate: 0.1 }, { variant_id: 'v1', visitors: 118, add_to_cart: 17, rate: 0.144 }, { variant_id: 'v2', visitors: 121, add_to_cart: 11, rate: 0.091 }] } });
  ev('hist-1', 'winner', { data: { winner: 'v1', adopt: true } });
  ev('hist-1', 'adopted', { pattern_key: 'banner@home', variant_id: 'v1' });
  ev('hist-2', 'patterns_proposed', { data: { patterns: [{ key: 'popup@home', title: 'Email signup popup' }, { key: 'carousel@product', title: 'Related products carousel' }] } });
  ev('hist-2', 'lab_scored', { pattern_key: 'popup@home', data: { probability: 0.22, decision: 'drop' } });
  ev('hist-2', 'lab_scored', { pattern_key: 'carousel@product', data: { probability: 0.5, decision: 'revise' } });
  console.log(`synthetic history book written for shop ${shop} in ${process.env.HISTORY_DIR}`);
}

// 2. Run the stage.
const t0 = Date.now();
const logs = [];
const out = await run(dir, { offline, log: (e) => logs.push(e) });
const secs = ((Date.now() - t0) / 1000).toFixed(1);

const pad = (s, n) => String(s).padEnd(n);
console.log(`\n== patterns.json (lucky)  run=${RUN_ID}  model=${out.model}  ${secs}s ==`);
console.log(`self_audit.present_types: ${JSON.stringify(out.self_audit.present_types)}`);
console.log(`\n${pad('rank', 5)}${pad('id', 5)}${pad('type', 20)}${pad('page', 9)}${pad('origin', 12)}${pad('freq', 6)}${pad('nov', 6)}${pad('research', 10)}${pad('have', 5)}${pad('facts', 6)}${pad('ev', 4)}${pad('history', 14)}${pad('score', 7)}title`);
for (const p of out.patterns) {
  console.log(`${pad(p.rank, 5)}${pad(p.id, 5)}${pad(p.type, 20)}${pad(p.page, 9)}${pad(p.origin, 12)}${pad(p.frequency.toFixed(2), 6)}${pad(p.novelty.toFixed(2), 6)}${pad(p.research.join(',') || '-', 10)}${pad(p.we_have ? 'yes' : 'no', 5)}${pad(p.needs_facts ? 'YES' : 'no', 6)}${pad(p.evidence.length, 4)}${pad(p.history?.outcome ?? '-', 14)}${pad(p.score.toFixed(3), 7)}${p.title}`);
}
console.log('\nDescriptions of lucky patterns (cross_niche / research):');
for (const p of out.patterns.filter((x) => x.origin !== 'niche')) {
  console.log(`  ${p.id} [${p.origin}] ${p.description}${p.facts_note ? `\n      facts_note: ${p.facts_note}` : ''}`);
  for (const e of p.evidence) console.log(`      ↳ ${e.site}/${e.page} ${e.crop}`);
}
console.log('\nsummary.lucky:', JSON.stringify(out.summary.lucky));
console.log('summary:', JSON.stringify({ cost_usd: out.summary.cost_usd, calls: out.summary.calls, frequency_sites: out.summary.frequency_sites, errors: out.summary.errors.length, text_sources: out.summary.text_sources, text_error: out.summary.text_error }));
for (const l of logs) console.log(`log: ${l.decision}: ${l.reason}`);

// 3. Lucky rules.
const fails = [];
const check = (ok, msg) => { if (!ok) fails.push(msg); console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); };
console.log('\nchecks:');
const P = out.patterns;
const finding = new Map(research.findings.map((f) => [f.id, f]));
check(P.every((p) => ['niche', 'cross_niche', 'research'].includes(p.origin) && typeof p.novelty === 'number' && Array.isArray(p.research)), 'every pattern has origin, novelty and research');
check(!out.summary.frequency_sites.includes('glossier'), 'inspiration site does not count towards frequency');
check(P.filter((p) => p.origin === 'cross_niche').every((p) => p.frequency === 0 && p.novelty === 1 && p.evidence.length && p.evidence.every((e) => e.site === 'glossier')), 'cross_niche patterns: frequency 0, novelty 1, evidence only from the inspiration site');
check(P.filter((p) => p.origin === 'niche').every((p) => p.evidence.some((e) => e.site !== 'glossier')), 'niche patterns: shown by at least one niche site');
check(P.filter((p) => p.origin === 'research').every((p) => p.evidence.length === 0 && p.research.length > 0), 'research patterns: no screenshot evidence, cite findings');
check(P.every((p) => p.research.every((id) => finding.get(id)?.pattern_type === p.type && finding.get(id).pages.includes(p.page))), 'research ids match pattern type and page');
const lastEvidence = Math.max(...P.filter((p) => p.evidence.length).map((p) => p.rank));
check(P.filter((p) => p.origin === 'research' && !p.research.some((id) => finding.get(id).strength === 'strong')).every((p) => p.rank > lastEvidence), 'non-strong research-only patterns rank below every pattern with screenshot evidence');
check(P.filter((p) => p.origin !== 'niche').every((p) => /competitor/i.test(p.description)), 'cross_niche/research descriptions say what is new for the niche');
check(!P.some((p) => /glossier|sportano|4camping|outdoorshop/i.test(`${p.title} ${p.description}`)), 'no brand or shop names in titles/descriptions');
check(out.summary.errors.length === 0, 'no extraction errors');
check(P.every((p) => p.history && p.history.key === `${p.type}@${p.page}`), 'every pattern has history for its type@page key');
if (process.env.WITH_HISTORY === '1') {
  const H = Object.fromEntries(P.map((p) => [p.history.key, p]));
  check(H['banner@home'].history.outcome === 'adopted' && H['banner@home'].we_have && H['banner@home'].rank > P.length - 3, 'adopted idea counts as we_have and sinks to the bottom');
  check(H['benefits@product'].history.outcome === 'lost_live' && H['popup@home'].history.outcome === 'dropped', 'lost_live and dropped outcomes attached');
  check(P.filter((p) => p.history.outcome === 'new').length > 0, 'never-tried ideas are marked new');
}
check(P.every((p) => p.evidence.every((e) => fs.existsSync(path.join(dir, e.crop)))), 'every evidence crop exists');

// 4. Fingerprint for the offline-identical check (generated_at excluded).
const h = crypto.createHash('sha256');
const pj = JSON.parse(fs.readFileSync(path.join(dir, 'patterns.json'), 'utf8'));
delete pj.generated_at;
h.update(JSON.stringify(pj));
for (const f of fs.readdirSync(path.join(dir, 'patterns/evidence')).sort()) h.update(f).update(fs.readFileSync(path.join(dir, 'patterns/evidence', f)));
console.log(`\nfingerprint(patterns.json minus generated_at + evidence PNGs): ${h.digest('hex').slice(0, 16)}`);
console.log(`stage cost this run (from cache records): $${out.summary.cost_usd}   fetch calls this process: ${fetchCalls}   offline=${offline}`);
console.log(`validate: node scripts/validate-run.js ${RUN_ID}`);
process.exit(fails.length ? 1 : 0);
