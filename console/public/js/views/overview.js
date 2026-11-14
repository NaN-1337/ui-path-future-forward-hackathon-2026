// Overview (/): a dashboard of what needs you, what is running and what comes next: needs your input, live tests,
// agents working now, next scheduled runs, AI spend and the latest runs. Runs (/runs): every run, filterable by who
// started it (manual / scheduled). Runs start from a shop's page (/shops/<id>), never from here.
import { esc, attr } from '../dom.js';
import { statusPill, statusIcon, dateTime, host, money, headline, ICONS, GATE_COPY, skeleton, num, pct, ago, triggerBadge } from '../ui.js';
import { xp } from '../explain.js';
import { whenText } from '../schedule.js';

const needsYou = (r) => Boolean(r.pendingGate && r.status !== 'error');

function needsPanel(runs, ov) {
  const waiting = (runs || []).filter(needsYou);
  const failed = (runs || []).filter((r) => r.status === 'error');
  const items = [
    ...(ov?.paused || []).map(
      (p) => `<div class="ov-todo ov-todo--paused" data-key="p-${esc(p.shop_id)}">
        ${statusIcon('paused')}<span class="ov-todo__text"><b>Schedule paused: ${esc(p.name)}</b><span class="muted small">${esc(p.reason)}. ${esc(p.schedule_text)}.</span></span><a class="btn btn--sm btn--ghost" href="/shops/${encodeURIComponent(p.shop_id)}" data-nav>Open to resume</a></div>`,
    ),
    ...waiting.map(
      (r) => `<a class="ov-todo" data-key="w-${esc(r.run_id)}" href="/runs/${encodeURIComponent(r.run_id)}?approve=${r.pendingGate}" data-nav>
        ${statusIcon('waiting')}<span class="ov-todo__text"><b>${esc(GATE_COPY[r.pendingGate].title)}</b><span class="muted small">${esc(host(r.brief.shop_url))} · ${esc(r.run_id)} · ${triggerBadge(r, { short: true })}</span></span><span class="ov-todo__go">Review${ICONS.chevron}</span></a>`,
    ),
    ...failed.map(
      (r) => `<div class="ov-todo ov-todo--failed" data-key="f-${esc(r.run_id)}">
        ${statusIcon('failed')}<span class="ov-todo__text"><b>Failed: ${esc(r.error || 'the agent stopped on an error')}</b><span class="muted small">${esc(host(r.brief.shop_url))} · <a class="link link--quiet" href="/runs/${encodeURIComponent(r.run_id)}" data-nav>${esc(r.run_id)}</a></span></span><button type="button" class="btn btn--sm btn--ghost" data-action="resume" data-run="${esc(r.run_id)}">${ICONS.play}Resume</button></div>`,
    ),
  ];
  return `<section class="card ov-panel ov-panel--needs" aria-labelledby="ov-needs-t" data-key="needs">
    <div class="card__head"><h2 class="h3" id="ov-needs-t">Needs your input${xp('ov-needs')}</h2>${waiting.length ? `<span class="ov-count">${ICONS.bang}${waiting.length}</span>` : ''}</div>
    ${!runs ? `<div class="pad">${skeleton({ lines: 2, title: false })}</div>` : items.length ? `<div class="ov-list">${items.join('')}</div>` : '<p class="ov-empty muted">Nothing waits for you. A run stops here when it needs one of your four approvals, and a paused schedule shows here too.</p>'}
  </section>`;
}

const AUTO_WORD = { golive: 'Sent live', winner: 'Winner', competitors: 'Shops approved', patterns: 'Ideas picked' };
/** What autopilot did on the owner's behalf that changes the shop: go-lives, winners, runs it ended. Newest first. */
function autoPanel(runs) {
  const acts = (runs || [])
    .flatMap((r) => (r.auto_actions || []).filter((a) => a.gate === 'golive' || a.gate === 'winner').map((a) => ({ ...a, run: r })))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  if (!acts.length) return '';
  const what = (a) =>
    a.gate === 'golive'
      ? a.approved ? `${a.names.join(', ')} went live on ${host(a.run.brief.shop_url)}` : `Run ended: nothing passed the lab (${host(a.run.brief.shop_url)})`
      : a.items[0] === 'control' ? `Live test ended, ${host(a.run.brief.shop_url)} stays as it is` : `${a.names[0]} is now part of ${host(a.run.brief.shop_url)}`;
  return `<section class="card ov-panel ov-panel--auto" aria-labelledby="ov-auto-t" data-key="auto">
    <div class="card__head"><h2 class="h3" id="ov-auto-t">Changed automatically${xp('ov-auto')}</h2><span class="muted small">By your autopilot rule; you were not asked</span></div>
    <div class="ov-list">${acts
      .slice(0, 6)
      .map(
        (a) => `<a class="ov-row" data-key="a-${esc(a.run.run_id)}-${a.gate}" href="/runs/${encodeURIComponent(a.run.run_id)}${a.gate === 'golive' && a.approved ? '/live' : ''}" data-nav>
          <span class="ov-row__ic">${a.gate === 'winner' && a.items[0] !== 'control' ? ICONS.check : ICONS.agent}</span><span class="ov-row__main"><b title="${esc(a.comment)}">${esc(AUTO_WORD[a.gate])}: ${esc(what(a))}</b><span class="muted small" title="${esc(a.comment)}">${esc(a.comment)}</span></span>
          <span class="ov-row__nums small"><span>${esc(dateTime(a.at))}</span><span class="muted">${esc(a.run.run_id)}</span></span></a>`,
      )
      .join('')}</div>
  </section>`;
}

function liveItem(l) {
  return `<a class="ov-row" data-key="${esc(l.run_id)}" href="/runs/${encodeURIComponent(l.run_id)}/live" data-nav>
    <span class="ov-row__main"><b>${esc(host(l.shop_url))}</b><span class="muted small">${esc(l.run_id)} · ${num(l.arms)} versions</span></span>
    <span class="ov-row__nums"><span><b>${l.visitors == null ? '–' : num(l.visitors)}</b> <span class="muted small">visitors</span></span>
    <span class="small">${l.leader ? `Leading: <b title="${esc(l.leader.name)}">${esc(l.leader.name)}</b> ${pct(l.leader.rate, 1)}` : l.reachable ? '<span class="muted">No visitors yet</span>' : '<span class="muted">Shop not answering</span>'}</span></span>
  </a>`;
}
function livePanel(ov) {
  return `<section class="card ov-panel" aria-labelledby="ov-live-t" data-key="live">
    <div class="card__head"><h2 class="h3" id="ov-live-t">Live tests running${xp('ov-live')}</h2></div>
    ${!ov ? `<div class="pad">${skeleton({ lines: 2, title: false })}</div>` : ov.live.length ? `<div class="ov-list">${ov.live.map(liveItem).join('')}</div>` : '<p class="ov-empty muted">No live test right now. A test goes live after you approve go-live; one at a time per shop.</p>'}
  </section>`;
}

function agentsPanel(runs) {
  const busy = (runs || []).filter((r) => r.runner?.running && !['done', 'stopped'].includes(r.status));
  // A watching runner that waits for you is not working: it shows under Needs your input.
  const working = busy.filter((r) => !needsYou(r));
  return `<section class="card ov-panel" aria-labelledby="ov-agents-t" data-key="agents">
    <div class="card__head"><h2 class="h3" id="ov-agents-t">Agents working now${xp('ov-agents')}</h2>${working.length ? `<span class="muted small">${working.length} ${working.length === 1 ? 'agent' : 'agents'}</span>` : ''}</div>
    ${
      !runs
        ? `<div class="pad">${skeleton({ lines: 2, title: false })}</div>`
        : working.length
          ? `<div class="ov-list">${working
              .map(
                (r) => `<a class="ov-row" data-key="${esc(r.run_id)}" href="/runs/${encodeURIComponent(r.run_id)}" data-nav>
                  ${statusIcon('running', { size: 'sm', label: false })}<span class="ov-row__main"><b>${esc(r.stage?.label || 'Working')}</b><span class="muted small">${esc(host(r.brief.shop_url))} · ${esc(r.run_id)}</span></span>
                  <span class="ov-row__nums small">${triggerBadge(r, { short: true })}<span class="muted">${r.lastLog?.ts ? `last step ${esc(ago(r.lastLog.ts))}` : ''}</span></span></a>`,
              )
              .join('')}</div>`
          : `<p class="ov-empty muted">No agent is working right now.${busy.length ? ` ${busy.length} ${busy.length === 1 ? 'run waits' : 'runs wait'} for you.` : ''}</p>`
    }
  </section>`;
}

function nextPanel(ov) {
  return `<section class="card ov-panel" aria-labelledby="ov-next-t" data-key="next">
    <div class="card__head"><h2 class="h3" id="ov-next-t">Next scheduled runs${xp('ov-next')}</h2><a class="link small" href="/shops" data-nav>Shops</a></div>
    ${
      !ov
        ? `<div class="pad">${skeleton({ lines: 2, title: false })}</div>`
        : ov.scheduled.length
          ? `<div class="ov-list">${ov.scheduled
              .slice(0, 6)
              .map(
                (s) => `<a class="ov-row" data-key="${esc(s.shop_id)}" href="/shops/${encodeURIComponent(s.shop_id)}" data-nav>
                  <span class="ov-row__ic">${ICONS.calendar}</span><span class="ov-row__main"><b>${esc(s.name)}</b><span class="muted small">${esc(s.schedule_text)}</span></span>
                  <span class="ov-row__nums small"><b>${esc(whenText(s.next_at, ov.tz))}</b>${s.would_skip ? `<span class="ov-warn" title="${esc(s.would_skip)}">${statusIcon('warn', { size: 'xs', label: false })}Would be skipped now</span>` : ''}</span></a>`,
              )
              .join('')}</div>`
          : '<p class="ov-empty muted">No automatic runs yet. <a class="link" href="/shops" data-nav>Open a shop</a> to run it daily, weekly or monthly.</p>'
    }
  </section>`;
}

function spendRow(ov, runs) {
  const s = ov?.spend;
  const waiting = (runs || []).filter(needsYou).length;
  return `<div class="ov-stats" data-key="spend">${xp('ov-spend', { corner: true })}<dl class="stats">
    <div><dt>Need you</dt><dd>${runs ? num(waiting) : '–'}</dd></div>
    <div><dt>Live tests</dt><dd>${ov ? num(ov.live.length) : '–'}</dd></div>
    <div><dt>Runs in all</dt><dd>${runs ? num(runs.length) : '–'}</dd></div>
    <div title="${s ? `${s.runs7} runs started in the last 7 days; ${money(s.scheduled7)} of it from scheduled runs` : ''}"><dt>AI spend, last 7 days</dt><dd>${s ? money(s.last7) : '–'}</dd></div>
    <div><dt>AI spend, all time</dt><dd>${s ? money(s.total) : '–'}</dd></div>
  </dl></div>`;
}

/** The landing page (/): the dashboard. */
export function renderOverview(S) {
  const runs = S.runs;
  const ov = S.overview ? { ...S.overview, tz: S.overview.tz || S.shops?.tz } : null;
  const first = runs && !runs.length;
  return `<section class="page page--overview">
    <header class="page__head page__head--row">
      <div>${headline('Overview.')}<p class="lede">What needs you, what the agent is doing, and what comes next.</p></div>
      <a class="btn btn--ghost" href="/shops" data-nav>${ICONS.shop}Shops</a>
    </header>
    ${
      first
        ? `<section class="card empty-card ov-first" data-key="first"><p class="h3">Connect your first shop</p><p class="muted">Runs start from a shop: pick one on this server or connect your own, choose its run settings, then start a run or schedule one.</p><p><a class="uip-cta btn-cta" href="/shops" data-nav>Go to Shops</a></p></section>`
        : ''
    }
    ${spendRow(ov, runs)}
    ${needsPanel(runs, ov)}
    ${autoPanel(runs)}
    <div class="ov-grid">
      ${livePanel(ov)}
      ${agentsPanel(runs)}
      ${nextPanel(ov)}
    </div>
    <section class="block" id="latest-runs">
      <div class="block__head"><h2 class="h2">Recent runs${xp('latest-runs')}</h2>${runs?.length > 6 ? '<a href="/runs" data-nav class="link">See all runs</a>' : ''}</div>
      ${runsTable(runs ? runs.slice(0, 6) : null, { compact: true })}
    </section>
  </section>`;
}

/** How a run ended early, under its status: the thresholds of scheduled runs. */
export const ENDED_TEXT = { nothing_new: 'Ended: nothing new worth testing', nothing_passed: 'Ended: nothing passed the lab', spend_cap: 'Stopped by the spending limit' };

export function runsTable(runs, { compact = false, empty = '' } = {}) {
  if (!runs) return `<div class="card table-card"><div class="pad">${skeleton({ lines: 4, title: false })}</div></div>`;
  if (!runs.length) {
    return `<div class="card empty-card"><p class="h3">No runs yet</p><p class="muted">${empty || '<a class="link" href="/shops" data-nav>Open a shop</a> and start a run, or schedule one. It shows up here.'}</p></div>`;
  }
  return `<div class="card table-card">
    <table class="table runs-table">
      <thead><tr><th>Shop</th><th>Started</th><th>Started by</th><th>Status</th><th>Current step</th>${compact ? '' : '<th class="num">LLM spend</th>'}<th class="actions"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>
        ${runs
          .map((r) => {
            const href = `/runs/${encodeURIComponent(r.run_id)}`;
            const failed = r.status === 'error';
            const gate = r.pendingGate && !failed ? GATE_COPY[r.pendingGate] : null;
            return `<tr data-key="${esc(r.run_id)}" class="row-link${failed ? ' is-failed' : ''}" data-href="${href}">
              <td><a href="${href}" data-nav class="cell-title">${esc(host(r.brief.shop_url))}</a><div class="muted small">${esc(r.run_id)}${r.lucky ? ', feeling lucky' : ''}</div></td>
              <td>${esc(dateTime(r.brief.created_at))}</td>
              <td>${triggerBadge(r)}</td>
              <td>${statusPill(r.status)}${ENDED_TEXT[r.ended] ? `<div class="muted small" title="${esc(ENDED_TEXT[r.ended])}">${esc(ENDED_TEXT[r.ended])}</div>` : ''}${failed && r.error ? `<div class="run-err small">${esc(r.error)}</div>` : ''}</td>
              <td><span class="stage-cell">${statusIcon(r.stage.state, { size: 'sm' })}<span>${gate ? esc(gate.short) : esc(r.stage.label)}</span></span></td>
              ${compact ? '' : `<td class="num">${money(r.cost)}</td>`}
              <td class="actions">
                ${gate ? `<a class="btn btn--sm btn--attn" href="${href}?approve=${r.pendingGate}" data-nav>Review</a>` : `<a class="btn btn--sm btn--ghost" href="${href}" data-nav>Open</a>`}
                ${r.status === 'paused' || failed ? `<button type="button" class="btn btn--sm btn--ghost" data-action="resume" data-run="${esc(r.run_id)}">Resume</button>` : ''}
              </td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>
  </div>`;
}

export const RUN_FILTERS = [
  ['all', 'All'],
  ['manual', 'Manual'],
  ['scheduled', 'Scheduled'],
];
export const filterRuns = (runs, f) => (!runs || !f || f === 'all' ? runs : runs.filter((r) => (r.trigger === 'scheduled' ? 'scheduled' : 'manual') === f));

export function renderRunsPage(S) {
  const f = S.ui.runsFilter || 'all';
  const all = S.runs;
  const count = (k) => (all ? filterRuns(all, k).length : null);
  return `<section class="page">
    <header class="page__head">
      ${headline('Runs.').replace('</h1>', `${xp('runs-list')}</h1>`)}<p class="lede">Every run keeps its files in runs/&lt;run name&gt;/, so you can inspect every decision later. New runs start from a shop’s page.</p>
    </header>
    <div class="ov-filter" role="group" aria-label="Show runs started by">
      <span class="muted small" id="runs-filter-l">Started by${xp('runs-filter')}</span>
      <div class="seg" aria-labelledby="runs-filter-l">${RUN_FILTERS.map(([k, label]) => `<label class="seg__opt"><input type="radio" name="runs-filter" value="${k}" data-bind="runsFilter"${attr('checked', f === k)}><span>${esc(label)}${count(k) != null ? ` <span class="muted">${count(k)}</span>` : ''}</span></label>`).join('')}</div>
    </div>
    ${runsTable(filterRuns(all, f), { empty: f === 'scheduled' ? 'No scheduled runs yet. <a class="link" href="/shops" data-nav>Open a shop</a> and turn on automatic runs.' : f === 'manual' ? 'No manual runs. <a class="link" href="/shops" data-nav>Open a shop</a> and press Start a run now.' : '' })}
  </section>`;
}
