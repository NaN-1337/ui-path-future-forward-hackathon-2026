// The user's CLI equivalent of the console approval screens (never called by the runner).
// node scripts/approve.js <run_id> <competitors|patterns|golive|winner> <id,id|all> [--reject] [--by name] [--split id=w,id=w]
import '../lib/env.js';
import { runDir } from '../lib/paths.js';
import { readJson, writeJson, now } from '../lib/contracts.js';
const [runId, gate, idsArg = 'all', ...rest] = process.argv.slice(2);
const dir = runDir(runId);
const flag = (n) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
let items = idsArg.split(',').filter(Boolean);
if (idsArg === 'all') {
  if (gate === 'competitors') items = readJson(dir, 'competitors.json').sites.map((s) => s.id);
  else if (gate === 'patterns') items = readJson(dir, 'patterns.json').patterns.filter((p) => !p.needs_facts).slice(0, 4).map((p) => p.id);
  else throw new Error('"all" only for competitors/patterns');
}
const a = readJson(dir, 'approvals.json', {});
a[gate] = { approved: !rest.includes('--reject'), by: flag('--by') || process.env.USER || 'user', at: now(), items };
const split = flag('--split');
if (split) a[gate].split = Object.fromEntries(split.split(',').map((kv) => { const [k, v] = kv.split('='); return [k, Number(v)]; }));
writeJson(dir, 'approvals.json', a);
console.log(JSON.stringify(a[gate]));
