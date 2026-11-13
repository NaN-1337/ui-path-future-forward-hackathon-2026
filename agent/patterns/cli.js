// node agent/patterns/cli.js <run_id> [--offline] [--model <openrouter id>]
import '../../lib/env.js';
import { runDir } from '../../lib/paths.js';
import { run } from './index.js';
const [runId, ...rest] = process.argv.slice(2);
if (!runId) { console.error('usage: cli.js <run_id> [--offline] [--model id]'); process.exit(2); }
const mi = rest.indexOf('--model');
const r = await run(runDir(runId), { offline: rest.includes('--offline'), model: mi >= 0 ? rest[mi + 1] : undefined, log: (e) => console.error(`[log] ${e.decision}: ${e.reason}`) });
for (const p of r.patterns) console.log(`${String(p.rank).padStart(2)} ${p.id.padEnd(4)} ${p.type.padEnd(20)} ${p.page.padEnd(9)} freq=${p.frequency} have=${p.we_have} cost=${p.build_cost} vis=${p.visibility} facts=${p.needs_facts} score=${p.score}`);
console.log(JSON.stringify(r.summary, null, 1));
