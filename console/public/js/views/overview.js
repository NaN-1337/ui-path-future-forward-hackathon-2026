// Overview (/): a dashboard of what needs you, what is running and what comes next. A band of four key figures (needs
// you, live tests, agents working, AI spend with its last 14 days), then needs your input, what changed automatically,
// live tests (with the shop's thumbnail and the leader against your current shop), agents working now (the step each is
// on), next scheduled runs and the latest runs. Each section has its icon and accent colour by meaning (owner decision,
// see console/DESIGN.md "Accents"). Runs (/runs): every run, filterable by who started it (manual / scheduled).
// Runs start from a shop's page (/shops/<id>), never from here.
import { esc, attr } from '../dom.js';
import { statusPill, statusIcon, dateTime, host, money, headline, ICONS, GATE_COPY, skeleton, num, pct, ago, triggerBadge, siteFrame } from '../ui.js';
import { xp } from '../explain.js';
import { whenText } from '../schedule.js';

const needsYou = (r) => Boolean(r.pendingGate && r.status !== 'error');
/** style="--i: n" for the staggered entrance (components/frame.css .rise). */
const rise = (i) => ` style="--i: ${i}"`;

/** A section title with its icon tile, coloured by what the section means: attn | live | agent | auto | spend. */
const title = (id, tone, icon, text, marker) => `<h2 class="h3 ov-title" id="${id}"><span class="ov-ic ov-ic--${tone}" aria-hidden="true">${ICONS[icon]}</span><span>${esc(text)}</span>${marker}</h2>`;

/** A tiny pixel run (the brand's motif) above an empty state's sentence, in the section's accent. */
const art = (tone) => `<span class="ov-art ov-art--${tone}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>`;
const empty = (tone, html) => `<div class="ov-empty">${art(tone)}<p class="muted">${html}</p></div>`;

// ---------- the band of key figures ----------
function kpiBand(ov, runs, working) {
  const s = ov?.spend;
  const waiting = runs ? runs.filter(needsYou).length : null;
  const failed = runs ? runs.filter((r) => r.status === 'error').length : 0;
  const paused = ov?.paused?.length || 0;
  const live = ov ? ov.live.length : null;
  const visitors = ov ? ov.live.reduce((t, l) => t + (l.visitors || 0), 0) : 0;
  const next = ov?.scheduled?.[0];
  const daily = s?.daily || [];
  const top = Math.max(...daily.map((d) => d.usd), 0);
  const value = (n, fmt = 'int') => (n == null ? '–' : `<span data-count="${n}" data-format="${fmt}">${fmt === 'money' ? money(n) : num(n)}</span>`);
  const bars = daily.length
    ? `<span class="kpi__bars" role="img" aria-label="${esc(`AI spend per day, last 14 days: ${daily.filter((d) => d.usd > 0).length} days with spend, highest ${money(top)}`)}">${daily
        .map((d, i) => `<i class="${d.usd > 0 ? 'has' : ''}${i === daily.length - 1 ? ' is-today' : ''}" style="--h: ${top > 0 ? Math.round((d.usd / top) * 100) : 0}%" title="${esc(`${d.day}: ${money(d.usd)}, ${d.runs} ${d.runs === 1 ? 'run' : 'runs'} started`)}"></i>`)
        .join('')}</span>`
    : '';
  return `<div class="ov-stats" data-key="spend">${xp('ov-spend', { corner: true })}<div class="kpis">
    <a class="kpi kpi--attn rise${waiting ? ' is-on' : ''}" href="#ov-needs"${rise(0)} data-key="k-needs">
      <span class="kpi__top"><span class="kpi__ic">${ICONS.inbox}</span><span>Need you</span></span>
      <span class="kpi__value">${value(waiting)}</span>
      <span class="kpi__sub">${runs ? (waiting ? `${waiting === 1 ? 'An approval waits' : 'Approvals wait'} for you${failed ? `; ${failed} failed` : ''}` : failed || paused ? `${failed ? `${failed} failed` : ''}${failed && paused ? ', ' : ''}${paused ? `${paused} schedule paused` : ''}` : 'Nothing waits for you') : '&nbsp;'}</span>
    </a>
    <a class="kpi kpi--live rise${live ? ' is-on' : ''}" href="#ov-live"${rise(1)} data-key="k-live">
      <span class="kpi__top"><span class="kpi__ic">${ICONS.live}</span><span>Live tests</span>${live ? '<span class="kpi__pulse" title="Real visitors are in a test right now"></span>' : ''}</span>
      <span class="kpi__value">${value(live)}</span>
      <span class="kpi__sub">${ov ? (live ? `<b>${num(visitors)}</b> visitors so far` : 'No test with real visitors') : '&nbsp;'}</span>
    </a>
    <a class="kpi kpi--agent rise${working?.length ? ' is-on' : ''}" href="#ov-agents"${rise(2)} data-key="k-agents">
      <span class="kpi__top"><span class="kpi__ic">${ICONS.agent}</span><span>Agents working</span>${working?.length ? statusIcon('running', { size: 'xs', label: false }) : ''}</span>
      <span class="kpi__value">${value(working ? working.length : null)}</span>
      <span class="kpi__sub">${ov ? (next ? `Next scheduled: <b>${esc(next.name)}</b>, ${esc(whenText(next.next_at, ov.tz))}` : 'No automatic runs planned') : '&nbsp;'}</span>
    </a>
    <div class="kpi kpi--spend rise"${rise(3)} data-key="k-spend" title="${s ? esc(`${s.runs7} runs started in the last 7 days; ${money(s.scheduled7)} of it from scheduled runs`) : ''}">
      <span class="kpi__top"><span class="kpi__ic">${ICONS.coin}</span><span>AI spend, last 7 days</span></span>
      <span class="kpi__row"><span class="kpi__value">${value(s ? s.last7 : null, 'money')}</span>${bars}</span>
      <span class="kpi__sub">AI spend, all time <b>${s ? money(s.total) : '–'}</b>${runs ? ` · ${num(runs.length)} ${runs.length === 1 ? 'run' : 'runs'} in all` : ''}</span>
    </div>
  </div></div>`;
}

// ---------- needs your input ----------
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
        ${statusIcon('waiting')}<span class="ov-todo__text"><b>${esc(GATE_COPY[r.pendingGate].title)}</b><span class="muted small">${esc(host(r.brief.shop_url))} · ${esc(r.run_id)} · ${triggerBadge(r, { short: true })}</span></span><span class="ov-todo__step small muted">Step ${GATE_COPY[r.pendingGate].n} of 4</span><span class="ov-todo__go">Review${ICONS.chevron}</span></a>`,
    ),
    ...failed.map(
      (r) => `<div class="ov-todo ov-todo--failed" data-key="f-${esc(r.run_id)}">
        ${statusIcon('failed')}<span class="ov-todo__text"><b>Failed: ${esc(r.error || 'the agent stopped on an error')}</b><span class="muted small">${esc(host(r.brief.shop_url))} · <a class="link link--quiet" href="/runs/${encodeURIComponent(r.run_id)}" data-nav>${esc(r.run_id)}</a></span></span><button type="button" class="btn btn--sm btn--ghost" data-action="resume" data-run="${esc(r.run_id)}">${ICONS.play}Resume</button></div>`,
    ),
  ];
  return `<section class="card ov-panel ov-panel--needs rise" aria-labelledby="ov-needs-t" data-key="needs" id="ov-needs"${rise(4)}>
    <div class="card__head ov-head">${title('ov-needs-t', 'attn', 'inbox', 'Needs your input', xp('ov-needs'))}${waiting.length ? `<span class="ov-count">${ICONS.bang}${waiting.length} waiting</span>` : ''}</div>
    ${!runs ? `<div class="pad">${skeleton({ lines: 2, title: false })}</div>` : items.length ? `<div class="ov-list">${items.join('')}</div>` : empty('attn', 'Nothing waits for you. A run stops here when it needs one of your four approvals, and a paused schedule shows here too.')}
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
  return `<section class="card ov-panel ov-panel--auto rise" aria-labelledby="ov-auto-t" data-key="auto"${rise(5)}>
    <div class="card__head ov-head">${title('ov-auto-t', 'auto', 'bolt', 'Changed automatically', xp('ov-auto'))}<span class="muted small">By your autopilot rule; you were not asked</span></div>
    <div class="ov-list">${acts
      .slice(0, 6)
      .map(
        (a) => `<a class="ov-row" data-key="a-${esc(a.run.run_id)}-${a.gate}" href="/runs/${encodeURIComponent(a.run.run_id)}${a.gate === 'golive' && a.approved ? '/live' : ''}" data-nav>
          <span class="ov-row__ic ov-row__ic--auto">${a.gate === 'winner' && a.items[0] !== 'control' ? ICONS.check : a.gate === 'golive' && a.approved ? ICONS.live : ICONS.bolt}</span><span class="ov-row__main"><b title="${esc(a.comment)}">${esc(AUTO_WORD[a.gate])}: ${esc(what(a))}</b><span class="muted small" title="${esc(a.comment)}">${esc(a.comment)}</span></span>
          <span class="ov-row__nums small"><span>${esc(dateTime(a.at))}</span><span class="muted">${esc(a.run.run_id)}</span></span></a>`,
      )
      .join('')}</div>
  </section>`;
}

// ---------- live tests ----------
/** Current shop against the version leading right now: two bars on the same scale, add-to-cart rate as text. */
function leaderBars(l) {
  if (!l.leader) return `<span class="ov-live__none small muted">${l.reachable ? 'No visitors yet' : 'Shop not answering'}</span>`;
  const rows = [];
  if (l.leader.variant_id !== 'control') rows.push(['lead', l.leader.name, l.leader.rate]);
  if (l.control) rows.push(['control', 'Current shop', l.control.rate]);
  if (l.leader.variant_id === 'control') rows.unshift(['lead', 'Current shop', l.leader.rate]);
  const top = Math.max(...rows.map((r) => r[2] || 0), 0.0001);
  return `<span class="ov-bars">${rows
    .slice(0, 2)
    .map(
      ([k, name, rate]) => `<span class="ov-bar ov-bar--${k}"><span class="ov-bar__label small"><span title="${esc(name)}">${k === 'lead' ? `${ICONS.check}` : ''}${esc(name)}</span><b>${pct(rate, 1)}</b></span><span class="ov-bar__track"><i style="width: ${Math.round(((rate || 0) / top) * 100)}%"></i></span></span>`,
    )
    .join('')}</span>`;
}
function liveItem(l, i) {
  return `<a class="ov-live rise" data-key="${esc(l.run_id)}" href="/runs/${encodeURIComponent(l.run_id)}/live" data-nav${rise(i)}>
    ${siteFrame({ thumb: l.thumb, host: host(l.shop_url), name: host(l.shop_url), small: true, cls: 'ov-live__thumb' })}
    <span class="ov-live__main">
      <span class="ov-live__top"><b class="ov-live__shop">${esc(host(l.shop_url))}</b><span class="ov-live__visitors small"><b>${l.visitors == null ? '–' : num(l.visitors)}</b> visitors</span></span>
      <span class="muted small ov-live__meta">${esc(l.run_id)} · ${num(l.arms)} versions${l.trigger === 'scheduled' ? ' · scheduled' : ''}</span>
      ${leaderBars(l)}
    </span>
  </a>`;
}
function livePanel(ov) {
  return `<section class="card ov-panel ov-panel--live rise" aria-labelledby="ov-live-t" data-key="live" id="ov-live"${rise(6)}>
    <div class="card__head ov-head">${title('ov-live-t', 'live', 'live', 'Live tests running', xp('ov-live'))}${ov?.live.length ? '<span class="ov-livetag small"><i></i>Live</span>' : ''}</div>
    ${!ov ? `<div class="pad">${skeleton({ lines: 2, title: false })}</div>` : ov.live.length ? `<div class="ov-lives">${ov.live.map(liveItem).join('')}</div>` : empty('live', 'No live test right now. A test goes live after you approve go-live; one at a time per shop.')}
  </section>`;
}

// ---------- agents working now ----------
/** The run's steps as squares: done, the one it is on (blinking), the rest still to come. */
function stepSquares(r) {
  const st = (r.stages || []).filter((s) => s.key !== 'research');
  if (!st.length) return '';
  const at = st.findIndex((s) => ['running', 'waiting', 'failed', 'paused'].includes(s.state));
  return `<span class="ov-steps" role="img" aria-label="${esc(`Step ${at + 1} of ${st.length}: ${st[at]?.label || ''}`)}">${st.map((s) => `<i class="ov-steps__s ov-steps__s--${esc(s.state)}" title="${esc(`${s.label}: ${s.state}`)}"></i>`).join('')}</span>`;
}
function agentsPanel(runs, working, busy) {
  return `<section class="card ov-panel rise" aria-labelledby="ov-agents-t" data-key="agents" id="ov-agents"${rise(7)}>
    <div class="card__head ov-head">${title('ov-agents-t', 'agent', 'agent', 'Agents working now', xp('ov-agents'))}${working.length ? `<span class="muted small">${working.length} ${working.length === 1 ? 'agent' : 'agents'}</span>` : ''}</div>
    ${
      !runs
        ? `<div class="pad">${skeleton({ lines: 2, title: false })}</div>`
        : working.length
          ? `<div class="ov-list">${working
              .map(
                (r) => `<a class="ov-row ov-agent" data-key="${esc(r.run_id)}" href="/runs/${encodeURIComponent(r.run_id)}" data-nav>
                  ${statusIcon('running', { size: 'sm', label: false })}<span class="ov-row__main"><b>${esc(r.stage?.label || 'Working')}</b><span class="muted small">${esc(host(r.brief.shop_url))} · ${esc(r.run_id)}</span>${stepSquares(r)}</span>
                  <span class="ov-row__nums small">${triggerBadge(r, { short: true })}<span class="muted">${r.lastLog?.ts ? `last step ${esc(ago(r.lastLog.ts))}` : ''}</span></span></a>`,
              )
              .join('')}</div>`
          : empty('agent', `No agent is working right now.${busy.length ? ` ${busy.length} ${busy.length === 1 ? 'run waits' : 'runs wait'} for you.` : ''}`)
    }
  </section>`;
}

// ---------- next scheduled runs ----------
function nextPanel(ov) {
  return `<section class="card ov-panel rise" aria-labelledby="ov-next-t" data-key="next"${rise(8)}>
    <div class="card__head ov-head">${title('ov-next-t', 'auto', 'calendar', 'Next scheduled runs', xp('ov-next'))}<a class="link small" href="/shops" data-nav>Shops</a></div>
    ${
      !ov
        ? `<div class="pad">${skeleton({ lines: 2, title: false })}</div>`
        : ov.scheduled.length
          ? `<div class="ov-list">${ov.scheduled
              .slice(0, 6)
              .map(
                (s) => `<a class="ov-row" data-key="${esc(s.shop_id)}" href="/shops/${encodeURIComponent(s.shop_id)}" data-nav>
                  <span class="ov-row__ic ov-row__ic--auto">${ICONS.calendar}</span><span class="ov-row__main"><b>${esc(s.name)}</b><span class="muted small" title="${esc(s.schedule_text)}">${esc(s.schedule_text)}</span></span>
                  <span class="ov-row__nums small"><b>${esc(whenText(s.next_at, ov.tz))}</b>${s.would_skip ? `<span class="ov-warn" title="${esc(s.would_skip)}">${statusIcon('warn', { size: 'xs', label: false })}Would be skipped now</span>` : ''}</span></a>`,
              )
              .join('')}</div>`
          : empty('auto', 'No automatic runs yet. <a class="link" href="/shops" data-nav>Open a shop</a> to run it daily, weekly or monthly.')
    }
  </section>`;
}

/** The landing page (/): the dashboard. */
export function renderOverview(S) {
  const runs = S.runs;
  const ov = S.overview ? { ...S.overview, tz: S.overview.tz || S.shops?.tz } : null;
  const first = runs && !runs.length;
  const busy = (runs || []).filter((r) => r.runner?.running && !['done', 'stopped'].includes(r.status));
  // A watching runner that waits for you is not working: it shows under Needs your input.
  const working = runs ? busy.filter((r) => !needsYou(r)) : null;
  return `<section class="page page--overview">
    <header class="page__head page__head--row">
      <div>${headline('Overview.')}<p class="lede">What needs you, what the agent is doing, and what comes next.</p></div>
      <a class="btn btn--ghost" href="/shops" data-nav>${ICONS.shop}Shops</a>
    </header>
    ${
      first
        ? `<section class="card ov-first rise" data-key="first"${rise(0)}>
            <span class="ov-first__art" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
            <div><p class="h3">Add your first shop</p><p class="muted">Runs start from a shop: pick one on this server or add any site by its address, choose its run settings, then start a run or schedule one.</p></div>
            <a class="uip-cta btn-cta" href="/shops?add=1" data-nav>${ICONS.plus}Add a shop</a>
          </section>`
        : ''
    }
    ${kpiBand(ov, runs, working)}
    ${needsPanel(runs, ov)}
    ${autoPanel(runs)}
    <div class="ov-grid">
      ${livePanel(ov)}
      ${agentsPanel(runs, working || [], busy)}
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
