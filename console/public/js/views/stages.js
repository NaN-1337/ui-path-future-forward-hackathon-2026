// Stage detail views: competitors, captures, patterns, variants.
import { esc, attr } from '../dom.js';
import { statusIcon, chip, host, pct, money, fileUrl, PAGE_NAMES, TYPE_NAMES, ICONS, modelName, DECISION_COPY, GATE_COPY, clock, num, dateTime, ORIGIN_COPY, OUTCOME_COPY, STRENGTH_COPY, labScore, labScoreHtml, flagChips } from '../ui.js';
import { patternScoreBreakdown, matchBreakdown, n2 } from '../scores.js';
import { xp } from '../explain.js';
import { codeBlock, LANG_NAMES } from '../code.js';
import { sourceItem, strengthChip } from './research.js';
import { foldButton, foldBody } from '../fold.js';
import { attemptReason, variantReason, reasonCtx, belowDesignBar, plainReason } from '../reasons.js';
import { keptRound, shoppersWords, numbersLine } from '../labwords.js';

const PAGES = ['home', 'category', 'product', 'cart'];
/** The capture slots the run asked for (brief.options.capture), plus any extra captured: home, category, product, product-2, … */
export function slotKeys(run) {
  const c = run.brief?.options?.capture || {};
  const types = Array.isArray(c.pages) && c.pages.length ? PAGES.filter((p) => c.pages.includes(p)) : PAGES;
  const want = types.flatMap((p) => Array.from({ length: (p === 'category' || p === 'product') && c.per_type?.[p] > 1 ? Math.min(3, c.per_type[p]) : 1 }, (_, i) => (i ? `${p}-${i + 1}` : p)));
  const seen = new Set(want);
  for (const pages of Object.values(run.captures || {})) for (const k of Object.keys(pages)) if (!seen.has(k)) (seen.add(k), want.push(k));
  const rank = (k) => { const [p, n] = k.split('-'); return PAGES.indexOf(p) * 10 + Number(n || 1); };
  return want.sort((a, b) => rank(a) - rank(b));
}
/** "Product 2" for product-2, "Home" for home. */
export const slotLabel = (k) => { const [p, n] = k.split('-'); return `${PAGE_NAMES[p] || p}${n ? ` ${n}` : ''}`; };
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
/** Same niche, another country: scored in its own pool, takes at most ~40% of the places. */
export function abroadChip(s) {
  if (!s?.abroad) return '';
  const cc = String(s.country || '').toUpperCase();
  return chip(`Abroad${cc ? ` · ${cc}` : ''}`, 'research', ` title="A shop in your niche from another country${cc ? ` (${esc(cc)})` : ''}. Scored on its own: what it sells and how often searches found it, never on language or domain." data-abroad="${esc(cc)}"`);
}

/** Score components for a site or left-out domain: competitors.json score_parts, else the candidates_ready log entry. */
export function scorePartsFor(run, siteOrDomain) {
  if (siteOrDomain && typeof siteOrDomain === 'object' && siteOrDomain.score_parts) return siteOrDomain.score_parts;
  const h = typeof siteOrDomain === 'string' ? siteOrDomain : host(siteOrDomain?.url || '');
  const e = [...(run.log || [])].reverse().find((x) => x.decision === 'candidates_ready' && x.data?.score_parts);
  return e?.data?.score_parts?.[h] || null;
}
const OVERLAP_WORD = { none: 'none of your range', little: 'a little of your range', some: 'some of your range', most: 'most of your range', all: 'all of your range' };
const PRICE_WORD = { same: 'same price level', adjacent: 'a nearby price level', different: 'a different price level', unknown: 'price level unclear' };
const TYPE_WORD = { specialist: 'specialist shop', generalist: 'general retailer', marketplace: 'marketplace', brand_store: 'brand store', not_a_shop: 'not a shop' };
const SIZE_WORD = { large: 'large', medium: 'medium-sized', small: 'small', unknown: 'size unclear' };
/**
 * Two lines under a shop: the judge's words ("Sells most of your range · same price level · specialist shop · …") and the
 * arithmetic of its match ("0.60·0.85 relevance + 0.25·0.70 search + 0.15·1 local domain = 0.86"), from score_parts.
 * `tag` lets the approval panel put it inside a <label> (span instead of p).
 */
export function scoreLine(run, siteOrDomain, { tag = 'p' } = {}) {
  const p = scorePartsFor(run, siteOrDomain);
  if (!p) return '';
  const abroad = typeof siteOrDomain === 'object' && siteOrDomain && 'abroad' in siteOrDomain ? Boolean(siteOrDomain.abroad) : null;
  const score = typeof siteOrDomain === 'object' && Number.isFinite(siteOrDomain?.score) ? siteOrDomain.score : null;
  const b = matchBreakdown(p, { score, abroad });
  let words = '';
  if (p.assortment_overlap) {
    const bits = [`Sells ${OVERLAP_WORD[p.assortment_overlap] || p.assortment_overlap}`, PRICE_WORD[p.price_match], TYPE_WORD[p.shop_type], SIZE_WORD[p.size], `found by ${p.search_hits} ${p.search_hits === 1 ? 'search' : 'searches'}${p.best_rank ? ` (best #${p.best_rank})` : ''}`];
    if (b?.pool !== 'abroad') bits.push(p.tld_match ? `.${String(run.brief?.country || '').toLowerCase()} domain` : 'not a local domain');
    words = `<span class="stg-score__words">${esc(bits.filter(Boolean).join(' · '))}</span>`;
  }
  const sum = b ? `<span class="stg-sum" data-score-sum title="${esc(b.pool === 'abroad' ? 'Shops abroad: 75% relevance + 25% search, no language or domain term' : 'Local shops: 60% relevance + 25% search + 15% a domain from your country')}">${sumHtml(b.terms.map((t) => [t.weight, t.key === 'tld' ? String(t.value) : n2(t.value), t.label]), [], [], b.score)}</span>` : '';
  if (!words && !sum) return '';
  return `<${tag} class="stg-score small muted" data-score-line>${words}${sum}</${tag}>`;
}

/** The sum as HTML: "0.40·0.75 how common + … = 0.80", each term kept together on one line. */
export function sumHtml(terms, extras, factors, total, adjustment = null) {
  const t = terms.map(([w, v, label]) => `<span class="stg-sum__t"><b>${w.toFixed(2)}${v === '' ? '' : `·${esc(v)}`}</b> ${esc(label)}</span>`);
  const e = extras.map(([add, label]) => `<span class="stg-sum__t"><b>${esc(n2(add))}</b> ${esc(label)}</span>`);
  const body = [...t, ...e].join('<span class="stg-sum__op">+</span>');
  const f = factors.map(([x, label]) => `<span class="stg-sum__op">×</span><span class="stg-sum__t"><b>${esc(n2(x))}</b> ${esc(label)}</span>`).join('');
  const adj = adjustment ? `<span class="stg-sum__op">${adjustment[0] > 0 ? '+' : '−'}</span><span class="stg-sum__t"><b>${esc(n2(Math.abs(adjustment[0])))}</b> ${esc(adjustment[1])}</span>` : '';
  return `${factors.length ? `<span class="stg-sum__p">(</span>${body}<span class="stg-sum__p">)</span>${f}` : body}${adj}<span class="stg-sum__op">=</span><span class="stg-sum__total">${total.toFixed(2)}</span>`;
}

const INFO = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="7.25" y="7" width="1.5" height="4.5" fill="currentColor"/><rect x="7.25" y="4.5" width="1.5" height="1.5" fill="currentColor"/></svg>`;

/** "0.40·0.75 how common + 0.25·1.0 visible + 0.20·0.5 cheap to build + 0.15 base = 0.80" for one pattern. */
export function patternScoreLine(run, p) {
  const b = patternScoreBreakdown(p, { research: run.research });
  const html = sumHtml(
    b.terms.map((t) => [t.weight, t.key === 'base' ? '' : t.show, t.label]),
    b.extras.map((e) => [e.add, e.label]),
    b.factors.map((f) => [f.factor, f.label]),
    b.score,
    b.adjustment ? [b.adjustment, b.adjustmentLabel] : null,
  );
  return `<p class="stg-score stg-score--pattern small" data-pattern-score="${esc(p.id)}"><span class="stg-score__k">How the score adds up</span><span class="stg-sum">${html}</span></p>`;
}

/** The score's ⓘ: hover or focus shows how it adds up (.tip-wrap/.tip tooltip; the button is the keyboard stop). */
export function patternScoreTip(run, p, where = '') {
  const id = `tip-${where ? `${where}-` : ''}score-${String(p.id).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  return `<span class="tip-wrap stg-tip"><button type="button" class="stg-info" aria-describedby="${id}" aria-label="How the score of ${esc(p.title)} adds up">${INFO}</button><span class="tip stg-tip__body" role="tooltip" id="${id}">${patternScoreLine(run, p).replace(/^<p /, '<span ').replace(/<\/p>$/, '</span>')}</span></span>`;
}

const LEFT_OUT_STAGE = {
  filtered: ['Filtered', 'neutral', 'Set aside by a rule before scoring (not a shop, a marketplace abroad, another country’s copy of a shop, or found by too few searches)'],
  rejected: ['Not a match', 'fail', 'The judge model said it does not sell what you sell, or is not an online shop'],
  cap: ['Over the limit', 'wait', 'A match, but the places were taken by the shops you named and better matches'],
};
/**
 * Candidates the agent did not propose (competitors.json left_out[]), collapsible. With `canAdd` each row gets "Add back",
 * which appends the site to the list (approved null) so the owner can tick it like any other.
 */
export function leftOutList(run, { canAdd = false, addingBack = null, open = false } = {}) {
  const rows = run.competitors?.left_out || [];
  if (!rows.length) return '';
  const order = { cap: 0, rejected: 1, filtered: 2 };
  const sorted = [...rows].sort((a, b) => order[a.stage] - order[b.stage] || (b.score ?? -1) - (a.score ?? -1));
  const max = run.brief?.options?.max_competitors || 5;
  return `<details class="stg-left-out" data-left-out${attr('open', open)}>
    <summary>Left out by the agent (${rows.length})${xp('left-out')}</summary>
    <p class="muted small">Every site the agent looked at and did not propose, with why. The limit was ${max} competitors.${canAdd ? ' Add one back and tick it like any other.' : ''}</p>
    <ul class="stg-left-out__list">${sorted
      .map((x) => {
        const [label, tone, title] = LEFT_OUT_STAGE[x.stage] || [x.stage, 'neutral', ''];
        const cc = String(x.country || '').toUpperCase();
        const ours = String(run.brief?.country || '').toUpperCase();
        const back = x.added_back || (run.competitors?.sites || []).some((s) => host(s.url) === x.domain);
        return `<li class="stg-left-out__row" data-key="lo-${esc(x.domain)}" data-left-out-row="${esc(x.domain)}">
          <div class="stg-left-out__head"><b>${esc(x.domain)}</b>${chip(label, tone, ` title="${esc(title)}" data-stage="${esc(x.stage)}"`)}${cc && cc !== ours ? `<span class="tag" title="Country">${esc(cc)}</span>` : ''}${typeof x.score === 'number' ? `<span class="muted small">${Math.round(x.score * 100)}% match</span>` : ''}</div>
          <p class="stg-left-out__why">${esc(x.why)}</p>${x.stage !== 'filtered' ? scoreLine(run, x.score_parts ? x : x.domain) : ''}
          <div class="stg-left-out__act">${
            back
              ? `<span class="tag tag--people">${ICONS.person}Added back</span>`
              : canAdd
                ? `<button type="button" class="btn btn--sm btn--ghost" data-action="add-back" data-domain="${esc(x.domain)}"${attr('disabled', Boolean(addingBack))}>${addingBack === x.domain ? 'Adding…' : 'Add back'}</button>`
                : ''
          }</div>
        </li>`;
      })
      .join('')}</ul>
  </details>`;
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
    if (e.decision === 'cap_candidates') for (const x of d.left_out || []) rows.push([x.domain, x.why || `Lower match score (${Math.round((x.score ?? 0) * 100)}%), over the cap of ${run.brief?.options?.max_competitors || 5}`, 'Left out']);
  }
  const seen = new Set();
  return rows.filter(([d]) => (seen.has(d) ? false : seen.add(d)));
}

export function renderCompetitors(run, ui = {}) {
  const sites = run.competitors?.sites || [];
  const firstScored = sites.find((x) => typeof x.score === 'number')?.id; // one match-score note, on the first card
  const a = run.approvals.competitors;
  const searches = run.log.filter((e) => e.decision === 'exa_search' || e.decision === 'exa_find_similar');
  const refs = run.log.filter((e) => e.decision === 'tag_reference');
  const out = filteredOut(run);
  const hasLeftOut = Array.isArray(run.competitors?.left_out);
  const canAdd = run.pendingGate === 'competitors' && !a;
  if (!sites.length) return viewHead('Competitors', 'Shops like yours, found by the agent.') + emptyStage(run, 'discover', { running: 'Looking for shops like yours…', idle: 'No competitors yet.' });
  const capStatus = (s) => {
    const pages = Object.values(run.captures[s.id] || {});
    if (!pages.length) return a?.approved && a.items.includes(s.id) ? (run.stages.find((x) => x.key === 'capture')?.state === 'running' ? ['running', 'Capturing pages…'] : ['pending', 'Not captured yet']) : null;
    const ok = pages.filter((p) => p.status === 'ok').length;
    const want = slotKeys(run).length;
    return ok >= want ? ['done', `${ok}/${want} pages captured`] : ok ? ['warn', `${ok}/${want} pages captured`] : ['failed', `Blocked: ${pages.find((p) => p.error)?.error || 'could not read the pages'}`];
  };
  return `<section class="view">
    ${viewHead('Competitors', `The agent searched for shops like yours and kept the ${sites.length} closest matches.${sites.some((x) => x.abroad) ? ` ${sites.filter((x) => x.abroad).length} ${sites.filter((x) => x.abroad).length === 1 ? 'is' : 'are'} from another country: same niche, other market, scored on ${sites.filter((x) => x.abroad).length === 1 ? 'its' : 'their'} own.${xp('abroad')}` : ''}${sites.some((x) => x.kind === 'inspiration') ? ` ${sites.filter((x) => x.kind === 'inspiration').length} are inspiration: top shops outside your niche, picked on evidence that they convert well.` : ''}${a ? '' : ' You pick which ones it learns from.'}`, '', 'competitors')}
    <div class="cards cards--3">
      ${sites
        .map((s) => {
          const picked = a ? a.approved && a.items.includes(s.id) : null;
          const cap = capStatus(s);
          // Folded: who it is, why it fits, how well it matches, whether you picked it. Details: the match spelled out, and
          // the evidence for an inspiration shop.
          const more = `${s.kind !== 'inspiration' ? scoreLine(run, s) : ''}${evidenceList(s)}`;
          const key = `site:${run.run_id}:${s.id}`;
          return `<article class="card site${picked === false ? ' is-muted' : ''}" data-key="${esc(s.id)}">
            <div class="site__top">
              <h3 class="h3">${esc(s.name)}</h3>
              ${siteKindChip(s)}${abroadChip(s)}
            </div>
            <a class="site__url" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(host(s.url))}${ICONS.external}</a>
            <p class="site__reason">${s.kind === 'inspiration' ? '<b>Why:</b> ' : ''}${esc(s.reason)}</p>
            <div class="site__foot">
              ${typeof s.score === 'number' ? `<span class="meter" title="How closely it matches your shop">${s.id === firstScored ? xp('match-score') : ''}<span class="meter__bar"><i style="width:${Math.round(s.score * 100)}%"></i></span><span>${Math.round(s.score * 100)}% match</span></span>` : '<span></span>'}
              <span class="site__end">${picked === true ? `<span class="tag tag--people">${ICONS.person}Picked by you</span>` : picked === false ? '<span class="tag">Not picked</span>' : ''}${more.trim() ? foldButton(key, { name: s.name }) : ''}</span>
            </div>
            ${more.trim() ? foldBody(key, more, { cls: 'site__more' }) : ''}
            ${cap ? `<div class="site__cap">${statusIcon(cap[0], { size: 'sm' })}<span>${esc(cap[1])}</span></div>` : ''}
          </article>`;
        })
        .join('')}
    </div>
    ${hasLeftOut ? `<div class="card block">${leftOutList(run, { canAdd, addingBack: ui.addingBack, open: Boolean(ui.leftOutOpen) })}</div>` : ''}
    <div class="grid-2 block">
      ${hasLeftOut ? '' : `<div class="card">
        <div class="card__head"><h3 class="h3">Filtered out by the agent${xp('filtered')}</h3><span class="muted">${out.length + refs.length}</span></div>
        ${
          out.length || refs.length
            ? `<ul class="list">${refs.map((e) => `<li><span class="tag tag--agent">Reference</span><span>${esc(e.reason)}</span></li>`).join('')}${out
                .map(([d, why, kind]) => `<li><span class="tag">${esc(kind)}</span><span><b>${esc(d)}</b> <span class="muted">${esc(why)}</span></span></li>`)
                .join('')}</ul>`
            : '<p class="muted">Nothing was filtered out.</p>'
        }
      </div>`}
      <div class="card">
        <div class="card__head"><h3 class="h3">How the agent searched${xp('searches')}</h3><span class="muted">${searches.length}</span></div>
        ${searches.length ? `<ul class="list">${searches.map((e) => `<li><span class="tag tag--agent">${e.decision === 'exa_search' ? 'Search' : 'Similar to'}</span><span>${esc(e.input?.query ? `“${e.input.query}”` : host(e.input?.url || ''))} <span class="muted">${esc(e.reason.replace(/^.*returned/, 'returned'))}</span></span></li>`).join('')}</ul>` : `<p class="muted">${run.competitors?.source === 'user' || run.competitors?.source === 'stub' ? 'The list came from the competitors you gave us.' : 'No search details in the log.'}</p>`}
      </div>
    </div>
  </section>`;
}

// ---------- Captures ----------
const POPUP_WORD = { newsletter: 'newsletter or discount popup', modal: 'popup', cookie: 'cookie banner', chat: 'chat widget', region: 'country selector' };
export function renderCapture(run) {
  const a = run.approvals.competitors;
  const picked = a?.approved ? a.items : [];
  const byId = Object.fromEntries((run.competitors?.sites || []).map((s) => [s.id, s]));
  const rows = [['self', 'Your shop'], ...picked.map((id) => [id, byId[id]?.name || id])];
  const stage = run.stages.find((s) => s.key === 'capture')?.state;
  if (!a) return viewHead('Captures', 'Full-page screenshots of each shop.') + `<div class="card empty-card"><p class="muted">Captures start after you pick the shops to learn from.</p></div>`;
  // Only notes about the CURRENT selection: an approval can be revised after failed captures (older notes would mislead).
  const since = a?.at ? Date.parse(a.at) : 0;
  const skipped = run.log.filter((e) => e.decision === 'skip_blocked_site' && Date.parse(e.ts) >= since);
  let popupXp = true; // one "popups" note, on the first popup tile
  const slots = slotKeys(run);
  const extra = slots.filter((k) => k.includes('-')).length;
  return `<section class="view">
    ${viewHead('Captures', `Full-page screenshots of your shop and each competitor: ${slots.length === 4 && !extra ? 'home, category, product and cart' : slots.map(slotLabel).join(', ').toLowerCase()}. The agent learns from these, never copies them. Click one to browse them all.`, '', 'captures')}
    ${extra ? `<p class="muted small cap-extra">${xp('capture-extra')}This run asked for more than one page of some types: ${esc(slots.filter((k) => k.includes('-')).map(slotLabel).join(', '))}. An idea seen on two product pages of one shop still counts once for that shop.</p>` : ''}
    ${skipped.length ? `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>${skipped.map((e) => esc(e.reason)).join(' ')}</span></div>` : ''}
    <div class="card table-card capture-grid" data-gallery="captures">
      <table class="table">
        <thead><tr><th>Shop</th>${slots.map((p) => `<th data-slot="${esc(p)}">${esc(slotLabel(p))}</th>`).join('')}</tr></thead>
        <tbody>
        ${rows
          .map(([id, name]) => {
            const pages = run.captures[id] || {};
            const okN = Object.values(pages).filter((c) => c.status === 'ok').length;
            const blocked = Object.keys(pages).length && !okN;
            return `<tr data-key="${esc(id)}" class="${blocked ? 'is-blocked' : ''}">
              <th scope="row"><div class="cell-title">${esc(name)}</div><div class="muted small">${id === 'self' ? esc(host(run.brief.shop_url)) : esc(host(byId[id]?.url || ''))}</div>
                <div class="cap-sum">${statusIcon(blocked ? 'failed' : okN >= slots.length ? 'done' : okN ? 'warn' : stage === 'running' ? 'running' : 'pending', { size: 'sm' })}<span>${okN}/${slots.length}</span></div></th>
              ${slots.map((p) => {
                const c = pages[p];
                if (!c) return `<td><div class="cap cap--pending">${stage === 'running' ? statusIcon('running', { size: 'sm' }) : ''}<span class="muted small">${stage === 'running' ? 'Capturing…' : 'Not captured'}</span></div></td>`;
                // The short error for the owner; the raw provider text (capture `debug`) only on hover.
                if (c.status !== 'ok' || !c.screenshot) return `<td><div class="cap cap--bad"${c.debug ? ` title="${esc(c.debug)}"` : ''}>${statusIcon('failed', { size: 'sm' })}<span class="small">${esc(c.error || c.status)}</span></div></td>`;
                const where = id === 'self' ? `Your shop (${host(run.brief.shop_url)})` : `${name} (${host(byId[id]?.url || c.url || '')})`;
                // A popup open on arrival is its own tile ("Home · popup") right after the page, so the gallery shows it next.
                const popupTile = c.popup
                  ? `<div class="cap__popup" data-popup="${esc(p)}">${shot(run, c.popup, `${esc(slotLabel(p))} · popup${popupXp ? xp('popups') : ''}`, 'shot--cell shot--popup', { title: `${where} · ${slotLabel(p)} · popup (${POPUP_WORD[c.popup_kind] || 'popup'}, saved before it was closed)` })}</div>`
                  : '';
                if (c.popup) popupXp = false;
                return `<td><div class="cap"${c.note ? ` title="${esc(c.note)}"` : ''}>${shot(run, c.screenshot, '', 'shot--cell', { title: `${where} · ${slotLabel(p)} page` })}${popupTile}${c.dismissed ? `<span class="small muted cap__note">${esc(c.dismissed)}</span>` : ''}<span class="cap__ok">${statusIcon('done', { size: 'xs', label: false })}</span></div></td>`;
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
/**
 * One idea. Folded (the default) it shows what you decide on: rank, title, page and type, how common, the score, whether
 * it is pre-selected or blocked, and one evidence crop. Details opens the description, the other crops, how the score adds
 * up and what earlier runs or research say. `where` keeps DOM ids apart when the same card is on the page and in the panel.
 */
export function patternRow(run, p, { selectable = false, checked = false, explain = false, preselected = false, where = '' } = {}) {
  const picked = run.approvals.patterns?.approved && run.approvals.patterns.items.includes(p.id);
  const ev = p.evidence.filter((x) => x.crop);
  const blocked = p.needs_facts;
  const control = selectable
    ? `<label class="pick${blocked ? ' is-disabled' : ''}"><input type="checkbox" name="items" value="${esc(p.id)}" data-gate-item="patterns"${attr('checked', checked && !blocked)}${attr('disabled', blocked)}><span class="sr-only">Pick ${esc(p.title)}</span></label>`
    : '';
  // "Niche" is the default origin, so only the two that tell you something get a chip.
  const origin = p.origin && p.origin !== 'niche' ? ORIGIN_COPY[p.origin] : null;
  const hist = p.history && p.history.outcome && p.history.outcome !== 'new' ? p.history : null;
  const findings = (p.research || []).map((id) => ({ id, f: run.research?.findings?.find((x) => x.id === id) }));
  const score = patternScoreBreakdown(p, { research: run.research }).score;
  const evShot = (x) => {
    const h = host((run.competitors?.sites || []).find((s) => s.id === x.site)?.url || x.site);
    return shot(run, x.crop, esc(h), 'shot--ev', { title: `${h} · ${PAGE_NAMES[x.page] || x.page} page · evidence for “${p.title}”` });
  };
  const needs = /review|rating/i.test(`${p.title} ${p.facts_note}`) ? 'Needs real reviews' : 'Needs real shop facts';
  const more = `
      <p class="pattern__desc">${esc(p.description)}</p>
      ${blocked ? `<p class="pattern__facts">${statusIcon('warn', { size: 'xs', label: false })}<span><b>${needs}.</b> We won’t invent them. ${esc(p.facts_note || '')}</span></p>` : ''}
      ${hist ? `<p class="pattern__seen">${chip(`Seen before: ${OUTCOME_COPY[hist.outcome]?.label || hist.outcome}`, OUTCOME_COPY[hist.outcome]?.tone || 'neutral', ' data-seen-before')}<span>${esc(String(hist.note || '').replace(/\s*\(best lab score [0-9.]+\)/g, ''))}</span></p>` : ''}
      ${
        findings.length
          ? `<p class="pattern__research"><span class="metric__label">Backed by research</span>${findings
              .map(({ id, f }) => `<a class="rlink" href="/runs/${encodeURIComponent(run.run_id)}/research#finding-${esc(id)}" data-nav title="${esc(f?.claim || '')}"><b>${esc(id)}</b>${f ? `<span>${esc(f.practice)}</span>${strengthChip(f.strength)}` : ''}</a>`)
              .join('')}</p>`
          : ''
      }
      ${ev.length > 1 ? `<div class="pattern__ev" aria-label="More evidence">${ev.slice(1).map(evShot).join('')}</div>` : ''}`;
  return `<article class="pattern${blocked ? ' is-blocked' : ''}${checked ? ' is-checked' : ''}${selectable ? ' pattern--pick' : ''}" data-key="${esc(p.id)}" id="${where ? `${where}-` : ''}pattern-${esc(p.id)}">
    ${control}
    <div class="pattern__rank" title="Rank">${p.rank}</div>
    <div class="pattern__main">
      <div class="pattern__title"><h3 class="h4">${esc(p.title)}</h3>
        ${chip(PAGE_NAMES[p.page] || p.page, 'neutral')}${chip(TYPE_NAMES[p.type] || p.type, 'neutral')}
        ${origin ? chip(origin.label, origin.tone, ` title="${esc(origin.title)}"`) : ''}
        ${p.we_have ? `<span class="tag tag--done">${ICONS.check}You have it</span>` : ''}
        ${picked ? `<span class="tag tag--people">${ICONS.person}Picked</span>` : ''}
      </div>
      <div class="pattern__sum">
        <span class="metric">${explain ? xp('pattern-metrics') : ''}<span class="metric__label">How common</span><span class="meter"><span class="meter__bar"><i style="width:${Math.round(p.frequency * 100)}%"></i></span><span>${pct(p.frequency)} of shops</span></span></span>
        <span class="metric pattern__score" data-pattern-total="${esc(p.id)}"${explain ? ' data-xp-host' : ''}><span class="metric__label">Score${explain ? xp('pattern-score') : ''}</span><span class="pattern__scorev"><b>${score.toFixed(2)}</b>${patternScoreTip(run, p, where)}</span></span>
        ${preselected ? `<span class="stg-score__pre" data-preselected>${ICONS.agent}Pre-selected: top 3 by score</span>` : ''}
        ${blocked ? `<span class="pattern__needs" data-needs-facts>${statusIcon('warn', { size: 'xs', label: false })}${needs}</span>` : ''}
      </div>
    </div>
    <div class="pattern__side">${ev[0] ? evShot(ev[0]) : ''}</div>
    <div class="pattern__more">${more}</div>
  </article>`;
}

/** The ideas the patterns approval starts with ticked: the top 3 by rank that can be built (no missing facts, not already there). */
export function preselectedIds(run) {
  return [...(run.patterns?.patterns || [])]
    .sort((a, b) => a.rank - b.rank)
    .filter((p) => !p.needs_facts && !p.we_have)
    .slice(0, 3)
    .map((p) => p.id);
}

export function renderPatterns(run, ui) {
  const pats = run.patterns?.patterns || [];
  if (!pats.length) return viewHead('Patterns', 'What competitors do that your shop does not.') + emptyStage(run, 'patterns', { running: 'Comparing their pages with yours…', idle: 'Patterns appear after the captures.' });
  const sorted = [...pats].sort((x, y) => x.rank - y.rank);
  const shown = ui.patternsAll ? sorted : sorted.slice(0, 8);
  const present = run.patterns.self_audit?.present_types || [];
  const pre = new Set(preselectedIds(run));
  return `<section class="view">
    ${viewHead('Patterns', `The agent found <b>${pats.length} ${pats.length === 1 ? 'idea' : 'ideas'}</b> your competitors use and your shop doesn’t. They’re ranked by how common, how visible and how easy to build they are.`, '', 'patterns')}
    ${present.length ? `<div class="note">${statusIcon('done', { size: 'sm' })}<span>Your shop already has: ${present.map((t) => esc(TYPE_NAMES[t] || t)).join(', ')}.</span></div>` : ''}
    <div class="card patterns" data-gallery="patterns">${shown.map((p, i) => patternRow(run, p, { explain: i === 0, preselected: !run.approvals.patterns && pre.has(p.id) })).join('')}</div>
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

/**
 * One row per build attempt. Folded: attempt, time, model (teal when the agent escalated), cost and which checks failed.
 * Details: the check chips with their messages, the escalation decision and what the builder said.
 */
function attemptsTimeline(run, v) {
  const ctx = reasonCtx(run, v.variant_id);
  return `<ol class="attempts">${v.attempts
    .map((a, i) => {
      const prev = v.attempts[i - 1];
      const bad = Object.entries(a.checks || {}).filter(([, c]) => c && c.pass === false).map(([k]) => k);
      // Verified below the design bar: only the design check "failed", with the builder's "Below the design bar:" text.
      const belowBar = !a.error && bad.length === 1 && bad[0] === 'design' && /^below the design bar/i.test(a.checks.design.detail || '');
      const failed = !belowBar && (a.error || bad.length);
      const why = attemptReason(a, ctx);
      const escalated = prev && prev.model && a.model && prev.model !== a.model;
      const key = `attempt:${run.run_id}:${v.variant_id || ''}:${v.revision ?? 0}:${a.n}`;
      const more = `${escalated ? `<p class="callout callout--agent"><b>Agent decision:</b> attempt ${prev.n} failed a check, so the builder retried on a stronger model, ${esc(modelName(a.model))}, with the failure as feedback.</p>` : ''}
          ${checkChips(a.checks, { detail: true })}
          ${a.error && !bad.length ? `<p class="check-fail">${esc(a.error)}</p>` : ''}
          ${a.agent_said ? `<p class="attempt__said"><span class="muted">Builder said:</span> ${esc(a.agent_said)}</p>` : ''}`;
      return `<li class="attempt${failed ? ' is-failed' : ''}" data-key="a${a.n}">
        ${statusIcon(failed ? 'failed' : belowBar ? 'warn' : 'done', { size: 'sm' })}
        <div class="attempt__body">
          <div class="attempt__head"><b>Attempt ${a.n}</b><span class="muted">${esc(clock(a.started_at))}</span>${a.model ? `<span class="tag ${escalated ? 'tag--agent' : ''}">${ICONS.agent}${esc(modelName(a.model))}</span>` : ''}${a.cost_usd != null ? `<span class="muted">${money(a.cost_usd)}</span>` : ''}
            <span class="attempt__sum${failed ? ' is-failed' : belowBar ? ' is-warn' : ''}"${why?.raw ? ` title="${esc(why.raw)}"` : ''}>${why ? esc(why.text) : 'All checks passed'}</span>
            ${foldButton(key, { name: `attempt ${a.n}` })}</div>
          ${foldBody(key, more, { cls: 'attempt__more' })}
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
        return `<li><div class="rounds__row"><b>Round ${x.revision + 1}</b><span class="prob-inline">${esc(labScore(x).text)}</span>${chip(DECISION_COPY[x.decision]?.label || x.decision, DECISION_COPY[x.decision]?.tone)}</div>
          ${objections.length ? `<div class="rounds__obj"><p class="muted small">Shopper objections the builder fixed next:</p><ul>${objections.map((o) => `<li>${esc(o)}</li>`).join('')}</ul></div>` : ''}</li>`;
      })
      .join('')}</ol>
  </div>`;
}

/**
 * The Lab column: what shoppers did, in words, and the decision ("Shoppers: slightly prefer it · Promote"). The numbers
 * (picks, rating, browsing, overall) are in the tooltip. Results scored before the honest verdict say "older scoring", quietly.
 */
function labCell(lr, d) {
  const words = shoppersWords(lr);
  const dc = DECISION_COPY[d];
  return `<span class="stg-lab-cell" data-labscore title="${esc(numbersLine(lr))}">${words ? `<span class="stg-lab-cell__words">${esc(words)}</span>` : '<span class="muted small">Older scoring</span>'}<span class="stg-lab-cell__chips">${chip(dc?.label || d, dc?.tone)}${flagChips(lr.flags)}</span></span>`;
}

/** The line under a variant's name in the table: its phase, and for one that couldn't be built why, in plain words. */
function rowSub(run, x, label) {
  const round = x.revision ? `, round ${x.revision + 1}` : '';
  if (x.phase === 'failed' || x.phase === 'blocked') {
    const why = variantReason(run, x.variant_id);
    return `<div class="muted small stg-why" title="${esc(why.raw || why.text)}">${esc(label)}${round} · ${esc(why.text)}</div>`;
  }
  return `<div class="muted small">${esc(label)}${round}</div>${belowDesignBar(run.variants[x.variant_id]) ? belowBarChip(run, x.variant_id) : ''}`;
}
/** Amber chip for a variant that was verified below the design bar (still selectable at go-live). */
export function belowBarChip(run, vid) {
  const v = run.variants?.[vid];
  return belowDesignBar(v) ? chip('Below design bar', 'warn', ` title="${esc(v.checks.design.detail || '')}" data-below-bar="${esc(vid)}"`) : '';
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
    ${viewHead('Variants', 'Each idea you picked, built into your shop behind a feature flag and checked before shoppers see it; a failed check makes the builder try again.', '', 'variants')}
    <div class="card table-card">
      <table class="table variants-table">
        <thead><tr><th>Variant</th><th>Checks</th><th>Attempts</th><th>Lab${xp('labscore')}</th><th class="num">Cost</th></tr></thead>
        <tbody>${ph
          .map((x) => {
            const vv = run.variants[x.variant_id];
            const lr = run.lab.results[x.variant_id];
            const [st, label] = phaseLabel(x.phase);
            const models = [...new Set((vv?.attempts || []).map((a) => a.model).filter(Boolean))];
            return `<tr data-key="${esc(x.variant_id)}" class="row-select${x.variant_id === sel ? ' is-selected' : ''}" data-action="select-variant" data-variant="${esc(x.variant_id)}" tabindex="0">
              <td><div class="row-title">${statusIcon(st, { size: 'sm' })}<div class="stg-vname"><div class="cell-title">${esc(x.title)}</div>${rowSub(run, x, label)}</div></div></td>
              <td>${vv ? checkChips(vv.checks) : '<span class="muted small">Waiting</span>'}</td>
              <td>${vv ? `${vv.attempts.length}${models.length > 1 ? ` <span class="tag tag--agent" title="${esc(models.map(modelName).join(' then '))}">escalated</span>` : ''}` : '–'}</td>
              <td>${lr ? labCell(lr, x.decision || lr.decision) : x.phase === 'voting' ? `<span class="muted small">Voting…</span>` : '–'}</td>
              <td class="num">${vv ? money(vv.cost_usd) : '–'}</td>
            </tr>`;
          })
          .join('')}</tbody>
      </table>
    </div>
    <div class="variant-detail block" data-key="detail-${esc(sel)}" data-gallery="variant">
      <div class="card">
        <div class="card__head card__head--wrap">
          <div><h3 class="h3">${esc(p.title)}</h3><p class="muted small">Flag ${esc(sel)} on the ${esc((PAGE_NAMES[page] || page).toLowerCase())} page${v ? `, round ${rev + 1}` : ''}</p>${belowDesignBar(v) ? `<p class="stg-chips">${belowBarChip(run, sel)}${xp('below-bar')}</p>` : ''}</div>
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

/**
 * Why a variant couldn't be built (or was verified below the design bar), in plain words. The builder's own text is
 * under Details, never the headline. A blocked idea also keeps its facts note: it says which facts are missing.
 */
function whyNote(run, sel, p, v, pattern, rev) {
  const blocked = p.phase === 'blocked' || v?.status === 'blocked_needs_facts';
  // A revise round that couldn't be built: the earlier round is back, and the owner decides at go-live.
  const kept = keptRound(run, sel);
  if (kept && kept.kept === v?.revision && v?.status === 'verified') {
    const why = kept.failure ? plainReason(kept.failure, reasonCtx(run, sel)) : null;
    return `<div class="note note--people" data-kept="${esc(sel)}">${ICONS.person}<span><b>Round ${kept.failed + 1} couldn’t be built${why ? ` (${esc(why.text.charAt(0).toLowerCase() + why.text.slice(1))})` : ''}, so round ${kept.kept + 1} is kept — you decide at go-live.</b>${xp('variant-why')}</span></div>`;
  }
  if (belowDesignBar(v)) {
    const d = v.checks.design.detail || '';
    const m = d.match(/(\d+(?:\.\d+)?)\s*\/\s*10/);
    return `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span><b>Below the design bar${m ? ` (${esc(m[1])}/10)` : ''}.</b> It passed every other check, so shoppers scored it and you can still send it live.</span></div>`;
  }
  if (!blocked && p.phase !== 'failed' && !v?.failure_reason) return '';
  const why = variantReason(run, sel);
  const raw = [why.raw, blocked && pattern?.facts_note && pattern.facts_note !== why.raw ? pattern.facts_note : ''].filter(Boolean);
  const key = `why:${run.run_id}:${sel}:${rev}`;
  const n = v?.attempts?.length || 0;
  const sub = blocked
    ? 'Only facts in your shop’s facts file may be stated, so the agent did not build it.'
    : `The builder tried ${n} ${n === 1 ? 'time' : 'times'}${n ? '; each attempt is listed under Build attempts' : ''}. It stays out of the live test.`;
  return `<div class="note note--${blocked ? 'warn' : 'fail'} stg-why-note" data-why="${esc(sel)}">${statusIcon(blocked ? 'warn' : 'failed', { size: 'sm' })}<span class="stg-why-note__text"><b>${blocked ? 'Not built' : 'Couldn’t be built'}: ${esc(why.text)}.</b>${xp('variant-why')} <span class="muted">${sub}</span></span>${raw.length ? foldButton(key, { name: 'what the check said', text: 'Details' }) : ''}</div>
    ${raw.length ? foldBody(key, raw.map((r) => `<p class="check-fail">${esc(r)}</p>`).join(''), { cls: 'stg-why-raw' }) : ''}`;
}

function variantOverview(run, sel, p, v, pattern, page, rev) {
  const name = p.title;
  const pg = PAGE_NAMES[page] || page;
  // A variant that couldn't be built has no final screenshots: show what its last attempt looked like (the checks'
  // own screenshots), so "See what happened" shows it, e.g. the shop's bar on top of the new part.
  const last = v?.status === 'failed' ? v.attempts?.at(-1) : null;
  const lastShot = (k) => (last?.checks?.[k]?.artifact && hasFile(run, last.checks[k].artifact) ? last.checks[k].artifact : null);
  const after = last ? lastShot('visibility') : variantShot(run, sel, rev, page);
  const phone = last ? lastShot('mobile') : v?.screenshots?.[`${page}-mobile`];
  const afterWord = last ? `Last attempt (${last.n})` : 'After';
  return `${pattern ? `<p class="body-copy">${esc(pattern.description)}</p>` : ''}
    ${whyNote(run, sel, p, v, pattern, rev)}
    ${
      v && v.status !== 'blocked_needs_facts'
        ? `<div class="compare">
            ${shot(run, controlShot(run, page), `${ICONS.desktop}<span>Before</span>`, '', { lazy: false, title: `Current shop · ${pg} page · desktop` })}
            ${shot(run, after, `${ICONS.desktop}<span>${esc(afterWord)}</span>`, '', { lazy: false, title: `${name} · round ${rev + 1}${last ? ` · attempt ${last.n}` : ''} · ${pg} page · desktop` })}
            ${phone ? shot(run, phone, `${ICONS.phone}<span>On a phone</span>`, 'shot--phone', { lazy: false, title: `${name} · round ${rev + 1}${last ? ` · attempt ${last.n}` : ''} · ${pg} page · phone` }) : ''}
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
      <button type="button" class="btn btn--quiet btn--sm${st?.loading ? ' is-busy' : ''}" data-action="code-reload"${st?.loading ? ' disabled' : ''}>${st?.loading ? 'Reloading…' : 'Reload'}</button></p>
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
