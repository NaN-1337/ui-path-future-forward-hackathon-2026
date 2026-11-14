// Autopilot: the owner's standing approval for scheduled runs ("Run on its own"). At each gate the console checks that
// gate's rule; when it passes, the console (never the runner or a stage) writes that gate's approval exactly as the
// owner's panel would send it, with by "auto-rule", who set the rule, when, and the evidence. When a check fails the
// run waits for the owner at that gate, as it always did, and the reason is shown (runs/<id>/autopilot.json).
// Rules (defaults in AUTOPILOT_DEFAULTS, the owner sets them per shop):
//   competitors: the agent's own pre-ticked list, when at least 2 shops like yours are on it (a second ask, after
//                too few could be read, always goes to the owner);
//   patterns:    the top ideas by score (max_ideas, 3; never more than 4) scoring ≥ min_idea_score, new per the
//                history book and buildable (no facts the shop can't back);
//   go-live:     only variants that passed every builder check (design included), lab decision promote with no trust
//                flags, and only if the fairness (A/A) check passed. Control keeps 50%, the rest is split evenly.
//                None qualifies: the run ends "nothing passed the lab" (no live test);
//   winner:      only when the separate "Automatically make a clear winner permanent" (auto_adopt_winner, off by
//                default) is also on: real visitors only (public/js/autoadopt.js), a variant, not paused, beats the
//                current shop with ≥ min_confidence and every version has min_visitors_per_version. After max_live_days
//                without a clear winner the test ends keeping the current shop. Off: the owner always picks the winner.
import fs from 'node:fs';
import path from 'node:path';
import { runDir } from '../../lib/paths.js';
import { summarizeHistory, patternKey } from '../../lib/history.js';
import { defaultForm } from '../public/js/views/approvals.js';
import { fairnessOk } from '../public/js/labwords.js';
import { autoAdoptCheck, AUTOPILOT_DEFAULTS as SHOP_DEFAULTS } from '../public/js/autoadopt.js';

export const AUTOPILOT_DEFAULTS = { ...SHOP_DEFAULTS, min_idea_score: 0.5 };
const SETTLED = ['adopted', 'won_live', 'lost_live', 'beat_control_not_picked', 'dropped'];
const DAY = 86400000;
const pct1 = (x) => `${(x * 100).toFixed(1)}%`;

// ---------- the run's autopilot file (console-owned): take-over and the reason it waits ----------
const fileOf = (runId) => path.join(runDir(runId), 'autopilot.json');
export function readRunAutopilot(runId) {
  try {
    return JSON.parse(fs.readFileSync(fileOf(runId), 'utf8'));
  } catch {
    return {};
  }
}
export function writeRunAutopilot(runId, patch) {
  const next = { ...readRunAutopilot(runId), ...patch, updated_at: new Date().toISOString() };
  const f = fileOf(runId);
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  fs.renameSync(tmp, f);
  return next;
}
export { autopilotOf } from './autopilot-state.js';

const lead = (rule) => `Approved automatically by your rule (set by ${rule.set_by || 'the owner'}${rule.set_at ? ` on ${String(rule.set_at).slice(0, 10)}` : ''})`;
/** The winner rule's own record: who turned on "make a clear winner permanent", and when. */
const winnerLead = (rule) => `Made permanent automatically by your rule (set by ${rule.winner_set_by || rule.set_by || 'the owner'}${rule.winner_set_at || rule.set_at ? ` on ${String(rule.winner_set_at || rule.set_at).slice(0, 10)}` : ''})`;

// ---------- one rule per gate. Each returns { ok, body, evidence } or { ok: false, reason } (or { end: true, … }) ----------
export function decideCompetitors(run, rule) {
  if (run.approvals?.competitors) return { ok: false, reason: 'The agent asked again about the shops (too few could be read), so this one is yours to decide.' };
  const form = defaultForm(run, 'competitors');
  const sites = run.competitors?.sites || [];
  const like = sites.filter((s) => s.kind === 'competitor' && form.items.includes(s.id));
  if (like.length < 2) return { ok: false, reason: `Only ${like.length} ${like.length === 1 ? 'shop' : 'shops'} like yours ${like.length === 1 ? 'was' : 'were'} found; autopilot needs at least 2.` };
  const names = sites.filter((s) => form.items.includes(s.id)).map((s) => s.name);
  return {
    ok: true,
    body: { approved: true, items: form.items, comment: `${lead(rule)}: the agent’s own selection of ${form.items.length} shops (${names.join(', ')}); ${like.length} are shops like yours.` },
    evidence: { selected: form.items, competitors: like.map((s) => ({ id: s.id, score: s.score ?? null })) },
  };
}

export function decidePatterns(run, rule, past = null) {
  const hist = past || summarizeHistory(run.shop?.registry_id || run.shop?.id || '', { excludeRunId: run.run_id });
  const max = Math.min(4, Math.max(1, rule.max_ideas ?? 3));
  const min = rule.min_idea_score ?? 0.5;
  const pats = run.patterns?.patterns || [];
  const ok = [...pats]
    .filter((p) => !p.needs_facts && !p.we_have && typeof p.score === 'number' && p.score >= min && !SETTLED.includes((p.history?.outcome) || hist[patternKey(p)]?.outcome))
    .sort((a, b) => b.score - a.score || a.rank - b.rank)
    .slice(0, max);
  if (!ok.length) return { ok: false, reason: `No idea scores ${min} or more and is new for this shop.` };
  return {
    ok: true,
    body: { approved: true, items: ok.map((p) => p.id), comment: `${lead(rule)}: the top ${ok.length} new ${ok.length === 1 ? 'idea' : 'ideas'} scoring ${min} or more (${ok.map((p) => `${p.title} ${p.score.toFixed(2)}`).join(', ')}).` },
    evidence: { ideas: ok.map((p) => ({ id: p.id, key: patternKey(p), score: p.score })), min_idea_score: min, max_ideas: max },
  };
}

/** Variants that may go live on their own: every builder check passed (design too), promoted, no trust flags. */
export function qualifyingVariants(run) {
  return Object.values(run.phases || {})
    .filter((p) => p.phase === 'scored')
    .filter((p) => {
      const v = run.variants?.[p.variant_id];
      const r = run.lab?.results?.[p.variant_id];
      const checks = Object.values(v?.checks || {});
      return v?.status === 'verified' && checks.every((c) => !c || c.pass !== false) && (p.decision || r?.decision) === 'promote' && !(r?.flags || []).length;
    })
    .map((p) => p.variant_id);
}
/** Control 50%, the other half split evenly (whole percentages that add up to 100, like the panel's). */
export function autopilotSplit(items) {
  const split = { control: 50 };
  const each = Math.floor(50 / items.length);
  items.forEach((id, i) => (split[id] = each + (i < 50 - each * items.length ? 1 : 0)));
  return split;
}
export function decideGolive(run, rule) {
  const fair = fairnessOk(run.lab?.aa);
  const items = fair === true ? qualifyingVariants(run) : [];
  if (!items.length) {
    const why = fair !== true ? 'the fairness check of the shopper panel did not pass, so the lab’s results can’t be trusted on their own' : 'no variant passed every builder check and was recommended by the lab without a warning';
    return { ok: true, end: true, body: { approved: false, items: [], comment: `Nothing passed the lab: ${why}. ${lead(rule).replace('Approved automatically', 'Ended automatically')}; no live test.` }, evidence: { fairness_ok: fair, qualifying: [] } };
  }
  const split = autopilotSplit(items);
  const names = items.map((id) => run.phases[id]?.title || id);
  return {
    ok: true,
    body: { approved: true, items, split, comment: `${lead(rule)}: ${names.join(', ')} passed every check and the lab recommends ${items.length === 1 ? 'it' : 'them'}; live with your current shop at 50%.` },
    evidence: { qualifying: items, split, fairness_ok: true, lab: items.map((id) => ({ id, decision: run.lab.results[id]?.decision, flags: run.lab.results[id]?.flags || [] })) },
  };
}

/**
 * Winner: arms = the live results joined with the kill switch (paused), status = the experiment's. After max_live_days
 * without a clear winner, end keeping the current shop (the panel's "Keep your current shop").
 */
export function decideWinner(run, rule, { arms = [], status = 'live', now = new Date() } = {}) {
  const c = autoAdoptCheck({ arms, status, rule });
  if (!rule.auto_adopt_winner) {
    // Autopilot never picks the winner unless the owner also turned on "Automatically make a clear winner permanent".
    return { ok: false, keep_running: true, winner_off: true, reason: c.ok ? 'Clear winner found — waiting for you to make it permanent.' : `${c.reason} You pick the winner (automatic winners are off for this shop).` };
  }
  if (c.ok) {
    const name = run.phases?.[c.leader]?.title || c.leader;
    const rel = c.control_rate > 0 ? ((c.rate - c.control_rate) / c.control_rate) * 100 : null;
    return {
      ok: true,
      body: { approved: true, items: [c.leader], adopt: true, comment: `${winnerLead(rule)}: ${name} ${rel != null ? `+${rel.toFixed(0)}%` : `+${c.lift_pts.toFixed(1)} points`} add-to-cart (${pct1(c.control_rate)} → ${pct1(c.rate)}), ${c.have} visitors per version, ${pct1(c.confidence)} sure.` },
      evidence: { variant_id: c.leader, confidence: Math.round(c.confidence * 10000) / 10000, lift_points: Math.round(c.lift_pts * 100) / 100, rate: c.rate, control_rate: c.control_rate, visitors_per_version_min: c.have, arms, rule: { min_confidence: c.min_confidence, min_visitors_per_version: c.need } },
    };
  }
  const since = run.log?.find((e) => e.step === 'golive' && e.decision === 'live')?.ts || run.approvals?.golive?.at;
  const days = since ? (now - new Date(since)) / DAY : 0;
  const maxDays = rule.max_live_days ?? 14;
  if (since && days >= maxDays) {
    return {
      ok: true,
      body: { approved: true, items: ['control'], comment: `${winnerLead(rule).replace('Made permanent automatically', 'Ended automatically')}: after ${maxDays} days live no version clearly beat your current shop (${c.reason.replace(/\.$/, '')}), so your shop stays as it is.` },
      evidence: { kept_control: true, days_live: Math.round(days * 10) / 10, max_live_days: maxDays, check: c.reason, arms },
    };
  }
  return { ok: false, keep_running: true, reason: `${c.reason} The live test keeps running${since ? ` (day ${Math.floor(days) + 1} of at most ${maxDays})` : ''}.` };
}
