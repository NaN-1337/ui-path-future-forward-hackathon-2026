// History: one shop's history book (history/<shop_id>.jsonl). A timeline of its runs and every idea it has tried,
// with the outcome. Future runs read the same book, so they don't repeat what already failed.
import { esc, attr } from '../dom.js';
import { dropdown } from '../dropdown.js';
import { statusIcon, chip, dateTime, pct, headline, ICONS, TYPE_NAMES, PAGE_NAMES, OUTCOME_COPY, DECISION_COPY, ORIGIN_COPY, labScore, labScoreHtml } from '../ui.js';
import { xp } from '../explain.js';

const outcomeChip = (o, extra = '') => chip(OUTCOME_COPY[o]?.label || o, OUTCOME_COPY[o]?.tone || 'neutral', extra);
const lift = (x) => (x == null ? '–' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} pts`);

function runLink(S, id) {
  if (!id) return '–';
  const local = (S.runs || []).some((r) => r.run_id === id);
  return local ? `<a class="link" href="/runs/${encodeURIComponent(id)}" data-nav>${esc(id)}</a>` : esc(id);
}

function ideasTable(S, h) {
  if (!h.ideas.length) return '<p class="muted pad">No ideas recorded yet.</p>';
  return `<div class="table-card"><table class="table ideas-table">
    <thead><tr><th>Idea</th><th>Outcome</th><th>Best lab score</th><th class="num">Live lift</th><th>Last run</th><th>What we learned</th></tr></thead>
    <tbody>${h.ideas
      .map(
        (i) => `<tr data-key="${esc(i.key)}" data-outcome="${esc(i.outcome)}">
          <td><div class="cell-title">${esc(i.title)}</div><div class="muted small">${esc(TYPE_NAMES[i.type] || i.type)} on the ${esc((PAGE_NAMES[i.page] || i.page || '').toLowerCase())} page</div></td>
          <td>${outcomeChip(i.outcome)}</td>
          <td class="hist-score">${i.best_lab ? labScoreHtml(i.best_lab) : i.times_tested ? '<span class="labscore labscore--old">confidence not computed</span>' : '–'}</td>
          <td class="num">${lift(i.live_rate_lift)}</td>
          <td>${runLink(S, i.last_run)}</td>
          <td class="small">${esc(i.note)}<div class="muted">Suggested ${i.times_proposed}×, tested ${i.times_tested}×</div></td>
        </tr>`,
      )
      .join('')}</tbody>
  </table></div>`;
}

const STAGE_WORDS = { adopted: 'Winner made permanent', winner: 'Winner picked', live: 'Live test', lab: 'In the lab', build: 'Building', picked: 'Ideas picked', proposed: 'Ideas suggested', started: 'Started' };

function runCard(S, r) {
  const rows = [];
  if (r.proposed.length)
    rows.push([
      'Suggested',
      `${r.proposed.length} ideas: ${r.proposed
        .slice(0, 6)
        .map((p) => `${esc(p.title)}${p.origin && p.origin !== 'niche' ? ` <span class="muted">(${esc(ORIGIN_COPY[p.origin]?.label.toLowerCase() || p.origin)})</span>` : ''}`)
        .join(', ')}${r.proposed.length > 6 ? ', …' : ''}`,
    ]);
  if (r.picked.length) rows.push(['Picked', r.picked.map((p) => esc(p.title)).join(', ')]);
  if (r.built.length) rows.push(['Built', r.built.map((b) => `${esc(b.title || b.variant_id)} <span class="muted">(${esc(b.status)}${b.revision ? `, revision ${b.revision}` : ''})</span>`).join(', ')]);
  if (r.lab.length)
    rows.push([
      'Lab',
      `<span class="hist-lab">${r.lab
        .map((l) => `<span>${esc(l.title || l.variant_id)} <b>${esc(labScore(l).text)}</b> ${chip(DECISION_COPY[l.decision]?.label || l.decision || '–', DECISION_COPY[l.decision]?.tone)}${l.rounds.length > 1 ? ` <span class="muted">after ${l.rounds.length} rounds</span>` : ''}</span>`)
        .join('')}</span>`,
    ]);
  if (r.went_live) {
    const tot = r.went_live.arms.reduce((s, a) => s + (a.weight || 0), 0) || 1;
    rows.push(['Went live', r.went_live.arms.map((a) => `${esc(a.name)} ${pct((a.weight || 0) / tot)}`).join(', ')]);
  }
  if (r.final) rows.push(['Final numbers', r.final.arms.map((a) => `${esc(a.name)}: ${a.visitors ? `${pct(a.rate, 1)} of ${a.visitors} visitors` : 'no visitors'}`).join('; ')]);
  if (r.winner) rows.push(['Winner', `<b>${esc(r.winner.name)}</b>${r.adopted.length ? ` ${chip('Made permanent', 'people')}` : r.winner.adopt ? ' <span class="muted">(to be made permanent)</span>' : ''}`]);
  if (r.reverted.length) rows.push(['Reverted', r.reverted.map((x) => esc(x.variant_id)).join(', ')]);
  return `<li class="tl__item" data-key="${esc(r.run_id)}">
    <span class="tl__mark tl__mark--${esc(r.stage)}" aria-hidden="true"></span>
    <article class="card tl__card">
      <header class="tl__head"><h3 class="h4">${runLink(S, r.run_id)}</h3><span class="muted small">${esc(dateTime(r.started_at))}</span>${chip(STAGE_WORDS[r.stage] || r.stage, r.stage === 'adopted' ? 'people' : r.stage === 'winner' ? 'done' : 'neutral')}${r.lucky ? chip('Feeling lucky', 'research') : ''}</header>
      ${rows.length ? `<dl class="tl__rows">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : '<p class="muted small">Started; nothing recorded yet.</p>'}
    </article>
  </li>`;
}

export function renderHistory(S) {
  const idx = S.historyIndex;
  const id = S.route.shopId;
  const h = id ? S.history[id] : null;
  const shops = idx?.shops || [];
  const chooser = `<div class="hist-shop"><span class="hist-shop__label" id="hist-shop-l">Shop</span>${dropdown({
    id: 'hist-shop',
    label: 'Choose a shop',
    labelledby: 'hist-shop-l',
    value: id || '',
    attrs: 'data-action="history-shop"',
    options: shops.map((s) => ({ value: s.id, label: s.name, hint: s.has_history ? '' : 'No history yet' })),
  })}</div>`;
  const head = `<header class="page__head page__head--row">
      <div>${headline('History.').replace('</h1>', `${xp('history-book')}</h1>`)}<p class="lede">What every run on a shop suggested, tested and kept. Future runs read this book too, so they don’t repeat what already failed.</p></div>
      ${shops.length ? chooser : ''}
    </header>`;
  if (!h) return `<section class="page page--history">${head}<div class="loader-row pad">${statusIcon('running')}<span>Reading the history book…</span></div></section>`;
  const name = h.shop?.name || id;
  return `<section class="page page--history" data-key="history-${esc(id)}">
    ${head}
    ${h.events ? `<div class="hist-bar">
      <dl class="stats">
        <div><dt>Shop</dt><dd>${esc(name)}</dd></div>
        <div><dt>Runs</dt><dd>${h.totals.runs}</dd></div>
        <div><dt>Ideas tried</dt><dd>${h.totals.tested} of ${h.totals.ideas}</dd></div>
        <div><dt>Adopted</dt><dd>${h.totals.adopted}</dd></div>
        <div><dt>Won live</dt><dd>${h.totals.won_live}</dd></div>
        <div><dt>Lost live</dt><dd>${h.totals.lost_live}</dd></div>
      </dl>
      <span class="hist-gh"><a class="link" id="history-gh" href="${esc(h.github_url)}" target="_blank" rel="noopener noreferrer">The book on GitHub (branch history/${esc(id)})${ICONS.external}</a>${xp('history-github')}</span>
    </div>` : ''}
    ${
      !h.events
        ? `<div class="card empty-card"><p class="h3">No history yet for ${esc(name)}</p><p class="muted">Every run on this shop adds to it: the ideas it suggested, what shoppers and real visitors said, and what became part of the shop.</p><p><a class="link" href="/shops/${encodeURIComponent(id)}" data-nav>Open ${esc(name)} to start a run</a></p></div>`
        : `<section class="block" aria-labelledby="ideas-h" data-xp-host>
            <div class="block__head"><h2 class="h2" id="ideas-h">Ideas${xp('history-ideas')}</h2><span class="muted">One row per idea (type and page), across all runs</span></div>
            <div class="card">${ideasTable(S, h)}</div>
          </section>
          <section class="block" aria-labelledby="runs-h" data-xp-host>
            <div class="block__head"><h2 class="h2" id="runs-h">Runs${xp('history-timeline')}</h2><span class="muted">Newest first</span></div>
            <ol class="tl">${h.runs.map((r) => runCard(S, r)).join('')}</ol>
          </section>`
    }
  </section>`;
}
