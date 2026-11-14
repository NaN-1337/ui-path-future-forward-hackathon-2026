// Retry strategy and the design-only rule. Pure functions over attempt summaries, unit-tested in
// agent/builder/test/unit.test.js.
//
// An attempt summary: { n, model, failed: ['mobile', ...] (check keys that failed, pipeline order),
//                       score: design score or null, problems: [raw problem lines of the first failed check],
//                       core: true when build/smoke/visibility/mobile all passed }

export const ORDER = ['build', 'smoke', 'visibility', 'mobile', 'design'];
export const DEFAULT_ESCALATE_MODEL = 'openai/gpt-6.1-sol';

const stage = (s) => (s.failed.length ? ORDER.indexOf(s.failed[0]) : ORDER.length);
const sig = (s) => `${s.failed[0] || ''}|${(s.problems || []).map((p) => String(p).replace(/\d+/g, '#')).sort().join('|')}`;

/**
 * Did attempt `cur` improve on attempt `prev`?
 *  - it got further down the pipeline (build < smoke < visibility < mobile < design < pass) -> yes
 *  - it stopped earlier -> no
 *  - same failing check: design -> the score rose; functional -> fewer or different problems (not the same ones again)
 */
export function improved(prev, cur) {
  if (!prev) return true;
  const a = stage(prev), b = stage(cur);
  if (b !== a) return b > a;
  if (cur.failed[0] === 'design') return (cur.score ?? 0) > (prev.score ?? 0);
  if ((cur.problems || []).length < (prev.problems || []).length) return true;
  return sig(cur) !== sig(prev);
}

/**
 * What the next attempt does after attempt `history.at(-1)` failed.
 * -> { approach: 'fix' | 'change', model, reason }
 * 'change' (with a model switch) when the last retry did not improve on the attempt before it: the same idea
 * failed twice, so the next attempt must use a different layout/placement, on the other model.
 */
export function decideNext(history, { model, escalateModel = DEFAULT_ESCALATE_MODEL } = {}) {
  const cur = history.at(-1), prev = history.at(-2);
  if (!cur) return { approach: 'fix', model, reason: 'first attempt' };
  if (!prev || improved(prev, cur)) {
    return { approach: 'fix', model: cur.model || model, reason: prev ? `attempt ${cur.n} improved on attempt ${prev.n}; fix what is left` : `attempt ${cur.n} failed; fix it with the failure output` };
  }
  const other = (cur.model || model) === model ? escalateModel || model : model;
  const what = cur.failed[0] === 'design' ? `the design score did not rise (${prev.score ?? '–'} → ${cur.score ?? '–'})` : `the ${cur.failed[0]} check failed again`;
  return { approach: 'change', model: other, reason: `attempt ${cur.n} did not improve on attempt ${prev.n}: ${what}; change approach${other !== (cur.model || model) ? ` and switch to ${other}` : ''}` };
}

/** One more attempt past the limit (hard cap limit+1) only while the design score is rising. */
export function allowExtra(history, maxAttempts) {
  const cur = history.at(-1), prev = history.at(-2);
  if (!cur || history.length !== maxAttempts) return false;
  return cur.core && cur.failed[0] === 'design' && prev?.score != null && cur.score != null && cur.score > prev.score;
}

/**
 * Design-only rule: when no attempt passed everything, the best attempt whose functional checks all passed
 * (highest design score, the later one on a tie) is installed as verified with a design warning.
 * Returns that summary or null (functional failures still fail).
 */
export function pickDesignOnly(history) {
  const ok = history.filter((s) => s.core && s.failed.length === 1 && s.failed[0] === 'design');
  if (!ok.length) return null;
  return ok.reduce((best, s) => ((s.score ?? 0) >= (best.score ?? 0) ? s : best));
}

/**
 * Prompt text for a 'change' attempt: name the previous approach and why it failed.
 * approach: a short description of what the failing attempt built (from describeApproach()).
 */
export function changeApproachText({ prevApproach, why, recipe }) {
  return `Previous approach: ${prevApproach}. It failed because ${why.replace(/\.$/, '')}. Do NOT polish that approach again: try a different layout or placement${recipe ? `, following the recipe above (${recipe})` : ''}. Rewrite the HTML/CSS structure; keep only copy that already passed the claims check.`;
}

/** "a fixed layer in global.body_end (360×208 px at y=569)": what an attempt built, from its files and boxes. */
export function describeApproach({ files, box }) {
  let slots = [];
  try { slots = Object.keys(JSON.parse(files?.['variant.json'] || '{}').slots || {}); } catch {}
  const css = Object.entries(files || {}).filter(([k]) => k.endsWith('.css')).map(([, v]) => v).join('\n');
  const pos = /position\s*:\s*fixed/.test(css) ? 'a fixed (floating) element' : /position\s*:\s*absolute/.test(css) ? 'an absolutely positioned element' : 'an element in the page flow';
  return `${pos} in ${slots.join(' + ') || 'no slot'}${box ? ` (${box.w}×${box.h} px at y=${box.y})` : ''}`;
}
