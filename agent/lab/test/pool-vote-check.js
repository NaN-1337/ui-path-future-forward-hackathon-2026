// node agent/lab/test/pool-vote-check.js [--shop lumina] [--personas 8]
// OFFLINE=1 node agent/lab/test/pool-vote-check.js [--shop lumina]   -> replay: 0 fetch calls, identical numbers and pool.
// Quick proof that a pack shop is judged by its own shoppers: an A/A vote (control vs control, mixed panel, no browsing) on the
// DEPLOYED pack shop (read-only screenshots, http://localhost:<port> from the registry) with the run brief the console would
// create for it. Checks: the run's pool file is the shop's pool (not Poteca's), the panel record names it, every voter is a
// persona of that pool, and the vote prompt carries the shop's persona card.
import '../../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';

const net = { fetch: 0 };
const realFetch = globalThis.fetch;
globalThis.fetch = (...a) => { net.fetch++; return realFetch(...a); };

const { RUNS_DIR, runDir } = await import('../../../lib/paths.js');
const { writeJson, now } = await import('../../../lib/contracts.js');
const { getShop } = await import('../../../lib/shops.js');
const { defaultBrief } = await import('../gen-pools.js');
const { RUN_POOL_FILE } = await import('../pools.js');
const { personaCard } = await import('../personas.js');
const { stats: shotStats } = await import('../shots.js');
const lab = await import('../index.js');

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const offline = process.env.OFFLINE === '1';
const shop = getShop(flag('--shop', 'lumina'));
const personas = Number(flag('--personas', 8));
const id = `pool-vote-check-${shop.id}`;
const dir = runDir(id);
const summaryFile = path.join(RUNS_DIR, `${id}.summary.json`);
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

if (!offline) {
  fs.mkdirSync(dir, { recursive: true });
  writeJson(dir, 'brief.json', { run_id: id, ...defaultBrief(shop), known_competitors: [], options: { persona_count: personas, max_revise_rounds: 1 }, created_at: now() });
}
const r = await lab.aa(dir, { personaCount: personas, browseSessions: 0 });
const pool = JSON.parse(fs.readFileSync(path.join(dir, RUN_POOL_FILE), 'utf8'));
const panel = JSON.parse(fs.readFileSync(path.join(dir, 'lab/votes/aa-r0.panel.json'), 'utf8'));
const votes = fs.readFileSync(path.join(dir, 'lab/votes/aa-r0.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const shopPool = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), `../personas/${shop.id}.json`), 'utf8'));
const byId = Object.fromEntries(pool.personas.map((p) => [p.id, p]));

console.log(`\n${shop.name}: ${lab.lastStats.pool?.summary}`);
console.log(`run pool: ${RUN_POOL_FILE} shop_id=${pool.shop_id} status=${pool.status} hash=${pool.inputs_hash} count=${pool.count} model=${pool.model}`);
for (const l of pool.inputs_in_words) console.log(`  built from: ${l}`);
console.log(`A/A vote: P=${r.probability} mean_diff=${r.mean_diff} valid=${r.persona_count} invalid=${r.invalid_votes} picks=${JSON.stringify(r.picks)} cost $${r.cost_usd}`);
for (const v of votes) {
  const p = byId[v.persona_id];
  console.log(`  ${v.persona_id} ${p.name}, ${p.age} [${pool.segments[p.segment - 1].label}] ${v.model.split('/')[1]}: ${v.valid ? `${v.rating_control} vs ${v.rating_variant}, ${v.pick} — ${String(v.reason).slice(0, 140)}` : `invalid (${String(v.error).slice(0, 80)})`}`);
}
check('run pool is the shop\'s own pool', pool.shop_id === shop.id && pool.inputs_hash === shopPool.inputs_hash, `${pool.shop_id} ${pool.inputs_hash}`);
check('run pool reused the stored pool (zero generation cost)', ['reused', 'run'].includes(pool.status) || lab.lastStats.pool?.status === 'run', `${pool.status}, $${pool.cost_usd}`);
check('panel record names the pool', panel.persona_pool?.shop_id === shop.id && panel.persona_pool?.inputs_hash === pool.inputs_hash, JSON.stringify(panel.persona_pool));
check('every voter is a persona of the shop pool', votes.length === personas && votes.every((v) => JSON.stringify(byId[v.persona_id]) === JSON.stringify(shopPool.personas.find((p) => p.id === v.persona_id))));
const card = personaCard(byId[votes[0].persona_id]);
check('vote persona card is the shop\'s (no "Outdoors:")', !card.includes('Outdoors:') && card.includes(byId[votes[0].persona_id].shop_context), card.split('\n')[1].slice(0, 120));
// Reported, not asserted: with 8 votes one phantom preference moves P a lot (the 20-vote A/A is asserted in lab-check/browse-check).
console.log(`INFO  A/A vote P=${r.probability} (${Math.abs(r.probability - 0.5) <= 0.15 ? 'within' : 'outside'} 0.5±0.15 with only ${r.persona_count} votes)`);

const numbers = { probability: r.probability, mean_diff: r.mean_diff, std_error: r.std_error, persona_count: r.persona_count, picks: r.picks, model: r.model, pool: panel.persona_pool, voters: votes.map((v) => [v.persona_id, v.model, v.rating_control, v.rating_variant, v.pick]) };
if (offline) {
  const saved = JSON.parse(fs.readFileSync(summaryFile, 'utf8'));
  check('offline: no fetch calls', net.fetch === 0, `fetch calls=${net.fetch}`);
  check('offline: no browser launched', shotStats.browserLaunches === 0, `browser launches=${shotStats.browserLaunches}`);
  check('offline numbers identical to the online run', JSON.stringify(saved.numbers) === JSON.stringify(numbers), `matches ${path.relative(process.cwd(), summaryFile)}`);
} else fs.writeFileSync(summaryFile, JSON.stringify({ shop: shop.id, personas, created_at: now(), numbers }, null, 2));
console.log(`\n${offline ? 'OFFLINE' : 'online'}  fetch calls ${net.fetch}  browser launches ${shotStats.browserLaunches}`);
const failed = checks.filter((c) => !c.ok).length;
console.log(failed ? `POOL VOTE CHECK FAILED (${failed} of ${checks.length})` : `POOL VOTE CHECK OK (${checks.length} checks)`);
process.exit(failed ? 1 : 0);
