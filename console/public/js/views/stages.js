// Stage detail views: competitors, captures, patterns, variants.
import { esc, attr } from '../dom.js';
import { statusIcon, chip, host, pct, money, prob, fileUrl, PAGE_NAMES, TYPE_NAMES, ICONS, modelName, DECISION_COPY, GATE_COPY, clock } from '../ui.js';

const PAGES = ['home', 'category', 'product', 'cart'];
export const hasFile = (run, p) => run.files.some((f) => f.path === p) || run.lab?.shots?.includes(p);

/** Clickable screenshot (opens the lightbox). */
export function shot(run, p, caption, cls = '', { lazy = true } = {}) {
  if (!p) return `<figure class="shot shot--empty ${cls}"><div class="shot__frame"><span class="muted">No screenshot</span></div>${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
  const src = fileUrl(run.run_id, p);
  return `<figure class="shot ${cls}">
    <button type="button" class="shot__frame" data-action="lightbox" data-src="${esc(src)}" data-caption="${esc(stripTags(caption || p))}" aria-label="Open ${esc(stripTags(caption || p))} larger">
      <img src="${esc(src)}" alt=""${lazy ? ' loading="lazy"' : ''} decoding="async">
    </button>
    ${caption ? `<figcaption>${caption}</figcaption>` : ''}
  </figure>`;
}
const stripTags = (s) => String(s).replace(/<[^>]*>/g, '');

export function viewHead(title, lede, action = '') {
  return `<header class="view__head"><div><h2 class="h2">${esc(title)}</h2>${lede ? `<p class="lede">${lede}</p>` : ''}</div>${action}</header>`;
}

function emptyStage(run, stageKey, text) {
  const st = run.stages.find((s) => s.key === stageKey)?.state;
  const busy = st === 'running';
  return `<div class="card empty-card">${busy ? `<div class="loader-row">${statusIcon('running')}<span>${esc(text.running)}</span></div>` : `<p class="muted">${esc(text.idle)}</p>`}</div>`;
}

// ---------- Competitors ----------
function filteredOut(run) {
  const rows = [];
  for (const e of run.log) {
    const d = e.data || {};
    if (e.decision === 'filter_candidates') for (const x of d.dropped || []) rows.push([x.domain, x.why, 'Filtered']);
    if (e.decision === 'reject_candidates') for (const x of d.rejected || []) rows.push([x.domain, x.why, 'Rejected']);
    if (e.decision === 'cap_candidates') for (const x of d.left_out || []) rows.push([x.domain, `Lower match score (${Math.round((x.score ?? 0) * 100)}%), over the cap of 5`, 'Left out']);
  }
  const seen = new Set();
  return rows.filter(([d]) => (seen.has(d) ? false : seen.add(d)));
}

export function renderCompetitors(run) {
  const sites = run.competitors?.sites || [];
  const a = run.approvals.competitors;
  const searches = run.log.filter((e) => e.decision === 'exa_search' || e.decision === 'exa_find_similar');
  const refs = run.log.filter((e) => e.decision === 'tag_reference');
  const out = filteredOut(run);
  if (!sites.length) return viewHead('Competitors', 'Shops like yours, found by the agent.') + emptyStage(run, 'discover', { running: 'Looking for shops like yours…', idle: 'No competitors yet.' });
  const capStatus = (s) => {
    const pages = Object.values(run.captures[s.id] || {});
    if (!pages.length) return a?.approved && a.items.includes(s.id) ? (run.stages.find((x) => x.key === 'capture')?.state === 'running' ? ['running', 'Capturing pages…'] : ['pending', 'Not captured yet']) : null;
    const ok = pages.filter((p) => p.status === 'ok').length;
    return ok === PAGES.length ? ['done', `${ok}/4 pages captured`] : ok ? ['warn', `${ok}/4 pages captured`] : ['failed', `Blocked: ${pages.find((p) => p.error)?.error || 'could not read the pages'}`];
  };
  return `<section class="view">
    ${viewHead('Competitors', `The agent searched for shops like yours and kept the ${sites.length} closest matches.${a ? '' : ' You pick which ones it learns from.'}`)}
    <div class="cards cards--3">
      ${sites
        .map((s) => {
          const picked = a ? a.approved && a.items.includes(s.id) : null;
          const cap = capStatus(s);
          return `<article class="card site${picked === false ? ' is-muted' : ''}" data-key="${esc(s.id)}">
            <div class="site__top">
              <h3 class="h3">${esc(s.name)}</h3>
              ${s.kind === 'reference' ? chip('Reference only', 'neutral', ' title="A big retailer kept for inspiration, not a direct competitor"') : chip('Competitor', 'agent')}
            </div>
            <a class="site__url" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(host(s.url))}${ICONS.external}</a>
            <p class="site__reason">${esc(s.reason)}</p>
            <div class="site__foot">
              ${typeof s.score === 'number' ? `<span class="meter" title="How closely it matches your shop"><span class="meter__bar"><i style="width:${Math.round(s.score * 100)}%"></i></span><span>${Math.round(s.score * 100)}% match</span></span>` : '<span></span>'}
              ${picked === true ? `<span class="tag tag--people">${ICONS.person}Picked by you</span>` : picked === false ? '<span class="tag">Not picked</span>' : ''}
            </div>
            ${cap ? `<div class="site__cap">${statusIcon(cap[0], { size: 'sm' })}<span>${esc(cap[1])}</span></div>` : ''}
          </article>`;
        })
        .join('')}
    </div>
    <div class="grid-2 block">
      <div class="card">
        <div class="card__head"><h3 class="h3">Filtered out by the agent</h3><span class="muted">${out.length + refs.length}</span></div>
        ${
          out.length || refs.length
            ? `<ul class="list">${refs.map((e) => `<li><span class="tag tag--agent">Reference</span><span>${esc(e.reason)}</span></li>`).join('')}${out
                .map(([d, why, kind]) => `<li><span class="tag">${esc(kind)}</span><span><b>${esc(d)}</b> <span class="muted">${esc(why)}</span></span></li>`)
                .join('')}</ul>`
            : '<p class="muted">Nothing was filtered out.</p>'
        }
      </div>
      <div class="card">
        <div class="card__head"><h3 class="h3">How the agent searched</h3><span class="muted">${searches.length}</span></div>
        ${searches.length ? `<ul class="list">${searches.map((e) => `<li><span class="tag tag--agent">${e.decision === 'exa_search' ? 'Search' : 'Similar to'}</span><span>${esc(e.input?.query ? `“${e.input.query}”` : host(e.input?.url || ''))} <span class="muted">${esc(e.reason.replace(/^.*returned/, 'returned'))}</span></span></li>`).join('')}</ul>` : `<p class="muted">${run.competitors?.source === 'user' || run.competitors?.source === 'stub' ? 'The list came from the competitors you gave us.' : 'No search details in the log.'}</p>`}
      </div>
    </div>
  </section>`;
}

// ---------- Captures ----------
export function renderCapture(run) {
  const a = run.approvals.competitors;
  const picked = a?.approved ? a.items : [];
  const byId = Object.fromEntries((run.competitors?.sites || []).map((s) => [s.id, s]));
  const rows = [['self', 'Your shop'], ...picked.map((id) => [id, byId[id]?.name || id])];
  const stage = run.stages.find((s) => s.key === 'capture')?.state;
  if (!a) return viewHead('Captures', 'Full-page screenshots of each shop.') + `<div class="card empty-card"><p class="muted">Captures start after you pick the shops to learn from.</p></div>`;
  const skipped = run.log.filter((e) => e.decision === 'skip_blocked_site');
  return `<section class="view">
    ${viewHead('Captures', 'Full-page screenshots of your shop and each competitor: home, category, product and cart. The agent learns from these, never copies them.')}
    ${skipped.length ? `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>${skipped.map((e) => esc(e.reason)).join(' ')}</span></div>` : ''}
    <div class="card table-card capture-grid">
      <table class="table">
        <thead><tr><th>Shop</th>${PAGES.map((p) => `<th>${PAGE_NAMES[p]}</th>`).join('')}</tr></thead>
        <tbody>
        ${rows
          .map(([id, name]) => {
            const pages = run.captures[id] || {};
            const okN = Object.values(pages).filter((c) => c.status === 'ok').length;
            const blocked = Object.keys(pages).length && !okN;
            return `<tr data-key="${esc(id)}" class="${blocked ? 'is-blocked' : ''}">
              <th scope="row"><div class="cell-title">${esc(name)}</div><div class="muted small">${id === 'self' ? esc(host(run.brief.shop_url)) : esc(host(byId[id]?.url || ''))}</div>
                <div class="cap-sum">${statusIcon(blocked ? 'failed' : okN === 4 ? 'done' : okN ? 'warn' : stage === 'running' ? 'running' : 'pending', { size: 'sm' })}<span>${okN}/4</span></div></th>
              ${PAGES.map((p) => {
                const c = pages[p];
                if (!c) return `<td><div class="cap cap--pending">${stage === 'running' ? statusIcon('running', { size: 'sm' }) : ''}<span class="muted small">${stage === 'running' ? 'Capturing…' : 'Not captured'}</span></div></td>`;
                if (c.status !== 'ok' || !c.screenshot) return `<td><div class="cap cap--bad">${statusIcon('failed', { size: 'sm' })}<span class="small">${esc(c.error || c.status)}</span></div></td>`;
                return `<td><div class="cap">${shot(run, c.screenshot, '', 'shot--cell')}<span class="cap__ok">${statusIcon('done', { size: 'xs', label: false })}</span></div></td>`;
              }).join('')}
            </tr>`;
          })
          .join('')}
        </tbody>
      </table>
    </div>
  </section>`;
}

// ---------- Patterns ----------
const LEVEL = { 1: 'Low', 2: 'Medium', 3: 'High' };
const EFFORT = { 1: 'Easy', 2: 'Medium', 3: 'Hard' };
export function patternRow(run, p, { selectable = false, checked = false, compact = false } = {}) {
  const picked = run.approvals.patterns?.approved && run.approvals.patterns.items.includes(p.id);
  const ev = p.evidence.slice(0, compact ? 2 : 3);
  const blocked = p.needs_facts;
  const control = selectable
    ? `<label class="pick${blocked ? ' is-disabled' : ''}"><input type="checkbox" name="items" value="${esc(p.id)}" data-gate-item="patterns"${attr('checked', checked && !blocked)}${attr('disabled', blocked)}><span class="sr-only">Pick ${esc(p.title)}</span></label>`
    : '';
  return `<article class="pattern${blocked ? ' is-blocked' : ''}${checked ? ' is-checked' : ''}" data-key="${esc(p.id)}">
    ${control}
    <div class="pattern__rank" title="Rank">${p.rank}</div>
    <div class="pattern__main">
      <div class="pattern__title"><h3 class="h4">${esc(p.title)}</h3>
        ${chip(PAGE_NAMES[p.page] || p.page, 'neutral')}${chip(TYPE_NAMES[p.type] || p.type, 'neutral')}
        ${p.we_have ? `<span class="tag tag--done">${ICONS.check}You have it</span>` : ''}
        ${picked ? `<span class="tag tag--people">${ICONS.person}Picked</span>` : ''}
      </div>
      <p class="pattern__desc">${esc(p.description)}</p>
      ${blocked ? `<p class="pattern__facts">${statusIcon('warn', { size: 'xs', label: false })}<span><b>${/review|rating/i.test(`${p.title} ${p.facts_note}`) ? 'Needs real reviews.' : 'Needs real shop facts.'}</b> We won’t invent them. ${esc(p.facts_note || '')}</span></p>` : ''}
      <div class="pattern__ev">
        ${ev.map((x) => shot(run, x.crop, `${esc(host((run.competitors?.sites || []).find((s) => s.id === x.site)?.url || x.site))}`, 'shot--ev')).join('')}
      </div>
      <div class="pattern__metrics">
        <span class="metric"><span class="metric__label">How common</span><span class="meter"><span class="meter__bar"><i style="width:${Math.round(p.frequency * 100)}%"></i></span><span>${pct(p.frequency)} of shops</span></span></span>
        <span class="metric"><span class="metric__label">Visibility</span><span>${p.visibility === 3 ? 'Above the fold' : LEVEL[p.visibility]}</span></span>
        <span class="metric"><span class="metric__label">Build effort</span><span>${EFFORT[p.build_cost]}</span></span>
      </div>
    </div>
  </article>`;
}

export function renderPatterns(run, ui) {
  const pats = run.patterns?.patterns || [];
  if (!pats.length) return viewHead('Patterns', 'What competitors do that your shop does not.') + emptyStage(run, 'patterns', { running: 'Comparing their pages with yours…', idle: 'Patterns appear after the captures.' });
  const sorted = [...pats].sort((x, y) => x.rank - y.rank);
  const shown = ui.patternsAll ? sorted : sorted.slice(0, 8);
  const present = run.patterns.self_audit?.present_types || [];
  return `<section class="view">
    ${viewHead('Patterns', `The agent found ${pats.length} things competitors do that your shop doesn’t, ranked by how common, how visible and how easy they are to build.`)}
    ${present.length ? `<div class="note">${statusIcon('done', { size: 'sm' })}<span>Your shop already has: ${present.map((t) => esc(TYPE_NAMES[t] || t)).join(', ')}. ${esc(run.patterns.self_audit.notes || '')}</span></div>` : ''}
    <div class="card patterns">${shown.map((p) => patternRow(run, p)).join('')}</div>
    ${sorted.length > 8 ? `<button type="button" class="btn btn--ghost block-btn" data-action="toggle-patterns">${ui.patternsAll ? 'Show top 8' : `Show all ${sorted.length} ideas`}</button>` : ''}
  </section>`;
}

// ---------- Variants ----------
const CHECKS = [
  ['build', 'Build'],
  ['smoke', 'Shopping'],
  ['visibility', 'Visible'],
  ['mobile', 'Phone'],
];
export function checkChips(checks, { detail = false } = {}) {
  return `<div class="checks">${CHECKS.filter(([k]) => k !== 'mobile' || checks?.mobile !== undefined)
    .map(([k, label]) => {
      const c = checks?.[k];
      const st = c == null ? 'pending' : c.pass ? 'done' : 'failed';
      return `<span class="check-chip check-chip--${st}" title="${esc(c?.detail || 'Not run')}">${statusIcon(st, { size: 'xs', label: false })}<span>${label}</span></span>${detail && c && !c.pass ? `<span class="check-fail">${esc(c.detail)}</span>` : ''}`;
    })
    .join('')}</div>`;
}

export function phaseLabel(ph) {
  return (
    {
      queued: ['pending', 'Queued'],
      building: ['running', 'Building'],
      voting: ['running', 'Shoppers voting'],
      scored: ['done', 'Scored'],
      failed: ['failed', 'Failed'],
      blocked: ['warn', 'Needs facts'],
    }[ph] || ['pending', ph]
  );
}

export function controlShot(run, page) {
  const lab = `lab/shots/control-${page}.png`;
  if (hasFile(run, lab)) return lab;
  const cap = run.captures?.self?.[page];
  return cap?.status === 'ok' ? cap.screenshot : null;
}
export function variantShot(run, vid, rev, page) {
  const lab = `lab/shots/${vid}-r${rev}-${page}.png`;
  if (hasFile(run, lab)) return lab;
  return run.variants[vid]?.screenshots?.[page] || null;
}

function attemptsTimeline(run, v) {
  return `<ol class="attempts">${v.attempts
    .map((a, i) => {
      const prev = v.attempts[i - 1];
      const failed = a.error || Object.values(a.checks || {}).some((c) => c && c.pass === false);
      const escalated = prev && prev.model && a.model && prev.model !== a.model;
      return `<li class="attempt${failed ? ' is-failed' : ''}">
        ${statusIcon(failed ? 'failed' : 'done', { size: 'sm' })}
        <div class="attempt__body">
          <div class="attempt__head"><b>Attempt ${a.n}</b><span class="muted">${esc(clock(a.started_at))}</span>${a.model ? `<span class="tag ${escalated ? 'tag--agent' : ''}">${ICONS.agent}${esc(modelName(a.model))}</span>` : ''}${a.cost_usd != null ? `<span class="muted">${money(a.cost_usd)}</span>` : ''}</div>
          ${escalated ? `<p class="callout callout--agent"><b>Agent decision:</b> attempt ${prev.n} failed a check, so the builder retried on a stronger model, ${esc(modelName(a.model))}, with the failure as feedback.</p>` : ''}
          ${checkChips(a.checks, { detail: true })}
          ${a.error && !Object.values(a.checks || {}).some((c) => c && c.pass === false) ? `<p class="check-fail">${esc(a.error)}</p>` : ''}
          ${a.agent_said ? `<p class="attempt__said"><span class="muted">Builder said:</span> ${esc(a.agent_said)}</p>` : ''}
        </div>
      </li>`;
    })
    .join('')}</ol>`;
}

function rounds(run, vid) {
  const r = run.lab.results[vid];
  const v = run.variants[vid];
  if (!r) return '';
  const all = [...(r.history || []), r].sort((a, b) => a.revision - b.revision);
  if (all.length < 2 && !(v?.revise_feedback || []).length) return '';
  return `<div class="card">
    <div class="card__head"><h3 class="h3">Revision rounds</h3><span class="muted">${all.length} ${all.length === 1 ? 'round' : 'rounds'}</span></div>
    <ol class="rounds">${all
      .map((x, i) => {
        const next = all[i + 1];
        const objections = next ? (run.variants[vid]?.revision === next.revision ? v.revise_feedback : x.top_reasons?.against || []) : [];
        return `<li><div class="rounds__row"><b>Round ${x.revision + 1}</b><span class="prob-inline">P ${prob(x.probability)}</span>${chip(DECISION_COPY[x.decision]?.label || x.decision, DECISION_COPY[x.decision]?.tone)}</div>
          ${objections.length ? `<div class="rounds__obj"><p class="muted small">Shopper objections the builder fixed next:</p><ul>${objections.map((o) => `<li>${esc(o)}</li>`).join('')}</ul></div>` : ''}</li>`;
      })
      .join('')}</ol>
  </div>`;
}

export function renderVariants(run, ui) {
  const ph = Object.values(run.phases);
  if (!ph.length) return viewHead('Variants', 'One variant per idea you picked.') + `<div class="card empty-card"><p class="muted">Variants are built after you pick the ideas.</p></div>`;
  const sel = ui.variantSel && run.phases[ui.variantSel] ? ui.variantSel : ph[0].variant_id;
  const p = run.phases[sel];
  const v = run.variants[sel];
  const lab = run.lab.results[sel];
  const pattern = run.patterns.patterns.find((x) => x.id === p.pattern_id);
  const page = pattern?.page || 'home';
  const rev = v?.revision ?? 0;
  return `<section class="view">
    ${viewHead('Variants', 'Each idea is built into your shop behind a feature flag, then checked: does it build, can shoppers still add to cart, is it visible, does it work on a phone. A failed check makes the builder try again.')}
    <div class="card table-card">
      <table class="table variants-table">
        <thead><tr><th>Variant</th><th>Checks</th><th>Attempts</th><th>Lab</th><th class="num">Cost</th></tr></thead>
        <tbody>${ph
          .map((x) => {
            const vv = run.variants[x.variant_id];
            const lr = run.lab.results[x.variant_id];
            const [st, label] = phaseLabel(x.phase);
            const models = [...new Set((vv?.attempts || []).map((a) => a.model).filter(Boolean))];
            return `<tr data-key="${esc(x.variant_id)}" class="row-select${x.variant_id === sel ? ' is-selected' : ''}" data-action="select-variant" data-variant="${esc(x.variant_id)}" tabindex="0">
              <td><div class="row-title">${statusIcon(st, { size: 'sm' })}<div><div class="cell-title">${esc(x.title)}</div><div class="muted small">${esc(label)}${x.revision ? `, round ${x.revision + 1}` : ''}</div></div></div></td>
              <td>${vv ? checkChips(vv.checks) : '<span class="muted small">Waiting</span>'}</td>
              <td>${vv ? `${vv.attempts.length}${models.length > 1 ? ` <span class="tag tag--agent" title="${esc(models.map(modelName).join(' then '))}">escalated</span>` : ''}` : '–'}</td>
              <td>${lr ? `<span class="prob-inline">P ${prob(lr.probability)}</span> ${chip(DECISION_COPY[x.decision || lr.decision]?.label || lr.decision, DECISION_COPY[x.decision || lr.decision]?.tone)}` : x.phase === 'voting' ? `<span class="muted small">Voting…</span>` : '–'}</td>
              <td class="num">${vv ? money(vv.cost_usd) : '–'}</td>
            </tr>`;
          })
          .join('')}</tbody>
      </table>
    </div>
    <div class="variant-detail block" data-key="detail-${esc(sel)}">
      <div class="card">
        <div class="card__head card__head--wrap">
          <div><h3 class="h3">${esc(p.title)}</h3><p class="muted small">Flag ${esc(sel)} on the ${esc((PAGE_NAMES[page] || page).toLowerCase())} page${v ? `, round ${rev + 1}` : ''}</p></div>
          <div class="row-gap">${v?.preview_url ? `<a class="btn btn--ghost btn--sm" href="${esc(v.preview_url)}" target="_blank" rel="noopener noreferrer">Preview${ICONS.external}</a>` : ''}<button type="button" class="btn btn--quiet btn--sm" data-action="goto" data-view="lab" data-variant="${esc(sel)}">See lab result</button></div>
        </div>
        ${pattern ? `<p class="body-copy">${esc(pattern.description)}</p>` : ''}
        ${p.phase === 'blocked' ? `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>${esc(pattern?.facts_note || 'This idea needs real shop facts, so the agent did not build it.')}</span></div>` : ''}
        ${v?.failure_reason ? `<div class="note note--fail">${statusIcon('failed', { size: 'sm' })}<span>${esc(v.failure_reason)}</span></div>` : ''}
        ${
          v && v.status !== 'blocked_needs_facts'
            ? `<div class="compare">
                ${shot(run, controlShot(run, page), `${ICONS.desktop}<span>Before</span>`, '', { lazy: false })}
                ${shot(run, variantShot(run, sel, rev, page), `${ICONS.desktop}<span>After</span>`, '', { lazy: false })}
                ${v.screenshots?.[`${page}-mobile`] ? shot(run, v.screenshots[`${page}-mobile`], `${ICONS.phone}<span>On a phone</span>`, 'shot--phone', { lazy: false }) : ''}
              </div>`
            : ''
        }
      </div>
      ${v?.attempts?.length ? `<div class="card"><div class="card__head"><h3 class="h3">Build attempts</h3><span class="muted">${v.attempts.length} for round ${rev + 1}</span></div>${attemptsTimeline(run, v)}</div>` : ''}
      ${rounds(run, sel)}
      ${lab ? '' : ''}
    </div>
  </section>`;
}
