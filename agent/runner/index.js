// File-driven coordinator. Approvals are exclusively owned by the user/console.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { readJson, writeJson, exists, now, validate } from '../../lib/contracts.js';
import { appendLog, readLog } from '../../lib/log.js';
import { ROOT } from '../../lib/env.js';
import { acquireLock } from './lock.js';
import { publishVariant } from '../../lib/publish.js';
const stubbed = (name) => { const s = process.env.STAGES || ''; return s === 'stub' || (s.startsWith('stub:') && s.slice(5).split(',').includes(name)); };
const load = (name) => import(process.env.STAGES_DIR ? pathToFileURL(path.resolve(process.env.STAGES_DIR, `${name}.js`)).href : stubbed(name) ? `../stubs/${name}.js` : `../${name}/index.js`);
const [discovery, patterns, builder, lab] = await Promise.all(['discovery', 'patterns', 'builder', 'lab'].map(load));
export const EXPERIMENT_FILE = process.env.EXPERIMENT_FILE || path.join(ROOT, 'shop/data/experiment.json');
const hash = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 20);
const variantIdFor = (p) => `v-${p.id}-${p.type.replace(/_/g, '-')}`;
const validFile = (dir, file, schema) => { try { return validate(schema, readJson(dir, file)); } catch { return null; } };

export async function advance(runDir, opts = {}) {
  const release = opts.lockHeld ? () => {} : acquireLock(runDir);
  try { return await advanceLocked(runDir, opts); } finally { release(); }
}
async function advanceLocked(runDir, opts) {
  const brief = validate('brief', readJson(runDir, 'brief.json'));
  const entries = readLog(runDir);
  const keys = new Set(entries.map((e) => e.data?.event_key).filter(Boolean));
  const once = (key, e) => {
    if (keys.has(key)) return;
    appendLog(runDir, { input: {}, ...e, data: { ...e.data, event_key: key } });
    keys.add(key);
  };
  const o = { ...opts, offline: Boolean(brief.options?.offline || opts.offline), log: (e) => once(`stage:${hash(e)}`, e) };
  const approvals = () => validate('approvals', readJson(runDir, 'approvals.json', {}));
  const wait = (gate, reason, context = '') => {
    once(`wait:${gate}:${context}`, { step: 'approval', decision: 'wait_approval', reason, input: { gate }, data: { gate } });
    return { state: 'waiting', waiting: gate };
  };
  const rejected = (gate, a) => {
    once(`reject:${gate}:${hash(a)}`, { step: 'approval', decision: 'rejected', reason: `You rejected the ${gate} approval, so this run has stopped.`, input: { gate } });
    return { state: 'stopped', rejected: gate };
  };
  once('start', { step: 'start', decision: 'start', reason: `Run started for ${brief.shop_url}.`, input: { category: brief.category, country: brief.country } });
  if (!exists(runDir, 'competitors.json')) await discovery.discover(runDir, o);
  const comps = readJson(runDir, 'competitors.json');
  const research = brief.options?.lucky ? validFile(runDir, 'research.json', 'research') : null;
  if (research) once('research', { step: 'research', decision: 'research_findings', reason: `Read ${new Set(research.findings.flatMap((f) => f.sources.map((x) => x.url))).size} studies and benchmarks: ${research.findings.length} conversion practices with evidence, ${research.findings.filter((f) => f.strength === 'strong').length} strongly supported.`, input: { findings: research.findings.map((f) => `${f.id}:${f.pattern_type}:${f.strength}`) } });
  const inspiration = comps.sites.filter((s) => s.kind === 'inspiration');
  if (inspiration.length) once('inspiration', { step: 'discovery', decision: 'proposed_inspiration', reason: `Also suggesting ${inspiration.length} top-performing shops outside your niche to learn from: ${inspiration.map((s) => s.name).join(', ')}.`, input: { sites: inspiration.map((s) => s.id) } });
  once('discovered', { step: 'discovery', decision: 'proposed_competitors', reason: `Found ${comps.sites.length} candidate shops for you to review.`, input: { sites: comps.sites.map((s) => s.id) } });
  const a1 = approvals().competitors;
  if (!a1) return wait('competitors', 'Waiting for you to approve the competitor list.');
  if (!a1.approved) return rejected('competitors', a1);
  const captureKey = hash({ approval: a1, sites: comps.sites.map((s) => [s.id, s.url]) });
  if (readJson(runDir, 'runner/capture.json', {}).key !== captureKey) {
    await discovery.capture(runDir, o);
    writeJson(runDir, 'runner/capture.json', { key: captureKey });
  }
  const usable = [], skipped = [];
  for (const s of comps.sites.filter((s) => a1.items.includes(s.id))) {
    const pages = ['home', 'category', 'product', 'cart'].map((p) => validFile(runDir, `captures/${s.id}/${p}.json`, 'capture'));
    if (pages.some((p) => p?.status === 'ok')) { if (s.kind === 'competitor') usable.push(s.id); }
    else {
      skipped.push(s.id);
      once(`skip:${captureKey}:${s.id}`, { step: 'capture', decision: 'skip_blocked_site', reason: `We could not read ${s.name}, so it will not influence the patterns.`, input: { site: s.id, statuses: pages.map((p) => p?.status ?? 'missing') } });
    }
  }
  if (usable.length < 2) return wait('competitors', 'Fewer than two competitor shops could be read; replace the unavailable sites and approve the revised list.', captureKey);
  once(`captured:${captureKey}`, { step: 'capture', decision: 'captured', reason: `We can compare ${usable.length} competitor shops and skip ${skipped.length} unavailable sites.`, input: { usable, skipped } });
  if (!exists(runDir, 'patterns.json')) await patterns.run(runDir, { ...o, usableSiteIds: usable });
  const pats = readJson(runDir, 'patterns.json').patterns;
  once('patterns', { step: 'patterns', decision: 'ranked_gaps', reason: `Ranked ${pats.length} possible improvements for your shop.`, input: { patterns: pats.map((p) => p.id) } });
  const a2 = approvals().patterns;
  if (!a2) return wait('patterns', 'Waiting for you to choose the patterns to build.');
  if (!a2.approved) return rejected('patterns', a2);
  let aa = validFile(runDir, 'lab/aa.json', 'lab-result');
  if (!aa) aa = await lab.aa(runDir, o);
  const lowConfidence = aa.probability < 0.35 || aa.probability > 0.65;
  once('aa', { step: 'lab', decision: lowConfidence ? 'aa_warning' : 'aa_check', level: lowConfidence ? 'warn' : 'info', reason: lowConfidence ? 'The identical-page test looks biased, so treat lab recommendations with extra caution.' : 'The identical-page test is near an even split, as expected.', input: { probability: aa.probability }, data: { low_confidence: lowConfidence } });
  const maxRounds = brief.options?.max_revise_rounds ?? 1;
  const selected = pats.filter((p) => a2.items.includes(p.id));
  async function processPattern(p) {
    const vid = variantIdFor(p);
    if (p.needs_facts) {
      once(`facts:${vid}`, { step: 'build', decision: 'needs_facts', variant_id: vid, reason: `We need verified shop facts before building ${p.title}.`, input: { pattern: p.id }, data: { facts_note: p.facts_note } });
      return;
    }
    for (;;) {
      let v = validFile(runDir, `variants/${vid}.json`, 'variant');
      let res = validFile(runDir, `lab/${vid}.json`, 'lab-result');
      const recordLab = (result, variant) => {
        const decision = result.decision === 'revise' && variant.revision >= maxRounds ? 'ask' : result.decision;
        once(`lab:${vid}:${result.revision}`, { step: 'lab', decision, variant_id: vid, reason: ({ promote: 'Shoppers preferred this variant, so we recommend including it in the live test.', drop: 'Shoppers preferred the current shop, so we recommend leaving this variant out.', revise: 'The result is unclear, so we will improve this variant using shopper feedback.', ask: 'The result is still unclear, so you will decide whether this variant goes live.' })[decision], input: { probability: result.probability, personas: result.persona_count, revision: result.revision }, data: { low_confidence: lowConfidence } });
        return decision;
      };
      // Reconcile an already-written lab result before acting on its revision request.
      if (v?.status === 'verified' && res?.revision === v.revision) recordLab(res, v);
      let revision = v?.revision ?? 0, feedback = v?.revise_feedback ?? [];
      const shouldRevise = v?.status === 'verified' && res?.revision === revision && res.decision === 'revise' && revision < maxRounds;
      if (shouldRevise) {
        feedback = res.top_reasons.against.slice(0, 5);
        revision++;
        once(`revise:${vid}:${revision}`, { step: 'revise', decision: 'revise', variant_id: vid, reason: `We will revise ${p.title} using shoppers' objections before testing it again.`, input: { revision, objections: feedback } });
      }
      if (!v || v.status === 'building' || shouldRevise) {
        once(`build:${vid}:${revision}`, { step: 'build', decision: 'build', variant_id: vid, reason: `Building ${p.title} so shoppers can compare it with your current shop.`, input: { revision, pattern: p.id } });
        if (v?.status === 'building') once(`recover:${vid}:${revision}`, { step: 'build', decision: 'resume_build', variant_id: vid, reason: 'The previous build was interrupted, so we are rebuilding it safely.', input: { revision } });
        v = await builder.build(runDir, { patternId: p.id, variantId: vid, revision, feedback, ...o }, o);
      }
      for (const at of v.attempts) if (at.error || Object.values(at.checks).some((c) => c?.pass === false)) once(`retry:${vid}:${v.revision}:${at.n}`, { step: 'build', decision: at.n < v.attempts.length ? 'retry_build' : 'failed_attempt', variant_id: vid, reason: at.n < v.attempts.length ? `Build attempt ${at.n} failed a check, so the builder tried again with that failure as feedback.` : `Build attempt ${at.n} failed a check and the builder stopped.`, input: { revision: v.revision, attempt: at.n, error: at.error } });
      once(`built:${vid}:${v.revision}:${v.status}`, { step: 'build', decision: v.status, variant_id: vid, reason: v.status === 'verified' ? `${p.title} passed its build, shopping, visibility and phone checks.` : `${p.title} could not be verified and will stay out of the live test.`, input: { revision: v.revision, attempts: v.attempts.length } });
      if (v.status !== 'verified') return;
      await publishOnce(runDir, brief, vid, v, p, once);
      res = validFile(runDir, `lab/${vid}.json`, 'lab-result');
      if (!res || res.revision !== v.revision) {
        // A killed lab may have left an incomplete result that the stage itself reads.
        if (!res && exists(runDir, `lab/${vid}.json`)) fs.unlinkSync(path.join(runDir, `lab/${vid}.json`));
        res = await lab.score(runDir, { variantId: vid, revision: v.revision }, o);
      }
      const decision = recordLab(res, v);
      if (decision !== 'revise') return;
    }
  }
  let next = 0;
  const worker = async () => { while (next < selected.length) await processPattern(selected[next++]); };
  const workers = await Promise.allSettled([worker(), worker()]);
  const failure = workers.find((r) => r.status === 'rejected');
  if (failure) throw failure.reason;
  const a3 = approvals().golive;
  if (!a3) return wait('golive', 'Lab testing is complete; approve the variants and traffic split to go live.');
  if (!a3.approved) return rejected('golive', a3);
  const allowed = new Set(a3.items);
  for (const [id, decision] of Object.entries(a3.overrides ?? {})) { if (decision === 'promote') allowed.add(id); else allowed.delete(id); }
  allowed.delete('control');
  for (const id of allowed) {
    const v = validFile(runDir, `variants/${id}.json`, 'variant');
    if (!v || v.status !== 'verified' || !selected.some((p) => !p.needs_facts && variantIdFor(p) === id)) throw new Error(`Go-live variant ${id} is not an approved, verified build`);
  }
  const split = a3.split ?? Object.fromEntries(['control', ...allowed].map((id) => [id, 1]));
  if (Object.entries(split).some(([id, w]) => (id !== 'control' && !allowed.has(id)) || !Number.isFinite(w) || w < 0) || !Object.values(split).some((w) => w > 0)) throw new Error('Go-live split must contain only approved arms and positive total traffic');
  let exp = readExperiment();
  // One live test per shop: never take over another run's live split (it would mix both tests' visitors).
  if (exp.run_id && exp.run_id !== brief.run_id && ['live', 'paused'].includes(exp.status)) {
    once(`blocked_live:${exp.run_id}`, { step: 'golive', decision: 'wait_other_live_test', level: 'warn', reason: `Another test (${exp.run_id}) is still live on this shop. Pick its winner to end it, and this test goes live automatically.`, input: { live_run: exp.run_id, arms: exp.arms.map((a) => a.variant_id) } });
    return { state: 'waiting', waiting: 'other_live_test' };
  }
  if (exp.run_id !== brief.run_id || exp.status === 'off') {
    exp = { run_id: brief.run_id, status: 'live', arms: Object.entries(split).map(([variant_id, weight]) => ({ variant_id, weight })), winner: null, updated_at: now() };
    writeExperiment(exp);
  }
  once('golive', { step: 'golive', decision: 'live', reason: `Your approved traffic split is active for ${exp.arms.length} arms.`, input: { split }, data: { overrides: a3.overrides ?? {} } });
  for (const arm of exp.arms.filter((a) => a.paused)) once(`paused:${arm.variant_id}:${exp.updated_at}`, { step: 'live', decision: 'kill_switch_pause', variant_id: arm.variant_id, reason: 'The kill switch paused this variant to protect shoppers.', input: { status: exp.status } });
  if (exp.status === 'paused') once(`paused:${exp.updated_at}`, { step: 'live', decision: 'kill_switch_pause', reason: 'The live experiment is paused to protect shoppers.', input: { status: exp.status } });
  const a4 = approvals().winner;
  if (!a4) {
    await pollResults(runDir, brief, once, opts);
    return wait('winner', 'The live test is running; choose a winner when you are ready.');
  }
  if (!a4.approved) return rejected('winner', a4);
  if (a4.items.length !== 1 || !exp.arms.some((a) => a.variant_id === a4.items[0])) throw new Error('Winner must be one arm of this experiment');
  if (exp.status !== 'ended') writeExperiment({ ...exp, status: 'ended', winner: a4.items[0], updated_at: now() });
  once('winner', { step: 'winner', decision: 'winner', reason: `You chose ${a4.items[0]} as the winner, so the live test has ended.`, input: { winner: a4.items[0] } });
  once('done', { step: 'done', decision: 'done', reason: 'Your experiment is complete.' });
  return { state: 'done' };
}
async function pollResults(runDir, brief, once, opts) {
  // Stub/offline runs never contact a deployed shop; tests may inject a fetch.
  if (!opts.fetch && (process.env.STAGES === 'stub' || process.env.STAGES_DIR || opts.offline || brief.options?.offline)) return;
  const state = readJson(runDir, 'runner/live.json', {});
  if (Date.now() - (state.polled_at ?? 0) < 30000) return;
  state.polled_at = Date.now();
  try {
    const url = new URL('/api/results', process.env.SHOP_URL || brief.shop_url);
    url.searchParams.set('run_id', brief.run_id);
    const response = await (opts.fetch ?? fetch)(url, { signal: AbortSignal.timeout(1500) });
    if (!response.ok) throw new Error(`Results HTTP ${response.status}`);
    const result = await response.json();
    if (!Array.isArray(result.arms)) throw new Error('Invalid results');
    const summary = { metric: result.metric, arms: result.arms.map(({ variant_id, visitors, views, add_to_cart, checkout, rate, ci_low, ci_high }) => ({ variant_id, visitors, views, add_to_cart, checkout, rate, ci_low, ci_high })).sort((a, b) => a.variant_id.localeCompare(b.variant_id)) };
    const signature = hash(summary);
    if (signature !== state.signature) once(`results:${signature}`, { step: 'live', decision: 'results_updated', reason: 'New live shopping results are available for this experiment.', input: summary });
    state.signature = signature;
  } catch { /* Shop outages must not interrupt approval polling. */ }
  writeJson(runDir, 'runner/live.json', state);
}
export function readExperiment() {
  return fs.existsSync(EXPERIMENT_FILE) ? validate('experiment', JSON.parse(fs.readFileSync(EXPERIMENT_FILE, 'utf8'))) : { run_id: null, status: 'off', arms: [], winner: null, updated_at: now() };
}
export function writeExperiment(e) {
  validate('experiment', e);
  writeJson(path.dirname(EXPERIMENT_FILE), path.basename(EXPERIMENT_FILE), e);
}

/** Push the verified variant's code to GitHub once per revision (PUBLISH_VARIANTS=1); record it in publish.json. */
async function publishOnce(runDir, brief, vid, v, p, once) {
  if (process.env.PUBLISH_VARIANTS !== '1') return;
  const file = path.join(runDir, 'publish.json');
  const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { variants: {} };
  const key = `${vid}@r${v.revision}`;
  if (state.variants[key]?.ok) return;
  const srcDir = path.join(process.env.SHOP_VARIANTS_DIR || path.join(ROOT, 'shop/variants'), vid);
  if (!fs.existsSync(srcDir)) return;
  const r = await publishVariant({ runId: brief.run_id, variantId: vid, revision: v.revision, srcDir, title: p.title });
  state.branch = r.branch || state.branch;
  state.variants[key] = { ...r, variant_id: vid, revision: v.revision, at: now() };
  fs.writeFileSync(file, JSON.stringify(state, null, 2));
  if (r.ok) once(`publish:${key}`, { step: 'build', decision: 'published_code', variant_id: vid, reason: `The code for ${p.title} is saved on GitHub (branch ${r.branch}).`, input: { revision: v.revision, commit: r.commit?.slice(0, 7) }, data: { url: r.url, commit_url: r.commit_url } });
  else once(`publish-fail:${key}`, { step: 'build', decision: 'publish_failed', level: 'warn', variant_id: vid, reason: 'Could not save this variant\'s code to GitHub; the test continues without it.', input: { revision: v.revision }, data: { error: r.error } });
}
