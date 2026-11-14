// Connections: bring in sites that live elsewhere (Vercel). The token goes to the console server once and stays there.
import { esc, attr } from '../dom.js';
import { statusIcon, chip, host, dateTime, headline, ICONS, safeHref } from '../ui.js';
import { capabilityChip, ANALYSIS_NOTE } from './shops.js';
import { xp } from '../explain.js';

const CAN = [
  ['Find competitors and capture their pages', true, true],
  ['Spot the patterns your site is missing', true, true],
  ['Lab: shoppers compare screenshots of your current site', true, true],
  ['Build variants of your shop', true, false],
  ['Live test with real visitors', true, false],
  ['Make the winner permanent', true, false],
];

function vercelCard(S) {
  const c = S.connections?.vercel;
  const ui = S.ui.vercel;
  if (!S.connections) return `<div class="card"><div class="loader-row pad">${statusIcon('running')}<span>Loading…</span></div></div>`;
  if (!c.connected) {
    return `<article class="card conn" data-key="vercel-off">
      <header class="conn__head"><h2 class="h2">Vercel</h2>${chip('Not connected', 'neutral')}</header>
      <p>List the projects of your Vercel account and start a run on any of them. Paste a personal access token: create one in Vercel under <b>Account settings → Tokens</b>. Read access is enough.</p>
      <form class="form conn__form" data-form="vercel-connect" novalidate autocomplete="off">
        <div class="field field--grow"><label for="vercel-token">Access token</label><input id="vercel-token" name="token" type="password" autocomplete="off" spellcheck="false" data-bind="vercel.token" placeholder="Paste your token"${attr('value', ui.token)}></div>
        <div class="field"><label for="vercel-team">Team <span class="muted">(optional)</span></label><input id="vercel-team" name="team" autocomplete="off" spellcheck="false" data-bind="vercel.team" placeholder="team_… or team slug"${attr('value', ui.team)}></div>
        <button type="submit" class="uip-cta btn-cta"${attr('disabled', ui.busy)}>${ui.busy ? 'Checking…' : 'Connect Vercel'}</button>
      </form>
      ${ui.error ? `<p class="field__error" role="alert">${esc(ui.error)}</p>` : ''}
      <p class="muted small">The token is checked with Vercel, then kept on this server in a private file (readable only by the console’s user). It is never shown again, never sent to your browser and never written to a log. Disconnect deletes it.</p>
    </article>`;
  }
  const v = S.vercel;
  const list = v?.projects || [];
  return `<article class="card conn" data-key="vercel-on">
    <header class="conn__head"><h2 class="h2">Vercel</h2>${chip('Connected', 'done')}
      <span class="muted">as <b>${esc(c.account?.username || c.account?.name || 'your account')}</b>${c.team ? `, team ${esc(c.team)}` : ''}, since ${esc(dateTime(c.connected_at))}</span>
      <span class="conn__actions"><button type="button" class="btn btn--sm btn--ghost" data-action="vercel-refresh"${attr('disabled', v?.loading)}>${ICONS.reload}Reload projects</button>
      <button type="button" class="btn btn--sm btn--quiet btn--danger" data-action="vercel-disconnect" id="vercel-disconnect">Disconnect</button></span>
    </header>
    <p class="note">${capabilityChip('analysis')}<span>${esc(ANALYSIS_NOTE)} Discovery, patterns and the lab’s screenshot comparison work on any of these.</span></p>
    ${
      !v || v.loading
        ? `<div class="loader-row pad">${statusIcon('running')}<span>Loading your projects…</span></div>`
        : v.error
          ? `<div class="note note--warn">${statusIcon('warn', { size: 'sm' })}<span>${esc(v.error)}</span></div>`
          : !list.length
            ? '<p class="muted pad">No projects in this account.</p>'
            : `<div class="table-card"><table class="table vtable">
                <thead><tr><th>Project</th><th>Production URL</th><th>Framework</th><th>Updated</th><th class="actions"><span class="sr-only">Actions</span></th></tr></thead>
                <tbody>${list
                  .map((p) => {
                    const url = safeHref(p.production_url);
                    return `<tr data-key="${esc(p.id)}">
                      <td><div class="cell-title">${esc(p.name)}</div>${p.repo ? `<div class="muted small">${esc(p.repo)}</div>` : ''}</td>
                      <td>${url ? `<a class="link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(host(url))}${ICONS.external}</a>${p.domains.length > 1 ? `<div class="muted small">and ${p.domains.length - 1} more</div>` : ''}` : '<span class="muted">No production URL</span>'}</td>
                      <td>${p.framework ? esc(p.framework) : '<span class="muted">–</span>'}</td>
                      <td>${p.updated_at ? esc(dateTime(p.updated_at)) : '–'}</td>
                      <td class="actions">${url ? `<a class="btn btn--sm btn--ghost" href="/shops?url=${encodeURIComponent(url)}" data-nav>Connect</a>` : ''}</td>
                    </tr>`;
                  })
                  .join('')}</tbody>
              </table></div>`
    }
  </article>`;
}

export function renderConnections(S) {
  const shops = S.detect?.shops;
  return `<section class="page page--conn">
    <header class="page__head">
      ${headline('Connections.').replace('</h1>', `${xp('connections')}</h1>`)}
      <p class="lede">Bring in sites that live somewhere else. Shops on this server need no connection: the console finds them on its own.</p>
    </header>
    ${vercelCard(S)}
    <div class="grid-2 block">
      <article class="card conn">
        <header class="conn__head"><h2 class="h3">Shops on this server</h2>${chip('Automatic', 'done')}</header>
        <p>${shops ? `${shops.length} shops found in the shop registry, ${shops.filter((s) => s.health?.ok).length} running right now.` : 'Checking the shop registry…'} They run on the Splitpath engine, so the whole loop works on them.</p>
        <a class="link" href="/shops" data-nav>See your shops${ICONS.chevron}</a>
      </article>
      <article class="card conn">
        <h2 class="h3">What works where</h2>
        <table class="table cantable">
          <thead><tr><th>Step</th><th>On this server</th><th>Vercel or any URL</th></tr></thead>
          <tbody>${CAN.map(([what, a, b]) => `<tr><td>${esc(what)}</td><td>${a ? statusIcon('done', { size: 'xs' }) : statusIcon('stopped', { size: 'xs' })}</td><td>${b ? statusIcon('done', { size: 'xs' }) : `<span class="cant">${statusIcon('stopped', { size: 'xs', label: false })}<span class="small">Needs the snippet</span></span>`}</td></tr>`).join('')}</tbody>
        </table>
      </article>
    </div>
  </section>`;
}
