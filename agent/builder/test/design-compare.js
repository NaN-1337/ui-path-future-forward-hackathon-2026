// Design measurement for the builder (paid on a cold cache; every call is cached, reruns are free).
//   node agent/builder/test/design-compare.js before [--reviewers a,b]
//       Copies the deployed variants (v-p1-benefits, v-p2-benefits, v-p3-offer-framing; read-only source
//       BEFORE_DIR, default /home/vba/hackathon/shop/variants) into a temp dir, serves them from a private
//       shop and runs the design review on each with every reviewer model. Saves the "before" screenshots.
//   node agent/builder/test/design-compare.js build --models a,b,c [--escalate same|<model>] [--attempts 3]
//       For each model: builds the same 3 patterns (temp RUNS_DIR + temp SHOP_VARIANTS_DIR), retries on that
//       model (or --escalate), and records per attempt: checks, design score, cost, seconds.
// Output: agent/builder/test/shots/design/{before,<model>}/<variant>-{desktop,closeup,mobile}.png and
//         agent/builder/test/shots/design/<mode>-<label>.json; a table on stdout.
import '../../../lib/env.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ROOT } from '../../../lib/env.js';
import { designScore } from '../messages.js';

const SELF = fileURLToPath(import.meta.url);
const OUT = path.join(ROOT, 'agent/builder/test/shots/design');
const PROD_PATTERNS = process.env.PATTERNS_FILE || '/home/vba/hackathon/runs/prod-e2e-202611132215/patterns.json';
const BEFORE_DIR = process.env.BEFORE_DIR || '/home/vba/hackathon/shop/variants';
const JOBS = [
  { patternId: 'p1', variantId: 'v-p1-benefits' },
  { patternId: 'p2', variantId: 'v-p2-benefits' },
  { patternId: 'p3', variantId: 'v-p3-offer-framing' },
];
const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };
const slug = (m) => m.replace(/[^a-z0-9.]+/gi, '-');
const mode = process.argv[2];

function loadPatterns() {
  const doc = JSON.parse(fs.readFileSync(PROD_PATTERNS, 'utf8'));
  const keep = new Set(JOBS.map((j) => j.patternId));
  return { ...doc, patterns: doc.patterns.filter((p) => keep.has(p.id)).map((p) => ({ ...p, selected: true })) };
}

if (mode === 'before') {
  const { startShop } = await import('../shop-server.js');
  const { launchBrowser } = await import('../check-browser.js');
  const { prepareDesignContext, designReview, DESIGN_MODEL } = await import('../design.js');
  const reviewers = (arg('reviewers', DESIGN_MODEL)).split(',');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'design-before-'));
  const served = path.join(tmp, 'served');
  fs.mkdirSync(served);
  for (const j of JOBS) fs.cpSync(path.join(BEFORE_DIR, j.variantId), path.join(served, j.variantId), { recursive: true });
  const patterns = loadPatterns().patterns;
  const shop = await startShop({ variantsDir: served, workDir: tmp });
  const browser = await launchBrowser();
  const rows = [];
  try {
    for (const j of JOBS) {
      const pattern = patterns.find((p) => p.id === j.patternId);
      const ctxDir = fs.mkdtempSync(path.join(tmp, 'ctx-'));
      const ctx = await prepareDesignContext({ browser, origin: shop.url, page: pattern.page, ctxDir });
      const files = Object.fromEntries(fs.readdirSync(path.join(served, j.variantId)).map((f) => [f, fs.readFileSync(path.join(served, j.variantId, f), 'utf8')]));
      for (const model of reviewers) {
        const t0 = Date.now();
        const r = await designReview({ browser, origin: shop.url, variantId: j.variantId, pattern, files, ctx, outPrefix: path.join(OUT, 'before', j.variantId), model });
        rows.push({ variant: j.variantId, reviewer: model, score: r.score, pass: r.pass, lint: r.lint.map((l) => l.msg), cost_usd: r.cost_usd, secs: (Date.now() - t0) / 1000, detail: r.detail });
        console.log(`\n=== ${j.variantId} · reviewer ${model} · ${((Date.now() - t0) / 1000).toFixed(1)}s · $${r.cost_usd.toFixed(4)}\n${r.detail}`);
      }
      fs.rmSync(path.join(OUT, 'before', `${j.variantId}-control.png`), { force: true });
    }
  } finally { await browser.close(); await shop.stop(); fs.rmSync(tmp, { recursive: true, force: true }); }
  fs.writeFileSync(path.join(OUT, `before-${reviewers.map(slug).join('+')}.json`), JSON.stringify(rows, null, 2));
  console.log('\nvariant              reviewer                          score pass  cost');
  for (const r of rows) console.log(`${r.variant.padEnd(20)} ${r.reviewer.padEnd(33)} ${String(r.score).padStart(5)} ${r.pass ? 'yes ' : 'no  '} $${r.cost_usd.toFixed(4)}`);
  process.exit(0);
}

if (mode === '--child') {
  // One model's builds, in a temp run; prints a JSON summary on the last line.
  const [, , , runDir] = process.argv;
  const { build } = await import('../index.js');
  const { now } = await import('../../../lib/contracts.js');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'brief.json'), JSON.stringify({ run_id: path.basename(runDir), shop_url: 'http://localhost:3000', country: 'RO', language: 'ro', category: 'echipament alergare și outdoor', price_positioning: 'mid', known_competitors: [], options: { persona_count: 20, offline: false, max_revise_rounds: 1 }, created_at: now() }, null, 2));
  fs.writeFileSync(path.join(runDir, 'patterns.json'), JSON.stringify(loadPatterns(), null, 2));
  const out = [];
  for (const j of JOBS) {
    const t0 = Date.now();
    const v = await build(runDir, { patternId: j.patternId, variantId: j.variantId });
    out.push({ job: j.variantId, secs: Math.round((Date.now() - t0) / 1000), variant: v });
  }
  console.log('\n' + JSON.stringify(out));
  process.exit(0);
}

if (mode === 'build') {
  const models = arg('models', process.env.BUILDER_MODEL || 'anthropic/claude-opus-5.5').split(',');
  const esc = arg('escalate', 'same');
  const label = arg('label', models.map(slug).join('+'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'design-build-'));
  const summary = [];
  for (const model of models) {
    const runDir = path.join(tmp, 'runs', slug(model));
    const install = path.join(tmp, 'installed', slug(model));
    fs.mkdirSync(install, { recursive: true });
    const env = { ...process.env, RUNS_DIR: path.join(tmp, 'runs'), SHOP_VARIANTS_DIR: install, BUILDER_MODEL: model, BUILDER_ESCALATE_MODEL: esc === 'same' ? model : esc, BUILDER_MAX_ATTEMPTS: arg('attempts', '3') };
    let res;
    try {
      res = JSON.parse(execFileSync(process.execPath, [SELF, '--child', runDir], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 3_600_000 }).trim().split('\n').at(-1));
    } catch (e) { console.error(`model ${model} crashed: ${e.message.split('\n')[0]}`); continue; }
    for (const r of res) {
      const v = r.variant;
      const dir = path.join(OUT, slug(model));
      fs.mkdirSync(dir, { recursive: true });
      const last = v.attempts.at(-1);
      const pref = last?.checks?.design?.artifact?.replace(/-closeup\.png$/, '');
      if (pref) for (const k of ['desktop', 'closeup', 'mobile']) { const f = path.join(runDir, `${pref}-${k}.png`); if (fs.existsSync(f)) fs.copyFileSync(f, path.join(dir, `${v.variant_id}-${k}.png`)); }
      if (fs.existsSync(path.join(install, v.variant_id))) fs.cpSync(path.join(install, v.variant_id), path.join(dir, 'files', v.variant_id), { recursive: true });
      const atts = v.attempts.map((a) => ({ n: a.n, model: a.model, cost_usd: a.cost_usd, failed: Object.entries(a.checks).filter(([, c]) => c && !c.pass).map(([k]) => k), design: a.checks.design ? designScore(a.checks.design.detail) : null, design_detail: a.checks.design?.detail, error: a.error }));
      summary.push({ model, variant: v.variant_id, status: v.status, secs: r.secs, cost_usd: v.cost_usd, attempts: atts });
    }
  }
  fs.writeFileSync(path.join(OUT, `build-${label}.json`), JSON.stringify(summary, null, 2));
  console.log(`\nruns kept in ${tmp}/runs`);
  console.log('model                         variant              status    att  design scores    cost      secs');
  for (const s of summary) console.log(`${s.model.padEnd(29)} ${s.variant.padEnd(20)} ${s.status.padEnd(9)} ${String(s.attempts.length).padStart(3)}  ${s.attempts.map((a) => (a.design ?? (a.failed.join('+') || '-'))).join(' → ').padEnd(15)} $${s.cost_usd.toFixed(4)}  ${s.secs}`);
  process.exit(0);
}
console.log('usage: design-compare.js before [--reviewers a,b] | build --models a,b,c [--escalate same|<model>] [--attempts n] [--label x]');
