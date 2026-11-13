// One command runs the whole loop on stub data: node scripts/fake-e2e.js
// Uses a temp experiment file so the real shop's live split is untouched.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-e2e-'));
const env = { ...process.env, RUNS_DIR: path.join(tmp, 'runs'), CACHE_DIR: path.join(tmp, 'cache'), EXPERIMENT_FILE: path.join(tmp, 'experiment.json'), HISTORY_DIR: path.join(tmp, 'history'), STAGES: 'stub' };
const sh = (...a) => execFileSync('node', a, { env, encoding: 'utf8' }).trim();
const id = 'fake-' + Date.now().toString(36);
sh('scripts/new-run.js', id, 'http://localhost:3000', '--competitors', 'https://a.test,https://b.test,https://c.test');
const steps = [['competitors', 'all'], ['patterns', 'all'], ['golive', null], ['winner', null]];
for (const [gate, ids] of steps) {
  const out = JSON.parse(sh('agent/runner/run.js', id).split('\n').at(-1));
  if (out.waiting !== gate) throw new Error(`expected wait at ${gate}, got ${JSON.stringify(out)}`);
  let items = ids;
  if (gate === 'golive') items = fs.readdirSync(path.join(env.RUNS_DIR, id, 'lab')).filter((f) => f !== 'aa.json' && f.endsWith('.json')).map((f) => f.replace('.json', '')).join(',');
  if (gate === 'winner') items = 'control';
  sh('scripts/approve.js', id, gate, items, '--by', 'fake-e2e');
}
const last = JSON.parse(sh('agent/runner/run.js', id).split('\n').at(-1));
if (last.state !== 'done') throw new Error('run did not finish: ' + JSON.stringify(last));
console.log(sh('scripts/validate-run.js', id));
const log = fs.readFileSync(path.join(env.RUNS_DIR, id, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
for (const e of log) console.log(`${e.step.padEnd(9)} ${e.decision.padEnd(20)} ${e.variant_id ?? ''} ${e.reason}`);
console.log(`FAKE E2E OK: ${id} (${log.length} log entries) in ${tmp}`);
