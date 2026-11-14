// The lab: synthetic shoppers compare screenshots of the current shop and a variant, and some of them browse both. One tile
// per shopper. Two clearly separate parts: the fairness check (the same page twice) and the variant results (one tab each).
// Every result is told as a story first, in a shop owner's words (labwords.js): what the screenshot vote said, what browsing
// said, one overall verdict ("Clear win" … "Clear loss") and why the agent decided what it did. Numbers are counts; the
// 0–1 scores only appear as a small "how sure" and, named "overall", "screenshot vote" and "browsing", under Details.
// Results scored before lab v3 have no scores: the card says so instead of showing the old probability.
import { esc } from '../dom.js';
import { statusIcon, chip, prob, money, DECISION_COPY, ICONS, PAGE_NAMES, modelName, confidenceLevel, dateTime } from '../ui.js';
import { viewHead, shot, controlShot, variantShot, hasFile } from './stages.js';
import { xp } from '../explain.js';
import { foldButton, foldBody } from '../fold.js';
import { story, verdict, voteWords, voteBreakdown, browseWords, ratingWords, decisionWords, signals, leanWords, sureWord, towards, fairnessWords, fairnessOk, keptRound, shortLine, numbersLine } from '../labwords.js';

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
  small_effect: (r, v) => `Small difference: ${ratingWords(v.effect) || 'shoppers rated both about the same'} — at least +${v.minEffect} is needed to recommend it`,
};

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
/** 1.65, 4.3, 1.0: ratings out of 10, same precision as the effect. */
const fmtRating = (x) => { const a = r2(x); return Number.isInteger(a) ? a.toFixed(1) : String(a); };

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
  const d = Math.max(0, Math.min(1, t.drop));
  const pr = Math.max(d, Math.min(1, t.promote));
  return `<div class="lab-meter" role="img" aria-label="Overall score ${prob(c)} on a scale from 0 (shoppers prefer your shop) to 1 (shoppers prefer the new version); left out at ${t.drop} or less, recommended from ${t.promote}."><span class="lab-meter__z lab-meter__z--drop" style="width:${pos(d)}"></span><span class="lab-meter__z" style="width:${pos(pr - d)}"></span><span class="lab-meter__z lab-meter__z--promote"></span><i style="left:${pos(c)}"></i></div>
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
  keys.length ? `<ul class="lab-flags" aria-label="Warnings">${keys.map((f) => `<li class="note note--warn" data-flag="${esc(f)}">${ICONS.bang}<span>${esc(FLAG_COPY[f]?.(r, v) || f.replace(/_/g, ' '))}</span></li>`).join('')}</ul>` : '';

/** "Who judged this run": the run's shopper panel (lab/personas/pool.json): who, how many, and its groups, all visible. */
function panelCard(run, S) {
  const p = S.personas?.[run.run_id];
  const head = (meta) => `<div class="lab-panel__head"><h3 class="h3">Who judged this run${xp('shopper-panel')}</h3>${meta ? `<p class="lab-panel__meta">${meta}</p>` : ''}</div>`;
  if (!p || (p.loading && !p.segments?.length)) return `<div class="card lab-panel" data-key="lab-panel">${head('')}<div class="loader-row">${statusIcon('running', { size: 'sm' })}<span>Reading the shopper panel…</span></div></div>`;
  const segs = p.segments || [];
  const fallback = p.source !== 'run';
  const made = fallback
    ? 'the lab’s standard shoppers (this run is older than shop-made panels)'
    : p.reused
      ? 'the same shoppers as your last run (your shop and brief haven’t changed, so no new cost)'
      : `made for this run${p.model ? ` by ${esc(modelName(p.model))}` : ''}${p.cost_usd ? ` for ${esc(money(p.cost_usd))}` : ''}`;
  const meta = `${p.count || p.personas?.length || 0} shoppers${p.shop_name || p.shop_id ? ` for <b>${esc(p.shop_name || p.shop_id)}</b>` : ''} in ${segs.length} ${segs.length === 1 ? 'group' : 'groups'}: ${made}.`;
  const groups = segs.length
    ? `<ul class="lab-segs" aria-label="Shopper groups">${segs
        .map((g) => `<li class="lab-seg" data-segment="${esc(g.id)}"><p class="lab-seg__name"><span>${esc(g.label)}</span>${g.personas ? `<span class="lab-seg__n">${g.personas} ${g.personas === 1 ? 'shopper' : 'shoppers'}</span>` : ''}</p>${g.description && g.description !== g.label ? `<p class="lab-seg__desc" title="${esc(g.description)}">${esc(g.description)}</p>` : ''}</li>`)
        .join('')}</ul>`
    : '<p class="muted small">No shopper groups recorded.</p>';
  return `<div class="card lab-panel" data-key="lab-panel" data-panel-source="${esc(p.source || '')}" data-xp-host>
    ${head(meta)}
    <div class="lab-panel__more">${groups}</div>
  </div>`;
}

function aaCard(run, S) {
  const aa = run.lab.aa;
  const n = run.brief.options?.persona_count || 20;
  const title = `Fairness check · the same page twice`;
  const kicker = `<p class="lab-kicker">Before the variants · not a variant result</p>`;
  if (!aa) {
    const busy = run.stages.find((s) => s.key === 'lab')?.state === 'running';
    return `<div class="card aa aa--calib">
      <div class="aa__text">${kicker}<h3 class="h3">${title}${xp('aa')}</h3><p>Before any variant, we show the shoppers your current page twice. A fair panel sees no difference.</p></div>
      ${busy ? votingState(n, `${n} shoppers are looking at two copies of the same page.`) : '<p class="muted">Runs right after you pick the ideas to build.</p>'}
    </div>`;
  }
  const v = labNumbers(aa, null);
  const ok = fairnessOk(aa) !== false;
  const path = votesPath(aa, 'aa', 0);
  const votes = S.votes[path]?.rows;
  const total = aa.persona_count + (aa.invalid_votes || 0);
  const p = aa.picks || {};
  const counts = `${p.neither ?? 0} saw no difference, ${p.control ?? 0} picked the “original”, ${p.variant ?? 0} the “copy”`;
  const flags = v.flags.filter((f) => f === 'low_relevance' || f === 'stale_panel' || f === 'families_disagree' || f === 'few_valid_votes');
  const key = `lab-aa:${run.run_id}`;
  const sg = signals(aa);
  const more = `<p>Both pages were exactly the same, so any preference is noise. This tells you how much to trust small differences in the variant results below. It is not a score for any variant.</p>
    <p class="muted small">Votes: ${esc(counts)} (${total} shoppers).${sg.overall != null ? ` Overall ${esc(towards(sg.overall))}${aa.browse?.arms ? `; browsing: ${aa.browse.arms.variant?.add_to_cart ?? 0} of ${aa.browse.arms.variant?.sessions ?? 0} added to cart on one copy vs ${aa.browse.arms.control?.add_to_cart ?? 0} of ${aa.browse.arms.control?.sessions ?? 0} on the other` : ''}.` : ''}</p>
    <div class="aa__grid">
      <p class="lab-kicker">Same page vs same page · ${total} shoppers</p>
      ${grid(sortTiles(tiles(aa, votes, S.personas?.[run.run_id])), { interactive: false, names: AA_PICK, labels: false })}${legend(aa, AA_PICK)}
    </div>`;
  return `<div class="card aa aa--calib aa--fold${ok && !flags.length ? '' : ' aa--warn'}" data-key="lab-aa">
    <div class="aa__text">
      <div class="aa__top">${kicker}${foldButton(key, { name: 'the fairness check' })}</div>
      <h3 class="h3">${statusIcon(ok ? 'done' : 'warn', { size: 'sm' })} ${title}${xp('aa')}</h3>
      <p class="aa__result">${esc(fairnessWords(aa))}</p>
      ${flagList(aa, v, flags)}
    </div>
    ${foldBody(key, more, { cls: 'aa__more' })}
  </div>`;
}

/** "how sure: fairly unsure (55% towards your shop)" — the small print under a verdict or a signal. */
const sureLine = (c) => (c == null ? '' : `how sure: ${sureWord(c)} (${towards(c)})`);

/**
 * The story and the two signals, story first: one overall verdict in words, then "Screenshot vote" and "Browsing" as two
 * plain rows in counts. The 0–1 scores are named (overall / screenshot vote / browsing) and only appear as "how sure".
 */
function storyBlock(r, v, { shown, kept }) {
  const vd = verdict(r);
  const sg = signals(r);
  const vw = voteWords(r);
  const bw = browseWords(r);
  const row = (key, label, main, sub, c) => `<div class="lab-signal" data-signal="${key}">
      <dt class="lab-signal__label">${label}</dt>
      <dd class="lab-signal__body"><span class="lab-signal__main">${esc(main)}</span>${[].concat(sub || []).filter(Boolean).map((x) => `<span class="lab-signal__sub">${esc(x)}</span>`).join('')}${c != null ? `<span class="lab-signal__lean">${esc(leanWords(c))} · ${esc(sureLine(c))}</span>` : ''}</dd>
    </div>`;
  const ratings = v.ratings ? `your shop ${fmtRating(v.ratings.control)}/10, new version ${fmtRating(v.ratings.variant)}/10` : '';
  const rated = ratingWords(v.effect);
  return `<div class="lab-story" data-verdict="${esc(vd.key)}">
      <div class="lab-story__verdict"><span class="h3 lab-story__word lab-story__word--${esc(vd.tone)}" data-overall="${vd.overall ?? ''}">${esc(vd.label)}</span><span class="lab-story__sure">${vd.overall != null ? `Overall · ${esc(sureLine(vd.overall))}` : 'Overall · scored before the lab measured how sure it is'}</span>${xp('labconfidence')}</div>
      <p class="lab-story__text">${esc(story(r, { decision: shown, kept }))}${xp('lab-story')}</p>
    </div>
    <dl class="lab-signals">
      ${vw ? row('vote', `Screenshot vote${xp('labsignals')}`, `${vw.text.charAt(0).toUpperCase()}${vw.text.slice(1)}`, [voteBreakdown(r), rated ? `${rated.charAt(0).toUpperCase()}${rated.slice(1)}${ratings ? `: ${ratings}` : ''}` : ''], sg.vote) : ''}
      ${bw ? row('browse', 'Browsing', `${bw.text.charAt(0).toUpperCase()}${bw.text.slice(1)}`, `${bw.sessions} shoppers clicked through one of the two versions as if shopping`, sg.browse) : row('browse', 'Browsing', 'Not measured for this result', 'Only the screenshot vote counted.', null)}
    </dl>`;
}

function verdictBlock(r, v, { shown, earlier, kept }, key) {
  const dc = DECISION_COPY[shown];
  const t = r.thresholds || { drop: 0.2, promote: 0.8 };
  const sg = signals(r);
  // Details: the exact rules, the three scores by name on one scale, and what went in.
  const fams0 = (r.models || []).filter((m) => m.personas > 0).length;
  const scale = v.v3
    ? `${meter(v.decisionInput, t)}<p class="muted small">Scores from 0 (sure your shop is better) to 1 (sure the new version is better); 0.50 is a coin toss. Overall <b>${prob(sg.overall)}</b>${sg.vote != null ? ` · screenshot vote ${prob(sg.vote)}` : ''}${sg.browse != null ? ` · browsing ${prob(sg.browse)}` : ''}. The decision uses the overall score.</p>`
    : '<p class="muted small">Scored before the lab measured how sure it is. The old score counted every answer as an independent shopper, so it is not a real chance and is not shown.</p>';
  const rules = v.reasons.length ? `<p class="lab-kicker">The exact rules</p><ul class="lab-reasons">${v.reasons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  const details = `${rules}${scale}
      <p class="muted small lab-meta">${r.persona_count} usable votes${fams0 > 1 ? ` from ${fams0} AI model families` : ` from one AI model (${esc(modelName(r.model))})`}${r.invalid_votes ? `, ${r.invalid_votes} unusable` : ''}${r.cost_usd != null ? ` · cost ${money(r.cost_usd)}` : ''}.</p>`;
  const extra = [];
  if (kept) extra.push(`Round ${kept.failed + 1} couldn’t be built, so round ${kept.kept + 1} is kept — you decide at go-live.`);
  else if (shown === 'ask' && r.decision === 'revise') extra.push('It has already been improved once, so now you decide.');
  if (earlier) extra.push(`When this run was scored, the agent decided “${decisionLabel(earlier)}” with the old rules. Scored again from the same votes with today’s rules, the lab says “${decisionLabel(shown)}”.`);
  const why = v.v3 || v.reasons.length ? decisionWords(r, shown) : `${dc?.words || ''} (Scored before the lab measured how sure it is.)`;
  return `<div class="lab-decision">
      <div class="lab-decision__head">${dc ? chip(dc.label, dc.tone) : ''}<span>What the agent decided${xp('verdict')}</span>${foldButton(key, { name: 'the exact rules and scores' })}</div>
      <p class="lab-decision__why">${esc(why)}</p>
      ${extra.map((x) => `<p class="lab-decision__more">${esc(x)}</p>`).join('')}
      ${flagList(r, v)}${v.flags.length ? xp('labflags') : ''}
      ${foldBody(key, details, { cls: 'lab-verdict__more' })}
    </div>`;
}

export function renderLab(run, S) {
  const ui = S.ui;
  const ph = Object.values(run.phases).filter((p) => p.phase !== 'blocked');
  const n = run.brief.options?.persona_count || 20;
  const head = viewHead(
    'Lab',
    `${n} made-up shoppers, each with their own budget, needs and habits, look at your current shop next to each new version and say where they’d rather buy; a few of them also click through both as if shopping.`,
  );
  const variantsHead = (count) => `<div class="lab-variants__head"><p class="lab-kicker">Variant results</p><h3 class="h3">${count} ${count === 1 ? 'variant' : 'variants'} tested against your current shop</h3></div>`;
  if (!ph.length) return `<section class="view view--lab">${head}${panelCard(run, S)}${aaCard(run, S)}<div class="lab-variants">${variantsHead(0)}<div class="card empty-card"><p class="muted">Variants show up here once they are built.</p></div></div></section>`;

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
  const kr = keptRound(run, sel);
  const decision = r === latest ? { ...shownDecision(p.decision, r), kept: kr && kr.kept === r?.revision ? kr : null } : { shown: r?.decision, earlier: null, kept: null };
  const ctrl = r?.shots?.control || controlShot(run, page);
  const varShot = r?.shots?.variant || variantShot(run, sel, r?.revision ?? 0, page);

  const tabs = `<div class="tabs" role="tablist" aria-label="Variants">${ph
    .map((x, i) => {
      const lr = run.lab.results[x.variant_id];
      const d = shownDecision(x.decision, lr).shown;
      const vd = lr ? verdict(lr) : null;
      return `<button type="button" role="tab" class="tab${x.variant_id === sel ? ' is-active' : ''}" aria-selected="${x.variant_id === sel}" data-key="${esc(x.variant_id)}" data-action="lab-variant" data-variant="${esc(x.variant_id)}">
        <span class="tab__kicker">Variant ${i + 1} · ${esc(pageWord(lr?.page || x.page))} page</span>
        <span class="tab__title">${esc(x.title)}</span>
        <span class="tab__meta">${x.phase === 'voting' ? `${statusIcon('running', { size: 'xs' })}<span>Voting</span>` : lr ? `<span class="tab__eff">${esc(vd.label)}</span>${chip(DECISION_COPY[d]?.label || d, DECISION_COPY[d]?.tone)}${lr.flags?.length ? chip(`${lr.flags.length} ${lr.flags.length === 1 ? 'warning' : 'warnings'}`, 'warn', ` title="${esc(lr.flags.map((f) => f.replace(/_/g, ' ')).join(', '))}"`) : ''}` : `<span class="muted">${x.phase === 'failed' ? 'Build failed' : 'Not scored yet'}</span>`}</span>
        ${lr && voteWords(lr) ? `<span class="tab__picks" title="${esc(numbersLine(lr))}">${esc(voteWords(lr).text.replace(/^./, (c) => c.toUpperCase()))}</span>` : ''}
      </button>`;
    })
    .join('')}</div>`;

  const resultHead = `<div class="lab-result__head">
    <p class="lab-kicker">Variant result${roundsAll.length > 1 && r ? ` · round ${r.revision + 1} of ${roundsAll.length}` : ''}</p>
    <h3 class="h2">${esc(p.title)}</h3>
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
      ${roundsAll.length > 1 ? `<div class="seg seg--rounds" role="tablist" aria-label="Round">${roundsAll.map((x) => `<button type="button" class="seg__btn${x.revision === r.revision ? ' is-active' : ''}" data-action="lab-round" data-variant="${esc(sel)}" data-round="${x.revision}">Round ${x.revision + 1}<span class="muted">${esc(verdict(x).label)}</span></button>`).join('')}</div>` : ''}
      ${storyBlock(r, v, decision)}
      ${verdictBlock(r, v, decision, `lab-verdict:${run.run_id}:${sel}:${r.revision}`)}
      <div class="lab-split">
        <div class="lab-split__left">
          <h4 class="h4 lab-headline">Each shopper’s pick${xp('personas')}</h4>
          <p class="muted small">${esc(headlineFor(r).replace(/^For this variant, /, '').replace(/^./, (c) => c.toUpperCase()))} Click a square to read why.</p>
          ${grid(list, { selected: selTile?.id, big: list.length <= 30 })}
          ${legend(r)}
          ${!votes && S.votes[path]?.missing ? '<p class="muted small">Per-shopper votes are not in this run’s files, so tiles show totals only.</p>' : ''}
        </div>
        <div class="lab-split__right">
          ${personaCard(selTile)}
        </div>
      </div>
    </div>
    <div class="card">
      <div class="card__head"><h3 class="h3">What shoppers saw</h3><span class="muted">${esc(PAGE_NAMES[page] || page)} page, desktop</span></div>
      <div class="compare compare--2" data-gallery="lab-compare">${shot(run, ctrl, '<span>Current shop</span>', '', { lazy: false, title: `Current shop · ${PAGE_NAMES[page] || page} page · desktop` })}${shot(run, varShot, `<span>New version, round ${r.revision + 1}</span>`, '', { lazy: false, title: `${p.title} · round ${r.revision + 1} · ${PAGE_NAMES[page] || page} page · desktop` })}</div>
    </div>
    <div class="card">${reasons(r)}</div>
    ${roundsAll.length > 1 ? roundHistory(run, sel, roundsAll) : ''}`;
  }

  return `<section class="view view--lab">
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
    <div class="card__head"><h3 class="h3">How each round did</h3></div>
    <ol class="history">${all
      .map((x, i) => {
        const next = all[i + 1];
        const fb = next && v?.revision === next.revision ? v.revise_feedback || [] : [];
        const nx = labNumbers(x, null);
        const c = nx.decisionInput;
        return `<li>
          <div class="history__row"><b>Round ${x.revision + 1}</b><span class="history__bar" title="${esc(c == null ? 'Overall: not measured' : `Overall: ${towards(c)}`)}"><i style="width:${c == null ? 0 : (c * 100).toFixed(1)}%"></i></span><span class="prob-inline">${esc(shortLine(x))}</span>${chip(DECISION_COPY[x.decision]?.label || x.decision, DECISION_COPY[x.decision]?.tone)}</div>
          ${next ? `<p class="history__why"><span class="tag tag--agent">${ICONS.agent}Agent decision</span> Improve it once more, with ${fb.length ? 'these objections' : 'the shoppers’ objections'} as the brief.</p>${fb.length ? `<ul class="reasons reasons--sm">${fb.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}` : ''}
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
