// node agent/builder/test/volt-rebuild.js [--offline-only] [--keep]
// Rebuilds the two Volt patterns that failed in the deployed run volt-regc (v-p1-popup: newsletter popup judged
// as an inline element; v-p6-takeover: Black Friday campaign hero, covered by Volt's own deal bar) against a
// private Volt pack shop (SHOP_PACK=shops/volt), in a temp RUNS_DIR and a temp SHOP_VARIANTS_DIR. Never writes
// shops/volt/variants or the deployed checkout; the evidence run's patterns.json is only read.
//   phase 1: online (paid on a cold cache: OpenCode builds + design reviews; reruns are free)
//   phase 2: OFFLINE=1 replay with no API key and no OpenCode binary -> identical records
// Prints an attempts summary per variant and copies the final screenshots to agent/builder/test/shots/volt/.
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
const EVIDENCE = process.env.EVIDENCE_RUN || '/home/vba/hackathon/runs/volt-regc';
const PACK = 'shops/volt';
const JOBS = [{ patternId: 'p1', variantId: 'v-p1-popup' }, { patternId: 'p6', variantId: 'v-p6-takeover' }];
const OUT = path.join(ROOT, 'agent/builder/test/shots/volt');

if (process.argv[2] === '--phase') {
  const [, , , runDirArg] = process.argv;
  const { build, buildCost } = await import('../index.js');
  const { now } = await import('../../../lib/contracts.js');
  const ev = JSON.parse(fs.readFileSync(path.join(EVIDENCE, 'patterns.json'), 'utf8'));
  const keep = new Set(JOBS.map((j) => j.patternId));
  fs.mkdirSync(runDirArg, { recursive: true });
  fs.writeFileSync(path.join(runDirArg, 'brief.json'), JSON.stringify({ run_id: path.basename(runDirArg), shop_url: 'https://volt.bdycot.com', shop_id: 'volt', country: 'RO', language: 'ro', category: 'electronice și gadgeturi', price_positioning: 'mid', known_competitors: [], options: { persona_count: 20, offline: process.env.OFFLINE === '1', max_revise_rounds: 1 }, created_at: now() }, null, 2));
  fs.writeFileSync(path.join(runDirArg, 'patterns.json'), JSON.stringify({ ...ev, patterns: ev.patterns.filter((p) => keep.has(p.id)).map((p) => ({ ...p, selected: true })) }, null, 2));
  const out = [];
  for (const j of JOBS) {
    const t0 = Date.now();
    const v = await build(runDirArg, { patternId: j.patternId, variantId: j.variantId });
    out.push({ job: j.variantId, secs: Math.round((Date.now() - t0) / 1000), cost: buildCost(v), variant: v });
  }
  console.log('\n' + JSON.stringify(out));
  process.exit(0);
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const treeHash = (dir) => {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out.push(`${path.relative(dir, f)}:${sha(fs.readFileSync(f))}`); } };
  if (fs.existsSync(dir)) walk(dir);
  return sha(out.join('\n'));
};
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-rebuild-'));
const RUNS = path.join(tmp, 'runs');
function phase(name, env) {
  const runDir = path.join(RUNS, name);
  const installDir = path.join(tmp, `installed-${name}`);
  fs.mkdirSync(installDir, { recursive: true });
  const out = execFileSync(process.execPath, [SELF, '--phase', runDir], { env: { ...process.env, RUNS_DIR: RUNS, SHOP_PACK: PACK, FACTS_FILE: path.join(ROOT, PACK, 'facts.json'), SHOP_VARIANTS_DIR: installDir, PUBLIC_SHOP_URL: 'https://volt.bdycot.com', ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 3_000_000 });
  return { runDir, installDir, results: JSON.parse(out.trim().split('\n').at(-1)) };
}
const row = (a) => `#${a.n} ${a.model.replace(/^.*\//, '')} $${a.cost_usd.toFixed(3)} [${['build', 'smoke', 'visibility', 'mobile', 'design'].map((k) => `${k}=${a.checks[k] ? (a.checks[k].pass ? 'pass' : 'FAIL') : '-'}${k === 'design' && a.checks.design ? `(${designScore(a.checks.design.detail) ?? '?'})` : ''}`).join(' ')}]`;

const packBefore = treeHash(path.join(ROOT, PACK));
console.log(`temp dir: ${tmp}`);
const offlineOnly = process.argv.includes('--offline-only');
const on = offlineOnly ? null : phase('online', {});
const runs = [];
if (on) runs.push(['online', on]);
console.log('\n=== OFFLINE=1 replay (no API key, no OpenCode binary) ===');
const off = phase('offline', { OFFLINE: '1', OPENROUTER_API_KEY: '', OPENCODE_BIN: '/bin/false' });
runs.push(['offline', off]);

const main = on || off;
fs.mkdirSync(OUT, { recursive: true });
for (const r of main.results) {
  const v = r.variant;
  console.log(`\n--- ${v.variant_id}: ${v.status} after ${v.attempts.length} attempt(s), ${r.secs}s, recorded cost $${r.cost.toFixed(4)} ---`);
  for (const a of v.attempts) {
    console.log(`  ${row(a)}${a.error ? `\n      error: ${a.error}` : ''}`);
    const plan = a.agent_log.match(/^retry plan: .*$/m)?.[0];
    if (plan) console.log(`      ${plan}`);
    const warn = a.agent_log.match(/^design warning: .*$/m)?.[0];
    if (warn) console.log(`      ${warn}`);
  }
  console.log(`  failure_reason: ${JSON.stringify(v.failure_reason)}`);
  for (const k of ['build', 'smoke', 'visibility', 'mobile', 'design']) if (v.checks[k]) console.log(`  checks.${k}: ${v.checks[k].pass ? 'pass' : 'FAIL'} · ${v.checks[k].detail}`);
  for (const [k, rel] of Object.entries(v.screenshots || {})) {
    const src = path.join(main.runDir, rel);
    const dst = path.join(OUT, `${v.variant_id}-after-${k}.png`);
    if (fs.existsSync(src)) { fs.copyFileSync(src, dst); console.log(`  screenshot ${k}: ${path.relative(ROOT, dst)}`); }
  }
  const pref = v.checks.design?.artifact?.replace(/-closeup\.png$/, '');
  for (const s of ['desktop', 'mobile']) { const f = pref && path.join(main.runDir, `${pref}-${s}.png`); if (f && fs.existsSync(f)) { fs.copyFileSync(f, path.join(OUT, `${v.variant_id}-after-design-${s}.png`)); console.log(`  screenshot design-${s}: ${path.relative(ROOT, path.join(OUT, `${v.variant_id}-after-design-${s}.png`))}`); } }
}

console.log('\n=== assertions ===');
for (const r of main.results) {
  const v = r.variant;
  const warned = v.checks.design && !v.checks.design.pass && v.checks.design.detail.startsWith(DESIGN_WARNING_PREFIX);
  check(v.status === 'verified' && ['build', 'smoke', 'visibility', 'mobile'].every((k) => v.checks[k]?.pass) && (v.checks.design?.pass || warned), `${v.variant_id} verified${warned ? ' with a design warning' : ' with every check passing'} (${v.attempts.length} attempt(s))`);
  check(v.failure_reason === null, `${v.variant_id} failure_reason is null`);
  check(fs.existsSync(path.join(main.installDir, v.variant_id, 'variant.json')), `${v.variant_id} installed in the temp SHOP_VARIANTS_DIR only`);
  const owner = [v.failure_reason || '', ...Object.values(v.checks).filter(Boolean).map((c) => c.detail), ...v.attempts.map((a) => a.error || '')].join('\n');
  check(!/<\w|data-pattern|\[data-|\d+px\b|\.css\b/.test(owner), `${v.variant_id}: owner-facing texts have no selectors/HTML/raw px`);
}
if (on) for (const [i, r] of off.results.entries()) {
  const a = on.results[i].variant, b = r.variant;
  const sig = (v) => JSON.stringify({ s: v.status, at: v.attempts.map((x) => ({ checks: x.checks, model: x.model, cost: x.cost_usd, err: x.error })), checks: v.checks, shots: v.screenshots, fr: v.failure_reason });
  check(sig(a) === sig(b) && treeHash(path.join(on.installDir, a.variant_id)) === treeHash(path.join(off.installDir, b.variant_id)), `offline replay of ${a.variant_id} identical to online (status, attempts, checks, installed files)`);
}
for (const [name, r] of runs) {
  const val = (() => { try { return { ok: true, out: execFileSync(process.execPath, [path.join(ROOT, 'scripts/validate-run.js'), name], { env: { ...process.env, RUNS_DIR: RUNS }, encoding: 'utf8' }).trim() }; } catch (e) { return { ok: false, out: `${e.stdout}${e.stderr}` }; } })();
  check(val.ok, `node scripts/validate-run.js ${name} -> ${val.out.split('\n').at(-1)}`);
}
check(treeHash(path.join(ROOT, PACK)) === packBefore, `${PACK} unchanged (no variants or runtime written into the pack)`);
const total = (on || off).results.reduce((s, r) => s + r.cost, 0);
console.log(`\nrecorded cost of these builds: $${total.toFixed(4)} (charged only on a cold cache)`);
if (!process.argv.includes('--keep')) for (const d of fs.readdirSync(tmp)) if (d.startsWith('installed-')) fs.rmSync(path.join(tmp, d), { recursive: true, force: true });
console.log(`run dirs kept for inspection: ${RUNS}`);
console.log(failures ? `\nVOLT-REBUILD FAILED (${failures} check(s))` : '\nVOLT-REBUILD OK');
process.exit(failures ? 1 : 0);
