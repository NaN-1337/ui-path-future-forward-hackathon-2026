// Overview: "Connect your shop" onboarding card and the runs table.
import { esc, attr } from '../dom.js';
import { statusPill, statusIcon, dateTime, host, money, headline, ICONS, pixels, GATE_COPY } from '../ui.js';

const STEPS = [
  ['We find shops like yours', 'You pick which ones to learn from.'],
  ['We spot what they do that you don’t', 'You pick 3–4 ideas worth trying.'],
  ['We build each idea and test it with shoppers', 'You choose what goes live.'],
  ['Real visitors decide', 'You pick the winner.'],
];

function onboarding(ui) {
  const f = ui.newRun;
  const radio = (name, value, label) =>
    `<label class="seg__opt"><input type="radio" name="${name}" value="${value}" data-bind="newRun.${name}"${attr('checked', String(f[name]) === String(value))}><span>${label}</span></label>`;
  return `<section class="card onboard" aria-labelledby="onboard-title">
    <div class="onboard__main">
      ${headline('Connect your shop.', 'h2', 'h1')}
      <p class="lede" id="onboard-title">Paste your shop’s address. The agent does the research, the building and the testing. You approve the four steps that matter.</p>
      <form class="form" data-form="new-run" novalidate>
        <div class="field field--hero">
          <label for="shop_url">Shop URL</label>
          <div class="input-row">
            <input id="shop_url" name="shop_url" type="url" inputmode="url" autocomplete="url" placeholder="https://myshop.ro" required data-bind="newRun.shop_url"${attr('value', f.shop_url)}>
            <button type="submit" class="uip-cta btn-cta"${attr('disabled', ui.creating)}>${ui.creating ? 'Starting…' : 'Start run'}</button>
          </div>
          ${ui.newRunError ? `<p class="field__error" role="alert">${esc(ui.newRunError)}</p>` : '<p class="field__hint">Your own shop, as shoppers see it. We only read public pages.</p>'}
        </div>
        <details class="disclosure"${attr('open', ui.briefOpen)} data-action="toggle-brief">
          <summary>${ICONS.chevron}<span>Tell us about your shop</span><span class="muted">Optional. Helps the agent find the right competitors.</span></summary>
          <div class="grid-2">
            <div class="field"><label for="category">What you sell</label><input id="category" name="category" placeholder="Trail running shoes" data-bind="newRun.category"${attr('value', f.category)}></div>
            <div class="field field--pair">
              <div><label for="country">Country</label><input id="country" name="country" maxlength="2" data-bind="newRun.country"${attr('value', f.country)}></div>
              <div><label for="language">Language</label><input id="language" name="language" maxlength="5" data-bind="newRun.language"${attr('value', f.language)}></div>
            </div>
            <fieldset class="field"><legend>Price level</legend><div class="seg">${radio('price_positioning', 'budget', 'Budget')}${radio('price_positioning', 'mid', 'Mid-range')}${radio('price_positioning', 'premium', 'Premium')}</div></fieldset>
            <fieldset class="field"><legend>Shoppers in the lab</legend><div class="seg">${radio('persona_count', 20, '20 shoppers')}${radio('persona_count', 100, '100 shoppers')}</div><p class="field__hint">20 is quick and cheap. Use 100 for the final run.</p></fieldset>
            <div class="field field--wide"><label for="known_competitors">Competitors you know</label><textarea id="known_competitors" name="known_competitors" rows="2" placeholder="4camping.ro, trisport.ro" data-bind="newRun.known_competitors">${esc(f.known_competitors)}</textarea><p class="field__hint">One per line or comma separated. The agent adds more on its own.</p></div>
            <div class="field"><label for="run_id">Run name</label><input id="run_id" name="run_id" placeholder="Made from your shop’s name" data-bind="newRun.run_id"${attr('value', f.run_id)}></div>
            <label class="check check--toggle"><input type="checkbox" name="offline" data-bind="newRun.offline"${attr('checked', f.offline)}><span class="switch__track" aria-hidden="true"></span><span><b>Offline replay</b><br><span class="muted">Use only cached pages and answers. No network, no spend.</span></span></label>
          </div>
        </details>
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

export function runsTable(runs, { compact = false } = {}) {
  if (!runs) return '<div class="card"><p class="muted pad">Loading runs…</p></div>';
  if (!runs.length) {
    return `<div class="card empty-card"><p class="h3">No runs yet</p><p class="muted">Connect your shop above and the first run shows up here.</p></div>`;
  }
  return `<div class="card table-card">
    <table class="table runs-table">
      <thead><tr><th>Shop</th><th>Started</th><th>Status</th><th>Current step</th>${compact ? '' : '<th class="num">LLM spend</th>'}<th class="actions"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>
        ${runs
          .map((r) => {
            const href = `/runs/${encodeURIComponent(r.run_id)}`;
            const gate = r.pendingGate ? GATE_COPY[r.pendingGate] : null;
            return `<tr data-key="${esc(r.run_id)}" class="row-link" data-href="${href}">
              <td><a href="${href}" data-nav class="cell-title">${esc(host(r.brief.shop_url))}</a><div class="muted small">${esc(r.run_id)}${r.brief.options?.offline ? ' (offline replay)' : ''}</div></td>
              <td>${esc(dateTime(r.brief.created_at))}</td>
              <td>${statusPill(r.status)}</td>
              <td><span class="stage-cell">${statusIcon(r.stage.state, { size: 'sm' })}<span>${gate ? esc(gate.short) : esc(r.stage.label)}</span></span></td>
              ${compact ? '' : `<td class="num">${money(r.cost)}</td>`}
              <td class="actions">
                ${r.pendingGate ? `<a class="btn btn--sm btn--attn" href="${href}?approve=${r.pendingGate}" data-nav>Review</a>` : `<a class="btn btn--sm btn--ghost" href="${href}" data-nav>Open</a>`}
                ${r.status === 'paused' ? `<button type="button" class="btn btn--sm btn--ghost" data-action="resume" data-run="${esc(r.run_id)}">Resume</button>` : ''}
                <button type="button" class="btn btn--sm btn--quiet" data-action="replay" data-run="${esc(r.run_id)}" title="Start a copy that uses only cached data">Replay offline</button>
              </td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>
  </div>`;
}

export function renderOverview(S) {
  const waiting = (S.runs || []).filter((r) => r.pendingGate);
  return `<section class="page">
    <header class="page__head">
      ${headline('Overview.')}
      <p class="lede">An agent that learns from competitor shops, builds what works into yours and tests it with shoppers before real visitors see it.</p>
    </header>
    ${onboarding(S.ui)}
    ${
      waiting.length
        ? `<section class="block"><h2 class="h2">Waiting for you</h2><div class="todo">${waiting
            .map(
              (r) => `<a class="todo__item" data-key="${esc(r.run_id)}" href="/runs/${encodeURIComponent(r.run_id)}?approve=${r.pendingGate}" data-nav>
                ${statusIcon('waiting')}<span><b>${esc(GATE_COPY[r.pendingGate].title)}</b><span class="muted">${esc(host(r.brief.shop_url))}, run ${esc(r.run_id)}</span></span>${ICONS.chevron}</a>`,
            )
            .join('')}</div></section>`
        : ''
    }
    <section class="block">
      <div class="block__head"><h2 class="h2">Recent runs</h2>${S.runs?.length > 6 ? '<a href="/runs" data-nav class="link">See all runs</a>' : ''}</div>
      ${runsTable(S.runs ? S.runs.slice(0, 6) : null)}
    </section>
  </section>`;
}

export function renderRunsPage(S) {
  return `<section class="page">
    <header class="page__head page__head--row">
      <div>${headline('Runs.')}<p class="lede">Every run keeps its files in runs/&lt;run name&gt;/, so you can inspect or replay it later.</p></div>
      <a class="uip-cta btn-cta" href="/" data-nav>New run</a>
    </header>
    ${runsTable(S.runs)}
  </section>`;
}
