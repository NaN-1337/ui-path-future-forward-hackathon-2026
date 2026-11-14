import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readJson, writeJson, now, validate } from '../../../lib/contracts.js';
import { readLog } from '../../../lib/log.js';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-tests-'));
process.env.STAGES = 'stub';
process.env.STAGES_DIR = fileURLToPath(new URL('./fakes', import.meta.url));
process.env.EXPERIMENT_FILE = path.join(tmp, 'experiment.json');
process.env.HISTORY_DIR = path.join(tmp, 'history');
const { advance, readExperiment } = await import('../index.js');
const { acquireLock } = await import('../lock.js');
let seq = 0;
// Each test models a fresh shop: no live test left over from the previous one.
test.beforeEach(() => fs.rmSync(process.env.EXPERIMENT_FILE, { force: true }));
function setup(config = {}) {
  const id = `test-${++seq}`, dir = path.join(tmp, id);
  writeJson(dir, 'brief.json', { run_id: id, shop_id: 'poteca', shop_url: 'http://127.0.0.1:4999', country: 'RO', language: 'ro', category: 'gifts', price_positioning: 'mid', known_competitors: [], created_at: now() });
  writeJson(dir, 'test-config.json', config);
  return dir;
}
function approve(dir, gate, items, extra = {}) {
  writeJson(dir, 'approvals.json', { ...readJson(dir, 'approvals.json', {}), [gate]: { approved: true, by: 'test', at: now(), items, ...extra } });
}
async function ready(config = {}, ids = ['p1', 'p2', 'p3']) {
  const dir = setup(config);
  assert.equal((await advance(dir)).waiting, 'competitors');
  approve(dir, 'competitors', ['site-1', 'site-2', 'site-3']);
  const r = await advance(dir);
  if (r.waiting === 'patterns') approve(dir, 'patterns', ids);
  return dir;
}
function unique(dir) {
  const log = readLog(dir);
  for (const e of log) { validate('log-entry', e); assert.ok(e.input); }
  const keys = log.map((e) => e.data.event_key);
  assert.equal(new Set(keys).size, keys.length);
}
test('four gates, revise promotes, drops, no duplicate decisions', async () => {
  const dir = await ready();
  assert.equal((await advance(dir)).waiting, 'golive');
  const variants = fs.readdirSync(path.join(dir, 'variants')).filter((f) => f.endsWith('.json')).map((f) => readJson(dir, `variants/${f}`));
  const revised = variants.find((v) => v.pattern_id === 'p2');
  assert.equal(revised.revision, 1);
  assert.deepEqual(revised.revise_feedback, ['stub reason against']);
  assert.equal(readJson(dir, `lab/${revised.variant_id}.json`).decision, 'promote');
  const n = readLog(dir).length;
  await advance(dir); await advance(dir);
  assert.equal(readLog(dir).length, n);
  approve(dir, 'golive', variants.map((v) => v.variant_id));
  assert.equal((await advance(dir)).waiting, 'winner');
  approve(dir, 'winner', ['control']);
  assert.equal((await advance(dir)).state, 'done');
  assert.equal(readExperiment().status, 'ended');
  const end = readLog(dir).length; await advance(dir); assert.equal(readLog(dir).length, end);
  unique(dir);
});
test('crash mid-build and mid-lab recover from files', async () => {
  const dir = await ready({ crashBuild: true }, ['p1']);
  await assert.rejects(advance(dir), /mid-build/);
  writeJson(dir, 'test-config.json', { crashLab: true });
  await assert.rejects(advance(dir), /mid-lab/);
  writeJson(dir, 'test-config.json', {});
  assert.equal((await advance(dir)).waiting, 'golive');
  assert.ok(readLog(dir).some((e) => e.decision === 'resume_build'));
  unique(dir);
});
test('blocked sites skipped with two remaining; insufficient sites need fresh list approval', async () => {
  const dir = await ready({ blocked: ['site-3'] }, ['p1']);
  assert.equal((await advance(dir)).waiting, 'golive');
  assert.ok(readLog(dir).some((e) => e.decision === 'skip_blocked_site'));
  const bad = await ready({ blocked: ['site-2', 'site-3'] });
  assert.equal((await advance(bad)).waiting, 'competitors');
  const n = readLog(bad).length; await advance(bad); assert.equal(readLog(bad).length, n);
  writeJson(bad, 'test-config.json', {});
  approve(bad, 'competitors', ['site-1', 'site-2']);
  assert.equal((await advance(bad)).waiting, 'patterns');
  unique(bad);
});
test('revise exhausts budget and asks; biased AA marks decisions low confidence', async () => {
  const dir = await ready({ inconclusive: true, aa: 0.9 }, ['p1']);
  await advance(dir);
  const logs = readLog(dir);
  assert.equal(logs.filter((e) => e.step === 'revise').length, 1);
  assert.ok(logs.some((e) => e.decision === 'ask' && e.data.low_confidence));
  unique(dir);
});
test('needs_facts is flagged without invoking builder', async () => {
  const dir = await ready();
  const file = readJson(dir, 'patterns.json'); file.patterns[0].needs_facts = true;
  writeJson(dir, 'patterns.json', file);
  approve(dir, 'patterns', ['p1']); await advance(dir);
  assert.ok(readLog(dir).some((e) => e.decision === 'needs_facts'));
  assert.ok(!fs.existsSync(path.join(dir, 'variants')));
});
test('all rejected approvals stop and remain deduplicated, including winner', async () => {
  for (const gate of ['competitors', 'patterns', 'golive', 'winner']) {
    const dir = await ready({}, ['p1']);
    if (['golive', 'winner'].includes(gate)) await advance(dir);
    if (gate === 'winner') { const vid = readLog(dir).find((e) => e.decision === 'verified').variant_id; approve(dir, 'golive', [vid]); await advance(dir); }
    approve(dir, gate, [], { approved: false });
    assert.equal((await advance(dir)).state, 'stopped');
    const n = readLog(dir).length; await advance(dir); assert.equal(readLog(dir).length, n);
    unique(dir);
  }
});
test('go-live honors overrides and split, rejects unapproved split arms', async () => {
  const dir = await ready({}, ['p1', 'p3']);
  const patterns = readJson(dir, 'patterns.json'); patterns.patterns[2].needs_facts = false; writeJson(dir, 'patterns.json', patterns);
  await advance(dir);
  const vids = readLog(dir).filter((e) => e.decision === 'verified').map((e) => e.variant_id);
  const dropped = vids.find((v) => v.startsWith('v-p3'));
  const promoted = vids.find((v) => v.startsWith('v-p1'));
  approve(dir, 'golive', [promoted], { overrides: { [promoted]: 'drop', [dropped]: 'promote' }, split: { control: 0.6, [dropped]: 0.4 } });
  await advance(dir);
  assert.deepEqual(readExperiment().arms.map((a) => a.variant_id), ['control', dropped]);
  const other = await ready({}, ['p1']); await advance(other);
  approve(other, 'golive', [], { split: { intruder: 1 } });
  await assert.rejects(advance(other), /split/);
});
test('live polling throttles, ignores timestamps, tolerates outages and logs pauses', async () => {
  const dir = await ready({}, ['p1']); await advance(dir);
  const vid = readLog(dir).find((e) => e.decision === 'verified').variant_id;
  approve(dir, 'golive', [vid]);
  let calls = 0;
  const fetch = async () => { calls++; return { ok: true, json: async () => ({ metric: 'add_to_cart', updated_at: now(), arms: [{ variant_id: vid, visitors: 4, add_to_cart: 1 }] }) }; };
  await advance(dir, { fetch }); await advance(dir, { fetch }); assert.equal(calls, 1);
  writeJson(dir, 'runner/live.json', { polled_at: 0, signature: readJson(dir, 'runner/live.json').signature });
  await advance(dir, { fetch }); assert.equal(readLog(dir).filter((e) => e.decision === 'results_updated').length, 1);
  const exp = readExperiment(); exp.arms[1].paused = true;
  writeJson(path.dirname(process.env.EXPERIMENT_FILE), path.basename(process.env.EXPERIMENT_FILE), exp);
  writeJson(dir, 'runner/live.json', { polled_at: 0 });
  await advance(dir, { fetch: async () => { throw new Error('offline'); } });
  assert.equal(readLog(dir).filter((e) => e.decision === 'kill_switch_pause').length, 1);
  unique(dir);
});
test('lock rejects a live owner and reclaims a stale pid', () => {
  const dir = setup(); const release = acquireLock(dir);
  assert.throws(() => acquireLock(dir), /already active/); release();
  fs.writeFileSync(path.join(dir, 'runner.lock'), JSON.stringify({ pid: 2147483647, started_at: now() }));
  acquireLock(dir)(); assert.ok(!fs.existsSync(path.join(dir, 'runner.lock')));
});

test('all selected ideas build in parallel; BUILD_CONCURRENCY caps it', async () => {
  const dir = await ready({ slowBuild: 30 }, ['p1', 'p2', 'p4']);
  await advance(dir);
  assert.deepEqual(readJson(dir, 'runner/test-builds.json'), { active: 0, max: 3 });
  process.env.BUILD_CONCURRENCY = '2';
  try {
    const capped = await ready({ slowBuild: 30 }, ['p1', 'p2', 'p4']);
    await advance(capped);
    assert.deepEqual(readJson(capped, 'runner/test-builds.json'), { active: 0, max: 2 });
  } finally { delete process.env.BUILD_CONCURRENCY; }
});
test('watch polls new approvals and SIGTERM releases its lock', async () => {
  const dir = setup();
  const env = { ...process.env, RUNS_DIR: tmp };
  const child = spawn(process.execPath, ['agent/runner/run.js', path.basename(dir), '--watch'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const exit = once(child, 'exit');
  let output = ''; child.stdout.on('data', (chunk) => { output += chunk; });
  async function until(predicate) {
    const deadline = Date.now() + 6000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for watch');
      await new Promise((r) => setTimeout(r, 20));
    }
  }
  try {
    await until(() => output.includes('competitors'));
    approve(dir, 'competitors', ['site-1', 'site-2', 'site-3']);
    await until(() => output.includes('patterns'));
    child.kill('SIGTERM');
    const [code] = await exit; assert.equal(code, 143);
    assert.ok(!fs.existsSync(path.join(dir, 'runner.lock')));
  } finally { if (child.exitCode === null) child.kill('SIGKILL'); }
});

test('result persisted before crash is logged before a resumed revision', async () => {
  const dir = await ready({ crashAfterScore: true }, ['p2']);
  await assert.rejects(advance(dir), /persisting score/);
  writeJson(dir, 'test-config.json', {});
  await advance(dir);
  const entries = readLog(dir);
  const result = entries.findIndex((e) => e.step === 'lab' && e.decision === 'revise');
  const revision = entries.findIndex((e) => e.step === 'revise');
  assert.ok(result >= 0 && revision > result);
  unique(dir);
});

test('one live test per shop: a second go-live waits until the first ends', async () => {
  const first = await ready({}, ['p1']); await advance(first);
  const v1 = readLog(first).find((e) => e.decision === 'verified').variant_id;
  approve(first, 'golive', [v1]); await advance(first);
  assert.equal(readExperiment().run_id, path.basename(first));
  const second = await ready({}, ['p1']); await advance(second);
  const v2 = readLog(second).find((e) => e.decision === 'verified').variant_id;
  approve(second, 'golive', [v2]);
  assert.equal((await advance(second)).waiting, 'other_live_test');
  assert.equal((await advance(second)).waiting, 'other_live_test');
  assert.equal(readExperiment().run_id, path.basename(first), 'the first live test is untouched');
  assert.equal(readLog(second).filter((e) => e.decision === 'wait_other_live_test').length, 1, 'logged once');
  approve(first, 'winner', ['control']); await advance(first);
  assert.equal(readExperiment().status, 'ended');
  assert.equal((await advance(second)).waiting, 'winner');
  assert.equal(readExperiment().run_id, path.basename(second), 'the second test went live after the first ended');
  unique(second);
});

test('a revise round that fails keeps the last working version, logs it once and lets the owner decide at go-live', async () => {
  const dir = await ready({ inconclusive: true, failRevise: true }, ['p1']);
  const r = await advance(dir);
  assert.equal(r.waiting, 'golive');
  const vid = readLog(dir).find((e) => e.decision === 'verified').variant_id;
  const v = readJson(dir, `variants/${vid}.json`);
  assert.equal(v.status, 'verified'); assert.equal(v.revision, 0);
  assert.ok(fs.existsSync(path.join(dir, 'variants/history', `${vid}-r1-failed.json`)));
  assert.equal(readLog(dir).filter((e) => e.decision === 'kept_previous_round').length, 1);
  await advance(dir); // no second revise attempt
  assert.equal(readLog(dir).filter((e) => e.decision === 'build' && e.variant_id === vid).length, 2);
  approve(dir, 'golive', [vid]);
  assert.equal((await advance(dir)).waiting, 'winner');
  unique(dir);
});

test('stop.json stops the run at any step, ends a live test and is logged once', async () => {
  const dir = await ready({}, ['p1']); await advance(dir);
  const vid = readLog(dir).find((e) => e.decision === 'verified').variant_id;
  approve(dir, 'golive', [vid]); await advance(dir);
  assert.equal(readExperiment().status, 'live');
  writeJson(dir, 'stop.json', { by: 'owner', at: now(), reason: 'technical issue' });
  assert.equal((await advance(dir)).state, 'stopped');
  assert.equal(readExperiment().status, 'ended');
  await advance(dir);
  assert.equal(readLog(dir).filter((e) => e.decision === 'stopped_by_owner').length, 1);
  unique(dir);
});

// Thresholds of scheduled runs (brief.options.guards): too few new ideas worth testing ends the run before the patterns
// approval, with one logged "nothing_new"; approvals.json is never written by the runner.
function guarded(guards) {
  const dir = setup();
  const b = readJson(dir, 'brief.json');
  writeJson(dir, 'brief.json', { ...b, trigger: 'scheduled', schedule: 'Every week on Monday at 09:00', options: { persona_count: 20, guards } });
  return dir;
}
test('guards: nothing new worth testing (strong ideas already adopted / dropped in the history book) ends the run as nothing_new', async () => {
  fs.rmSync(path.join(process.env.HISTORY_DIR, 'poteca.jsonl'), { force: true });
  const { appendHistory } = await import('../../../lib/history.js');
  appendHistory('poteca', { run_id: 'old-run', event: 'adopted', pattern_key: 'banner@home', variant_id: 'v-p1-banner' });
  appendHistory('poteca', { run_id: 'old-run', event: 'lab_scored', pattern_key: 'benefits@product', variant_id: 'v-p2-benefits', data: { probability: 0.1, decision: 'drop' } });
  const dir = guarded({ max_spend_usd: 3, min_idea_score: 0.8, min_new_ideas: 1 });
  assert.equal((await advance(dir)).waiting, 'competitors');
  approve(dir, 'competitors', ['site-1', 'site-2', 'site-3']);
  const r = await advance(dir);
  assert.deepEqual(r, { state: 'done', nothing_new: true });
  const log = readLog(dir);
  const e = log.find((x) => x.decision === 'nothing_new');
  assert.ok(e, 'nothing_new is logged');
  assert.equal(e.step, 'done');
  assert.match(e.reason, /^Ended: nothing new worth testing\. 0 of 4 ideas score 0\.8 or more/);
  assert.deepEqual(e.input.settled, ['p1:adopted', 'p2:dropped'], 'p3 needs facts, p4 scores 0.7');
  assert.ok(!log.some((x) => x.decision === 'wait_approval' && x.data.gate === 'patterns'), 'the owner is not asked to pick ideas');
  assert.deepEqual(Object.keys(readJson(dir, 'approvals.json')), ['competitors'], 'the runner wrote no approval');
  const n = log.length;
  assert.equal((await advance(dir)).state, 'done');
  assert.equal(readLog(dir).length, n, 'logged once');
  unique(dir);
});
test('guards: enough new strong ideas -> ideas_checked, then the usual patterns approval; no guards -> no check', async () => {
  fs.rmSync(path.join(process.env.HISTORY_DIR, 'poteca.jsonl'), { force: true });
  const dir = guarded({ min_idea_score: 0.95, min_new_ideas: 2 });
  await advance(dir);
  approve(dir, 'competitors', ['site-1', 'site-2', 'site-3']);
  assert.deepEqual(await advance(dir), { state: 'done', nothing_new: true }, 'only p1 scores 0.95+: 1 < 2');
  const dir2 = guarded({ min_idea_score: 0.8, min_new_ideas: 2 });
  await advance(dir2);
  approve(dir2, 'competitors', ['site-1', 'site-2', 'site-3']);
  assert.equal((await advance(dir2)).waiting, 'patterns', 'p1 and p2 are new and strong: the owner still decides');
  assert.ok(readLog(dir2).some((x) => x.decision === 'ideas_checked'));
  const plain = await ready({}, ['p1']);
  assert.ok(!readLog(plain).some((x) => ['ideas_checked', 'nothing_new'].includes(x.decision)), 'a brief without guards is unchanged');
});
