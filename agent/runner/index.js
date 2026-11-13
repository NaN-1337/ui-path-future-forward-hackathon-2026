// SKELETON runner — the runner workstream deepens this (resume, kill switch, ask handling).
// Advances a run from files alone. Never writes approvals.json. Safe to restart at any point.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson, exists, now } from '../../lib/contracts.js';
import { appendLog, readLog } from '../../lib/log.js';
import { ROOT } from '../../lib/env.js';
// STAGES=stub (used by scripts/fake-e2e.js) swaps every stage for its stub; STAGES=stub:lab,builder swaps only those.
const stubbed = (name) => { const s = process.env.STAGES || ''; return s === 'stub' || (s.startsWith('stub:') && s.slice(5).split(',').includes(name)); };
const load = (name) => import(stubbed(name) ? `../stubs/${name}.js` : `../${name}/index.js`);
const [discovery, patterns, builder, lab] = await Promise.all(['discovery', 'patterns', 'builder', 'lab'].map(load));

export const EXPERIMENT_FILE = process.env.EXPERIMENT_FILE || path.join(ROOT, 'shop/data/experiment.json');
const variantIdFor = (p) => `v-${p.id}-${p.type.replace(/_/g, '-')}`;

/** Runs until the next approval gate or the end. Returns { state, waiting? }. */
export async function advance(runDir, opts = {}) {
  const brief = readJson(runDir, 'brief.json');
  const log = (e) => appendLog(runDir, e);
  const o = { offline: Boolean(brief.options?.offline || opts.offline), log };
  const approvals = () => readJson(runDir, 'approvals.json', {});
  const waitOnce = (gate, reason) => {
    const last = readLog(runDir).at(-1);
    if (!(last?.decision === 'wait_approval' && last?.data?.gate === gate)) log({ step: 'approval', decision: 'wait_approval', reason, data: { gate } });
    return { state: 'waiting', waiting: gate };
  };
  const rejected = (gate) => { log({ step: 'approval', decision: 'rejected', reason: `User rejected the ${gate} approval; run stops here.`, data: { gate } }); return { state: 'stopped' }; };

  if (!readLog(runDir).length) log({ step: 'start', decision: 'start', reason: `Run started for ${brief.shop_url}`, input: { category: brief.category, country: brief.country } });

  if (!exists(runDir, 'competitors.json')) {
    const c = await discovery.discover(runDir, o);
    log({ step: 'discovery', decision: 'proposed_competitors', reason: `Found ${c.sites.length} candidate sites (${c.source}).`, input: { sites: c.sites.map((s) => s.id) } });
  }
  const a1 = approvals().competitors;
  if (!a1) return waitOnce('competitors', 'Waiting for the user to approve the competitor list.');
  if (!a1.approved) return rejected('competitors');

  if (!exists(runDir, 'captures/self/home.json')) {
    const r = await discovery.capture(runDir, o);
    log({ step: 'capture', decision: 'captured', reason: `Captured pages for ${r.sites.length} sites.`, input: r });
  }
  if (!exists(runDir, 'patterns.json')) {
    const p = await patterns.run(runDir, o);
    log({ step: 'patterns', decision: 'ranked_gaps', reason: `Ranked ${p.patterns.length} patterns our shop lacks.`, input: { top: p.patterns.slice(0, 5).map((x) => `${x.id}:${x.type}`) } });
  }
  const a2 = approvals().patterns;
  if (!a2) return waitOnce('patterns', 'Waiting for the user to pick which patterns to build.');
  if (!a2.approved) return rejected('patterns');

  if (!exists(runDir, 'lab/aa.json')) {
    const r = await lab.aa(runDir, o);
    log({ step: 'lab', decision: 'aa_check', reason: `A/A check landed at ${r.probability.toFixed(2)} (should be near 0.5).`, data: { probability: r.probability } });
  }
  const maxRounds = brief.options?.max_revise_rounds ?? 1;
  const pats = readJson(runDir, 'patterns.json').patterns.filter((p) => a2.items.includes(p.id));
  for (const p of pats) {
    const vid = variantIdFor(p);
    for (;;) {
      let v = readJson(runDir, `variants/${vid}.json`, null);
      const res = readJson(runDir, `lab/${vid}.json`, null);
      if (!v) {
        log({ step: 'build', decision: 'build', variant_id: vid, reason: `Building ${p.title} (${p.type}) behind flag ${vid}.` });
        v = await builder.build(runDir, { patternId: p.id, variantId: vid, revision: 0, feedback: [] }, o);
        for (const at of v.attempts.filter((x) => x.error)) log({ step: 'build', decision: 'retry_build', variant_id: vid, level: 'warn', reason: `Attempt ${at.n} failed: ${at.error}. Retrying with the failure attached.` });
        log({ step: 'build', decision: v.status, variant_id: vid, reason: v.status === 'verified' ? `Verified after ${v.attempts.length} attempt(s).` : `Not built: ${v.failure_reason}` });
      }
      if (v.status !== 'verified') break;
      if (!res || res.revision < v.revision) {
        const r = await lab.score(runDir, { variantId: vid, revision: v.revision }, o);
        log({ step: 'lab', decision: r.decision, variant_id: vid, reason: `P(better)=${r.probability.toFixed(2)} from ${r.persona_count} personas.`, data: { probability: r.probability, revision: r.revision } });
        continue;
      }
      if (res.decision === 'revise' && v.revision < maxRounds) {
        const feedback = res.top_reasons.against.slice(0, 5);
        log({ step: 'revise', decision: 'revise', variant_id: vid, reason: `Score ${res.probability.toFixed(2)} is inconclusive; rebuilding with persona objections: ${feedback.join(' | ')}` });
        v = await builder.build(runDir, { patternId: p.id, variantId: vid, revision: v.revision + 1, feedback }, o);
        log({ step: 'build', decision: v.status, variant_id: vid, reason: `Revision ${v.revision}: ${v.status}.` });
        if (v.status !== 'verified') break;
        continue;
      }
      if (res.decision === 'revise') log({ step: 'decide', decision: 'ask', variant_id: vid, reason: `Still inconclusive after ${v.revision} revise round(s); the user decides at go-live.` });
      break;
    }
  }
  const a3 = approvals().golive;
  if (!a3) return waitOnce('golive', 'Lab done. Waiting for the user to approve which variants go live and the split.');
  if (!a3.approved) return rejected('golive');

  const exp = readExperiment();
  if (exp.run_id !== brief.run_id || exp.status === 'off') {
    const split = a3.split ?? Object.fromEntries(['control', ...a3.items].map((id) => [id, 1]));
    writeExperiment({ run_id: brief.run_id, status: 'live', arms: Object.entries(split).map(([variant_id, weight]) => ({ variant_id, weight })), winner: null, updated_at: now() });
    log({ step: 'golive', decision: 'live', reason: `Live split started: ${Object.keys(split).join(', ')}.`, data: { split } });
  }
  const a4 = approvals().winner;
  if (!a4) return waitOnce('winner', 'Live test running. Waiting for the user to pick the winner.');
  if (readExperiment().status !== 'ended') {
    writeExperiment({ ...readExperiment(), status: 'ended', winner: a4.items[0], updated_at: now() });
    log({ step: 'winner', decision: 'winner', reason: `User picked ${a4.items[0]} as the winner; the split is closed.` });
    log({ step: 'done', decision: 'done', reason: 'Run complete.' });
  }
  return { state: 'done' };
}
export function readExperiment() {
  return fs.existsSync(EXPERIMENT_FILE) ? JSON.parse(fs.readFileSync(EXPERIMENT_FILE, 'utf8')) : { run_id: null, status: 'off', arms: [], winner: null, updated_at: now() };
}
export function writeExperiment(e) {
  fs.mkdirSync(path.dirname(EXPERIMENT_FILE), { recursive: true });
  fs.writeFileSync(EXPERIMENT_FILE + '.tmp', JSON.stringify(e, null, 2));
  fs.renameSync(EXPERIMENT_FILE + '.tmp', EXPERIMENT_FILE);
}
