// The lab in a shop owner's words. One place turns a lab result (agent/lab: lab/<variant>.json) into the story the
// console tells everywhere (Lab view, activity feed, Explain, go-live): what the screenshot vote said, what browsing
// said, one overall verdict, and why the agent decided what it did. Numbers stay available, but as counts and a small
// "how sure", never as "confidence 0.45 (0.50 = even split)".
//
// Three numbers, three names, never mixed up:
//   overall          combined_probability (votes + browsing; falls back to confidence) — what the decision used
//   screenshot vote  confidence (the picks and ratings on the two screenshots)
//   browsing         browse.probability (shoppers clicking through both versions)
// Each is on a 0–1 scale where 0.5 is a coin toss; below 0.5 leans to the current shop, above to the new version.
// Pure functions: unit-tested in Node.

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** −0.35 / +1.4 / 0.0 with a real minus sign, at most two decimals. */
export function points(x) {
  if (!fin(x)) return '–';
  const a = Math.round(Math.abs(x) * 100) / 100;
  return `${x > 0.004 ? '+' : x < -0.004 ? '−' : ''}${Number.isInteger(a) ? a.toFixed(1) : String(a)}`;
}

/** The three signals of one result, each null when it was not measured (results scored before lab v3 have none). */
export function signals(r) {
  if (!r || typeof r !== 'object') return { overall: null, vote: null, browse: null, v3: false };
  // Lab v3 writes confidence and effect_points together; an old file (or a log entry) with only a probability has none.
  const v3 = fin(r.confidence) && fin(r.effect_points);
  const vote = v3 ? r.confidence : null;
  const browse = fin(r.browse?.probability) ? r.browse.probability : null;
  const overall = v3 ? (fin(r.combined_probability) ? r.combined_probability : r.confidence) : null;
  return { overall, vote, browse, v3 };
}

/** Which way a 0–1 signal leans, in words: "leans to the new version" / "leans to your shop" / "no lean". */
export function leanWords(c) {
  if (!fin(c)) return null;
  if (Math.abs(c - 0.5) < 0.05) return 'no lean either way';
  return c > 0.5 ? 'leans to the new version' : 'leans to your shop';
}
/** "how sure": a word for how far from a coin toss, the same scale for every signal (symmetric: 0.16 is as sure as 0.84). */
export function sureWord(c) {
  if (!fin(c)) return null;
  const d = Math.abs(c - 0.5);
  return d >= 0.4 - 1e-9 ? 'very sure' : d >= 0.2 - 1e-9 ? 'fairly sure' : 'fairly unsure';
}
/** "84% towards your shop" / "97% towards the new version": the number behind the words, for the small print. */
export function towards(c) {
  if (!fin(c)) return null;
  return c >= 0.5 ? `${Math.round(c * 100)}% towards the new version` : `${Math.round((1 - c) * 100)}% towards your shop`;
}

/** The overall verdict in words, from the overall signal. tone: a chip tone (status.css). */
export const VERDICTS = [
  { min: 0.9, key: 'clear_win', label: 'Clear win', tone: 'done' },
  { min: 0.65, key: 'leaning_better', label: 'Leaning better', tone: 'done' },
  { min: 0.35, key: 'unclear', label: 'Unclear', tone: 'warn' },
  { min: 0.1, key: 'leaning_worse', label: 'Leaning worse', tone: 'fail' },
  { min: -1, key: 'clear_loss', label: 'Clear loss', tone: 'fail' },
];
export function verdict(r) {
  const { overall } = signals(r);
  if (overall == null) return { key: 'not_measured', label: 'Not measured', tone: 'neutral', overall: null };
  return { ...VERDICTS.find((v) => overall >= v.min - 1e-9), overall };
}

/** "shoppers rated it a bit higher (+0.6 out of 10)". */
export function ratingWords(effect) {
  if (!fin(effect)) return null;
  const a = Math.abs(effect);
  const how = a < 0.1 ? 'about the same' : `${a >= 1.5 ? 'a lot ' : a < 0.5 ? 'a bit ' : ''}${effect > 0 ? 'higher' : 'lower'}`;
  return `shoppers rated it ${how} (${points(effect)} points out of 10)`;
}
const effectOf = (r) => (fin(r?.effect_points) ? r.effect_points : fin(r?.mean_diff) ? Math.round(r.mean_diff * 1000) / 100 : null);

/** Screenshot vote in counts: { text: '12 of 20 shoppers preferred your current shop', side: 'control'|'variant'|'neither' }. */
export function voteWords(r) {
  const p = r?.picks;
  if (!p) return null;
  const n = (r.persona_count ?? (p.variant || 0) + (p.control || 0) + (p.neither || 0)) + (r.invalid_votes || 0);
  if ((p.variant || 0) > (p.control || 0) && (p.variant || 0) >= (p.neither || 0)) return { side: 'variant', text: `${p.variant} of ${n} shoppers preferred the new version`, n };
  if ((p.control || 0) > (p.variant || 0) && (p.control || 0) >= (p.neither || 0)) return { side: 'control', text: `${p.control} of ${n} shoppers preferred your current shop`, n };
  if ((p.neither || 0) > Math.max(p.variant || 0, p.control || 0)) return { side: 'neither', text: `${p.neither} of ${n} shoppers saw no real difference`, n };
  return { side: 'neither', text: `shoppers were split: ${p.variant || 0} preferred the new version, ${p.control || 0} your current shop`, n };
}
/** The rest of the vote, for the row under the headline: "6 preferred the new version · 2 no preference". */
export function voteBreakdown(r) {
  const p = r?.picks;
  if (!p) return '';
  return [`${p.variant || 0} preferred the new version`, `${p.control || 0} your shop`, p.neither ? `${p.neither} no preference` : '', r.invalid_votes ? `${r.invalid_votes} unusable` : ''].filter(Boolean).join(' · ');
}

/** Browsing in counts: "5 of 6 added to cart with the new version vs 1 of 5 with yours". null without browsing. */
export function browseWords(r) {
  const a = r?.browse?.arms;
  if (!a?.variant || !a?.control) return null;
  const v = a.variant;
  const c = a.control;
  const rate = (x) => (x.sessions ? x.add_to_cart / x.sessions : 0);
  const side = Math.abs(rate(v) - rate(c)) < 1e-9 ? 'neither' : rate(v) > rate(c) ? 'variant' : 'control';
  return { side, text: `${v.add_to_cart} of ${v.sessions} added to cart with the new version vs ${c.add_to_cart} of ${c.sessions} with yours`, sessions: (v.sessions || 0) + (c.sessions || 0) };
}

const NEXT = {
  promote: 'we recommend it for the live test',
  revise: 'we’d improve it once more (or you decide)',
  drop: 'we’d leave it out of the live test',
  ask: 'you decide at go-live',
  kept: 'you decide at go-live',
};

/**
 * Why the agent decided this, in one or two plain sentences. The exact rules (decision_reasons) stay under Details.
 * decision: the decision shown (the runner's logged one wins, see lab.js shownDecision).
 */
export function decisionWords(r, decision = r?.decision) {
  if (!r) return '';
  const t = { promote: 0.8, drop: 0.2, min_effect: 0.5, min_pick_share: 0.25, ...(r.thresholds || {}) };
  const { overall } = signals(r);
  const eff = effectOf(r);
  const p = r.picks || {};
  if (decision === 'promote') return 'Shoppers preferred it and rated it clearly higher, so we recommend it for the live test.';
  if (decision === 'drop') return 'Shoppers clearly preferred your current shop, so we’d leave it out of the live test.';
  const flags = r.flags || [];
  if (flags.includes('low_relevance')) return 'Shoppers found neither page relevant to them, so the lab can’t judge it. You decide.';
  if (flags.includes('stale_panel')) return 'These shoppers were made for another shop, so the result may not fit yours. You decide.';
  const why = [];
  if (overall != null && overall < t.promote) why.push(fin(p.variant) && fin(p.control) && p.variant <= p.control ? 'More shoppers preferred your current shop' : 'Not enough shoppers preferred it');
  if (fin(eff) && eff < t.min_effect) why.push(Math.abs(eff) < t.min_effect ? 'the difference was small' : 'they rated it lower');
  if (flags.includes('majority_no_difference')) why.push('most saw no real difference');
  const lead = why.length ? `${why[0]}${why.length > 1 ? `, and ${why.slice(1).join(' and ')}` : ''}` : 'The result is not clear enough';
  if (decision === 'ask') return `${lead}, even after a revision, so you decide at go-live.`;
  return `${lead}, so we’ll improve it once more with their feedback.`;
}

/**
 * The story of one result, story first: "In the screenshot vote, 12 of 20 shoppers preferred your current shop. But when
 * shoppers actually browsed, 5 of 6 added to cart with the new version vs 1 of 5 with yours. Mixed signals → we'd improve
 * it once more (or you decide)." opts.decision: the decision shown; opts.kept: { failed, kept } revisions when a revise
 * round couldn't be built and the earlier round stays (runner decision kept_previous_round).
 */
export function story(r, { decision = r?.decision, kept = null } = {}) {
  if (!r) return '';
  const vw = voteWords(r);
  const bw = browseWords(r);
  const parts = [];
  if (vw) parts.push(`In the screenshot vote, ${vw.text}.`);
  if (bw) {
    const agree = vw && vw.side !== 'neither' && bw.side === vw.side;
    parts.push(`${vw && vw.side !== 'neither' && bw.side !== 'neither' ? (agree ? 'And' : 'But') : 'When'} ${vw && vw.side !== 'neither' && bw.side !== 'neither' ? 'when shoppers actually browsed' : 'shoppers actually browsed'}, ${bw.text}.`);
  } else if (fin(effectOf(r))) parts.push(`${ratingWords(effectOf(r)).replace(/^s/, 'S')}.`);
  const mixed = vw && bw && vw.side !== 'neither' && bw.side !== 'neither' && vw.side !== bw.side;
  const d = kept ? 'kept' : decision;
  const next = NEXT[d] || '';
  if (kept) parts.push(`Round ${kept.failed + 1} couldn’t be built, so round ${kept.kept + 1} is kept — you decide at go-live.`);
  else if (next) parts.push(`${mixed ? 'Mixed signals' : d === 'promote' ? 'Both point the same way' : d === 'drop' ? 'Your shop does better' : 'Not clear enough yet'} → ${next}.`);
  return parts.join(' ');
}

/** The runner's kept_previous_round entry for this variant, if any: { failed, kept } revisions. */
export function keptRound(run, vid) {
  const e = [...(run?.log || [])].reverse().find((x) => x.decision === 'kept_previous_round' && x.variant_id === vid);
  if (!e) return null;
  const failed = e.input?.failed_revision;
  const kept = e.input?.kept_revision;
  return fin(failed) && fin(kept) ? { failed, kept, failure: e.data?.failure || null } : null;
}

/** One short line for lists (go-live rows, the Variants table, the feed): "Unclear · rated a bit lower (−0.35 out of 10)". */
export function shortLine(r) {
  const v = verdict(r);
  const e = effectOf(r);
  if (v.key === 'not_measured') return fin(e) ? `${ratingWords(e).replace(/^shoppers r/, 'R')} · scored before the lab measured how sure it is` : 'Not measured';
  return `${v.label}${fin(e) ? ` · ${ratingWords(e).replace(/^shoppers /, '')}` : ''}`;
}

/** "Shoppers: slightly prefer it" — the verdict as what shoppers did, for tight places (the Variants table). */
const SHOPPERS = {
  clear_win: 'prefer it',
  leaning_better: 'slightly prefer it',
  unclear: 'are split',
  leaning_worse: 'slightly prefer your shop',
  clear_loss: 'prefer your shop',
};
export function shoppersWords(r) {
  const v = verdict(r);
  return SHOPPERS[v.key] ? `Shoppers: ${SHOPPERS[v.key]}` : null;
}
/** "14 of 20 preferred it" — the screenshot vote for this variant in counts. */
export function picksWords(r) {
  const p = r?.picks;
  if (!p) return null;
  const n = (r.persona_count ?? 0) + (r.invalid_votes || 0);
  return `${p.variant ?? 0} of ${n} preferred it`;
}
/** The numbers behind a short line, for its tooltip: picks, rating, browsing and the overall score, each named. */
export function numbersLine(r) {
  const s = signals(r);
  const bw = browseWords(r);
  return [picksWords(r), fin(effectOf(r)) ? ratingWords(effectOf(r)) : null, bw ? `browsing: ${bw.text}` : null, s.overall != null ? `overall ${towards(s.overall)}` : 'older scoring: scored before the lab measured how sure it is']
    .filter(Boolean)
    .join(' · ');
}

/** The fairness check (A/A, two identical pages) in one or two sentences. */
export function fairnessWords(aa) {
  if (!aa) return '';
  const p = aa.picks || {};
  const n = (aa.persona_count ?? 0) + (aa.invalid_votes || 0);
  const { overall } = signals(aa);
  const c = overall ?? (fin(aa.probability) ? aa.probability : null);
  const fair = aa.aa_ok ?? (c != null ? c >= 0.35 && c <= 0.65 : null);
  const same = p.neither === aa.persona_count ? `all ${aa.persona_count} saw no difference` : `${p.neither ?? 0} of ${n} saw no difference`;
  if (fair === false) return `We showed shoppers the same page twice: ${same}, but a few saw a difference that isn’t there, so take small results with a pinch of salt.`;
  return `We showed shoppers the same page twice: ${same}, so the panel is fair.`;
}
export const fairnessOk = (aa) => {
  if (!aa) return null;
  const { overall } = signals(aa);
  const c = overall ?? (fin(aa.probability) ? aa.probability : null);
  return aa.aa_ok ?? (c != null ? c >= 0.35 && c <= 0.65 : null);
};

export { plural };
