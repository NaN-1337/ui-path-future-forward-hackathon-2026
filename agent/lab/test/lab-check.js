// node agent/lab/test/lab-check.js [--model <id>] [--personas 20] [--browse 0] [--fresh] [--no-shop] [--no-static] [--no-popup] [--json]
// Single-model by design (--model, default PERSONA_MODEL or openai/gpt-6-luna); the mixed panel + browsing check is browse-check.js.
// OFFLINE=1 node agent/lab/test/lab-check.js [--model <id>]   -> replays from cache + saved shots, no network, compares numbers.
//
// Scenarios (each its own run dir under RUNS_DIR, default runs/):
//   rev  : static fixture server, control = clean page.  A/A (expect 0.5±0.15) + variant v-broken (expect < 0.5)
//          + v-popup: same page under an instant newsletter popup (subtle; reported, not asserted - shows 'more stuff wins' bias)
//   fix  : static fixture server, control = broken page. variant v-clean (expect > 0.5)
//   shop : real shop/server.js on port 4510 if it answers /healthz. A/A (expect 0.5±0.15) + v-sample-banner (reported only)
import '../../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Count every network call made through fetch (OpenRouter goes through it). Must wrap before the lab is used.
const net = { fetch: 0 };
const realFetch = globalThis.fetch;
globalThis.fetch = (...a) => { net.fetch++; return realFetch(...a); };

const { ROOT } = await import('../../../lib/env.js');
const { RUNS_DIR, runDir } = await import('../../../lib/paths.js');
const { writeJson, now } = await import('../../../lib/contracts.js');
const lab = await import('../index.js');
const { stats: shotStats } = await import('../shots.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const model = flag('--model', lab.personaModel());
const personas = Number(flag('--personas', 20));
const offline = process.env.OFFLINE === '1';
const slug = model.replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-|-$/g, '');
const out = (s) => { if (!args.includes('--json')) console.log(s); };

const STATIC_PORT = Number(process.env.LAB_FIXTURE_PORT || 4520);
const SHOP_PORT = Number(process.env.LAB_SHOP_PORT || 4510);
const FIX = { clean: fs.readFileSync(path.join(HERE, 'fixtures/clean.html'), 'utf8'), broken: fs.readFileSync(path.join(HERE, 'fixtures/broken.html'), 'utf8') };
FIX.popup = FIX.clean.replace('</body>', fs.readFileSync(path.join(HERE, 'fixtures/popup-overlay.html'), 'utf8') + '</body>');
// prefix -> variant -> fixture. Unknown variants fall back to control, like the real shop.
const ROUTES = { rev: { control: 'clean', 'v-broken': 'broken', 'v-popup': 'popup' }, fix: { control: 'broken', 'v-clean': 'clean' } };

function fixtureServer() {
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const prefix = u.pathname.split('/')[1];
    const routes = ROUTES[prefix];
    if (!routes || u.pathname !== `/${prefix}/`) { res.writeHead(404); return res.end('not found'); }
    const v = routes[u.searchParams.get('variant')] ? u.searchParams.get('variant') : 'control';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(FIX[routes[v]].replace('{{VARIANT}}', v));
  });
  return new Promise((ok, fail) => srv.once('error', fail).listen(STATIC_PORT, '127.0.0.1', () => ok(srv)));
}

async function startShop() {
  if (!fs.existsSync(path.join(ROOT, 'shop/server.js'))) return { skip: 'shop/server.js does not exist yet' };
  const env = { ...process.env, SHOP_PORT: String(SHOP_PORT), SHOP_DB: '/tmp/lab-shop.sqlite', EXPERIMENT_FILE: '/tmp/lab-exp.json' };
  const child = spawn(process.execPath, ['shop/server.js'], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (child.exitCode !== null) return { skip: `shop exited (${child.exitCode}): ${stderr.slice(0, 300)}` };
    try { const r = await realFetch(`http://127.0.0.1:${SHOP_PORT}/healthz`); if (r.ok) return { child, health: await r.json() }; } catch {}
  }
  child.kill();
  return { skip: 'shop did not answer /healthz within 10 s' };
}

function setupRun(id, shopUrl, page, variants) {
  const dir = runDir(id);
  if (args.includes('--fresh') && !offline) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  writeJson(dir, 'brief.json', { run_id: id, shop_url: shopUrl, country: 'RO', language: 'ro', category: 'running and outdoor gear', price_positioning: 'mid', known_competitors: [], options: { persona_count: personas, offline: false, max_revise_rounds: 1 }, created_at: now() });
  writeJson(dir, 'patterns.json', { generated_at: now(), model: 'lab-check', self_audit: { present_types: [] }, patterns: variants.map((v, i) => ({
    id: `p${i + 1}`, type: v.type ?? 'banner', page, title: v.title, description: v.description, evidence: [{ site: 'lab-check', page, crop: 'patterns/evidence/none.png' }],
    frequency: 1, we_have: false, build_cost: 1, visibility: 3, score: 1, rank: i + 1, needs_facts: false, selected: true })) });
  variants.forEach((v, i) => writeJson(dir, `variants/${v.id}.json`, {
    variant_id: v.id, pattern_id: `p${i + 1}`, flag: v.id, status: 'verified', revision: 0, attempts: [], checks: { build: null, smoke: null, visibility: null },
    failure_reason: null, preview_url: `${shopUrl}/?variant=${v.id}`, updated_at: now() }));
  return dir;
}

const results = {};
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok, detail }); out(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${detail})`); };
function show(label, r) {
  const st = lab.lastStats;
  const lat = st.latencies?.length ? Math.round(st.latencies.reduce((a, b) => a + b, 0) / st.latencies.length) : null;
  results[label] = { probability: r.probability, mean_diff: r.mean_diff, std_error: r.std_error, persona_count: r.persona_count, invalid_votes: r.invalid_votes, picks: r.picks, decision: r.decision, top_reasons: r.top_reasons, cost_usd: r.cost_usd };
  results[label]._stats = { wall_ms: st.wall_ms, attempts: st.attempts, avg_latency_ms: lat };
  out(`\n== ${label}: P(variant better)=${r.probability}  mean_diff=${r.mean_diff}  se=${r.std_error}  valid=${r.persona_count} invalid=${r.invalid_votes}  decision=${r.decision}`);
  out(`   picks: variant ${r.picks.variant} / control ${r.picks.control} / neither ${r.picks.neither}   cost $${r.cost_usd}   wall ${st.wall_ms} ms   attempts ${st.attempts}${lat !== null ? `   avg call ${lat} ms` : ''}`);
  // v3 verdict (not part of the recorded summary, which predates it): confidence, effect, flags, reasons.
  out(`   v3: confidence=${r.confidence}  effect=${r.effect_points >= 0 ? '+' : ''}${r.effect_points} points  ratings ${r.mean_ratings?.control}→${r.mean_ratings?.variant}  combined=${r.combined_probability}  flags=[${(r.flags ?? []).join(', ')}]`);
  for (const s of r.decision_reasons ?? []) out(`   · ${s}`);
  for (const s of r.top_reasons.for) out(`   + ${s}`);
  for (const s of r.top_reasons.against) out(`   - ${s}`);
}
// Fixture pages have no products to browse, so browsing sessions are off here unless --browse N (see browse-check.js for the real shop).
const opts = { model, personaCount: personas, browseSessions: Number(flag('--browse', 0)) };
const runIds = [];
let srv, shop;
try {
  if (!offline) srv = await fixtureServer();
  const base = `http://127.0.0.1:${STATIC_PORT}`;

  if (!args.includes('--no-static')) {
  const rev = setupRun(`lab-check-rev-${slug}`, `${base}/rev`, 'home', [
    { id: 'v-broken', title: 'Broken layout', description: 'Test variant: a deliberately broken page (error text, overlapping header, missing prices and buttons).' },
    { id: 'v-popup', type: 'popup', title: 'Newsletter popup', description: 'Newsletter sign-up popup shown immediately on arrival, covering the page.' },
  ]);
  runIds.push(path.basename(rev));
  const a = await lab.aa(rev, opts); show('A/A (clean vs clean)', a);
  check('A/A within 0.5±0.15', Math.abs(a.probability - 0.5) <= 0.15, `p=${a.probability}`);
  check('A/A confidence within 0.5±0.15', Math.abs(a.confidence - 0.5) <= 0.15, `confidence=${a.confidence}`);
  const b = await lab.score(rev, { variantId: 'v-broken', revision: 0 }, opts); show('A/B broken variant vs clean control', b);
  check('broken variant scores < 0.5', b.probability < 0.5, `p=${b.probability}`);
  check('broken variant: confidence ≤ 0.20 and dropped', b.confidence <= 0.2 && b.decision === 'drop', `confidence=${b.confidence} decision=${b.decision}`);
  if (!args.includes('--no-popup')) { const pp = await lab.score(rev, { variantId: 'v-popup', revision: 0 }, opts); show('A/B instant newsletter popup vs clean control (info)', pp); }

  const fix = setupRun(`lab-check-fix-${slug}`, `${base}/fix`, 'home', [{ id: 'v-clean', title: 'Clean layout', description: 'Test variant: a clean, working version of the home page.' }]);
  runIds.push(path.basename(fix));
  const c = await lab.score(fix, { variantId: 'v-clean', revision: 0 }, opts); show('A/B clean variant vs broken control', c);
  check('clearly better variant scores > 0.5', c.probability > 0.5, `p=${c.probability}`);
  check('clearly better variant: confidence ≥ 0.80', c.confidence >= 0.8, `confidence=${c.confidence} effect=${c.effect_points} decision=${c.decision}`);
  }

  if (!args.includes('--no-shop')) {
    const shopRunId = `lab-check-shop-${slug}`;
    const haveShots = fs.existsSync(path.join(runDir(shopRunId), 'lab/shots/control-home-aa.png'));
    shop = offline ? (haveShots ? { offline: true } : { skip: 'offline and no saved shop shots' }) : await startShop();
    if (shop.skip) out(`\n== shop scenario skipped: ${shop.skip}`);
    else {
      const sd = setupRun(shopRunId, `http://127.0.0.1:${SHOP_PORT}`, 'home', [{ id: 'v-sample-banner', title: 'Free shipping banner', description: 'Top bar stating the free-shipping threshold (350 RON) from facts.json.' }]);
      runIds.push(shopRunId);
      const s1 = await lab.aa(sd, opts); show('shop A/A (control vs control)', s1);
      check('shop A/A within 0.5±0.15', Math.abs(s1.probability - 0.5) <= 0.15, `p=${s1.probability}`);
      check('shop A/A confidence within 0.5±0.15', Math.abs(s1.confidence - 0.5) <= 0.15, `confidence=${s1.confidence}`);
      const s2 = await lab.score(sd, { variantId: 'v-sample-banner', revision: 0 }, opts); show('shop A/B v-sample-banner vs control', s2);
    }
  }
} finally {
  srv?.close();
  if (shop?.child) { shop.child.kill(); await new Promise((r) => shop.child.once('exit', r)); }
}

for (const id of runIds) {
  let o, ok = true;
  try { o = execFileSync(process.execPath, ['scripts/validate-run.js', id], { cwd: ROOT, env: process.env, encoding: 'utf8' }).trim(); } catch (e) { ok = false; o = (e.stdout || e.message).trim(); }
  check(`validate-run ${id}`, ok, o.split('\n').at(-1));
}

const total = Object.values(results).reduce((s, r) => s + r.cost_usd, 0);
const strip = (r) => JSON.parse(JSON.stringify(r, (k, v) => (k === '_stats' ? undefined : v)));
const summaryFile = path.join(RUNS_DIR, `lab-check-${slug}.summary.json`);
if (offline) {
  check('offline: no fetch calls', net.fetch === 0, `fetch calls=${net.fetch}`);
  check('offline: no browser launched', shotStats.browserLaunches === 0, `browser launches=${shotStats.browserLaunches}`);
  if (fs.existsSync(summaryFile)) {
    const saved = JSON.parse(fs.readFileSync(summaryFile, 'utf8'));
    const same = JSON.stringify(strip(saved.results)) === JSON.stringify(strip(results));
    check('offline numbers identical to the online run', same, same ? `matches ${path.relative(ROOT, summaryFile)}` : 'DIFF');
  } else check('offline numbers identical to the online run', false, `no saved summary ${summaryFile}`);
} else fs.writeFileSync(summaryFile, JSON.stringify({ model, personas, created_at: now(), results }, null, 2));

out(`\nmodel ${model}  personas ${personas}  ${offline ? 'OFFLINE' : 'online'}  vote+summary cost (incl. cached) $${total.toFixed(4)}  network fetch calls ${net.fetch}  browser launches ${shotStats.browserLaunches}`);
const failed = checks.filter((c) => !c.ok);
out(failed.length ? `LAB CHECK FAILED: ${failed.map((c) => c.name).join('; ')}` : `LAB CHECK OK (${checks.length} checks)`);
if (args.includes('--json')) console.log(JSON.stringify({ model, personas, offline, results, checks, fetch_calls: net.fetch }));
process.exit(failed.length ? 1 : 0);
