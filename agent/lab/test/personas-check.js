// node agent/lab/test/personas-check.js [shop_id ...]     (OFFLINE=1 works: everything comes from the stored pools / cache)
// Per-shop persona pools: for every registry shop, the pool a console-started run gets (default brief from shop.json),
// its segments and 3 sample personas, plus the per-run step: preparePersonas() on a fresh run dir writes
// runs/personas-check-<shop>/lab/personas/pool.json and returns the line the runner logs. No paid calls when the pools
// are stored (status "reused"/"legacy"); a changed brief is only hashed here (would regenerate), never generated.
import '../../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';

const net = { fetch: 0 };
const realFetch = globalThis.fetch;
globalThis.fetch = (...a) => { net.fetch++; return realFetch(...a); };

const { runDir } = await import('../../../lib/paths.js');
const { writeJson, now } = await import('../../../lib/contracts.js');
const { listShops } = await import('../../../lib/shops.js');
const { resolvePool, poolInputs, inputsHash, LEGACY_FILE, RUN_POOL_FILE } = await import('../pools.js');
const { personaCard, personaDevice } = await import('../personas.js');
const { defaultBrief } = await import('../gen-pools.js');
const lab = await import('../index.js');

const ids = process.argv.slice(2);
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

// The persona card exactly as it was before per-shop pools (Poteca's cached votes and browse sessions are keyed on it).
const READY = { just_browsing: 'just browsing, not planning to buy today', comparing: 'comparing options, might buy if convinced', ready_to_buy: 'ready to buy if the shop has what you need' };
const oldCard = (p) => [
  `You are ${p.name}, ${p.age}, ${p.gender}, from ${p.city} (Romania), working as ${p.occupation} (${p.income} income).`,
  `Outdoors: ${p.activity}. Experience: ${p.experience}.`,
  `Shopping: buys gear online ${p.shopping_frequency}; price sensitivity ${p.price_sensitivity}. You decide like this: ${p.research_style}.`,
  `A small online shop earns your trust when: ${p.trusts}.`,
  `Your goals: ${p.goals.join('; ')}.`,
  `What annoys you in online shops: ${p.pain_points.join('; ')}.`,
  `This session: you came from ${p.arrived_from}, looking for ${p.looking_for}. You are ${READY[p.readiness] ?? p.readiness}. Context: ${p.time_pressure}.`,
  `Personality: ${p.personality}`,
].join('\n');

const FIELDS = ['id', 'segment', 'name', 'age', 'gender', 'city', 'occupation', 'income', 'activity', 'experience', 'shopping_frequency', 'price_sensitivity', 'research_style', 'trusts', 'goals', 'pain_points', 'arrived_from', 'looking_for', 'readiness', 'time_pressure', 'personality'];
const tally = (ps, k) => ps.reduce((m, p) => ((m[p[k]] = (m[p[k]] ?? 0) + 1), m), {});

for (const shop of listShops().filter((s) => !ids.length || ids.includes(s.id))) {
  const brief = defaultBrief(shop);
  console.log(`\n=== ${shop.name} (${shop.id}, ${shop.vertical}) — brief: "${brief.category}", ${brief.country}/${brief.language}, ${brief.price_positioning}`);
  const r = await resolvePool(brief, 100, { offline: true }).catch((e) => ({ error: e }));
  if (r.error) { check(`${shop.id}: stored pool`, false, r.error.message); continue; }
  const { pool } = r;
  console.log(`pool ${r.status}: ${pool.personas.length} personas, hash ${pool.inputs_hash}, model ${pool.model}`);
  console.log('segments:');
  pool.segments.forEach((s, i) => console.log(`  ${i + 1}. ${s.label} — ${s.description.length > 170 ? `${s.description.slice(0, 167)}...` : s.description}`));
  console.log('samples:');
  for (const p of [pool.personas[0], pool.personas[6], pool.personas[13]]) {
    console.log(`  ${p.id} ${p.name}, ${p.age}, ${p.city} — segment ${p.segment} (${pool.segments[p.segment - 1].label}), ${p.readiness}, ${personaDevice(p)}`);
    console.log(`       goal: ${p.goals[0]}`);
    console.log(`       context: ${p.activity.length > 150 ? `${p.activity.slice(0, 147)}...` : p.activity}`);
  }
  const first20 = pool.personas.slice(0, 20);
  const segs20 = tally(first20, 'segment');
  check(`${shop.id}: 100 personas, all fields`, pool.personas.length === 100 && pool.personas.every((p) => FIELDS.every((k) => p[k] !== undefined && p[k] !== '')));
  check(`${shop.id}: first 20 balanced across 5 segments`, Object.keys(segs20).length === 5 && Object.values(segs20).every((c) => c === 4), JSON.stringify(segs20));
  check(`${shop.id}: readiness mix in first 20`, Object.keys(tally(first20, 'readiness')).length === 3, JSON.stringify(tally(first20, 'readiness')));
  const names = new Set(pool.personas.map((p) => `${p.name}|${p.age}|${p.city}`));
  check(`${shop.id}: no duplicate personas`, names.size === pool.personas.length, `${names.size} distinct`);
  if (r.status === 'legacy') {
    const file = JSON.parse(fs.readFileSync(LEGACY_FILE, 'utf8'));
    check('poteca: pool is agent/lab/personas.json unchanged', JSON.stringify(file.personas) === JSON.stringify(pool.personas));
    check('poteca: persona cards byte-identical to before (cached votes valid)', pool.personas.every((p) => personaCard(p) === oldCard(p)));
  } else {
    check(`${shop.id}: pool hash = hash of the default brief's inputs`, pool.inputs_hash === inputsHash(poolInputs(brief, shop)));
    const changed = inputsHash(poolInputs({ ...brief, price_positioning: brief.price_positioning === 'budget' ? 'premium' : 'budget' }, shop));
    check(`${shop.id}: a changed brief hashes differently (would regenerate)`, changed !== pool.inputs_hash, `${pool.inputs_hash} -> ${changed}`);
    check(`${shop.id}: card names the shop's context, not running`, !/Outdoors:/.test(personaCard(pool.personas[0])) && personaCard(pool.personas[0]).includes(pool.personas[0].shop_context));
  }

  // Per-run step: a fresh run gets its shoppers written into the run.
  const id = `personas-check-${shop.id}`;
  const dir = runDir(id);
  fs.rmSync(path.join(dir, 'lab/personas'), { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  writeJson(dir, 'brief.json', { run_id: id, ...brief, known_competitors: [], options: { persona_count: 20, max_revise_rounds: 1 }, created_at: now() });
  const run1 = await lab.preparePersonas(dir, { browseSessions: 12, offline: true, quiet: true });
  const run2 = await lab.preparePersonas(dir, { browseSessions: 12, offline: true, quiet: true });
  const runFile = JSON.parse(fs.readFileSync(path.join(dir, RUN_POOL_FILE), 'utf8'));
  console.log(`run step: "${run1.summary}"`);
  console.log(`  ${RUN_POOL_FILE}: status ${runFile.status} (${runFile.status_in_words}), ${runFile.count} personas, cost $${runFile.cost_usd}, segments ${runFile.segments.length}, inputs: ${runFile.inputs_in_words.length} lines`);
  check(`${shop.id}: run file written with header + personas`, runFile.shop_id === shop.id && runFile.personas.length === 20 && runFile.segments.length === 5 && runFile.inputs_in_words.length >= 1 && typeof runFile.summary === 'string');
  check(`${shop.id}: second stage of the same run reuses the run's shoppers`, run2.status === 'run' && JSON.stringify(run2.personas) === JSON.stringify(run1.personas));
}

const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed; network fetch calls ${net.fetch}`);
process.exit(failed ? 1 : 0);
