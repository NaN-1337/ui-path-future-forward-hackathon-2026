// node agent/lab/test/browse-check.js [--variant v-p1-benefits] [--personas 20] [--sessions 12] [--shop http://localhost:3000] [--transcripts 2] [--results-run <run_id>]
// OFFLINE=1 node agent/lab/test/browse-check.js     -> replays both scorings from the cache: 0 fetch calls, 0 browsers, identical numbers.
//
// Mixed-panel votes + persona browsing sessions on the DEPLOYED shop (read-only: forced ?variant=, cookie ab_internal=1, never
// &track=1, no ab_popups cookie for browsing). Scenarios in run dir RUNS_DIR/browse-check-<shop>:
//   A/A: control vs control (votes + browsing, same arm split as the A/B)   -> vote ≈ 0.5, combined ≈ 0.5 (asserted ±0.15), browse reported
//   A/B: <variant> vs control                                                -> reported (per-model table, arms, transcripts, combined)
// Online it also checks that the shop's /api/results (default and include_internal=1) did not change while the personas browsed.
import '../../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const net = { fetch: 0 };
const realFetch = globalThis.fetch;
globalThis.fetch = (...a) => { net.fetch++; return realFetch(...a); };

const { ROOT } = await import('../../../lib/env.js');
const { RUNS_DIR, runDir } = await import('../../../lib/paths.js');
const { writeJson, now } = await import('../../../lib/contracts.js');
const lab = await import('../index.js');
const { stats: shotStats } = await import('../shots.js');
const { stats: browseStats } = await import('../browse.js');
const { configuredPanel } = await import('../models.js');

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const offline = process.env.OFFLINE === '1';
const variantId = flag('--variant', 'v-p1-benefits');
const personas = Number(flag('--personas', 20));
const sessions = Number(flag('--sessions', process.env.BROWSE_SESSIONS ?? 12));
const shop = flag('--shop', 'http://localhost:3000');
const nTranscripts = Number(flag('--transcripts', 2));
const runId = `browse-check-${new URL(shop).port || 'shop'}`;
const dir = runDir(runId);
const VERDICT_VERSION = 'v3';
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${detail})`); };
const pct = (x) => (x === null || x === undefined ? '  —  ' : x.toFixed(3));

// ---------- setup (online only; offline reads the same files) ----------
if (!offline) {
  fs.mkdirSync(dir, { recursive: true });
  writeJson(dir, 'brief.json', { run_id: runId, shop_url: shop, country: 'RO', language: 'ro', category: 'running and outdoor gear', price_positioning: 'mid', known_competitors: [], options: { persona_count: personas, offline: false, max_revise_rounds: 1 }, created_at: now() });
  writeJson(dir, 'patterns.json', { generated_at: now(), model: 'browse-check', self_audit: { present_types: [] }, patterns: [{
    id: 'p1', type: 'benefits', page: 'home', title: 'Delivery and returns benefits bar', description: 'A row under the header listing free shipping over 350 RON, 2–4 day delivery, 30-day returns and card or cash-on-delivery payment (all from facts.json).',
    evidence: [{ site: 'browse-check', page: 'home', crop: 'patterns/evidence/none.png' }], frequency: 1, we_have: false, build_cost: 1, visibility: 3, score: 1, rank: 1, needs_facts: false, selected: true }] });
  writeJson(dir, `variants/${variantId}.json`, { variant_id: variantId, pattern_id: 'p1', flag: variantId, status: 'verified', revision: 0, attempts: [], checks: { build: null, smoke: null, visibility: null }, failure_reason: null, preview_url: `${shop}/?variant=${variantId}`, updated_at: now() });
}

const resultsRun = encodeURIComponent(flag('--results-run', 'any'));
async function results() {
  const exp = await realFetch(`${shop}/healthz`).then((r) => r.json()).catch(() => null);
  const get = async (q) => (await realFetch(`${shop}/api/results${q}`)).json();
  return { healthy: Boolean(exp?.ok), all_default: await get(''), all_internal: await get('?include_internal=1'), run_default: await get(`?run_id=${resultsRun}`), run_internal: await get(`?run_id=${resultsRun}&include_internal=1`) };
}
const strip = (r) => JSON.stringify(r?.arms ?? r);

const before = offline ? null : await results();
if (before) console.log(`shop ${shop}: healthz ok=${before.healthy}; /api/results arms (default) ${strip(before.all_default)}`);
const opts = { personaCount: personas, browseSessions: sessions };
const out = {};
const timing = {};

function modelTable(r, recs) {
  console.log(`   ${'model'.padEnd(34)} votes  P(var)  mean_d  picks v/c/n  inval | browse: sess  atc  invalid-steps`);
  for (const m of r.models ?? []) {
    const mine = recs.filter((x) => x.model === m.model);
    const atc = mine.filter((x) => x.added_to_cart).length;
    const bad = mine.reduce((a, x) => a + x.steps.filter((s) => s.action === 'invalid' || s.attempts > 1).length, 0);
    const p = m.picks ?? {};
    console.log(`   ${m.model.padEnd(34)} ${String(m.personas).padStart(5)}  ${pct(m.probability)}  ${m.mean_diff === null || m.mean_diff === undefined ? '  —   ' : (m.mean_diff >= 0 ? '+' : '') + m.mean_diff.toFixed(3)}  ${`${p.variant ?? 0}/${p.control ?? 0}/${p.neither ?? 0}`.padStart(11)}  ${String(m.invalid ?? 0).padStart(5)} | ${String(mine.length).padStart(12)}  ${String(atc).padStart(3)}  ${String(bad).padStart(13)}`);
  }
}
function transcript(rec) {
  console.log(`   -- ${rec.persona_id} (${rec.model}, ${rec.device}) arm=${rec.arm} [${rec.variant}] start ${rec.start} -> ${rec.outcome}${rec.error ? ` error: ${rec.error}` : ''}`);
  for (const s of rec.steps) {
    const fx = s.effect ? (s.effect.ok ? (s.effect.events ? ` => ${s.effect.events.join(',')}` : s.effect.note ? ` => ${s.effect.note}` : '') : ` => FAILED: ${s.effect.note}`) : '';
    console.log(`      ${s.n}. ${s.page.padEnd(16)} ${s.action}${s.target ? `(${s.target})` : ''} — ${s.reason}${s.friction ? `  [friction: ${s.friction.slice(0, 160)}]` : ''}${fx}`);
  }
}
function show(label, r) {
  const st = lab.lastStats;
  const recs = st.browse_records ?? [];
  timing[label] = { wall_ms: st.wall_ms, votes_ms: st.votes_ms, browse_ms: st.browse_ms };
  const b = r.browse;
  out[label] = {
    probability: r.probability, combined_probability: r.combined_probability, decision: r.decision, aa_ok: r.aa_ok, picks: r.picks, persona_count: r.persona_count, invalid_votes: r.invalid_votes,
    models: r.models, browse: b, browse_weight: st.browse_weight, cost_usd: r.cost_usd,
    sessions: recs.map((x) => ({ persona: x.persona_id, model: x.model, arm: x.arm, outcome: x.outcome, steps: x.steps.map((s) => `${s.action}(${s.target})${s.effect?.events ? '+' + s.effect.events.join(',') : ''}`) })),
  };
  console.log(`\n== ${label}`);
  console.log(`   votes: P(variant better)=${r.probability}  mean_diff=${r.mean_diff}  se=${r.std_error}  valid=${r.persona_count} invalid=${r.invalid_votes}  picks v/c/n ${r.picks.variant}/${r.picks.control}/${r.picks.neither}`);
  modelTable(r, recs);
  if (b) {
    console.log(`   browse: ${b.sessions} sessions (design ${b.design}, start ${recs[0]?.start ?? '?'}), P(variant add-to-cart rate > control)=${b.probability}  weight in combined ${st.browse_weight}${st.browse_full?.stuck ? `  stuck ${st.browse_full.stuck}` : ''}`);
    for (const [arm, a] of Object.entries(b.arms)) console.log(`     ${arm.padEnd(8)} sessions ${a.sessions}  add_to_cart ${a.add_to_cart}  checkout ${a.checkout}  bounced ${a.bounced}  rate ${a.rate}  avg_steps ${a.avg_steps}`);
    const outcomes = recs.reduce((m, x) => ({ ...m, [x.outcome]: (m[x.outcome] ?? 0) + 1 }), {});
    console.log(`     outcomes ${JSON.stringify(outcomes)}  cost $${b.cost_usd}`);
    for (const f of (b.friction ?? []).slice(0, 6)) console.log(`     friction: ${f.slice(0, 200)}`);
  } else console.log('   browse: none');
  console.log(`   COMBINED P=${r.combined_probability}  decision=${r.decision}${r.aa_ok !== undefined ? `  aa_ok=${r.aa_ok}` : ''}  cost $${r.cost_usd}  wall ${(st.wall_ms / 1000).toFixed(1)} s (votes ${(st.votes_ms / 1000).toFixed(1)} s, browse ${(st.browse_ms / 1000).toFixed(1)} s)`);
  for (const s of r.top_reasons.for) console.log(`   + ${s}`);
  for (const s of r.top_reasons.against) console.log(`   - ${s}`);
  // Transcripts: prefer variant-arm sessions that added to cart, then the longest control session.
  const pickT = [...recs.filter((x) => x.arm === 'variant' && x.added_to_cart), ...recs.filter((x) => x.arm === 'control').sort((a, b2) => b2.steps.length - a.steps.length), ...recs].filter((x, i, a) => a.indexOf(x) === i).slice(0, nTranscripts);
  for (const t of pickT) transcript(t);
}

console.log(`panel: ${configuredPanel(opts).join(', ')}   personas ${personas}   browsing sessions ${sessions}   ${offline ? 'OFFLINE replay' : 'online'}`);
const a = await lab.aa(dir, opts);
show('A/A control vs control', a);
check('A/A vote within 0.5±0.15', Math.abs(a.probability - 0.5) <= 0.15, `p=${a.probability}`);
if (sessions > 0) {
  check('A/A browsing ran', Boolean(a.browse?.sessions), `sessions=${a.browse?.sessions ?? 0} valid=${a.browse?.arms ? a.browse.arms.control.sessions + a.browse.arms.variant.sessions : 0}`);
  check('A/A browse within 0.5±0.3 (6 vs 6 sessions are noisy)', a.browse?.probability !== null && Math.abs(a.browse.probability - 0.5) <= 0.3, `p=${a.browse?.probability}`);
}
check('A/A combined within 0.5±0.15 (aa_ok)', a.aa_ok === true, `combined=${a.combined_probability}`);
const b = await lab.score(dir, { variantId, revision: 0 }, opts);
show(`A/B ${variantId} vs control`, b);
check('A/B result has per-model stats for every panel model', (b.models ?? []).length === configuredPanel(opts).length, `${(b.models ?? []).length} models`);
// v3: the decision comes from verdict.js rules on the saved votes + browse summary (confidence, effect, picks, flags).
const { assess } = await import('../verdict.js');
const reVotes = fs.readFileSync(path.join(dir, b.votes_file), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const re = assess({ kind: 'ab', votes: reVotes, total: personas, browse: lab.lastStats.browse_full, pool: null });
check('A/B decision follows the v3 rules (confidence + effect + picks + flags)', b.decision === re.decision && b.combined_probability === re.combined_probability && b.confidence === re.confidence, `confidence=${b.confidence} combined=${b.combined_probability} effect=${b.effect_points} decision=${b.decision} flags=[${(b.flags ?? []).join(', ')}]`);
check('A/A confidence within 0.5±0.15', Math.abs(a.confidence - 0.5) <= 0.15, `confidence=${a.confidence}`);
for (const s of b.decision_reasons ?? []) console.log(`   · ${s}`);

let o;
let valid = true;
try { o = execFileSync(process.execPath, ['scripts/validate-run.js', runId], { cwd: ROOT, env: process.env, encoding: 'utf8' }).trim(); } catch (e) { valid = false; o = (e.stdout || e.message).trim(); }
check(`validate-run ${runId}`, valid, o.split('\n').at(-1));

const cost = Object.values(out).reduce((s, r) => s + r.cost_usd, 0);
const summaryFile = path.join(RUNS_DIR, `${runId}.summary.json`);
if (offline) {
  check('offline: no fetch calls', net.fetch === 0, `fetch calls=${net.fetch}`);
  check('offline: no browser launched', shotStats.browserLaunches + browseStats.browserLaunches === 0, `browser launches=${shotStats.browserLaunches + browseStats.browserLaunches}`);
  const diverged = Object.values(out).reduce((s, r) => s + (r.browse?.diverged ?? 0), 0);
  check('offline: no session diverged', diverged === 0, `replay_diverged=${diverged}`);
  if (fs.existsSync(summaryFile)) {
    const saved = JSON.parse(fs.readFileSync(summaryFile, 'utf8'));
    // Fields derived by the verdict rules changed meaning in lab v3 (combined = vote confidence + browsing; decision rules).
    // A recording made before v3 is compared on the evidence only (votes, panel, sessions, costs); the derived fields are shown.
    const DERIVED = ['combined_probability', 'decision', 'aa_ok'];
    const v3Recording = saved.verdict === VERDICT_VERSION;
    const view = (res) => Object.fromEntries(Object.entries(res).map(([k, r]) => [k, v3Recording ? r : Object.fromEntries(Object.entries(r).filter(([f]) => !DERIVED.includes(f)))]));
    const same = JSON.stringify(view(saved.results)) === JSON.stringify(view(out));
    check(v3Recording ? 'offline numbers and session paths identical to the online run' : 'offline evidence (votes, panel, sessions, costs) identical to the pre-v3 online run', same, same ? `matches ${path.relative(ROOT, summaryFile)}` : 'DIFF');
    if (!same) for (const k of Object.keys(out)) if (JSON.stringify(view(saved.results)[k]) !== JSON.stringify(view(out)[k])) console.log(`   differs: ${k}`);
    if (!v3Recording) for (const k of Object.keys(out)) console.log(`   v3 re-derived ${k}: ${DERIVED.map((f) => `${f} ${JSON.stringify(saved.results[k]?.[f])} -> ${JSON.stringify(out[k][f])}`).join(', ')}`);
  } else check('offline numbers identical to the online run', false, `no saved summary ${summaryFile}`);
} else {
  // Our sessions must not show up as traffic: forced previews are never tracked, and ab_internal=1 would exclude them anyway.
  await new Promise((r) => setTimeout(r, 500));
  const after = await results();
  for (const k of ['all_default', 'all_internal', 'run_default', 'run_internal']) {
    check(`shop /api/results ${k.replace('_', ' ')} unchanged by the lab`, strip(before[k]) === strip(after[k]), strip(after[k]).slice(0, 160));
  }
  fs.writeFileSync(summaryFile, JSON.stringify({ panel: configuredPanel(opts), personas, sessions, verdict: VERDICT_VERSION, created_at: now(), timing, results: out }, null, 2));
}
console.log(`\npersonas ${personas}  sessions ${sessions}  ${offline ? 'OFFLINE' : 'online'}  lab cost (votes+summary+browse, incl. cached) $${cost.toFixed(4)}  fetch calls ${net.fetch}  browser launches ${shotStats.browserLaunches + browseStats.browserLaunches}  browse steps observed live ${browseStats.steps}  decisions fresh/cached ${browseStats.decisionsFresh}/${browseStats.decisionsCached}  blocked third-party requests ${browseStats.blockedRequests}`);
const failed = checks.filter((c) => !c.ok);
console.log(failed.length ? `BROWSE CHECK FAILED: ${failed.map((c) => c.name).join('; ')}` : `BROWSE CHECK OK (${checks.length} checks)`);
process.exit(failed.length ? 1 : 0);
