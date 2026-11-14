// Live test: real visitors split across the approved arms. Results come from the shop's /api/results.
import { esc } from '../dom.js';
import { statusIcon, pct, num, variantName, ICONS, clock, chip, skeleton } from '../ui.js';
import { viewHead } from './stages.js';
import { xp, noiseFloor } from '../explain.js';
import { foldButton, foldBody } from '../fold.js';
import { autoAdoptCheck } from '../autoadopt.js';

/** Scheduled run on autopilot: where the live numbers stand against the winner rule, and who picks the winner. */
export function autoAdoptNote(run, results) {
  const rule = run.brief?.options?.autopilot;
  if (!rule?.enabled || run.brief?.trigger !== 'scheduled') return '';
  const w = run.approvals.winner;
  if (w?.by === 'auto-rule') return `<div class="note note--agent live-auto" data-key="auto-adopt">${statusIcon('done', { size: 'sm' })}<span>${esc(w.comment || 'Made permanent automatically by your rule.')}${xp('auto-adopt-progress')}</span></div>`;
  if (w?.approved || !results?.reachable) return '';
  const status = results?.experiment?.status || run.experiment?.status || 'live';
  const arms = liveArms(run, results).map((a) => ({ variant_id: a.id, visitors: a.visitors || 0, add_to_cart: a.add_to_cart || 0, paused: a.paused }));
  const c = autoAdoptCheck({ arms, status, rule });
  if (!rule.auto_adopt_winner || run.autopilot?.enabled === false) {
    return `<div class="note note--agent live-auto" data-key="auto-adopt">${statusIcon(c.ok ? 'waiting' : 'pending', { size: 'sm' })}<span><b>${esc(c.ok ? 'Clear winner found — waiting for you to make it permanent.' : c.reason)}</b> You pick the winner: automatic winners are off for this shop.${xp('auto-adopt-progress')}</span></div>`;
  }
  const set = `Your rule (set by ${rule.winner_set_by || rule.set_by || 'the owner'}${rule.winner_set_at || rule.set_at ? ` on ${String(rule.winner_set_at || rule.set_at).slice(0, 10)}` : ''}) makes a clear winner permanent at ${Math.round((rule.min_confidence ?? 0.95) * 100)}% sure and ${num(rule.min_visitors_per_version ?? 1000)} visitors per version; with none after ${rule.max_live_days ?? 14} days, your shop stays as it is.`;
  return `<div class="note note--agent live-auto" data-key="auto-adopt">${statusIcon(c.ok ? 'running' : 'pending', { size: 'sm' })}<span><b>${esc(c.ok ? 'A clear winner: making it permanent within a minute.' : c.reason)}</b> ${esc(set)} Until then you can pick the winner yourself.${xp('auto-adopt-progress')}</span></div>`;
}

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

/**
 * One card per live arm, under one heading that says what the big number is ("Add-to-cart rate per version"). Folded (the
 * default): name, a status row that is always there (leading/paused/winner, or empty) so every card has the same height,
 * the rate, its likely range (bar and words) and visitors. Details: page views, add-to-cart count, traffic share, the difference from your shop and
 * how to read the range. In the winner panel the card's top is the radio label; Details sits outside it.
 */
export function armCards(run, results, { selectable = false, selected = null } = {}) {
  const arms = liveArms(run, results);
  const maxHi = Math.max(0.05, ...arms.map((a) => a.ci_high || a.rate || 0));
  const scale = Math.min(1, Math.ceil((maxHi * 1.15) / 0.05) * 0.05);
  const ctrl = arms.find((a) => a.id === 'control');
  const best = arms.filter((a) => a.visitors && !a.paused).sort((a, b) => (b.rate || 0) - (a.rate || 0))[0];
  const winner = run.approvals.winner?.approved ? run.approvals.winner.items[0] : null;
  const nf = noiseFloor(arms);
  const early = !nf || nf.pts == null || nf.gap < nf.pts;
  const where = selectable ? 'pick' : '';
  return `<p class="live-arms__head" data-key="arms-head-${selectable ? 'pick' : 'view'}">Add-to-cart rate per version</p>
  <div class="arms" data-key="arms-${selectable ? 'pick' : 'view'}">${selectable ? '' : xp('arms', { corner: true })}${arms
    .map((a) => {
      const diff = a.id !== 'control' && ctrl?.visitors && a.visitors ? (a.rate - ctrl.rate) * 100 : null;
      const pos = (x) => `${Math.min(100, ((x || 0) / scale) * 100).toFixed(1)}%`;
      const leading = best && best.id === a.id && arms.length > 1 && a.visitors;
      const key = `arm:${run.run_id}:${a.id}`;
      const top = `
        <div class="arm__head">
          <span class="arm__name" title="${esc(a.name)}">${a.id === 'control' ? '<span class="arm__swatch arm__swatch--control"></span>' : '<span class="arm__swatch"></span>'}<span class="arm__nametext">${esc(a.name)}</span></span>
          <span class="arm__state">${a.paused ? `<span class="tag tag--fail">${ICONS.pause}Paused by kill switch</span>` : winner === a.id ? `<span class="tag tag--people">${ICONS.check}Winner</span>` : leading ? `<span class="tag${early ? ' tag--early' : ''}" title="${early ? 'Highest so far, but the lead is smaller than the noise. More visitors could change it.' : 'Highest so far, by more than the noise level.'}">${early ? 'Leading, too early' : 'Leading'}</span>` : ''}</span>
        </div>
        <div class="arm__rate"><span class="bignum" aria-label="Add-to-cart rate ${a.visitors ? pct(a.rate, 1) : 'not known yet'}">${a.visitors ? pct(a.rate, 1) : '–'}</span></div>
        <div class="ci" role="img" aria-label="${a.visitors ? `Likely between ${pct(a.ci_low, 1)} and ${pct(a.ci_high, 1)}` : 'No visitors yet'}">
          <div class="ci__track">${a.visitors ? `<span class="ci__band" style="left:${pos(a.ci_low)};width:calc(${pos(a.ci_high)} - ${pos(a.ci_low)})"></span><i class="ci__dot" style="left:${pos(a.rate)}"></i>` : ''}</div>
        </div>
        <p class="arm__range">${a.visitors ? `Likely between <b>${pct(a.ci_low, 1)}</b> and <b>${pct(a.ci_high, 1)}</b>` : 'The likely range shows once visitors arrive'}</p>`;
      const foot = `<div class="arm__foot"><span class="arm__visitors"><b>${num(a.visitors ?? 0)}</b> ${(a.visitors ?? 0) === 1 ? 'visitor' : 'visitors'}</span>${foldButton(key, { name: a.name, where })}</div>`;
      const more = `
        <dl class="arm__stats">
          <div title="Pages those visitors opened; one visitor can make many views"><dt>Page views</dt><dd>${num(a.views ?? 0)}</dd></div>
          <div title="Visitors who put at least one item in the cart"><dt>Added to cart</dt><dd>${num(a.add_to_cart ?? 0)}</dd></div>
          <div title="Share of new visitors sent to this version"><dt>Traffic</dt><dd>${pct(a.share)}</dd></div>
          <div class="arm__vs" title="Difference in add-to-cart rate from your current shop, in percentage points"><dt>vs current shop</dt><dd>${a.id === 'control' ? 'Baseline' : diff == null ? '–' : `${diff >= 0 ? '+' : ''}${diff.toFixed(1)} points`}</dd></div>
        </dl>
        <p class="arm__note">${a.visitors ? `${num(a.add_to_cart ?? 0)} of ${num(a.visitors)} visitors added to cart. The bar runs from 0% to ${pct(scale)}: the dot is the rate so far, the band the 95% range the true rate is likely in.` : 'No visitors yet.'}${a.paused ? ' The kill switch paused this version: new visitors no longer see it.' : ''}</p>`;
      const cls = `arm${a.id === 'control' ? ' arm--control' : ''}${a.paused ? ' is-paused' : ''}${selected === a.id ? ' is-checked' : ''}`;
      return selectable
        ? `<div class="${cls} arm--pick" data-key="${esc(a.id)}"><label class="arm__pickarea"><input type="radio" name="winner" value="${esc(a.id)}" data-gate-item="winner"${selected === a.id ? ' checked' : ''}><span class="pick-mark" aria-hidden="true"></span>${top}</label>${foot}${foldBody(key, more, { where, cls: 'arm__more' })}</div>`
        : `<article class="${cls}" data-key="${esc(a.id)}">${top}${foot}${foldBody(key, more, { where, cls: 'arm__more' })}</article>`;
    })
    .join('')}</div>`;
}

/** Plain-words warning about noise: how big a difference has to be before it means anything. */
export function noiseNote(run, results) {
  const arms = liveArms(run, results);
  const nf = noiseFloor(arms);
  if (!results?.reachable || !nf) return '';
  if (nf.pts == null) return `<div class="note note--warn noise">${statusIcon('warn', { size: 'sm' })}<span><b>Too early to call.</b> No visitor has added to cart yet, so there is nothing to compare.</span></div>`;
  const leader = variantName(run, nf.leader);
  const pts = nf.pts.toFixed(1);
  if (nf.gap < nf.pts) {
    return `<div class="note note--warn noise">${statusIcon('warn', { size: 'sm' })}<span><b>Too early to call a winner.</b> With ${num(nf.n)} visitors per version, differences under ${pts} points are noise. ${esc(leader)} leads by ${nf.gap.toFixed(1)} points, which more visitors could still flip.</span></div>`;
  }
  return `<div class="note noise">${statusIcon('done', { size: 'sm' })}<span><b>A real lead is showing.</b> With ${num(nf.n)} visitors per version, differences under ${pts} points are noise. ${esc(leader)} leads by ${nf.gap.toFixed(1)} points, more than that.</span></div>`;
}

export function resultsNote(results, ended = false) {
  if (!results) return skeleton({ lines: 1, title: false });
  if (ended && results.reachable) return `<p class="muted small live-updated">The test has ended. These are the final numbers.</p>`;
  if (!results.reachable) return `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>We can’t reach the shop at ${esc(results.url?.replace(/\/api.*$/, '') || '')} right now (${esc(results.error || 'no answer')}). The numbers update as soon as it answers.</span></div>`;
  return `<p class="muted small live-updated">${statusIcon('running', { size: 'xs', label: false })}Updates every few seconds. Last update ${esc(clock(results.updated_at || new Date().toISOString()))}.</p>`;
}

export function renderLive(run, S) {
  const go = run.approvals.golive;
  // The run's own shop: its public brief URL (a localhost brief, e.g. an old Poteca run, falls back to the console's public shop).
  const own = String(run.brief?.shop_url || '');
  const pub = own && !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(own) ? own : S.config.publicShopUrl;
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
        ${xp('golive', { corner: true })}
        <div class="live-summary__row">
          ${status === 'live' ? `<span class="pill pill--test">${statusIcon('running', { size: 'sm', label: false })}<span>Live</span></span>` : status === 'paused' ? `<span class="pill pill--failed">${statusIcon('paused', { size: 'sm', label: false })}<span>Paused</span></span>` : `<span class="pill pill--done">${statusIcon('done', { size: 'sm', label: false })}<span>Ended</span></span>`}
          <span class="live-summary__total"><b>${num(total)}</b> visitors so far</span>
          ${Object.keys(go.overrides || {}).length ? chip(`You overrode the lab on ${Object.keys(go.overrides).length}`, 'people') : ''}
        </div>
        ${resultsNote(results, status === 'ended')}
        ${noiseNote(run, results)}
        ${autoAdoptNote(run, results)}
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
