// "Automatically make a clear winner permanent": the owner's standing approval for the winner gate of scheduled runs.
// Pure (no clock, no I/O), used by the console's scheduler (console/lib/scheduler.js) and the Live test card. Judged on
// the live test's real visitors only, never the lab.

export const AUTO_ADOPT_DEFAULTS = { min_confidence: 0.95, min_visitors_per_version: 1000 };
/**
 * Autopilot of scheduled runs ("Run on its own", on by default) and, under it, "Automatically make a clear winner
 * permanent" (auto_adopt_winner, off by default). The rules per gate are in console/lib/autopilot.js.
 */
export const AUTOPILOT_DEFAULTS = { enabled: true, max_ideas: 3, auto_adopt_winner: false, ...AUTO_ADOPT_DEFAULTS, max_live_days: 14 };

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 erf, |error| < 1.5e-7). */
export function normalCdf(z) {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** How likely variant b's true add-to-cart rate is above a's (one-sided, normal approximation of two proportions). */
export function beatProbability(a, b) {
  const pa = a.visitors ? (a.add_to_cart || 0) / a.visitors : 0;
  const pb = b.visitors ? (b.add_to_cart || 0) / b.visitors : 0;
  const se = Math.sqrt((pa * (1 - pa)) / Math.max(1, a.visitors) + (pb * (1 - pb)) / Math.max(1, b.visitors));
  if (!se) return pb > pa ? 1 : pb < pa ? 0 : 0.5;
  return normalCdf((pb - pa) / se);
}

/**
 * Does the live test meet the rule? arms: [{ variant_id, visitors, add_to_cart, paused? }] (control included).
 * Returns { ok, reason, leader, confidence, lift_pts, min_visitors, need, have } — `reason` is one plain sentence.
 * Rules: the experiment is live (not paused by the kill switch); every live (not paused) version has at least
 * min_visitors_per_version visitors; the best non-paused variant beats the current shop with probability ≥ min_confidence.
 */
export function autoAdoptCheck({ arms = [], status = 'live', rule = {} } = {}) {
  const minConf = rule.min_confidence ?? AUTO_ADOPT_DEFAULTS.min_confidence;
  const need = rule.min_visitors_per_version ?? AUTO_ADOPT_DEFAULTS.min_visitors_per_version;
  const live = arms.filter((a) => a && !a.paused);
  const control = live.find((a) => a.variant_id === 'control');
  const have = live.length ? Math.min(...live.map((a) => a.visitors || 0)) : 0;
  const base = { ok: false, need, have, min_confidence: minConf };
  if (status !== 'live') return { ...base, reason: status === 'paused' ? 'The live test is paused by the kill switch.' : 'The live test is not running.' };
  if (!control) return { ...base, reason: 'The current shop is not in the live test.' };
  const variants = live.filter((a) => a.variant_id !== 'control' && a.visitors > 0);
  if (!variants.length) return { ...base, reason: arms.some((a) => a.variant_id !== 'control' && a.paused) ? 'Every variant is paused by the kill switch.' : 'No variant has visitors yet.' };
  const rate = (a) => (a.visitors ? (a.add_to_cart || 0) / a.visitors : 0);
  const leader = [...variants].sort((a, b) => rate(b) - rate(a))[0];
  const confidence = beatProbability(control, leader);
  const out = { ...base, leader: leader.variant_id, confidence, lift_pts: (rate(leader) - rate(control)) * 100, rate: rate(leader), control_rate: rate(control) };
  if (have < need) return { ...out, reason: `Waiting for enough visitors to auto-adopt: ${have} of ${need} per version.` };
  if (rate(leader) <= rate(control)) return { ...out, reason: 'No variant beats the current shop.' };
  if (confidence < minConf) return { ...out, reason: `Not sure enough yet: ${(confidence * 100).toFixed(1)}% that the leader beats your shop, ${Math.round(minConf * 100)}% needed.` };
  return { ...out, ok: true, reason: `A clear winner: ${(confidence * 100).toFixed(1)}% sure it beats your shop, ${have}+ visitors per version.` };
}
