// Score breakdowns, so the owner can see the arithmetic behind a rank or a match %.
// Pure functions (no DOM): unit-tested in console/test/unit.js.
//
// Pattern score (agent/patterns/rank.js):
//   score = (0.40·frequency + 0.25·vis + 0.20·cheap + 0.15 + 0.20·cross + 0.15·support + hist_bonus)
//           × (we_have ? 0.2 : 1) × (needs_facts ? 0.6 : 1) × hist_factor
//   vis = (visibility − 1) / 2, cheap = (3 − build_cost) / 2. patterns.json keeps the inputs and the final score, not
//   cross / support / the history factor, so those are rebuilt from origin, research.json and history; whatever is left
//   between that and the file's score is shown as an adjustment, never hidden.
// Competitor match (agent/discovery/discover.js, competitors.json score_parts):
//   local   = 0.60·relevance + 0.25·search + 0.15·local domain
//   abroad  = 0.75·relevance + 0.25·search

export const PATTERN_WEIGHTS = { frequency: 0.4, visible: 0.25, cheap: 0.2, base: 0.15, cross: 0.2, support: 0.15 };
export const PATTERN_FACTORS = { we_have: 0.2, needs_facts: 0.6 };
// Mirrors agent/patterns/rank.js HISTORY (read-only copy for display; the agent's numbers are the source of truth).
export const HISTORY_EFFECT = { new_bonus: 0.05, lost_live: 0.3, dropped_step: 0.25, dropped_floor: 0.25, inconclusive: 0.85 };
const STRENGTH_W = { strong: 1, moderate: 0.6, weak: 0.3 };

const r3 = (x) => Math.round(x * 1000) / 1000;
/** 0.75 -> "0.75", 1 -> "1.0", 0.5 -> "0.5" */
export const n2 = (x) => {
  if (x == null || !Number.isFinite(x)) return '–';
  const r = Math.round(x * 100) / 100;
  return Number.isInteger(r) ? r.toFixed(1) : String(r);
};

/** Research support of a pattern (lucky mode): min(1, best strength weight + 0.1·other matching findings). */
export function researchSupport(p, research) {
  const found = (p.research || []).map((id) => (research?.findings || []).find((f) => f.id === id)).filter(Boolean);
  if (!found.length) return 0;
  const ws = found.map((f) => STRENGTH_W[f.strength] || 0).sort((a, b) => b - a);
  return Math.min(1, ws[0] + 0.1 * (ws.length - 1));
}

/** History effects that could apply to this pattern (several when the agent's choice cannot be read from the file). */
function historyOptions(h) {
  const label = { lost_live: 'lost live before', dropped: 'dropped before', inconclusive: 'inconclusive before' };
  switch (h?.outcome) {
    case 'lost_live':
      return [{ factor: HISTORY_EFFECT.lost_live, bonus: 0, label: label.lost_live }];
    case 'dropped':
      return [{ factor: Math.max(HISTORY_EFFECT.dropped_floor, 1 - HISTORY_EFFECT.dropped_step * Math.max(1, h.times_tested || 0)), bonus: 0, label: label.dropped }];
    case 'inconclusive':
      return [
        { factor: HISTORY_EFFECT.inconclusive, bonus: 0, label: label.inconclusive },
        { factor: 1, bonus: 0, label: 'inconclusive before, new design' },
      ];
    case 'new':
      return [
        { factor: 1, bonus: HISTORY_EFFECT.new_bonus, label: 'never tried here' },
        { factor: 1, bonus: 0, label: '' },
      ];
    default:
      return [{ factor: 1, bonus: 0, label: '' }];
  }
}

/**
 * Break a pattern's score into its terms.
 * -> { terms: [{ key, weight, value, label, show }], extras: [{ key, add, label }], factors: [{ key, factor, label }],
 *      computed, score, exact, adjustment, adjustmentLabel }
 */
export function patternScoreBreakdown(p, { research = null } = {}) {
  const freq = Number(p.frequency) || 0;
  const vis = (Number(p.visibility || 1) - 1) / 2;
  const cheap = (3 - Number(p.build_cost || 3)) / 2;
  const terms = [
    { key: 'frequency', weight: PATTERN_WEIGHTS.frequency, value: freq, label: 'how common', show: n2(freq) },
    { key: 'visible', weight: PATTERN_WEIGHTS.visible, value: vis, label: p.visibility === 3 ? 'visible (above the fold)' : 'visible', show: n2(vis) },
    { key: 'cheap', weight: PATTERN_WEIGHTS.cheap, value: cheap, label: 'cheap to build', show: n2(cheap) },
    { key: 'base', weight: PATTERN_WEIGHTS.base, value: 1, label: 'base', show: '' },
  ];
  const support = researchSupport(p, research);
  const extras = [];
  if (support > 0) extras.push({ key: 'support', add: r3(PATTERN_WEIGHTS.support * support), label: 'research support' });
  const baseFactors = [];
  if (p.we_have) baseFactors.push({ key: 'we_have', factor: PATTERN_FACTORS.we_have, label: 'you have it' });
  if (p.needs_facts) baseFactors.push({ key: 'needs_facts', factor: PATTERN_FACTORS.needs_facts, label: 'needs facts' });
  const sumTerms = terms.reduce((s, t) => s + t.weight * t.value, 0) + extras.reduce((s, e) => s + e.add, 0);
  const mult0 = baseFactors.reduce((m, f) => m * f.factor, 1);
  const score = Number.isFinite(p.score) ? p.score : null;
  // Pick the history reading that lands closest to the agent's own score.
  const opts = historyOptions(p.history);
  const calc = (o) => r3((sumTerms + o.bonus) * mult0 * o.factor);
  const best = score == null ? opts[0] : [...opts].sort((a, b) => Math.abs(calc(a) - score) - Math.abs(calc(b) - score))[0];
  if (best.bonus) extras.push({ key: 'history', add: best.bonus, label: best.label });
  const factors = [...baseFactors, ...(best.factor !== 1 ? [{ key: 'history', factor: best.factor, label: best.label }] : [])];
  let computed = calc(best);
  let adjustment = 0;
  let adjustmentLabel = '';
  if (score != null && Math.abs(computed - score) > 0.0015) {
    const mult = mult0 * best.factor || 1;
    if (p.origin === 'cross_niche' && score > computed) {
      // Lucky mode: the cross-niche term is not stored, so read it back from the score.
      const add = r3((score - computed) / mult);
      extras.push({ key: 'cross', add, label: 'new for your niche' });
      computed = r3((sumTerms + best.bonus + add) * mult);
    } else {
      adjustment = r3(score - computed);
      adjustmentLabel = p.origin === 'research' && score < computed ? 'capped below the ideas seen on real shops' : 'adjusted by the agent';
    }
  }
  // exact: the terms alone reproduce the agent's score (no unexplained adjustment).
  return { terms, extras, factors, computed, score: score ?? computed, exact: adjustment === 0, adjustment, adjustmentLabel };
}

/** "0.40·0.75 how common + 0.25·1.0 visible + 0.20·0.5 cheap to build + 0.15 base = 0.80" (plain text, for tests and titles). */
export function patternScoreText(b) {
  const sum = [...b.terms.map((t) => (t.key === 'base' ? `${t.weight.toFixed(2)} ${t.label}` : `${t.weight.toFixed(2)}·${t.show} ${t.label}`)), ...b.extras.map((e) => `${n2(e.add)} ${e.label}`)].join(' + ');
  const mult = b.factors.map((f) => ` × ${n2(f.factor)} ${f.label}`).join('');
  const adj = b.adjustment ? `, ${b.adjustment > 0 ? '+' : '−'}${n2(Math.abs(b.adjustment))} ${b.adjustmentLabel}` : '';
  return `${b.factors.length ? `(${sum})${mult}` : sum}${adj} = ${b.score.toFixed(2)}`;
}

/** The parts of a competitor's match score (competitors.json score_parts, graded or the older heuristic). */
export function matchBreakdown(parts, { score = null, abroad = null } = {}) {
  if (!parts || typeof parts !== 'object') return null;
  const isAbroad = abroad ?? (/^abroad/.test(String(parts.formula || '')) || !('tld_match' in parts));
  const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : null);
  let terms;
  if (num(parts.relevance) != null && num(parts.search) != null) {
    terms = isAbroad
      ? [{ key: 'relevance', weight: 0.75, value: num(parts.relevance), label: 'relevance' }, { key: 'search', weight: 0.25, value: num(parts.search), label: 'search' }]
      : [{ key: 'relevance', weight: 0.6, value: num(parts.relevance), label: 'relevance' }, { key: 'search', weight: 0.25, value: num(parts.search), label: 'search' }, { key: 'tld', weight: 0.15, value: num(parts.tld_match) ?? 0, label: 'local domain' }];
  } else if (isAbroad && num(parts.category_match) != null) {
    terms = [{ key: 'relevance', weight: 0.75, value: num(parts.category_match), label: 'category match' }, { key: 'search', weight: 0.25, value: num(parts.search_hits) ?? 0, label: 'searches' }];
  } else if (num(parts.relevance) != null) {
    terms = [{ key: 'relevance', weight: 0.6, value: num(parts.relevance), label: 'relevance' }, { key: 'search', weight: 0.25, value: num(parts.search_hits) ?? 0, label: 'searches' }, { key: 'tld', weight: 0.15, value: num(parts.tld_match) ?? 0, label: 'local domain' }];
  } else return null;
  const computed = Math.round(terms.reduce((s, t) => s + t.weight * t.value, 0) * 100) / 100;
  return { pool: isAbroad ? 'abroad' : 'local', terms, computed, score: Number.isFinite(score) ? score : computed };
}

/** "0.60·0.85 relevance + 0.25·0.70 search + 0.15·1 local domain = 0.86" */
export function matchText(b) {
  if (!b) return '';
  return `${b.terms.map((t) => `${t.weight.toFixed(2)}·${t.key === 'tld' ? String(t.value) : n2(t.value)} ${t.label}`).join(' + ')} = ${b.score.toFixed(2)}`;
}
