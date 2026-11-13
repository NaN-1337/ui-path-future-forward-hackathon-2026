// The lab: synthetic shoppers compare screenshots of the current shop and a variant. One tile per shopper.
import { esc } from '../dom.js';
import { statusIcon, chip, prob, pct, money, DECISION_COPY, ICONS, PAGE_NAMES, modelName } from '../ui.js';
import { viewHead, shot, controlShot, variantShot, hasFile } from './stages.js';
import { xp } from '../explain.js';

const PICK = {
  variant: { cls: 'variant', label: 'New version' },
  control: { cls: 'control', label: 'Current shop' },
  neither: { cls: 'neither', label: 'No preference' },
};
const AA_PICK = {
  variant: { cls: 'variant', label: 'Page B' },
  control: { cls: 'control', label: 'Page A' },
  neither: { cls: 'neither', label: 'No difference' },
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

function grid(list, { selected, interactive = true, small = false, names = PICK, big = false } = {}) {
  return `<div class="pgrid${small ? ' pgrid--sm' : ''}${list.length > 40 ? ' pgrid--dense' : ''}${big ? ' pgrid--big' : ''}" role="list">${list
    .map((t) => {
      const name = t.persona ? `${t.persona.name}, ${t.persona.age}` : 'Shopper';
      const label = `${name}: ${names[t.pick]?.label || (t.pick === 'invalid' ? 'invalid answer' : 'no vote')}`;
      const body = t.persona && !small && list.length <= 40 ? esc(initials(t.persona.name)) : '';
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

function headlineFor(r) {
  const p = r.picks;
  const n = r.persona_count + (r.invalid_votes || 0);
  if (!p) return `${r.persona_count} shoppers compared the two pages.`;
  if (p.variant >= p.control && p.variant >= p.neither) return `${p.variant} of ${n} shoppers picked the new version.`;
  if (p.control > p.variant && p.control >= p.neither) return `${p.control} of ${n} shoppers preferred your current shop.`;
  return `${p.neither} of ${n} shoppers saw no real difference.`;
}

function gauge(r, history = []) {
  const t = r.thresholds || { drop: 0.2, promote: 0.8 };
  const pos = (x) => `${Math.max(0, Math.min(100, x * 100)).toFixed(1)}%`;
  return `<div class="gauge" role="img" aria-label="Probability the variant beats the current shop: ${prob(r.probability)}. Drop at ${t.drop}, promote at ${t.promote}.">
    <div class="gauge__track">
      <span class="gauge__zone gauge__zone--drop" style="left:0;width:${pos(t.drop)}"><span>Drop</span></span>
      <span class="gauge__zone gauge__zone--mid" style="left:${pos(t.drop)};width:${pos(t.promote - t.drop)}"><span>Revise or ask</span></span>
      <span class="gauge__zone gauge__zone--promote" style="left:${pos(t.promote)};width:${pos(1 - t.promote)}"><span>Promote</span></span>
      ${history.map((h) => `<i class="gauge__ghost" style="left:${pos(h.probability)}" title="Round ${h.revision + 1}: ${prob(h.probability)}"><span>R${h.revision + 1}</span></i>`).join('')}
      <i class="gauge__marker" style="left:${pos(r.probability)}"><span>${prob(r.probability)}</span></i>
    </div>
    <div class="gauge__ticks"><span style="left:0">0</span><span style="left:${pos(t.drop)}">${t.drop.toFixed(2)}</span><span style="left:50%">0.50</span><span style="left:${pos(t.promote)}">${t.promote.toFixed(2)}</span><span style="left:100%">1</span></div>
  </div>`;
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
    <p class="persona__pick">Picked: <b>${esc(names[t.pick]?.label || t.pick)}</b></p>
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

function aaCard(run, S) {
  const aa = run.lab.aa;
  const n = run.brief.options?.persona_count || 20;
  if (!aa) {
    const busy = run.stages.find((s) => s.key === 'lab')?.state === 'running';
    return `<div class="card aa">
      <div class="aa__text"><h3 class="h3">Fairness check${xp('aa')}</h3><p>We show shoppers two identical pages first. They should split 50/50.</p></div>
      ${busy ? votingState(n, `${n} shoppers are looking at two copies of the same page.`) : '<p class="muted">Runs right after you pick the ideas to build.</p>'}
    </div>`;
  }
  const ok = aa.aa_ok ?? (aa.probability >= 0.35 && aa.probability <= 0.65);
  const path = votesPath(aa, 'aa', 0);
  const votes = S.votes[path]?.rows;
  return `<div class="card aa${ok ? '' : ' aa--warn'}">
    <div class="aa__text">
      <h3 class="h3">${statusIcon(ok ? 'done' : 'warn', { size: 'sm' })} Fairness check${xp('aa')}</h3>
      <p>We showed shoppers two identical pages. They should split 50/50.</p>
      <p class="aa__result"><b>Result: ${prob(aa.probability)}.</b> ${ok ? 'The lab is fair, so you can trust the scores below.' : 'The lab leans one way, so treat the scores below with caution.'}${aa.picks?.neither === aa.persona_count ? ` All ${aa.persona_count} saw no difference.` : ''}</p>
    </div>
    <div class="aa__grid">${grid(sortTiles(tiles(aa, votes, S.personas)), { interactive: false, small: true, names: AA_PICK })}${legend(aa, AA_PICK)}</div>
  </div>`;
}

export function renderLab(run, S) {
  const ui = S.ui;
  const ph = Object.values(run.phases).filter((p) => p.phase !== 'blocked');
  const n = run.brief.options?.persona_count || 20;
  const head = viewHead(
    'Lab',
    `${n} synthetic shoppers, each with their own budget, needs and habits, compare a screenshot of your current shop with each variant and say where they would rather buy.`,
  );
  if (!ph.length) return `<section class="view">${head}${aaCard(run, S)}<div class="card empty-card"><p class="muted">Variants show up here once they are built.</p></div></section>`;

  const sel = ui.labVariant && run.phases[ui.labVariant] ? ui.labVariant : (ph.find((p) => p.phase === 'voting') || ph.find((p) => run.lab.results[p.variant_id]) || ph[0]).variant_id;
  const p = run.phases[sel];
  const latest = run.lab.results[sel];
  const roundsAll = latest ? [...(latest.history || []), latest].sort((a, b) => a.revision - b.revision) : [];
  const voting = p.phase === 'voting' || (p.phase === 'building' && latest);
  const roundSel = ui.labRound?.[sel];
  const r = roundsAll.find((x) => x.revision === roundSel) || roundsAll.at(-1);
  const path = r ? votesPath(r, sel, r.revision) : null;
  const votes = path ? S.votes[path]?.rows : null;
  const list = r ? sortTiles(tiles(r, votes, S.personas)) : [];
  const segs = Object.fromEntries((S.personas?.segments || []).map((s) => [s.id, s.label]));
  for (const t of list) if (t.persona) t.persona = { ...t.persona, segmentLabel: segs[t.persona.segment] };
  const selTile = list.find((t) => t.id === ui.labPersona) || list.find((t) => t.persona && t.pick === 'variant') || list.find((t) => t.persona);
  const page = r?.page || p.page;
  const decision = r === latest ? p.decision || r?.decision : r?.decision;
  const dc = DECISION_COPY[decision];
  const ctrl = r?.shots?.control || controlShot(run, page);
  const varShot = r?.shots?.variant || variantShot(run, sel, r?.revision ?? 0, page);

  const tabs = `<div class="tabs" role="tablist">${ph
    .map((x) => {
      const lr = run.lab.results[x.variant_id];
      const d = x.decision || lr?.decision;
      return `<button type="button" role="tab" class="tab${x.variant_id === sel ? ' is-active' : ''}" aria-selected="${x.variant_id === sel}" data-key="${esc(x.variant_id)}" data-action="lab-variant" data-variant="${esc(x.variant_id)}">
        <span class="tab__title">${esc(x.title)}</span>
        <span class="tab__meta">${x.phase === 'voting' ? `${statusIcon('running', { size: 'xs' })}<span>Voting</span>` : lr ? `<span class="prob-inline">P ${prob(lr.probability)}</span>${chip(DECISION_COPY[d]?.label || d, DECISION_COPY[d]?.tone)}` : `<span class="muted">${x.phase === 'failed' ? 'Build failed' : 'Not scored yet'}</span>`}</span>
      </button>`;
    })
    .join('')}</div>`;

  let body;
  if (!r && p.phase !== 'voting') {
    body = `<div class="card empty-card"><p class="muted">${p.phase === 'failed' ? 'This variant failed its checks, so shoppers never saw it.' : 'Shoppers vote once the variant passes its checks.'}</p></div>`;
  } else if (!r) {
    body = `<div class="card lab-main">${votingState(n, `${n} shoppers are comparing your current ${(PAGE_NAMES[page] || page).toLowerCase()} page with this variant. Results land when everyone has voted.`)}</div>`;
  } else {
    body = `<div class="card lab-main" data-key="lab-${esc(sel)}-${r.revision}">
      ${voting ? `<div class="note note--agent">${statusIcon('running', { size: 'sm' })}<span>A revised version is being ${p.phase === 'voting' ? 'voted on' : 'built'} now. Showing round ${r.revision + 1}.</span></div>` : ''}
      ${roundsAll.length > 1 ? `<div class="seg seg--rounds" role="tablist" aria-label="Round">${roundsAll.map((x) => `<button type="button" class="seg__btn${x.revision === r.revision ? ' is-active' : ''}" data-action="lab-round" data-variant="${esc(sel)}" data-round="${x.revision}">Round ${x.revision + 1}<span class="muted">P ${prob(x.probability)}</span></button>`).join('')}</div>` : ''}
      <div class="lab-split">
        <div class="lab-split__left">
          <h3 class="h2 lab-headline">${esc(headlineFor(r))}${xp('personas')}</h3>
          ${grid(list, { selected: selTile?.id, big: list.length <= 30 })}
          ${legend(r)}
          ${!votes && S.votes[path]?.missing ? '<p class="muted small">Per-shopper votes are not in this run’s files, so tiles show totals only.</p>' : ''}
          <div class="lab-verdict">
        <div class="lab-verdict__num">
          <span class="bignum">${pct(r.probability, r.probability > 0.99 || r.probability < 0.01 ? 1 : 0)}</span>
          <span class="bignum__label">chance it beats your current shop${xp('verdict')}</span>
        </div>
        <div class="lab-verdict__gauge">${gauge(r, roundsAll.filter((x) => x.revision < r.revision))}</div>
        <div class="lab-verdict__words">${dc ? chip(dc.label, dc.tone) : ''}<p>${esc(dc?.words || '')}</p>
          <p class="muted small">${r.persona_count} valid votes, mean rating difference ${r.mean_diff >= 0 ? '+' : ''}${(r.mean_diff * 10).toFixed(2)} points out of 10, standard error ${(r.std_error * 10).toFixed(2)}. Model ${esc(modelName(r.model))}${r.cost_usd != null ? `, cost ${money(r.cost_usd)}` : ''}.</p>
        </div>
          </div>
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
    ${aaCard(run, S)}
    ${tabs}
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
        return `<li>
          <div class="history__row"><b>Round ${x.revision + 1}</b><span class="history__bar"><i style="width:${(x.probability * 100).toFixed(1)}%"></i></span><span class="prob-inline">${prob(x.probability)}</span>${chip(DECISION_COPY[x.decision]?.label || x.decision, DECISION_COPY[x.decision]?.tone)}</div>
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
