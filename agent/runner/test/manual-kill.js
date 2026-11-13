// Actual SIGKILL recovery exercise, isolated from the deployed shop and runs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { readJson, writeJson, now } from '../../../lib/contracts.js';
import { readLog } from '../../../lib/log.js';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-kill-'));
const id = 'kill-demo', dir = path.join(tmp, 'runs', id);
const env = { ...process.env, RUNS_DIR: path.join(tmp, 'runs'), STAGES: 'stub', STAGES_DIR: fileURLToPath(new URL('./fakes', import.meta.url)), EXPERIMENT_FILE: path.join(tmp, 'experiment.json') };
const run = (...args) => execFileSync(process.execPath, args, { env, encoding: 'utf8' }).trim();
run('scripts/new-run.js', id, 'http://127.0.0.1:4999');
run('agent/runner/run.js', id);
run('scripts/approve.js', id, 'competitors', 'all', '--by', 'kill-test');
run('agent/runner/run.js', id);
run('scripts/approve.js', id, 'patterns', 'p1,p2', '--by', 'kill-test');
writeJson(dir, 'test-config.json', { slowBuild: 30000 });
const child = spawn(process.execPath, ['agent/runner/run.js', id, '--watch'], { env, stdio: 'ignore' });
const exit = once(child, 'exit');
const deadline = Date.now() + 10000;
while (!fs.existsSync(path.join(dir, 'variants/v-p1-banner.json'))) {
  if (Date.now() > deadline) { child.kill('SIGKILL'); throw new Error('Build never started'); }
  await new Promise((r) => setTimeout(r, 20));
}
assert.equal(readJson(dir, 'variants/v-p1-banner.json').status, 'building');
child.kill('SIGKILL');
const [, signal] = await exit; assert.equal(signal, 'SIGKILL');
console.log('Killed runner with SIGKILL while variant status=building.');
writeJson(dir, 'test-config.json', {});
console.log(run('agent/runner/run.js', id));
run('scripts/approve.js', id, 'golive', 'v-p1-banner,v-p2-benefits', '--by', 'kill-test');
console.log(run('agent/runner/run.js', id));
run('scripts/approve.js', id, 'winner', 'control', '--by', 'kill-test');
console.log(run('agent/runner/run.js', id));
console.log(run('scripts/validate-run.js', id));
const log = readLog(dir), keys = log.map((e) => e.data.event_key);
assert.equal(new Set(keys).size, keys.length);
const n = log.length; run('agent/runner/run.js', id); assert.equal(readLog(dir).length, n);
assert.equal(JSON.parse(fs.readFileSync(env.EXPERIMENT_FILE)).status, 'ended');
assert.ok(!fs.existsSync(path.join(dir, 'runner.lock')));
console.log('No duplicate decisions after restart; experiment ended; lock released.');
for (const e of log) console.log(`${e.step.padEnd(9)} ${e.decision.padEnd(20)} ${(e.variant_id ?? '').padEnd(18)} ${e.reason}`);
console.log(`KILL TEST OK: ${tmp}`);
