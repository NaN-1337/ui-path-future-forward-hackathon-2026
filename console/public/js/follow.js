// "Follow the agent": when the agent moves on to a new step, the run page moves with it, unless the owner clicked a step
// in the last 15 seconds (then a small toast offers the jump instead). Pure functions, unit-tested.

export const FOLLOW_QUIET_MS = 15000;
const ORDER = ['discover', 'capture', 'patterns', 'build', 'lab', 'live', 'winner'];
const GATE_VIEW = { competitors: 'competitors', patterns: 'patterns', golive: 'lab', winner: 'live' };
// A gate sits right after its step in the order, so reaching it always counts as moving forward.
const GATE_AT = { competitors: 0.5, patterns: 2.5, golive: 4.5, winner: 5.5 };
const GATE_TEXT = { competitors: 'pick the shops to learn from', patterns: 'pick the ideas to build', golive: 'choose what goes live', winner: 'pick the winner' };
// Toasts name the pipeline step the agent moved to, with the same names as the pipeline and the page heads.
const STARTED = { discover: 'Competitors started', capture: 'Captures started', patterns: 'Patterns started', build: 'Variants started', lab: 'Lab started', live: 'Live test started', winner: 'Winner started' };
export const VIEW_LABEL = { competitors: 'Competitors', capture: 'Captures', patterns: 'Patterns', research: 'Research', variants: 'Variants', lab: 'Lab', live: 'Live test', log: 'Activity log' };

/** Where the agent is right now: the approval it waits for, else the first step that is running. null when idle. */
export function agentFocus(run) {
  if (!run || !Array.isArray(run.stages)) return null;
  const g = run.pendingGate;
  if (g && GATE_VIEW[g]) return { key: `gate:${g}`, view: GATE_VIEW[g], order: GATE_AT[g], text: `Your turn: ${GATE_TEXT[g]}` };
  const s = run.stages.find((x) => x.state === 'running');
  if (!s) return null;
  return { key: s.key, view: s.view, order: ORDER.indexOf(s.key), text: STARTED[s.key] || `${s.label} started` };
}

/**
 * What to do after a new run state arrived.
 *   prevFocus      the last non-null focus seen (agentFocus of an earlier state), or null on the first state
 *   next           the new run state
 *   follow         the "Follow the agent" toggle
 *   lastManualAt   when the owner last picked a step or view themselves (ms)
 *   currentView    the view on screen
 *   busy           an approval panel, image viewer or file is open: never pull the page away under it
 * -> { action: 'navigate' | 'toast' | 'none', view?, text?, cta?, focus }  (`focus` is what to remember as prevFocus)
 * Only forward moves count: a revise round sends a variant back to Build, but the page stays on the Lab.
 */
export function followDecision({ prevFocus = null, next, follow = true, lastManualAt = 0, now = Date.now(), currentView = null, busy = false }) {
  const b = agentFocus(next);
  // Remember the furthest point reached, so a revise round (Build again) never counts as a new step later.
  const focus = b && (!prevFocus || b.order >= prevFocus.order) ? b : prevFocus;
  if (!b || !prevFocus || prevFocus.key === b.key || b.order <= prevFocus.order) return { action: 'none', focus };
  if (b.view === currentView) return { action: 'none', focus };
  const recent = now - lastManualAt < FOLLOW_QUIET_MS;
  if (!follow || recent || busy) return { action: 'toast', view: b.view, text: b.text, cta: `Go to ${VIEW_LABEL[b.view] || b.view}`, focus };
  return { action: 'navigate', view: b.view, text: b.text, focus };
}
