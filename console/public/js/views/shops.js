import { FEATURES } from '../features.js';
// Shops: the landing page. One row per shop (the shops on this server, then external sites), with what it already has,
// its health, and where its latest run is: the pipeline as a mini stepper, "Needs you", live status, last winner.
import { esc, attr } from '../dom.js';
import { statusIcon, statusPill, chip, host, dateTime, num, headline, ICONS, GATE_COPY, TYPE_NAMES, miniSteps, safeHref } from '../ui.js';

const CAPABILITY = {
  full: { label: 'Full loop', tone: 'done', title: 'Runs on the Splitpath engine: discovery, patterns, building, the lab, live tests and adopting winners.' },
  analysis: { label: 'Analysis only', tone: 'neutral', title: 'Discovery, patterns and the lab’s screenshot comparison of the current site. Building and live tests need the Splitpath snippet.' },
};
export const capabilityChip = (cap) => chip(CAPABILITY[cap]?.label || cap, CAPABILITY[cap]?.tone, ` title="${esc(CAPABILITY[cap]?.title || '')}"`);
export const ANALYSIS_NOTE = 'Analysis only: build and live test need the Splitpath snippet.';

export function healthLine(h) {
  if (!h) return `<span class="health">${statusIcon('pending', { size: 'xs', label: false })}<span>Checking…</span></span>`;
  return h.ok
    ? `<span class="health health--ok" title="Answered /healthz in ${h.ms} ms">${statusIcon('done', { size: 'xs', label: false })}<span>Running</span></span>`
    : `<span class="health health--down" title="${esc(h.error || '')}">${statusIcon('failed', { size: 'xs', label: false })}<span>Not running</span></span>`;
}

/** "Already has": builtins (shop's own) and adopted winners (from earlier runs). */
export function hasList(s, { max = 6 } = {}) {
  const builtins = s.builtins || [];
  const adopted = s.adopted || [];
  if (!builtins.length && !adopted.length) return '<p class="has has--none muted small">No built-in patterns yet.</p>';
  const items = [
    ...adopted.map((a) => `<span class="chip chip--people" title="${esc(a.title)}${a.run_id ? ` (won in run ${esc(a.run_id)})` : ''}">${ICONS.check}${esc(TYPE_NAMES[a.pattern_type] || a.title)}</span>`),
    ...builtins.map((b) => `<span class="chip chip--neutral" title="${esc(b.title)}">${esc(TYPE_NAMES[b.pattern_type] || b.pattern_type || b.title)}</span>`),
  ];
  const extra = items.length - max;
  return `<div class="has"><span class="has__label">Already has</span>${items.slice(0, max).join('')}${extra > 0 ? `<span class="muted small">and ${extra} more</span>` : ''}</div>`;
}

export function thumb(s, cls = '') {
  if (s.kind === 'external' || !s.thumb) {
    const letter = esc(String(s.name || '?').trim().charAt(0).toUpperCase());
    return `<div class="thumb thumb--blank ${cls}" aria-hidden="true"><span>${letter}</span></div>`;
  }
  // The image re-requests at most every 10 minutes (the server caches it); the ten-minute bucket keeps morphing stable.
  const bucket = Math.floor(Date.now() / 600000);
  return `<div class="thumb ${cls}"><img src="${esc(s.thumb)}?t=${bucket}" alt="" loading="lazy" decoding="async" width="320" height="200"></div>`;
}

function latestBlock(s) {
  const r = s.latest;
  if (!r) return `<div class="shoprow__run shoprow__run--none"><p class="muted">No runs yet.</p></div>`;
  const href = `/runs/${encodeURIComponent(r.run_id)}`;
  const live = s.live;
  const liveText = !live
    ? ''
    : live.status === 'ended'
      ? `Live test ended${live.visitors != null ? `, ${num(live.visitors)} visitors` : ''}`
      : live.status === 'paused'
        ? 'Live test paused by the kill switch'
        : `Live test running${live.visitors != null ? `, ${num(live.visitors)} visitors so far` : ''}`;
  return `<div class="shoprow__run">
    <div class="shoprow__runhead">
      <a class="link" href="${href}" data-nav>Latest run <b>${esc(r.run_id)}</b></a>
      <span class="muted small">${esc(dateTime(r.created_at))}</span>
      ${statusPill(r.status)}
      ${r.pendingGate && r.status !== 'error' ? `<a class="badge-attn" href="${href}?approve=${r.pendingGate}" data-nav>${ICONS.bang}Needs you: ${esc(GATE_COPY[r.pendingGate]?.short || r.pendingGate)}</a>` : ''}
      ${r.lucky ? chip('Feeling lucky', 'research') : ''}
    </div>
    ${miniSteps(r.stages)}
    ${r.status === 'error' ? `<p class="shoprow__err">${statusIcon('failed', { size: 'xs', label: false })}<span><b>Failed.</b> ${esc(r.error || 'The agent stopped on an error.')}</span><button type="button" class="btn btn--sm btn--ghost" data-action="resume" data-run="${esc(r.run_id)}">${ICONS.play}Resume</button></p>` : ''}
    <dl class="shoprow__facts">
      ${liveText ? `<div><dt>Live test</dt><dd>${esc(liveText)}</dd></div>` : ''}
      <div><dt>Last winner</dt><dd>${s.last_winner ? `${esc(s.last_winner.name)}${s.last_winner.adopt ? ' (made permanent)' : ''}` : '<span class="muted">None yet</span>'}</dd></div>
      <div><dt>Ideas adopted</dt><dd>${num((s.adopted || []).length)}</dd></div>
      <div><dt>Runs</dt><dd>${num(s.run_count)}</dd></div>
    </dl>
  </div>`;
}

function shopRow(s) {
  const latest = s.latest;
  const ext = s.kind === 'external';
  const url = safeHref(s.public_url);
  const startHref = ext ? `/new?url=${encodeURIComponent(s.public_url || '')}` : `/new?shop=${encodeURIComponent(s.id)}`;
  return `<article class="card shoprow${ext ? ' shoprow--ext' : ''}" data-key="${esc(s.id)}" data-shop="${esc(s.id)}">
    ${thumb(s, 'shoprow__thumb')}
    <div class="shoprow__id">
      <div class="shoprow__title"><h3 class="h3">${esc(s.name)}</h3>${capabilityChip(s.capability)}</div>
      <p class="muted small">${esc(s.vertical || '')}</p>
      ${url ? `<a class="site__url" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(host(url))}${ICONS.external}</a>` : ''}
      ${ext ? `<p class="small cap-note">${esc(ANALYSIS_NOTE)}</p>` : healthLine(s.health)}
      ${ext ? '' : hasList(s)}
    </div>
    ${latestBlock(s)}
    <div class="shoprow__actions">
      ${latest ? `<a class="btn btn--sm btn--ghost" href="/runs/${encodeURIComponent(latest.run_id)}" data-nav>Open latest run</a>` : ''}
      <a class="btn btn--sm${latest ? ' btn--quiet' : ' btn--ghost'}" href="${esc(startHref)}" data-nav data-start-shop="${esc(s.id)}">${ICONS.plus}New run</a>
      ${ext ? '' : `<a class="btn btn--sm btn--quiet" href="/history?shop=${encodeURIComponent(s.id)}" data-nav>${ICONS.history}History</a>`}
    </div>
  </article>`;
}

export function renderShops(S) {
  const d = S.shops;
  const waiting = (S.runs || []).filter((r) => r.pendingGate && r.status !== 'error');
  const head = `<header class="page__head page__head--row">
      <div>${headline('Your shops.')}<p class="lede">Every shop the agent can work on, what each one already has, and where its latest run stands.</p></div>
      <a class="uip-cta btn-cta" href="/new" data-nav>New run</a>
    </header>`;
  if (!d) return `<section class="page page--shops">${head}<div class="loader-row pad">${statusIcon('running')}<span>Checking the shops on this server…</span></div></section>`;
  const up = d.shops.filter((s) => s.health?.ok).length;
  return `<section class="page page--shops">
    ${head}
    ${
      waiting.length
        ? `<section class="block"><h2 class="h2">Waiting for you</h2><div class="todo">${waiting
            .map(
              (r) => `<a class="todo__item" data-key="${esc(r.run_id)}" href="/runs/${encodeURIComponent(r.run_id)}?approve=${r.pendingGate}" data-nav>
                ${statusIcon('waiting')}<span><b>${esc(GATE_COPY[r.pendingGate].title)}</b><span class="muted">${esc(host(r.brief.shop_url))}, run ${esc(r.run_id)}</span></span>${ICONS.chevron}</a>`,
            )
            .join('')}</div></section>`
        : ''
    }
    <section class="block" aria-labelledby="shops-server">
      <div class="block__head"><h2 class="h2" id="shops-server">On this server</h2><span class="muted">${up} of ${d.shops.length} running. Found automatically, full loop.</span></div>
      <div class="shoplist">${d.shops.map(shopRow).join('')}</div>
    </section>
    <section class="block" aria-labelledby="shops-ext">
      <div class="block__head"><h2 class="h2" id="shops-ext">Other sites</h2><span class="muted">${esc(ANALYSIS_NOTE)}</span></div>
      ${d.external.length ? `<div class="shoplist">${d.external.map(shopRow).join('')}</div>` : ''}
      ${
        !FEATURES.vercel ? ''
        : !d.vercel?.connected
          ? `<div class="card connect-hint"><span class="connect-hint__icon">${ICONS.plug}</span><p>Your shop lives on Vercel? <a class="link" href="/connections" data-nav>Connect Vercel</a> and its projects show up here.</p></div>`
          : d.vercel.error
            ? `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>Could not list your Vercel projects: ${esc(d.vercel.error)}</span></div>`
            : !d.external.length
              ? `<p class="muted">Vercel is connected, but none of its projects has a production URL yet.</p>`
              : ''
      }
    </section>
  </section>`;
}
