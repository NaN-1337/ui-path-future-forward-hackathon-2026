// The four approvals, each as a focused slide-over. Form state lives in S.ui.forms[gate]; it is sent to /api/runs/:id/approve/:gate.
import { esc, attr } from '../dom.js';
import { GATE_COPY, statusIcon, chip, host, DECISION_COPY, ICONS, headline, labScoreHtml } from '../ui.js';
import { patternRow, siteKindChip, evidenceList, abroadChip, leftOutList, slotKeys, slotLabel, scoreLine, preselectedIds, belowBarChip } from './stages.js';
import { xp } from '../explain.js';
import { foldButton, foldBody } from '../fold.js';
import { HELP } from './run.js';
import { armCards, resultsNote, liveArms, noiseNote } from './live.js';
import { evenSplit, isValidSplit, splitSentence } from '../split.js';
import { variantReason } from '../reasons.js';

/** Default selections the first time a panel opens. */
export function defaultForm(run, gate, results) {
  if (gate === 'competitors') {
    const sites = run.competitors?.sites || [];
    return { items: sites.filter((s) => s.kind !== 'reference').map((s) => s.id), comment: '' };
  }
  if (gate === 'patterns') {
    // The top 3 ideas that can be built, by score (stages.js preselectedIds: also shown as "Pre-selected" on each card).
    return { items: preselectedIds(run), comment: '', showAll: false };
  }
  if (gate === 'golive') {
    const items = Object.values(run.phases)
      .filter((p) => p.phase === 'scored' && (p.decision || run.lab.results[p.variant_id]?.decision) === 'promote')
      .map((p) => p.variant_id);
    // Percentages per live arm (control + picked variants), always adding up to 100.
    return { items, pct: evenSplit(['control', ...items]), locked: {}, touched: false, comment: '' };
  }
  if (gate === 'winner') {
    const arms = liveArms(run, results).filter((a) => a.visitors);
    const best = arms.sort((a, b) => (b.rate || 0) - (a.rate || 0))[0];
    return { items: [best?.id || 'control'], adopt: true, comment: '' };
  }
  return { items: [], comment: '' };
}

function competitorsBody(run, form, ui = {}) {
  const sites = run.competitors?.sites || [];
  const insp = sites.filter((x) => x.kind === 'inspiration').length;
  const abroad = sites.filter((x) => x.abroad).length;
  const slots = slotKeys(run);
  const pagesText = slots.length === 4 && slots.every((k) => !k.includes('-')) ? 'home, category, product and cart pages' : `${slots.map(slotLabel).join(', ').toLowerCase()} pages`;
  const firstScored = sites.find((x) => typeof x.score === 'number' && x.kind !== 'inspiration')?.id; // the match-score note sits on the first one
  return `<p class="panel__lede">${xp('gate-competitors')}The agent found ${sites.length - insp} shops that look like yours${abroad ? ` (${abroad} from other countries${xp('abroad')})` : ''}${insp ? ` and ${insp} top ${insp === 1 ? 'shop' : 'shops'} from other niches to learn from (“Inspiration”, picked on evidence that they convert well)` : ''}. It will capture their ${pagesText} and learn from what they do. It never copies their text or images.</p>
  <div class="pick-list">${sites
    .map((s) => {
      const on = form.items.includes(s.id);
      // The tick, name, match and reason are the label; the match spelled out (or an inspiration shop's evidence) is under Details.
      const more = s.kind !== 'inspiration' ? scoreLine(run, s) : evidenceList(s);
      const key = `site:${run.run_id}:${s.id}`;
      return `<div class="pick-card${on ? ' is-checked' : ''}" data-key="${esc(s.id)}">
        <label class="pick-card__pick">
          <input type="checkbox" name="items" value="${esc(s.id)}" data-gate-item="competitors"${attr('checked', on)}>
          <span class="pick-mark" aria-hidden="true"></span>
          <span class="pick-card__body">
            <span class="pick-card__title"><b>${esc(s.name)}</b><span class="muted">${esc(host(s.url))}</span>${s.kind !== 'competitor' ? siteKindChip(s) : ''}${abroadChip(s)}${typeof s.score === 'number' && s.kind !== 'inspiration' ? `<span class="muted small">${Math.round(s.score * 100)}% match</span>${s.id === firstScored ? xp('match-score') : ''}` : ''}</span>
            <span class="pick-card__text">${s.kind === 'inspiration' ? '<b>Why:</b> ' : ''}${esc(s.reason)}</span>
          </span>
        </label>
        ${more ? `${foldButton(key, { name: s.name, where: 'gate' })}${foldBody(key, more, { where: 'gate', cls: 'pick-card__more' })}` : ''}
      </div>`;
    })
    .join('')}</div>
  ${leftOutList(run, { canAdd: true, addingBack: ui.addingBack, open: Boolean(ui.leftOutOpen) })}`;
}

function patternsBody(run, form) {
  const pats = [...(run.patterns?.patterns || [])].sort((a, b) => a.rank - b.rank);
  const shown = form.showAll ? pats : pats.slice(0, 8);
  const n = form.items.length;
  const pre = new Set(preselectedIds(run));
  return `<p class="panel__lede">${xp('gate-patterns')}Each idea you pick becomes one variant of your shop. The agent builds it, checks it and lets shoppers compare it with your current shop. Ideas that need facts you don’t have, like real reviews, can’t be picked: we won’t invent them.</p>
  <p class="panel__pre muted small" data-xp-host>${ICONS.agent}<span>Pre-selected: the top ${pre.size} ideas by score that can be built. Change any tick.</span>${xp('preselected')}</p>
  <div class="patterns patterns--pick" data-gallery="patterns-pick">${shown.map((p, i) => patternRow(run, p, { selectable: true, checked: form.items.includes(p.id), preselected: pre.has(p.id), explain: i === 0, where: 'gate' })).join('')}</div>
  ${pats.length > 8 ? `<button type="button" class="btn btn--ghost block-btn" data-action="gate-show-all">${form.showAll ? 'Show top 8' : `Show all ${pats.length} ideas`}</button>` : ''}
  <p class="panel__count${n > 4 ? ' is-warn' : ''}" data-count>${n} picked. ${n > 4 ? 'More than 4 takes longer and costs more.' : n < 3 ? 'We suggest 3–4.' : 'Good choice.'}</p>`;
}

/**
 * The go-live choices, grouped by what the owner can decide on: `choices` (scored, so they can go live), `waiting`
 * (still building or voting) and `unbuilt` (failed their checks or need facts: they can never go live this run), each
 * unbuilt one with its reason in plain words and the raw check text for the curious.
 */
export function goliveGroups(run) {
  const all = Object.values(run.phases || {});
  return {
    choices: all.filter((p) => p.phase === 'scored'),
    waiting: all.filter((p) => !['scored', 'failed', 'blocked'].includes(p.phase)),
    unbuilt: all
      .filter((p) => p.phase === 'failed' || p.phase === 'blocked')
      .map((p) => ({ variant_id: p.variant_id, title: p.title, phase: p.phase, reason: variantReason(run, p.variant_id) })),
  };
}

/** Collapsed group at the bottom of the go-live panel: one line per variant that couldn't be built. */
export function unbuiltGroup(run, unbuilt) {
  if (!unbuilt.length) return '';
  const key = `golive-unbuilt:${run.run_id}`;
  const list = `<ul class="golive-unbuilt__list">${unbuilt
    .map(
      (u) => `<li class="golive-unbuilt__row" data-key="${esc(u.variant_id)}">
        ${statusIcon(u.phase === 'blocked' ? 'warn' : 'failed', { size: 'xs', label: false })}
        <span class="golive-unbuilt__text"><b class="golive-unbuilt__name" title="${esc(u.title)}">${esc(u.title)}</b><span class="golive-unbuilt__why"${u.reason.raw ? ` title="${esc(u.reason.raw)}"` : ''}>${esc(u.reason.text)}</span></span>
        <button type="button" class="btn btn--quiet btn--sm golive-unbuilt__go" data-action="goto" data-view="variants" data-variant="${esc(u.variant_id)}">See what happened</button>
      </li>`,
    )
    .join('')}</ul>`;
  return `<div class="golive-unbuilt" data-key="golive-unbuilt">
    <div class="golive-unbuilt__head">${foldButton(key, { where: 'gate', name: 'variants that couldn’t be built', text: `Couldn’t be built (${unbuilt.length})` })}${xp('golive-unbuilt')}</div>
    ${foldBody(key, list, { where: 'gate' })}
  </div>`;
}

function goliveBody(run, form) {
  const { choices: ph, waiting, unbuilt } = goliveGroups(run);
  const live = ['control', ...form.items];
  const pctOf = (id) => form.pct[id] ?? 0;
  const total = live.reduce((s, id) => s + (Number(pctOf(id)) || 0), 0);
  const ok = isValidSplit(live, form.pct);
  const name = (id) => (id === 'control' ? 'your current shop' : ph.find((p) => p.variant_id === id)?.title || id);
  const free = live.filter((id) => !form.locked[id]);
  const row = (id, title, extra, checked, disabled) => {
    const locked = Boolean(form.locked[id]);
    return `<div class="golive-row${checked ? ' is-checked' : ''}" data-key="${esc(id)}">
      <label class="golive-row__pick">
        <input type="checkbox" name="items" value="${esc(id)}" data-gate-item="golive"${attr('checked', checked)}${attr('disabled', disabled)}>
        <span class="pick-mark" aria-hidden="true"></span>
        <span><b>${esc(title)}</b>${extra}</span>
      </label>
      ${
        checked
          ? `<div class="pctbox${locked ? ' is-locked' : ''}">
              <label class="pctbox__field"><span class="sr-only">Share of visitors for ${esc(title)}, in percent</span><input type="number" min="0" max="100" step="1" inputmode="numeric" data-split="${esc(id)}" value="${esc(pctOf(id))}"><span aria-hidden="true">%</span></label>
              <button type="button" class="icon-btn pctbox__lock" data-action="split-lock" data-arm="${esc(id)}" aria-pressed="${locked}" aria-label="${locked ? 'Unlock' : 'Lock'} the share of ${esc(title)}" title="${locked ? 'Locked: other edits leave this share alone. Click to unlock.' : 'Lock this share so editing another one leaves it alone'}">${locked ? ICONS.lock : ICONS.unlock}</button>
            </div>`
          : '<span class="pctbox pctbox--off muted small">Not live</span>'
      }
    </div>`;
  };
  const overrides = [];
  for (const p of ph) {
    const d = p.decision || run.lab.results[p.variant_id]?.decision;
    const on = form.items.includes(p.variant_id);
    if (on && d !== 'promote') overrides.push(`${p.title}: the lab said ${DECISION_COPY[d]?.label.toLowerCase() || d}, you send it live.`);
    if (!on && d === 'promote') overrides.push(`${p.title}: the lab said promote, you keep it out.`);
  }
  return `<p class="panel__lede">${xp('golive-split')}These variants passed their checks and were scored by shoppers. Pick which ones real visitors see and what share of visitors each one gets. Your current shop always stays in the test as the baseline.</p>
  <div class="golive">
    <div class="golive__head"><span>Version · lab score${xp('labscore')}</span><span>Share of visitors</span></div>
    ${row('control', 'Current shop', '<span class="muted small">Baseline, always included</span>', true, true)}
    ${ph
      .map((p) => {
        const r = run.lab.results[p.variant_id];
        const d = p.decision || r?.decision;
        return row(p.variant_id, p.title, `<span class="golive-row__lab">${r ? labScoreHtml(r) : '<span class="muted small">Not scored</span>'}${chip(`Lab: ${DECISION_COPY[d]?.label || d}`, DECISION_COPY[d]?.tone)}${belowBarChip(run, p.variant_id)}</span>`, form.items.includes(p.variant_id), false);
      })
      .join('')}
  </div>
  <div class="split-tools">
    <span class="split-total${ok ? '' : ' is-bad'}" data-split-total="${total}">Total <b>${total}%</b>${ok ? '' : total !== 100 ? `, should be 100%` : ''}</span>
    <button type="button" class="btn btn--sm btn--ghost" data-action="split-even">Split evenly</button>
  </div>
  <div class="split" aria-hidden="true">${live
    .filter((id) => (Number(pctOf(id)) || 0) > 0)
    .map((id) => `<span class="split__seg${id === 'control' ? ' split__seg--control' : ''}" style="flex:${Number(pctOf(id)) || 0}" title="${esc(name(id))}: ${pctOf(id)}%"><span>${pctOf(id)}%</span></span>`)
    .join('')}</div>
  <p class="split-say" id="split-say">${esc(splitSentence(live, form.pct, name))}</p>
  <p class="muted small">Change one share and the others adjust to keep the total at 100%. Lock a share to keep it fixed.${free.length <= 1 && live.length > 1 ? ' Unlock another version to change this one.' : ''}</p>
  ${overrides.length ? `<div class="note note--people">${ICONS.person}<span><b>You’re overriding the lab.</b>${xp('golive-overrides')} ${overrides.map(esc).join(' ')}</span></div>` : ''}
  ${waiting.length ? `<p class="muted small">Not ready yet: ${waiting.map((p) => `${esc(p.title)} (${p.phase === 'voting' ? 'shoppers still voting' : 'still building'})`).join(', ')}.</p>` : ''}
  ${unbuiltGroup(run, unbuilt)}`;
}

function winnerBody(run, form, results) {
  const w = form.items[0];
  const isControl = !w || w === 'control';
  return `<p class="panel__lede">${xp('winner')}Ending the test sends every visitor to the version you pick. Pick the one with the best add-to-cart rate, or keep your current shop if nothing beats it.</p>
  ${resultsNote(results)}
  ${noiseNote(run, results)}
  ${armCards(run, results, { selectable: true, selected: w })}
  <label class="check check--toggle adopt${isControl ? ' is-disabled' : ''}">
    <input type="checkbox" id="winner-adopt" data-bind="forms.winner.adopt"${attr('checked', !isControl && form.adopt !== false)}${attr('disabled', isControl)}>
    <span class="switch__track" aria-hidden="true"></span>
    <span><b>Make it permanent</b>${xp('adopt')}<br><span class="muted">${
      isControl
        ? 'You are keeping your current shop, so there is nothing to add.'
        : `${esc(run.phases[w]?.title || w)} becomes part of your shop for every visitor, after the test too. Future runs know your shop has it and won’t suggest it again.`
    }</span></span>
  </label>`;
}

export function renderPanel(run, S) {
  const gate = S.ui.panel;
  if (!gate || !GATE_COPY[gate]) return '';
  const copy = GATE_COPY[gate];
  const form = S.ui.forms[gate];
  const pending = run.pendingGate === gate;
  const done = run.approvals[gate];
  const body =
    gate === 'competitors' ? competitorsBody(run, form, S.ui) : gate === 'patterns' ? patternsBody(run, form) : gate === 'golive' ? goliveBody(run, form) : winnerBody(run, form, S.results);
  const n = gate === 'winner' ? 1 : form.items.length;
  const blocked = gate === 'golive' && !isValidSplit(['control', ...form.items], form.pct);
  const cta = gate === 'competitors' ? `Approve ${n} ${n === 1 ? 'shop' : 'shops'}` : gate === 'patterns' ? `Build ${n} ${n === 1 ? 'idea' : 'ideas'}` : copy.cta;
  return `<div class="scrim" data-action="close-panel"></div>
  <section class="panel" role="dialog" aria-modal="true" aria-labelledby="panel-title" data-panel="${gate}" data-gate="${gate}">
    <header class="panel__head">
      <div>
        <p class="panel__step"><span class="role role--people" aria-hidden="true"></span>Your approval ${copy.n} of 4</p>
        ${headline(`${copy.title}.`, 'h2', 'h1').replace('<h2 class="h1"', '<h2 class="h1" id="panel-title"')}
      </div>
      <span class="panel__tools">
        <button type="button" class="xp-toggle xp-toggle--panel${S.ui.explain ? ' is-on' : ''}" data-action="toggle-explain" aria-pressed="${S.ui.explain}" title="Explain each part of this decision (press ?)" aria-label="Explain">${HELP}<span>Explain</span><kbd>?</kbd></button>
        <button type="button" class="icon-btn" data-action="close-panel" aria-label="Close">${ICONS.close}</button>
      </span>
    </header>
    <div class="panel__body">
      ${done && !pending ? `<div class="note note--people">${ICONS.person}<span>${done.approved ? 'Approved' : 'Stopped'} by ${esc(done.by)}. This step is closed.</span></div>` : ''}
      ${body}
    </div>
    <footer class="panel__foot">
      ${S.ui.panelError ? `<p class="field__error" role="alert">${esc(S.ui.panelError)}</p>` : ''}
      <div class="panel__fields">
        <div class="field field--sm"><label for="appr-by">Approving as</label><input id="appr-by" name="by" data-bind="by" autocomplete="name"${attr('value', S.ui.by)}></div>
        <div class="field field--sm field--grow"><label for="appr-comment">Note <span class="muted">(optional)</span></label><input id="appr-comment" name="comment" data-bind="forms.${gate}.comment" placeholder="Why you decided this"${attr('value', form.comment)}></div>
      </div>
      <div class="panel__actions">
        <button type="button" class="btn btn--quiet btn--danger" data-action="reject" data-gate="${gate}"${attr('disabled', !pending || S.ui.submitting)}>Stop the run</button>
        <button type="button" class="uip-cta btn-cta" data-action="approve" data-gate="${gate}"${attr('disabled', !pending || S.ui.submitting || blocked || (gate !== 'winner' && n === 0))}>${S.ui.submitting ? 'Saving…' : esc(cta)}</button>
      </div>
    </footer>
  </section>`;
}
