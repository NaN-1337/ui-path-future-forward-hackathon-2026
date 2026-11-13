// Live test: real visitors split across the approved arms. Results come from the shop's /api/results.
import { esc } from '../dom.js';
import { statusIcon, pct, num, variantName, ICONS, clock, chip } from '../ui.js';
import { viewHead } from './stages.js';

/** Arms in a stable order (control first), joined with weights and kill-switch flags. */
export function liveArms(run, results) {
  const split = run.approvals.golive?.split || {};
  const expArms = results?.experiment?.arms || run.experiment?.arms || [];
  const ids = [...new Set(['control', ...Object.keys(split), ...expArms.map((a) => a.variant_id), ...(results?.arms || []).map((a) => a.variant_id)])].filter(
    (id) => id === 'control' || split[id] != null || expArms.some((a) => a.variant_id === id),
  );
  const totalW = ids.reduce((s, id) => s + (split[id] ?? expArms.find((a) => a.variant_id === id)?.weight ?? 0), 0) || 1;
  return ids.map((id) => {
    const r = (results?.arms || []).find((a) => a.variant_id === id) || {};
    const e = expArms.find((a) => a.variant_id === id) || {};
    const w = split[id] ?? e.weight ?? 0;
    return { id, name: variantName(run, id), share: w / totalW, paused: Boolean(e.paused), ...r };
  });
}

export function armCards(run, results, { selectable = false, selected = null } = {}) {
  const arms = liveArms(run, results);
  const maxHi = Math.max(0.05, ...arms.map((a) => a.ci_high || a.rate || 0));
  const scale = Math.min(1, Math.ceil((maxHi * 1.15) / 0.05) * 0.05);
  const ctrl = arms.find((a) => a.id === 'control');
  const best = arms.filter((a) => a.visitors).sort((a, b) => (b.rate || 0) - (a.rate || 0))[0];
  const winner = run.approvals.winner?.approved ? run.approvals.winner.items[0] : null;
  return `<div class="arms">${arms
    .map((a) => {
      const diff = a.id !== 'control' && ctrl?.visitors && a.visitors ? (a.rate - ctrl.rate) * 100 : null;
      const pos = (x) => `${Math.min(100, ((x || 0) / scale) * 100).toFixed(1)}%`;
      const inner = `
        <div class="arm__head">
          <span class="arm__name">${a.id === 'control' ? '<span class="arm__swatch arm__swatch--control"></span>' : '<span class="arm__swatch"></span>'}${esc(a.name)}</span>
          ${a.paused ? `<span class="tag tag--fail">${ICONS.pause}Paused by kill switch</span>` : winner === a.id ? `<span class="tag tag--people">${ICONS.check}Winner</span>` : best && best.id === a.id && arms.length > 1 && a.visitors ? '<span class="tag">Leading</span>' : ''}
        </div>
        <div class="arm__rate"><span class="bignum">${a.visitors ? pct(a.rate, 1) : '–'}</span><span class="bignum__label">add to cart</span></div>
        <div class="ci" role="img" aria-label="95% interval ${pct(a.ci_low, 1)} to ${pct(a.ci_high, 1)}">
          <div class="ci__track">${a.visitors ? `<span class="ci__band" style="left:${pos(a.ci_low)};width:calc(${pos(a.ci_high)} - ${pos(a.ci_low)})"></span><i class="ci__dot" style="left:${pos(a.rate)}"></i>` : ''}</div>
          <div class="ci__ticks"><span>0%</span><span>${pct(scale)}</span></div>
        </div>
        <dl class="arm__stats">
          <div><dt>Visitors</dt><dd>${num(a.visitors ?? 0)}</dd></div>
          <div><dt>Added to cart</dt><dd>${num(a.add_to_cart ?? 0)}</dd></div>
          <div><dt>Traffic</dt><dd>${pct(a.share)}</dd></div>
          <div><dt>vs current</dt><dd>${diff == null ? '–' : `${diff >= 0 ? '+' : ''}${diff.toFixed(1)} pts`}</dd></div>
        </dl>
        <p class="muted small">95% interval ${a.visitors ? `${pct(a.ci_low, 1)} to ${pct(a.ci_high, 1)}` : 'once visitors arrive'}</p>`;
      const cls = `arm${a.id === 'control' ? ' arm--control' : ''}${a.paused ? ' is-paused' : ''}${selected === a.id ? ' is-checked' : ''}`;
      return selectable
        ? `<label class="${cls} arm--pick" data-key="${esc(a.id)}"><input type="radio" name="winner" value="${esc(a.id)}" data-gate-item="winner"${selected === a.id ? ' checked' : ''}><span class="pick-mark" aria-hidden="true"></span>${inner}</label>`
        : `<article class="${cls}" data-key="${esc(a.id)}">${inner}</article>`;
    })
    .join('')}</div>`;
}

export function resultsNote(results, ended = false) {
  if (!results) return `<p class="muted small">Loading live results…</p>`;
  if (ended && results.reachable) return `<p class="muted small live-updated">The test has ended. These are the final numbers. Primary metric: add to cart.</p>`;
  if (!results.reachable) return `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>We can’t reach the shop at ${esc(results.url?.replace(/\/api.*$/, '') || '')} right now (${esc(results.error || 'no answer')}). The numbers update as soon as it answers.</span></div>`;
  return `<p class="muted small live-updated">${statusIcon('running', { size: 'xs', label: false })}Updates every few seconds. Last update ${esc(clock(results.updated_at || new Date().toISOString()))}. Primary metric: add to cart.</p>`;
}

export function renderLive(run, S) {
  const go = run.approvals.golive;
  const pub = S.config.publicShopUrl;
  const head = viewHead('Live test', 'Real visitors are split across the versions you approved. Each one sees a single version, and every add to cart is counted.');
  if (!go?.approved) {
    return `<section class="view">${head}<div class="card empty-card">${
      run.pendingGate === 'golive'
        ? `<p class="h3">Nothing is live yet</p><p class="muted">The lab is done. Choose which variants real visitors see and how to split the traffic.</p>`
        : `<p class="muted">The live test starts after you approve go-live.</p>`
    }</div></section>`;
  }
  const status = S.results?.experiment?.status || run.experiment?.status || (run.status === 'done' ? 'ended' : 'live');
  const results = S.results;
  const total = (results?.arms || []).reduce((s, a) => s + (a.visitors || 0), 0);
  return `<section class="view view--live">
    ${head}
    <div class="live-top">
      <div class="card live-summary">
        <div class="live-summary__row">
          ${status === 'live' ? `<span class="pill pill--test">${statusIcon('running', { size: 'sm', label: false })}<span>Live</span></span>` : status === 'paused' ? `<span class="pill pill--failed">${statusIcon('paused', { size: 'sm', label: false })}<span>Paused</span></span>` : `<span class="pill pill--done">${statusIcon('done', { size: 'sm', label: false })}<span>Ended</span></span>`}
          <span class="live-summary__total"><b>${num(total)}</b> visitors so far</span>
          ${Object.keys(go.overrides || {}).length ? chip(`You overrode the lab on ${Object.keys(go.overrides).length}`, 'people') : ''}
        </div>
        ${resultsNote(results, status === 'ended')}
        ${run.pendingGate === 'winner' ? `<div class="live-summary__cta"><p>Seen enough? End the test and keep the version that works best.</p><button type="button" class="uip-cta btn-cta" data-action="open-gate" data-gate="winner">Pick winner</button></div>` : ''}
      </div>
      <div class="card qr-card">
        <img src="/api/qr.svg?run=${encodeURIComponent(run.run_id || run.brief?.run_id || "")}" width="132" height="132" alt="QR code for ${esc(pub)}">
        <div>
          <p class="h4">Try it from your phone</p>
          <p class="muted small">Scan to visit the shop. You get one of the live versions.</p>
          <a class="link" href="${esc(pub)}" target="_blank" rel="noopener noreferrer">${esc(pub.replace(/^https?:\/\//, ''))}${ICONS.external}</a>
          <a class="link link--quiet" href="${esc(pub.replace(/\/$/, ''))}/dashboard" target="_blank" rel="noopener noreferrer">Shop dashboard${ICONS.external}</a>
        </div>
      </div>
    </div>
    ${armCards(run, results)}
  </section>`;
}
