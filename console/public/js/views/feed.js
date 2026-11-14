// Agent activity: every log.jsonl entry plus the user's approvals, as a live event stream (rail) and as the Activity log page.
import { esc, attr } from '../dom.js';
import { STEP_NAMES, GATE_COPY, clock, chip, statusIcon, variantName, modelName, money, ICONS, fileUrl, num, labScore, flagChips } from '../ui.js';
import { xp } from '../explain.js';
import { dropdown } from '../dropdown.js';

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
  aa_check: 'A/A check',
  aa_warning: 'A/A warning',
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

/** Small facts pulled from an entry's input/data, shown inline. */
function facts(e, run) {
  const f = [];
  const i = e.input && typeof e.input === 'object' ? e.input : {};
  const d = e.data && typeof e.data === 'object' ? e.data : {};
  // Lab decisions: the honest score ("+0.8/10 · confidence high (0.92)"); old entries only had the uncalibrated probability.
  // The A/A entry logs only a confidence (old runs: the probability), so read the fairness check's own file for it.
  const aa = ['aa_check', 'aa_warning'].includes(e.decision) && run.lab?.aa ? run.lab.aa : null;
  if (aa) f.push(`A/A ${labScore(aa).text.replace(/^[^·]*· /, '')}`);
  else if ('effect_points' in i || 'confidence' in i || typeof i.probability === 'number') f.push(labScore(i).text);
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
      <p class="ev__text">${esc(e.reason)}</p>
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
  return `<aside class="rail-col" aria-label="Agent activity"><div class="rail">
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

// ---------- full log page ----------
export function renderLogView(run, ui) {
  const all = feedEntries(run);
  const f = ui.logFilter;
  const steps = [...new Set(all.map((e) => e.step))];
  const variants = [...new Set(all.map((e) => e.variant_id).filter(Boolean))];
  const kinds = [
    ['', 'Everything'],
    ['agent', 'Agent decisions'],
    ['people', 'Your approvals'],
    ['warn', 'Warnings'],
    ['error', 'Errors'],
  ];
  const shown = all.filter(
    (e) =>
      (!f.step || e.step === f.step) &&
      (!f.variant || e.variant_id === f.variant) &&
      (!f.kind || (f.kind === 'people' ? ['people', 'waiting', 'handoff'].includes(e.kind) : e.kind === f.kind)),
  );
  const LABELS = { step: 'Filter by step', variant: 'Filter by variant', kind: 'Filter by kind of event' };
  const select = (name, value, opts) =>
    dropdown({ id: `log-${name}`, label: LABELS[name], value, size: 'sm', attrs: `data-filter="${name}"`, options: opts.map(([v, t]) => ({ value: v, label: t })) });
  return `<section class="view">
    <header class="view__head">
      <div>
        <h2 class="h2">Activity log${xp('log')}</h2>
        <p class="lede">Every decision the agent made, with its reason, and every file it left behind.</p>
      </div>
      <span class="tip-wrap">
        <button type="button" class="btn btn--ghost btn--sm${ui.refreshing ? ' is-busy' : ''}" id="reload-data" data-action="reload-data" aria-describedby="reload-tip"${attr('disabled', ui.refreshing)}>${ICONS.reload}${ui.refreshing ? 'Reloading…' : 'Reload data'}</button>
        <span class="tip" role="tooltip" id="reload-tip">Re-reads every file of this run from disk, skipping the console’s caches. The page already updates on its own; use this if something looks out of date.</span>
      </span>
    </header>
    <div class="log-layout">
      <div class="card">
        <div class="filters">
          ${select('step', f.step, [['', 'All steps'], ...steps.map((s) => [s, STEP_NAMES[s] || s])])}
          ${select('variant', f.variant, [['', 'All variants'], ...variants.map((v) => [v, variantName(run, v)])])}
          ${select('kind', f.kind, kinds)}
          <span class="muted">${shown.length} of ${all.length} events</span>
        </div>
        <ol class="feed feed--wide">${shown.map((e) => renderEvent(e, run, { wide: true })).join('') || '<li class="empty">No events match these filters.</li>'}</ol>
      </div>
      ${renderArtifacts(run)}
    </div>
  </section>`;
}

const ORDER = ['Brief', 'Competitors', 'Captures', 'Patterns', 'Variants', 'Lab', 'Approvals', 'Activity log', 'Other'];
const size = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b > 1e3 ? `${Math.round(b / 1e3)} KB` : `${b} B`);
export function renderArtifacts(run) {
  const groups = {};
  for (const f of run.files) (groups[f.group] ||= []).push(f);
  return `<div class="card artifacts" id="artifacts">
    <div class="card__head"><h3 class="h3">Run files${xp('files')}</h3><span class="muted">${num(run.files.length)} files in runs/${esc(run.run_id)}/</span></div>
    ${ORDER.filter((g) => groups[g])
      .map(
        (g) => `<details class="art-group"${attr('open', ['Brief', 'Approvals', 'Activity log', 'Competitors'].includes(g))}>
          <summary><span>${esc(g)}</span><span class="muted">${groups[g].length}</span></summary>
          <ul>${groups[g]
            .map(
              (f) => `<li><a href="${fileUrl(run.run_id, f.path)}" class="file-link" data-action="open-file" data-file-path="${esc(f.path)}">${['.png', '.jpg', '.jpeg', '.webp'].includes(f.ext) ? ICONS.image : ICONS.file}<span class="file-link__path">${esc(f.path)}</span></a><span class="muted">${size(f.size)}</span></li>`,
            )
            .join('')}</ul>
        </details>`,
      )
      .join('')}
  </div>`;
}

export { statusIcon };
