import { FEATURES } from '../features.js';
// App chrome (sidebar with the runs list, top bar) and the run page: header (title and status, the run's numbers beside
// it, Research / Follow the agent / Stop run under it), the pipeline (the step navigation), the "your turn" banner, the
// selected stage view and the activity rail, opened and closed by the edge handle on the right.
import { esc, attr } from '../dom.js';
import { statusPill, statusIcon, dateTime, duration, money, host, GATE_COPY, RUN_STATUS, ICONS, num, pixels, variantName, chip, triggerBadge } from '../ui.js';
import { renderCompetitors, renderCapture, renderPatterns, renderVariants } from './stages.js';
import { renderLab } from './lab.js';
import { renderLive } from './live.js';
import { renderRail } from './feed.js';
import { renderResearch } from './research.js';
import { xp } from '../explain.js';

/** The Explain icon (also on the approval panel's own Explain toggle). */
export const HELP = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect x="2" y="2" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6.2 6.3a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/><rect x="7.25" y="10.8" width="1.5" height="1.5" fill="currentColor"/></svg>`;

/**
 * Every view of a run page: [view (URL), name, pipeline step]. The pipeline is the step navigation (one node per step,
 * named like the page it opens); Research has no step and sits in the run header instead. The old Activity log page
 * (/runs/<id>/log) is gone: the activity rail is the run's log, and it exports everything (app.js redirects /log).
 */
export const RUN_VIEWS = [
  ['competitors', 'Competitors', 'discover'],
  ['capture', 'Captures', 'capture'],
  ['patterns', 'Patterns', 'patterns'],
  ['research', 'Research', null],
  ['variants', 'Variants', 'build'],
  ['lab', 'Lab', 'lab'],
  ['live', 'Live test', 'live'],
];
const GATE_VIEW = { competitors: 'competitors', patterns: 'patterns', golive: 'lab', winner: 'live' };

/** The view to show when the URL names none: the step that needs the user, else the one in progress. */
export function defaultView(run) {
  if (run.pendingGate) return GATE_VIEW[run.pendingGate];
  const active = run.stages.find((s) => ['running', 'paused', 'failed'].includes(s.state));
  if (active) return active.view;
  const last = [...run.stages].reverse().find((s) => s.state === 'done');
  return last?.view || 'competitors';
}

// ---------- chrome ----------
/** Runs in the sidebar: what needs you first, then running (or stuck), then finished; newest first inside each. */
const needsYou = (r) => Boolean(r.pendingGate && r.status !== 'error');
const runRank = (r) => (needsYou(r) ? 0 : ['running', 'paused', 'error'].includes(r.status) ? 1 : 2);
const createdAt = (r) => r.brief?.created_at || '';
/** [status icon state, short line] for one run summary: "Needs you: pick ideas", "Running: Variants", "Done". */
export function runStatusLine(r) {
  if (needsYou(r)) return ['waiting', GATE_COPY[r.pendingGate]?.short || r.pendingGate];
  if (r.status === 'running') return ['running', `Running · ${r.stage?.label || 'working'}`];
  const [state, text] = RUN_STATUS[r.status] || ['pending', r.status];
  return [state, text];
}
const SIDEBAR_RUNS = 8;

function runsNav(S) {
  const r = S.route;
  const open = S.ui.runsNav !== false;
  const runs = S.runs;
  const cur = r.name === 'run' ? r.runId : null;
  const waiting = (runs || []).filter(needsYou).length;
  const item = (x) => {
    const [state, text] = runStatusLine(x);
    const on = x.run_id === cur;
    const sched = x.trigger === 'scheduled' || x.brief?.trigger === 'scheduled';
    return `<li data-key="${esc(x.run_id)}"><a class="run-nav__item${on ? ' is-active' : ''}${state === 'waiting' ? ' is-attn' : ''}" href="/runs/${encodeURIComponent(x.run_id)}" data-nav${on ? ' aria-current="page"' : ''} title="${esc(`${x.run_id} · ${sched ? 'scheduled' : 'manual'} · ${state === 'waiting' ? `Needs you: ${text.toLowerCase()}` : text}`)}">
      ${statusIcon(state, { size: 'xs', label: false })}<span class="run-nav__text"><span class="run-nav__status">${esc(text)}</span><span class="run-nav__when">${sched ? `<span class="run-nav__sched" aria-label="Scheduled run">${ICONS.calendar}</span>` : ''}${esc(dateTime(createdAt(x)))}${sched ? ' · scheduled' : ''}${x.lucky ? ' · lucky' : ''}</span></span></a></li>`;
  };
  let list = '';
  if (runs && !runs.length) list = '<p class="run-nav__empty">No runs yet. Start one from a shop’s page.</p>';
  else if (runs) {
    const sorted = [...runs].sort((a, b) => runRank(a) - runRank(b) || createdAt(b).localeCompare(createdAt(a)));
    const shown = sorted.slice(0, SIDEBAR_RUNS);
    const current = cur && !shown.some((x) => x.run_id === cur) ? sorted.find((x) => x.run_id === cur) : null;
    if (current) shown.push(current);
    const groups = new Map();
    for (const x of shown) {
      const h = host(x.brief.shop_url);
      if (!groups.has(h)) groups.set(h, []);
      groups.get(h).push(x);
    }
    list = `<ul class="run-nav__groups">${[...groups]
      .map(([h, xs], i) => `<li class="run-nav__group" data-key="g-${esc(h)}"><p class="run-nav__shop" id="run-nav-g${i}" title="${esc(h)}">${esc(h)}</p><ul class="run-nav__list" aria-labelledby="run-nav-g${i}">${xs.map(item).join('')}</ul></li>`)
      .join('')}</ul>`;
  }
  const all = runs && runs.length > 0 ? `View all runs${runs.length > SIDEBAR_RUNS ? ` (${runs.length})` : ''}` : 'View all runs';
  // While the list is open the run (or "View all runs") is highlighted; folded, the Runs item itself is.
  const here = !open && (r.name === 'run' || r.name === 'runs');
  return `<div class="run-nav${open ? ' is-open' : ''}">
    <div class="run-nav__top">
      <button type="button" class="nav__item run-nav__head${here ? ' is-active' : ''}" data-action="toggle-runs-nav" aria-expanded="${open}" aria-controls="run-nav-body">
        ${ICONS.activity}<span class="run-nav__label">Runs</span>${!open && waiting ? `<span class="run-nav__count" title="${waiting} ${waiting === 1 ? 'run needs' : 'runs need'} you">${waiting}</span>` : ''}${ICONS.chevron}
      </button>${xp('runs-nav')}
    </div>
    <div class="run-nav__body" id="run-nav-body"${open ? '' : ' hidden'}>
      ${list}
      <a class="run-nav__all${r.name === 'runs' ? ' is-active' : ''}" href="/runs" data-nav${r.name === 'runs' ? ' aria-current="page"' : ''}>${esc(all)}${ICONS.chevron}</a>
    </div>
  </div>`;
}

export function renderSidebar(S) {
  const r = S.route;
  const run = r.name === 'run' || (r.name === 'how' && S.run && S.run.run_id === r.runId) ? S.run : null;
  const item = (href, label, active, icon = '') =>
    `<a class="nav__item${active ? ' is-active' : ''}" href="${href}" data-nav${active ? ' aria-current="page"' : ''}>${icon}<span>${esc(label)}</span></a>`;
  return `<aside class="sidebar${S.ui.navOpen ? ' is-open' : ''}" aria-label="Main"><div class="sidebar__inner">
    <a class="brand" href="/" data-nav aria-label="${esc(S.config.product)} home">
      <span class="brand__mark" aria-hidden="true"><i></i><i></i></span>
      <span class="brand__name">${esc(S.config.product)}</span>
    </a>
    <nav class="nav" aria-label="Pages">
      ${item('/', 'Overview', r.name === 'overview', ICONS.dashboard)}
      ${item('/shops', 'Shops', r.name === 'shops' || r.name === 'shop', ICONS.shop)}
      ${item(`/history${S.ui.historyShop ? `?shop=${encodeURIComponent(S.ui.historyShop)}` : ''}`, 'History', r.name === 'history', ICONS.history)}
      ${FEATURES.vercel ? item('/connections', 'Connections', r.name === 'connections', ICONS.plug) : ''}
      ${item(`/how${run ? `?run=${encodeURIComponent(run.run_id)}` : ''}`, 'How it works', r.name === 'how', ICONS.file)}
      ${runsNav(S)}
    </nav>
    <div class="sidebar__foot">
      ${pixels([[1, 4], [2, 4], [2, 3], [3, 3], [3, 2], [4, 2], [4, 1]], 'px--side')}
      <p class="sidebar__who">${ICONS.person}<span>You are <b>${esc(S.ui.by)}</b></span></p>
    </div>
  </div></aside>`;
}

/** Run picker options (How it works): grouped by shop, newest first inside a shop; the hint says what the run needs. */
export function runOptions(runs, { none = 'Choose a run' } = {}) {
  if (!runs.length) return [{ value: '', label: 'No runs yet' }];
  const byShop = new Map();
  for (const r of runs) {
    const h = host(r.brief.shop_url);
    if (!byShop.has(h)) byShop.set(h, []);
    byShop.get(h).push(r);
  }
  const opts = none ? [{ value: '', label: none }] : [];
  for (const [h, xs] of byShop) {
    for (const r of xs.sort((a, b) => createdAt(b).localeCompare(createdAt(a)))) {
      opts.push({ value: r.run_id, label: r.run_id, hint: [needsYou(r) ? `Needs you: ${runStatusLine(r)[1].toLowerCase()}` : runStatusLine(r)[1], dateTime(createdAt(r))].filter(Boolean).join(' · '), group: h, button: r.run_id });
    }
  }
  return opts;
}

export function renderTopbar(S) {
  const actions = S.actionRequired || [];
  const first = actions[0];
  return `<header class="topbar">
    <button type="button" class="icon-btn topbar__menu" data-action="toggle-nav" aria-label="Menu">${ICONS.menu}</button>
    <div class="topbar__right">
      <button type="button" class="xp-toggle${S.ui.explain ? ' is-on' : ''}" data-action="toggle-explain" aria-pressed="${S.ui.explain}" title="Explain what each part of the screen is (press ?)">${HELP}<span>Explain</span><kbd>?</kbd></button>
      ${
        actions.length
          ? `<a class="attn" href="/runs/${encodeURIComponent(first.run_id)}?approve=${first.gate}" data-nav title="${actions.map((a) => `${a.run_id}: ${GATE_COPY[a.gate].title}`).join('\n')}">
              <span class="attn__count">${actions.length}</span><span>Action required</span></a>`
          : `<span class="attn attn--clear">${statusIcon('done', { size: 'xs', label: false })}<span>All caught up</span></span>`
      }
    </div>
  </header>`;
}

// ---------- run page ----------
function nowLine(run, S) {
  const st = (k) => run.stages.find((s) => s.key === k)?.state;
  const last = run.log.at(-1);
  // A finished or stopped run says so in its status pill and the Winner node: no banner. The one exception is news the
  // pill can't carry: the winner could not be made permanent.
  const early = run.log.find((e) => e.decision === 'nothing_new');
  if (early) return ['done', early.reason];
  if (run.status === 'stopped' && last?.decision === 'stopped_by_owner' && /spending limit/.test(last.reason || '')) return ['stopped', last.reason];
  if (run.status === 'done') {
    const w = run.approvals.winner?.items?.[0];
    const failedAdopt = run.log.find((e) => e.decision === 'adopt_failed' && e.variant_id === w);
    return failedAdopt ? ['failed', `${variantName(run, w)} won, but it could not be made permanent: ${failedAdopt.reason}`] : null;
  }
  if (run.status === 'stopped') return null;
  if (run.status === 'error') return ['failed', `Failed. ${run.error || last?.reason || 'See the agent log.'} Resume to try this step again.`];
  if (run.status === 'paused') return ['paused', 'The agent is not running right now. Resume it to pick up where it left off.'];
  if (run.advancing) return ['running', 'Got your approval. The agent is picking it up…'];
  if (st('discover') === 'running') return ['running', 'Looking for shops like yours…'];
  if (st('capture') === 'running') return ['running', `Capturing competitor pages. ${run.stages.find((s) => s.key === 'capture').count} so far…`];
  if (st('patterns') === 'running') return ['running', 'Comparing their pages with yours to find what you’re missing…'];
  if (st('build') === 'running' || st('lab') === 'running') {
    const ph = Object.values(run.phases);
    const b = ph.filter((p) => p.phase === 'building').map((p) => p.title);
    const v = ph.filter((p) => p.phase === 'voting').map((p) => p.title);
    const parts = [];
    if (!run.lab.aa) parts.push('Running the fairness check with shoppers.');
    if (b.length) parts.push(`Building ${list(b)}.`);
    if (v.length) parts.push(`Shoppers are voting on ${list(v)}.`);
    const q = ph.filter((p) => p.phase === 'queued').length;
    if (q) parts.push(`${q} more in the queue.`);
    return ['running', parts.join(' ') || 'Building and testing variants…'];
  }
  if (st('live') === 'running') {
    const total = (S.results?.arms || []).reduce((s, a) => s + (a.visitors || 0), 0);
    return ['running', `Live test running. ${num(total)} visitors so far.`];
  }
  return ['running', 'Working…'];
}
const list = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

function banner(run) {
  const g = run.pendingGate;
  if (!g) return '';
  const copy = GATE_COPY[g];
  const ap = run.autopilot?.enabled ? run.autopilot : null;
  const apWhy = ap?.waiting?.gate === g ? ap.waiting.reason : null;
  const apLine = !ap ? '' : apWhy ? `Autopilot is waiting for you: ${apWhy}` : g === 'winner' && !ap.rule?.auto_adopt_winner ? 'Autopilot leaves the winner to you (automatic winners are off for this shop).' : 'Autopilot approves this step within a minute if its checks pass. Review now to decide yourself.';
  return `<div class="turn" role="status" data-key="turn-${g}">
    ${xp('approval', { corner: true })}
    <span class="turn__icon">${ICONS.bang}</span>
    <div class="turn__text"><p class="turn__title">Your turn: ${esc(copy.banner)}.</p><p class="turn__why">${esc(apLine || run.waitEntry?.reason || '')}</p></div>
    <button type="button" class="uip-cta uip-cta--white" data-action="open-gate" data-gate="${g}">Review now</button>
  </div>`;
}

/** The pipeline: what the agent is doing, and the only step navigation. Each node opens the page of the same name. */
function pipeline(run, view) {
  const href = (v) => `/runs/${encodeURIComponent(run.run_id)}/${v}`;
  return `<nav class="pipeline" aria-label="Steps of this run">
    ${xp('pipeline', { corner: true })}
    <ol>${run.stages
      .map((s, i) => {
        const on = s.view === view && s.key !== 'winner';
        const count = (s.key === 'winner' && run.approvals.winner?.approved ? variantName(run, run.approvals.winner.items[0]) : s.count) || (s.state === 'pending' ? 'Not started' : s.state === 'waiting' ? 'Your turn' : s.state === 'running' ? 'Working…' : '');
        return `<li class="pnode pnode--${s.state}${on ? ' is-selected' : ''}${i && run.stages[i - 1].state === 'done' ? ' after-done' : ''}" data-key="${s.key}">
          <a class="pnode__link" href="${href(s.view)}" data-nav${on ? ' aria-current="page"' : ''} aria-label="${esc(s.label)}: ${esc(statusWord(s.state))}${count ? `, ${esc(count)}` : ''}">
            <span class="pnode__label" title="${esc(s.label)}">${esc(s.label)}</span>
            <span class="pnode__count">${statusIcon(s.state, { size: 'xs', label: false })}<span title="${esc(count)}">${esc(count)}</span></span>
            ${s.note ? `<span class="pnode__note${/blocked|failed|kill/.test(s.note) ? ' pnode__note--warn' : ''}">${esc(s.note)}</span>` : ''}
          </a>
        </li>`;
      })
      .join('')}</ol>
  </nav>`;
}
const statusWord = (state) => ({ pending: 'not started', running: 'working', waiting: 'needs you', done: 'done', failed: 'failed', stopped: 'stopped', paused: 'paused' })[state] || state;

/** The one view of a run that is not a step: Research (lucky runs only), as a link in the header's action row. */
function researchLink(run, view) {
  if (!run.research) return '';
  const on = view === 'research';
  return `<nav class="run-views" aria-label="More about this run"><a class="run-views__link${on ? ' is-active' : ''}" href="/runs/${encodeURIComponent(run.run_id)}/research" data-nav${on ? ' aria-current="page"' : ''}>${ICONS.research}<span>Research</span></a>${xp('run-views')}</nav>`;
}

/** Phone width (the rail opens as an overlay there). Node (unit tests) has no matchMedia: desktop. */
export const isPhone = () => Boolean(globalThis.matchMedia?.('(max-width: 760px)').matches);

/**
 * The slim tab on the right edge that shows and hides the activity rail (a real button: Tab + Enter/Space). Desktop:
 * the rail is a column, remembered per browser (ui.railHidden). Phone: the rail opens over the page (ui.railOpen).
 * The chevron points to where the rail goes: left (open it) when hidden, right (close it) when shown.
 */
export function railHandle(ui) {
  const shown = isPhone() ? Boolean(ui.railOpen) : !ui.railHidden;
  return `<button type="button" class="rail-handle${shown ? ' is-shown' : ''}" data-action="toggle-rail" aria-controls="rail-col" aria-expanded="${shown}" aria-label="${shown ? 'Hide' : 'Show'} agent activity" title="${shown ? 'Hide' : 'Show'} agent activity">${ICONS.chevron}</button>`;
}

function runHeader(run, view, ui) {
  const b = run.brief;
  const live = !['done', 'stopped'].includes(run.status);
  const actions = [
    researchLink(run, view),
    live
      ? `<span class="run-follow"><label class="switch run-follow__switch" title="Move this page to each new step the agent starts">
              <input type="checkbox" id="follow-agent" data-action="toggle-agent-follow"${ui.follow ? ' checked' : ''}>
              <span class="switch__track" aria-hidden="true"></span><span>Follow the agent</span>
            </label>${xp('follow')}</span>`
      : '',
    run.status === 'paused' || run.status === 'error' ? `<button type="button" class="uip-cta btn-cta" data-action="resume" data-run="${esc(run.run_id)}">${ICONS.play}Resume</button>` : '',
    live && run.autopilot?.enabled ? `<span class="run-ap"><button type="button" class="btn btn--ghost btn--sm" data-action="take-over" data-run="${esc(run.run_id)}" title="Turn autopilot off for this run: every next step waits for you">${ICONS.person}Take over</button>${xp('autopilot-run')}</span>` : '',
    live ? `<button type="button" class="btn btn--quiet btn--sm btn--danger" data-action="stop-run" data-run="${esc(run.run_id)}" title="End this run now: nothing more is built or tested, and a live test ends">${ICONS.close}Stop run</button>` : '',
  ].filter(Boolean);
  return `<header class="runhead${actions.length ? '' : ' runhead--bare'}">
    <div class="runhead__title">
      <h1 class="h1">${esc(host(b.shop_url))}</h1>
      ${statusPill(run.status, 'run-status-badge')}
      <span class="run-trigger">${triggerBadge({ brief: b, autopilot: run.autopilot?.enabled })}${xp('trigger')}</span>
      ${run.log.some((e) => e.decision === 'nothing_new') ? chip('Ended: nothing new', 'neutral', ' title="The thresholds ended this run after the patterns step: too few new ideas worth testing"') : run.status === 'stopped' && /spending limit/.test(run.log.at(-1)?.reason || '') ? chip('Stopped: spending limit', 'warn', ` title="${esc(run.log.at(-1).reason)}"`) : ''}
      ${run.shop?.capability === 'analysis' ? chip('Analysis only', 'neutral', ' title="Not a shop on this server: build and live test need the Splitpath snippet."') : ''}
      ${b.options?.lucky ? chip('Feeling lucky', 'research', ' title="Also learns from top shops in other niches and from published research"') : ''}
    </div>
    <div class="stats-wrap">${xp('metrics', { corner: true })}<dl class="stats">
      <div><dt>Run</dt><dd>${esc(run.run_id)}</dd></div>
      <div><dt>Started</dt><dd>${esc(dateTime(run.startedAt))}</dd></div>
      <div><dt>Elapsed</dt><dd data-elapsed-from="${esc(run.startedAt)}"${run.endedAt ? ` data-elapsed-to="${esc(run.endedAt)}"` : ''}>${duration((run.endedAt ? new Date(run.endedAt) : new Date()) - new Date(run.startedAt))}</dd></div>
      <div title="Discovery ${money(run.cost.discovery)}, building ${money(run.cost.build)}, lab ${money(run.cost.lab)}"><dt>LLM spend</dt><dd>${money(run.cost.total)}</dd></div>
    </dl></div>
    ${actions.length ? `<div class="runhead__actions">${actions.join('')}</div>` : ''}
  </header>`;
}

export function renderRunPage(S) {
  const run = S.run;
  if (S.runMissing) {
    return `<main class="main"><section class="page"><div class="card empty-card"><p class="h3">We can’t find run “${esc(S.route.runId)}”</p><p class="muted">It may have been removed. <a href="/" data-nav class="link">Back to overview</a></p></div></section></main>`;
  }
  if (!run || run.run_id !== S.route.runId) return `<main class="main"><section class="page"><div class="loader-row pad">${statusIcon('running')}<span>Loading run…</span></div></section></main>`;
  const view = S.view;
  const now = nowLine(run, S);
  const body =
    view === 'competitors'
      ? renderCompetitors(run, S.ui)
      : view === 'capture'
        ? renderCapture(run)
        : view === 'patterns'
          ? renderPatterns(run, S.ui)
          : view === 'research'
            ? renderResearch(run)
          : view === 'variants'
            ? renderVariants(run, S.ui, S)
            : view === 'lab'
              ? renderLab(run, S)
              : renderLive(run, S);
  // The rail is always in the page; CSS shows it as a column (desktop, unless hidden) or over the page (phone, when open).
  return `<div class="workspace${S.ui.railHidden ? '' : ' has-rail'}${S.ui.railOpen ? ' rail-open' : ''}" data-key="ws-${esc(run.run_id)}">
    <main class="main" id="main">
      <div class="runtop">
        ${runHeader(run, view, S.ui)}
        ${pipeline(run, view)}
        ${run.pendingGate ? banner(run) : now ? `<div class="now now--${now[0]}" data-key="now">${statusIcon(now[0], { size: 'sm' })}<p>${esc(now[1])}</p></div>` : ''}
      </div>
      <div class="stage" data-key="view-${view}">${body}</div>
    </main>
    ${railHandle(S.ui)}
    ${renderRail(run, S.ui)}
  </div>`;
}
