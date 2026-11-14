// Agent activity: every log.jsonl entry plus the user's approvals, as a live event stream (the rail: this run's log), with Export log.
import { esc, attr } from '../dom.js';
import { STEP_NAMES, GATE_COPY, clock, chip, statusIcon, variantName, modelName, money, ICONS, num, labScore, flagChips } from '../ui.js';
import { xp } from '../explain.js';
import { decisionWords, shortLine, fairnessWords } from '../labwords.js';
import { plainReason } from '../reasons.js';

const DECISION_NAMES = {
  exa_search: 'Searched',
  exa_find_similar: 'Found similar',
  filter_candidates: 'Filtered',
  llm_judged: 'Judged',
  reject_candidates: 'Rejected',
  tag_reference: 'Reference only',
  cap_candidates: 'Kept top 5',
  candidates_ready: 'Shortlisted',
  proposed_competitors: 'Proposed',
  wait_approval: 'Your turn',
  site_ok: 'Captured',
  skip_blocked_site: 'Skipped site',
  captured: 'Captured',
  ranked_gaps: 'Ranked',
  aa_check: 'Fairness check',
  aa_warning: 'Fairness warning',
  personas_reused: 'Same shoppers',
  personas_generated: 'Shoppers made',
  kept_previous_round: 'Kept earlier round',
  build: 'Build',
  resume_build: 'Rebuild',
  retry_build: 'Retry',
  failed_attempt: 'Attempt failed',
  verified: 'Verified',
  failed: 'Failed',
  needs_facts: 'Needs facts',
  promote: 'Promote',
  revise: 'Revise',
  drop: 'Drop',
  ask: 'Your call',
  live: 'Live',
  kill_switch_pause: 'Kill switch',
  results_updated: 'Results',
  winner: 'Winner',
  published_code: 'Saved to GitHub',
  research_findings: 'Research',
  adopted: 'Made permanent',
  adopt_failed: 'Not made permanent',
  history_saved: 'History saved',
  history_failed: 'History failed',
  wait_other_live_test: 'Waiting',
  skip_page: 'Skipped page',
  publish_failed: 'GitHub failed',
  done: 'Done',
  rejected: 'Stopped',
  error: 'Error',
  start: 'Started',
};
export const decisionName = (d) => DECISION_NAMES[d] || String(d || '').replace(/_/g, ' ');

/** Log entries + synthetic "you approved" entries, oldest first. */
export function feedEntries(run) {
  const out = run.log.map((e, i) => ({ ...e, key: `l${i}`, idx: i, kind: kindOf(e, run) }));
  for (const [gate, a] of Object.entries(run.approvals || {})) {
    out.push({
      key: `a-${gate}`,
      ts: a.at,
      step: 'approval',
      decision: a.approved ? 'approved' : 'rejected_by_user',
      reason: approvalSentence(run, gate, a),
      kind: 'people',
      approval: { gate, ...a },
    });
  }
  return out.sort((x, y) => String(x.ts).localeCompare(String(y.ts)) || (x.idx ?? 1e9) - (y.idx ?? 1e9));
}

function kindOf(e, run) {
  if (e.level === 'error' || e.step === 'error') return 'error';
  if (e.level === 'warn') return 'warn';
  if (e.decision === 'wait_approval') return run.pendingGate && e.data?.gate === run.pendingGate && isLastWait(run, e) ? 'waiting' : 'handoff';
  if (e.decision === 'rejected') return 'people';
  return 'agent';
}
const isLastWait = (run, e) => run.waitEntry && run.waitEntry.ts === e.ts;

export function approvalSentence(run, gate, a) {
  // Autopilot: the console wrote it on the owner's standing rule; its comment is the line ("Approved automatically by your rule: …").
  if (a.by === 'auto-rule' && a.comment) return a.comment;
  const who = a.by || 'owner';
  if (!a.approved) return `${who} stopped the run at "${GATE_COPY[gate]?.short || gate}".`;
  const n = a.items.length;
  if (gate === 'competitors') return `${who} approved ${n} ${n === 1 ? 'shop' : 'shops'} to learn from.`;
  if (gate === 'patterns') return `${who} picked ${n} ${n === 1 ? 'idea' : 'ideas'} to build.`;
  if (gate === 'golive') {
    const over = Object.keys(a.overrides || {}).length;
    const split = a.split || {};
    const tot = Object.values(split).reduce((x, y) => x + (Number(y) || 0), 0);
    const shares = tot ? ` (${Object.entries(split).map(([id, w]) => `${variantName(run, id)} ${Math.round((w / tot) * 100)}%`).join(', ')})` : '';
    return `${who} sent ${n} ${n === 1 ? 'variant' : 'variants'} live${shares}${over ? `, overriding the lab on ${over}` : ''}.`;
  }
  if (gate === 'winner') return `${who} picked ${variantName(run, a.items[0])} as the winner${a.adopt ? ' and made it permanent' : ''}.`;
  return `${who} approved ${gate}.`;
}

const LAB_DECISIONS = ['promote', 'revise', 'drop', 'ask'];
/**
 * The lab result a log entry is about (lab/<variant>.json, or the round in its history). The log only carries the
 * screenshot-vote score, so the console tells the result from the file: the same overall verdict as the Lab view.
 */
export function labResultFor(run, e) {
  if (e.step !== 'lab' || !e.variant_id) return null;
  const r = run.lab?.results?.[e.variant_id];
  if (!r) return null;
  const rev = e.input?.revision;
  if (rev == null || r.revision === rev) return r;
  return (r.history || []).find((h) => h.revision === rev) || null;
}

/** The entry's sentence in a shop owner's words: lab decisions, the fairness check and a kept round; others as logged. */
export function entryText(e, run) {
  if (e.step === 'lab' && LAB_DECISIONS.includes(e.decision)) {
    const r = labResultFor(run, e);
    if (r) return decisionWords(r, e.decision);
    return String(e.reason || '').replace(/\s+(Not promoted|Not dropped|Confidence)\b.*$/s, ''); // the runner's sentence, without the rule
  }
  if ((e.decision === 'aa_check' || e.decision === 'aa_warning') && run.lab?.aa) return fairnessWords(run.lab.aa);
  if (e.decision === 'kept_previous_round' && Number.isFinite(e.input?.failed_revision) && Number.isFinite(e.input?.kept_revision)) {
    return `Round ${e.input.failed_revision + 1} couldn’t be built, so round ${e.input.kept_revision + 1} is kept — you decide at go-live.`;
  }
  return e.reason;
}

/** Small facts pulled from an entry's input/data, shown inline. */
function facts(e, run) {
  const f = [];
  const i = e.input && typeof e.input === 'object' ? e.input : {};
  const d = e.data && typeof e.data === 'object' ? e.data : {};
  // Lab decisions: the same one line as everywhere ("Unclear · rated it a bit lower (−0.35 out of 10)"), from the result
  // file when it is there (the log's own number is the screenshot vote only), else from the logged input.
  const lr = labResultFor(run, e);
  if (lr) f.push(shortLine(lr));
  else if (e.step === 'lab' && LAB_DECISIONS.includes(e.decision) && ('effect_points' in i || 'confidence' in i || typeof i.probability === 'number')) f.push(labScore(i).text);
  if (e.decision === 'kept_previous_round' && d.failure) f.push(`Round ${(i.failed_revision ?? 0) + 1}: ${plainReason(d.failure).text}`);
  if (typeof i.personas === 'number') f.push(`${i.personas} shoppers`);
  if (typeof i.revision === 'number' && i.revision > 0) f.push(`round ${i.revision + 1}`);
  if (typeof i.attempts === 'number') f.push(`${i.attempts} ${i.attempts === 1 ? 'attempt' : 'attempts'}`);
  if (typeof i.attempt === 'number') f.push(`attempt ${i.attempt}`);
  if (typeof d.cost_usd === 'number') f.push(money(d.cost_usd));
  if (Array.isArray(i.usable)) f.push(`${i.usable.length} usable`);
  if (Array.isArray(i.skipped) && i.skipped.length) f.push(`${i.skipped.length} skipped`);
  if (e.approval?.comment) f.push(`“${e.approval.comment}”`);
  if (e.decision === 'published_code' && i.commit) f.push(`commit ${i.commit}`);
  return f;
}

/** GitHub links on "published_code" entries (only https URLs from the runner). */
function codeLinks(e) {
  if (e.decision !== 'published_code') return '';
  const d = e.data || {};
  const ok = (u) => typeof u === 'string' && /^https:\/\//.test(u);
  const links = [ok(d.url) && `<a class="link small" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">View on GitHub${ICONS.external}</a>`, ok(d.commit_url) && `<a class="link link--quiet small" href="${esc(d.commit_url)}" target="_blank" rel="noopener noreferrer">View commit${ICONS.external}</a>`].filter(Boolean);
  return links.length ? `<div class="ev__links">${links.join('')}</div>` : '';
}

/** Retry entries: did the builder switch model for the next attempt? (an agent decision worth showing) */
function escalation(e, run) {
  if (e.decision !== 'retry_build' || !e.variant_id) return null;
  const v = run.variants?.[e.variant_id];
  const n = e.input?.attempt;
  if (!v || typeof n !== 'number' || (e.input?.revision ?? 0) !== v.revision) return null;
  const a = v.attempts.find((x) => x.n === n);
  const b = v.attempts.find((x) => x.n === n + 1);
  return a?.model && b?.model && a.model !== b.model ? b.model : null;
}

function details(e) {
  const strip = (o) => {
    if (!o || typeof o !== 'object') return o;
    const { event_key, ...rest } = o;
    return rest;
  };
  const parts = [];
  if (e.approval) parts.push(['Approval', strip(e.approval)]);
  if (e.input != null && !(typeof e.input === 'object' && !Object.keys(e.input).length)) parts.push(['Input', e.input]);
  const d = strip(e.data);
  if (d && Object.keys(d).length) parts.push(['Data', d]);
  if (!parts.length) return '';
  return `<details class="ev__more"><summary>Details</summary>${parts
    .map(([k, v]) => `<div class="ev__kv"><div class="ev__k">${k}</div><pre class="code">${esc(JSON.stringify(v, null, 2))}</pre></div>`)
    .join('')}</details>`;
}

const MARK = {
  agent: ['agent', 'The agent'],
  people: ['people', 'You'],
  waiting: ['waiting', 'Waiting for you'],
  handoff: ['handoff', 'Handed to you'],
  warn: ['warn', 'Warning'],
  error: ['error', 'Error'],
};

export function renderEvent(e, run, { isNew = false, wide = false } = {}) {
  const [cls, who] = MARK[e.kind] || MARK.agent;
  const f = facts(e, run);
  const esc2 = escalation(e, run);
  const vname = e.variant_id ? variantName(run, e.variant_id) : '';
  const label = e.approval ? (e.approval.approved ? 'Approved' : 'Stopped') : decisionName(e.decision);
  return `<li class="ev ev--${cls}${isNew ? ' is-new' : ''}${wide ? ' ev--wide' : ''}" data-key="${esc(e.key)}">
    <span class="ev__mark" title="${esc(who)}" aria-label="${esc(who)}"></span>
    <div class="ev__body">
      <div class="ev__meta">
        <time datetime="${esc(e.ts)}">${esc(clock(e.ts))}</time>
        <span class="ev__step">${esc(STEP_NAMES[e.step] || e.step)}</span>
        <span class="ev__decision">${esc(label)}</span>
        ${vname ? `<span class="vbadge" title="${esc(e.variant_id)}">${esc(vname)}</span>` : ''}
      </div>
      <p class="ev__text">${esc(entryText(e, run))}</p>
      ${codeLinks(e)}
      ${f.length || esc2 || e.input?.flags?.length ? `<div class="ev__facts">${f.map((x) => `<span>${esc(x)}</span>`).join('')}${esc2 ? `<span class="tag tag--agent">${ICONS.agent}Switched to ${esc(modelName(esc2))}</span>` : ''}${Array.isArray(e.input?.flags) ? flagChips(e.input.flags) : ''}</div>` : ''}
      ${details(e)}
    </div>
  </li>`;
}

/** Right rail. */
export function renderRail(run, ui) {
  const entries = feedEntries(run);
  const seen = ui.feedSeen[run.run_id] ?? entries.length;
  const live = run.status === 'running';
  return `<aside class="rail-col" id="rail-col" aria-label="Agent activity"><div class="rail">
    <div class="rail__head">
      <div class="rail__title">
        <h2 class="h3">Agent activity${xp('feed')}</h2>
        <span class="live-dot${live ? ' is-on' : ''}">${live ? 'Live' : run.status === 'waiting' ? 'Waiting for you' : run.status === 'done' ? 'Finished' : 'Idle'}</span>
      </div>
      <label class="switch" title="Keep the newest event in view">
        <input type="checkbox" data-action="toggle-follow"${attr('checked', ui.feedFollow)}>
        <span class="switch__track" aria-hidden="true"></span><span>Follow</span>
      </label>
    </div>
    <div class="rail__export">
      <button type="button" class="btn btn--quiet btn--sm" data-action="export-log" data-format="json" title="Download every log entry with its inputs and data, your approvals, the brief and the run’s file list (JSON)">${ICONS.arrowDown}Export log</button>
      <button type="button" class="btn btn--quiet btn--sm" data-action="export-log" data-format="csv" title="Download the timeline as a spreadsheet: one row per event (CSV)">CSV</button>${xp('log')}
      <span class="tip-wrap">
        <button type="button" class="btn btn--quiet btn--sm${ui.refreshing ? ' is-busy' : ''}" id="reload-data" data-action="reload-data" aria-describedby="reload-tip"${attr('disabled', ui.refreshing)}>${ICONS.reload}${ui.refreshing ? 'Reloading…' : 'Reload'}</button>
        <span class="tip" role="tooltip" id="reload-tip">Re-reads every file of this run from disk, skipping the console’s caches. The page already updates on its own; use this if something looks out of date.</span>
      </span>
    </div>
    <div class="legend legend--rail">
      <span><i class="ev__mark ev--agent-m"></i>Agent</span>
      <span><i class="ev__mark ev--people-m"></i>You</span>
      <span><i class="ev__mark ev--warn-m"></i>Warning</span>
      <span><i class="ev__mark ev--error-m"></i>Error</span>
    </div>
    <ol class="feed" id="feed" data-run="${esc(run.run_id)}">
      ${entries.map((e, i) => renderEvent(e, run, { isNew: i >= seen })).join('')}
    </ol>
    <button type="button" class="jump${ui.feedFollow ? '' : ' is-visible'}" data-action="feed-latest">${ICONS.arrowDown}<span>Latest</span></button>
  </div></aside>`;
}

// ---------- export: the whole log of this run, for the record ----------
const csvCell = (v) => {
  const t = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
/**
 * Everything the old Activity log page showed, as files: JSON (every log.jsonl entry with its input and data, your
 * approvals, the brief and the run's file list) and a CSV timeline (one row per event, the sentence the rail shows next to
 * the one the agent logged). Built in the browser from the run state the page already has; nothing is sent anywhere.
 */
export function logExport(run, now = new Date().toISOString()) {
  const entries = feedEntries(run);
  const json = JSON.stringify(
    {
      run_id: run.run_id,
      exported_at: now,
      status: run.status,
      shop: run.brief?.shop_url || null,
      brief: run.brief,
      approvals: run.approvals,
      log: run.log,
      files: (run.files || []).map((f) => ({ path: f.path, group: f.group, size: f.size, mtime: f.mtime ?? null })),
    },
    null,
    2,
  );
  const head = ['time', 'who', 'step', 'decision', 'variant', 'what the console shows', 'reason as logged', 'input', 'data'];
  const who = (e) => (e.approval || e.kind === 'people' ? 'you' : e.kind === 'error' ? 'error' : e.kind === 'warn' ? 'warning' : 'agent');
  const rows = entries.map((e) => [e.ts, who(e), STEP_NAMES[e.step] || e.step, e.approval ? (e.approval.approved ? 'approved' : 'stopped') : e.decision, e.variant_id ? variantName(run, e.variant_id) : '', entryText(e, run), e.reason, e.approval || e.input, e.data]);
  const csv = [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  return { json, csv, base: `${run.run_id}-activity` };
}

export { statusIcon };
