export function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeHref(url) {
  const s = String(url ?? '').trim();
  if (/^https?:\/\//i.test(s) || s.startsWith('/')) return esc(s);
  return '#';
}

export function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return esc(iso);
  return d.toISOString().slice(11, 19);
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return esc(iso);
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

export function fmtBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function pct(n) {
  return `${Math.round(Number(n || 0) * 100)}%`;
}

const STEP_ICONS = {
  start: '▶',
  discovery: '⌕',
  approval: '⚑',
  capture: '◫',
  patterns: '◧',
  build: '⚙',
  lab: '⚗',
  decide: '⚖',
  revise: '↻',
  golive: '◈',
  live: '◉',
  winner: '★',
  done: '✓',
  error: '✕',
};

function layout({ title, body, shopUrl, activeNav = 'runs', bodyAttrs = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} — ShopTest Console</title>
  <link rel="stylesheet" href="/public/styles.css">
</head>
<body ${bodyAttrs}>
  <header class="topbar">
    <div class="topbar-inner">
      <a href="/" class="brand">
        <span class="brand-mark" aria-hidden="true">◈</span>
        <span class="brand-name">ShopTest Console</span>
      </a>
      <nav class="topnav">
        <a href="/" class="nav-link ${activeNav === 'runs' ? 'is-active' : ''}">Runs</a>
        <a href="/#new-run" class="nav-link">New run</a>
        <a href="${safeHref(shopUrl)}" target="_blank" rel="noopener" class="nav-link">Open shop ↗</a>
        <a href="${safeHref(shopUrl.replace(/\/$/, '') + '/dashboard')}" target="_blank" rel="noopener" class="nav-link">Live dashboard ↗</a>
      </nav>
    </div>
  </header>
  <main class="page">
    ${body}
  </main>
  <script src="/public/app.js" defer></script>
</body>
</html>`;
}

export function renderRunsPage({ runs, shopUrl, publicShopUrl, error = null, formValues = {} }) {
  const suggestedId = formValues.run_id || `run-${Date.now().toString(36)}`;
  const fv = {
    run_id: suggestedId,
    shop_url: formValues.shop_url || publicShopUrl || shopUrl || 'http://localhost:3000',
    country: formValues.country || 'RO',
    language: formValues.language || 'ro',
    category: formValues.category || 'running shoes',
    price_positioning: formValues.price_positioning || 'mid',
    known_competitors: formValues.known_competitors || '',
    notes: formValues.notes || '',
    persona_count: String(formValues.persona_count || '20'),
    offline: Boolean(formValues.offline),
  };

  const runsRows = runs.length
    ? runs
        .map((r) => {
          const badgeClass = statusBadgeClass(r.status);
          const statusText =
            r.status === 'waiting' && r.pendingGate
              ? `Waiting: ${r.pendingGate}`
              : r.status === 'running'
                ? 'Running'
                : r.status === 'done'
                  ? 'Done'
                  : r.status === 'stopped'
                    ? 'Stopped'
                    : r.status === 'error'
                      ? 'Error'
                      : 'Idle';
          const canResume = !r.runner.running && r.status !== 'done' && r.status !== 'stopped';
          return `<article class="run-card">
            <div class="run-card-main">
              <div class="run-card-title-row">
                <a href="/runs/${esc(r.run_id)}" class="run-id-link mono">${esc(r.run_id)}</a>
                <span class="badge ${badgeClass}">${esc(statusText)}</span>
                ${r.brief.options?.offline ? '<span class="badge badge-neutral">Offline cache</span>' : ''}
                <span class="badge badge-neutral">${esc(r.brief.options?.persona_count ?? 20)} personas</span>
              </div>
              <div class="run-card-meta">
                <span>${esc(r.brief.shop_url)}</span>
                <span>·</span>
                <span>${esc(r.brief.category)} (${esc(r.brief.country)} / ${esc(r.brief.price_positioning)})</span>
                <span>·</span>
                <span title="${esc(r.brief.created_at)}">${esc(fmtDateTime(r.brief.created_at))}</span>
              </div>
              ${
                r.lastLog
                  ? `<p class="run-card-reason"><strong>${esc(r.lastLog.step)}:</strong> ${esc(r.lastLog.reason)}</p>`
                  : '<p class="run-card-reason muted">No log entries yet.</p>'
              }
            </div>
            <div class="run-card-actions">
              <a href="/runs/${esc(r.run_id)}" class="btn btn-primary">Open run</a>
              ${
                canResume
                  ? `<form method="post" action="/runs/${esc(r.run_id)}/resume" class="inline-form">
                      <button type="submit" class="btn btn-secondary">Resume</button>
                    </form>`
                  : ''
              }
              <form method="post" action="/runs/${esc(r.run_id)}/replay" class="inline-form">
                <button type="submit" class="btn btn-ghost" title="Clone brief with OFFLINE=1 and run from cache">Replay offline</button>
              </form>
            </div>
          </article>`;
        })
        .join('')
    : `<div class="empty-state">
        <p><strong>No experiment runs yet.</strong></p>
        <p>Start a run on the left with your shop URL and brief to launch competitor discovery, pattern extraction, variant building, and the synthetic lab.</p>
      </div>`;

  const body = `
    <section class="home-hero">
      <div>
        <h1>Experiment control room</h1>
        <p class="lead">Launch an autonomous conversion-testing run, inspect every product-agent decision, and approve the four control gates.</p>
      </div>
    </section>

    <div class="home-grid">
      <section class="panel" id="new-run">
        <div class="panel-header">
          <h2>New run</h2>
          <p class="panel-sub">Writes <code>brief.json</code> and starts the runner in watch mode.</p>
        </div>
        ${error ? `<div class="alert alert-error" role="alert">${esc(error)}</div>` : ''}
        <form method="post" action="/runs" class="stack-form">
          <div class="field-row">
            <label class="field">
              <span>Run ID</span>
              <input type="text" name="run_id" value="${esc(fv.run_id)}" required pattern="[a-z0-9][a-z0-9-]{2,63}" class="mono" autocomplete="off">
            </label>
            <label class="field">
              <span>Shop URL</span>
              <input type="url" name="shop_url" value="${esc(fv.shop_url)}" required placeholder="http://localhost:3000">
            </label>
          </div>

          <div class="field-row three-col">
            <label class="field">
              <span>Category</span>
              <input type="text" name="category" value="${esc(fv.category)}" required>
            </label>
            <label class="field" title="ISO 3166-1 alpha-2, e.g. RO">
              <span>Country</span>
              <input type="text" name="country" value="${esc(fv.country)}" maxlength="4" required>
            </label>
            <label class="field">
              <span>Language</span>
              <input type="text" name="language" value="${esc(fv.language)}" maxlength="8" required>
            </label>
          </div>

          <div class="field-row">
            <label class="field">
              <span>Price positioning</span>
              <select name="price_positioning">
                <option value="budget" ${fv.price_positioning === 'budget' ? 'selected' : ''}>Budget</option>
                <option value="mid" ${fv.price_positioning === 'mid' ? 'selected' : ''}>Mid-market</option>
                <option value="premium" ${fv.price_positioning === 'premium' ? 'selected' : ''}>Premium</option>
              </select>
            </label>
            <div class="field">
              <span>Synthetic lab personas</span>
              <div class="segmented">
                <label class="seg-opt">
                  <input type="radio" name="persona_count" value="20" ${fv.persona_count !== '100' ? 'checked' : ''}>
                  <span>20 (fast dev)</span>
                </label>
                <label class="seg-opt">
                  <input type="radio" name="persona_count" value="100" ${fv.persona_count === '100' ? 'checked' : ''}>
                  <span>100 (demo)</span>
                </label>
              </div>
            </div>
          </div>

          <label class="field">
            <span>Known competitors (optional, one URL per line or comma-separated)</span>
            <textarea name="known_competitors" rows="3" placeholder="https://shop-a.example&#10;https://shop-b.example">${esc(fv.known_competitors)}</textarea>
          </label>

          <label class="field">
            <span>Notes (optional)</span>
            <textarea name="notes" rows="2" placeholder="Target conversion goal, brand constraints, etc.">${esc(fv.notes)}</textarea>
          </label>

          <label class="check-row">
            <input type="checkbox" name="offline" value="1" ${fv.offline ? 'checked' : ''}>
            <span>Offline replay (cache only; fail on any cache miss)</span>
          </label>

          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-lg">Start run</button>
          </div>
        </form>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h2>Runs (${runs.length})</h2>
          <p class="panel-sub">Inspect timelines, resume paused runners, or replay a run offline.</p>
        </div>
        <div class="runs-list">
          ${runsRows}
        </div>
      </section>
    </div>
  `;

  return layout({
    title: 'Runs',
    body,
    shopUrl: publicShopUrl || shopUrl,
    activeNav: 'runs',
  });
}

function statusBadgeClass(status) {
  if (status === 'waiting') return 'badge-amber';
  if (status === 'running') return 'badge-signal';
  if (status === 'done') return 'badge-done';
  if (status === 'stopped' || status === 'error') return 'badge-crimson';
  return 'badge-neutral';
}

export function renderStepperHtml(stepper) {
  const pauseSvg =
    '<svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><rect x="2" y="2" width="3" height="8" rx="0.7"/><rect x="7" y="2" width="3" height="8" rx="0.7"/></svg>';
  return stepper
    .map((s) => {
      const icon =
        s.state === 'done'
          ? '✓'
          : s.state === 'waiting'
            ? pauseSvg
            : s.state === 'active'
              ? '●'
              : s.state === 'rejected'
                ? '✕'
                : '○';
      return `<div class="step-node is-${esc(s.state)}" data-step-key="${esc(s.key)}">
        <span class="step-dot" aria-hidden="true">${icon}</span>
        <span class="step-label">${esc(s.label)}</span>
      </div>`;
    })
    .join('<span class="step-arrow" aria-hidden="true">→</span>');
}

export function renderTimelineEntry(entry, idx) {
  const icon = STEP_ICONS[entry.step] || '•';
  const levelClass = entry.level === 'error' ? 'is-error' : entry.level === 'warn' ? 'is-warn' : '';
  const hasPayload = entry.input !== undefined || entry.data !== undefined;
  const payload = {};
  if (entry.input !== undefined) payload.input = entry.input;
  if (entry.data !== undefined) payload.data = entry.data;

  return `<li class="tl-item ${levelClass}" data-log-index="${idx}">
    <div class="tl-rail">
      <span class="tl-icon" title="${esc(entry.step)}">${icon}</span>
    </div>
    <div class="tl-body">
      <div class="tl-meta">
        <time class="tl-time mono" datetime="${esc(entry.ts)}" title="${esc(entry.ts)}">${esc(fmtTime(entry.ts))}</time>
        <span class="tl-step">${esc(entry.step)}</span>
        <span class="badge ${
          entry.level === 'error'
            ? 'badge-crimson'
            : entry.level === 'warn'
              ? 'badge-amber'
              : entry.decision === 'promote' || entry.decision === 'verified' || entry.decision === 'done'
                ? 'badge-signal'
                : entry.decision === 'drop' || entry.decision === 'rejected'
                  ? 'badge-crimson'
                  : entry.decision === 'wait_approval' || entry.decision === 'revise' || entry.decision === 'ask'
                    ? 'badge-amber'
                    : 'badge-neutral'
        } mono">${esc(entry.decision)}</span>
        ${entry.variant_id ? `<span class="badge badge-variant mono">${esc(entry.variant_id)}</span>` : ''}
      </div>
      <p class="tl-reason">${esc(entry.reason)}</p>
      ${
        hasPayload
          ? `<details class="tl-details">
              <summary>Inspect input / data</summary>
              <pre class="code-block mono">${esc(JSON.stringify(payload, null, 2))}</pre>
            </details>`
          : ''
      }
    </div>
  </li>`;
}

export function renderGatePanel(detail, shopResults = null, error = null) {
  const gate = detail.pendingGate;
  if (!gate) {
    // If latest log was wait_approval and approvals[gate] exists, runner is waking up (~2s)
    const last = detail.log.at(-1);
    if (last?.decision === 'wait_approval' && last.data?.gate && detail.approvals?.[last.data.gate]) {
      return `<section class="gate-card gate-advancing" data-gate="">
        <div class="gate-head">
          <span class="badge badge-signal">Approved</span>
          <h2>Approval saved for ${esc(last.data.gate)} — advancing runner…</h2>
        </div>
        <p class="muted">The runner polls every 2 seconds and will continue automatically.</p>
      </section>`;
    }
    return `<div data-gate=""></div>`;
  }

  const errHtml = error ? `<div class="alert alert-error" role="alert">${esc(error)}</div>` : '';

  if (gate === 'competitors') {
    const sites = detail.competitors?.sites || [];
    const rows = sites
      .map(
        (s) => `<label class="choice-card competitor-card">
        <div class="choice-check">
          <input type="checkbox" name="items" value="${esc(s.id)}" checked>
        </div>
        <div class="choice-body">
          <div class="choice-top">
            <strong class="choice-title">${esc(s.name)}</strong>
            <span class="badge ${s.kind === 'reference' ? 'badge-neutral' : 'badge-signal'}">${esc(s.kind)}</span>
            <span class="badge badge-neutral">capture: ${esc(s.capture_status || 'pending')}</span>
            ${s.score !== undefined ? `<span class="badge badge-neutral mono">score ${esc(s.score)}</span>` : ''}
          </div>
          <div class="choice-url">
            <a href="${safeHref(s.url)}" target="_blank" rel="noopener" class="mono">${esc(s.url)} ↗</a>
          </div>
          <p class="choice-desc">${esc(s.reason)}</p>
        </div>
      </label>`,
      )
      .join('');

    return `<section class="gate-card" data-gate="competitors">
      <div class="gate-head">
        <div>
          <span class="badge badge-amber">Approval 1 of 4 · Competitors</span>
          <h2>Confirm competitor sites to capture</h2>
        </div>
        <span class="badge badge-neutral">source: ${esc(detail.competitors?.source || 'unknown')}</span>
      </div>
      <p class="gate-intro">Review candidate sites found for your shop. Uncheck any irrelevant domains before page capture begins.</p>
      ${errHtml}
      <form method="post" action="/runs/${esc(detail.run_id)}/approve/competitors" class="gate-form" data-gate-form="competitors">
        <div class="choices-stack">${rows || '<p class="muted">No candidate sites found in competitors.json.</p>'}</div>
        ${renderReviewerControls('Approve selected competitors')}
      </form>
    </section>`;
  }

  if (gate === 'patterns') {
    const patterns = [...(detail.patterns?.patterns || [])].sort((a, b) => a.rank - b.rank);
    const selfAudit = detail.patterns?.self_audit;
    let autoChecked = 0;

    const cards = patterns
      .map((p) => {
        const blocked = Boolean(p.needs_facts);
        const shouldCheck = !blocked && autoChecked < 4;
        if (shouldCheck) autoChecked++;

        const cropsHtml = (p.evidence || [])
          .map((ev) => {
            const imgSrc = `/runs/${encodeURIComponent(detail.run_id)}/files/${ev.crop.split('/').map(encodeURIComponent).join('/')}`;
            return `<figure class="evidence-fig">
              <img src="${imgSrc}" alt="${esc(p.title)} evidence from ${esc(ev.site)} ${esc(ev.page)}" loading="lazy">
              <figcaption>
                <span class="mono">${esc(ev.site)} · ${esc(ev.page)}</span>
                ${ev.note ? ` — ${esc(ev.note)}` : ''}
              </figcaption>
            </figure>`;
          })
          .join('');

        return `<div class="choice-card pattern-card ${blocked ? 'is-blocked' : ''}">
          <div class="choice-check">
            ${
              blocked
                ? `<input type="checkbox" disabled title="Cannot select: requires facts not in facts.json">`
                : `<input type="checkbox" name="items" value="${esc(p.id)}" ${shouldCheck ? 'checked' : ''} class="pattern-checkbox">`
            }
          </div>
          <div class="choice-body">
            <div class="choice-top">
              <span class="rank-pill mono">#${esc(p.rank)}</span>
              <strong class="choice-title">${esc(p.title)}</strong>
              <span class="badge badge-neutral">${esc(p.type)}</span>
              <span class="badge badge-neutral">${esc(p.page)} page</span>
              ${blocked ? '<span class="badge badge-crimson">Needs shop facts</span>' : ''}
            </div>
            <p class="choice-desc">${esc(p.description)}</p>
            ${
              blocked
                ? `<div class="facts-warning"><strong>Not selectable:</strong> ${esc(p.facts_note || 'Requires shop data not backed by facts.json.')}</div>`
                : ''
            }
            <div class="pattern-metrics">
              <span>Frequency: <strong>${pct(p.frequency)}</strong></span>
              <span>Build cost: <strong>${esc(p.build_cost)}/3</strong></span>
              <span>Visibility: <strong>${esc(p.visibility)}/3${p.visibility === 3 ? ' (above fold)' : ''}</strong></span>
              <span class="mono">Score: ${Number(p.score).toFixed(2)}</span>
            </div>
            ${cropsHtml ? `<div class="evidence-grid">${cropsHtml}</div>` : ''}
          </div>
        </div>`;
      })
      .join('');

    return `<section class="gate-card" data-gate="patterns">
      <div class="gate-head">
        <div>
          <span class="badge badge-amber">Approval 2 of 4 · Patterns</span>
          <h2>Pick 3–4 pattern gaps to build</h2>
        </div>
        <span class="badge badge-neutral" id="pattern-count-pill">Selected: ${autoChecked}</span>
      </div>
      ${
        selfAudit
          ? `<div class="audit-strip">
              <strong>Self-audit of your shop:</strong>
              Already present: ${selfAudit.present_types?.length ? esc(selfAudit.present_types.join(', ')) : 'none detected'}.
              ${selfAudit.notes ? esc(selfAudit.notes) : ''}
            </div>`
          : ''
      }
      ${errHtml}
      <form method="post" action="/runs/${esc(detail.run_id)}/approve/patterns" class="gate-form" data-gate-form="patterns">
        <div class="choices-stack">${cards}</div>
        ${renderReviewerControls('Build selected patterns')}
      </form>
    </section>`;
  }

  if (gate === 'golive') {
    const aa = detail.aa;
    const patternsById = Object.fromEntries((detail.patterns?.patterns || []).map((p) => [p.id, p]));
    const variantIds = Array.from(new Set([...Object.keys(detail.variants), ...Object.keys(detail.labResults)]));

    const aaHtml = aa
      ? `<div class="aa-banner">
          <div class="aa-main">
            <span class="badge badge-signal">A/A Sanity Check</span>
            <div class="aa-stat">P(better) = <strong class="mono">${Number(aa.probability).toFixed(2)}</strong></div>
            <span class="muted">(target ≈ 0.50 · ${esc(aa.persona_count)} personas · mean diff ${Number(aa.mean_diff).toFixed(3)} · SE ${Number(aa.std_error).toFixed(3)})</span>
          </div>
          ${
            aa.picks
              ? `<div class="aa-picks mono">Picks: variant ${esc(aa.picks.variant)} / control ${esc(aa.picks.control)} / neither ${esc(aa.picks.neither)}</div>`
              : ''
          }
        </div>`
      : '';

    const variantCards = variantIds
      .map((vid) => {
        const v = detail.variants[vid];
        const r = detail.labResults[vid];
        const pat = v ? patternsById[v.pattern_id] : null;
        const canLaunch = v?.status === 'verified' && Boolean(r);
        const decision = r?.decision || 'ask';
        const defaultChecked = canLaunch && decision === 'promote';
        const needsOverride = decision === 'drop' || decision === 'ask' || decision === 'revise';
        const prob = r ? Number(r.probability) : 0;
        const probPct = Math.max(0, Math.min(100, prob * 100));

        const attemptsHtml = (v?.attempts || [])
          .map((at) => {
            const checkPill = (label, chk) => {
              if (!chk) return `<span class="chk-pill is-skip">${esc(label)}: —</span>`;
              return `<span class="chk-pill ${chk.pass ? 'is-pass' : 'is-fail'}" title="${esc(chk.detail)}">
                ${chk.pass ? '✓' : '✕'} ${esc(label)}: ${esc(chk.detail)}
              </span>`;
            };
            return `<div class="attempt-row">
              <span class="mono attempt-n">Attempt ${esc(at.n)}</span>
              <div class="attempt-checks">
                ${checkPill('Build', at.checks?.build)}
                ${checkPill('Smoke', at.checks?.smoke)}
                ${checkPill('Visibility', at.checks?.visibility)}
              </div>
              ${at.error ? `<span class="attempt-err">${esc(at.error)}</span>` : ''}
            </div>`;
          })
          .join('');

        const historyHtml =
          r?.history?.length > 0
            ? `<div class="history-box">
                <strong>Revision history:</strong>
                <div class="history-pills">
                  ${r.history
                    .map(
                      (h) =>
                        `<span class="badge badge-neutral mono">Rev ${esc(h.revision)}: P=${Number(h.probability).toFixed(2)} (${esc(h.decision)})</span>`,
                    )
                    .join(' → ')}
                  → <span class="badge badge-signal mono">Rev ${esc(r.revision)}: P=${prob.toFixed(2)} (${esc(r.decision)})</span>
                </div>
              </div>`
            : '';

        // Screenshots side-by-side
        const page = r?.page || pat?.page || 'home';
        const controlShot = detail.selfCaptures?.[page] || detail.selfCaptures?.home || null;
        const variantShots = [];
        if (v?.screenshots) {
          for (const [pg, relP] of Object.entries(v.screenshots)) {
            variantShots.push({ label: `Variant (${pg})`, relPath: relP });
          }
        }
        if (detail.labShots?.[vid]) {
          for (const relP of detail.labShots[vid]) {
            variantShots.push({ label: relP.split('/').pop(), relPath: relP });
          }
        }

        const shotsHtml =
          controlShot || variantShots.length
            ? `<div class="shots-compare">
                ${
                  controlShot
                    ? `<figure class="shot-box">
                        <figcaption>Control (${esc(page)})</figcaption>
                        <img src="/runs/${encodeURIComponent(detail.run_id)}/files/${controlShot.split('/').map(encodeURIComponent).join('/')}" alt="Control screenshot" loading="lazy">
                      </figure>`
                    : ''
                }
                ${
                  variantShots.length
                    ? variantShots
                        .map(
                          (sh) => `<figure class="shot-box">
                            <figcaption>${esc(sh.label)}</figcaption>
                            <img src="/runs/${encodeURIComponent(detail.run_id)}/files/${sh.relPath.split('/').map(encodeURIComponent).join('/')}" alt="${esc(sh.label)}" loading="lazy">
                          </figure>`,
                        )
                        .join('')
                    : `<div class="shot-box shot-missing"><span>No variant screenshot saved (stub mode)</span></div>`
                }
              </div>`
            : '';

        return `<article class="variant-card" data-variant-id="${esc(vid)}" data-lab-decision="${esc(decision)}">
          <div class="variant-head">
            <div class="variant-title-wrap">
              ${
                canLaunch
                  ? `<input type="checkbox" name="items" value="${esc(vid)}" ${defaultChecked ? 'checked' : ''} class="golive-var-check">`
                  : `<input type="checkbox" disabled>`
              }
              <div>
                <div class="choice-top">
                  <strong class="choice-title">${esc(pat?.title || vid)}</strong>
                  <span class="badge badge-variant mono">${esc(vid)}</span>
                  <span class="badge ${v?.status === 'verified' ? 'badge-signal' : 'badge-crimson'}">${esc(v?.status || 'unknown')}</span>
                  <span class="badge badge-neutral mono">Rev ${esc(v?.revision ?? 0)}</span>
                  ${
                    r
                      ? `<span class="badge ${
                          decision === 'promote' ? 'badge-signal' : decision === 'drop' ? 'badge-crimson' : 'badge-amber'
                        }">Lab: ${esc(decision)}</span>`
                      : ''
                  }
                </div>
                ${
                  v?.preview_url
                    ? `<a href="${safeHref(v.preview_url)}" target="_blank" rel="noopener" class="preview-link mono">Preview variant ↗</a>`
                    : ''
                }
              </div>
            </div>
            ${
              canLaunch
                ? `<div class="weight-control">
                    <label>
                      <span>Weight</span>
                      <input type="number" name="split_${esc(vid)}" value="1" min="0" step="1" class="split-weight-input mono" data-arm="${esc(vid)}">
                    </label>
                    <span class="split-share mono" data-share-for="${esc(vid)}">—</span>
                  </div>`
                : ''
            }
          </div>

          ${
            needsOverride && canLaunch
              ? `<div class="override-note" data-override-note="${esc(vid)}">
                  Lab recommended <strong>${esc(decision)}</strong>. Check the box above to override and include this variant in the live split (<code>approvals.golive.overrides.${esc(vid)} = "promote"</code>).
                </div>`
              : ''
          }
          ${v?.failure_reason ? `<div class="alert alert-error">${esc(v.failure_reason)}</div>` : ''}

          ${
            r
              ? `<div class="prob-block">
                  <div class="prob-header">
                    <span>Lab probability P(variant &gt; control)</span>
                    <strong class="mono prob-val">${prob.toFixed(2)}</strong>
                  </div>
                  <div class="prob-bar" aria-label="Probability ${prob.toFixed(2)}">
                    <div class="prob-zone zone-drop" style="width:20%"></div>
                    <div class="prob-zone zone-revise" style="left:20%;width:60%"></div>
                    <div class="prob-zone zone-promote" style="left:80%;width:20%"></div>
                    <div class="prob-thresh" style="left:20%" title="Drop threshold 0.20"><span>0.20</span></div>
                    <div class="prob-thresh" style="left:80%" title="Promote threshold 0.80"><span>0.80</span></div>
                    <div class="prob-marker" style="left:${probPct.toFixed(1)}%"></div>
                  </div>
                  <div class="prob-meta mono">
                    <span>${esc(r.persona_count)} personas</span>
                    ${r.picks ? `<span>Picks: ${esc(r.picks.variant)} var / ${esc(r.picks.control)} ctrl / ${esc(r.picks.neither)} tie</span>` : ''}
                    <span>Mean diff: ${Number(r.mean_diff).toFixed(3)} · SE: ${Number(r.std_error).toFixed(3)}</span>
                  </div>
                </div>`
              : ''
          }

          ${
            r?.top_reasons
              ? `<div class="reasons-grid">
                  <div>
                    <h4 class="reason-col-head is-for">Top reasons for</h4>
                    <ul class="reason-list">${(r.top_reasons.for || []).map((t) => `<li>${esc(t)}</li>`).join('') || '<li class="muted">None</li>'}</ul>
                  </div>
                  <div>
                    <h4 class="reason-col-head is-against">Top reasons against</h4>
                    <ul class="reason-list">${(r.top_reasons.against || []).map((t) => `<li>${esc(t)}</li>`).join('') || '<li class="muted">None</li>'}</ul>
                  </div>
                </div>`
              : ''
          }

          ${historyHtml}
          ${attemptsHtml ? `<div class="attempts-box"><strong>Builder verification attempts</strong>${attemptsHtml}</div>` : ''}
          ${shotsHtml}
        </article>`;
      })
      .join('');

    return `<section class="gate-card" data-gate="golive">
      <div class="gate-head">
        <div>
          <span class="badge badge-amber">Approval 3 of 4 · Go-live</span>
          <h2>Review lab scores & configure live traffic split</h2>
        </div>
      </div>
      ${aaHtml}
      ${errHtml}
      <form method="post" action="/runs/${esc(detail.run_id)}/approve/golive" class="gate-form" data-gate-form="golive">
        <div class="control-arm-bar">
          <div>
            <strong>Control (baseline shop)</strong>
            <span class="muted">Always included in live split as the reference arm.</span>
          </div>
          <div class="weight-control">
            <label>
              <span>Weight</span>
              <input type="number" name="split_control" value="1" min="0" step="1" class="split-weight-input mono" data-arm="control">
            </label>
            <span class="split-share mono" data-share-for="control">—</span>
          </div>
        </div>
        <div class="variants-stack">${variantCards}</div>
        ${renderReviewerControls('Launch live A/B split')}
      </form>
    </section>`;
  }

  if (gate === 'winner') {
    const dashboardUrl = `${(detail.publicShopUrl || detail.shopUrl).replace(/\/$/, '')}/dashboard`;
    const candidateIds = ['control', ...(detail.approvals?.golive?.items || [])];
    const armsById = Object.fromEntries((shopResults?.arms || []).map((a) => [a.variant_id, a]));

    const resultsContent = renderWinnerResultsInner(detail.run_id, candidateIds, armsById, shopResults);

    return `<section class="gate-card" data-gate="winner">
      <div class="gate-head">
        <div>
          <span class="badge badge-amber">Approval 4 of 4 · Winner</span>
          <h2>Review live conversion results & pick winner</h2>
        </div>
        <a href="${safeHref(dashboardUrl)}" target="_blank" rel="noopener" class="btn btn-secondary">Shop dashboard ↗</a>
      </div>
      ${errHtml}
      <form method="post" action="/runs/${esc(detail.run_id)}/approve/winner" class="gate-form" data-gate-form="winner">
        <div id="winner-results-box" data-run-id="${esc(detail.run_id)}">
          ${resultsContent}
        </div>
        ${renderReviewerControls('Confirm winner & close test')}
      </form>
    </section>`;
  }

  return `<div data-gate=""></div>`;
}

export function renderWinnerResultsInner(runId, candidateIds, armsById, shopResults) {
  const reachableBanner =
    shopResults && !shopResults.reachable
      ? `<div class="alert alert-warn">
          <strong>Shop results unreachable:</strong> ${esc(shopResults.error || 'Could not reach shop API')}
          (<span class="mono">${esc(shopResults.url || '')}</span>). You can still select a winner below.
        </div>`
      : '';

  const rows = candidateIds
    .map((id, idx) => {
      const arm = armsById[id];
      const visitors = arm ? arm.visitors : 0;
      const views = arm ? arm.views : 0;
      const atc = arm ? arm.add_to_cart : 0;
      const checkout = arm ? arm.checkout : 0;
      const rate = arm ? `${(arm.rate * 100).toFixed(1)}%` : '—';
      const ci = arm ? `${(arm.ci_low * 100).toFixed(1)}% – ${(arm.ci_high * 100).toFixed(1)}%` : '—';

      return `<label class="winner-row">
        <input type="radio" name="items" value="${esc(id)}" ${idx === 0 ? 'checked' : ''} required>
        <div class="winner-arm-info">
          <strong class="mono">${esc(id)}</strong>
          ${id === 'control' ? '<span class="badge badge-neutral">Baseline</span>' : '<span class="badge badge-variant">Variant</span>'}
        </div>
        <div class="winner-metrics mono">
          <span>Visitors: <strong>${esc(visitors)}</strong></span>
          <span>Views: <strong>${esc(views)}</strong></span>
          <span>Add to cart: <strong>${esc(atc)}</strong></span>
          <span>Checkout: <strong>${esc(checkout)}</strong></span>
          <span>Rate: <strong>${esc(rate)}</strong></span>
          <span>95% CI: <strong>${esc(ci)}</strong></span>
        </div>
      </label>`;
    })
    .join('');

  return `${reachableBanner}
    <div class="winner-toolbar">
      <span class="muted">${shopResults?.updated_at ? `Updated ${fmtDateTime(shopResults.updated_at)}` : 'Live arms'}</span>
      <button type="button" class="btn btn-ghost btn-sm" id="refresh-results-btn">Refresh results</button>
    </div>
    <div class="choices-stack">${rows}</div>`;
}

function renderReviewerControls(approveLabel) {
  return `<div class="reviewer-bar">
    <label class="field inline-field">
      <span>Approved by</span>
      <input type="text" name="by" value="owner" class="reviewer-name-input" required>
    </label>
    <label class="field grow-field">
      <span>Comment (optional)</span>
      <input type="text" name="comment" placeholder="Reason or note for the run record">
    </label>
    <div class="gate-buttons">
      <button type="submit" name="action" value="reject" class="btn btn-danger-outline" formnovalidate>Reject & stop</button>
      <button type="submit" name="action" value="approve" class="btn btn-primary btn-lg">${esc(approveLabel)}</button>
    </div>
  </div>`;
}

export function renderFilesPanelInner(runId, files) {
  const groups = new Map();
  for (const f of files) {
    if (!groups.has(f.group)) groups.set(f.group, []);
    groups.get(f.group).push(f);
  }
  if (!files.length) return '<p class="muted">No files written yet.</p>';

  const renderLink = (f) => {
    const href = `/runs/${encodeURIComponent(runId)}/files/${f.path.split('/').map(encodeURIComponent).join('/')}`;
    return `<li>
      <a href="${href}" class="file-link" data-file-path="${esc(f.path)}" data-file-ext="${esc(f.ext)}">
        <span class="mono file-name">${esc(f.path)}</span>
        <span class="file-size mono">${esc(fmtBytes(f.size))}</span>
      </a>
    </li>`;
  };

  return Array.from(groups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([group, items]) => {
      const captures = items.filter((f) => f.path.startsWith('captures/'));
      const nonCaptures = items.filter((f) => !f.path.startsWith('captures/'));
      const capturesHtml =
        captures.length > 4
          ? `<details class="file-subdetails">
              <summary class="file-subsummary mono">captures/ (${captures.length} files)</summary>
              <ul class="file-list">${captures.map(renderLink).join('')}</ul>
            </details>`
          : `<ul class="file-list">${captures.map(renderLink).join('')}</ul>`;

      return `<div class="file-group">
        <div class="file-group-title">${esc(group)}</div>
        ${nonCaptures.length ? `<ul class="file-list">${nonCaptures.map(renderLink).join('')}</ul>` : ''}
        ${captures.length ? capturesHtml : ''}
      </div>`;
    })
    .join('');
}

export function renderRunPage(detail, shopResults = null, error = null) {
  const b = detail.brief;
  const badgeClass = statusBadgeClass(detail.status);
  const statusLabel =
    detail.status === 'waiting' && detail.pendingGate
      ? `Waiting: ${detail.pendingGate}`
      : detail.status === 'running'
        ? `Running (pid ${detail.runner.pid})`
        : detail.status === 'done'
          ? 'Done'
          : detail.status === 'stopped'
            ? 'Stopped'
            : detail.status === 'error'
              ? 'Error'
              : 'Idle';

  const canResume = !detail.runner.running && detail.status !== 'done' && detail.status !== 'stopped';

  const approvalsSummary = Object.entries(detail.approvals || {})
    .map(
      ([gate, a]) => `<div class="approval-chip ${a.approved ? 'is-ok' : 'is-rej'}">
        <strong>${esc(gate)}</strong>: ${a.approved ? 'Approved' : 'Rejected'} by ${esc(a.by)} at ${esc(fmtTime(a.at))}
        ${a.items?.length ? `(<span class="mono">${esc(a.items.join(', '))}</span>)` : ''}
        ${a.comment ? ` — “${esc(a.comment)}”` : ''}
      </div>`,
    )
    .join('');

  const timelineHtml = detail.log.length
    ? detail.log.map((e, i) => renderTimelineEntry(e, i)).join('')
    : '<li class="tl-empty muted">Waiting for runner to write the first log entry…</li>';

  const body = `
    <div class="run-header">
      <div class="run-header-top">
        <div>
          <a href="/" class="back-link">← All runs</a>
          <div class="run-title-row">
            <h1 class="mono">${esc(detail.run_id)}</h1>
            <span class="badge ${badgeClass}" id="run-status-badge">${esc(statusLabel)}</span>
            ${b.options?.offline ? '<span class="badge badge-neutral">Offline cache</span>' : ''}
          </div>
          <p class="run-subtitle">
            <a href="${safeHref(b.shop_url)}" target="_blank" rel="noopener">${esc(b.shop_url)} ↗</a>
            · ${esc(b.category)} · ${esc(b.country)}/${esc(b.language)} · ${esc(b.price_positioning)} · ${esc(b.options?.persona_count ?? 20)} personas
          </p>
        </div>
        <div class="run-header-actions">
          <form method="post" action="/runs/${esc(detail.run_id)}/resume" id="resume-form" style="${canResume ? '' : 'display:none'}">
            <button type="submit" class="btn btn-secondary">Resume runner</button>
          </form>
          <form method="post" action="/runs/${esc(detail.run_id)}/replay">
            <button type="submit" class="btn btn-ghost">Replay offline</button>
          </form>
        </div>
      </div>

      <nav class="stepper" aria-label="Run progress" id="run-stepper">
        ${renderStepperHtml(detail.stepper)}
      </nav>
    </div>

    <div class="run-layout">
      <div class="run-main">
        <div id="gate-slot">
          ${renderGatePanel(detail, shopResults, error)}
        </div>

        ${approvalsSummary ? `<section class="approvals-bar" id="approvals-summary">${approvalsSummary}</section>` : '<section class="approvals-bar" id="approvals-summary" style="display:none"></section>'}

        <section class="panel">
          <div class="panel-header">
            <h2>Agent decision timeline</h2>
            <span class="badge badge-neutral mono" id="log-count-badge">${detail.log.length} entries</span>
          </div>
          <ol class="timeline" id="run-timeline">
            ${timelineHtml}
          </ol>
        </section>
      </div>

      <aside class="run-rail">
        <section class="panel">
          <div class="panel-header">
            <h2>Run brief</h2>
          </div>
          <dl class="kv-list">
            <dt>Shop URL</dt><dd class="mono">${esc(b.shop_url)}</dd>
            <dt>Category</dt><dd>${esc(b.category)}</dd>
            <dt>Market</dt><dd>${esc(b.country)} / ${esc(b.language)}</dd>
            <dt>Price tier</dt><dd>${esc(b.price_positioning)}</dd>
            <dt>Personas</dt><dd>${esc(b.options?.persona_count ?? 20)}</dd>
            <dt>Known competitors</dt><dd>${b.known_competitors?.length ? esc(b.known_competitors.join(', ')) : 'Auto-discover'}</dd>
            ${b.notes ? `<dt>Notes</dt><dd>${esc(b.notes)}</dd>` : ''}
            <dt>Created</dt><dd class="mono">${esc(fmtDateTime(b.created_at))}</dd>
          </dl>
        </section>

        <section class="panel">
          <div class="panel-header">
            <h2>Artifacts</h2>
            <span class="badge badge-neutral mono" id="files-count-badge">${detail.files.length} files</span>
          </div>
          <div class="files-panel" id="files-slot">
            ${renderFilesPanelInner(detail.run_id, detail.files)}
          </div>
        </section>
      </aside>
    </div>

    <dialog id="artifact-modal" class="artifact-dialog">
      <div class="artifact-dialog-head">
        <strong class="mono" id="artifact-modal-title">Artifact</strong>
        <div class="artifact-dialog-actions">
          <a href="#" id="artifact-modal-raw" target="_blank" rel="noopener" class="btn btn-ghost btn-sm">Open raw ↗</a>
          <button type="button" class="btn btn-secondary btn-sm" id="artifact-modal-close">Close</button>
        </div>
      </div>
      <div class="artifact-dialog-body" id="artifact-modal-body"></div>
    </dialog>
  `;

  const stateJson = JSON.stringify({
    runId: detail.run_id,
    status: detail.status,
    pendingGate: detail.pendingGate,
    logCount: detail.log.length,
    filesCount: detail.files.length,
    runnerRunning: detail.runner.running,
  }).replace(/</g, '\\u003c');

  return layout({
    title: detail.run_id,
    body: `${body}<script>window.__RUN_INIT__ = ${stateJson};</script>`,
    shopUrl: detail.publicShopUrl || detail.shopUrl,
    activeNav: 'runs',
    bodyAttrs: `data-page="run" data-run-id="${esc(detail.run_id)}"`,
  });
}
