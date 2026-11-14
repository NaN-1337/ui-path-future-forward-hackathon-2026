// Explain mode: numbered teal squares on the important regions. Each opens a short card: what this is, how the
// agent produced it (step, tool, model), how to read its numbers and which run files it comes from.
// Numbers come from a CSS counter, so they always follow the order on screen.
import { esc } from './dom.js';
import { ICONS, modelName, money, num, pct, prob, dateTime, variantName } from './ui.js';

let on = false;
export const setExplain = (v) => {
  on = Boolean(v);
};

// ---------- models and tools actually used by a run (falls back to the configured defaults) ----------
export const DEFAULT_MODELS = {
  judge: 'google/gemini-3.8-flash',
  vision: 'google/gemini-3.8-flash',
  build: 'anthropic/claude-haiku-5.5',
  escalate: 'anthropic/claude-sonnet-5.5',
  lab: 'openai/gpt-6-luna',
};
const modelIds = (s) => [...new Set((String(s || '').match(/\b[a-z0-9-]+\/[a-z0-9][a-z0-9.:-]*/gi) || []).map((m) => m.replace(/[.:-]+$/, '')))];
const real = (m) => typeof m === 'string' && m.includes('/');

export function runModels(run) {
  const judge = modelIds(run?.log?.find((e) => e.decision === 'llm_judged')?.reason)[0] || null;
  const vision = modelIds(run?.patterns?.model)[0] || null;
  const build = [];
  for (const v of Object.values(run?.variants || {})) for (const a of v.attempts || []) if (real(a.model) && !build.includes(a.model)) build.push(a.model);
  const lab = [...new Set([run?.lab?.aa?.model, ...Object.values(run?.lab?.results || {}).map((r) => r.model)].filter(real))];
  return { judge, vision, build, lab: lab[0] || null };
}
/** "Gemini 3.8 Flash" from the run, or "Gemini 3.8 Flash (default)" when the run has not used it yet. */
const named = (fromRun, fallback) => (fromRun ? modelName(fromRun) : `${modelName(fallback)} (default)`);

export function runCounts(run) {
  const log = run?.log || [];
  const has = (d) => log.filter((e) => e.decision === d);
  const variants = Object.values(run?.variants || {});
  const attempts = variants.reduce((s, v) => s + (v.attempts?.length || 0), 0);
  let escalations = 0;
  for (const v of variants) for (let i = 1; i < (v.attempts || []).length; i++) if (real(v.attempts[i].model) && v.attempts[i - 1].model && v.attempts[i].model !== v.attempts[i - 1].model) escalations++;
  const results = Object.values(run?.lab?.results || {});
  const methods = {};
  for (const pages of Object.values(run?.captures || {})) for (const c of Object.values(pages)) methods[c.method || 'unknown'] = (methods[c.method || 'unknown'] || 0) + 1;
  return {
    searches: has('exa_search').length,
    similar: has('exa_find_similar').length,
    retries: has('retry_build').length,
    attempts,
    escalations,
    revises: results.reduce((s, r) => s + (r.history?.length || 0), 0),
    votes: results.reduce((s, r) => s + (r.persona_count || 0) + (r.history || []).reduce((t, h) => t + (h.persona_count || 0), 0), 0) + (run?.lab?.aa?.persona_count || 0),
    methods,
  };
}

/** Rough noise level of a difference between two add-to-cart rates (95%, normal approximation), in points. */
export function noiseFloor(arms) {
  const live = (arms || []).filter((a) => a.visitors > 0 && !a.paused);
  if (live.length < 2) return null;
  const n = Math.min(...live.map((a) => a.visitors));
  const k = live.reduce((s, a) => s + (a.add_to_cart || 0), 0);
  const v = live.reduce((s, a) => s + a.visitors, 0);
  const p = k / v;
  if (!k) return { n, p, pts: null };
  const pts = 1.96 * Math.sqrt((2 * p * (1 - p)) / n) * 100;
  const sorted = [...live].sort((a, b) => (b.rate || 0) - (a.rate || 0));
  const gap = ((sorted[0].rate || 0) - (sorted[1].rate || 0)) * 100;
  return { n, p, pts, gap, leader: sorted[0].variant_id || sorted[0].id };
}

// ---------- markers ----------
/** A numbered marker for a region. `corner` pins it to the region's top-left corner instead of sitting inline. */
export function xp(key, { corner = false } = {}) {
  if (!on || !TOPICS[key]) return '';
  return `<button type="button" class="xp${corner ? ' xp--corner' : ''}" data-action="xp-open" data-xp="${key}" aria-label="Explain: ${esc(TOPICS[key].label)}" title="What is this?"></button>`;
}

const firstFile = (run, re) => run?.files?.find((f) => re.test(f.path))?.path;
const filesThat = (run, list) => list.flatMap((x) => (x instanceof RegExp ? [firstFile(run, x)] : [x])).filter((p, i, a) => p && a.indexOf(p) === i);
const sel = (run, S) => {
  const ph = Object.values(run?.phases || {});
  return S.ui.variantSel && run.phases[S.ui.variantSel] ? S.ui.variantSel : S.ui.labVariant && run.phases[S.ui.labVariant] ? S.ui.labVariant : ph[0]?.variant_id;
};

const PAGE_WORD = { home: 'home', category: 'category', product: 'product', cart: 'cart' };
/** "home, category, product and cart" or the pages the run asked for ("home, product ×2 and cart"). */
function captureText(run) {
  const c = run?.brief?.options?.capture || {};
  const pages = Array.isArray(c.pages) && c.pages.length ? Object.keys(PAGE_WORD).filter((p) => c.pages.includes(p)) : Object.keys(PAGE_WORD);
  const parts = pages.map((p) => `${PAGE_WORD[p]}${c.per_type?.[p] > 1 ? ` ×${c.per_type[p]}` : ''}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
}

// Each topic: label (for the marker) and card(run, S); `noRun` topics (the New-run form) also open without a run -> { title, what, how: [[step, tool]], read: [], files: [], where: '' }
export const TOPICS = {
  pipeline: {
    label: 'the pipeline',
    card: () => ({
      title: 'The pipeline',
      what: 'The seven steps the agent works through for this run, left to right. Click a step to see what it produced.',
      how: [['Runner', 'agent/runner decides the next step from the files the last step wrote']],
      read: [
        'Grey square: not started. Moving pixels: working on it. Green tick: done. Red cross: failed.',
        'Orange “!”: waiting for one of your four approvals. Nothing moves until you answer.',
        'The small line under each step counts what it made so far, like “3 of 5 shops” or “2/3 built”.',
        'Build and Lab loop: a failed check means a retry, a split vote means a revise round.',
      ],
      files: ['log.jsonl', 'approvals.json', 'brief.json'],
    }),
  },
  metrics: {
    label: 'run numbers',
    card: (run) => {
      const c = run.cost;
      const n = run.brief.options?.persona_count || 20;
      const m = runModels(run);
      return {
        title: 'Run numbers',
        what: 'Three numbers that tell you how big this run is: how long it has taken, what the AI calls cost, and how many synthetic shoppers vote in the lab.',
        how: [['OpenRouter', 'every model call goes through it and reports its price']],
        read: [
          `Elapsed: time since the run started (${dateTime(run.startedAt)}). It stops when the run ends.`,
          `LLM spend ${money(c.total)}: finding shops ${money(c.discovery)}, patterns ${money(c.patterns)}, building ${money(c.build)}, lab ${money(c.lab)}. Answers are cached, so asking the same question again costs nothing.`,
          `Shoppers: ${n} synthetic shoppers, each one ${named(m.lab, DEFAULT_MODELS.lab)} call per comparison. 20 is quick and cheap; 100 is for the final run.`,
        ],
        files: filesThat(run, ['brief.json', 'log.jsonl', /^variants\/[^/]+\.json$/, /^lab\/v-[^/]+\.json$/]),
      };
    },
  },
  approval: {
    label: 'your approvals',
    card: (run) => ({
      title: 'Your four approvals',
      what: 'The agent stops at four points and waits for you: the shops to learn from, the ideas to build, what goes live and the winner. Nothing reaches real visitors without your OK.',
      how: [['Console', 'saves your answer to approvals.json'], ['Runner', 'notices the file change within a second and carries on']],
      read: [
        'Review now opens the decision with the agent’s recommendation already selected. You can change it.',
        'Each answer is saved with your name, the time and your note, so the run shows who decided what.',
        'Stop the run is always there. Its files stay for review.',
      ],
      files: filesThat(run, ['approvals.json', 'log.jsonl']),
    }),
  },
  feed: {
    label: 'agent activity',
    card: (run) => ({
      title: 'Agent activity',
      what: 'Every decision the agent logged, with its reason, plus your approvals. Newest at the bottom; it follows along while the run works.',
      how: [['Runner', 'writes one line per decision to log.jsonl']],
      read: [
        'Teal square: the agent did or decided something.',
        'Black square: you approved or stopped something.',
        'Orange row: it is waiting for you right now.',
        'Amber: a warning, like a blocked site or a check that failed and will be retried. Red: an error that stopped a step.',
        'Details shows the exact input and data behind each line.',
      ],
      files: filesThat(run, ['log.jsonl', 'approvals.json']),
    }),
  },
  competitors: {
    label: 'competitor shops',
    card: (run) => {
      const m = runModels(run);
      const k = runCounts(run);
      const sites = run.competitors?.sites || [];
      return {
        title: 'Competitor shops',
        what: `Shops that sell what you sell, to the same kind of customer. The agent kept the ${sites.length || 'few'} closest and wrote down why each one fits.`,
        how: [
          ['Discover', `Exa web search (${k.searches} ${k.searches === 1 ? 'search' : 'searches'}) and Exa find-similar on the shops you named (${k.similar})`],
          ['Judge', `${named(m.judge, DEFAULT_MODELS.judge)} scores each candidate on shop type, category and language`],
        ],
        read: [
          'Match %: what it sells vs your catalog, its price level, shop type and size, plus how often and how high searches found it. The line under each shop spells it out.',
          'Abroad: a shop in your niche from another country, scored in its own pool on what it sells, never on language or domain.',
          `Up to ${run.brief?.options?.max_competitors || 5} competitors; shops you named are always in. Reference only: a big retailer kept for ideas, on top of the limit.`,
          'You pick which shops the agent learns from. That is approval 1 of 4.',
        ],
        files: filesThat(run, ['competitors.json', 'log.jsonl']),
      };
    },
  },
  filtered: {
    label: 'filtered out',
    card: (run) => ({
      title: 'Filtered out',
      what: 'Sites the agent looked at and set aside, with the reason. It keeps the list so you can check it did not throw away a real competitor.',
      how: [['Discover', 'rules first, then the judge model']],
      read: [
        'Filtered: dropped by a rule before scoring, for example a foreign domain or a job board.',
        'Rejected: the judge said it is not a shop like yours.',
        `Left out: a decent match, but over the limit of ${run.brief?.options?.max_competitors || 5} competitors.`,
        'Reference: a marketplace or big-box retailer, kept for ideas only.',
      ],
      files: filesThat(run, ['log.jsonl']),
    }),
  },
  searches: {
    label: 'how the agent searched',
    card: (run) => ({
      title: 'How the agent searched',
      what: 'The exact searches the agent ran, and how many results each returned.',
      how: [['Discover', 'Exa: search by meaning, not just keywords']],
      read: ['Search: a query built from your category and country.', 'Similar to: “find sites like this one”, run on each competitor you named.'],
      files: filesThat(run, ['log.jsonl']),
    }),
  },
  captures: {
    label: 'captures',
    card: (run) => {
      const k = runCounts(run);
      const methods = Object.entries(k.methods)
        .map(([m, n]) => `${m} ${n}`)
        .join(', ');
      return {
        title: 'Captures',
        what: `Full-page screenshots of the same pages on your shop and on each competitor you approved: ${captureText(run)}. Click one to browse them all.`,
        how: [['Capture', `Firecrawl, with Playwright (headless Chrome) as a fallback${methods ? `. This run: ${methods} pages` : ''}`]],
        read: [
          '4/4: every page asked for came through (the count follows the pages picked when the run started).',
          'Red cross: the site blocked us or the page did not load; the message says why in a few words. The agent skips a blocked site and carries on with the rest.',
          'Popups, cookie banners and open menus are closed before each screenshot; a newsletter popup is kept as its own “Popup” screenshot.',
          'Captures are only for learning patterns. We never copy competitor text, images or brand.',
        ],
        files: filesThat(run, [/^captures\/self\/home\.png$/, /^captures\/self\/home\.json$/, /^captures\/(?!self\/)[^/]+\/home\.png$/]),
      };
    },
  },
  patterns: {
    label: 'patterns',
    card: (run) => {
      const m = runModels(run);
      return {
        title: 'Patterns',
        what: 'Things competitors show shoppers that your shop doesn’t, like a delivery banner or benefit icons. Each comes with crops of where the agent saw it.',
        how: [['Patterns', `${named(m.vision, DEFAULT_MODELS.vision)} looks at every screenshot and marks patterns from a fixed list, then compares with an audit of your own pages`]],
        read: ['Rank 1 is the best bet: common, visible and easy to build.', 'Evidence crops are cut from the competitor screenshots, so you can check the agent is not imagining it.'],
        files: filesThat(run, ['patterns.json', /^patterns\/evidence\/.+\.png$/]),
      };
    },
  },
  'pattern-metrics': {
    label: 'pattern scores',
    card: (run) => ({
      title: 'Pattern scores',
      what: 'Why an idea sits where it does in the ranking.',
      how: [['Patterns', 'scores each gap; the runner sorts by score']],
      read: [
        'How common: the share of captured competitors that have it. 100% means every one does.',
        'Visibility: where it sits. “Above the fold” is seen by every visitor without scrolling.',
        'Build effort: how hard it is for the builder. Easy ideas are cheaper and fail less.',
        'Needs facts: it would need numbers your shop hasn’t given us, like real reviews or stock counts. We never invent them, so it can’t be picked until facts.json has them.',
      ],
      files: filesThat(run, ['patterns.json']),
    }),
  },
  variants: {
    label: 'variants and checks',
    card: (run, S) => {
      const m = runModels(run);
      const vid = sel(run, S);
      const v = run.variants?.[vid];
      const hasDesign = Object.values(run.variants || {}).some((x) => x.checks?.design);
      return {
        title: 'Variants and their checks',
        what: 'Each idea you picked, built into your shop as a separate version behind a feature flag. Your current shop stays untouched.',
        how: [
          ['Build', `OpenCode coding agent on ${m.build[0] ? modelName(m.build[0]) : named(null, DEFAULT_MODELS.build)}`],
          ['Checks', 'Playwright opens the variant in headless Chrome and tests it'],
        ],
        read: [
          'Build: the files are valid and only use the allowed slots on the page.',
          'Shopping: every page still renders and add to cart still works.',
          'Visible: the new element is on screen, where shoppers will see it.',
          'Phone: no sideways scrolling, text is readable and add to cart works at phone size.',
          ...(hasDesign ? ['Design: a model checks the variant fits the look of your shop.'] : []),
          'Any failed check sends the builder back with the error as feedback.',
        ],
        files: filesThat(run, [vid && `variants/${vid}.json`, v?.screenshots && Object.values(v.screenshots)[0]]),
      };
    },
  },
  attempts: {
    label: 'build attempts',
    card: (run, S) => {
      const vid = sel(run, S);
      const k = runCounts(run);
      const m = runModels(run);
      return {
        title: 'Retries and model escalation',
        what: 'Every build attempt for this variant in this round, with the checks it passed or failed. This is the agent deciding its next step from a result.',
        how: [['Build', `starts on ${modelName(DEFAULT_MODELS.build)}; after a failure it retries with the error, and moves up to ${modelName(m.build[1] || DEFAULT_MODELS.escalate)} when the cheap model keeps failing`]],
        read: [
          'A teal model tag on an attempt marks an escalation: the agent chose to pay for a stronger model.',
          '“Builder said” is the coding agent’s own summary of what it changed.',
          `Across this run: ${k.attempts} ${k.attempts === 1 ? 'attempt' : 'attempts'}, ${k.retries} ${k.retries === 1 ? 'retry' : 'retries'}, ${k.escalations} ${k.escalations === 1 ? 'escalation' : 'escalations'}.`,
        ],
        files: filesThat(run, [vid && `variants/${vid}.json`, vid && new RegExp(`^variants/logs/${vid}-.*\\.prompt\\.md$`)]),
      };
    },
  },
  rounds: {
    label: 'revise rounds',
    card: (run, S) => {
      const vid = sel(run, S);
      const max = run.brief.options?.max_revise_rounds ?? 1;
      return {
        title: 'Revise rounds',
        what: 'When the shoppers are split, the agent doesn’t give up or guess: it rebuilds the variant with their objections and lets them vote again.',
        how: [['Revise', 'the builder gets the shoppers’ “what held me back” reasons as its brief'], ['Lab', 'scores the new round from scratch']],
        read: ['Round 1 is the first build. Each later round starts from the objections listed under it.', `At most ${max} revise ${max === 1 ? 'round' : 'rounds'} per variant. If it is still unclear after that, you decide.`],
        files: filesThat(run, [vid && `lab/${vid}.json`, vid && `variants/${vid}.json`]),
      };
    },
  },
  code: {
    label: 'variant code',
    card: (run, S) => {
      const vid = sel(run, S);
      return {
        title: 'Code and GitHub',
        what: 'The real files the builder wrote for this variant. The shop reads them from its variants folder and drops them into fixed slots on the page.',
        how: [['Build', 'OpenCode writes the folder'], ['Publish', `each verified build is pushed to GitHub, branch ${run.where?.branch || `variants/${run.run_id}`}`]],
        read: [
          'variant.json says which slot each snippet goes into.',
          'Every CSS rule starts with html[data-variant=…], so it can’t leak into your current shop.',
          '{{shop.…}} placeholders are filled from facts.json, so every claim is a fact you gave us.',
        ],
        files: filesThat(run, ['publish.json', vid && `variants/${vid}.json`]),
        where: run.where ? `${run.where.variantsDir}/${vid || '<variant>'}/ on the server` : '',
      };
    },
  },
  aa: {
    label: 'the fairness check',
    card: (run) => {
      const aa = run.lab?.aa;
      const m = runModels(run);
      const ok = aa ? aa.aa_ok ?? (aa.probability >= 0.35 && aa.probability <= 0.65) : null;
      return {
        title: 'Fairness check (A/A)',
        what: 'Before scoring any variant, the agent shows the shoppers two identical pages. A fair lab splits about 50/50.',
        how: [['Lab', `${run.brief.options?.persona_count || 20} shoppers played by ${named(m.lab, DEFAULT_MODELS.lab)}`]],
        read: [
          aa ? `Result ${prob(aa.probability)}: ${ok ? 'close to 0.50, so the lab has no built-in lean.' : 'away from 0.50, so treat the scores with care.'}` : 'It runs once, right after you pick the ideas.',
          'If every shopper says “no difference”, that is the best possible result here.',
        ],
        files: filesThat(run, ['lab/aa.json', /^lab\/votes\/aa.*\.jsonl$/]),
      };
    },
  },
  personas: {
    label: 'shopper tiles',
    card: (run, S) => {
      const vid = sel(run, S);
      const m = runModels(run);
      return {
        title: 'Shopper tiles',
        what: 'One square per synthetic shopper. Each has a name, age, city, budget and habits, and looked at your current page and the new one side by side.',
        how: [['Lab', `${named(m.lab, DEFAULT_MODELS.lab)} plays each shopper from a fixed pool (agent/lab/personas.json) and rates both pages`]],
        read: [
          'Purple: picked the new version. Dark: preferred your current shop. White: no preference.',
          'Click a tile to read that shopper’s reason and their two ratings out of 10.',
        ],
        files: filesThat(run, [vid && new RegExp(`^lab/votes/${vid}-r\\d+\\.jsonl$`)]),
      };
    },
  },
  verdict: {
    label: 'the lab score',
    card: (run, S) => {
      const vid = sel(run, S);
      const r = run.lab?.results?.[vid];
      const t = r?.thresholds || { drop: 0.2, promote: 0.8 };
      return {
        title: 'P(better) and the decision',
        what: 'The chance the new version beats your current shop, worked out from how much higher the shoppers rated it.',
        how: [['Decide', 'the runner applies the thresholds and logs promote, revise, drop or ask']],
        read: [
          `${t.promote.toFixed(2)} or more: Promote. Recommended for the live test.`,
          `${t.drop.toFixed(2)} or less: Drop. Shoppers prefer what you have.`,
          'In between: Revise once with the shoppers’ objections, then it’s your call.',
          'Mean difference: the average rating gap out of 10. Standard error: how much that average would move with other shoppers.',
          'The thresholds are a starting guess, not research. The live test with real visitors has the final word.',
        ],
        files: filesThat(run, [vid && `lab/${vid}.json`]),
      };
    },
  },
  golive: {
    label: 'the live split',
    card: (run) => {
      const split = run.approvals.golive?.split || {};
      const total = Object.values(split).reduce((s, w) => s + w, 0) || 1;
      return {
        title: 'The live split',
        what: 'Real visitors to your shop are split across the versions you approved. A cookie gives each new visitor one version, and they keep seeing it.',
        how: [['Go live', `the runner writes the split to ${run.where?.experimentFile || 'the experiment file'}, which the shop reads`], ['Shop', `logs every page view and add to cart in ${run.where?.eventsDb || 'its SQLite database'}`]],
        read: [
          Object.keys(split).length ? `Traffic: ${Object.entries(split).map(([id, w]) => `${variantName(run, id)} ${pct(w / total)}`).join(', ')}.` : 'Traffic: the share of new visitors each version gets, from your go-live approval.',
          'The kill switch pauses a variant on its own if it breaks shopping.',
          'Scan the QR code to become a visitor yourself.',
        ],
        files: filesThat(run, ['approvals.json', 'runner/live.json']),
      };
    },
  },
  arms: {
    label: 'live cards',
    card: (run, S) => {
      const nf = noiseFloor(S.results?.arms);
      return {
        title: 'Live cards',
        what: 'One card per version in the live test, counted from real visitors.',
        how: [['Shop', `GET /api/results reads ${run.where?.eventsDb || 'the events database'}`], ['Console', 'asks again every few seconds']],
        read: [
          'Visitors: people who saw this version, each counted once.',
          'Views: pages they opened. One visitor can make many views.',
          'Added to cart: visitors who put at least one item in the cart.',
          'Add-to-cart rate = added to cart ÷ visitors. It is the number we compare.',
          'The bar shows where the true rate likely is (a 95% confidence interval). Narrow means sure, wide means guess.',
          '“Leading” only means highest so far. If the ranges overlap a lot, the lead can be luck.',
          nf?.pts != null ? `Right now: with ${num(nf.n)} visitors per version, differences under ${nf.pts.toFixed(1)} points are noise.` : 'With few visitors, small differences are noise. The card says when there are too few to call it.',
        ],
        files: filesThat(run, ['runner/live.json']),
      };
    },
  },
  winner: {
    label: 'the winner',
    card: (run) => ({
      title: 'Picking the winner',
      what: 'Ending the test sends every visitor to the version you pick. The agent suggests the one with the best add-to-cart rate, but it’s your call (approval 4 of 4).',
      how: [['Winner', 'the runner ends the experiment and logs your pick']],
      read: ['Check the “too early” warning first. A lead smaller than the noise can flip with more visitors.', 'Keeping your current shop is a fine answer when nothing beats it.'],
      files: filesThat(run, ['approvals.json', 'log.jsonl']),
    }),
  },
  'connect-shop': {
    label: 'connect your shop',
    noRun: true,
    card: () => ({
      title: 'Connect your shop',
      what: 'Where a run starts. Pick one of the shops on this server (one click fills in the form) or paste any address, choose how many shoppers test each idea, and press Start run or “I’m feeling lucky”.',
      how: [['Console', 'writes brief.json for the new run and starts the agent'], ['Agent', 'finds competitors first; you approve them before anything else happens']],
      read: [
        'Shops on this server get the whole loop: building, the shopper lab and live tests. Any other address gets the analysis only.',
        'The estimate updates with the number of shoppers and the pages to capture.',
        'More options: how many competitors, shops from other countries, which pages to capture.',
      ],
      files: ['brief.json'],
    }),
  },
  'latest-runs': {
    label: 'your latest runs',
    noRun: true,
    card: () => ({
      title: 'Your latest runs',
      what: 'The six most recent runs: which shop, when it started, where it is now and what it needs from you.',
      how: [['Console', 'reads runs/<run>/ for each run (log.jsonl, approvals.json)']],
      read: ['Review: the run waits for one of your four approvals.', 'Resume: the run stopped (failed or paused); it picks up where it left off.', 'All runs are under Runs in the sidebar.'],
      files: ['log.jsonl'],
    }),
  },
  'new-competitors': {
    label: 'competitors to propose',
    noRun: true,
    card: () => ({
      title: 'Competitors to propose',
      what: 'How many competitor shops the agent puts on the list for you to approve, from 1 to 10. More shops give more evidence for each idea but take longer to capture and cost more to read.',
      how: [
        ['Discover', 'Exa search + a judge model score every candidate; the list is filled best first'],
        ['Rules', 'Shops you named are always in. One big marketplace may be added on top, as a reference only'],
      ],
      read: ['5 is a good default. Use 3 for a quick look, 7–10 when your niche is crowded.', 'Every candidate that does not make the list is still shown, with why, under “Left out by the agent”. You can add one back.'],
      files: ['brief.json'],
    }),
  },
  'new-abroad': {
    label: 'shops from other countries',
    noRun: true,
    card: (run, S) => ({
      title: 'Shops from other countries',
      what: 'Lets the agent also propose shops in your niche from other countries and languages. They often show ideas your local rivals do not have yet.',
      how: [
        ['Discover', 'two extra searches beyond your country, and “find similar” without a country filter'],
        ['Score', 'foreign shops are ranked in their own pool, on what they sell and how often searches found them: never marked down for language or domain'],
      ],
      read: [`They take at most about 40% of the places (${Math.round(0.4 * (Number(S?.ui?.newRun?.max_competitors) || 5))} of ${Number(S?.ui?.newRun?.max_competitors) || 5}), unless there are not enough local shops.`, 'In the patterns step an idea seen abroad counts half as much as one seen at a local competitor.', 'Off: only shops in your country and language, as before.'],
      files: ['brief.json'],
    }),
  },
  'new-pages': {
    label: 'pages to capture',
    noRun: true,
    card: () => ({
      title: 'Pages to capture',
      what: 'Which pages the agent screenshots on your shop and on every competitor you approve, and how many category and product pages per shop.',
      how: [
        ['Capture', 'Firecrawl, with a local headless browser as fallback; extra pages are other categories or products linked from the home page or the first category'],
        ['Patterns', 'a vision model reads every page, so each extra page adds vision cost'],
      ],
      read: ['Default: home, category, product and cart, one each.', 'Two or three product pages help when products differ a lot; an idea seen on several pages of one shop still counts once for that shop.', 'The estimate under the options updates as you change them.'],
      files: ['brief.json'],
    }),
  },
  abroad: {
    label: 'shops abroad',
    card: (run) => {
      const sites = (run.competitors?.sites || []).filter((s) => s.abroad);
      const max = run.brief?.options?.max_competitors || 5;
      return {
        title: 'Shops from other countries',
        what: `Same niche, another market${sites.length ? `: ${sites.map((s) => `${s.name}${s.country ? ` (${s.country})` : ''}`).join(', ')}` : ''}. They are here for ideas your local rivals may not have yet.`,
        how: [
          ['Local pool', 'match = 0.6 × relevance (what it sells 60%, your language 40%) + 0.25 × how often searches found it + 0.15 × your country’s domain'],
          ['Abroad pool', 'match = 0.75 × how well what it sells matches yours + 0.25 × how often searches found it. No language or domain term'],
        ],
        read: [
          'The two pools are ranked separately, so a strong foreign shop is never ranked below a weak local one just for being foreign.',
          `Local shops fill first; shops abroad take at most ${Math.round(0.4 * max)} of the ${max} places unless local ones run short.`,
          'Patterns count an idea seen abroad as half a site in “how common”.',
        ],
        files: filesThat(run, ['competitors.json', 'log.jsonl']),
      };
    },
  },
  'match-score': {
    label: 'match score',
    card: (run) => ({
      title: 'Match score',
      what: 'How closely a shop matches yours, from 0 to 100%. The line under each shop says what went into it.',
      how: [
        ['Judge', `${named(runModels(run).judge, DEFAULT_MODELS.judge)} compares each shop with your catalog: how much of your range it sells, its price level, what kind of shop it is and how big`],
        ['Local shops', 'match = 60% relevance + 25% search + 15% a domain from your country'],
        ['Shops abroad', 'match = 75% relevance + 25% search: no language or domain term'],
      ],
      read: [
        'Relevance = half “how much of your range it sells”, a fifth price level, a fifth shop type (specialist first), a tenth size.',
        'Search = how many different searches found it and how high it ranked.',
        'Equal scores are broken by range, then searches, then search rank: never at random. Shops you named are always in.',
        'Language and country come from the page itself, so a Romanian shop on a .com counts as local.',
      ],
      files: filesThat(run, ['competitors.json', 'log.jsonl']),
    }),
  },
  popups: {
    label: 'popups in captures',
    card: (run) => ({
      title: 'Popups and banners',
      what: 'Before each screenshot the agent closes what covers the page: cookie banners, newsletter or discount popups, chat bubbles, country selectors and open menus. It only clicks buttons inside those overlays, so it never opens a menu by accident.',
      how: [['Capture', 'a small script in the page (Firecrawl actions or the local browser), then the Escape key']],
      read: [
        'A newsletter or discount popup is itself a conversion idea, so it is saved as its own screenshot (“Popup”) before it is closed. The page screenshot stays clean.',
        'Hover a capture to see what was closed on it.',
        'When a page cannot be read, the short message says why (slow, blocked, server error); the raw details stay in the capture file for debugging.',
      ],
      files: filesThat(run, [/^captures\/[^/]+\/[^/]+-popup\.png$/]),
    }),
  },
  'left-out': {
    label: 'left out by the agent',
    card: (run) => {
      const lo = run.competitors?.left_out || [];
      const n = (st) => lo.filter((x) => x.stage === st).length;
      return {
        title: 'Left out by the agent',
        what: `Every site the agent looked at and did not propose (${lo.length}), with why. Nothing is thrown away silently.`,
        how: [['Discover', 'rules first, then the judge model, then the limit of competitors']],
        read: [
          `Filtered (${n('filtered')}): set aside by a rule before scoring: not a shop, a marketplace abroad, another country’s copy of a listed shop, or found by too few searches.`,
          `Not a match (${n('rejected')}): the judge said it does not sell what you sell, or is not an online shop.`,
          `Over the limit (${n('cap')}): a match, with its score, but the places went to the shops you named and better matches.`,
          'Add back puts the site on the list, unticked by the agent and ticked for you; it is captured like any other once you approve. Only while the list waits for you.',
        ],
        files: filesThat(run, ['competitors.json']),
      };
    },
  },
  'capture-extra': {
    label: 'extra pages',
    card: (run) => ({
      title: 'Extra pages per shop',
      what: `This run asked for more than one page of some types: ${captureText(run)}. Extra pages are other categories or products linked from the home page or the first category.`,
      how: [['Capture', 'each extra page is checked to be a real product page first (product markers in the page), then captured like the first']],
      read: ['Product 2 is captured as product-2.png next to product.png.', 'A shop with fewer distinct pages shows the extra ones as not found; that is fine.', 'An idea seen on several pages of one shop counts once for that shop.'],
      files: filesThat(run, [/^captures\/self\/product-2\.png$/, /^captures\/self\/category-2\.png$/, 'brief.json']),
    }),
  },
  log: {
    label: 'the agent log',
    card: (run) => ({
      title: 'Agent log',
      what: 'The full record of the run: every agent decision with its reason, and your approvals. Filter it by step, variant or kind.',
      how: [['Runner', 'appends to log.jsonl; it never rewrites history']],
      read: ['Each line has a time, a step, a decision and a plain-language reason.', 'Details shows the exact input and data the agent logged.'],
      files: filesThat(run, ['log.jsonl']),
    }),
  },
  files: {
    label: 'run files',
    card: (run) => ({
      title: 'Run files',
      what: 'Everything this run produced, as plain files. Any step can be rerun from them.',
      how: [['Every step', 'reads and writes runs/<run>/ through lib/contracts.js, checked against a JSON schema']],
      read: ['Click a file to open it here. Open raw shows the file as it is on disk.'],
      files: filesThat(run, ['brief.json', 'approvals.json']),
      where: run.where ? `${run.where.runDir}/ on the server` : '',
    }),
  },
};

// ---------- the card ----------
export function renderXpCard(run, S, { n = 0, total = 0 } = {}) {
  const key = S.ui.xp;
  const topic = TOPICS[key];
  if (!topic || (!run && !topic.noRun)) return '';
  let c;
  try {
    c = topic.card(run, S);
  } catch {
    return '';
  }
  const pos = S.ui.xpPos || { left: -9999, top: -9999 };
  const have = new Set((run?.files || []).map((f) => f.path));
  const files = topic.noRun && !run ? [] : (c.files || []).filter((p) => p && have.has(p));
  return `<section class="xp-card" role="dialog" aria-labelledby="xp-title" data-xp-card="${esc(key)}" style="left:${pos.left}px;top:${pos.top}px">
    <header class="xp-card__head">
      <span class="xp-card__n" aria-hidden="true">${n || ''}</span>
      <h3 class="xp-card__title" id="xp-title">${esc(c.title)}</h3>
      <button type="button" class="icon-btn icon-btn--sm" data-action="xp-close" aria-label="Close">${ICONS.close}</button>
    </header>
    <p class="xp-card__what">${esc(c.what)}</p>
    ${
      c.how?.length
        ? `<div class="xp-card__sec"><p class="xp-card__k">How the agent made it</p><ul class="xp-card__how">${c.how
            .map(([step, tool]) => `<li><span class="tag tag--agent">${ICONS.agent}${esc(step)}</span><span>${esc(tool)}</span></li>`)
            .join('')}</ul></div>`
        : ''
    }
    ${c.read?.length ? `<div class="xp-card__sec"><p class="xp-card__k">How to read it</p><ul class="xp-card__read">${c.read.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
    ${
      files.length || c.where
        ? `<div class="xp-card__sec"><p class="xp-card__k">Where it comes from</p><p class="xp-card__files">${files
            .map((p) => `<a href="#" class="xp-file" data-action="open-file" data-file-path="${esc(p)}">${ICONS.file}<span>${esc(p)}</span></a>`)
            .join('')}${c.where ? `<span class="xp-where">${esc(c.where)}</span>` : ''}</p></div>`
        : topic.noRun
          ? `<div class="xp-card__sec"><p class="xp-card__k">Where it goes</p><p class="muted small">${esc((c.files || []).join(', ') || 'brief.json')}, written when the run starts.</p></div>`
          : '<div class="xp-card__sec"><p class="xp-card__k">Where it comes from</p><p class="muted small">Its file is written when this step runs.</p></div>'
    }
    <footer class="xp-card__foot">
      <span class="muted small">${n && total ? `${n} of ${total}` : ''}</span>
      <a class="link link--quiet small" href="/how${run ? `?run=${encodeURIComponent(run.run_id)}` : ''}" data-nav>How it all fits</a>
      <span class="xp-card__steps">
        <button type="button" class="btn btn--ghost btn--sm" data-action="xp-step" data-dir="-1"${n <= 1 ? ' disabled' : ''}>Back</button>
        <button type="button" class="btn btn--sm" data-action="xp-step" data-dir="1"${n >= total ? ' disabled' : ''}>Next</button>
      </span>
    </footer>
  </section>`;
}

/** The thin strip under the top bar while explain mode is on. */
export function xpBar(S) {
  const onRun = (S.route.name === 'run' && S.run) || S.route.name === 'overview';
  return `<div class="xp-bar" role="note" data-key="xp-bar">
    <span class="xp xp--static" aria-hidden="true"></span>
    <p><b>Explain mode is on.</b> ${onRun ? 'Each numbered square opens a short note: what it is, how the agent made it and which run file it comes from.' : 'Open a run to see numbered notes on every part of it.'}</p>
    <span class="row-gap">${onRun ? '<button type="button" class="btn btn--sm" data-action="xp-tour">Start the tour</button>' : ''}<a class="btn btn--ghost btn--sm" href="/how${S.run ? `?run=${encodeURIComponent(S.run.run_id)}` : ''}" data-nav>How it works</a><button type="button" class="btn btn--quiet btn--sm" data-action="toggle-explain">Turn off</button></span>
  </div>`;
}

