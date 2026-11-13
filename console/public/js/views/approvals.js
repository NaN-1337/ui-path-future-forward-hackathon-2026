// The four approvals, each as a focused slide-over. Form state lives in S.ui.forms[gate]; it is sent to /api/runs/:id/approve/:gate.
import { esc, attr } from '../dom.js';
import { GATE_COPY, statusIcon, chip, host, prob, DECISION_COPY, ICONS, headline, pct } from '../ui.js';
import { patternRow } from './stages.js';
import { armCards, resultsNote, liveArms, noiseNote } from './live.js';

/** Default selections the first time a panel opens. */
export function defaultForm(run, gate, results) {
  if (gate === 'competitors') {
    const sites = run.competitors?.sites || [];
    return { items: sites.filter((s) => s.kind !== 'reference').map((s) => s.id), comment: '' };
  }
  if (gate === 'patterns') {
    const pats = [...(run.patterns?.patterns || [])].sort((a, b) => a.rank - b.rank);
    return { items: pats.filter((p) => !p.needs_facts && !p.we_have).slice(0, 3).map((p) => p.id), comment: '', showAll: false };
  }
  if (gate === 'golive') {
    const items = Object.values(run.phases)
      .filter((p) => p.phase === 'scored' && (p.decision || run.lab.results[p.variant_id]?.decision) === 'promote')
      .map((p) => p.variant_id);
    const weights = { control: 1 };
    for (const p of Object.values(run.phases)) weights[p.variant_id] = 1;
    return { items, weights, comment: '' };
  }
  if (gate === 'winner') {
    const arms = liveArms(run, results).filter((a) => a.visitors);
    const best = arms.sort((a, b) => (b.rate || 0) - (a.rate || 0))[0];
    return { items: [best?.id || 'control'], comment: '' };
  }
  return { items: [], comment: '' };
}

function competitorsBody(run, form) {
  const sites = run.competitors?.sites || [];
  return `<p class="panel__lede">The agent found ${sites.length} shops that look like yours. It will capture their home, category, product and cart pages and learn from what they do. It never copies their text or images.</p>
  <div class="pick-list">${sites
    .map((s) => {
      const on = form.items.includes(s.id);
      return `<label class="pick-card${on ? ' is-checked' : ''}" data-key="${esc(s.id)}">
        <input type="checkbox" name="items" value="${esc(s.id)}" data-gate-item="competitors"${attr('checked', on)}>
        <span class="pick-mark" aria-hidden="true"></span>
        <span class="pick-card__body">
          <span class="pick-card__title"><b>${esc(s.name)}</b><span class="muted">${esc(host(s.url))}</span>${s.kind === 'reference' ? chip('Reference only', 'neutral') : ''}${typeof s.score === 'number' ? `<span class="muted small">${Math.round(s.score * 100)}% match</span>` : ''}</span>
          <span class="pick-card__text">${esc(s.reason)}</span>
        </span>
      </label>`;
    })
    .join('')}</div>`;
}

function patternsBody(run, form) {
  const pats = [...(run.patterns?.patterns || [])].sort((a, b) => a.rank - b.rank);
  const shown = form.showAll ? pats : pats.slice(0, 8);
  const n = form.items.length;
  return `<p class="panel__lede">Each idea you pick becomes one variant of your shop. The agent builds it, checks it and lets shoppers compare it with your current shop. Ideas that need facts you don’t have, like real reviews, can’t be picked: we won’t invent them.</p>
  <div class="patterns patterns--pick" data-gallery="patterns-pick">${shown.map((p) => patternRow(run, p, { selectable: true, checked: form.items.includes(p.id), compact: true })).join('')}</div>
  ${pats.length > 8 ? `<button type="button" class="btn btn--ghost block-btn" data-action="gate-show-all">${form.showAll ? 'Show top 8' : `Show all ${pats.length} ideas`}</button>` : ''}
  <p class="panel__count${n > 4 ? ' is-warn' : ''}" data-count>${n} picked. ${n > 4 ? 'More than 4 takes longer and costs more.' : n < 3 ? 'We suggest 3–4.' : 'Good choice.'}</p>`;
}

function goliveBody(run, form) {
  const ph = Object.values(run.phases).filter((p) => p.phase === 'scored');
  const others = Object.values(run.phases).filter((p) => p.phase !== 'scored');
  const weights = form.weights;
  const live = ['control', ...form.items];
  const total = live.reduce((s, id) => s + (Number(weights[id]) || 0), 0) || 1;
  const row = (id, name, extra, checked, disabled) => `<div class="golive-row${checked ? ' is-checked' : ''}" data-key="${esc(id)}">
      <label class="golive-row__pick">
        <input type="checkbox" name="items" value="${esc(id)}" data-gate-item="golive"${attr('checked', checked)}${attr('disabled', disabled)}>
        <span class="pick-mark" aria-hidden="true"></span>
        <span><b>${esc(name)}</b>${extra}</span>
      </label>
      <label class="weight"><span class="sr-only">Traffic weight for ${esc(name)}</span><input type="number" min="0" max="10" step="1" inputmode="numeric" data-weight="${esc(id)}" value="${esc(weights[id] ?? 1)}"${attr('disabled', !checked)}><span class="weight__pct">${checked ? pct((Number(weights[id]) || 0) / total) : '–'}</span></label>
    </div>`;
  const overrides = [];
  for (const p of ph) {
    const d = p.decision || run.lab.results[p.variant_id]?.decision;
    const on = form.items.includes(p.variant_id);
    if (on && d !== 'promote') overrides.push(`${p.title}: the lab said ${DECISION_COPY[d]?.label.toLowerCase() || d}, you send it live.`);
    if (!on && d === 'promote') overrides.push(`${p.title}: the lab said promote, you keep it out.`);
  }
  return `<p class="panel__lede">These variants passed their checks and were scored by shoppers. Pick which ones real visitors see and how to split the traffic. Your current shop always stays in the test as the baseline.</p>
  <div class="golive">
    <div class="golive__head"><span>Version</span><span>Traffic weight</span></div>
    ${row('control', 'Current shop', '<span class="muted small">Baseline, always included</span>', true, true)}
    ${ph
      .map((p) => {
        const r = run.lab.results[p.variant_id];
        const d = p.decision || r?.decision;
        return row(p.variant_id, p.title, `<span class="golive-row__lab"><span class="prob-inline">P ${prob(r?.probability)}</span>${chip(`Lab: ${DECISION_COPY[d]?.label || d}`, DECISION_COPY[d]?.tone)}</span>`, form.items.includes(p.variant_id), false);
      })
      .join('')}
  </div>
  <div class="split" aria-label="Traffic split preview">${live
    .filter((id) => (Number(weights[id]) || 0) > 0)
    .map((id, i) => `<span class="split__seg${id === 'control' ? ' split__seg--control' : ''}" style="flex:${Number(weights[id]) || 0}" title="${esc(id)}"><span>${pct((Number(weights[id]) || 0) / total)}</span></span>`)
    .join('')}</div>
  ${overrides.length ? `<div class="note note--people">${ICONS.person}<span><b>You’re overriding the lab.</b> ${overrides.map(esc).join(' ')}</span></div>` : ''}
  ${others.length ? `<p class="muted small">Not available: ${others.map((p) => `${esc(p.title)} (${p.phase === 'blocked' ? 'needs facts' : p.phase === 'failed' ? 'failed its checks' : 'not scored'})`).join(', ')}.</p>` : ''}`;
}

function winnerBody(run, form, results) {
  return `<p class="panel__lede">Ending the test sends every visitor to the version you pick. Pick the one with the best add-to-cart rate, or keep your current shop if nothing beats it.</p>
  ${resultsNote(results)}
  ${noiseNote(run, results)}
  ${armCards(run, results, { selectable: true, selected: form.items[0] })}`;
}

export function renderPanel(run, S) {
  const gate = S.ui.panel;
  if (!gate || !GATE_COPY[gate]) return '';
  const copy = GATE_COPY[gate];
  const form = S.ui.forms[gate];
  const pending = run.pendingGate === gate;
  const done = run.approvals[gate];
  const body =
    gate === 'competitors' ? competitorsBody(run, form) : gate === 'patterns' ? patternsBody(run, form) : gate === 'golive' ? goliveBody(run, form) : winnerBody(run, form, S.results);
  const n = gate === 'winner' ? 1 : form.items.length;
  const cta = gate === 'competitors' ? `Approve ${n} ${n === 1 ? 'shop' : 'shops'}` : gate === 'patterns' ? `Build ${n} ${n === 1 ? 'idea' : 'ideas'}` : copy.cta;
  return `<div class="scrim" data-action="close-panel"></div>
  <section class="panel" role="dialog" aria-modal="true" aria-labelledby="panel-title" data-panel="${gate}" data-gate="${gate}">
    <header class="panel__head">
      <div>
        <p class="panel__step"><span class="role role--people" aria-hidden="true"></span>Your approval ${copy.n} of 4</p>
        ${headline(`${copy.title}.`, 'h2', 'h1').replace('<h2 class="h1"', '<h2 class="h1" id="panel-title"')}
      </div>
      <button type="button" class="icon-btn" data-action="close-panel" aria-label="Close">${ICONS.close}</button>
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
        <button type="button" class="uip-cta btn-cta" data-action="approve" data-gate="${gate}"${attr('disabled', !pending || S.ui.submitting || (gate !== 'winner' && n === 0))}>${S.ui.submitting ? 'Saving…' : esc(cta)}</button>
      </div>
    </footer>
  </section>`;
}
