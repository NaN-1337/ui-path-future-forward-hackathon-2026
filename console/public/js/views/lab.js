// The lab: synthetic shoppers compare screenshots of the current shop and a variant. One tile per shopper.
// Two clearly separate parts: the fairness check (calibration: the same page twice) and the variant results (one tab each).
// Lab v3 result card (agent/lab/verdict.js): the big number is the effect (rating gain out of 10), then picks, confidence,
// warnings (flags) and the decision with its reasons. Results scored before v3 have no confidence/flags/reasons: the card then
// shows what it can derive honestly (effect from mean_diff, ratings from the votes file) and says the confidence was not computed.
import { esc } from '../dom.js';
import { statusIcon, chip, prob, money, DECISION_COPY, ICONS, PAGE_NAMES, modelName, confidenceLevel, dateTime } from '../ui.js';
import { viewHead, shot, controlShot, variantShot, hasFile } from './stages.js';
import { xp } from '../explain.js';

const PICK = {
  variant: { cls: 'variant', label: 'New version' },
  control: { cls: 'control', label: 'Current shop' },
  neither: { cls: 'neither', label: 'No preference' },
};
const AA_PICK = {
  variant: { cls: 'variant', label: 'Picked the copy' },
  control: { cls: 'control', label: 'Picked the original' },
  neither: { cls: 'neither', label: 'No difference' },
};
/** Warning text per flag (verdict.js FLAG_ORDER). */
const FLAG_COPY = {
  stale_panel: () => 'These shoppers were built for another shop — rescore with this shop’s own panel',
  low_relevance: () => 'Shoppers find neither page relevant — check the shopper panel',
  few_valid_votes: (r) => `Few usable votes (${r.persona_count} of ${r.persona_count + (r.invalid_votes || 0)}) — read the result loosely`,
  families_disagree: () => 'The AI model families disagree on the direction',
  majority_no_difference: (r) => `Most shoppers (${r.picks?.neither ?? '?'} of ${r.persona_count}) saw no real difference`,
  small_effect: (r, v) => `Small difference: ${fmtPts(v.effect)} out of 10 (at least +${v.minEffect} needed to promote)`,
};
const LAB_CSS = `
.view--lab .lab-kicker{margin:0 0 4px;font-size:11.5px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:var(--ink-muted)}
.view--lab .aa--calib{background:var(--bg-subtle);border:1px dashed var(--neutral-3,var(--line));box-shadow:none}
.view--lab .aa--calib.aa--warn{border-left:3px solid var(--warn-mark)}
.view--lab .aa--calib .ptile--neither{background:var(--bright-white);box-shadow:inset 0 0 0 1.5px var(--neutral-3,var(--line));color:var(--ink-muted)}
.view--lab .aa__grid .pgrid{grid-template-columns:repeat(10,minmax(0,22px));gap:4px}
.view--lab .aa__grid .ptile{font-size:8.5px}
.view--lab .lab-variants{margin-top:32px}
.view--lab .lab-variants__head{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px}
.view--lab .lab-variants__head p{margin:0}
.view--lab .lab-variants .tabs{margin-top:10px;border-bottom:2px solid var(--test)}
.view--lab .lab-variants .tab{border-top:3px solid transparent}
.view--lab .lab-variants .tab.is-active{box-shadow:none;border-top-color:var(--test);background:var(--bright-white)}
.view--lab .tab__kicker{font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--test-ink,var(--test))}
.view--lab .tab__eff{font-weight:700;font-variant-numeric:tabular-nums}
.view--lab .tab__warn{white-space:nowrap}
.view--lab .lab-result__head{margin:0 0 18px;padding-bottom:14px;border-bottom:1px solid var(--line)}
.view--lab .lab-result__head .h2{margin:0}
.view--lab .lab-result__head p.muted{margin:4px 0 0}
.view--lab .lab-verdict{grid-template-columns:minmax(210px,270px) minmax(0,1fr);gap:14px 28px;margin-top:20px}
.view--lab .lab-verdict__words > p:first-of-type{font-size:inherit;font-weight:inherit}
.view--lab .bignum small{font-size:20px;letter-spacing:0;color:var(--ink-muted);margin-left:2px}
.view--lab .bignum__label{max-width:20ch}
.view--lab .lab-ratings{margin:10px 0 0;font-size:13px;color:var(--ink-muted)}
.view--lab .lab-ratings b{color:var(--ink)}
.view--lab .lab-facts{margin:12px 0 0;padding:0;list-style:none;display:grid;gap:4px;font-size:13.5px}
.view--lab .lab-conf{margin:0;font-size:15px}
.view--lab .lab-facts b{font-variant-numeric:tabular-nums}
.view--lab .lab-flags{margin:12px 0 0;padding:0;list-style:none;display:grid;gap:6px}
.view--lab .lab-flags li{display:flex;gap:8px;align-items:flex-start;padding:7px 10px;border-left:3px solid var(--warn-mark);background:var(--warn-tint);color:var(--warn-ink);font-size:13px;font-weight:600}
.view--lab .lab-flags .ic{flex:none;margin-top:1px}
.view--lab .lab-decision{margin-top:14px}
.view--lab .lab-decision__head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-weight:700;font-size:14px}
.view--lab .lab-reasons{margin:6px 0 0;padding-left:18px;font-size:13.5px;line-height:1.45}
.view--lab .lab-reasons li+li{margin-top:3px}
.view--lab .lab-seven{margin:14px 0 0;padding:7px 10px;border-left:3px solid var(--agent);background:var(--agent-tint);font-size:12.5px;font-weight:400}
.view--lab .lab-meta{margin:8px 0 0}
.view--lab .panel-card{margin-bottom:24px}
.view--lab .panel-card__head{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;margin-bottom:12px}
.view--lab .panel-card__head .h3{margin:0}
.view--lab .panel-card__meta{margin:0;font-size:13px;color:var(--ink-muted)}
.view--lab .segs{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px}
.view--lab .seg-item{padding:10px 12px;background:var(--bg-subtle)}
.view--lab .seg-item__name{display:flex;justify-content:space-between;gap:8px;margin:0 0 4px;font-weight:700;font-size:13.5px}
.view--lab .seg-item__n{font-variant-numeric:tabular-nums;color:var(--ink-muted);font-weight:600;white-space:nowrap}
.view--lab .seg-item__desc{margin:0;font-size:12.5px;line-height:1.45;color:var(--ink-muted);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.view--lab .panel-card__inputs{margin-top:10px;font-size:13px}
.view--lab .panel-card__inputs ul{margin:6px 0 0;padding-left:18px;color:var(--ink-muted)}
.view--lab .lab-meter{position:relative;height:8px;margin:8px 0 2px;background:linear-gradient(90deg,var(--fail-tint) 0 var(--d),var(--bg-subtle) var(--d) var(--p),var(--ok-tint) var(--p) 100%);box-shadow:inset 0 0 0 1px var(--line)}
.view--lab .lab-meter i{position:absolute;top:-4px;width:3px;height:16px;margin-left:-1px;background:var(--ink)}
.view--lab .lab-meter__ticks{display:flex;justify-content:space-between;font-size:11px;color:var(--ink-muted)}
@media (max-width:760px){.view--lab .aa__grid .pgrid{grid-template-columns:repeat(10,minmax(0,1fr))}.view--lab .lab-verdict{grid-template-columns:minmax(0,1fr)}}
`;

export const votesPath = (r, vid, rev) => r?.votes_file || `lab/votes/${vid}-r${rev}.jsonl`;
const initials = (name = '') =>
  name
    .replace(/\./g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
const pageWord = (page) => (PAGE_NAMES[page] || page || 'page').toLowerCase();
const r2 = (x) => Math.round(x * 100) / 100;
/** +0.65 / −1.0: up to two decimals, the same as the decision reasons. */
const fmtPts = (x) => {
  if (x == null || !Number.isFinite(x)) return '–';
  const a = r2(Math.abs(x));
  return `${x > 0 ? '+' : x < 0 ? '−' : ''}${Number.isInteger(a) ? a.toFixed(1) : String(a)}`;
};
/** 1.65, 4.3, 1.0: ratings out of 10, same precision as the effect. */
const fmtRating = (x) => { const a = r2(x); return Number.isInteger(a) ? a.toFixed(1) : String(a); };
/** One decimal for the big number. */
const fmtBig = (x) => (x == null || !Number.isFinite(x) ? '–' : `${x > 0.049 ? '+' : x < -0.049 ? '−' : ''}${Math.abs(x).toFixed(1)}`);

/** Confidence word (ui.js, shared with every view that prints a lab score). */
export { confidenceLevel };

/**
 * Lab v3 numbers for one result, with honest fallbacks for results scored before v3:
 * effect from mean_diff, mean ratings from the loaded votes, no confidence (never the old probability).
 */
export function labNumbers(r, votes) {
  const valid = (votes || []).filter((v) => v.valid !== false && Number.isFinite(Number(v.rating_control)));
  const ratings = r.mean_ratings || (valid.length ? { control: r2(valid.reduce((a, v) => a + Number(v.rating_control), 0) / valid.length), variant: r2(valid.reduce((a, v) => a + Number(v.rating_variant), 0) / valid.length) } : null);
  const v3 = r.confidence != null;
  const browsed = v3 && r.combined_probability != null && Math.abs(r.combined_probability - r.confidence) > 1e-9;
  return {
    v3,
    effect: r.effect_points ?? (Number.isFinite(r.mean_diff) ? r2(r.mean_diff * 10) : null),
    ratings,
    confidence: v3 ? r.confidence : null,
    decisionInput: v3 ? (r.combined_probability ?? r.confidence) : null,
    browsed,
    flags: r.flags || [],
    reasons: r.decision_reasons || [],
    minEffect: r.thresholds?.min_effect ?? 0.5,
  };
}

/**
 * The decision to show. The runner's logged decision wins (it turns revise into ask once the revise budget is spent), unless
 * the result was re-scored since (agent/lab/rescore.js): then the result's own decision is shown and the earlier one is named.
 */
export function shownDecision(logged, r) {
  if (!r) return { shown: logged, earlier: null };
  if (!logged || logged === r.decision || (r.decision === 'revise' && logged === 'ask')) return { shown: logged || r.decision, earlier: null };
  return { shown: r.decision, earlier: logged };
}
const decisionLabel = (d) => DECISION_COPY[d]?.label || d;

/** Rows to draw: real votes joined with personas, or anonymous tiles from the pick counts. */
function tiles(result, votes, personas) {
  const byId = Object.fromEntries((personas?.personas || []).map((p) => [p.id, p]));
  if (votes?.length) {
    return votes.map((v) => ({
      id: v.persona_id,
      pick: v.valid === false ? 'invalid' : v.pick,
      persona: byId[v.persona_id] || null,
      vote: v,
    }));
  }
  const p = result?.picks;
  if (!p) return Array.from({ length: result?.persona_count || 0 }, (_, i) => ({ id: `t${i}`, pick: 'unknown' }));
  return [
    ...Array.from({ length: p.variant || 0 }, (_, i) => ({ id: `v${i}`, pick: 'variant' })),
    ...Array.from({ length: p.neither || 0 }, (_, i) => ({ id: `n${i}`, pick: 'neither' })),
    ...Array.from({ length: p.control || 0 }, (_, i) => ({ id: `c${i}`, pick: 'control' })),
  ];
}
const ORDER = { variant: 0, neither: 1, control: 2, invalid: 3, unknown: 4 };
const sortTiles = (t) => [...t].sort((a, b) => ORDER[a.pick] - ORDER[b.pick] || String(a.id).localeCompare(String(b.id)));

function grid(list, { selected, interactive = true, small = false, names = PICK, big = false, labels = true } = {}) {
  return `<div class="pgrid${small ? ' pgrid--sm' : ''}${list.length > 40 ? ' pgrid--dense' : ''}${big ? ' pgrid--big' : ''}" role="list">${list
    .map((t) => {
      const name = t.persona ? `${t.persona.name}, ${t.persona.age}` : 'Shopper';
      const label = `${name}: ${names[t.pick]?.label || (t.pick === 'invalid' ? 'invalid answer' : 'no vote')}`;
      const body = t.persona && labels && !small && list.length <= 40 ? esc(initials(t.persona.name)) : '';
      return interactive && t.persona
        ? `<button type="button" role="listitem" class="ptile ptile--${t.pick}${t.id === selected ? ' is-selected' : ''}" data-key="${esc(t.id)}" data-action="select-persona" data-persona="${esc(t.id)}" title="${esc(label)}" aria-label="${esc(label)}" aria-pressed="${t.id === selected}">${body}</button>`
        : `<span role="listitem" class="ptile ptile--${t.pick}" data-key="${esc(t.id)}" title="${esc(label)}">${body}</span>`;
    })
    .join('')}</div>`;
}

function legend(result, names = PICK) {
  const p = result?.picks || {};
  return `<div class="legend">${['variant', 'control', 'neither']
    .map((k) => `<span><i class="ptile ptile--${k} ptile--key"></i>${esc(names[k].label)} <b>${p[k] ?? 0}</b></span>`)
    .join('')}${result?.invalid_votes ? `<span><i class="ptile ptile--invalid ptile--key"></i>Invalid <b>${result.invalid_votes}</b></span>` : ''}</div>`;
}

/** "For this variant, 8 of 20 shoppers picked the new version." Never mixed up with the fairness check above it. */
export function headlineFor(r) {
  const p = r.picks;
  const n = r.persona_count + (r.invalid_votes || 0);
  if (!p) return `For this variant, ${r.persona_count} shoppers compared the two pages.`;
  if (p.variant >= p.control && p.variant >= p.neither) return `For this variant, ${p.variant} of ${n} shoppers picked the new version.`;
  if (p.control > p.variant && p.control >= p.neither) return `For this variant, ${p.control} of ${n} shoppers preferred your current shop.`;
  return `For this variant, ${p.neither} of ${n} shoppers saw no real difference.`;
}

function meter(c, t) {
  const pos = (x) => `${(Math.max(0, Math.min(1, x)) * 100).toFixed(1)}%`;
  return `<div class="lab-meter" style="--d:${pos(t.drop)};--p:${pos(t.promote)}" role="img" aria-label="Confidence ${prob(c)} on a scale from 0 (shoppers prefer your shop) to 1 (shoppers prefer the new version); drop at ${t.drop}, promotion possible from ${t.promote}."><i style="left:${pos(c)}"></i></div>
    <div class="lab-meter__ticks"><span>0 · your shop</span><span>0.50</span><span>1 · new version</span></div>`;
}

function personaCard(t, names = PICK) {
  if (!t) return `<div class="persona persona--empty"><p class="muted">Pick a shopper to read why they chose.</p></div>`;
  const p = t.persona || {};
  const v = t.vote || {};
  const bar = (label, val) =>
    `<div class="rating"><span class="rating__label">${esc(label)}</span><span class="rating__bar"><i style="width:${(Number(val) || 0) * 10}%"></i></span><b>${val ?? '–'}/10</b></div>`;
  return `<div class="persona" data-key="persona-${esc(t.id)}">
    <div class="persona__head"><span class="ptile ptile--${t.pick} ptile--avatar">${esc(initials(p.name))}</span>
      <div><p class="persona__name">${esc(p.name || t.id)}${p.age ? `, ${p.age}` : ''}</p><p class="muted small">${esc([p.occupation, p.city].filter(Boolean).join(', '))}</p></div></div>
    <div class="persona__tags">${p.segmentLabel ? chip(p.segmentLabel, 'neutral') : ''}${p.readiness ? chip(p.readiness.replace(/_/g, ' '), 'neutral') : ''}${p.price_sensitivity ? chip(`price sensitivity ${p.price_sensitivity}`, 'neutral') : ''}</div>
    ${v.rating_control != null ? bar(names.control.label, v.rating_control) + bar(names.variant.label, v.rating_variant) : ''}
    <p class="persona__pick">Picked: <b>${esc(names[t.pick]?.label || t.pick)}</b>${v.model ? ` <span class="muted small">· answered by ${esc(modelName(v.model))}</span>` : ''}</p>
    ${v.reason ? `<blockquote class="quote">${esc(v.reason)}</blockquote>` : ''}
  </div>`;
}

function reasons(r) {
  const list = (items) => (items?.length ? `<ul class="reasons">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted small">None given.</p>');
  return `<div class="grid-2">
    <div class="reason-col reason-col--for"><h4 class="h5">Why shoppers liked it</h4>${list(r.top_reasons?.for)}</div>
    <div class="reason-col reason-col--against"><h4 class="h5">What held them back</h4>${list(r.top_reasons?.against)}</div>
  </div>`;
}

function votingState(n, text) {
  return `<div class="voting">
    <div class="pgrid pgrid--voting" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<span class="ptile ptile--pending" style="--i:${i}"></span>`).join('')}</div>
    <div class="loader-row">${statusIcon('running')}<span><b>Shoppers are voting…</b> ${esc(text)}</span></div>
  </div>`;
}

const flagList = (r, v, keys = v.flags) =>
  keys.length ? `<ul class="lab-flags" aria-label="Warnings">${keys.map((f) => `<li data-flag="${esc(f)}">${ICONS.bang}<span>${esc(FLAG_COPY[f]?.(r, v) || f.replace(/_/g, ' '))}</span></li>`).join('')}</ul>` : '';

/** "Who judged this run": the run's shopper panel (lab/personas/pool.json), its groups and what it was built from. */
function panelCard(run, S) {
  const p = S.personas?.[run.run_id];
  const head = (meta) => `<div class="panel-card__head"><h3 class="h3">Who judged this run${xp('shopper-panel')}</h3>${meta ? `<p class="panel-card__meta">${meta}</p>` : ''}</div>`;
  if (!p || (p.loading && !p.segments?.length)) return `<div class="card panel-card" data-key="lab-panel">${head('')}<div class="loader-row">${statusIcon('running', { size: 'sm' })}<span>Reading the shopper panel…</span></div></div>`;
  const segs = p.segments || [];
  const fallback = p.source !== 'run';
  const made = fallback
    ? 'the lab’s fixed pool (scored before panels were built per shop)'
    : p.reused
      ? `reused${p.reused_from?.generated_at ? ` from ${esc(dateTime(p.reused_from.generated_at))}` : ''}: same inputs, no new calls`
      : `generated${p.model ? ` by ${esc(modelName(p.model))}` : ''}${p.cost_usd ? ` for ${esc(money(p.cost_usd))}` : ''}`;
  const meta = `${p.count || p.personas?.length || 0} shoppers${p.shop_name || p.shop_id ? ` for <b>${esc(p.shop_name || p.shop_id)}</b>` : ''} in ${segs.length} ${segs.length === 1 ? 'group' : 'groups'} · ${made}`;
  return `<div class="card panel-card" data-key="lab-panel" data-panel-source="${esc(p.source || '')}" data-xp-host>
    ${head(meta)}
    ${segs.length ? `<ul class="segs" aria-label="Shopper groups">${segs
      .map((g) => `<li class="seg-item" data-segment="${esc(g.id)}"><p class="seg-item__name"><span>${esc(g.label)}</span>${g.personas ? `<span class="seg-item__n">${g.personas} ${g.personas === 1 ? 'shopper' : 'shoppers'}</span>` : ''}</p>${g.description && g.description !== g.label ? `<p class="seg-item__desc" title="${esc(g.description)}">${esc(g.description)}</p>` : ''}</li>`)
      .join('')}</ul>` : '<p class="muted small">No shopper groups recorded.</p>'}
    ${p.inputs?.length ? `<details class="panel-card__inputs"><summary>Built from ${p.inputs.length} ${p.inputs.length === 1 ? 'input' : 'inputs'}</summary><ul>${p.inputs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
  </div>`;
}

function aaCard(run, S) {
  const aa = run.lab.aa;
  const n = run.brief.options?.persona_count || 20;
  const title = `Fairness check · identical pages`;
  const kicker = `<p class="lab-kicker">Calibration · not a variant result</p>`;
  if (!aa) {
    const busy = run.stages.find((s) => s.key === 'lab')?.state === 'running';
    return `<div class="card aa aa--calib">
      <div class="aa__text">${kicker}<h3 class="h3">${title}${xp('aa')}</h3><p>Before any variant, the shoppers see your current page twice. A fair panel sees no difference.</p></div>
      ${busy ? votingState(n, `${n} shoppers are looking at two copies of the same page.`) : '<p class="muted">Runs right after you pick the ideas to build.</p>'}
    </div>`;
  }
  const v = labNumbers(aa, null);
  const c = v.v3 ? v.decisionInput : aa.probability;
  const ok = aa.aa_ok ?? (c >= 0.35 && c <= 0.65);
  const path = votesPath(aa, 'aa', 0);
  const votes = S.votes[path]?.rows;
  const total = aa.persona_count + (aa.invalid_votes || 0);
  const p = aa.picks || {};
  const counts = p.neither === aa.persona_count ? `All ${aa.persona_count} saw no difference` : `${p.neither ?? 0} of ${total} saw no difference, ${p.control ?? 0} picked the original, ${p.variant ?? 0} the copy`;
  const flags = v.flags.filter((f) => f === 'low_relevance' || f === 'stale_panel' || f === 'families_disagree' || f === 'few_valid_votes');
  return `<div class="card aa aa--calib${ok && !flags.length ? '' : ' aa--warn'}" data-key="lab-aa">
    <div class="aa__text">
      ${kicker}
      <h3 class="h3">${statusIcon(ok ? 'done' : 'warn', { size: 'sm' })} ${title}${xp('aa')}</h3>
      <p>We showed every shopper your current page twice. A fair panel sees no difference, so this tells you whether the lab leans one way. It is not a score for any variant.</p>
      <p class="aa__result"><b>Result: ${esc(counts)}.</b> ${v.v3 ? `Confidence ${prob(c)} (0.50 = even split).` : 'Confidence not computed (scored before the lab measured it).'} ${ok ? 'The lab shows no lean.' : 'The lab leans one way, so read the variant results with caution.'}</p>
      ${flagList(aa, v, flags)}
    </div>
    <div class="aa__grid">
      <p class="lab-kicker">Same page vs same page · ${total} shoppers</p>
      ${grid(sortTiles(tiles(aa, votes, S.personas?.[run.run_id])), { interactive: false, names: AA_PICK, labels: false })}${legend(aa, AA_PICK)}
    </div>
  </div>`;
}

function verdictBlock(r, v, { shown, earlier }) {
  const dc = DECISION_COPY[shown];
  const p = r.picks || { variant: 0, control: 0, neither: 0 };
  const t = r.thresholds || { drop: 0.2, promote: 0.8 };
  const lvl = confidenceLevel(v.decisionInput);
  const conf = v.v3
    ? `<p class="lab-conf">Confidence: <b>${lvl}</b> (${prob(v.decisionInput)})${xp('labconfidence')}${v.browsed ? ` <span class="muted small">votes ${prob(v.confidence)}, with browsing ${prob(v.decisionInput)}</span>` : ''}</p>${meter(v.decisionInput, t)}`
    : `<p class="lab-conf">Confidence: <b>not computed</b>${xp('labconfidence')}</p><p class="muted small">Scored before the lab measured it. The old score counted every answer as an independent shopper, so it is not a real chance and is not shown.</p>`;
  const budget = shown === 'ask' && r.decision === 'revise' ? ['The revise budget for this variant is used up, so you decide.'] : [];
  if (earlier) budget.push(`When this run was scored, the agent decided “${decisionLabel(earlier)}” with the old rules. Re-scored from the same votes with the current rules, the lab says “${decisionLabel(shown)}”.`);
  const why = [...budget, ...(v.reasons.length ? v.reasons : [`${dc?.words || ''} (Scored before lab v3: this decision used the old score alone.)`])];
  const fams = (r.models || []).filter((m) => m.personas > 0).length;
  return `<div class="lab-verdict">
    <div class="lab-verdict__num">
      <span class="bignum">${fmtBig(v.effect)}<small>/10</small></span>
      <span class="bignum__label">average rating gain of the new version${xp('verdict')}</span>
      ${v.ratings ? `<p class="lab-ratings">Your shop <b>${fmtRating(v.ratings.control)}/10</b> · New version <b>${fmtRating(v.ratings.variant)}/10</b></p>` : ''}
      <ul class="lab-facts">
        <li><b>${p.variant ?? 0}</b> picked it</li>
        <li><b>${p.control ?? 0}</b> preferred your shop</li>
        <li><b>${p.neither ?? 0}</b> saw no difference${r.invalid_votes ? ` · <b>${r.invalid_votes}</b> invalid` : ''}</li>
      </ul>
    </div>
    <div class="lab-verdict__words">
      ${conf}
      ${flagList(r, v)}${v.flags.length ? xp('labflags') : ''}
      <div class="lab-decision">
        <div class="lab-decision__head">${dc ? chip(dc.label, dc.tone) : ''}<span>Lab decision</span></div>
        <ul class="lab-reasons">${why.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
      </div>
      <div class="lab-seven">Synthetic shoppers predict the direction of real tests about 7 times in 10; the live test decides.</div>
      <div class="muted small lab-meta">${r.persona_count} valid votes${fams > 1 ? ` from ${fams} AI model families` : ` from one AI model (${esc(modelName(r.model))})`}${r.cost_usd != null ? ` · cost ${money(r.cost_usd)}` : ''}.</div>
    </div>
  </div>`;
}

export function renderLab(run, S) {
  const ui = S.ui;
  const ph = Object.values(run.phases).filter((p) => p.phase !== 'blocked');
  const n = run.brief.options?.persona_count || 20;
  const style = `<style data-key="lab-css">${LAB_CSS}</style>`;
  const head = viewHead(
    'Lab',
    `${n} synthetic shoppers, each with their own budget, needs and habits, compare a screenshot of your current shop with each variant and say where they would rather buy.`,
  );
  const variantsHead = (count) => `<div class="lab-variants__head"><p class="lab-kicker">Variant results</p><h3 class="h3">${count} ${count === 1 ? 'variant' : 'variants'} tested against your current shop</h3><p class="muted small">Pick a variant tab to see its own shoppers, score and decision.</p></div>`;
  if (!ph.length) return `<section class="view view--lab">${style}${head}${panelCard(run, S)}${aaCard(run, S)}<div class="lab-variants">${variantsHead(0)}<div class="card empty-card"><p class="muted">Variants show up here once they are built.</p></div></div></section>`;

  const sel = ui.labVariant && run.phases[ui.labVariant] ? ui.labVariant : (ph.find((p) => p.phase === 'voting') || ph.find((p) => run.lab.results[p.variant_id]) || ph[0]).variant_id;
  const p = run.phases[sel];
  const latest = run.lab.results[sel];
  const roundsAll = latest ? [...(latest.history || []), latest].sort((a, b) => a.revision - b.revision) : [];
  const voting = p.phase === 'voting' || (p.phase === 'building' && latest);
  const roundSel = ui.labRound?.[sel];
  const r = roundsAll.find((x) => x.revision === roundSel) || roundsAll.at(-1);
  const path = r ? votesPath(r, sel, r.revision) : null;
  const votes = path ? S.votes[path]?.rows : null;
  const panel = S.personas?.[run.run_id];
  const list = r ? sortTiles(tiles(r, votes, panel)) : [];
  const segs = Object.fromEntries((panel?.segments || []).map((s) => [s.id, s.label]));
  for (const t of list) if (t.persona) t.persona = { ...t.persona, segmentLabel: segs[t.persona.segment] };
  const selTile = list.find((t) => t.id === ui.labPersona) || list.find((t) => t.persona && t.pick === 'variant') || list.find((t) => t.persona);
  const page = r?.page || p.page;
  const decision = r === latest ? shownDecision(p.decision, r) : { shown: r?.decision, earlier: null };
  const ctrl = r?.shots?.control || controlShot(run, page);
  const varShot = r?.shots?.variant || variantShot(run, sel, r?.revision ?? 0, page);

  const tabs = `<div class="tabs" role="tablist" aria-label="Variants">${ph
    .map((x, i) => {
      const lr = run.lab.results[x.variant_id];
      const d = shownDecision(x.decision, lr).shown;
      const eff = lr ? labNumbers(lr, null).effect : null;
      return `<button type="button" role="tab" class="tab${x.variant_id === sel ? ' is-active' : ''}" aria-selected="${x.variant_id === sel}" data-key="${esc(x.variant_id)}" data-action="lab-variant" data-variant="${esc(x.variant_id)}">
        <span class="tab__kicker">Variant ${i + 1} · ${esc(pageWord(lr?.page || x.page))} page</span>
        <span class="tab__title">${esc(x.title)}</span>
        <span class="tab__meta">${x.phase === 'voting' ? `${statusIcon('running', { size: 'xs' })}<span>Voting</span>` : lr ? `<span class="tab__eff">${fmtBig(eff)}/10</span>${chip(DECISION_COPY[d]?.label || d, DECISION_COPY[d]?.tone)}${lr.flags?.length ? chip(`${lr.flags.length} ${lr.flags.length === 1 ? 'warning' : 'warnings'}`, 'warn', ` title="${esc(lr.flags.map((f) => f.replace(/_/g, ' ')).join(', '))}"`) : ''}` : `<span class="muted">${x.phase === 'failed' ? 'Build failed' : 'Not scored yet'}</span>`}</span>
      </button>`;
    })
    .join('')}</div>`;

  const resultHead = `<div class="lab-result__head">
    <p class="lab-kicker">Variant result${roundsAll.length > 1 && r ? ` · round ${r.revision + 1} of ${roundsAll.length}` : ''}</p>
    <h3 class="h2">${esc(p.title)} · ${esc(pageWord(page))} page</h3>
    <p class="muted small">Your current ${esc(pageWord(page))} page compared with this variant, desktop screenshots.</p>
  </div>`;

  let body;
  if (!r && p.phase !== 'voting') {
    body = `<div class="card lab-main" data-key="lab-${esc(sel)}-none">${resultHead}<p class="muted">${p.phase === 'failed' ? 'This variant failed its checks, so shoppers never saw it.' : 'Shoppers vote once the variant passes its checks.'}</p></div>`;
  } else if (!r) {
    body = `<div class="card lab-main" data-key="lab-${esc(sel)}-voting">${resultHead}${votingState(n, `${n} shoppers are comparing your current ${pageWord(page)} page with this variant. Results land when everyone has voted.`)}</div>`;
  } else {
    const v = labNumbers(r, votes);
    body = `<div class="card lab-main" data-key="lab-${esc(sel)}-${r.revision}">
      ${resultHead}
      ${voting ? `<div class="note note--agent">${statusIcon('running', { size: 'sm' })}<span>A revised version is being ${p.phase === 'voting' ? 'voted on' : 'built'} now. Showing round ${r.revision + 1}.</span></div>` : ''}
      ${roundsAll.length > 1 ? `<div class="seg seg--rounds" role="tablist" aria-label="Round">${roundsAll.map((x) => `<button type="button" class="seg__btn${x.revision === r.revision ? ' is-active' : ''}" data-action="lab-round" data-variant="${esc(sel)}" data-round="${x.revision}">Round ${x.revision + 1}<span class="muted">${fmtBig(labNumbers(x, null).effect)}/10</span></button>`).join('')}</div>` : ''}
      <div class="lab-split">
        <div class="lab-split__left">
          <h3 class="h2 lab-headline">${esc(headlineFor(r))}${xp('personas')}</h3>
          ${grid(list, { selected: selTile?.id, big: list.length <= 30 })}
          ${legend(r)}
          ${!votes && S.votes[path]?.missing ? '<p class="muted small">Per-shopper votes are not in this run’s files, so tiles show totals only.</p>' : ''}
        </div>
        <div class="lab-split__right">
          ${personaCard(selTile)}
        </div>
      </div>
      ${verdictBlock(r, v, decision)}
    </div>
    <div class="card">
      <div class="card__head"><h3 class="h3">What shoppers saw</h3><span class="muted">${esc(PAGE_NAMES[page] || page)} page, desktop</span></div>
      <div class="compare compare--2" data-gallery="lab-compare">${shot(run, ctrl, '<span>Current shop</span>', '', { lazy: false, title: `Current shop · ${PAGE_NAMES[page] || page} page · desktop` })}${shot(run, varShot, `<span>New version, round ${r.revision + 1}</span>`, '', { lazy: false, title: `${p.title} · round ${r.revision + 1} · ${PAGE_NAMES[page] || page} page · desktop` })}</div>
    </div>
    <div class="card">${reasons(r)}</div>
    ${roundsAll.length > 1 ? roundHistory(run, sel, roundsAll) : ''}`;
  }

  return `<section class="view view--lab">
    ${style}
    ${head}
    ${panelCard(run, S)}
    ${aaCard(run, S)}
    <div class="lab-variants">
      ${variantsHead(ph.length)}
      ${tabs}
    </div>
    ${body}
  </section>`;
}

function roundHistory(run, vid, all) {
  const v = run.variants[vid];
  return `<div class="card">
    <div class="card__head"><h3 class="h3">How the revise loop changed the score</h3></div>
    <ol class="history">${all
      .map((x, i) => {
        const next = all[i + 1];
        const fb = next && v?.revision === next.revision ? v.revise_feedback || [] : [];
        const nx = labNumbers(x, null);
        const c = nx.decisionInput;
        return `<li>
          <div class="history__row"><b>Round ${x.revision + 1}</b><span class="history__bar"><i style="width:${c == null ? 0 : (c * 100).toFixed(1)}%"></i></span><span class="prob-inline">${fmtBig(nx.effect)}/10 · ${c == null ? 'confidence –' : `confidence ${prob(c)}`}</span>${chip(DECISION_COPY[x.decision]?.label || x.decision, DECISION_COPY[x.decision]?.tone)}</div>
          ${next ? `<p class="history__why"><span class="tag tag--agent">${ICONS.agent}Agent decision</span> Revise: rebuild with ${fb.length ? 'these objections' : 'the shoppers’ objections'} as feedback.</p>${fb.length ? `<ul class="reasons reasons--sm">${fb.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}` : ''}
        </li>`;
      })
      .join('')}</ol>
  </div>`;
}

/** Vote files the current lab view wants loaded. */
export function wantedVotes(run, S) {
  const out = [];
  if (run.lab.aa) out.push(votesPath(run.lab.aa, 'aa', 0));
  const ph = Object.values(run.phases).filter((p) => p.phase !== 'blocked');
  if (!ph.length) return out;
  const sel = S.ui.labVariant && run.phases[S.ui.labVariant] ? S.ui.labVariant : (ph.find((p) => p.phase === 'voting') || ph.find((p) => run.lab.results[p.variant_id]) || ph[0]).variant_id;
  const latest = run.lab.results[sel];
  if (!latest) return out;
  const all = [...(latest.history || []), latest];
  const rs = S.ui.labRound?.[sel];
  const r = all.find((x) => x.revision === rs) || latest;
  out.push(votesPath(r, sel, r.revision));
  return out;
}
export { hasFile };
