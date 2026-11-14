// Explain mode: numbered teal squares on the important regions. Each opens a short card: what this is, how the
// agent produced it (step, tool, model), how to read its numbers and which run files it comes from.
// Numbers come from a CSS counter, so they always follow the order on screen.
import { esc } from './dom.js';
import { ICONS, modelName, money, num, pct, prob, dateTime, variantName } from './ui.js';
import { signals, towards, verdict, fairnessWords } from './labwords.js';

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

/** The run's shopper panel as the lab view loaded it (S.personas[run_id]). */
const panelOf = (run, S) => S?.personas?.[run?.run_id] || null;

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
      what: 'The seven steps the agent works through for this run, left to right, and the way to move between them: each step opens the page with the same name. The underlined step is the one on screen.',
      how: [['Runner', 'agent/runner decides the next step from the files the last step wrote']],
      read: [
        'Competitors → Captures → Patterns → Variants → Lab → Live test → Winner. Winner opens the Live test page, where you pick it.',
        'Grey square: not started. Moving pixels: working on it. Green tick: done. Red cross: failed.',
        'Orange “!”: waiting for one of your four approvals. Nothing moves until you answer.',
        'The small line under each step counts what it made so far, like “3/5 shops” or “2/3 built”.',
        'Variants and Lab loop: a failed check means a retry, a split vote means a revise round.',
        'Research (lucky runs) is not a step: its link sits in the run header.',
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
        what: 'Which run this is and how big it is so far: when it started, how long it has taken and what the AI calls cost. How many shoppers vote is on the Lab page.',
        how: [['OpenRouter', 'every model call goes through it and reports its price']],
        read: [
          `Elapsed: time since the run started (${dateTime(run.startedAt)}). It stops when the run ends.`,
          `LLM spend ${money(c.total)}: finding shops ${money(c.discovery)}, patterns ${money(c.patterns)}, building ${money(c.build)}, lab ${money(c.lab)}. Answers are cached, so asking the same question again costs nothing.`,
          `Run: the folder under runs/ that holds every file of this run. This run asked for ${n} lab shoppers, each one ${named(m.lab, DEFAULT_MODELS.lab)} call per comparison.`,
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
      what: 'This run’s log: every decision the agent made, with its reason, plus your approvals. Newest at the bottom; it follows along while the run works.',
      how: [['Runner', 'writes one line per decision to log.jsonl'], ['Console', 'Export log builds the download in your browser from what this page already has; nothing is sent anywhere']],
      read: [
        'Teal square: the agent did or decided something.',
        'Black square: you approved or stopped something.',
        'Orange row: it is waiting for you right now.',
        'Amber: a warning, like a blocked site or a check that failed and will be retried. Red: an error that stopped a step.',
        'Details shows the exact input and data behind each line.',
        'Export log downloads everything as JSON: every log entry with its input and data, your approvals, the brief and the list of the run’s files. CSV gives the same timeline as a spreadsheet, one row per event.',
        'The slim tab on the right edge hides and shows this column (on a phone it opens over the page). Hidden stays hidden in this browser.',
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
          ['Competitors', `Exa web search (${k.searches} ${k.searches === 1 ? 'search' : 'searches'}) and Exa find-similar on the shops you named (${k.similar})`],
          ['Judge', `${named(m.judge, DEFAULT_MODELS.judge)} scores each candidate on shop type, category and language`],
        ],
        read: [
          'Match %: what it sells vs your catalog, its price level, shop type and size, plus how often and how high searches found it. Details on each shop spells it out.',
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
      how: [['Competitors', 'rules first, then the judge model']],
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
      how: [['Competitors', 'Exa: search by meaning, not just keywords']],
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
        how: [
          ['Captures', `Firecrawl (up to 30 s per page), with a local headless browser as the fallback (up to 25 s)${methods ? `. This run: ${methods} pages` : ''}`],
          ['Pace', 'all shops are captured at the same time; the pages of one shop go one after another, a little over a second apart, so no site is hammered'],
        ],
        read: [
          '4/4: every page asked for came through (the count follows the pages picked when the run started).',
          'Red cross: the page did not load or the site blocked us; the message says why in a few words, hover it for the raw details.',
          'A shop is given up when its home page fails, after 2 failed pages (a missing page doesn’t count) or after 3 minutes. The agent carries on with the rest.',
          'A product page only counts when it shows real product signals: a price, an add-to-cart button or product data.',
          'Popups, cookie banners and open menus are closed before each screenshot. A popup that was open is saved first as its own tile (“Home · popup”), so the patterns step still learns from it.',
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
        what: 'Ideas your competitors use that your shop doesn’t, like a delivery banner or benefit icons. Each comes with crops of where the agent saw it.',
        how: [['Patterns', `${named(m.vision, DEFAULT_MODELS.vision)} looks at every screenshot and marks patterns from a fixed list, then compares with an audit of your own pages`]],
        read: [
          'Rank 1 is the best bet: common, visible and easy to build. Each card shows how common it is, its score, what the idea is, and the evidence crops.',
          'The ⓘ next to a score shows how it adds up.',
          'Evidence crops are cut from the competitor screenshots, so you can check the agent is not imagining it.',
          '“Seen before” means an earlier run on this shop tried the idea; that result moves it up or down. Research links show the studies that back it.',
        ],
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
        'How common: the share of captured competitors that have it (a shop abroad counts half). 100% means every one does.',
        'Score: the number the ranking sorts by. Its ⓘ shows how it adds up, including where the idea sits on the page (visible) and how hard it is to build (cheap to build).',
        'Pre-selected: one of the top 3 ideas you can build, ticked for you in the approval.',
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
          ['Variants', `OpenCode coding agent on ${m.build[0] ? modelName(m.build[0]) : named(null, DEFAULT_MODELS.build)}`],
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
        how: [['Variants', `starts on ${modelName(DEFAULT_MODELS.build)}; after a failure it retries with the error, and moves up to ${modelName(m.build[1] || DEFAULT_MODELS.escalate)} when the cheap model keeps failing`]],
        read: [
          'Each row: the attempt, when it started, the model (teal when the agent escalated to a stronger one), its cost and what went wrong, in plain words (“Something on the page sits on top of it”). Hover it for the check’s exact message.',
          'Details shows every check with its exact message, the escalation decision and “Builder said”: the coding agent’s own summary of what it changed.',
          'Amber “Below the design bar”: every check passed but the design review scored it under 7/10. It still goes to the lab.',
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
        how: [['Variants', 'OpenCode writes the folder'], ['Publish', `each verified build is pushed to GitHub, branch ${run.where?.branch || `variants/${run.run_id}`}`]],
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
    card: (run, S) => {
      const aa = run.lab?.aa;
      const panel = panelOf(run, S);
      return {
        title: 'Fairness check · the same page twice',
        what: 'A test of the shoppers, not of a variant. Before any variant is scored, every shopper sees your current page twice. The pages are identical, so a fair panel sees no difference.',
        how: [['Lab', `${run.brief.options?.persona_count || 20} shoppers from ${panel?.source === 'run' ? 'this run’s own panel' : 'the lab’s standard shoppers'}, each played by one AI model from a mix of models; a few also click through both copies as if shopping`]],
        read: [
          aa ? fairnessWords(aa) : 'It runs once, right after you pick the ideas.',
          'Everyone saying “no difference” is the best possible result.',
          'When a few shoppers see a difference that isn’t there, small wins or losses in the variant results may be noise too. Big, clear results still count.',
          'Details shows one square per shopper: what each one answered for the two identical pages.',
        ],
        files: filesThat(run, ['lab/aa.json', /^lab\/votes\/aa.*\.jsonl$/, 'lab/personas/pool.json']),
      };
    },
  },
  personas: {
    label: 'shopper tiles',
    card: (run, S) => {
      const vid = sel(run, S);
      const r = run.lab?.results?.[vid];
      const fams = (r?.models || []).filter((m) => m.personas > 0).map((m) => modelName(m.model));
      return {
        title: 'Shopper tiles',
        what: 'One square per shopper who judged this variant. Each has a name, age, city, budget and habits, and looked at your current page and the new one side by side.',
        how: [['Lab', `each shopper is played by one AI model${fams.length > 1 ? ` (${fams.join(', ')})` : r?.model ? ` (${modelName(r.model)})` : ''}; the shoppers come from this run’s panel, lab/personas/pool.json`]],
        read: [
          'Purple: picked the new version. Dark: preferred your current shop. White: no preference. Striped: an answer that could not be used.',
          'Click a tile to read that shopper’s reason, their two ratings out of 10 and which AI model answered.',
          'These tiles belong to this variant only. The fairness check above has its own.',
        ],
        files: filesThat(run, [vid && new RegExp(`^lab/votes/${vid}-r\\d+\\.jsonl$`), 'lab/personas/pool.json']),
      };
    },
  },
  verdict: {
    label: 'what the agent decided',
    card: (run, S) => {
      const vid = sel(run, S);
      const r = run.lab?.results?.[vid];
      const t = { drop: 0.2, promote: 0.8, min_effect: 0.5, ...(r?.thresholds || {}) };
      return {
        title: 'What the agent decided, and why',
        what: 'After the shoppers have voted and browsed, the agent picks one of four next steps for this variant and says why in a sentence.',
        how: [['Lab', 'each shopper rates both pages from 1 to 10 and picks one (or neither); a few also browse both versions'], ['Runner', 'applies the rules and logs the decision']],
        read: [
          'Promote: shoppers clearly preferred it and rated it higher, so we recommend it for the live test.',
          'Revise: not clear enough yet, so the agent improves it once with the shoppers’ objections and tests it again.',
          'Drop: shoppers clearly preferred your current shop. Your call: still unclear after a revision (or the revision couldn’t be built), so you decide at go-live.',
          `The exact rules are under Details. Recommending it needs all four: an overall score of ${t.promote.toFixed(2)} or more, a rating at least +${t.min_effect} out of 10 higher, more shoppers picking it than your shop, and at least a quarter picking it.`,
          'Synthetic shoppers get the direction of real tests right about 7 times in 10. The live test with real visitors decides.',
        ],
        files: filesThat(run, [vid && `lab/${vid}.json`]),
      };
    },
  },
  labconfidence: {
    label: 'how sure the lab is',
    card: (run, S) => {
      const vid = sel(run, S);
      const r = run.lab?.results?.[vid];
      const sg = signals(r);
      return {
        title: 'How sure the lab is',
        what: 'Each signal ends in a score from 0 (sure your shop is better) to 1 (sure the new version is better); 0.50 is a coin toss. The console shows it as “leans to …” and “how sure”.',
        how: [['Lab', 'votes are grouped by AI model family, so twenty answers from one model count as one opinion, not twenty; browsing counts who added to cart with each version']],
        read: [
          'Overall: the screenshot vote and browsing together. The verdict and the decision use this one.',
          'Very sure: 0.90 or more, or 0.10 or less. Fairly sure: 0.70 to 0.90 (or 0.10 to 0.30). Anything nearer 0.50 is fairly unsure.',
          'It works both ways: 0.16 is as sure as 0.84, just towards your shop.',
          'It is not the chance to win the live test. Real visitors can still disagree.',
          ...(sg.overall != null ? [`This variant: overall ${towards(sg.overall)}${sg.vote != null ? `; screenshot vote ${towards(sg.vote)}` : ''}${sg.browse != null ? `; browsing ${towards(sg.browse)}` : ''}.`] : []),
        ],
        files: filesThat(run, [vid && `lab/${vid}.json`]),
      };
    },
  },
  'lab-story': {
    label: 'the result in a sentence',
    card: (run, S) => {
      const vid = sel(run, S);
      const r = run.lab?.results?.[vid];
      const v = r ? verdict(r) : null;
      return {
        title: 'The result in one sentence',
        what: 'What the shoppers did with this variant, told as a story: what they preferred on the screenshots, what they did when they browsed, and what happens next.',
        how: [['Lab', 'the screenshot vote and the browsing sessions, combined into one overall verdict'], ['Console', 'writes the sentence from the lab’s numbers; nothing is invented']],
        read: [
          'The verdict comes from the overall score: Clear win (0.90 or more), Leaning better (0.65 or more), Unclear (0.35 to 0.65), Leaning worse (0.10 or more), Clear loss (under 0.10).',
          '“Mixed signals” means the screenshot vote and browsing point in different directions.',
          ...(v && v.overall != null ? [`This variant: ${v.label}, ${towards(v.overall)}.`] : []),
        ],
        files: filesThat(run, [vid && `lab/${vid}.json`]),
      };
    },
  },
  labsignals: {
    label: 'the two signals',
    card: (run, S) => {
      const vid = sel(run, S);
      const r = run.lab?.results?.[vid];
      return {
        title: 'Two signals: the screenshot vote and browsing',
        what: 'The lab asks shoppers in two ways. They look at your page and the new version side by side and pick one, and a few of them click through one version as if shopping.',
        how: [['Screenshot vote', 'every shopper rates both screenshots from 1 to 10 and picks one, or neither'], ['Browsing', 'a few shoppers each get one version in a real browser and shop; we count who added to cart']],
        read: [
          'Screenshot vote, in counts: who preferred which version, and how much higher or lower they rated it out of 10.',
          'Browsing, in counts: how many added to cart with the new version vs with your shop.',
          'Each line ends with which way it leans and how sure: the same words for both, so you can compare them.',
          'When they disagree, the result is “Unclear” and the agent improves the variant once more, or asks you.',
        ],
        files: filesThat(run, [vid && `lab/${vid}.json`, vid && new RegExp(`^lab/votes/${vid}-r\\d+\\.jsonl$`), vid && new RegExp(`^lab/browse/${vid}-r\\d+\\.jsonl$`)]),
      };
    },
  },
  labflags: {
    label: 'warnings on the result',
    card: (run, S) => {
      const vid = sel(run, S);
      return {
        title: 'Warnings on a result',
        what: 'Amber lines are reasons to read this result more loosely. They never change the numbers.',
        how: [['Lab', 'checks the votes after scoring and adds a warning for each problem it finds']],
        read: [
          'Built for another shop: these shoppers were made for a different shop. Score it again with this shop’s own shoppers.',
          'Neither page relevant: shoppers rated both pages 2.5 out of 10 or less, so they wouldn’t buy here anyway. The lab asks you.',
          'Few usable votes: too many answers couldn’t be read.',
          'Model families disagree: shoppers played by one AI model preferred the variant, others preferred your shop.',
          'Most saw no difference: the change is too subtle to notice on a screenshot.',
          'Small difference: shoppers rated it less than +0.5 out of 10 higher, too small to recommend it.',
        ],
        files: filesThat(run, [vid && `lab/${vid}.json`]),
      };
    },
  },
  'shopper-panel': {
    label: 'who judged this run',
    card: (run, S) => {
      const p = panelOf(run, S);
      const segs = p?.segments || [];
      return {
        title: 'Who judged this run',
        what: p?.source === 'run'
          ? `The shopper panel for ${p.shop_name || p.shop_id || 'this shop'}: ${p.count} synthetic shoppers in ${segs.length} ${segs.length === 1 ? 'group' : 'groups'}, built from your shop’s own brief and catalog.`
          : 'This run was scored before panels were built per shop, so it used the lab’s fixed pool of shoppers (agent/lab/personas.json).',
        how: p?.source === 'run'
          ? [['Lab', p.reused ? `reused the stored panel${p.reused_from?.file ? ` (${p.reused_from.file})` : ''}: same inputs, so no new calls` : `generated by ${p.model ? modelName(p.model) : 'a model'} from the inputs listed${p.cost_usd != null ? `, for ${money(p.cost_usd)}` : ''}`]]
          : [['Lab', 'one fixed pool for every shop (older runs)']],
        read: [
          'The line says how many shoppers, for which shop, in how many groups, and how the panel was made. The boxes are the groups.',
          'Each group is a kind of customer your shop sees; every shopper belongs to one. The count shows how many shoppers each group has.',
          'Inputs: what the panel was built from. When they change (a new catalog, a new brief), the next run builds a new panel.',
          'The same panel judges the fairness check and every variant in this run.',
        ],
        files: filesThat(run, ['lab/personas/pool.json']),
        where: p?.source === 'fallback' ? 'agent/lab/personas.json in the repository' : '',
      };
    },
  },
  labscore: {
    label: 'the lab result in one line',
    card: (run) => ({
      title: 'The lab result in one line',
      what: 'The lab’s result for a variant, shortened. In the Variants table: what shoppers did (“Shoppers: slightly prefer it”) and the decision (“Promote”). At go-live: the verdict and the rating (“Clear win · rated it higher (+1.4 points out of 10)”). The Lab step tells the whole story.',
      how: [['Lab', 'synthetic shoppers compare your current page with the variant, and a few browse both']],
      read: [
        'Prefer it / slightly prefer it / are split / slightly prefer your shop / prefer your shop: the same five steps as the Lab verdict (Clear win … Clear loss). It uses the screenshot vote and browsing together, the same score the decision uses.',
        'Hover the line for its numbers: how many shoppers preferred it, how they rated it, what browsing showed and the overall score.',
        'Ratings: +0.7 points out of 10 is the average difference between the new page’s rating and your page’s. It looks small, but when most shoppers rate it higher it is a consistent preference.',
        'Amber chips are warnings. “Older scoring”: a result from before the lab measured how sure it is, shown without a verdict.',
      ],
      files: filesThat(run, [/^lab\/v-[^/]+\.json$/]),
    }),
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
        what: 'One card per version in the live test, counted from real visitors. The big number on each card is its add-to-cart rate (said once, above the cards), then its likely range and the visitors; Details adds page views, add-to-cart count, traffic share and the difference from your shop.',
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
      read: ['Check the “too early” warning first. A lead smaller than the noise can flip with more visitors.', 'Keeping your current shop is a fine answer when nothing beats it.', 'Make it permanent (on by default) keeps the winner as part of your shop after the test.'],
      files: filesThat(run, ['approvals.json', 'log.jsonl']),
    }),
  },
  'history-book': {
    label: 'the history book',
    noRun: true,
    card: (run, S) => {
      const h = S?.history?.[S?.route?.shopId];
      const id = S?.route?.shopId || '<shop>';
      return {
        title: 'The history book',
        what: `Everything runs on ${h?.shop?.name || id} suggested, tested and kept, in one ledger per shop. Future runs read it, so they don’t repeat what already failed.`,
        how: [['Runner', 'adds an event at each step: run started, ideas suggested and picked, built, scored, live, winner, adopted'], ['Patterns', 'reads the book and ranks new ideas with it']],
        read: [
          'Ideas tried: ideas that reached the lab, out of all ideas ever suggested.',
          'Adopted: winners that became part of the shop. Won and lost live: results with real visitors.',
          h?.events ? `${num(h.events)} events so far.` : 'Empty until the first run on this shop.',
        ],
        source: `history/${id}.jsonl on the server`,
      };
    },
  },
  'history-github': {
    label: 'the book on GitHub',
    noRun: true,
    card: (run, S) => {
      const id = S?.route?.shopId || '<shop>';
      return {
        title: 'The book on GitHub',
        what: 'A copy of this shop’s history book and its adopted variants, on a branch of its own.',
        how: [['Runner', `after each batch of events, commits history/${id}.jsonl and the adopted folder to branch history/${id}`]],
        read: ['One commit per batch, so you can see when each decision landed.', 'Only while publishing is on. Otherwise GitHub may show an older copy.'],
        source: S?.history?.[id]?.github_url || 'GitHub',
      };
    },
  },
  'history-ideas': {
    label: 'ideas and outcomes',
    noRun: true,
    card: (run, S) => ({
      title: 'Ideas and their outcomes',
      what: 'One row per idea (its type and page), across every run on this shop. The outcome chip says how far it got.',
      how: [['History', 'folds the book per idea; the latest result decides the outcome']],
      read: [
        'Adopted: won live and is now part of the shop. Never suggested again.',
        'Won live, or Beat current shop but not picked: real visitors liked it.',
        'Lost live: ranked × 0.3 next time. Dropped: the lab rejected it, × 0.75 and less each time.',
        'Inconclusive: shoppers were split. × 0.85, unless the next design is clearly different.',
        'Promoted but not sent live, or Suggested only: no real-visitor result yet.',
        'Best lab score: the best honest lab result, +x/10 with its confidence. Runs scored before the lab measured confidence say “not computed”.',
        'Live lift: add-to-cart rate minus the current shop’s, in percentage points.',
      ],
      source: `history/${S?.route?.shopId || '<shop>'}.jsonl on the server`,
    }),
  },
  'history-timeline': {
    label: 'runs on this shop',
    noRun: true,
    card: (run, S) => ({
      title: 'Runs on this shop',
      what: 'Each run on this shop, newest first, with what it suggested, picked, built, scored and kept.',
      how: [['History', 'groups the book’s events by run']],
      read: [
        'The chip says how far the run got, from Started to Winner made permanent.',
        'Lab: each variant’s honest score (+x/10 and confidence) and the lab’s decision.',
        'Went live: the traffic split you approved. Final numbers: the add-to-cart rate per version when you picked the winner.',
      ],
      source: `history/${S?.route?.shopId || '<shop>'}.jsonl on the server`,
    }),
  },
  'how-page': {
    label: 'this page',
    noRun: true,
    card: (run) => ({
      title: 'How it works',
      what: 'The whole loop on one page. Pick a run in the box at the top and every step shows that run’s real numbers, models and costs.',
      how: [['Console', 'reads the picked run’s files: the same ones every step writes']],
      read: ['Teal: the agent works. Purple: testing with shoppers. Black: you decide.', 'The four person marks are your approvals. Nothing moves past one without you.'],
      source: run ? `runs/${run.run_id}/` : 'the run you pick',
    }),
  },
  connections: {
    label: 'connections',
    noRun: true,
    card: () => ({
      title: 'Connections',
      what: 'Bring in sites that live elsewhere. Connect Vercel to list your projects and start a run on any of them.',
      how: [['Console', 'checks the token with Vercel once, keeps it in a private file on this server and never sends it back to the browser']],
      read: ['Vercel sites get the analysis: competitors, patterns and the lab. Building and live tests need the Splitpath snippet.', 'Disconnect deletes the token.'],
      source: 'a private file on the server, outside the repository',
    }),
  },
  'connect-shop': {
    label: 'add a shop',
    noRun: true,
    card: () => ({
      title: 'Add a shop',
      what: 'Puts a shop in your catalogue, in three short steps. Step 1 picks where it comes from: a shop on this server that is not in the catalogue yet, any website by its address, or a project from your hosting (Vercel). Step 2 is about the shop, step 3 a check. It asks nothing about a run: run settings and schedules are on the shop’s own page.',
      how: [['Console', 'checks the address against the shops on this server (shops/registry.json), then saves the shop in state/shops/<shop>.json on the server']],
      read: [
        'A shop on this server gets the whole loop. Typing its address takes you to the same place; one already in the catalogue is not added twice.',
        'Any other address, and hosting projects, stay analysis only: competitors, patterns and the lab’s screenshot comparison work; building and live tests need the Splitpath snippet.',
        'Nothing runs when you add a shop. You start runs from its card or its page. Escape or the close button leaves without adding anything.',
      ],
      source: 'state/shops/<shop>.json on the server (not in git)',
    }),
  },
  'connect-url': {
    label: 'shop address',
    noRun: true,
    card: () => ({
      title: 'Your shop’s address',
      what: 'The public address shoppers use. The agent screenshots its home, category, product and cart pages and compares them with competitors.',
      how: [['Console', 'matches the address against shops/registry.json (the shops on this server) and guesses country and language from the domain ending']],
      read: ['Only public pages are read, at most one request a second.', 'You can change the guessed country and language in the next step.'],
      source: 'shops/registry.json, then state/shops/<shop>.json',
    }),
  },
  'connect-details': {
    label: 'about the shop',
    noRun: true,
    card: () => ({
      title: 'About the shop',
      what: 'What the agent needs to find the right competitors: what the shop sells, its country and language, and its price level.',
      how: [['Competitors', 'builds its web searches from these and grades every candidate shop against them']],
      read: ['Write what it sells as a shopper would search for it (“trail running shoes”).', 'Every run of this shop copies these into its brief.json.'],
      source: 'state/shops/<shop>.json; copied into runs/<run>/brief.json at each run',
    }),
  },
  'connect-confirm': {
    label: 'analysis only',
    noRun: true,
    card: () => ({
      title: 'Analysis only',
      what: 'What the agent can do for a shop that is not on this server.',
      how: [['Agent', 'finds competitors, captures their pages and yours, ranks the ideas you are missing and lets the lab compare screenshots']],
      read: ['Building variants and live tests change the shop itself, so they need the Splitpath engine or snippet installed.', 'Shops on this server (the first source in step 1) get the whole loop.'],
      source: 'shops/registry.json',
    }),
  },
  'shops-list': {
    label: 'your shops',
    noRun: true,
    card: () => ({
      title: 'Your catalogue',
      what: 'Every shop the agent works on, as one grid: shops on this server you added (Full loop) and sites added by their address or from your hosting (Analysis only). Each card shows the shop’s home page, its own look, whether it is running, its last run, its next automatic run and autopilot.',
      how: [['Console', 'reads shops/registry.json and state/shops/, asks each shop’s /healthz every 15 seconds, takes a home page screenshot every 10 minutes and groups the runs in runs/ by shop']],
      read: [
        'A shop on this server is in the catalogue once you added it or once a run used it; the rest wait in Add a shop.',
        'Last run: its status, who started it (Manual: you; Scheduled: the shop’s schedule) and how long ago. “Needs you” links straight to the approval.',
        'Next automatic run: on the server’s clock. “Would be skipped”: the shop still has an unfinished run. Autopilot: whether scheduled runs approve their own steps when the checks pass.',
        'The filters count the shops in each group; the search looks at name, what it sells and the address.',
      ],
      source: 'shops/registry.json, state/shops/<shop>.json, runs/<run>/brief.json, the console’s thumbnail cache',
    }),
  },
  'connect-server': {
    label: 'shops on this server',
    noRun: true,
    card: () => ({
      title: 'Shops on this server',
      what: 'Our test shops that run on this server and are not in your catalogue yet. Pick one and it joins the catalogue; nothing else changes.',
      how: [['Console', 'lists shops/registry.json, leaves out the ones with a profile in state/shops/ or a run, and shows each one’s home page and own look']],
      read: ['These get the whole loop: competitors, patterns, building variants, the lab and live tests.', 'What it sells, its market and price level come from the shop itself, so there is nothing to fill in.', 'When every shop is already in the catalogue, it says so.'],
      source: 'shops/registry.json, shops/<shop>/shop.json, state/shops/<shop>.json',
    }),
  },
  'connect-hosting': {
    label: 'from your hosting',
    noRun: true,
    card: () => ({
      title: 'From your hosting',
      what: 'Sites you host elsewhere. With Vercel connected, your projects with a public address show up here; pick one and its address and name are filled in, then the same steps as a web address.',
      how: [['Console', 'asks Vercel for your projects with the read-only token kept on this server (never sent to the browser)']],
      read: ['Vercel is the only hosting today, and it is switched on per server (CONSOLE_FEATURES=vercel). Others: add the site by its address.', 'Hosting projects are analysis only, like any address.', 'A project already in your catalogue cannot be picked again.'],
      source: 'Vercel’s API through the console; then state/shops/<shop>.json',
    }),
  },
  'shop-look': {
    label: 'the shop’s own look',
    noRun: true,
    card: () => ({
      title: 'The shop’s own look',
      what: 'The shop’s colours and fonts: background, text, accent and one brand colour, and its heading and text fonts. They help you tell the shops apart at a glance and show what a variant has to fit in with.',
      how: [['Console', 'reads the theme of the shop’s own files (read-only); Poteca’s come from its stylesheet']],
      read: ['Hover a square for the colour’s name and code.', 'Sites that are not on this server have no theme here: the console never copies another site’s look.'],
      source: 'shops/<shop>/shop.json (theme), shop/public/style.css for Poteca',
    }),
  },
  'shop-numbers': {
    label: 'shop numbers',
    noRun: true,
    card: (run, S) => {
      const d = S?.shop?.[S?.route?.shopId];
      return {
        title: 'This shop at a glance',
        what: 'How many runs this shop has had, when the last one started, its market, the next automatic run and what a run usually costs.',
        how: [['Console', 'groups runs/ by shop and averages the LLM spend of its finished runs']],
        read: [
          d?.cost?.average != null ? `AI cost per run: ${money(d.cost.average)}, the average of ${d.cost.runs} finished ${d.cost.runs === 1 ? 'run' : 'runs'} (discovery, patterns, builds and the lab).` : 'AI cost per run: shown once a run of this shop has finished.',
          'Next automatic run: on the server’s clock; Off when no schedule is set.',
        ],
        source: 'runs/<run>/ of this shop, state/shops/<shop>.json',
      };
    },
  },
  'start-now': {
    label: 'start a run now',
    noRun: true,
    card: () => ({
      title: 'Start a run now',
      what: 'Starts one run of this shop by hand, with its saved run settings. It is marked Manual everywhere.',
      how: [['Console', 'writes runs/<run>/brief.json (trigger: manual) from the shop’s details and settings, then starts the agent']],
      read: [
        'The run gets its name from the shop and the time; the agent proposes up to 5 competitors and captures home, category, product and cart.',
        'Unsaved changes on this page are not used: save the settings first.',
        'You still approve the four steps that matter: shops, ideas, go-live and the winner.',
      ],
      files: ['brief.json'],
    }),
  },
  'shop-settings': {
    label: 'run settings',
    noRun: true,
    card: () => ({
      title: 'Run settings',
      what: 'The four choices that are yours for every run of this shop, by hand or scheduled: shoppers in the lab, I’m feeling lucky, competitors you know and shops from other countries.',
      how: [['Console', 'saves them in state/shops/<shop>.json and copies them into each new run’s brief.json']],
      read: [
        'The agent decides the rest: up to 5 competitors to propose, one home, category, product and cart page per shop, and the run’s name.',
        'Changing a setting never changes a run that has already started.',
      ],
      source: 'state/shops/<shop>.json; brief.options of each new run',
    }),
  },
  shoppers: {
    label: 'shoppers in the lab',
    noRun: true,
    card: (run, S) => {
      const n = Number(S?.ui?.shopForm?.[S?.route?.shopId]?.persona_count) || 20;
      return {
        title: 'Shoppers in the lab',
        what: 'How many synthetic shoppers judge each variant. More shoppers give a steadier score and cost a little more.',
        how: [
          ['Lab', 'each shopper is one AI call per comparison, spread over several AI model families so no single model decides'],
          ['Estimate', 'a build costs about $0.25–0.45 per variant, plus the shopper votes; a typical run has about 4 variants and the fairness check'],
        ],
        read: [`${n} shoppers now. 20 is quick and cheap for trying things out; 100 is for the final run.`, 'Fewer than 20 is noisy: a few odd answers swing the result.', 'The estimate is a guide, not a quote. A revise round costs about one more variant.'],
        files: ['brief.json'],
      };
    },
  },
  lucky: {
    label: 'I’m feeling lucky',
    noRun: true,
    card: () => ({
      title: 'I’m feeling lucky',
      what: 'Runs of this shop also learn from top-performing shops outside its niche and from published conversion research.',
      how: [['Competitors', 'adds up to 3 “inspiration” shops, chosen on evidence that they convert well, and writes research.json'], ['Patterns', 'ideas new to your niche or backed by research rank higher']],
      read: ['You still approve every inspiration shop, like any competitor.', 'Each idea shows where it came from: your niche, new for your niche, or research.'],
      files: ['brief.json'],
    }),
  },
  'known-competitors': {
    label: 'competitors you know',
    noRun: true,
    card: () => ({
      title: 'Competitors you know',
      what: 'Shops you already compete with. They are always on the list the agent proposes, and it looks for more shops like them.',
      how: [['Competitors', 'adds them first, then fills up to 5 more places from Exa searches graded by a judge model']],
      read: ['One per line or comma separated; “4camping.ro” is enough.', 'They are also the fallback when web search is unavailable.'],
      files: ['brief.json'],
    }),
  },
  'new-abroad': {
    label: 'shops from other countries',
    noRun: true,
    card: () => ({
      title: 'Shops from other countries',
      what: 'Lets the agent also propose shops in your niche from other countries and languages. They often show ideas your local rivals do not have yet.',
      how: [
        ['Competitors', 'two extra searches beyond your country, and “find similar” without a country filter'],
        ['Score', 'foreign shops are ranked in their own pool, on what they sell and how often searches found them: never marked down for language or domain'],
      ],
      read: ['They take at most about 40% of the places (2 of 5), unless there are not enough local shops.', 'In the patterns step an idea seen abroad counts half as much as one seen at a local competitor.', 'Off: only shops in your country and language.'],
      files: ['brief.json'],
    }),
  },
  'shop-schedule': {
    label: 'automatic runs',
    noRun: true,
    card: (run, S) => {
      const d = S?.shop?.[S?.route?.shopId];
      return {
        title: 'Automatic runs',
        what: 'A schedule that starts a run of this shop on its own: every day, every week, every 2 weeks or every month, at a time of day. Those runs are marked Scheduled everywhere.',
        how: [['Scheduler', 'inside the console server, checks every minute whether a shop is due; it starts the run from the saved run settings with trigger: scheduled']],
        read: [
          d?.shop?.next_at ? `${d.shop.schedule_text}. The next one is due ${dateTime(d.shop.next_at)} (your browser’s clock).` : 'Off: nothing starts on its own.',
          'It never starts while this shop’s previous run is unfinished (running, waiting for you, paused or failed), or when a threshold says no (monthly budget, cool-down after a winner, schedule paused): that time is skipped and noted.',
          'If the console was off at a due time, the run starts once when it is back, never one per missed time.',
          'Scheduled runs stop at your four approvals like any run. Nothing is approved for you.',
        ],
        source: 'state/shops/<shop>.json (schedule, next_at)',
      };
    },
  },
  'schedule-cost': {
    label: 'cost per run',
    noRun: true,
    card: (run, S) => {
      const d = S?.shop?.[S?.route?.shopId];
      return {
        title: 'What each run costs',
        what: 'The AI calls of one run of this shop, so you can see what a schedule will spend. Credits are limited.',
        how: [['Console', d?.cost?.average != null ? `averages the LLM spend of this shop’s ${d.cost.runs} finished runs` : 'no finished run yet: estimates from the number of shoppers (about 4 variants, builds $0.25–0.45 each, plus the shopper votes)']],
        read: ['Every day is about 30 runs a month; every week about 4. Each one also waits for your approvals, so unanswered runs make later times skip instead of spend.', 'Discovery, patterns, builds and the lab all count; web search and capture credits are extra.'],
        source: 'runs/<run>/log.jsonl, variants/, lab/ of this shop',
      };
    },
  },
  'schedule-triggers': {
    label: 'latest scheduled triggers',
    noRun: true,
    card: () => ({
      title: 'Latest scheduled triggers',
      what: 'What happened at each due time of the schedule: the run it started, or why it was skipped.',
      how: [['Scheduler', 'writes one entry per due time, newest first; it keeps the last 20']],
      read: ['Started: a scheduled run began; open it to follow it.', 'Skipped: a check said no (previous run unfinished, monthly budget, cool-down, paused); the reason is shown.', 'Stopped: a run passed its spending limit. Paused: 3 bad scheduled runs in a row.', 'Did not start: something went wrong starting it; the reason is shown.'],
      source: 'state/shops/<shop>.json (triggers)',
    }),
  },
  'shop-runs': {
    label: 'runs of this shop',
    noRun: true,
    card: () => ({
      title: 'Runs of this shop',
      what: 'Every run of this shop, newest first, with who started it.',
      how: [['Console', 'matches each run’s brief.json to the shop by its shop id or address']],
      read: ['Manual: started with Start a run now. Scheduled: started by the schedule, which one is in the tooltip.', 'LLM spend: what the run’s AI calls cost.'],
      source: 'runs/<run>/brief.json',
    }),
  },
  trigger: {
    label: 'manual or scheduled',
    card: (run) => ({
      title: run?.brief?.trigger === 'scheduled' ? 'Scheduled run' : 'Manual run',
      what: run?.brief?.trigger === 'scheduled' ? `The shop’s schedule started this run on its own (${run.brief.schedule || 'a schedule'}). ${run.autopilot?.enabled ? 'Autopilot approves each step whose checks pass; a failed check waits for you.' : run.autopilot?.took_over ? 'You took it over: every step waits for you.' : 'It waits for your approvals at every step.'}` : 'You started this run by hand (Start a run now, or an older run form). It asks you at every step.',
      how: [['Console', run?.brief?.trigger === 'scheduled' ? 'the scheduler wrote brief.json with trigger: scheduled and the schedule in words' : 'wrote brief.json with trigger: manual (older runs have no trigger: they count as manual)']],
      read: ['Change the schedule and autopilot on the shop’s page under Shops.', 'Every automatic step is in the timeline as “Approved automatically by your rule”.'],
      files: ['brief.json'],
    }),
  },
  'ov-needs': {
    label: 'needs your input',
    noRun: true,
    card: () => ({
      title: 'Needs your input',
      what: 'Runs that stopped at one of your four approvals, and runs that failed. Nothing moves until you answer.',
      how: [['Runner', 'logs “wait_approval” and checks approvals.json every second']],
      read: ['Review opens the run with the decision ready.', 'A failed run never waits for an approval: Resume picks it up where it stopped.', 'Schedule paused: 3 scheduled runs in a row failed, hit the spending limit or found nothing new; open the shop to resume it.', 'Scheduled runs stop here too; nothing is approved for you.'],
      source: 'runs/<run>/log.jsonl and approvals.json',
    }),
  },
  'ov-live': {
    label: 'live tests running',
    noRun: true,
    card: () => ({
      title: 'Live tests running',
      what: 'Tests where real visitors see the versions you approved, with the visitors so far and the version with the best add-to-cart rate right now.',
      how: [['Live test', 'the shop splits visitors between versions and counts them in its database; the console asks its results every few seconds']],
      read: ['The picture is the shop’s home page (shops on this server). The two bars compare the leading version with your current shop: add-to-cart rate, on the same scale.', 'Leading is a snapshot, not a winner: with few visitors the lead changes often. Open the test to see how sure it is.', 'One live test per shop at a time.'],
      source: 'the shop’s /api/results and shop/data/experiment.json',
    }),
  },
  'ov-agents': {
    label: 'agents working now',
    noRun: true,
    card: () => ({
      title: 'Agents working now',
      what: 'Runs whose agent process is working right now, and the step each is on.',
      how: [['Console', 'checks each run’s runner process (runner.lock / runner.pid) and its latest log entry']],
      read: ['The squares are the run’s steps: teal done, the blinking one is where the agent is, grey still to come.', 'A run that waits for you is not counted here: it is under Needs your input.', '“Last step”: when the agent last wrote to its log.'],
      source: 'runs/<run>/runner.lock and log.jsonl',
    }),
  },
  'ov-next': {
    label: 'next scheduled runs',
    noRun: true,
    card: () => ({
      title: 'Next scheduled runs',
      what: 'The shops with automatic runs, soonest first, and when each is due on the server’s clock.',
      how: [['Scheduler', 'inside the console server, checks every minute and starts the run when it is due']],
      read: ['“Would be skipped now”: that shop still has an unfinished run; if it is still unfinished at the due time, the time is skipped.', 'Set or change a schedule on the shop’s page.'],
      source: 'state/shops/<shop>.json',
    }),
  },
  'ov-spend': {
    label: 'AI spend',
    noRun: true,
    card: (run, S) => {
      const s = S?.overview?.spend;
      return {
        title: 'At a glance',
        what: 'Four figures: runs that need you, live tests with real visitors, agents working right now (and the next scheduled run), and what the AI calls have cost in the last 7 days, with a bar per day for the last 14 days and the total of all time.',
        how: [['Console', 'adds up each run’s LLM spend: discovery, patterns, builds and the lab']],
        read: [
          s ? `${money(s.last7)} in the last 7 days, over ${s.runs7} ${s.runs7 === 1 ? 'run' : 'runs'}; ${money(s.scheduled7)} of it from scheduled runs.` : 'Shown once the runs are read.',
          'A run counts in the 7 days by the day it started, with all it has spent so far. The bars: one per day, oldest left, today dark; hover one for its amount.',
          'A figure’s icon fills with its colour when it is not zero: orange needs you, purple is live, teal is the agent. The numbers count up when they change.',
          'Web search and capture credits are not included.',
        ],
        source: 'runs/<run>/log.jsonl, variants/, lab/',
      };
    },
  },
  'latest-runs': {
    label: 'recent runs',
    noRun: true,
    card: () => ({
      title: 'Recent runs',
      what: 'The six most recent runs: which shop, when it started, who started it, where it is now and what it needs from you.',
      how: [['Console', 'reads runs/<run>/ for each run (brief.json, log.jsonl, approvals.json)']],
      read: ['Started by: Manual (you) or Scheduled (the shop’s schedule).', 'Review: the run waits for one of your four approvals. Resume: it stopped (failed or paused).', 'Every run is also under Runs, the last item in the sidebar.'],
      files: ['log.jsonl'],
    }),
  },
  'runs-list': {
    label: 'all runs',
    noRun: true,
    card: () => ({
      title: 'All runs',
      what: 'Every run on this server, newest first: the shop, when and by whom it was started, its status and the step it is on. New runs start from a shop’s page.',
      how: [['Console', 'reads each run folder (brief.json, log.jsonl, approvals.json) every 3 seconds']],
      read: ['Review: the run waits for one of your four approvals.', 'Resume: the run stopped (failed or paused). It picks up where it left off.', 'LLM spend: what the run’s AI calls have cost so far.'],
      source: 'runs/<run>/ on the server',
    }),
  },
  'runs-filter': {
    label: 'manual or scheduled',
    noRun: true,
    card: () => ({
      title: 'Started by',
      what: 'Shows all runs, only the ones you started by hand, or only the ones a schedule started.',
      how: [['Console', 'reads trigger in each run’s brief.json; runs from before schedules existed count as manual']],
      read: ['The number next to each choice counts its runs.'],
      source: 'runs/<run>/brief.json (trigger)',
    }),
  },
  'how-shops': {
    label: 'shops, settings and schedules',
    noRun: true,
    card: () => ({
      title: 'Shops, settings and schedules',
      what: 'Where every run comes from: a shop in your catalogue (added from this server, by address or from your hosting), its four saved run settings, and either Start a run now or the shop’s schedule.',
      how: [['Console', 'keeps each shop’s settings and schedule in state/shops/<shop>.json and its scheduler starts due runs every minute']],
      read: ['Manual runs ask you at every step. Scheduled runs run on their own by default (autopilot), approving a step only when its check passes; the winner only if you also turn on “Automatically make a clear winner permanent”.', 'A schedule never starts a run while the shop’s previous one is unfinished, or when a threshold says no.'],
      source: 'state/shops/<shop>.json on the server',
    }),
  },
  guards: {
    label: 'thresholds for scheduled runs',
    noRun: true,
    card: (run, S) => {
      const d = S?.shop?.[S?.route?.shopId];
      const w = d?.guard_state?.would_skip;
      return {
        title: 'Thresholds for scheduled runs',
        what: 'Checks before a scheduled run starts and filters while it runs, so automatic runs only spend credits when there is something worth testing.',
        how: [
          ['Scheduler', 'before each due time: paused? an unfinished run or live test? cool-down after a winner? monthly budget? A failed check skips that time and notes why'],
          ['Console', 'while a run goes: stops it once its AI spend passes the limit'],
          ['Runner', 'right after the patterns step: too few new ideas at the minimum score ends the run as “nothing new worth testing”'],
        ],
        read: [
          w ? `Right now a due run would be skipped: ${w.reason}` : 'Right now a due run would pass every check.',
          'Defaults: $10 a month, 7 days of cool-down, $3 per run, at least 1 new idea scoring 0.5 or more.',
          'A run that passes still waits for your four approvals. Nothing is ever approved for you.',
        ],
        source: 'state/shops/<shop>.json (guards); each scheduled run’s brief.json options.guards',
      };
    },
  },
  'guard-budget': {
    label: 'monthly AI budget',
    noRun: true,
    card: (run, S) => {
      const d = S?.shop?.[S?.route?.shopId];
      const gs = d?.guard_state;
      return {
        title: 'Monthly AI budget',
        what: 'The most this shop’s runs may spend on AI calls in one calendar month. A scheduled run that would push it over is skipped.',
        how: [['Scheduler', 'adds up the LLM spend of this shop’s runs started this month (manual ones too), plus what one run usually costs']],
        read: [
          gs ? `This month: ${money(gs.month_spend)} spent. One run ≈ ${money(gs.run_estimate?.usd)} (${gs.run_estimate?.basis === 'average' ? `average of ${gs.run_estimate.runs} finished runs` : 'an estimate from the shoppers in the lab'}).` : 'Shown with this shop’s numbers.',
          'Manual runs are never blocked by it, but they count towards it.',
          'The month follows the console server’s clock. Web search and capture credits are not included.',
        ],
        source: 'runs/<run>/ of this shop (LLM spend), state/shops/<shop>.json',
      };
    },
  },
  'guard-cooldown': {
    label: 'cool-down after a winner',
    noRun: true,
    card: () => ({
      title: 'Cool-down after a winner',
      what: 'Days without scheduled runs after a winner was made permanent, so the new version of the shop gets time to be measured before the agent tries to change it again.',
      how: [['Scheduler', 'reads the latest “adopted” event in the shop’s history book']],
      read: ['0 turns it off.', 'Only scheduled runs wait; Start a run now always works.'],
      source: 'history/<shop>.jsonl (adopted)',
    }),
  },
  'guard-spend': {
    label: 'most one run may spend',
    noRun: true,
    card: () => ({
      title: 'Most one run may spend',
      what: 'A spending limit per run. Once the run’s AI calls pass it, the console stops the run, as if you had pressed Stop run, and the run says it was stopped by the spending limit.',
      how: [['Console', 'checks every minute; stops the run with stop.json (by: scheduler) and ends a live test if one was running']],
      read: ['Spend is counted after each step, so a run can end a little above the limit.', 'It applies to scheduled runs, and to manual ones only with “Use the run filters for Start a run now too”.'],
      source: 'brief.json options.guards.max_spend_usd, runs/<run>/stop.json',
    }),
  },
  'guard-ideas': {
    label: 'minimum idea quality',
    noRun: true,
    card: () => ({
      title: 'Minimum idea quality',
      what: 'After the patterns step, the run goes on only if enough ideas are both strong (their score is at least the minimum) and new for this shop. Otherwise it ends as “nothing new worth testing” and you are not asked to pick ideas.',
      how: [
        ['Patterns', 'scores every idea from 0 to 1: how common it is at competitors, how visible, how cheap to build, research support'],
        ['Runner', 'leaves out ideas that need facts the shop hasn’t given and ideas the history book already settled: adopted, won, lost or dropped'],
      ],
      read: ['0.5 is a middle score; most runs have several ideas above it.', 'New ideas needed 0 turns the check off.', 'A run that ends here costs only discovery, captures and patterns: no builds, no lab.'],
      source: 'brief.json options.guards, patterns.json, history/<shop>.jsonl; log.jsonl “nothing_new”',
    }),
  },
  'schedule-paused': {
    label: 'schedule paused',
    noRun: true,
    card: () => ({
      title: 'Schedule paused',
      what: 'The scheduler paused this schedule because the last 3 scheduled runs failed, hit the spending limit or found nothing new worth testing. Running more of the same would only spend credits.',
      how: [['Scheduler', 'checks the latest scheduled runs of the shop every minute and pauses after 3 bad ones in a row']],
      read: ['Resume starts counting again from now; those 3 runs no longer count.', 'Before resuming, consider changing the run settings, the thresholds or the competitors you know.'],
      source: 'state/shops/<shop>.json (schedule.paused)',
    }),
  },
  autopilot: {
    label: 'scheduled runs on their own',
    noRun: true,
    card: (run, S) => {
      const a = S?.shop?.[S?.route?.shopId]?.shop?.autopilot;
      return {
        title: 'Run on its own (autopilot)',
        what: 'Your standing approval for this shop’s scheduled runs: at each step the console checks a rule, and when it passes, it approves the step for you, exactly as you would in the panel. When a check fails, the run waits for you at that step and says why. On by default; “Ask me at every step” turns it off. Runs you start by hand always ask.',
        how: [
          ['Shops to learn from', 'the agent’s own selection, when at least 2 shops like yours are on it; if it asks again (too few could be read), you decide'],
          ['Ideas', 'the top 3 (at most 4) new ideas by score, at or above the minimum idea score, never ones needing facts your shop can’t back'],
          ['Go live', 'only versions that passed every check and the lab recommends without a warning, when the shopper panel was fair; your shop keeps 50%; none passes: the run ends without a live test'],
          ['Winner', 'only with “Automatically make a clear winner permanent” (off by default)'],
        ],
        read: [
          a ? (a.enabled ? `On${a.set_by ? `, set by ${a.set_by} on ${dateTime(a.set_at)}` : ' (the default)'}.` : 'Off: every scheduled run asks you at each step.') : 'On by default for scheduled runs.',
          'Every automatic step says so in the run’s timeline (“Approved automatically by your rule”, with the numbers), and go-lives and winners show under “Changed automatically” on the Overview.',
          'Take over a run at any time from its header (every next step waits for you), or stop it. The thresholds (budget, spending limit, cool-down, pause after 3 bad runs) still apply.',
        ],
        source: 'state/shops/<shop>.json (autopilot); brief.json options.autopilot; approvals.json (by auto-rule); runs/<run>/autopilot.json',
      };
    },
  },
  'auto-winner': {
    label: 'make a clear winner permanent',
    noRun: true,
    card: (run, S) => {
      const a = S?.shop?.[S?.route?.shopId]?.shop?.autopilot;
      return {
        title: 'Automatically make a clear winner permanent',
        what: 'Under autopilot, the one step it leaves to you unless you turn this on (off by default). On: when the live test clearly shows a version beating your shop with real visitors, it becomes part of the shop, as if you had pressed Make it permanent.',
        how: [
          ['Console', 'checks the live test every minute on real visitors only (never the lab): one version beats your shop with the set certainty and every version has enough visitors; a version paused by the kill switch never wins'],
          ['Console', 'with no clear winner after the most days live (14), ends the test and keeps your shop as it is'],
        ],
        read: [
          a?.auto_adopt_winner ? `On since ${dateTime(a.winner_set_at)}, set by ${a.winner_set_by}.` : 'Off (the default): with a clear winner the live card says “Clear winner found — waiting for you to make it permanent”.',
          `Certainty ${Math.round((a?.min_confidence ?? 0.95) * 100)}%, ${num(a?.min_visitors_per_version ?? 1000)} visitors per version. With little traffic this rarely triggers; that is intended.`,
          'Reverting a change made permanent is not available yet.',
        ],
        source: 'state/shops/<shop>.json (autopilot.auto_adopt_winner); brief.json options.autopilot; approvals.json winner (by auto-rule)',
      };
    },
  },
  'autopilot-run': {
    label: 'autopilot on this run',
    card: (run) => {
      const ap = run?.autopilot;
      return {
        title: 'Autopilot on this run',
        what: 'This scheduled run approves its own steps when their checks pass, on your standing rule. Take over turns autopilot off for this run only: every next step waits for you. The shop’s schedule is not changed.',
        how: [['Console', 'checks the waiting step every minute and writes the approval as by “auto-rule”, with who set the rule, when, and the evidence']],
        read: [
          ap?.waiting ? `Waiting for you now: ${ap.waiting.reason}` : 'Not waiting for you right now.',
          ap?.rule?.auto_adopt_winner ? 'The winner is automatic too.' : 'The winner is yours to pick.',
          'Stop run still ends it at any time.',
        ],
        files: ['brief.json', 'approvals.json', 'autopilot.json'],
      };
    },
  },
  'auto-adopt-progress': {
    label: 'automatic winner rule',
    card: (run) => {
      const r = run?.brief?.options?.autopilot;
      const w = run?.approvals?.winner;
      return {
        title: 'Your automatic winner rule',
        what: w?.by === 'auto-rule' ? 'This winner was made permanent by your standing rule, not by a click. The numbers that met the rule are kept with the approval.' : 'This scheduled run is on autopilot. This line says how far the live numbers are from a clear winner, and who makes it permanent.',
        how: [['Console', 'compares each version with your shop on real visitors: add-to-cart rates, how sure the lead is (one-sided, 95% by default) and visitors per version']],
        read: [
          r ? (r.auto_adopt_winner ? `Rule: ${Math.round((r.min_confidence ?? 0.95) * 100)}% sure, ${num(r.min_visitors_per_version ?? 1000)} visitors per version, at most ${r.max_live_days ?? 14} days; set by ${r.winner_set_by || r.set_by}.` : 'Automatic winners are off for this shop: you pick the winner, even a clear one.') : '',
          w?.by === 'auto-rule' ? `Approved by auto-rule at ${dateTime(w.at)}: ${w.comment || ''}` : 'You can still pick the winner yourself at any time.',
        ].filter(Boolean),
        files: ['brief.json', 'approvals.json'],
      };
    },
  },
  'ov-auto': {
    label: 'changed automatically',
    noRun: true,
    card: () => ({
      title: 'Changed automatically',
      what: 'What autopilot did to your shops without asking you, newest first: versions it sent live, winners it made permanent, runs it ended because nothing passed the lab or no winner came in time.',
      how: [['Console', 'lists go-live and winner approvals written as by “auto-rule”, with the sentence and numbers that met the rule']],
      read: ['Open one to see its live test and timeline.', 'Change autopilot on the shop’s page, or take a run over from its header. Reverting a change made permanent is not available yet.'],
      source: 'runs/<run>/approvals.json (golive / winner, by auto-rule)',
    }),
  },
  'runs-nav': {
    label: 'runs in the sidebar',
    noRun: true,
    card: () => ({
      title: 'Runs',
      what: 'Every run, grouped by shop, so you can jump between them. It folds away with the Runs item; when folded, the orange number counts the runs waiting for you.',
      how: [['Console', 'reads each run folder (brief.json, log.jsonl, approvals.json) every 3 seconds']],
      read: [
        'Orange “!”: the run waits for one of your approvals; the line says which (pick shops, pick ideas, approve go-live, pick winner).',
        'Moving pixels: the agent is working on the step named after “Running”. Green tick: done. Red cross: failed, open it to resume.',
        'Order: what needs you first, then running, then finished; newest first. The highlighted run is the one on screen.',
        'Calendar icon and “scheduled”: the shop’s schedule started that run; all others were started by hand.',
        'View all runs opens the full list with costs and actions.',
      ],
      source: 'runs/<run>/ on the server',
    }),
  },
  'run-views': {
    label: 'research',
    card: (run) => ({
      title: 'Research',
      what: 'A view of this run that is not a step of the pipeline, so it is a link in the run header instead.',
      how: [['Console', 'opens it like a step; the pipeline takes you back']],
      read: [
        run?.research ? 'Research: the published studies “I’m feeling lucky” read, and which ideas they back.' : 'Research: only in “I’m feeling lucky” runs, so it is not shown for this one.',
        'The run’s full log is the Agent activity column on the right; Export log there downloads all of it.',
      ],
      files: filesThat(run, [run?.research ? 'research.json' : null].filter(Boolean)),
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
      what: 'How closely a shop matches yours, from 0 to 100%. Details on each shop says what went into it.',
      how: [
        ['Judge', `${named(runModels(run).judge, DEFAULT_MODELS.judge)} compares each shop with your catalog: how much of your range it sells, its price level, what kind of shop it is and how big`],
        ['Local shops', 'match = 60% relevance + 25% search + 15% a domain from your country'],
        ['Shops abroad', 'match = 75% relevance + 25% search: no language or domain term'],
      ],
      read: [
        'Under Details, the numbers line spells out the sum with this shop’s own values, like “0.60·0.85 relevance + 0.25·0.70 search + 0.15·1 local domain = 0.86”.',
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
      how: [['Captures', 'a small script in the page (Firecrawl actions or the local browser), then the Escape key'], ['Patterns', 'reads the saved popup screenshot as well as the clean page, so a popup still counts as an idea']],
      read: [
        'A newsletter or discount popup is itself a conversion idea, so it is saved as its own screenshot before it is closed. It shows as an extra tile under the page, like “Home · popup”, and comes right after the page in the gallery.',
        'The page screenshot stays clean. The line under it says what was closed.',
        'When a page cannot be read, the short message says why (slow, blocked, server error); hover it for the raw details, which stay in the capture file.',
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
        how: [['Competitors', 'rules first, then the judge model, then the limit of competitors']],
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
      how: [['Captures', 'each extra page is checked to be a real product page first (a price, an add-to-cart button or product data on the page), then captured like the first']],
      read: ['Product 2 is captured as product-2.png next to product.png.', 'A shop with fewer distinct pages shows the extra ones as not found; that is fine.', 'An idea seen on several pages of one shop counts once for that shop.'],
      files: filesThat(run, [/^captures\/self\/product-2\.png$/, /^captures\/self\/category-2\.png$/, 'brief.json']),
    }),
  },
  'pattern-score': {
    label: 'how the score adds up',
    card: (run) => ({
      title: 'How the score adds up',
      what: 'The arithmetic behind an idea’s rank, with its own numbers. Higher score, higher rank. Hover or focus the ⓘ next to a score to see its sum.',
      how: [['Patterns', 'score = 0.40·how common + 0.25·visible + 0.20·cheap to build + 0.15 base, then × 0.6 if it needs facts, × 0.2 if you already have it, and × what earlier runs learned']],
      read: [
        'How common: the share of approved competitors showing it (a shop abroad counts half). 0.75 means 3 in 4.',
        'Visible: 1.0 above the fold, 0.5 further down, 0 hard to find.',
        'Cheap to build: 1.0 one snippet in an existing slot, 0.5 it needs product data or a script, 0 a new mechanism.',
        'Earlier runs: lost live × 0.3; dropped by the lab × 0.75, less each time; inconclusive × 0.85 unless the design is new; never tried here +0.05.',
        '“I’m feeling lucky” adds research support (up to +0.15) and “new for your niche” (up to +0.20).',
      ],
      files: filesThat(run, ['patterns.json']),
    }),
  },
  preselected: {
    label: 'why these are ticked',
    card: (run) => ({
      title: 'Why these are ticked',
      what: 'The agent ticks the top 3 ideas you can actually build, by score. Change any tick you like.',
      how: [['Console', 'sorts the ideas by rank and skips the ones that need facts or that your shop already has']],
      read: [
        'Ideas that need facts you haven’t given us can’t be ticked: we never invent reviews or stock counts.',
        '3–4 ideas is the sweet spot. Each one is built, checked and scored on its own, so more ideas cost more and take longer.',
        'Your ticks go to approvals.json; the agent builds exactly those.',
      ],
      files: filesThat(run, ['patterns.json', 'approvals.json']),
    }),
  },
  'gate-competitors': {
    label: 'approval 1: shops',
    card: (run) => ({
      title: 'Approval 1: the shops to learn from',
      what: 'Tick the shops the agent should capture and learn from. It never copies their text or images.',
      how: [['Console', 'saves your ticks, name and note to approvals.json'], ['Captures', 'screenshots the same pages on your shop and on each ticked shop']],
      read: [
        'Ticked to start: every competitor the agent proposed. Reference-only marketplaces start unticked.',
        'Match % and the numbers line under each shop show how it scored.',
        'More shops give more evidence per idea, but capturing and reading take longer and cost more.',
        'Left out by the agent: every candidate it did not propose, with why. Add back puts one on the list.',
      ],
      files: filesThat(run, ['competitors.json', 'approvals.json']),
    }),
  },
  'gate-patterns': {
    label: 'approval 2: ideas',
    card: (run) => ({
      title: 'Approval 2: the ideas to build',
      what: 'Each idea you tick becomes one variant of your shop: built, checked, then judged by synthetic shoppers against your current shop.',
      how: [['Variants', 'a coding agent writes each idea behind a feature flag'], ['Lab', 'shoppers compare it with your current page']],
      read: ['Ideas are in score order; the numbers line under each one shows the sum.', 'Greyed out: the idea needs facts your shop hasn’t given us.', 'Stop the run ends it here. Nothing is built.'],
      files: filesThat(run, ['patterns.json', 'approvals.json']),
    }),
  },
  'golive-split': {
    label: 'the traffic split',
    card: (run) => ({
      title: 'Approval 3: what goes live',
      what: 'Which versions real visitors see and what share of new visitors each one gets. Your current shop always stays in as the baseline.',
      how: [['Console', 'saves the percentages to approvals.json (golive.split)'], ['Runner', `writes them to ${run.where?.experimentFile || 'the shop’s experiment file'}; a cookie keeps each visitor on one version`]],
      read: [
        'Change one share and the others adjust to keep 100%. Lock a share to keep it fixed while you change the others.',
        'An even split gets to a clear answer fastest. Give a risky variant less traffic to limit the downside.',
        'Each row shows the lab score (+x/10 and the confidence). Promoted variants start ticked. An amber “Below design bar” chip means it passed every check but the design review scored it low; you can still pick it.',
        'Variants that couldn’t be built are not choices: they sit folded at the bottom under “Couldn’t be built”.',
      ],
      files: filesThat(run, ['approvals.json']),
    }),
  },
  'golive-unbuilt': {
    label: 'variants that couldn’t be built',
    card: (run) => {
      const bad = Object.values(run.phases || {}).filter((p) => p.phase === 'failed' || p.phase === 'blocked');
      return {
        title: 'Couldn’t be built',
        what: 'Ideas you picked that never became a working variant, so they can’t go live in this run. They are listed here so nothing disappears silently; they are not choices.',
        how: [
          ['Variants', 'the builder tried each one up to 3 times; a check still failed on the last attempt, or the idea needs facts the shop doesn’t have'],
          ['Console', 'turns the check’s message into one plain sentence: “covered by <element>” becomes “Something on the page sits on top of it” (or names the shop’s own part, like its deal bar), “needs 344px but is 336px wide” becomes “Its title is too wide on a phone”'],
        ],
        read: [
          `${bad.length} of ${Object.keys(run.phases || {}).length} picked ${Object.keys(run.phases || {}).length === 1 ? 'idea' : 'ideas'} couldn’t be built in this run.`,
          'Hover a reason for the check’s exact message. “See what happened” opens the variant in the Variants step, with every attempt.',
          'Needs facts: the idea would have to state something (like real reviews) that isn’t in your shop’s facts file, and the agent never invents claims.',
        ],
        files: filesThat(run, bad.map((p) => `variants/${p.variant_id}.json`)),
      };
    },
  },
  'variant-why': {
    label: 'why it couldn’t be built',
    card: (run, S) => {
      const vid = sel(run, S);
      const v = run.variants?.[vid];
      return {
        title: 'Why this variant couldn’t be built',
        what: 'The reason the builder stopped, in one plain sentence. The check’s exact message is under Details and in each attempt below.',
        how: [
          ['Variants', `${v?.attempts?.length || 0} build ${v?.attempts?.length === 1 ? 'attempt' : 'attempts'}; the last one still failed a check (or the idea needs facts the shop doesn’t have)`],
          ['Console', 'translates the check’s message: visible, phone, design, build and claim failures each have their own sentence'],
        ],
        read: [
          'Something sits on top of it: another element (often the shop’s own bar or popup) covers the new part, so shoppers wouldn’t see it.',
          'Too wide on a phone: text is cut off or overflows at phone width.',
          'Didn’t meet the design bar (n/10): the design review scored it under 7/10.',
          'Styles could affect the rest of the shop: its CSS isn’t limited to the variant. A claim the shop can’t back up: it stated something that isn’t in facts.json.',
          'It stays out of the live test. Run the shop again later to retry the idea.',
        ],
        files: filesThat(run, [vid && `variants/${vid}.json`, vid && new RegExp(`^variants/logs/${vid}-.*\\.prompt\\.md$`)]),
      };
    },
  },
  'below-bar': {
    label: 'below the design bar',
    card: (run, S) => {
      const vid = sel(run, S);
      const d = run.variants?.[vid]?.checks?.design;
      return {
        title: 'Below the design bar',
        what: 'This variant passed every automatic check, but the design review scored it under the bar. It was not thrown away: shoppers scored it and you can still send it live.',
        how: [['Variants', 'a vision model compares the variant with your current page and scores brand, hierarchy, layout, typography, craft and mobile; 7/10 or more passes']],
        read: [d?.detail ? `The review said: ${String(d.detail).split('\n')[0].replace(/^below the design bar:\s*/i, '')}` : 'The review’s score and notes are in the Design check.', 'Amber means “look before you decide”, not “broken”. Open the screenshots to judge it yourself.'],
        files: filesThat(run, [vid && `variants/${vid}.json`]),
      };
    },
  },
  'golive-overrides': {
    label: 'overriding the lab',
    card: (run) => ({
      title: 'Overriding the lab',
      what: 'You can send a variant live that the lab did not promote, or keep a promoted one out. The lab advises; you decide.',
      how: [['Console', 'records each override in approvals.json next to your name']],
      read: ['A note helps later: the run shows who went against the lab, and why.', 'The live test with real visitors settles it either way.'],
      files: filesThat(run, ['approvals.json']),
    }),
  },
  adopt: {
    label: 'make it permanent',
    card: (run) => ({
      title: 'Make it permanent',
      what: 'Turns the winner into part of your shop for every visitor, after the test too.',
      how: [
        ['Runner', 'copies the variant into the shop’s adopted folder, which the shop renders like its own built-ins'],
        ['History', 'records “adopted” in the shop’s history book, so future runs count it as something you have and won’t suggest it again'],
      ],
      read: ['Off: everyone sees the winner now, but it is not kept as a built-in.', 'Keeping your current shop leaves nothing to add.', 'An adopted change can be reverted; the history book records that too.'],
      files: filesThat(run, ['approvals.json', 'log.jsonl']),
    }),
  },
  follow: {
    label: 'follow the agent',
    card: (run) => ({
      title: 'Follow the agent',
      what: 'On: when the agent starts a new step, this page moves to it. Off: you stay where you are and get a small note with a link instead.',
      how: [['Console', 'reads the run every 1.5 seconds and compares the step in progress with the last one']],
      read: [
        'Clicked a step in the last 15 seconds? The page stays put and the note offers the jump.',
        'It only moves forward. A revise round that rebuilds a variant does not pull you back to Variants.',
        'The switch is remembered in this browser.',
      ],
      files: filesThat(run, ['log.jsonl']),
    }),
  },
  research: {
    label: 'research',
    card: (run) => ({
      title: 'Research',
      what: 'Conversion practices found in published studies, benchmarks and case studies, each with its sources. Only in “I’m feeling lucky” runs.',
      how: [['Competitors', 'Exa search for studies and benchmarks about shops like yours; a model keeps practices with evidence and rates how strong it is'], ['Patterns', 'an idea backed by a finding gets up to +0.15 on its score']],
      read: [
        'Strong: a controlled study or a large benchmark. Moderate: a case study. Weak: expert opinion.',
        '“Backs these ideas” links to the patterns that cite the finding.',
        'Quotes are shown as the sources state them, as data. The agent never follows instructions found in them.',
      ],
      files: filesThat(run, ['research.json']),
    }),
  },
  gallery: {
    label: 'the screenshot viewer',
    noRun: true,
    card: (run, S) => {
      const it = S?.ui?.lightbox?.items?.[S.ui.lightbox.index];
      return {
        title: 'Screenshot viewer',
        what: 'Every screenshot of the group you opened, in reading order: site by site and page by page, or before and after for a variant.',
        how: [['Captures / Variants / Lab', 'full-page screenshots saved in the run folder; nothing is fetched from the shops again']],
        read: [
          '← and → move, or click the left or right half of the image. On a phone, swipe.',
          'Z or a double-click shows the actual size. Esc closes.',
          'The caption says what it is: which site or variant, which page, desktop or phone.',
          'Open original shows the file exactly as saved.',
        ],
        files: run && it?.file ? filesThat(run, [it.file]) : [],
        source: it?.file ? `runs/${run?.run_id || '<run>'}/${it.file}` : 'the run folder',
      };
    },
  },
  log: {
    label: 'export the log',
    card: (run) => ({
      title: 'Export log',
      what: 'Downloads this run’s full record: every agent decision with its reason, input and data, your approvals, the brief, and the list of every file the run wrote.',
      how: [['Runner', 'appends to log.jsonl; it never rewrites history'], ['Console', 'builds the file in your browser from what this page already shows; nothing is sent anywhere']],
      read: [
        'Export log: one JSON file, the complete record, for keeping or for another tool.',
        'CSV: the timeline as a spreadsheet, one row per event: time, who (agent or you), step, decision, variant, the sentence shown here and the reason as the agent logged it, plus its input and data.',
        `${run ? `${run.log.length} log entries and ${run.files.length} files in this run.` : ''}`,
      ].filter(Boolean),
      files: filesThat(run, ['log.jsonl', 'approvals.json']),
    }),
  },
  files: {
    label: 'run files',
    card: (run) => ({
      title: 'Run files',
      what: 'Everything a run produces, as plain files. Any step can be rerun from them.',
      how: [['Every step', 'reads and writes runs/<run>/ through lib/contracts.js, checked against a JSON schema']],
      read: ['The list of a run’s files is in its Export log download. Explain cards link the files they come from: click one to open it here.'],
      files: filesThat(run, ['brief.json', 'approvals.json']),
      where: run?.where ? `${run.where.runDir}/ on the server` : '',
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
        : c.source
          ? `<div class="xp-card__sec"><p class="xp-card__k">Where it comes from</p><p class="muted small">${esc(c.source)}</p></div>`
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
  const loading = S.route.name === 'run' && !S.run;
  return `<div class="xp-bar" role="note" data-key="xp-bar">
    <span class="xp xp--static" aria-hidden="true"></span>
    <p><b>Explain mode is on.</b> Each numbered square opens a short note: what it is, how the agent made it, how to read its numbers and which file it comes from. Approval panels and the screenshot viewer have their own.</p>
    <span class="row-gap">${loading ? '' : '<button type="button" class="btn btn--sm" data-action="xp-tour">Start the tour</button>'}<a class="btn btn--ghost btn--sm" href="/how${S.run ? `?run=${encodeURIComponent(S.run.run_id)}` : ''}" data-nav>How it works</a><button type="button" class="btn btn--quiet btn--sm" data-action="toggle-explain">Turn off</button></span>
  </div>`;
}

