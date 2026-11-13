// node agent/builder/cli.js <run_id> <pattern_id> [variant_id] [--revision n] [--feedback "reason|reason"] [--offline]
// Builds one variant outside the runner (debugging / manual rebuilds). Prints the variant JSON.
import '../../lib/env.js';
import { runDir } from '../../lib/paths.js';
import { readJson } from '../../lib/contracts.js';
import { build, buildCost } from './index.js';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const pos = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--revision', '--feedback'].includes(args[i - 1])));
const [runId, patternId, vidArg] = pos;
if (!runId || !patternId) { console.error('usage: node agent/builder/cli.js <run_id> <pattern_id> [variant_id] [--revision n] [--feedback "a|b"] [--offline]'); process.exit(2); }
const dir = runDir(runId);
const p = readJson(dir, 'patterns.json').patterns.find((x) => x.id === patternId);
if (!p) { console.error(`unknown pattern ${patternId}`); process.exit(2); }
const variantId = vidArg || `v-${p.id}-${p.type.replace(/_/g, '-')}`;
const v = await build(dir, { patternId, variantId, revision: Number(flag('--revision') || 0), feedback: (flag('--feedback') || '').split('|').filter(Boolean) }, { offline: args.includes('--offline') });
console.log(JSON.stringify(v, null, 2));
console.error(`${variantId}: ${v.status} after ${v.attempts.length} attempt(s), recorded cost $${buildCost(v).toFixed(4)}`);
process.exit(v.status === 'verified' || v.status === 'blocked_needs_facts' ? 0 : 1);
