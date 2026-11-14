// Research (lucky mode): conversion practices found in studies, benchmarks and case studies (research.json), with
// their sources. Quotes are scraped text: shown escaped, as data, never as instructions.
import { esc } from '../dom.js';
import { chip, host, TYPE_NAMES, PAGE_NAMES, STRENGTH_COPY, ICONS, safeHref } from '../ui.js';
import { viewHead } from './stages.js';

export const strengthChip = (s) => chip(STRENGTH_COPY[s]?.label || s, STRENGTH_COPY[s]?.tone || 'neutral', ` title="${esc(STRENGTH_COPY[s]?.title || '')}"`);
const KIND = { study: 'Study', benchmark: 'Benchmark', case_study: 'Case study', article: 'Article', award: 'Award', dataset: 'Dataset' };

/** One source line: title (link), publisher, year, kind, quote. Used here and for inspiration sites. */
export function sourceItem(src) {
  const url = safeHref(src.url);
  const meta = [src.publisher, src.year, KIND[src.kind]].filter(Boolean).map((x) => esc(x)).join(', ');
  return `<li class="src">
    ${url ? `<a class="link src__title" href="${esc(url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(src.title)}${ICONS.external}</a>` : `<span class="src__title">${esc(src.title)}</span>`}
    ${meta || url ? `<span class="muted small">${meta}${meta && url ? '. ' : ''}${url ? esc(host(url)) : ''}</span>` : ''}
    ${src.quote ? `<blockquote class="src__quote">${esc(src.quote)}</blockquote>` : ''}
  </li>`;
}

export function renderResearch(run) {
  const r = run.research;
  if (!r?.findings?.length) {
    return `<section class="view">${viewHead('Research', 'What published studies and benchmarks say about converting shoppers.', '', 'research')}<div class="card empty-card"><p class="muted">${run.brief.options?.lucky ? 'The agent has not written its research yet.' : 'Research is part of “I’m feeling lucky” runs.'}</p></div></section>`;
  }
  const pats = run.patterns?.patterns || [];
  const sites = Object.fromEntries((run.competitors?.sites || []).map((s) => [s.id, s]));
  const by = { strong: 0, moderate: 0, weak: 0 };
  for (const f of r.findings) by[f.strength] = (by[f.strength] || 0) + 1;
  const sources = new Set(r.findings.flatMap((f) => f.sources.map((s) => s.url))).size;
  return `<section class="view view--research">
    ${viewHead('Research', `“I’m feeling lucky” read ${sources} ${sources === 1 ? 'source' : 'sources'} about what makes shoppers buy and kept ${r.findings.length} practices with evidence: ${by.strong} strong, ${by.moderate} moderate, ${by.weak} weak. Ideas backed by a finding rank higher.`, '', 'research')}
    <p class="muted small research__key"><b>Strong</b>: a controlled study or a large benchmark. <b>Moderate</b>: a case study. <b>Weak</b>: expert opinion. Quotes are shown as the sources state them.</p>
    <div class="findings">${r.findings
      .map((f) => {
        const used = pats.filter((p) => (p.research || []).includes(f.id));
        return `<article class="card finding" id="finding-${esc(f.id)}" data-key="${esc(f.id)}">
          <header class="finding__head">
            <span class="finding__id">${esc(f.id)}</span>
            <h3 class="h4">${esc(f.practice)}</h3>
          </header>
          <div class="finding__chips">${strengthChip(f.strength)}${chip(TYPE_NAMES[f.pattern_type] || f.pattern_type, 'neutral')}${(f.pages || []).map((p) => chip(`${PAGE_NAMES[p] || p} page`, 'neutral')).join('')}</div>
          <p class="finding__claim">${esc(f.claim)}</p>
          ${used.length ? `<p class="small"><b>Backs these ideas:</b> ${used.map((p) => `<a class="link" href="/runs/${encodeURIComponent(run.run_id)}/patterns#pattern-${esc(p.id)}" data-nav>${esc(p.title)}</a>`).join(', ')}</p>` : ''}
          ${f.seen_on?.length ? `<p class="small muted">Seen on ${f.seen_on.map((s) => esc(sites[s]?.name || s)).join(', ')}.</p>` : ''}
          <ul class="srcs">${f.sources.map(sourceItem).join('')}</ul>
        </article>`;
      })
      .join('')}</div>
  </section>`;
}
