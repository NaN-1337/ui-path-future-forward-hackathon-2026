// Stage detail views: competitors, captures, patterns, variants.
import { esc, attr } from '../dom.js';
import { statusIcon, chip, host, pct, money, prob, fileUrl, PAGE_NAMES, TYPE_NAMES, ICONS, modelName, DECISION_COPY, GATE_COPY, clock, num, dateTime, ORIGIN_COPY, OUTCOME_COPY, STRENGTH_COPY } from '../ui.js';
import { xp } from '../explain.js';
import { codeBlock, LANG_NAMES } from '../code.js';
import { sourceItem, strengthChip } from './research.js';

const PAGES = ['home', 'category', 'product', 'cart'];
export const hasFile = (run, p) => run.files.some((f) => f.path === p) || run.lab?.shots?.includes(p);

/**
 * Clickable screenshot. Opens the gallery with every screenshot of its group (closest [data-gallery]).
 * `title` is the gallery caption (what it is: site · page, or variant · round · desktop/phone).
 */
export function shot(run, p, caption, cls = '', { lazy = true, title = '' } = {}) {
  if (!p) return `<figure class="shot shot--empty ${cls}"><div class="shot__frame"><span class="muted">No screenshot</span></div>${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
  const src = fileUrl(run.run_id, p);
  const name = title || stripTags(caption || '') || p;
  return `<figure class="shot ${cls}">
    <button type="button" class="shot__frame" data-action="lightbox" data-src="${esc(src)}" data-caption="${esc(name)}" data-file="${esc(p)}" aria-label="Open ${esc(name)} larger">
      <img src="${esc(src)}" alt=""${lazy ? ' loading="lazy"' : ''} decoding="async">
    </button>
    ${caption ? `<figcaption>${caption}</figcaption>` : ''}
  </figure>`;
}
const stripTags = (s) => String(s).replace(/<[^>]*>/g, '');

export function viewHead(title, lede, action = '', topic = '') {
  return `<header class="view__head"><div><h2 class="h2">${esc(title)}${topic ? xp(topic) : ''}</h2>${lede ? `<p class="lede">${lede}</p>` : ''}</div>${action}</header>`;
}

function emptyStage(run, stageKey, text) {
  const st = run.stages.find((s) => s.key === stageKey)?.state;
  const busy = st === 'running';
  return `<div class="card empty-card">${busy ? `<div class="loader-row">${statusIcon('running')}<span>${esc(text.running)}</span></div>` : `<p class="muted">${esc(text.idle)}</p>`}</div>`;
}

// ---------- Competitors ----------
/** Competitor / Reference only / Inspiration (lucky mode: a top shop outside the niche, picked on evidence). */
export function siteKindChip(s) {
  if (s.kind === 'reference') return chip('Reference only', 'neutral', ' title="A big retailer kept for inspiration, not a direct competitor"');
  if (s.kind === 'inspiration') return chip('Inspiration', 'research', ` title="A top-performing shop outside your niche${s.country ? ` (${esc(s.country)})` : ''}, chosen on evidence of strong conversion"`);
  return chip('Competitor', 'agent');
}
/** The studies, case studies or awards that make an inspiration site worth learning from. */
export function evidenceList(s, { open = true } = {}) {
  const ev = Array.isArray(s.evidence) ? s.evidence : [];
  if (!ev.length) return s.kind === 'inspiration' ? '<p class="muted small">No evidence sources were recorded for this site.</p>' : '';
  const items = ev.map(sourceItem).join('');
  return open
    ? `<div class="site__ev"><p class="site__evh">Evidence (${ev.length})</p><ul class="srcs">${items}</ul></div>`
    : `<details class="site__ev"><summary>Evidence (${ev.length})</summary><ul class="srcs">${items}</ul></details>`;
}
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
    ${viewHead('Competitors', `The agent searched for shops like yours and kept the ${sites.length} closest matches.${sites.some((x) => x.kind === 'inspiration') ? ` ${sites.filter((x) => x.kind === 'inspiration').length} are inspiration: top shops outside your niche, picked on evidence that they convert well.` : ''}${a ? '' : ' You pick which ones it learns from.'}`, '', 'competitors')}
    <div class="cards cards--3">
      ${sites
        .map((s) => {
          const picked = a ? a.approved && a.items.includes(s.id) : null;
          const cap = capStatus(s);
          return `<article class="card site${picked === false ? ' is-muted' : ''}" data-key="${esc(s.id)}">
            <div class="site__top">
              <h3 class="h3">${esc(s.name)}</h3>
              ${siteKindChip(s)}
            </div>
            <a class="site__url" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(host(s.url))}${ICONS.external}</a>
            <p class="site__reason">${s.kind === 'inspiration' ? '<b>Why:</b> ' : ''}${esc(s.reason)}</p>
            ${evidenceList(s)}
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
        <div class="card__head"><h3 class="h3">Filtered out by the agent${xp('filtered')}</h3><span class="muted">${out.length + refs.length}</span></div>
        ${
          out.length || refs.length
            ? `<ul class="list">${refs.map((e) => `<li><span class="tag tag--agent">Reference</span><span>${esc(e.reason)}</span></li>`).join('')}${out
                .map(([d, why, kind]) => `<li><span class="tag">${esc(kind)}</span><span><b>${esc(d)}</b> <span class="muted">${esc(why)}</span></span></li>`)
                .join('')}</ul>`
            : '<p class="muted">Nothing was filtered out.</p>'
        }
      </div>
      <div class="card">
        <div class="card__head"><h3 class="h3">How the agent searched${xp('searches')}</h3><span class="muted">${searches.length}</span></div>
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
    ${viewHead('Captures', 'Full-page screenshots of your shop and each competitor: home, category, product and cart. The agent learns from these, never copies them. Click one to browse them all.', '', 'captures')}
    ${skipped.length ? `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>${skipped.map((e) => esc(e.reason)).join(' ')}</span></div>` : ''}
    <div class="card table-card capture-grid" data-gallery="captures">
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
                const where = id === 'self' ? `Your shop (${host(run.brief.shop_url)})` : `${name} (${host(byId[id]?.url || c.url || '')})`;
                return `<td><div class="cap">${shot(run, c.screenshot, '', 'shot--cell', { title: `${where} · ${PAGE_NAMES[p] || p} page` })}<span class="cap__ok">${statusIcon('done', { size: 'xs', label: false })}</span></div></td>`;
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
export function patternRow(run, p, { selectable = false, checked = false, compact = false, explain = false } = {}) {
  const metricsXp = explain ? xp('pattern-metrics') : '';
  const picked = run.approvals.patterns?.approved && run.approvals.patterns.items.includes(p.id);
  const ev = p.evidence.filter((x) => x.crop).slice(0, compact ? 2 : 3);
  const blocked = p.needs_facts;
  const control = selectable
    ? `<label class="pick${blocked ? ' is-disabled' : ''}"><input type="checkbox" name="items" value="${esc(p.id)}" data-gate-item="patterns"${attr('checked', checked && !blocked)}${attr('disabled', blocked)}><span class="sr-only">Pick ${esc(p.title)}</span></label>`
    : '';
  const origin = p.origin && ORIGIN_COPY[p.origin];
  const hist = p.history && p.history.outcome && p.history.outcome !== 'new' ? p.history : null;
  const findings = (p.research || []).map((id) => ({ id, f: run.research?.findings?.find((x) => x.id === id) }));
  return `<article class="pattern${blocked ? ' is-blocked' : ''}${checked ? ' is-checked' : ''}" data-key="${esc(p.id)}" id="pattern-${esc(p.id)}">
    ${control}
    <div class="pattern__rank" title="Rank">${p.rank}</div>
    <div class="pattern__main">
      <div class="pattern__title"><h3 class="h4">${esc(p.title)}</h3>
        ${chip(PAGE_NAMES[p.page] || p.page, 'neutral')}${chip(TYPE_NAMES[p.type] || p.type, 'neutral')}
        ${origin && p.origin !== 'niche' ? chip(origin.label, origin.tone, ` title="${esc(origin.title)}"`) : origin ? chip(origin.label, 'neutral', ` title="${esc(origin.title)}"`) : ''}
        ${p.we_have ? `<span class="tag tag--done">${ICONS.check}You have it</span>` : ''}
        ${picked ? `<span class="tag tag--people">${ICONS.person}Picked</span>` : ''}
      </div>
      <p class="pattern__desc">${esc(p.description)}</p>
      ${hist ? `<p class="pattern__seen">${chip(`Seen before: ${OUTCOME_COPY[hist.outcome]?.label || hist.outcome}`, OUTCOME_COPY[hist.outcome]?.tone || 'neutral', ' data-seen-before')}<span>${esc(hist.note || '')}</span></p>` : ''}
      ${
        findings.length
          ? `<p class="pattern__research"><span class="metric__label">Backed by research</span>${findings
              .map(({ id, f }) => `<a class="rlink" href="/runs/${encodeURIComponent(run.run_id)}/research#finding-${esc(id)}" data-nav title="${esc(f?.claim || '')}"><b>${esc(id)}</b>${f ? `<span>${esc(f.practice)}</span>${strengthChip(f.strength)}` : ''}</a>`)
              .join('')}</p>`
          : ''
      }
      ${blocked ? `<p class="pattern__facts">${statusIcon('warn', { size: 'xs', label: false })}<span><b>${/review|rating/i.test(`${p.title} ${p.facts_note}`) ? 'Needs real reviews.' : 'Needs real shop facts.'}</b> We won’t invent them. ${esc(p.facts_note || '')}</span></p>` : ''}
      <div class="pattern__ev">
        ${ev
          .map((x) => {
            const h = host((run.competitors?.sites || []).find((s) => s.id === x.site)?.url || x.site);
            return shot(run, x.crop, esc(h), 'shot--ev', { title: `${h} · ${PAGE_NAMES[x.page] || x.page} page · evidence for “${p.title}”` });
          })
          .join('')}
      </div>
      <div class="pattern__metrics">${metricsXp}
        <span class="metric"><span class="metric__label">How common</span><span class="meter"><span class="meter__bar"><i style="width:${Math.round(p.frequency * 100)}%"></i></span><span>${pct(p.frequency)} of shops</span></span></span>
        <span class="metric"><span class="metric__label">Visibility</span><span>${p.visibility === 3 ? 'Above the fold' : LEVEL[p.visibility]}</span></span>
        <span class="metric"><span class="metric__label">Build effort</span><span>${EFFORT[p.build_cost]}</span></span>
        ${typeof p.novelty === 'number' ? `<span class="metric" title="1 = no competitor in your niche does it"><span class="metric__label">New in your niche</span><span class="meter"><span class="meter__bar meter__bar--cross"><i style="width:${Math.round(p.novelty * 100)}%"></i></span><span>${pct(p.novelty)}</span></span></span>` : ''}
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
    ${viewHead('Patterns', `The agent found ${pats.length} things competitors do that your shop doesn’t, ranked by how common, how visible and how easy they are to build.`, '', 'patterns')}
    ${present.length ? `<div class="note">${statusIcon('done', { size: 'sm' })}<span>Your shop already has: ${present.map((t) => esc(TYPE_NAMES[t] || t)).join(', ')}. ${esc(run.patterns.self_audit.notes || '')}</span></div>` : ''}
    <div class="card patterns" data-gallery="patterns">${shown.map((p, i) => patternRow(run, p, { explain: i === 0 })).join('')}</div>
    ${sorted.length > 8 ? `<button type="button" class="btn btn--ghost block-btn" data-action="toggle-patterns">${ui.patternsAll ? 'Show top 8' : `Show all ${sorted.length} ideas`}</button>` : ''}
  </section>`;
}

// ---------- Variants ----------
const CHECKS = [
  ['build', 'Build'],
  ['smoke', 'Shopping'],
  ['visibility', 'Visible'],
  ['mobile', 'Phone'],
  ['design', 'Design'],
];
const OPTIONAL_CHECKS = ['mobile', 'design'];
export function checkChips(checks, { detail = false } = {}) {
  return `<div class="checks">${CHECKS.filter(([k]) => !OPTIONAL_CHECKS.includes(k) || checks?.[k] !== undefined)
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
    <div class="card__head"><h3 class="h3">Revision rounds${xp('rounds')}</h3><span class="muted">${all.length} ${all.length === 1 ? 'round' : 'rounds'}</span></div>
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

export function renderVariants(run, ui, S = { code: {} }) {
  const ph = Object.values(run.phases);
  if (!ph.length) return viewHead('Variants', 'One variant per idea you picked.') + `<div class="card empty-card"><p class="muted">Variants are built after you pick the ideas.</p></div>`;
  const sel = ui.variantSel && run.phases[ui.variantSel] ? ui.variantSel : ph[0].variant_id;
  const p = run.phases[sel];
  const v = run.variants[sel];
  const pattern = run.patterns.patterns.find((x) => x.id === p.pattern_id);
  const page = pattern?.page || 'home';
  const rev = v?.revision ?? 0;
  const tab = ui.variantTab === 'code' && v ? 'code' : 'overview';
  const pub = publishFor(run, sel)[0];
  return `<section class="view">
    ${viewHead('Variants', 'Each idea is built into your shop behind a feature flag, then checked: does it build, can shoppers still add to cart, is it visible, does it work on a phone. A failed check makes the builder try again.', '', 'variants')}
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
    <div class="variant-detail block" data-key="detail-${esc(sel)}" data-gallery="variant">
      <div class="card">
        <div class="card__head card__head--wrap">
          <div><h3 class="h3">${esc(p.title)}</h3><p class="muted small">Flag ${esc(sel)} on the ${esc((PAGE_NAMES[page] || page).toLowerCase())} page${v ? `, round ${rev + 1}` : ''}</p></div>
          <div class="row-gap">${v?.preview_url ? `<a class="btn btn--ghost btn--sm" href="${esc(v.preview_url)}" target="_blank" rel="noopener noreferrer">Preview${ICONS.external}</a>` : ''}${pub?.ok && pub.url ? `<a class="btn btn--ghost btn--sm" href="${esc(pub.url)}" target="_blank" rel="noopener noreferrer">${GH}GitHub${ICONS.external}</a>` : ''}<button type="button" class="btn btn--quiet btn--sm" data-action="goto" data-view="lab" data-variant="${esc(sel)}">See lab result</button></div>
        </div>
        ${
          v
            ? `<div class="subtabs" role="tablist" aria-label="Variant detail">
                <button type="button" role="tab" class="subtab${tab === 'overview' ? ' is-active' : ''}" aria-selected="${tab === 'overview'}" data-action="variant-tab" data-tab="overview">Overview</button>
                <button type="button" role="tab" class="subtab${tab === 'code' ? ' is-active' : ''}" aria-selected="${tab === 'code'}" data-action="variant-tab" data-tab="code" id="variant-code-tab">Code</button>${xp('code')}
              </div>`
            : ''
        }
        ${tab === 'code' ? codePanel(run, sel, v, S) : variantOverview(run, sel, p, v, pattern, page, rev)}
      </div>
      ${tab === 'overview' && v?.attempts?.length ? `<div class="card"><div class="card__head"><h3 class="h3">Build attempts${xp('attempts')}</h3><span class="muted">${v.attempts.length} for round ${rev + 1}</span></div>${attemptsTimeline(run, v)}</div>` : ''}
      ${tab === 'overview' ? rounds(run, sel) : ''}
    </div>
  </section>`;
}

function variantOverview(run, sel, p, v, pattern, page, rev) {
  const name = p.title;
  const pg = PAGE_NAMES[page] || page;
  return `${pattern ? `<p class="body-copy">${esc(pattern.description)}</p>` : ''}
    ${p.phase === 'blocked' ? `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>${esc(pattern?.facts_note || 'This idea needs real shop facts, so the agent did not build it.')}</span></div>` : ''}
    ${v?.failure_reason ? `<div class="note note--fail">${statusIcon('failed', { size: 'sm' })}<span>${esc(v.failure_reason)}</span></div>` : ''}
    ${
      v && v.status !== 'blocked_needs_facts'
        ? `<div class="compare">
            ${shot(run, controlShot(run, page), `${ICONS.desktop}<span>Before</span>`, '', { lazy: false, title: `Current shop · ${pg} page · desktop` })}
            ${shot(run, variantShot(run, sel, rev, page), `${ICONS.desktop}<span>After</span>`, '', { lazy: false, title: `${name} · round ${rev + 1} · ${pg} page · desktop` })}
            ${v.screenshots?.[`${page}-mobile`] ? shot(run, v.screenshots[`${page}-mobile`], `${ICONS.phone}<span>On a phone</span>`, 'shot--phone', { lazy: false, title: `${name} · round ${rev + 1} · ${pg} page · phone` }) : ''}
          </div>`
        : ''
    }`;
}

// ---------- variant code (Code tab) ----------
const GH = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square"/></svg>`;
const bytes = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b >= 1000 ? `${(b / 1000).toFixed(1)} KB` : `${b} B`);
const httpsOnly = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);

/** This variant's GitHub pushes from publish.json ("<variant_id>@r<revision>"), newest round first. */
export function publishFor(run, vid) {
  return Object.entries(run.publish?.variants || {})
    .map(([key, x]) => [key.match(/^(.+)@r(\d+)$/), x])
    .filter(([m, x]) => m && m[1] === vid && x && typeof x === 'object')
    .map(([m, x]) => ({ revision: Number.isInteger(x.revision) ? x.revision : Number(m[2]), ok: x.ok === true, url: httpsOnly(x.url), commit_url: httpsOnly(x.commit_url), commit: x.commit || null, branch: x.branch || run.publish.branch || null, error: x.error || null, at: x.at || null }))
    .sort((a, b) => b.revision - a.revision);
}

function fileRole(f, vid, slotsByFile, manifest) {
  if (f.name === 'variant.json') return ['Manifest', 'Says which snippet goes into which slot of the page, and which CSS and JS files belong to this variant.'];
  if (f.lang === 'html') return ['Snippet', slotsByFile[f.name] ? `HTML dropped into the ${slotsByFile[f.name]} slot on every page that has it.` : 'HTML snippet the shop drops into a slot.'];
  if (f.lang === 'css') return ['Styles', `Every rule starts with html[data-variant="${vid}"], so it only touches this variant.`];
  if (f.lang === 'js') return ['Script', manifest?.js === f.name ? 'Plain JavaScript that runs only for this variant, with no outside network calls.' : 'JavaScript file in the variant folder.'];
  return ['File', ''];
}

function codePanel(run, vid, v, S) {
  const st = S.code?.[`${run.run_id}/${vid}`];
  const data = st?.data;
  const pubs = publishFor(run, vid);
  const cur = pubs.find((x) => x.revision === v.revision) || pubs[0];
  const logFail = [...run.log].reverse().find((e) => e.variant_id === vid && e.decision === 'publish_failed');
  const branch = run.publish?.branch || run.where?.branch || `variants/${run.run_id}`;
  let gh;
  if (cur?.ok && cur.url) {
    gh = `<div class="codehead__gh">
      <p>${statusIcon('done', { size: 'xs', label: false })}<span>Saved to GitHub on <code>${esc(cur.branch || branch)}</code>${cur.commit ? `, commit <code>${esc(cur.commit.slice(0, 7))}</code>` : ''}${cur.revision !== v.revision ? ` (round ${cur.revision + 1}; round ${v.revision + 1} is not pushed yet)` : ` (round ${cur.revision + 1})`}${cur.at ? `, ${esc(dateTime(cur.at))}` : ''}.</span></p>
      <span class="row-gap"><a class="btn btn--sm" href="${esc(cur.url)}" target="_blank" rel="noopener noreferrer" id="code-gh-link">View on GitHub${ICONS.external}</a>${cur.commit_url ? `<a class="btn btn--ghost btn--sm" href="${esc(cur.commit_url)}" target="_blank" rel="noopener noreferrer" id="code-commit-link">View commit${ICONS.external}</a>` : ''}</span>
    </div>`;
  } else if (cur && !cur.ok) {
    gh = `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>Couldn’t save this variant to GitHub${cur.error ? `: ${esc(cur.error)}` : ''}. The test carries on without it.</span></div>`;
  } else if (logFail) {
    gh = `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>${esc(logFail.reason)}</span></div>`;
  } else {
    gh = `<p class="muted small codehead__none">${v.status === 'verified' ? `Not on GitHub: this run didn’t push its code (publishing is off). Verified builds go to branch <code>${esc(branch)}</code> when it’s on.` : 'Code is pushed to GitHub once the variant passes its checks.'}</p>`;
  }
  const head = `<div class="codehead">
    <p class="codehead__path"><span class="muted small">Folder</span><code>${esc(data?.dir || `${run.where?.variantsDir || 'shop/variants'}/${vid}/`)}</code><span class="muted small">${data?.files ? `${data.files.length} ${data.files.length === 1 ? 'file' : 'files'} · ` : ''}read by the shop on every page view</span>
      <button type="button" class="btn btn--quiet btn--sm" data-action="code-reload"${st?.loading ? ' disabled' : ''}>${st?.loading ? 'Loading…' : 'Reload'}</button></p>
    ${gh}
  </div>`;
  if (!st || (st.loading && !data)) return `${head}<div class="loader-row pad">${statusIcon('running')}<span>Reading the variant folder…</span></div>`;
  if (st.error && !data?.files?.length) return `${head}<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>${esc(st.error)}${cur?.ok && cur.url ? ' The GitHub copy above still has it.' : ''}</span></div>`;
  const files = data.files || [];
  if (!files.length) return `${head}<p class="muted">The folder is empty.</p>`;
  let manifest = null;
  try {
    manifest = JSON.parse(files.find((f) => f.name === 'variant.json')?.text || 'null');
  } catch {
    // shown as text anyway
  }
  const slotsByFile = {};
  for (const [slot, file] of Object.entries(manifest?.slots || {})) slotsByFile[file] = slot;
  const want = S.ui?.codeFile?.[vid];
  const f = files.find((x) => x.name === want) || files[0];
  const [role, roleText] = fileRole(f, vid, slotsByFile, manifest);
  const blob = cur?.ok && cur.url && cur.url.includes('/tree/') ? `${cur.url.replace('/tree/', '/blob/')}/${encodeURIComponent(f.name)}` : null;
  const lines = f.text != null ? f.text.replace(/\n$/, '').split('\n').length : 0;
  return `${head}
    ${data.changed_after_build ? `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>These files changed after this run built them, probably by a later run with the same idea. ${cur?.ok ? 'GitHub has the exact code of this run.' : ''}</span></div>` : ''}
    <div class="codebox" data-key="code-${esc(vid)}">
      <div class="codebox__files" role="tablist" aria-label="Files in ${esc(vid)}">${files
        .map((x) => {
          const [r] = fileRole(x, vid, slotsByFile, manifest);
          return `<button type="button" role="tab" class="codefile${x.name === f.name ? ' is-active' : ''}" aria-selected="${x.name === f.name}" data-action="code-file" data-variant="${esc(vid)}" data-file="${esc(x.name)}">
            <span class="codefile__name">${esc(x.name)}</span><span class="codefile__meta">${esc(r)} · ${bytes(x.size)}</span></button>`;
        })
        .join('')}</div>
      <div class="codebox__view">
        <div class="codebox__head">
          <div><p class="codebox__name">${esc(f.name)}</p><p class="muted small">${esc(LANG_NAMES[f.lang] || f.lang)}${lines ? ` · ${num(lines)} ${lines === 1 ? 'line' : 'lines'}` : ''} · ${bytes(f.size)}</p></div>
          ${blob ? `<a class="link link--quiet small" href="${esc(blob)}" target="_blank" rel="noopener noreferrer">This file on GitHub${ICONS.external}</a>` : ''}
        </div>
        ${roleText ? `<p class="codebox__role"><b>${esc(role)}.</b> ${esc(roleText)}</p>` : ''}
        ${f.text != null ? codeBlock(f.text, f.lang, { label: f.name }) : `<p class="muted pad">${esc(f.note || 'Not shown.')}</p>`}
      </div>
    </div>`;
}
