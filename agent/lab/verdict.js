// Lab verdict (v3): honest confidence, effect size, flags and the promote/revise/drop/ask rules with plain-language reasons.
// Pure functions of the saved votes (no I/O, no randomness), shared by index.js (live scoring) and rescore.js (offline re-scoring).
// Method and reasoning: agent/lab/README.md "Confidence, effect and the decision".
import { normCdf } from '../../lib/stats.js';

const envNum = (k, d) => { const v = process.env[k]; return v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v); };
/** Decision rules. LAB_PROMOTE / LAB_DROP (confidence), LAB_MIN_EFFECT (points out of 10), LAB_MIN_PICK_SHARE (share of valid votes). */
export const RULES = {
  promote: envNum('LAB_PROMOTE', 0.8),
  drop: envNum('LAB_DROP', 0.2),
  min_effect: envNum('LAB_MIN_EFFECT', 0.5),
  min_pick_share: envNum('LAB_MIN_PICK_SHARE', 0.25),
};
/** Both pages rated this low on average (1–10) → the shoppers find neither page relevant. */
export const LOW_RELEVANCE = envNum('LAB_LOW_RELEVANCE', 2.5);
/** Fewer valid votes than this (or under 75 % of the planned votes) → few_valid_votes. */
export const MIN_VALID_VOTES = 10;
/** Fewer valid votes than this share of the planned ones → decision 'ask' (unchanged from v2). */
export const MIN_VALID_SHARE = 0.5;

// ---------- per-vote score ----------
/**
 * One number per vote on [-1, 1]: half what the shopper picked (+1 variant, -1 current shop, 0 neither), half how much more
 * likely they said they would buy (rating gap, 2 points or more = full strength). Picks and ratings are two readings of the
 * same judgement, so they are combined per vote rather than turned into two probabilities and multiplied (double counting).
 */
export function voteScore(v) {
  const pick = v.pick === 'variant' ? 1 : v.pick === 'control' ? -1 : 0;
  const gap = Number(v.rating_variant) - Number(v.rating_control);
  return 0.5 * pick + 0.5 * Math.max(-1, Math.min(1, gap / 2));
}

/** Model family = provider prefix of the model id ('openai/gpt-6-luna' -> 'openai'). Votes without a model use fallbackModel. */
export const familyOf = (model) => String(model || 'unknown').split('/')[0] || 'unknown';

/** Valid votes grouped by model family: n, mean score, sum of squares, picks, mean rating gap. */
export function familyStats(votes, fallbackModel = null) {
  const by = new Map();
  for (const v of votes) {
    if (!v.valid) continue;
    const fam = familyOf(v.model || fallbackModel);
    const f = by.get(fam) ?? { family: fam, models: new Set(), scores: [], gaps: [], picks: { variant: 0, control: 0, neither: 0 } };
    f.models.add(v.model || fallbackModel || 'unknown');
    f.scores.push(voteScore(v));
    f.gaps.push(Number(v.rating_variant) - Number(v.rating_control));
    if (f.picks[v.pick] !== undefined) f.picks[v.pick]++;
    by.set(fam, f);
  }
  return [...by.values()].map((f) => {
    const n = f.scores.length;
    const mean = f.scores.reduce((a, b) => a + b, 0) / n;
    return { family: f.family, models: [...f.models], n, mean, ss: f.scores.reduce((a, b) => a + (b - mean) ** 2, 0), picks: f.picks, effect_points: f.gaps.reduce((a, b) => a + b, 0) / n };
  });
}

// ---------- confidence ----------
/** Prior scale of the between-family sd τ on the score scale (half-normal). See README for where 0.5 comes from. */
export const FAMILY_SD = () => envNum('LAB_FAMILY_SD', 0.5);
/** Per-vote noise floor: re-asking a temperature-0 model with the order swapped can move one answer by about half a step. */
export const VOTE_SD = 0.5;
/** Weak prior on the panel's average score μ ~ N(0, 1²): the score cannot exceed ±1. */
const MU_PRIOR_SD = 1;
const GRID = 800;
export const CONFIDENCE_CLAMP = [0.01, 0.99];
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const r2 = (x) => Math.round(x * 100) / 100;

/**
 * P(μ > 0): the chance that shoppers as a whole (all model families, all personas) prefer the variant.
 * Hierarchical normal model ("eight schools"): family means ȳ_f ~ N(μ, τ² + σ²/n_f), σ² = max(pooled within-family variance,
 * VOTE_SD²), τ ~ half-normal(FAMILY_SD), μ ~ N(0, 1). μ is integrated out analytically, τ on a fixed grid: deterministic.
 * One family (old single-model runs) cannot tell us τ, so its prior decides how far one model's verdict generalises: a
 * unanimous single model tops out near 0.97, while seven families that agree reach 0.99.
 */
export function panelConfidence(votes, { fallbackModel = null, familySd = FAMILY_SD() } = {}) {
  const fams = familyStats(votes, fallbackModel);
  const base = { method: 'hierarchical-normal by model family, picks+ratings score', family_sd: familySd, families: fams.map(({ ss, ...f }) => ({ ...f, mean: r4(f.mean), effect_points: r2(f.effect_points) })) };
  if (!fams.length) return { ...base, confidence: 0.5, tau: null };
  const df = fams.reduce((a, f) => a + f.n - 1, 0);
  const pooled = df > 0 ? fams.reduce((a, f) => a + f.ss, 0) / df : 0;
  const s2 = Math.max(VOTE_SD * VOTE_SD, pooled);
  const tMax = Math.max(2, 6 * familySd);
  let W = 0, P = 0, T = 0;
  for (let g = 0; g <= GRID; g++) {
    const tau = (g / GRID) * tMax;
    const prior = familySd > 0 ? Math.exp(-(tau * tau) / (2 * familySd * familySd)) : g === 0 ? 1 : 0;
    if (!prior) continue;
    let lam = 1 / (MU_PRIOR_SD * MU_PRIOR_SD), num = 0, logL = 0, q = 0;
    for (const f of fams) { const V = tau * tau + s2 / f.n; lam += 1 / V; num += f.mean / V; logL -= 0.5 * Math.log(V); q += (f.mean * f.mean) / V; }
    const mu = num / lam;
    logL += -0.5 * Math.log(lam) - 0.5 * (q - lam * mu * mu);
    const w = prior * Math.exp(logL);
    W += w; P += w * normCdf(mu * Math.sqrt(lam)); T += w * tau;
  }
  let c = W > 0 ? P / W : 0.5;
  if (fams.every((f) => Math.abs(f.mean) < 1e-12)) c = 0.5; // float noise
  c = Math.min(CONFIDENCE_CLAMP[1], Math.max(CONFIDENCE_CLAMP[0], c));
  return { ...base, confidence: r4(c), tau: W > 0 ? r4(T / W) : null, within_sd: r4(Math.sqrt(s2)) };
}

// ---------- effect ----------
/** Mean ratings per page and the mean gain in points (variant − control) on the 1–10 scale, from valid votes. */
export function effectFromVotes(votes) {
  const valid = votes.filter((v) => v.valid);
  if (!valid.length) return { effect_points: 0, mean_ratings: null };
  const m = (k) => valid.reduce((a, v) => a + Number(v[k]), 0) / valid.length;
  const control = m('rating_control'), variant = m('rating_variant');
  return { effect_points: r2(variant - control), mean_ratings: { control: r2(control), variant: r2(variant) } };
}

// ---------- flags ----------
/** Families split on direction: among families with ≥ 2 valid votes and |mean score| ≥ 0.25, the minority side is ≥ 25 % (and ≥ 1). */
export function familySplit(families) {
  const dir = families.filter((f) => f.n >= 2 && Math.abs(f.mean) >= 0.25);
  const forV = dir.filter((f) => f.mean > 0).map((f) => f.family), against = dir.filter((f) => f.mean < 0).map((f) => f.family);
  const minority = Math.min(forV.length, against.length);
  return { for: forV, against, disagree: minority >= 1 && minority / dir.length >= 0.25 };
}

export const FLAG_ORDER = ['stale_panel', 'low_relevance', 'few_valid_votes', 'families_disagree', 'majority_no_difference', 'small_effect'];

/** +0.65, −1.0, +0.7: up to two decimals, so a value just under a threshold never prints as the threshold. */
const fmtPts = (x) => { const a = r2(Math.abs(x)); return `${x > 0 ? '+' : x < 0 ? '−' : ''}${Number.isInteger(a) ? a.toFixed(1) : String(a)}`; };
const fmtC = (x) => x.toFixed(2);
const fmtRating = (x) => { const a = r2(x); return Number.isInteger(a) ? a.toFixed(1) : String(a); };
const pctOf = (a, b) => (b ? Math.round((100 * a) / b) : 0);

/**
 * judge(): flags + decision + reasons. Inputs are what a lab result holds:
 * { kind, picks, valid, total, effect_points, mean_ratings, confidence, combined, families, pool: { shop_id, expected_shop_id, shop_name, expected_shop_name } }
 * Decision order: A/A → ask; < half the votes valid → ask; panel of another shop → ask; neither page relevant → ask;
 * promote if combined ≥ promote AND effect ≥ min_effect AND variant picks > control picks AND variant picks ≥ min_pick_share of
 * valid votes; drop if combined ≤ drop OR (effect ≤ −min_effect AND control picks > variant picks); else revise.
 */
export function judge({ kind = 'ab', picks = {}, valid = 0, total = valid, effect_points = 0, mean_ratings = null, confidence = 0.5, combined = confidence, families = [], pool = null }, rules = RULES) {
  const pv = picks.variant ?? 0, pc = picks.control ?? 0, pn = picks.neither ?? 0;
  const flags = new Set();
  const split = familySplit(families);
  const stale = Boolean(pool?.shop_id && pool?.expected_shop_id && pool.shop_id !== pool.expected_shop_id);
  if (stale) flags.add('stale_panel');
  const lowRel = Boolean(mean_ratings && valid && mean_ratings.control <= LOW_RELEVANCE && mean_ratings.variant <= LOW_RELEVANCE);
  if (lowRel) flags.add('low_relevance');
  if (valid < MIN_VALID_VOTES || valid < 0.75 * total) flags.add('few_valid_votes');
  if (split.disagree) flags.add('families_disagree');
  if (kind !== 'aa' && valid && pn > valid / 2) flags.add('majority_no_difference');
  if (kind !== 'aa' && valid && Math.abs(effect_points) < rules.min_effect) flags.add('small_effect');

  const reasons = [];
  const ordered = FLAG_ORDER.filter((f) => flags.has(f));
  const staleWhy = () => `These shoppers were built for ${pool.shop_name || pool.shop_id}, not for ${pool.expected_shop_name || pool.expected_shop_id}, so their votes say little about your shoppers. Rescore with this shop's own panel.`;
  const lowWhy = () => `Shoppers rated both pages ${LOW_RELEVANCE}/10 or lower (your shop ${fmtRating(mean_ratings.control)}, variant ${fmtRating(mean_ratings.variant)}): they find neither page relevant, so the shopper panel may not fit this shop. Check the panel before trusting this score.`;
  if (kind === 'aa') {
    reasons.push('This is the fairness check (two identical pages), so it is never promoted or dropped; it only shows whether the panel leans one way.');
    if (stale) reasons.push(staleWhy());
    if (lowRel) reasons.push(lowWhy());
    return { decision: 'ask', decision_reasons: reasons, flags: ordered, family_split: split };
  }
  if (valid < MIN_VALID_SHARE * total) {
    reasons.push(`Only ${valid} of ${total} answers were usable, fewer than half, so the lab cannot decide. You decide.`);
    return { decision: 'ask', decision_reasons: reasons, flags: ordered, family_split: split };
  }
  if (stale || lowRel) {
    if (stale) reasons.push(staleWhy());
    if (lowRel) reasons.push(lowWhy());
    reasons.push(`For the record: confidence ${fmtC(combined)}, effect ${fmtPts(effect_points)} points, ${pv} picked the variant and ${pc} your shop. You decide.`);
    return { decision: 'ask', decision_reasons: reasons, flags: ordered, family_split: split };
  }

  const share = valid ? pv / valid : 0;
  const okConf = combined >= rules.promote, okEff = effect_points >= rules.min_effect, okPicks = pv > pc, okShare = share >= rules.min_pick_share;
  if (okConf && okEff && okPicks && okShare) {
    reasons.push(`Confidence ${fmtC(combined)} is at least ${fmtC(rules.promote)}.`);
    reasons.push(`The variant was rated ${fmtPts(effect_points)} points out of 10 higher on average (at least ${rules.min_effect} needed).`);
    reasons.push(`${pv} of ${valid} shoppers picked it and ${pc} picked your shop (${pctOf(pv, valid)}% of the votes; at least ${Math.round(rules.min_pick_share * 100)}% needed).`);
    return { decision: 'promote', decision_reasons: reasons, flags: ordered, family_split: split };
  }
  const dropConf = combined <= rules.drop, dropEff = effect_points <= -rules.min_effect && pc > pv;
  if (dropConf || dropEff) {
    if (dropConf) reasons.push(`Confidence ${fmtC(combined)} is at most ${fmtC(rules.drop)}: shoppers likely prefer your current shop.`);
    if (dropEff) reasons.push(`The variant was rated ${fmtPts(effect_points)} points out of 10 lower on average, and ${pc} shoppers picked your shop against ${pv} for the variant.`);
    return { decision: 'drop', decision_reasons: reasons, flags: ordered, family_split: split };
  }
  if (!okConf) reasons.push(`Not promoted: confidence ${fmtC(combined)} is below ${fmtC(rules.promote)}.`);
  if (!okEff) reasons.push(`Not promoted: the variant was rated ${fmtPts(effect_points)} points out of 10 on average; at least +${rules.min_effect} is needed.`);
  if (!okPicks) reasons.push(`Not promoted: ${pv} picked the variant and ${pc} your shop; the variant needs more picks than your shop.`);
  else if (!okShare) reasons.push(`Not promoted: only ${pv} of ${valid} shoppers picked the variant (${pctOf(pv, valid)}%; at least ${Math.round(rules.min_pick_share * 100)}% needed).`);
  reasons.push(`Not dropped: confidence is above ${fmtC(rules.drop)} and shoppers did not clearly prefer your shop. Revise with their objections (after the last revise round, you decide).`);
  return { decision: 'revise', decision_reasons: reasons, flags: ordered, family_split: split };
}

/** Thresholds as recorded in a result. */
export const thresholdsOf = (rules = RULES) => ({ promote: rules.promote, drop: rules.drop, min_effect: rules.min_effect, min_pick_share: rules.min_pick_share });

// ---------- votes + browsing ----------
/**
 * combined = (1 - w) * confidence + w * p_browse  (linear opinion pool; stays between the two signals, so neither the vote
 * confidence nor a noisy 6-vs-6 browse result decides alone).
 * w = I / (I + valid votes), I = valid sessions × 4·p̄(1−p̄), p̄ = pooled add-to-cart rate of both arms.
 * n·p(1−p) is the information a binary outcome carries about a relative (log-odds) difference: a session counts as much as
 * one vote when half of the shoppers add to cart, and less when almost nobody (or everybody) does, because then the sessions
 * say little about which arm converts better. 0 vs 0 add-to-carts -> w = 0 (combined = votes); 3/6 vs 3/6 with 20 votes ->
 * w = 0.375. LAB_BROWSE_WEIGHT fixes w instead. No usable browsing -> combined = vote confidence.
 */
export function browseWeight(validVotes, browse) {
  const valid = browse ? browse.valid ?? (browse.arms ? (browse.arms.control?.sessions ?? 0) + (browse.arms.variant?.sessions ?? 0) : 0) : 0;
  if (!browse || browse.probability === null || browse.probability === undefined || !valid) return 0;
  const fixed = process.env.LAB_BROWSE_WEIGHT;
  if (fixed !== undefined && fixed !== '') return Math.min(1, Math.max(0, Number(fixed)));
  const n = browse.arms.control.sessions + browse.arms.variant.sessions;
  const p = n ? (browse.arms.control.add_to_cart + browse.arms.variant.add_to_cart) / n : 0;
  const info = n * 4 * p * (1 - p);
  return info > 0 ? info / (info + Math.max(0, validVotes)) : 0;
}
export function combine(pVote, validVotes, browse) {
  const w = browseWeight(validVotes, browse);
  return { combined: r4((1 - w) * pVote + w * (w ? browse.probability : 0)), weight: r4(w) };
}

/**
 * Everything the decision needs, from the raw votes (+ browse summary): the v3 fields of a lab result.
 * { kind, votes, total (planned votes), browse, fallbackModel (votes without a model field: old single-model runs), pool }
 */
export function assess({ kind = 'ab', votes, total = votes.length, browse = null, fallbackModel = null, pool = null }, rules = RULES) {
  const valid = votes.filter((v) => v.valid);
  const picks = { variant: 0, control: 0, neither: 0 };
  for (const v of valid) if (picks[v.pick] !== undefined) picks[v.pick]++;
  const conf = panelConfidence(votes, { fallbackModel });
  const eff = effectFromVotes(votes);
  const { combined, weight } = combine(conf.confidence, valid.length, browse);
  const j = judge({ kind, picks, valid: valid.length, total, ...eff, confidence: conf.confidence, combined, families: conf.families, pool }, rules);
  return {
    confidence: conf.confidence, effect_points: eff.effect_points, ...(eff.mean_ratings && { mean_ratings: eff.mean_ratings }), combined_probability: combined,
    decision: j.decision, decision_reasons: j.decision_reasons, flags: j.flags,
    detail: { browse_weight: weight, tau: conf.tau, family_sd: conf.family_sd, within_sd: conf.within_sd, families: conf.families, family_split: j.family_split, picks, valid: valid.length, total },
  };
}
