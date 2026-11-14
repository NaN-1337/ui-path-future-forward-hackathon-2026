// Is autopilot driving a run? Pure, used by run-state.js (no view imports here). See console/lib/autopilot.js.
import { AUTOPILOT_DEFAULTS } from '../public/js/autoadopt.js';

/** The brief carries the rule (scheduled runs); runs/<id>/autopilot.json says whether the owner took over, and why a gate waits. */
export function autopilotOf(brief, file = {}) {
  const rule = brief?.trigger === 'scheduled' && brief?.options?.autopilot?.enabled ? brief.options.autopilot : null;
  if (!rule) return { enabled: false, rule: null, took_over: null, waiting: null };
  const took = file.took_over || null;
  return { enabled: !took, rule: { ...AUTOPILOT_DEFAULTS, min_idea_score: 0.5, ...rule }, took_over: took, waiting: took ? null : file.waiting || null };
}
