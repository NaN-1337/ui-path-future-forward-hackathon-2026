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
import { appendHistory, patternKey, mirrorHistory, summarizeHistory } from '../../lib/history.js';
import { shopForBrief, shopPaths } from '../../lib/shops.js';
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
  // History book: each event once per run (keys persisted next to the runner's own state). Never fails the run.
  const shopId = shopForBrief(brief).id;
  const histKeysFile = path.join(runDir, 'runner', 'history-keys.json');
  const histKeys = new Set(fs.existsSync(histKeysFile) ? JSON.parse(fs.readFileSync(histKeysFile, 'utf8')) : []);
  const hist = (key, e) => {
    if (histKeys.has(key) || process.env.HISTORY === 'off') return;
    try {
      appendHistory(shopId, { run_id: brief.run_id, ...e });
      histKeys.add(key);
      fs.mkdirSync(path.dirname(histKeysFile), { recursive: true });
      fs.writeFileSync(histKeysFile, JSON.stringify([...histKeys]));
    } catch (err) { once(`history-fail:${key}`, { step: 'error', decision: 'history_failed', level: 'warn', reason: 'Could not update the shop history book.', data: { error: String(err.message).slice(0, 200) } }); }
  };
  const approvals = () => validate('approvals', readJson(runDir, 'approvals.json', {}));
  const wait = (gate, reason, context = '') => {
    once(`wait:${gate}:${context}`, { step: 'approval', decision: 'wait_approval', reason, input: { gate }, data: { gate } });
    return { state: 'waiting', waiting: gate };
  };
  const rejected = (gate, a) => {
    // by "auto-rule": the console ended the run on the owner's standing rule (autopilot); its comment says why.
    const auto = a.by === 'auto-rule' && a.comment;
    once(`reject:${gate}:${hash(a)}`, { step: 'approval', decision: 'rejected', reason: auto ? a.comment : `You rejected the ${gate} approval, so this run has stopped.`, input: { gate, ...(auto ? { by: 'auto-rule' } : {}) } });
    return { state: 'stopped', rejected: gate };
  };
  // Owner pressed "Stop run" (console writes runs/<id>/stop.json): end here, whatever step we are in.
  const stopReq = readJson(runDir, 'stop.json', null);
  if (stopReq) {
    const e = readExperiment();
    if (e.run_id === brief.run_id && ['live', 'paused'].includes(e.status)) writeExperiment({ ...e, status: 'ended', winner: 'control', updated_at: now() });
    once('stopped_by_owner', { step: 'done', decision: 'stopped_by_owner', level: 'warn', reason: `${stopReq.by || 'The owner'} stopped this run${stopReq.reason ? `: ${stopReq.reason}` : ''}. Nothing more will be built or tested${e.run_id === brief.run_id && e.status !== 'off' ? ', and the live test was ended (everyone sees your current shop)' : ''}.`, input: { at: stopReq.at } });
    return { state: 'stopped', stopped_by_owner: true };
  }
  hist('run_started', { event: 'run_started', data: { shop_url: brief.shop_url, lucky: Boolean(brief.options?.lucky) } });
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
  hist('patterns_proposed', { event: 'patterns_proposed', data: { patterns: pats.map((p) => ({ key: patternKey(p), id: p.id, title: p.title, rank: p.rank, score: p.score, origin: p.origin ?? 'niche', needs_facts: p.needs_facts })) } });
  // Thresholds (brief.options.guards, scheduled runs): too few new ideas worth testing ends the run here, before the
  // patterns approval. Approvals are never written; the owner is simply not asked about a list with nothing new on it.
  const guards = brief.options?.guards;
  if (guards?.min_new_ideas > 0 && !approvals().patterns) {
    const minScore = guards.min_idea_score ?? 0;
    const past = summarizeHistory(shopId, { excludeRunId: brief.run_id });
    const SETTLED = ['adopted', 'won_live', 'lost_live', 'beat_control_not_picked', 'dropped'];
    const strong = pats.filter((p) => !p.needs_facts && typeof p.score === 'number' && p.score >= minScore);
    const fresh = strong.filter((p) => !SETTLED.includes(past[patternKey(p)]?.outcome));
    const input = { min_idea_score: minScore, min_new_ideas: guards.min_new_ideas, strong: strong.map((p) => p.id), new: fresh.map((p) => p.id), settled: strong.filter((p) => !fresh.includes(p)).map((p) => `${p.id}:${past[patternKey(p)].outcome}`) };
    if (fresh.length < guards.min_new_ideas) {
      once('nothing_new', { step: 'done', decision: 'nothing_new', reason: `Ended: nothing new worth testing. ${fresh.length} of ${pats.length} ideas score ${minScore} or more and are new for this shop (${strong.length - fresh.length} strong ones were already adopted, won, lost or dropped before); this run needs at least ${guards.min_new_ideas}.`, input });
      return { state: 'done', nothing_new: true };
    }
    once('ideas_checked', { step: 'patterns', decision: 'ideas_checked', reason: `${fresh.length} new ideas score ${minScore} or more (at least ${guards.min_new_ideas} needed), so the run goes on.`, input });
  }
  if (shopForBrief(brief).external) {
    // A site that is not on this server: we can analyse it, but never build into or go live on one of our shops for it.
    once('analysis_only', { step: 'done', decision: 'analysis_only', reason: `Analysis complete. ${new URL(brief.shop_url).hostname} isn't running on Splitpath, so building variants and live tests need the Splitpath snippet on that site; the ranked ideas above are your result.`, input: { patterns: pats.length } });
    return { state: 'done', analysis_only: true };
  }
  const a2 = approvals().patterns;
  if (a2?.approved) hist('patterns_selected', { event: 'patterns_selected', data: { keys: pats.filter((p) => a2.items.includes(p.id)).map(patternKey) } });
  if (!a2) return wait('patterns', 'Waiting for you to choose the patterns to build.');
  if (!a2.approved) return rejected('patterns', a2);
  // Every run builds (or reuses, when the shop and brief are unchanged) its own shopper panel before the lab starts.
  if (typeof lab.preparePersonas === 'function') {
    const pool = await lab.preparePersonas(runDir, { ...o, quiet: true });
    once('personas', { step: 'lab', decision: pool.status === 'generated' ? 'personas_built' : 'personas_reused', reason: pool.summary || 'Prepared the shopper panel for this run.', input: { shop: pool.ref?.shop_id, shoppers: pool.personas?.length, status: pool.status }, data: { file: pool.ref?.file, cost_usd: pool.cost_usd ?? 0 } });
  }
  let aa = validFile(runDir, 'lab/aa.json', 'lab-result');
  if (!aa) aa = await lab.aa(runDir, o);
  const aaConf = aa.confidence ?? aa.probability;
  const lowConfidence = aa.aa_ok === false || (aa.aa_ok === undefined && (aaConf < 0.35 || aaConf > 0.65));
  once('aa', { step: 'lab', decision: lowConfidence ? 'aa_warning' : 'aa_check', level: lowConfidence ? 'warn' : 'info', reason: lowConfidence ? 'The identical-page test looks biased, so treat lab recommendations with extra caution.' : 'The identical-page test is near an even split, as expected.', input: { confidence: aaConf, flags: aa.flags ?? [] }, data: { low_confidence: lowConfidence } });
  const maxRounds = brief.options?.max_revise_rounds ?? 1;
  const selected = pats.filter((p) => a2.items.includes(p.id));
  async function processPattern(p) {
    if (exists(runDir, 'stop.json')) return; // owner stopped the run: start nothing new
    const vid = variantIdFor(p);
    if (p.needs_facts) {
      once(`facts:${vid}`, { step: 'build', decision: 'needs_facts', variant_id: vid, reason: `We need verified shop facts before building ${p.title}.`, input: { pattern: p.id }, data: { facts_note: p.facts_note } });
      return;
    }
    for (;;) {
      let v = validFile(runDir, `variants/${vid}.json`, 'variant');
      let res = validFile(runDir, `lab/${vid}.json`, 'lab-result');
      const recordLab = (result, variant) => {
        const blocked = fs.existsSync(path.join(runDir, 'variants', 'history', `${vid}-r${variant.revision + 1}-failed.json`));
        const decision = result.decision === 'revise' && (variant.revision >= maxRounds || blocked) ? 'ask' : result.decision;
        hist(`lab:${vid}:${result.revision}`, { event: 'lab_scored', pattern_key: patternKey(p), pattern_id: p.id, variant_id: vid, title: p.title, data: { probability: result.probability, confidence: result.confidence ?? null, effect_points: result.effect_points ?? null, flags: result.flags ?? [], decision, revision: result.revision, persona_count: result.persona_count } });
        once(`lab:${vid}:${result.revision}`, { step: 'lab', decision, variant_id: vid, reason: [(({ promote: 'Shoppers preferred this variant, so we recommend including it in the live test.', drop: 'Shoppers preferred the current shop, so we recommend leaving this variant out.', revise: 'The result is unclear, so we will improve this variant using shopper feedback.', ask: 'The result is still unclear, so you will decide whether this variant goes live.' })[decision]), result.decision_reasons?.[0]].filter(Boolean).join(' '), input: { confidence: result.confidence ?? result.probability, effect_points: result.effect_points ?? null, picks: result.picks ?? null, flags: result.flags ?? [], personas: result.persona_count, revision: result.revision }, data: { low_confidence: lowConfidence } });
        return decision;
      };
      // Reconcile an already-written lab result before acting on its revision request.
      if (v?.status === 'verified' && res?.revision === v.revision) recordLab(res, v);
      let revision = v?.revision ?? 0, feedback = v?.revise_feedback ?? [];
      // A revise round that could not be built is not retried: the last working version stays and the owner decides.
      const histDir = path.join(runDir, 'variants', 'history');
      const failedRound = (r) => fs.existsSync(path.join(histDir, `${vid}-r${r}-failed.json`));
      const shouldRevise = v?.status === 'verified' && res?.revision === revision && res.decision === 'revise' && revision < maxRounds && !failedRound(revision + 1);
      if (shouldRevise) {
        fs.mkdirSync(histDir, { recursive: true });
        fs.writeFileSync(path.join(histDir, `${vid}-r${revision}.json`), JSON.stringify(v, null, 2)); // last working version
        feedback = res.top_reasons.against.slice(0, 5);
        revision++;
        once(`revise:${vid}:${revision}`, { step: 'revise', decision: 'revise', variant_id: vid, reason: `We will revise ${p.title} using shoppers' objections before testing it again.`, input: { revision, objections: feedback } });
      }
      if (!v || v.status === 'building' || shouldRevise) {
        once(`build:${vid}:${revision}`, { step: 'build', decision: 'build', variant_id: vid, reason: `Building ${p.title} so shoppers can compare it with your current shop.`, input: { revision, pattern: p.id } });
        if (v?.status === 'building') once(`recover:${vid}:${revision}`, { step: 'build', decision: 'resume_build', variant_id: vid, reason: 'The previous build was interrupted, so we are rebuilding it safely.', input: { revision } });
        v = await builder.build(runDir, { patternId: p.id, variantId: vid, revision, feedback, ...o }, o);
        const prevFile = path.join(histDir, `${vid}-r${revision - 1}.json`);
        if (revision > 0 && v.status === 'failed' && fs.existsSync(prevFile)) {
          // Keep the failed round for the record, put the last working version back (its folder is still installed).
          fs.mkdirSync(histDir, { recursive: true });
          fs.writeFileSync(path.join(histDir, `${vid}-r${revision}-failed.json`), JSON.stringify(v, null, 2));
          const prev = JSON.parse(fs.readFileSync(prevFile, 'utf8'));
          writeJson(runDir, `variants/${vid}.json`, prev);
          once(`kept:${vid}:${revision}`, { step: 'build', decision: 'kept_previous_round', level: 'warn', variant_id: vid, reason: `Round ${revision + 1} of ${p.title} could not be built, so the round-${revision} version stays. Its lab result was unclear, so you decide at go-live.`, input: { failed_revision: revision, kept_revision: prev.revision }, data: { failure: v.failure_reason } });
          v = prev;
        }
      }
      for (const at of v.attempts) if (at.error || (at.n < v.attempts.length && Object.values(at.checks).some((c) => c?.pass === false))) once(`retry:${vid}:${v.revision}:${at.n}`, { step: 'build', decision: at.n < v.attempts.length ? 'retry_build' : 'failed_attempt', variant_id: vid, reason: at.n < v.attempts.length ? `Build attempt ${at.n} failed a check, so the builder tried again with that failure as feedback.` : `Build attempt ${at.n} failed a check and the builder stopped.`, input: { revision: v.revision, attempt: at.n, error: at.error } });
      hist(`built:${vid}:${v.revision}:${v.status}`, { event: 'variant_built', pattern_key: patternKey(p), pattern_id: p.id, variant_id: vid, title: p.title, data: { status: v.status, revision: v.revision, attempts: v.attempts.length, model: v.attempts.at(-1)?.model ?? null, cost_usd: v.cost_usd ?? null } });
      once(`built:${vid}:${v.revision}:${v.status}`, { step: 'build', decision: v.status, variant_id: vid, reason: v.status === 'verified' ? (v.checks?.design?.pass === false ? `${p.title} works (build, shopping, visibility and phone checks pass) but is below the design bar; the lab and you decide.` : `${p.title} passed its build, shopping, visibility, phone and design checks.`) : `${p.title} could not be verified and will stay out of the live test.`, input: { revision: v.revision, attempts: v.attempts.length } });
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
  // Every selected idea builds and is scored at the same time (each build has its own private shop + browser).
  const parallel = Math.max(1, Math.min(selected.length, Number(process.env.BUILD_CONCURRENCY || 6)));
  const workers = await Promise.allSettled(Array.from({ length: parallel }, () => worker()));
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
  hist('went_live', { event: 'went_live', data: { arms: exp.arms.map((a) => ({ variant_id: a.variant_id, weight: a.weight })) } });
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
  if (exp.status !== 'ended') {
    const final = await fetchFinalResults(brief).catch(() => null);
    if (final) hist('live_final', { event: 'live_final', data: { arms: final.arms.map((a) => ({ variant_id: a.variant_id, visitors: a.visitors, add_to_cart: a.add_to_cart, rate: a.rate, ci_low: a.ci_low, ci_high: a.ci_high })) } });
    writeExperiment({ ...exp, status: 'ended', winner: a4.items[0], updated_at: now() });
  }
  const winner = a4.items[0];
  const adopt = winner !== 'control' && a4.adopt !== false;
  hist('winner', { event: 'winner', variant_id: winner, data: { winner, adopt } });
  if (adopt) await adoptWinner(runDir, brief, shopId, winner, hist, once);
  // by "auto-rule": the console wrote this approval from the owner's standing rule; its comment is the timeline line.
  const auto = a4.by === 'auto-rule';
  once('winner', { step: 'winner', decision: 'winner', reason: auto && a4.comment ? a4.comment : `You chose ${a4.items[0]} as the winner, so the live test has ended.`, input: { winner: a4.items[0], ...(auto ? { by: 'auto-rule', rule_set_by: a4.rule_set_by, rule_set_at: a4.rule_set_at } : {}) } });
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
  if (!fs.existsSync(EXPERIMENT_FILE)) return { run_id: null, status: 'off', arms: [], winner: null, updated_at: now() };
  const e = JSON.parse(fs.readFileSync(EXPERIMENT_FILE, 'utf8'));
  // An idle file written by an older shop engine may lack winner/updated_at; that's "off", not an error.
  if (e.status === 'off') return validate('experiment', { run_id: null, arms: [], winner: null, updated_at: now(), ...e });
  return validate('experiment', e);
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

/** Final live numbers at the moment the winner is picked (real visitors only). */
async function fetchFinalResults(brief) {
  if (brief.options?.offline || process.env.OFFLINE === '1') return null;
  const url = new URL('/api/results', process.env.SHOP_URL || brief.shop_url);
  url.searchParams.set('run_id', brief.run_id);
  const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
  return res.ok ? res.json() : null;
}
/** Make the winning variant part of the shop: copy it into the shop's adopted builtins (engine renders it for everyone). */
async function adoptWinner(runDir, brief, shopId, vid, hist, once) {
  const paths = shopPaths(shopForBrief(brief));
  const adoptedDir = process.env.ADOPTED_DIR || (paths.pack ? path.join(paths.pack, 'runtime', 'adopted') : path.join(ROOT, 'shop', 'data', 'adopted'));
  const src = path.join(process.env.SHOP_VARIANTS_DIR || paths.variantsDir, vid);
  const v = readJson(runDir, `variants/${vid}.json`, null);
  const p = readJson(runDir, 'patterns.json', { patterns: [] }).patterns.find((x) => x.id === v?.pattern_id);
  const dest = path.join(adoptedDir, vid);
  if (!fs.existsSync(dest)) {
    if (!fs.existsSync(src)) { once(`adopt-missing:${vid}`, { step: 'winner', decision: 'adopt_failed', level: 'warn', variant_id: vid, reason: 'The winning variant files are missing, so it could not be made permanent.' }); return; }
    fs.mkdirSync(adoptedDir, { recursive: true });
    fs.cpSync(src, dest, { recursive: true });
    const meta = JSON.parse(fs.readFileSync(path.join(dest, 'variant.json'), 'utf8'));
    fs.writeFileSync(path.join(dest, 'variant.json'), JSON.stringify({ ...meta, pattern_type: p?.type ?? meta.pattern_type, adopted_from: { run_id: brief.run_id, variant_id: vid, at: now() } }, null, 2));
  }
  hist(`adopted:${vid}`, { event: 'adopted', pattern_key: p ? patternKey(p) : undefined, pattern_id: p?.id, variant_id: vid, title: p?.title, data: { builtin_dir: path.relative(ROOT, dest) } });
  once(`adopted:${vid}`, { step: 'winner', decision: 'adopted', variant_id: vid, reason: `${p?.title ?? vid} is now a permanent part of your shop, and future runs know it.`, input: { variant: vid } });
  const m = mirrorHistory(shopId, { adoptedDir, message: `history: ${shopId} adopted ${vid} (run ${brief.run_id})` });
  if (m.ok) once(`history-mirror:${vid}`, { step: 'winner', decision: 'history_saved', reason: 'The shop history book is saved on GitHub.', data: { url: m.url } });
  else if (!m.skipped) once(`history-mirror-failed:${vid}`, { step: 'winner', decision: 'history_save_failed', level: 'warn', reason: 'The change is permanent here, but saving the shop history book to GitHub failed; it will be retried with the next adoption.', data: { error: m.error } });
}
