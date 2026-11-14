// Shops (/shops): "Connect your shop" as a three-step stepper (address, about the shop, confirm), then every shop the
// agent can work on with its last run and its schedule. A shop's page (/shops/<id>): its four run settings, "Start a
// run now", automatic runs (off / daily / weekly / every 2 weeks / monthly, time of day, next run, cost per run, the
// latest triggers) and the shop's runs. Settings and schedules live in state/shops/<id>.json on the server.
import { esc, attr } from '../dom.js';
import { statusIcon, statusPill, chip, host, dateTime, num, money, headline, ICONS, GATE_COPY, safeHref, triggerBadge } from '../ui.js';
import { estimate, dollars, shoppersValue, SHOPPERS_MIN, SHOPPERS_MAX } from '../estimate.js';
import { dropdown } from '../dropdown.js';
import { xp } from '../explain.js';
import { EVERY, WEEKDAYS, describeSchedule, whenText } from '../schedule.js';
import { runsTable } from './overview.js';

const CAPABILITY = {
  full: { label: 'Full loop', tone: 'done', title: 'Runs on the Splitpath engine: discovery, patterns, building, the lab, live tests and adopting winners.' },
  analysis: { label: 'Analysis only', tone: 'neutral', title: 'Discovery, patterns and the lab’s screenshot comparison of the current site. Building and live tests need the Splitpath snippet.' },
};
export const capabilityChip = (cap) => chip(CAPABILITY[cap]?.label || cap, CAPABILITY[cap]?.tone, ` title="${esc(CAPABILITY[cap]?.title || '')}"`);
export const ANALYSIS_NOTE = 'Analysis only: build and live test need the Splitpath snippet.';
const PRESETS = [10, 20, 50, 100];
const SEG_LABEL = { off: 'Off', daily: 'Daily', weekly: 'Weekly', biweekly: 'Every 2 weeks', monthly: 'Monthly' };
const PRICE = { budget: 'Budget', mid: 'Mid-range', premium: 'Premium' };

export function healthLine(h) {
  if (!h) return `<span class="health">${statusIcon('pending', { size: 'xs', label: false })}<span>Checking…</span></span>`;
  return h.ok
    ? `<span class="health health--ok" title="Answered /healthz in ${h.ms} ms">${statusIcon('done', { size: 'xs', label: false })}<span>Running</span></span>`
    : `<span class="health health--down" title="${esc(h.error || '')}">${statusIcon('failed', { size: 'xs', label: false })}<span>Not running</span></span>`;
}

export function thumb(s, cls = '') {
  if (s.kind === 'external' || !s.thumb) {
    const letter = esc(String(s.name || '?').trim().charAt(0).toUpperCase());
    return `<div class="thumb thumb--blank ${cls}" aria-hidden="true"><span>${letter}</span></div>`;
  }
  const bucket = Math.floor(Date.now() / 600000); // the server caches 10 minutes; the bucket keeps morphing stable
  return `<div class="thumb ${cls}"><img src="${esc(s.thumb)}?t=${bucket}" alt="" loading="lazy" decoding="async" width="320" height="200"></div>`;
}

/** Is this URL one of the shops on this server? (same origin as its public URL) */
export function serverShopFor(url, shops) {
  let origin;
  try {
    origin = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).origin;
  } catch {
    return null;
  }
  return (shops || []).find((s) => {
    try {
      return new URL(s.public_url).origin === origin;
    } catch {
      return false;
    }
  }) || null;
}

// Country and language guessed from the address (the owner can change both in step 2).
const TLD = { ro: ['RO', 'ro'], de: ['DE', 'de'], at: ['AT', 'de'], ch: ['CH', 'de'], fr: ['FR', 'fr'], it: ['IT', 'it'], es: ['ES', 'es'], pl: ['PL', 'pl'], hu: ['HU', 'hu'], nl: ['NL', 'nl'], bg: ['BG', 'bg'], cz: ['CZ', 'cs'], uk: ['GB', 'en'], ie: ['IE', 'en'], us: ['US', 'en'], md: ['MD', 'ro'] };
export function guessLocale(url) {
  try {
    const h = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname;
    return TLD[h.split('.').at(-1)] || null;
  } catch {
    return null;
  }
}

// ---------- connect your shop: the stepper ----------
const CONNECT_STEPS = ['Address', 'About the shop', 'Confirm'];
export const CONNECT_DEFAULT = { step: 1, shop_url: '', name: '', category: '', country: 'RO', language: 'ro', price_positioning: 'mid', error: '', busy: false, match: null };

function stepBar(step) {
  return `<ol class="shp-steps" aria-label="Connect your shop, step ${step} of 3">${CONNECT_STEPS.map((label, i) => {
    const n = i + 1;
    const st = n < step ? 'done' : n === step ? 'now' : 'next';
    return `<li class="shp-steps__s shp-steps__s--${st}"${n === step ? ' aria-current="step"' : ''}><span class="shp-steps__n">${n < step ? ICONS.check : n}</span><span class="shp-steps__label">${esc(label)}</span></li>`;
  }).join('')}</ol>`;
}

function connectBody(S) {
  const c = S.ui.connect;
  const err = c.error ? `<p class="field__error" role="alert">${esc(c.error)}</p>` : '';
  if (c.step === 1) {
    const m = c.match;
    return `<form class="shp-connect__body" data-form="connect" data-key="cstep-1" novalidate>
      <div class="field field--hero">
        <label for="connect-url">Your shop’s address${xp('connect-url')}</label>
        <div class="shp-connect__row">
          <input id="connect-url" type="url" inputmode="url" autocomplete="url" placeholder="https://myshop.ro" data-bind="connect.shop_url"${attr('value', c.shop_url)} aria-describedby="connect-url-hint">
          <button type="submit" class="btn">Continue${ICONS.chevron}</button>
        </div>
        ${err || (m
          ? `<p class="field__hint" id="connect-url-hint">${capabilityChip('full')} <b>${esc(m.name)}</b> is already on this server, with the whole loop. <a class="link" href="/shops/${encodeURIComponent(m.id)}" data-nav>Open ${esc(m.name)}</a></p>`
          : '<p class="field__hint" id="connect-url-hint">The public address shoppers use. The agent only reads public pages.</p>')}
      </div>
    </form>`;
  }
  if (c.step === 2) {
    const radio = (value, label) => `<label class="seg__opt"><input type="radio" name="connect-price" value="${value}" data-bind="connect.price_positioning"${attr('checked', c.price_positioning === value)}><span>${label}</span></label>`;
    return `<form class="shp-connect__body" data-form="connect" data-key="cstep-2" novalidate>
      <p class="shp-connect__for">${ICONS.shop}<span>${esc(host(c.shop_url))}</span><button type="button" class="link link--quiet small" data-action="connect-back" data-step="1">Change</button></p>
      <div class="shp-connect__grid">
        <div class="field field--wide"><label for="connect-category">What it sells${xp('connect-details')}</label><input id="connect-category" placeholder="Trail running shoes" maxlength="120" data-bind="connect.category"${attr('value', c.category)}><p class="field__hint">In a few words, as a shopper would search for it. The agent looks for shops that sell the same.</p></div>
        <div class="field"><label for="connect-country">Country</label><input id="connect-country" maxlength="2" autocapitalize="characters" data-bind="connect.country"${attr('value', c.country)}><p class="field__hint">Two letters, like RO.</p></div>
        <div class="field"><label for="connect-language">Language</label><input id="connect-language" maxlength="8" data-bind="connect.language"${attr('value', c.language)}><p class="field__hint">Like ro or en.</p></div>
        <fieldset class="field"><legend>Price level</legend><div class="seg">${radio('budget', 'Budget')}${radio('mid', 'Mid-range')}${radio('premium', 'Premium')}</div></fieldset>
        <div class="field"><label for="connect-name">Name in the console <span class="legend-note">Optional</span></label><input id="connect-name" maxlength="80" placeholder="${esc(host(c.shop_url))}" data-bind="connect.name"${attr('value', c.name)}></div>
      </div>
      ${err}
      <div class="shp-connect__nav">
        <button type="button" class="btn btn--ghost" data-action="connect-back" data-step="1">Back</button>
        <button type="submit" class="btn">Continue${ICONS.chevron}</button>
      </div>
    </form>`;
  }
  return `<form class="shp-connect__body" data-form="connect" data-key="cstep-3" novalidate>
    <dl class="stats shp-connect__sum">
      <div><dt>Shop</dt><dd title="${esc(c.shop_url)}">${esc(c.name.trim() || host(c.shop_url))}</dd></div>
      <div><dt>Sells</dt><dd title="${esc(c.category)}">${esc(c.category)}</dd></div>
      <div><dt>Market</dt><dd>${esc(c.country.toUpperCase())} · ${esc(c.language.toLowerCase())}</dd></div>
      <div><dt>Price level</dt><dd>${esc(PRICE[c.price_positioning] || c.price_positioning)}</dd></div>
    </dl>
    <p class="note shp-connect__cap">${capabilityChip('analysis')}<span>This shop is not on this server, so it stays analysis only: the agent finds competitors, spots what they do that you don’t and compares screenshots. Building variants and live tests need the Splitpath snippet.${xp('connect-confirm')}</span></p>
    ${err}
    <div class="shp-connect__nav">
      <button type="button" class="btn btn--ghost" data-action="connect-back" data-step="2">Back</button>
      <button type="submit" class="uip-cta btn-cta${c.busy ? ' is-busy' : ''}"${attr('disabled', c.busy)}>${c.busy ? 'Connecting…' : 'Connect shop'}</button>
    </div>
    <p class="muted small">Next you choose its run settings and, if you like, a schedule. Nothing runs until you say so.</p>
  </form>`;
}

function connectCard(S) {
  return `<section class="card shp-connect" aria-labelledby="connect-title" data-key="connect">
    <div class="card__head"><h2 class="h3" id="connect-title">Connect your shop${xp('connect-shop')}</h2><span class="muted small">Step ${S.ui.connect.step} of 3</span></div>
    ${stepBar(S.ui.connect.step)}
    ${connectBody(S)}
  </section>`;
}

// ---------- the list ----------
function lastRunCell(s) {
  const r = s.latest;
  if (!r) return '<span class="muted">No runs yet</span>';
  const href = `/runs/${encodeURIComponent(r.run_id)}`;
  const gate = r.pendingGate && r.status !== 'error' ? GATE_COPY[r.pendingGate] : null;
  return `<div class="shp-cell">
    <span class="shp-cell__top">${gate ? '' : statusPill(r.status)}${triggerBadge(r, { short: true })}</span>
    <span class="muted small"><a class="link link--quiet" href="${href}" data-nav>${esc(r.run_id)}</a> · ${esc(dateTime(r.created_at))}</span>
    ${gate ? `<a class="shp-attn" href="${href}?approve=${r.pendingGate}" data-nav>${ICONS.bang}Needs you: ${esc(gate.short)}</a>` : ''}
  </div>`;
}
function scheduleCell(s, tz) {
  const p = s.profile;
  if (!p) return '<span class="muted">Not available</span>';
  if (p.every === 'off') return '<span class="muted">Off</span>';
  return `<div class="shp-cell">
    <span class="shp-sched">${ICONS.calendar}<span>${esc(p.schedule_text)}</span></span>
    <span class="small">${p.next_at ? `Next: <b>${esc(whenText(p.next_at, tz))}</b>` : '<span class="muted">No next run</span>'}</span>
    ${p.busy ? `<span class="small shp-warn" title="${esc(p.busy)}">${statusIcon('warn', { size: 'xs', label: false })}<span>Would be skipped now</span></span>` : ''}
  </div>`;
}
function shopRows(list, tz) {
  return list
    .map((s) => {
      const href = `/shops/${encodeURIComponent(s.id)}`;
      const url = safeHref(s.public_url);
      const ok = Boolean(s.profile);
      return `<tr data-key="${esc(s.id)}" class="${ok ? 'row-link' : ''}"${ok ? ` data-href="${href}"` : ''}>
        <td><div class="shp-cell">
          <span class="shp-cell__top">${ok ? `<a class="cell-title" href="${href}" data-nav>${esc(s.name)}</a>` : `<b>${esc(s.name)}</b>`}${capabilityChip(s.capability)}</span>
          <span class="muted small">${esc(s.vertical || '')}${url ? `${s.vertical ? ' · ' : ''}${esc(host(url))}` : ''}</span>
          ${s.kind === 'external' ? '' : healthLine(s.health)}
        </div></td>
        <td>${lastRunCell(s)}</td>
        <td class="num">${num(s.run_count)}</td>
        <td>${scheduleCell(s, tz)}</td>
        <td class="actions">${ok ? `<a class="btn btn--sm btn--ghost" href="${href}" data-nav>Open</a>` : ''}</td>
      </tr>`;
    })
    .join('');
}
function shopTable(list, tz, label) {
  return `<div class="card table-card shp-table">
    <table class="table" aria-label="${esc(label)}">
      <thead><tr><th>Shop</th><th>Last run</th><th class="num">Runs</th><th>Automatic runs</th><th class="actions"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${shopRows(list, tz)}</tbody>
    </table>
  </div>`;
}

export function renderShops(S) {
  const d = S.shops;
  const head = `<header class="page__head">
      ${headline('Shops.')}
      <p class="lede">Connect a shop once. Then start runs from its page, by hand or on a schedule.</p>
    </header>`;
  const list = !d
    ? `<div class="card table-card"><div class="pad">${statusIcon('running')}<span class="muted"> Checking the shops on this server…</span></div></div>`
    : `<section class="block" aria-labelledby="shops-server">
        <div class="block__head"><h2 class="h2" id="shops-server">On this server${xp('shops-list')}</h2><span class="muted">${d.shops.filter((s) => s.health?.ok).length} of ${d.shops.length} running. Full loop: build, lab and live test.</span></div>
        ${shopTable(d.shops, d.tz, 'Shops on this server')}
      </section>
      <section class="block" aria-labelledby="shops-ext">
        <div class="block__head"><h2 class="h2" id="shops-ext">Connected sites</h2><span class="muted">${esc(ANALYSIS_NOTE)}</span></div>
        ${d.external.length ? shopTable(d.external, d.tz, 'Connected sites') : '<div class="card empty-card"><p class="h3">No connected sites yet</p><p class="muted">Connect a shop above and it shows up here, with its runs and schedule.</p></div>'}
      </section>`;
  return `<section class="page page--shops">${head}${connectCard(S)}${list}</section>`;
}

// ---------- one shop ----------
/** The form state for a shop's settings / schedule, from the server's saved values. */
export const settingsForm = (shop) => ({ persona_count: shop.settings.persona_count, lucky: Boolean(shop.settings.lucky), known_competitors: (shop.settings.known_competitors || []).join('\n'), competitors_abroad: shop.settings.competitors_abroad !== false, dirty: false });
export const guardForm = (shop) => ({ ...Object.fromEntries(Object.entries(shop.guards).map(([k, v]) => [k, typeof v === 'number' ? String(v) : v])), dirty: false });
export const scheduleForm = (shop) => ({ every: shop.schedule.every || 'off', weekday: String(shop.schedule.weekday ?? 1), day: String(shop.schedule.day ?? 1), time: shop.schedule.time || '09:00', dirty: false });

function shoppersField(id, f) {
  const n = shoppersValue(f.persona_count);
  const e = estimate(n ?? 20);
  return `<fieldset class="field shp-shoppers">
    <legend>Shoppers in the lab${xp('shoppers')}</legend>
    <div class="shp-shoppers__row">
      <div class="shp-stepper">
        <button type="button" class="shp-stepper__btn" data-action="shoppers-step" data-shop="${esc(id)}" data-dir="-1" aria-label="One shopper fewer"${attr('disabled', n != null && n <= SHOPPERS_MIN)}>${ICONS.minus}</button>
        <input id="persona_count" type="number" inputmode="numeric" min="${SHOPPERS_MIN}" max="${SHOPPERS_MAX}" step="1" data-bind="shopForm.${esc(id)}.persona_count" aria-describedby="shoppers-est"${attr('value', f.persona_count)}${attr('aria-invalid', n == null ? 'true' : false)}>
        <button type="button" class="shp-stepper__btn" data-action="shoppers-step" data-shop="${esc(id)}" data-dir="1" aria-label="One shopper more"${attr('disabled', n != null && n >= SHOPPERS_MAX)}>${ICONS.plus}</button>
      </div>
      <div class="shp-presets" role="group" aria-label="Quick picks">${PRESETS.map((p) => `<button type="button" class="shp-preset${n === p ? ' is-on' : ''}" data-action="shoppers-preset" data-shop="${esc(id)}" data-n="${p}" aria-pressed="${n === p}">${p}</button>`).join('')}</div>
    </div>
    ${
      n == null
        ? `<p class="field__error" id="shoppers-est" role="alert">Pick a whole number from ${SHOPPERS_MIN} to ${SHOPPERS_MAX}.</p>`
        : `<p class="field__hint" id="shoppers-est">≈ ${dollars(e.perVariant[0])}–${dollars(e.perVariant[1])} per variant scored, ≈ ${dollars(e.total[0])}–${dollars(e.total[1])} for a typical run of ~${e.variants} variants. ${n < 20 ? 'Fewer than 20 is quick but noisy.' : n >= 100 ? 'The steadiest score.' : ''}</p>`
    }
  </fieldset>`;
}

function settingsCard(S, d) {
  const id = d.shop.id;
  const f = S.ui.shopForm[id];
  const busy = S.ui.shopBusy[id] === 'settings';
  const err = S.ui.shopError[id]?.settings;
  return `<section class="card shp-card" aria-labelledby="shp-settings-t" data-key="settings">
    <div class="card__head"><h2 class="h3" id="shp-settings-t">Run settings${xp('shop-settings')}</h2><span class="muted small">${d.shop.settings_saved ? 'Used by every run from now on' : 'Defaults until you save'}</span></div>
    <div class="shp-card__body">
      ${shoppersField(id, f)}
      <div class="field">
        <span class="shp-label">I’m feeling lucky${xp('lucky')}</span>
        <label class="switch"><input type="checkbox" id="set-lucky" data-bind="shopForm.${esc(id)}.lucky"${attr('checked', f.lucky)}><span class="switch__track" aria-hidden="true"></span><span>Also learn from top shops in other niches and from published research</span></label>
      </div>
      <div class="field">
        <label for="set-known">Competitors you know${xp('known-competitors')}</label>
        <textarea id="set-known" rows="3" placeholder="4camping.ro, trisport.ro" data-bind="shopForm.${esc(id)}.known_competitors">${esc(f.known_competitors)}</textarea>
        <p class="field__hint">One per line or comma separated. Always on the list; the agent adds up to 5 more on its own.</p>
      </div>
      <div class="field">
        <span class="shp-label">Shops from other countries${xp('new-abroad')}</span>
        <label class="switch"><input type="checkbox" id="set-abroad" data-bind="shopForm.${esc(id)}.competitors_abroad"${attr('checked', f.competitors_abroad)}><span class="switch__track" aria-hidden="true"></span><span>Include shops from other countries</span></label>
        <p class="field__hint">Same-niche shops abroad often show ideas your local rivals don’t have yet. Local shops come first.</p>
      </div>
      <p class="muted small shp-agentpicks">${ICONS.agent}<span>The agent picks the rest: up to 5 competitors to propose and one home, category, product and cart page per shop. The run gets a name from the shop and the time.</span></p>
      ${err ? `<p class="field__error" role="alert">${esc(err)}</p>` : ''}
      <div class="shp-card__foot">
        <button type="button" class="btn${busy ? ' is-busy' : ''}" data-action="shop-save-settings" data-shop="${esc(id)}"${attr('disabled', busy || !f.dirty)}>${busy ? 'Saving…' : 'Save settings'}</button>
        <span class="muted small">${f.dirty ? 'Unsaved changes. Runs use the saved settings.' : d.shop.settings_saved ? `${ICONS.check} Saved` : ''}</span>
      </div>
    </div>
  </section>`;
}

/** "Each run costs roughly $X": the average of this shop's finished runs, else the estimate for its shopper count. */
export function costLine(d) {
  if (d.cost?.average != null) return `Each run of this shop costs roughly <b>${money(d.cost.average)}</b> in AI calls (the average of its ${d.cost.runs} finished ${d.cost.runs === 1 ? 'run' : 'runs'}).`;
  const e = estimate(Number(d.shop.settings.persona_count) || 20);
  return `Each run costs roughly <b>${dollars(e.total[0])}–${dollars(e.total[1])}</b> in AI calls (an estimate for ${d.shop.settings.persona_count} shoppers; no finished run of this shop yet).`;
}
const TRIGGER_TEXT = {
  started: (t) => `Started run <a class="link" href="/runs/${encodeURIComponent(t.run_id)}" data-nav>${esc(t.run_id)}</a>`,
  skipped: (t) => `Skipped: ${esc(t.reason || '')}`,
  failed: (t) => `Did not start: ${esc(t.reason || '')}`,
  planned: (t) => esc(t.reason || 'Planned'),
  paused: (t) => esc(t.reason || 'Schedule paused'),
  live: (t) => `${esc(t.reason || 'Sent live automatically')} <a class="link" href="/runs/${encodeURIComponent(t.run_id)}/live" data-nav>Open run</a>`,
  ended: (t) => `${esc(t.reason || 'Ended automatically')} <a class="link" href="/runs/${encodeURIComponent(t.run_id)}" data-nav>Open run</a>`,
  adopted: (t) => `${esc(t.reason || 'Made permanent automatically')} <a class="link" href="/runs/${encodeURIComponent(t.run_id)}" data-nav>Open run</a>`,
  stopped: (t) => `Stopped run <a class="link" href="/runs/${encodeURIComponent(t.run_id)}" data-nav>${esc(t.run_id)}</a> at its spending limit`,
};
const TRIGGER_ICON = { started: 'done', skipped: 'warn', failed: 'failed', planned: 'pending', paused: 'paused', stopped: 'stopped', adopted: 'done', live: 'running', ended: 'stopped' };

export const autopilotForm = (shop) => ({ enabled: shop.autopilot.enabled ? 'on' : 'off', auto_adopt_winner: Boolean(shop.autopilot.auto_adopt_winner), max_ideas: String(shop.autopilot.max_ideas), min_confidence: String(Math.round(shop.autopilot.min_confidence * 1000) / 10), min_visitors_per_version: String(shop.autopilot.min_visitors_per_version), max_live_days: String(shop.autopilot.max_live_days), dirty: false });

/**
 * Autopilot of scheduled runs: "Run on its own" (on by default) or "Ask me at every step", the rule of each step in
 * plain words, and under it "Automatically make a clear winner permanent" (off by default).
 */
function autopilotBlock(S, d) {
  const id = d.shop.id;
  const a = d.shop.autopilot;
  const f = S.ui.apForm[id];
  const busy = S.ui.shopBusy[id] === 'autopilot';
  const err = S.ui.shopError[id]?.autopilot;
  const on = f.enabled === 'on';
  const n = (key, step, min, max, w = '') => `<input class="shp-ap__num" id="ap-${key}" type="number" inputmode="decimal" step="${step}" min="${min}" max="${max}" data-bind="apForm.${esc(id)}.${key}"${attr('value', f[key])}aria-label="${esc(w)}">`;
  const seg = [['on', 'Run on its own'], ['off', 'Ask me at every step']].map(([v, l]) => `<label class="seg__opt"><input type="radio" name="ap-enabled" value="${v}" data-bind="apForm.${esc(id)}.enabled"${attr('checked', f.enabled === v)}><span>${l}</span></label>`).join('');
  return `<div class="shp-ap" data-key="autopilot">
    <h3 class="h5">Scheduled runs${xp('autopilot')}</h3>
    <div class="seg shp-ap__seg" role="group" aria-label="How scheduled runs go">${seg}</div>
    <p class="field__hint">${
      on
        ? `Each step is approved for you when its checks pass; if one fails, the run waits for you at that step and says why. ${a.enabled && a.set_by ? `Set by <b>${esc(a.set_by)}</b> on ${esc(dateTime(a.set_at))}.` : 'On by default.'} Runs you start by hand always ask.`
        : 'Every scheduled run waits for you at each of the four steps, like a run you start by hand.'
    }</p>
    ${
      on
        ? `<ol class="shp-ap__rules small">
            <li><b>Shops to learn from:</b> the agent’s own selection, when at least 2 shops like yours are on it.</li>
            <li><b>Ideas:</b> the top ${n('max_ideas', 1, 1, 4, 'Ideas to build')} new ideas scoring ${esc(String(d.shop.guards.min_idea_score))} or more (the minimum is under Thresholds), never ones that need facts your shop can’t back.</li>
            <li><b>Go live:</b> only versions that passed every check and the lab recommends without a warning, when the shopper panel was fair. Your current shop keeps 50%. If none passes, the run ends without a live test.</li>
            <li><b>Winner:</b> ${f.auto_adopt_winner ? 'automatic, see below.' : 'you pick it (see below).'}</li>
          </ol>
          <label class="check shp-ap__winner"><input type="checkbox" id="ap-winner" data-bind="apForm.${esc(id)}.auto_adopt_winner"${attr('checked', f.auto_adopt_winner)}><span><b>Automatically make a clear winner permanent</b>${xp('auto-winner')}</span></label>
          <p class="field__hint">${
            f.auto_adopt_winner
              ? `On real visitors only: a version that beats your shop with ${n('min_confidence', 0.1, 80, 99.9, 'How sure, percent')}% certainty, every version with ${n('min_visitors_per_version', 100, 100, 1000000, 'Visitors per version')} visitors, never one the kill switch paused. With no clear winner after ${n('max_live_days', 1, 1, 90, 'Most days live')} days, the test ends and your shop stays as it is. ${a.auto_adopt_winner && a.winner_set_by ? `Turned on by <b>${esc(a.winner_set_by)}</b> on ${esc(dateTime(a.winner_set_at))}.` : ''}`
              : 'Off (the default): even with a clear winner, the run waits for you to make it permanent.'
          }</p>
          <p class="muted small">With little traffic a clear winner is rare, on purpose: a test needs many visitors to be sure. Reverting a change made permanent is not available yet.</p>`
        : ''
    }
    ${err ? `<p class="field__error" role="alert">${esc(err)}</p>` : ''}
    <div class="shp-card__foot">
      <button type="button" class="btn${busy ? ' is-busy' : ''}" data-action="shop-save-autopilot" data-shop="${esc(id)}"${attr('disabled', busy || !f.dirty)}>${busy ? 'Saving…' : 'Save'}</button>
      <span class="muted small">${f.dirty ? 'Unsaved changes.' : ''}</span>
    </div>
  </div>`;
}

function scheduleCard(S, d) {
  const id = d.shop.id;
  const f = S.ui.schedForm[id];
  const busy = S.ui.shopBusy[id] === 'schedule';
  const err = S.ui.shopError[id]?.schedule;
  const draft = { every: f.every, weekday: Number(f.weekday), day: Number(f.day), time: f.time };
  const saved = d.shop.schedule;
  const seg = EVERY.map((k) => `<label class="seg__opt"><input type="radio" name="sched-every" value="${k}" data-bind="schedForm.${esc(id)}.every"${attr('checked', f.every === k)}><span>${esc(SEG_LABEL[k])}</span></label>`).join('');
  const weekday = ['weekly', 'biweekly'].includes(f.every)
    ? `<div class="field"><span class="shp-label" id="sched-wd-l">Day</span>${dropdown({ id: 'sched-weekday', label: 'Day of the week', labelledby: 'sched-wd-l', value: String(f.weekday), attrs: `data-bind="schedForm.${esc(id)}.weekday"`, options: [1, 2, 3, 4, 5, 6, 0].map((i) => ({ value: String(i), label: WEEKDAYS[i] })) })}</div>`
    : '';
  const day = f.every === 'monthly'
    ? `<div class="field"><span class="shp-label" id="sched-day-l">Day of the month</span>${dropdown({ id: 'sched-day', label: 'Day of the month', labelledby: 'sched-day-l', value: String(f.day), attrs: `data-bind="schedForm.${esc(id)}.day"`, options: Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) })) })}</div>`
    : '';
  const time = f.every !== 'off' ? `<div class="field shp-time"><label for="sched-time">Time of day</label><input id="sched-time" type="time" step="60" data-bind="schedForm.${esc(id)}.time"${attr('value', f.time)}></div>` : '';
  const triggers = d.shop.triggers || [];
  return `<section class="card shp-card" aria-labelledby="shp-sched-t" data-key="schedule">
    <div class="card__head"><h2 class="h3" id="shp-sched-t">Automatic runs${xp('shop-schedule')}</h2>${d.shop.paused ? '<span class="tag">Paused</span>' : saved.every !== 'off' ? `<span class="tag tag--agent">${ICONS.calendar}<span>On</span></span>` : '<span class="muted small">Off</span>'}</div>
    <div class="shp-card__body">
      ${
        d.shop.paused
          ? `<div class="note note--warn shp-paused" role="status" data-key="paused">${statusIcon('paused', { size: 'sm', label: false })}<span><b>Schedule paused:</b> ${esc(d.shop.paused.reason)}. Nothing starts on its own until you resume it.${xp('schedule-paused')}</span>
              <button type="button" class="btn btn--sm${S.ui.shopBusy[id] === 'resume' ? ' is-busy' : ''}" data-action="shop-resume-schedule" data-shop="${esc(id)}"${attr('disabled', S.ui.shopBusy[id] === 'resume')}>${S.ui.shopBusy[id] === 'resume' ? 'Resuming…' : `${ICONS.play}Resume`}</button></div>`
          : ''
      }
      <fieldset class="field"><legend>How often</legend><div class="seg shp-every">${seg}</div></fieldset>
      ${weekday || day || time ? `<div class="shp-when">${weekday}${day}${time}</div>` : ''}
      <p class="shp-next" data-key="next">${
        f.dirty
          ? `${ICONS.calendar}<span>${esc(describeSchedule(draft))}. <span class="muted">Save to plan the next run.</span></span>`
          : saved.every === 'off'
            ? '<span class="muted">No automatic runs. Pick how often to run this shop on its own.</span>'
            : d.shop.paused
              ? `${ICONS.calendar}<span>${esc(d.shop.schedule_text)}. <b>Paused.</b></span>`
            : `${ICONS.calendar}<span>${esc(d.shop.schedule_text)}. Next run: <b>${esc(whenText(d.shop.next_at, d.tz) || 'none')}</b></span>`
      }</p>
      <p class="muted small">Times are the console server’s clock${d.tz ? ` (${esc(d.tz)})` : ''}.${d.scheduler === 'off' ? ' <b>The scheduler is switched off on this server (SCHEDULER=off): nothing starts on its own.</b>' : ''}</p>
      <p class="shp-cost">${costLine(d)}${xp('schedule-cost')}</p>
      <ul class="shp-rules small">
        <li>A scheduled run uses the run settings on the left, and stops at your four approvals like any run. Nothing is approved for you.</li>
        <li>It never starts while this shop’s previous run is unfinished, or when a check under <b>Thresholds</b> says no: that time is skipped and noted below.</li>
        <li>If the console was off at the due time, it runs once when the console is back.</li>
      </ul>
      ${err ? `<p class="field__error" role="alert">${esc(err)}</p>` : ''}
      <div class="shp-card__foot">
        <button type="button" class="btn${busy ? ' is-busy' : ''}" data-action="shop-save-schedule" data-shop="${esc(id)}"${attr('disabled', busy || !f.dirty)}>${busy ? 'Saving…' : 'Save schedule'}</button>
        <span class="muted small">${f.dirty ? 'Unsaved changes.' : ''}</span>
      </div>
      ${autopilotBlock(S, d)}
      <div class="shp-triggers">
        <h3 class="h5">Latest scheduled triggers${xp('schedule-triggers')}</h3>
        ${
          triggers.length
            ? `<ul class="shp-triggers__list">${triggers.slice(0, 8).map((t) => `<li data-key="${esc(t.at)}">${statusIcon(TRIGGER_ICON[t.outcome] || 'pending', { size: 'xs', label: false })}<span>${(TRIGGER_TEXT[t.outcome] || TRIGGER_TEXT.planned)(t)}</span><span class="muted small" title="${esc(t.due ? `Due ${dateTime(t.due)}` : '')}">${esc(whenText(t.at, d.tz))}</span></li>`).join('')}</ul>`
            : '<p class="muted small">None yet. Each due time shows here: the run it started, or why it was skipped.</p>'
        }
      </div>
    </div>
  </section>`;
}

/** Thresholds of scheduled runs: checks before one starts, filters while it runs. */
function guardsCard(S, d) {
  const id = d.shop.id;
  const f = S.ui.guardForm[id];
  const busy = S.ui.shopBusy[id] === 'guards';
  const err = S.ui.shopError[id]?.guards;
  const gs = d.guard_state || {};
  const g = d.shop.guards;
  const num = (key, label, { step = '1', min, max, unit = '', hint = '', mark = '' }) => `<div class="field shp-guard">
      <label for="g-${key}">${esc(label)}${mark}</label>
      <span class="shp-guard__in">${unit === '$' ? '<span class="shp-guard__unit">$</span>' : ''}<input id="g-${key}" type="number" inputmode="decimal" step="${step}" min="${min}" max="${max}" data-bind="guardForm.${esc(id)}.${key}"${attr('value', f[key])}>${unit && unit !== '$' ? `<span class="shp-guard__unit">${esc(unit)}</span>` : ''}</span>
      ${hint ? `<p class="field__hint">${hint}</p>` : ''}
    </div>`;
  const spentPct = g.monthly_budget_usd > 0 ? Math.min(100, Math.round(((gs.month_spend || 0) / g.monthly_budget_usd) * 100)) : 0;
  const now = gs.would_skip;
  return `<section class="card shp-card shp-guards" aria-labelledby="shp-guards-t" data-key="guards">
    <div class="card__head"><h2 class="h3" id="shp-guards-t">Thresholds for scheduled runs${xp('guards')}</h2><span class="muted small">${d.shop.guards_saved ? 'Saved' : 'Defaults until you save'}</span></div>
    <div class="shp-card__body">
      <p class="shp-guards__now small" data-key="guards-now">${
        d.shop.schedule.every === 'off'
          ? '<span class="muted">They apply once automatic runs are on.</span>'
          : now
            ? `${statusIcon('warn', { size: 'xs', label: false })}<span>If a run were due right now it would be <b>skipped</b>: ${esc(now.reason)}</span>`
            : `${statusIcon('done', { size: 'xs', label: false })}<span>If a run were due right now, every check would pass and it would start.</span>`
      }</p>
      <div class="shp-guards__cols">
        <fieldset class="shp-guards__group">
          <legend class="h5">Before a scheduled run starts</legend>
          ${num('monthly_budget_usd', 'Monthly AI budget for this shop', { step: '0.5', min: 0.5, max: 500, unit: '$', mark: xp('guard-budget'), hint: `This month: <b>${money(gs.month_spend || 0)}</b> spent (${spentPct}%). One run ≈ ${money(gs.run_estimate?.usd)} (${gs.run_estimate?.basis === 'average' ? `average of ${gs.run_estimate.runs} finished` : 'estimate'}). Skips a run that would pass it.` })}
          ${num('cooldown_days', 'Cool-down after a winner', { min: 0, max: 60, unit: 'days', mark: xp('guard-cooldown'), hint: gs.last_adopted_at ? `Last winner made permanent ${esc(dateTime(gs.last_adopted_at))}${gs.cooldown_until && new Date(gs.cooldown_until) > new Date() ? `; no scheduled run until ${esc(dateTime(gs.cooldown_until))}` : ''}.` : 'No winner made permanent yet. 0 turns it off.' })}
          <p class="muted small">Always: never while this shop has an unfinished run or a live test. After 3 scheduled runs in a row that failed, hit the spending limit or found nothing new, the schedule pauses until you resume it.</p>
        </fieldset>
        <fieldset class="shp-guards__group">
          <legend class="h5">While it runs</legend>
          ${num('max_spend_usd', 'Most one run may spend', { step: '0.5', min: 0.1, max: 100, unit: '$', mark: xp('guard-spend'), hint: 'The console stops the run once its AI calls pass this.' })}
          ${num('min_idea_score', 'Minimum idea score', { step: '0.05', min: 0, max: 1, unit: 'of 1', mark: xp('guard-ideas'), hint: 'The patterns step scores each idea from 0 to 1.' })}
          ${num('min_new_ideas', 'New ideas needed to go on', { min: 0, max: 10, unit: 'ideas', hint: 'Fewer new ideas at that score ends the run as “nothing new worth testing” before you are asked to pick. Ideas already adopted, won, lost or dropped don’t count. 0 turns it off.' })}
        </fieldset>
      </div>
      <label class="check"><input type="checkbox" id="g-manual" data-bind="guardForm.${esc(id)}.manual_too"${attr('checked', f.manual_too)}><span>Use the run filters (spend limit and idea quality) for <b>Start a run now</b> too</span></label>
      ${err ? `<p class="field__error" role="alert">${esc(err)}</p>` : ''}
      <div class="shp-card__foot">
        <button type="button" class="btn${busy ? ' is-busy' : ''}" data-action="shop-save-guards" data-shop="${esc(id)}"${attr('disabled', busy || !f.dirty)}>${busy ? 'Saving…' : 'Save thresholds'}</button>
        <span class="muted small">${f.dirty ? 'Unsaved changes.' : ''}</span>
        <span class="muted small shp-guards__approvals">${ICONS.person}Every scheduled run that passes still waits for your four approvals.</span>
      </div>
    </div>
  </section>`;
}

export function renderShop(S) {
  const id = S.route.shopId;
  const d = S.shop[id];
  const back = '<a class="link link--quiet small shp-back" href="/shops" data-nav>← All shops</a>';
  if (d === undefined || (d && (!S.ui.shopForm[id] || !S.ui.guardForm[id] || !S.ui.apForm[id]))) return `<section class="page page--shop">${back}<div class="card"><div class="pad">${statusIcon('running')}<span class="muted"> Loading the shop…</span></div></div></section>`;
  if (d === null) return `<section class="page page--shop">${back}<div class="card empty-card"><p class="h3">We can’t find that shop</p><p class="muted"><a class="link" href="/shops" data-nav>Connect it on the Shops page</a> and it gets a page of its own.</p></div></section>`;
  const s = d.shop;
  const url = safeHref(s.shop_url);
  const starting = S.ui.shopBusy[id] === 'start';
  const startErr = S.ui.shopError[id]?.start;
  const mine = (S.runs || []).filter((r) => d.runs.some((x) => x.run_id === r.run_id));
  const last = d.runs[0];
  return `<section class="page page--shop">
    ${back}
    <header class="page__head page__head--row shp-head">
      <div>
        <div class="shp-head__title">${headline(`${s.name}.`)}${capabilityChip(s.capability)}</div>
        <p class="lede">${esc(s.details?.category || s.vertical || '')}${url ? ` · <a class="link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(host(url))}${ICONS.external}</a>` : ''}</p>
      </div>
      <div class="shp-start">
        <button type="button" class="${d.busy ? 'btn' : 'uip-cta btn-cta'}${starting ? ' is-busy' : ''}" data-action="shop-start-run" data-shop="${esc(id)}"${attr('disabled', starting)}>${starting ? 'Starting…' : `${ICONS.play}Start a run now`}</button>${xp('start-now')}
        ${d.busy ? `<p class="small shp-warn">${statusIcon('warn', { size: 'xs', label: false })}<span>${esc(d.busy)} <a class="link" href="/runs/${encodeURIComponent(d.busy_run)}" data-nav>Open it</a></span></p>` : ''}
        ${S.ui.shopForm[id]?.dirty ? '<p class="small muted">Runs use the saved settings.</p>' : ''}
        ${startErr ? `<p class="field__error" role="alert">${esc(startErr)}</p>` : ''}
      </div>
    </header>
    <div class="shp-stats">${xp('shop-numbers', { corner: true })}<dl class="stats">
      <div><dt>Runs</dt><dd>${num(d.run_count)}</dd></div>
      <div><dt>Last run</dt><dd>${last ? `${esc(dateTime(last.created_at))}` : '–'}</dd></div>
      <div><dt>Market</dt><dd>${esc(String(s.details?.country || '').toUpperCase())} · ${esc(s.details?.language || '')} · ${esc(PRICE[s.details?.price_positioning] || '')}</dd></div>
      <div><dt>Next automatic run</dt><dd>${s.next_at ? esc(whenText(s.next_at, d.tz)) : 'Off'}</dd></div>
      <div><dt>AI cost per run</dt><dd>${d.cost?.average != null ? money(d.cost.average) : '–'}</dd></div>
    </dl></div>
    ${s.capability === 'analysis' ? `<p class="note shp-capnote">${capabilityChip('analysis')}<span>Not a shop on this server: runs find competitors, spot patterns and compare screenshots. Building variants and live tests need the Splitpath snippet.</span></p>` : ''}
    <div class="shp-grid">
      ${settingsCard(S, d)}
      ${scheduleCard(S, d)}
      ${guardsCard(S, d)}
    </div>
    <section class="block" aria-labelledby="shp-runs-t">
      <div class="block__head"><h2 class="h2" id="shp-runs-t">Runs of this shop${xp('shop-runs')}</h2>${d.run_count > mine.length ? `<a class="link" href="/runs" data-nav>All runs</a>` : ''}</div>
      ${d.runs.length ? runsTable(mine.length ? mine : null, { compact: false }) : '<div class="card empty-card"><p class="h3">No runs yet</p><p class="muted">Start a run now, or turn on automatic runs, and it shows up here.</p></div>'}
    </section>
  </section>`;
}

