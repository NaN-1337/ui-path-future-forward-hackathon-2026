import { FEATURES } from '../features.js';
// "Start a run" (the onboarding card with the shop picker) and the runs table.
import { esc, attr } from '../dom.js';
import { statusPill, statusIcon, dateTime, host, money, headline, ICONS, pixels, GATE_COPY, chip, TYPE_NAMES, skeleton } from '../ui.js';
import { estimate, dollars, seconds, shoppersValue, SHOPPERS_MIN, SHOPPERS_MAX, captureEstimate, competitorsValue, COMPETITORS_MIN, COMPETITORS_MAX, CAPTURE_PAGES } from '../estimate.js';
import { xp } from '../explain.js';
import { healthLine, thumb, capabilityChip, ANALYSIS_NOTE } from './shops.js';

const STEPS = [
  ['We find shops like yours', 'You pick which ones to learn from.'],
  ['We spot what they do that you don’t', 'You pick 3–4 ideas worth trying.'],
  ['We build each idea and test it with shoppers', 'You choose what goes live.'],
  ['Real visitors decide', 'You pick the winner.'],
];
const PRESETS = [10, 20, 50, 100];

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

function picker(S) {
  const f = S.ui.newRun;
  const shops = S.detect?.shops;
  if (!shops) return `<div class="loader-row">${statusIcon('running')}<span>Looking for shops on this server…</span></div>`;
  return `<div class="picker picker--compact" role="group" aria-label="Shops on this server">${shops
    .map((s) => {
      const on = f.shop_id === s.id;
      return `<button type="button" class="pickshop${on ? ' is-selected' : ''}" aria-pressed="${on}" data-action="pick-shop" data-shop="${esc(s.id)}" data-key="${esc(s.id)}">
        ${thumb(s, 'pickshop__thumb')}
        <span class="pickshop__body">
          <span class="pickshop__name"><b>${esc(s.name)}</b>${on ? `<span class="pickshop__on">${ICONS.check}Picked</span>` : ''}</span>
          <span class="muted small">${esc(s.vertical)}</span>
          ${healthLine(s.health)}
          <span class="small pickshop__has">${hasText(s)}</span>
        </span>
      </button>`;
    })
    .join('')}</div>`;
}

/** One line: what the shop already has (adopted winners first). */
function hasText(s) {
  const names = [...(s.adopted || []).map((a) => TYPE_NAMES[a.pattern_type] || a.title), ...(s.builtins || []).map((b) => TYPE_NAMES[b.pattern_type] || b.title)];
  return names.length ? `Has: ${esc(names.join(', '))}` : '<span class="muted">No built-in patterns yet</span>';
}

function vercelPicker(S) {
  if (!FEATURES.vercel) return '';
  const c = S.connections?.vercel;
  if (!c?.connected) return `<p class="muted small picker-more">Your shop is on Vercel? <a class="link" href="/connections" data-nav>Connect Vercel</a> to pick it from your projects.</p>`;
  const v = S.vercel;
  if (!v || v.loading) return `<div class="loader-row small">${statusIcon('running', { size: 'sm' })}<span>Loading your Vercel projects…</span></div>`;
  if (v.error) return `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>Could not list your Vercel projects: ${esc(v.error)}</span></div>`;
  const list = (v.projects || []).filter((p) => p.production_url);
  if (!list.length) return '<p class="muted small">None of your Vercel projects has a production URL yet.</p>';
  return `<div class="vlist" aria-label="Vercel projects">${list
    .slice(0, 8)
    .map(
      (p) => `<button type="button" class="vlist__item${S.ui.newRun.shop_url === p.production_url ? ' is-selected' : ''}" data-action="pick-url" data-url="${esc(p.production_url)}" data-key="${esc(p.id)}">
        <b>${esc(p.name)}</b><span class="muted small">${esc(host(p.production_url))}</span>${p.framework ? chip(p.framework, 'neutral') : ''}</button>`,
    )
    .join('')}${list.length > 8 ? `<a class="link small" href="/connections" data-nav>All ${list.length} projects</a>` : ''}</div>`;
}

function shoppers(f) {
  const n = shoppersValue(f.persona_count);
  const e = estimate(n ?? 20);
  return `<fieldset class="field shoppers">
    <legend>Shoppers in the lab${xp('shoppers')}</legend>
    <div class="shoppers__row">
      <div class="stepper">
        <button type="button" class="stepper__btn" data-action="shoppers-step" data-dir="-1" aria-label="One shopper fewer"${attr('disabled', n != null && n <= SHOPPERS_MIN)}>${ICONS.minus}</button>
        <input id="persona_count" name="persona_count" type="number" inputmode="numeric" min="${SHOPPERS_MIN}" max="${SHOPPERS_MAX}" step="1" data-bind="newRun.persona_count" aria-describedby="shoppers-est"${attr('value', f.persona_count)}${attr('aria-invalid', n == null ? 'true' : false)}>
        <button type="button" class="stepper__btn" data-action="shoppers-step" data-dir="1" aria-label="One shopper more"${attr('disabled', n != null && n >= SHOPPERS_MAX)}>${ICONS.plus}</button>
      </div>
      <div class="presets" role="group" aria-label="Quick picks">${PRESETS.map((p) => `<button type="button" class="preset${n === p ? ' is-on' : ''}" data-action="shoppers-preset" data-n="${p}" aria-pressed="${n === p}">${p}</button>`).join('')}</div>
    </div>
    ${
      n == null
        ? `<p class="field__error" id="shoppers-est" role="alert">Pick a whole number from ${SHOPPERS_MIN} to ${SHOPPERS_MAX}.</p>`
        : `<div class="estimate" id="shoppers-est">
            <p><b>≈ ${dollars(e.perVariant[0])}–${dollars(e.perVariant[1])} per variant scored</b> <span class="muted">(build ${dollars(0.25)}–${dollars(0.45)} plus ${n} shopper votes, ${dollars(e.votes)})</span></p>
            <p>≈ ${dollars(e.total[0])}–${dollars(e.total[1])} for a typical run of ~${e.variants} variants. Shoppers vote in about ${seconds(e.voteSeconds)} per variant; each build takes a few minutes.</p>
            <p class="muted small">An estimate, not a quote. A revise round costs about one more variant; browsing sessions, when the lab runs them, cost extra. ${n < 20 ? 'Fewer than 20 shoppers is quick but noisy.' : n >= 100 ? 'The most reliable score, for the final run.' : ''}</p>
          </div>`
    }
  </fieldset>`;
}

/** Errors that belong to the "More options" fields, not to the shop URL. */
export const OPTIONS_ERROR = /Competitors to propose|page type|pages must be/;
const PAGE_LABEL = { home: 'Home', category: 'Category', product: 'Product', cart: 'Cart' };

/** "More options": how many competitors, shops from other countries, which pages to capture and how many. */
function moreOptions(S) {
  const ui = S.ui;
  const f = ui.newRun;
  const n = competitorsValue(f.max_competitors);
  const pages = CAPTURE_PAGES.filter((p) => (f.capture_pages || CAPTURE_PAGES).includes(p));
  const e = captureEstimate({ competitors: n ?? 5, pages, category: Number(f.capture_category) || 1, product: Number(f.capture_product) || 1 });
  const abroadMax = Math.round(0.4 * (n ?? 5));
  const count = (key, label) => {
    const on = pages.includes(key);
    return `<fieldset class="field ov-opt-count${on ? '' : ' is-off'}"${attr('disabled', !on)}><legend>How many ${label} pages</legend><div class="seg">${[1, 2, 3]
      .map((k) => `<label class="seg__opt"><input type="radio" name="capture_${key}" value="${k}" data-bind="newRun.capture_${key}"${attr('checked', Number(f[`capture_${key}`] || 1) === k)}><span>${k}</span></label>`)
      .join('')}</div></fieldset>`;
  };
  const summary = `${n ?? '?'} competitors · ${f.competitors_abroad === false ? 'this country only' : 'abroad too'} · ${e ? `${e.perShop} ${e.perShop === 1 ? 'page' : 'pages'} per shop` : 'no pages picked'}`;
  const err = ui.newRunError && OPTIONS_ERROR.test(ui.newRunError) ? ui.newRunError : '';
  return `<details class="disclosure ov-more"${attr('open', ui.optionsOpen || Boolean(err))} data-action="toggle-options">
    <summary>${ICONS.chevron}<span>More options</span><span class="muted" data-options-summary>${esc(summary)}</span></summary>
    <div class="grid-2">
      <div class="field">
        <label for="max_competitors">Competitors to propose${xp('new-competitors')}</label>
        <div class="stepper">
          <button type="button" class="stepper__btn" data-action="competitors-step" data-dir="-1" aria-label="One competitor fewer"${attr('disabled', n != null && n <= COMPETITORS_MIN)}>${ICONS.minus}</button>
          <input id="max_competitors" name="max_competitors" type="number" inputmode="numeric" min="${COMPETITORS_MIN}" max="${COMPETITORS_MAX}" step="1" data-bind="newRun.max_competitors"${attr('value', f.max_competitors)}${attr('aria-invalid', n == null ? 'true' : false)} aria-describedby="competitors-hint">
          <button type="button" class="stepper__btn" data-action="competitors-step" data-dir="1" aria-label="One competitor more"${attr('disabled', n != null && n >= COMPETITORS_MAX)}>${ICONS.plus}</button>
        </div>
        <p class="field__hint" id="competitors-hint">${n == null ? `<span class="field__error">A whole number from ${COMPETITORS_MIN} to ${COMPETITORS_MAX}.</span>` : 'Shops you named are always in. A big marketplace may be added on top, as a reference.'}</p>
      </div>
      <div class="field">
        <span class="ov-label">Shops from other countries${xp('new-abroad')}</span>
        <label class="switch ov-opt-switch"><input type="checkbox" id="competitors_abroad" name="competitors_abroad" data-bind="newRun.competitors_abroad"${attr('checked', f.competitors_abroad !== false)}><span class="switch__track" aria-hidden="true"></span><span>Include shops from other countries</span></label>
        <p class="field__hint">Same-niche shops abroad often show ideas your local rivals don’t have yet. They take at most ${abroadMax} of the ${n ?? 5} places; local shops come first.</p>
      </div>
      <fieldset class="field field--wide">
        <legend>Pages to capture${xp('new-pages')}</legend>
        <div class="seg seg--multi" role="group" aria-label="Page types">${CAPTURE_PAGES.map(
          (p) => `<label class="seg__opt"><input type="checkbox" name="capture_pages" value="${p}" data-capture-page="${p}"${attr('checked', pages.includes(p))}><span>${PAGE_LABEL[p]}</span></label>`,
        ).join('')}</div>
        <p class="field__hint">The same pages are captured on your shop and on every competitor you approve.</p>
      </fieldset>
      ${count('category', 'category')}
      ${count('product', 'product')}
      <div class="field field--wide">
        ${
          e
            ? `<div class="estimate" id="capture-est">
                <p><b>${e.perShop} ${e.perShop === 1 ? 'page' : 'pages'} per shop, ≈ ${e.pages} pages in all</b> <span class="muted">(${e.shops - 1} competitors and your shop)</span></p>
                <p>Reading them costs ≈ ${dollars(e.vision[0])}–${dollars(e.vision[1])} of vision calls in the patterns step${e.pages > e.baseline ? `, ${dollars(e.vision[0] - e.baseline * 0.003)}–${dollars(e.vision[1] - e.baseline * 0.009)} more than the default` : ''}. Capturing takes about ${seconds(e.seconds)}.</p>
                <p class="muted small">An estimate. Each page also uses one Firecrawl credit; blocked sites cost less.</p>
              </div>`
            : '<p class="field__error" role="alert">Pick at least one page type to capture.</p>'
        }
        ${err ? `<p class="field__error" role="alert">${esc(err)}</p>` : ''}
      </div>
    </div>
  </details>`;
}

function onboarding(S) {
  const ui = S.ui;
  const f = ui.newRun;
  const picked = f.shop_id ? S.detect?.shops?.find((s) => s.id === f.shop_id) : null;
  const external = f.shop_url.trim() && !picked && !serverShopFor(f.shop_url, S.detect?.shops);
  const radio = (name, value, label) =>
    `<label class="seg__opt"><input type="radio" name="${name}" value="${value}" data-bind="newRun.${name}"${attr('checked', String(f[name]) === String(value))}><span>${label}</span></label>`;
  return `<section class="card onboard" aria-labelledby="onboard-title">
    <div class="onboard__main">
      ${headline('Connect your shop.', 'h2', 'h1')}${xp('connect-shop')}
      <p class="lede" id="onboard-title">Pick a shop or paste its address. The agent does the research, the building and the testing. You approve the four steps that matter.</p>
      <form class="form" data-form="new-run" novalidate>
        <fieldset class="field picker-field">
          <legend>Shops on this server${xp('shop-picker')} <span class="legend-note">Click one to fill in the form.</span></legend>
          ${picker(S)}
          ${vercelPicker(S)}
        </fieldset>
        <div class="field field--hero">
          <label for="shop_url">Or paste any URL</label>
          <input id="shop_url" name="shop_url" type="url" inputmode="url" autocomplete="url" placeholder="https://myshop.ro" required data-bind="newRun.shop_url"${attr('value', f.shop_url)}>
          ${
            ui.newRunError && !/Shoppers/.test(ui.newRunError) && !OPTIONS_ERROR.test(ui.newRunError)
              ? `<p class="field__error" role="alert">${esc(ui.newRunError)}</p>`
              : picked
                ? `<p class="field__hint">${capabilityChip('full')} ${esc(picked.name)} runs on this server, so the whole loop works: building, the lab and live tests.</p>`
                : external
                  ? `<p class="field__hint cap-note">${capabilityChip('analysis')} ${esc(ANALYSIS_NOTE)} The agent can still find competitors, spot patterns and compare screenshots of your current site.</p>`
                  : '<p class="field__hint">Your own shop, as shoppers see it. We only read public pages.</p>'
          }
        </div>
        ${shoppers(f)}
        <div class="start-row">
          <button type="submit" class="uip-cta btn-cta"${attr('disabled', ui.creating)}>${ui.creating === 'plain' ? 'Starting…' : 'Start run'}</button>
          <button type="button" class="btn btn--ghost lucky-btn" data-action="create-run-lucky"${attr('disabled', ui.creating)}>${ui.creating === 'lucky' ? 'Starting…' : 'I’m feeling lucky'}</button>${xp('lucky')}
          <p class="muted small start-row__why">“I’m feeling lucky” also learns from top-performing shops in other niches and from published conversion research.</p>
        </div>
        ${ui.newRunError && /Shoppers/.test(ui.newRunError) ? `<p class="field__error" role="alert">${esc(ui.newRunError)}</p>` : ''}
        <details class="disclosure"${attr('open', ui.briefOpen)} data-action="toggle-brief">
          <summary>${ICONS.chevron}<span>About your shop</span>${xp('about-shop')}<span class="muted">${picked ? `Filled in from ${esc(picked.name)}. Change anything.` : 'Optional. Helps the agent find the right competitors.'}</span></summary>
          <div class="grid-2">
            <div class="field"><label for="category">What you sell</label><input id="category" name="category" placeholder="Trail running shoes" data-bind="newRun.category"${attr('value', f.category)}></div>
            <div class="field field--pair">
              <div><label for="country">Country</label><input id="country" name="country" maxlength="2" data-bind="newRun.country"${attr('value', f.country)}></div>
              <div><label for="language">Language</label><input id="language" name="language" maxlength="5" data-bind="newRun.language"${attr('value', f.language)}></div>
            </div>
            <fieldset class="field"><legend>Price level</legend><div class="seg">${radio('price_positioning', 'budget', 'Budget')}${radio('price_positioning', 'mid', 'Mid-range')}${radio('price_positioning', 'premium', 'Premium')}</div></fieldset>
            <div class="field"><label for="run_id">Run name</label><input id="run_id" name="run_id" placeholder="Made from your shop’s name" data-bind="newRun.run_id"${attr('value', f.run_id)}></div>
            <div class="field field--wide"><label for="known_competitors">Competitors you know</label><textarea id="known_competitors" name="known_competitors" rows="3" placeholder="4camping.ro, trisport.ro" data-bind="newRun.known_competitors">${esc(f.known_competitors)}</textarea><p class="field__hint">One per line or comma separated. The agent adds more on its own.</p></div>
          </div>
        </details>
        ${moreOptions(S)}
      </form>
    </div>
    <aside class="onboard__steps" aria-label="How a run works">
      <h3 class="h3">How a run works</h3>
      <ol class="steps">
        ${STEPS.map(
          ([agent, you], i) => `<li>
            <span class="steps__n">${i + 1}</span>
            <div><p class="steps__agent"><i class="role role--agent" aria-hidden="true"></i>${esc(agent)}</p>
            <p class="steps__you"><i class="role role--people" aria-hidden="true"></i>${esc(you)}</p></div>
          </li>`,
        ).join('')}
      </ol>
      ${pixels([[4, 1], [4, 2], [3, 2], [3, 3, 'teal'], [2, 3], [2, 4, 'orange'], [1, 4]], 'px--onboard')}
    </aside>
  </section>`;
}

/** The landing page (/): "Connect your shop" (picker, URL, shoppers, options, lucky), then the latest runs. */
export function renderOverview(S) {
  const waiting = (S.runs || []).filter((r) => r.pendingGate && r.status !== 'error');
  return `<section class="page page--overview">
    <header class="page__head">
      ${headline('Overview.')}
      <p class="lede">An agent that learns from competitor shops, builds what works into yours and tests it with shoppers before real visitors see it.</p>
    </header>
    ${onboarding(S)}
    ${
      waiting.length
        ? `<section class="block"><h2 class="h2">Waiting for you${xp('waiting')}</h2><div class="todo">${waiting
            .map(
              (r) => `<a class="todo__item" data-key="${esc(r.run_id)}" href="/runs/${encodeURIComponent(r.run_id)}?approve=${r.pendingGate}" data-nav>
                ${statusIcon('waiting')}<span><b>${esc(GATE_COPY[r.pendingGate].title)}</b><span class="muted">${esc(host(r.brief.shop_url))}, run ${esc(r.run_id)}</span></span>${ICONS.chevron}</a>`,
            )
            .join('')}</div></section>`
        : ''
    }
    <section class="block" id="latest-runs">
      <div class="block__head"><h2 class="h2">Your latest runs${xp('latest-runs')}</h2>${S.runs?.length > 6 ? '<a href="/runs" data-nav class="link">See all runs</a>' : ''}</div>
      ${runsTable(S.runs ? S.runs.slice(0, 6) : null, { compact: true })}
    </section>
  </section>`;
}
/** Older name: /new now shows the Overview. */
export const renderNewRun = renderOverview;

export function runsTable(runs, { compact = false } = {}) {
  if (!runs) return `<div class="card table-card"><div class="pad">${skeleton({ lines: 4, title: false })}</div></div>`;
  if (!runs.length) {
    return `<div class="card empty-card"><p class="h3">No runs yet</p><p class="muted"><a class="link" href="/" data-nav>Start a run</a> and it shows up here.</p></div>`;
  }
  return `<div class="card table-card">
    <table class="table runs-table">
      <thead><tr><th>Shop</th><th>Started</th><th>Status</th><th>Current step</th>${compact ? '' : '<th class="num">LLM spend</th>'}<th class="actions"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>
        ${runs
          .map((r) => {
            const href = `/runs/${encodeURIComponent(r.run_id)}`;
            const failed = r.status === 'error';
            const gate = r.pendingGate && !failed ? GATE_COPY[r.pendingGate] : null;
            return `<tr data-key="${esc(r.run_id)}" class="row-link${failed ? ' is-failed' : ''}" data-href="${href}">
              <td><a href="${href}" data-nav class="cell-title">${esc(host(r.brief.shop_url))}</a><div class="muted small">${esc(r.run_id)}${r.lucky ? ', feeling lucky' : ''}</div></td>
              <td>${esc(dateTime(r.brief.created_at))}</td>
              <td>${statusPill(r.status)}${failed && r.error ? `<div class="run-err small">${esc(r.error)}</div>` : ''}</td>
              <td><span class="stage-cell">${statusIcon(r.stage.state, { size: 'sm' })}<span>${gate ? esc(gate.short) : esc(r.stage.label)}</span></span></td>
              ${compact ? '' : `<td class="num">${money(r.cost)}</td>`}
              <td class="actions">
                ${gate ? `<a class="btn btn--sm btn--attn" href="${href}?approve=${r.pendingGate}" data-nav>Review</a>` : `<a class="btn btn--sm btn--ghost" href="${href}" data-nav>Open</a>`}
                ${r.status === 'paused' || failed ? `<button type="button" class="btn btn--sm btn--ghost" data-action="resume" data-run="${esc(r.run_id)}">Resume</button>` : ''}
              </td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>
  </div>`;
}

export function renderRunsPage(S) {
  return `<section class="page">
    <header class="page__head page__head--row">
      <div>${headline('Runs.').replace('</h1>', `${xp('runs-list')}</h1>`)}<p class="lede">Every run keeps its files in runs/&lt;run name&gt;/, so you can inspect every decision later.</p></div>
      <a class="uip-cta btn-cta" href="/" data-nav>New run</a>
    </header>
    ${runsTable(S.runs)}
  </section>`;
}
