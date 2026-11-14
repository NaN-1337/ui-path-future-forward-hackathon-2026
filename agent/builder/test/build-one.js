// node agent/builder/test/build-one.js [--keep]
// End-to-end check of the builder in a temp run (RUNS_DIR) and a temp install target (SHOP_VARIANTS_DIR):
//   1. p1 (benefits strip, buildable)          -> verified, real screenshot
//   2. p2 (review stars, needs_facts)          -> blocked_needs_facts, nothing built
//   3. p1 again with a test hook that breaks attempt 1 (invisible overlay) -> attempt 1 fails smoke,
//      attempt 2 gets the failure output in its prompt and passes
//   3b. p1 with a test hook that adds a phone-only CSS rule to attempt 1 -> attempt 1 passes build/smoke/
//      visibility but fails the 390x844 mobile check; attempt 2 gets the mobile failure in its prompt
//   design: every verified variant passed the fifth check (design lint + vision review, score >= 7) with a
//      close-up artifact; any natural design failure must have its fixes in the next attempt's prompt and the
//      previous render attached; the design review is never run on an attempt whose core checks failed
//   cost fields: attempts[].cost_usd/model and top-level cost_usd (= sum, design reviews included) on every record
//   4. the same builds again with OFFLINE=1, no API key and no OpenCode binary -> identical result from cache
//   5. control pages byte-identical before/after; repo shop/ untouched; scripts/validate-run.js passes
// Paid calls happen only on a cold cache (OpenCode builds + design reviews, ~$1-2 on a top model); reruns are free.
import '../../../lib/env.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ROOT } from '../../../lib/env.js';
import { designScore, DESIGN_WARNING_PREFIX } from '../messages.js';

const SELF = fileURLToPath(import.meta.url);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const treeHash = (dir, skip = () => false) => {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const f = path.join(d, e.name); const r = path.relative(dir, f);
    if (skip(r)) continue;
    if (e.isDirectory()) walk(f); else out.push(`${r}:${sha(fs.readFileSync(f))}`);
  } };
  if (fs.existsSync(dir)) walk(dir);
  return { hash: sha(out.join('\n')), files: out.length };
};

const PATTERNS = {
  generated_at: '2026-11-13T20:00:00.000Z', model: 'test-fixture',
  self_audit: { present_types: ['carousel'], notes: 'fixture for agent/builder/test/build-one.js' },
  patterns: [
    { id: 'p1', type: 'benefits', page: 'home', title: 'Benefits strip under the header', description: 'A slim row of three short shop benefits (free shipping threshold, easy returns, delivery time) with small line icons, shown right under the header on every page.', evidence: [{ site: 'acme-outdoor', page: 'home', crop: 'patterns/evidence/p1-acme-outdoor-home.png' }], frequency: 0.67, we_have: false, build_cost: 1, visibility: 3, score: 0.81, rank: 1, needs_facts: false, selected: true },
    { id: 'p2', type: 'proof', page: 'product', title: 'Review stars next to the price', description: 'Star rating with the number of customer reviews right under the product price.', evidence: [{ site: 'trailhub', page: 'product', crop: 'patterns/evidence/p2-trailhub-product.png' }], frequency: 1, we_have: false, build_cost: 1, visibility: 3, score: 0.77, rank: 2, needs_facts: true, facts_note: 'needs real review counts and ratings; facts.json has none', selected: true },
  ],
};
const JOBS = [
  { patternId: 'p1', variantId: 'v-p1-benefits' },
  { patternId: 'p2', variantId: 'v-p2-proof' },
  { patternId: 'p1', variantId: 'v-p1-forced', testHooks: { breakAttempt: 1, kind: 'overlay' } },
  { patternId: 'p1', variantId: 'v-p1-mobile', testHooks: { breakAttempt: 1, kind: 'mobile-overflow' } },
  { patternId: 'p1', variantId: 'v-p1-benefits', revision: 1, feedback: ['The strip is so pale I barely noticed it.', 'The icons are tiny; I could not tell what they mean.'] },
];

// ---- child phase: run the builds in this process's env, print a JSON summary on the last line ----
if (process.argv[2] === '--phase') {
  const [, , , runDirArg, installDir] = process.argv;
  const { build, buildCost } = await import('../index.js');
  const { now } = await import('../../../lib/contracts.js');
  fs.mkdirSync(runDirArg, { recursive: true });
  fs.writeFileSync(path.join(runDirArg, 'brief.json'), JSON.stringify({ run_id: path.basename(runDirArg), shop_url: 'http://localhost:3000', country: 'RO', language: 'ro', category: 'running shoes', price_positioning: 'mid', known_competitors: [], options: { persona_count: 20, offline: process.env.OFFLINE === '1', max_revise_rounds: 1 }, created_at: now() }, null, 2));
  fs.writeFileSync(path.join(runDirArg, 'patterns.json'), JSON.stringify(PATTERNS, null, 2));
  const out = [];
  for (const j of JOBS) {
    const t0 = Date.now();
    const v = await build(runDirArg, { patternId: j.patternId, variantId: j.variantId, revision: j.revision || 0, feedback: j.feedback || [] }, { testHooks: j.testHooks });
    out.push({ job: j.variantId, secs: Math.round((Date.now() - t0) / 100) / 10, cost: buildCost(v), variant: v, installed: treeHash(path.join(installDir, j.variantId)) });
  }
  console.log('\n' + JSON.stringify(out));
  process.exit(0);
}

// ---- main ----
const keep = process.argv.includes('--keep');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-test-'));
const RUNS = path.join(tmp, 'runs');
const SCRATCH_TMP = path.join(tmp, 'tmp'); // children's os.tmpdir(): builder scratch dirs land here
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };
const repoShopSkip = (r) => /^data\/.*\.sqlite/.test(r) || r === 'data/experiment.json' || r.startsWith('test/');

async function controlPages(variantsDir) {
  const { startShop } = await import('../shop-server.js');
  const { pagePaths } = await import('../check-browser.js');
  const shop = await startShop({ variantsDir, workDir: fs.mkdtempSync(path.join(tmp, 'ctl-')) });
  try {
    const out = {};
    for (const [name, p] of Object.entries(pagePaths())) {
      const r = await fetch(`${shop.url}${p}?variant=control`, { headers: { cookie: 'ab_vid=00000000-0000-4000-8000-000000000000' } });
      out[name] = (await r.text()).split(shop.url).join('');
    }
    return out;
  } finally { await shop.stop(); }
}
function phase(name, env) {
  const runDir = path.join(RUNS, name);
  const installDir = path.join(tmp, `installed-${name}`);
  fs.mkdirSync(installDir, { recursive: true });
  fs.mkdirSync(SCRATCH_TMP, { recursive: true });
  const out = execFileSync(process.execPath, [SELF, '--phase', runDir, installDir], { env: { ...process.env, RUNS_DIR: RUNS, SHOP_VARIANTS_DIR: installDir, TMPDIR: SCRATCH_TMP, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 1_500_000 });
  return { runDir, installDir, results: JSON.parse(out.trim().split('\n').at(-1)) };
}
const score = (c) => designScore(c?.detail);
const brief = (v) => `${v.variant_id}: ${v.status}; attempts: ${v.attempts.map((a) => `#${a.n}[${['build', 'smoke', 'visibility', 'mobile', 'design'].map((k) => `${k}=${a.checks[k] ? (a.checks[k].pass ? 'pass' : 'FAIL') : '-'}${k === 'design' && score(a.checks[k]) ? `(${score(a.checks[k])})` : ''}`).join(' ')}]`).join(' ') || 'none'}`;

const repoShopBefore = treeHash(path.join(ROOT, 'shop'), repoShopSkip);
const repoVariantsBefore = fs.readdirSync(path.join(ROOT, 'shop/variants')).sort();

console.log(`temp dir: ${tmp}`);
console.log('\n=== phase 1: online (cold cache = paid OpenCode calls; warm cache = free) ===');
const ctlBefore = await controlPages(path.join(tmp, 'installed-online'));
const on = phase('online', {});
for (const r of on.results) console.log(`\n--- ${r.job} r${r.variant.revision} (${r.secs}s, recorded cost $${r.cost.toFixed(4)}) ---\n${JSON.stringify(r.variant, null, 2)}`);

console.log('\n=== assertions ===');
const [v1, v2, v3, v5, v4] = on.results.map((r) => r.variant);
const isPng = (f) => f && fs.existsSync(f) && fs.statSync(f).size > 10_000 && fs.readFileSync(f).subarray(1, 4).toString() === 'PNG';
const pngWidth = (f) => fs.readFileSync(f).readUInt32BE(16);
check(v1.status === 'verified', brief(v1));
const shot = v1.screenshots && path.join(on.runDir, Object.values(v1.screenshots)[0] || '');
check(shot && fs.existsSync(shot) && fs.statSync(shot).size > 10_000 && fs.readFileSync(shot).subarray(1, 4).toString() === 'PNG', `v-p1-benefits screenshot is a real PNG: ${shot && path.relative(tmp, shot)} (${shot && fs.existsSync(shot) ? fs.statSync(shot).size : 0} bytes)`);
check(v1.checks.mobile?.pass === true, `v-p1-benefits mobile check: ${v1.checks.mobile?.detail}`);
const mshot = v1.screenshots?.['home-mobile'] && path.join(on.runDir, v1.screenshots['home-mobile']);
check(isPng(mshot) && pngWidth(mshot) === 780 && v1.checks.mobile.artifact === v1.screenshots['home-mobile'] && /-home-mobile\.png$/.test(mshot), `v-p1-benefits mobile screenshot under screenshots["home-mobile"]: ${mshot && path.relative(tmp, mshot)} (${isPng(mshot) ? `${pngWidth(mshot)}px wide = 390 CSS px @2x, ${fs.statSync(mshot).size} bytes` : 'missing'})`);
check(on.results[0].installed.files >= 2, `v-p1-benefits installed into the temp SHOP_VARIANTS_DIR (${on.results[0].installed.files} files)`);
check(v2.status === 'blocked_needs_facts' && v2.attempts.length === 0 && on.results[1].installed.files === 0, `${brief(v2)}; reason: ${v2.failure_reason}`);
check(v3.status === 'verified' && v3.attempts.length >= 2 && v3.attempts[0].checks.smoke?.pass === false && Object.values(v3.attempts.at(-1).checks).every((c) => c?.pass), brief(v3));
check(/TEST HOOK/.test(v3.attempts[0].agent_log), 'attempt 1 of v-p1-forced is marked as sabotaged by the test hook');
const p2 = path.join(on.runDir, 'variants/logs/v-p1-forced-r0-a2.prompt.md');
const p2txt = fs.existsSync(p2) ? fs.readFileSync(p2, 'utf8') : '';
check(/Attempt 2: fix the previous attempt/.test(p2txt) && p2txt.includes((v3.attempts[0].checks.smoke?.detail || '\u0000').split('\n')[0]), 'attempt 2 prompt contains attempt 1\'s smoke failure output');
if (p2txt) console.log('      fed back:\n' + p2txt.slice(p2txt.indexOf('## Attempt 2')).split('\n').slice(0, 8).map((l) => `      | ${l}`).join('\n'));
// forced mobile failure: phone-only CSS added to attempt 1 by the labelled test hook
const m1 = v5.attempts[0]?.checks || {};
check(v5.status === 'verified' && v5.attempts.length >= 2 && m1.build?.pass && m1.smoke?.pass && m1.visibility?.pass && m1.mobile?.pass === false && Object.values(v5.attempts.at(-1).checks).every((c) => c?.pass) && v5.checks.mobile?.pass, brief(v5));
check(/TEST HOOK: .*forced mobile failure/.test(v5.attempts[0].agent_log) && /^mobile check failed/.test(v5.attempts[0].error || ''), `attempt 1 of v-p1-mobile is marked as sabotaged; error: ${v5.attempts[0].error}`);
console.log('      attempt 1 mobile detail:\n' + (m1.mobile?.detail || '').split('\n').map((l) => `      | ${l}`).join('\n'));
const mp2 = path.join(on.runDir, 'variants/logs/v-p1-mobile-r0-a2.prompt.md');
const mp2txt = fs.existsSync(mp2) ? fs.readFileSync(mp2, 'utf8') : '';
const mAfter = mp2txt.split(`[mobile] FAIL: ${m1.mobile?.detail}\n`)[1] || '';
check(/Attempt 2: fix the previous attempt/.test(mp2txt) && mAfter.startsWith('- ') && /390px/.test(mAfter.split('\n[')[0]) && /\[smoke\] PASS/.test(mp2txt), 'attempt 2 prompt of v-p1-mobile contains attempt 1\'s mobile failure: the owner sentence and the raw technical output');
check(!/<\w|data-pattern|\d+px\b/.test(m1.mobile?.detail || '<') && /check output \(technical\):\n\[mobile\] - /.test(v5.attempts[0].agent_log), `attempt 1 mobile detail is a plain sentence ("${m1.mobile?.detail}"); the raw output is in its agent_log`);
const mp1 = path.join(on.runDir, 'variants/logs/v-p1-mobile-r0-a1.prompt.md');
check(fs.existsSync(mp1) && /work on a phone \(390x844/.test(fs.readFileSync(mp1, 'utf8')), 'attempt 1 prompt states the phone (390x844) requirements');
const m5shot = v5.screenshots?.['home-mobile'] && path.join(on.runDir, v5.screenshots['home-mobile']);
check(isPng(m5shot) && m5shot.endsWith(`v-p1-mobile-r0-a${v5.attempts.length}-home-mobile.png`) && isPng(path.join(on.runDir, m1.mobile?.artifact || '-')), `mobile screenshots saved for the failing and the passing attempt: ${m1.mobile?.artifact}, ${v5.screenshots?.['home-mobile']}`);

// design check (fifth check)
for (const v of [v1, v3, v5, v4]) {
  const d = v.checks.design;
  const art = d?.artifact && path.join(on.runDir, d.artifact);
  // Verified = design passed (>= 7), or every functional check passed and the design stayed below the bar (warning).
  const warned = d && !d.pass && d.detail.startsWith(DESIGN_WARNING_PREFIX) && ['build', 'smoke', 'visibility', 'mobile'].every((k) => v.checks[k]?.pass) && v.failure_reason === null;
  check(v.status === 'verified' && ((d?.pass === true && Number(score(d)) >= 7) || warned) && isPng(art) && v.screenshots?.[`home-design`] === d.artifact, `${v.variant_id} r${v.revision} design ${warned ? 'below the bar (verified with a design warning)' : 'check passed'}: ${(d?.detail || 'missing').split('\n')[0]}; close-up ${d?.artifact}`);
}
const allAttempts = [v1, v3, v5, v4].flatMap((v) => v.attempts.map((a, i) => ({ v, a, next: v.attempts[i + 1] })));
check(allAttempts.every(({ a }) => (['build', 'smoke', 'visibility', 'mobile'].every((k) => a.checks[k]?.pass) ? a.checks.design != null : a.checks.design == null)), 'design review ran exactly on the attempts whose four core checks passed');
check(allAttempts.filter(({ a }) => a.checks.design).every(({ a }) => /design review .* score \d+\/10/.test(a.agent_log)), 'agent_log records the design reviewer model, score and cost on every reviewed attempt');
const p1a1 = fs.readFileSync(path.join(on.runDir, 'variants/logs/v-p1-benefits-r0-a1.prompt.md'), 'utf8');
check(/## Design brief/.test(p1a1) && /var\(--forest\)|--forest: /.test(p1a1) && /control-desktop\.png/.test(p1a1) && /stroke-width 1\.75/.test(p1a1), 'attempt 1 prompt carries the design brief with the shop\'s real tokens, icon rules and the control screenshots');
check(/## Recipe for a benefits/.test(p1a1) && /Slot to use: global\.header_after/.test(p1a1) && /Do not overlay the page/.test(p1a1) && !/own built-in elements/.test(p1a1), 'attempt 1 prompt carries the benefits recipe with its slot (Poteca has no builtins, so no builtin section)');
const natural = allAttempts.filter(({ a, next }) => a.checks.design && !a.checks.design.pass && next);
if (!natural.length) console.log('INFO  no natural design failure happened in this run (every reviewed attempt scored >= 7 first time); the feedback path is covered by agent/builder/test/design-compare.js runs');
for (const { v, a, next } of natural) {
  const pf = path.join(on.runDir, `variants/logs/${v.variant_id}-r${v.revision}-a${next.n}.prompt.md`);
  const txt = fs.existsSync(pf) ? fs.readFileSync(pf, 'utf8') : '';
  check(txt.includes(`[design] FAIL: ${a.checks.design.detail}`) && /fixes to apply:|design lint/.test(txt) && /context\/previous-\*\.png/.test(txt), `natural design failure: ${v.variant_id} attempt ${a.n} scored ${score(a.checks.design)}/10 -> attempt ${next.n} prompt carries the reviewer's fixes and the previous render (next: design ${next.checks.design ? `${next.checks.design.pass ? 'pass' : 'FAIL'} ${score(next.checks.design)}` : 'not run'})`);
  console.log('      fed back:\n' + a.checks.design.detail.split('\n').slice(0, 10).map((l) => `      | ${l}`).join('\n'));
}

// cost fields
const r6 = (x) => Math.round(x * 1e6) / 1e6;
for (const v of [v1, v2, v3, v5, v4]) {
  const sum = r6(v.attempts.reduce((s, a) => s + a.cost_usd, 0));
  const okAttempts = v.attempts.every((a) => typeof a.cost_usd === 'number' && a.cost_usd > 0 && typeof a.model === 'string' && a.model.length > 0);
  check(okAttempts && typeof v.cost_usd === 'number' && v.cost_usd === sum && (v.attempts.length > 0 || v.cost_usd === 0), `${v.variant_id} cost_usd ${v.cost_usd} = sum of attempts [${v.attempts.map((a) => `${a.cost_usd} ${a.model}`).join(', ')}]`);
}
check(v4.status === 'verified' && v4.revision === 1 && v4.revise_feedback.length === 2 && on.results[4].installed.hash !== on.results[0].installed.hash, `revise round: ${brief(v4)} (revision ${v4.revision}); installed folder changed ${on.results[0].installed.hash} -> ${on.results[4].installed.hash}`);
const r1p = path.join(on.runDir, 'variants/logs/v-p1-benefits-r1-a1.prompt.md');
const r1txt = fs.existsSync(r1p) ? fs.readFileSync(r1p, 'utf8') : '';
check(/## Revision 1/.test(r1txt) && r1txt.includes('barely noticed') && /holds the current version of this variant\./.test(r1txt), 'revision 1 prompt starts from the current folder and carries the persona objections');
const r1shot = v4.screenshots && path.join(on.runDir, v4.screenshots.home || '');
check(r1shot && fs.existsSync(r1shot) && r1shot !== shot && isPng(path.join(on.runDir, v4.screenshots['home-mobile'] || '-')), `revision screenshots saved separately: ${r1shot && path.relative(tmp, r1shot)}, ${v4.screenshots?.['home-mobile']}`);
const val = (() => { try { return { ok: true, out: execFileSync(process.execPath, [path.join(ROOT, 'scripts/validate-run.js'), 'online'], { env: { ...process.env, RUNS_DIR: RUNS }, encoding: 'utf8' }).trim() }; } catch (e) { return { ok: false, out: `${e.stdout}${e.stderr}` }; } })();
check(val.ok, `node scripts/validate-run.js online -> ${val.out}`);

console.log('\n=== phase 2: OFFLINE=1 replay (no API key, no OpenCode binary) ===');
const off = phase('offline', { OFFLINE: '1', OPENROUTER_API_KEY: '', OPENCODE_BIN: '/bin/false' });
for (const [i, r] of off.results.entries()) {
  const a = on.results[i];
  const sig = (v) => JSON.stringify({ a: v.attempts.map((x) => ({ checks: x.checks, cost_usd: x.cost_usd, model: x.model })), cost_usd: v.cost_usd, shots: v.screenshots });
  const same = brief(r.variant) === brief(a.variant) && r.installed.hash === a.installed.hash && sig(r.variant) === sig(a.variant);
  check(same, `offline ${brief(r.variant)} | files ${r.installed.hash} ${same ? '==' : '!='} online ${a.installed.hash}; checks, cost fields and screenshot keys ${same ? 'identical' : 'DIFFER'}`);
}
const val2 = (() => { try { return { ok: true, out: execFileSync(process.execPath, [path.join(ROOT, 'scripts/validate-run.js'), 'offline'], { env: { ...process.env, RUNS_DIR: RUNS }, encoding: 'utf8' }).trim() }; } catch (e) { return { ok: false, out: `${e.stdout}${e.stderr}` }; } })();
check(val2.ok, `node scripts/validate-run.js offline -> ${val2.out}`);

console.log('\n=== shop integrity ===');
const ctlAfter = await controlPages(path.join(tmp, 'installed-online'));
for (const k of Object.keys(ctlBefore)) check(ctlBefore[k] === ctlAfter[k] && /data-variant="control"/.test(ctlAfter[k]), `control ${k} page byte-identical before/after (${sha(ctlBefore[k])} / ${sha(ctlAfter[k])}, ${ctlAfter[k].length} bytes)`);
const repoShopAfter = treeHash(path.join(ROOT, 'shop'), repoShopSkip);
check(repoShopAfter.hash === repoShopBefore.hash, `repo shop/ tree unchanged (${repoShopBefore.files} files, ${repoShopBefore.hash} == ${repoShopAfter.hash})`);
const repoVariantsAfter = fs.readdirSync(path.join(ROOT, 'shop/variants')).sort();
check(JSON.stringify(repoVariantsAfter) === JSON.stringify(repoVariantsBefore), `shop/variants/ unchanged: [${repoVariantsAfter.join(', ')}]`);
check(JSON.stringify(fs.readdirSync(on.installDir).sort()) === JSON.stringify(['v-p1-benefits', 'v-p1-forced', 'v-p1-mobile']), `temp install target holds only the verified variants: [${fs.readdirSync(on.installDir).sort().join(', ')}]`);
const leftovers = fs.readdirSync(SCRATCH_TMP);
check(leftovers.length === 0, `builder removed its scratch dirs (${leftovers.length} left in the test's TMPDIR)`);

const total = on.results.reduce((s, r) => s + r.cost, 0);
console.log(`\nrecorded OpenCode cost of these variants: $${total.toFixed(4)} (charged only when the cache was cold)`);
if (!keep) {
  for (const d of fs.readdirSync(tmp)) if (d.startsWith('installed-') || d.startsWith('ctl-') || d === 'tmp') fs.rmSync(path.join(tmp, d), { recursive: true, force: true });
  console.log(`removed temp install targets; run dirs kept for inspection: ${RUNS}`);
}
console.log(failures ? `\nBUILD-ONE FAILED (${failures} check(s))` : '\nBUILD-ONE OK');
process.exit(failures ? 1 : 0);
