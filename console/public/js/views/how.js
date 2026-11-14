// "How it works": the agent loop as a diagram with the four approvals, a sentence per step, where things live
// and a short glossary. With a run selected, every step shows that run's real numbers, models and costs.
import { esc } from '../dom.js';
import { headline, statusIcon, ICONS, modelName, money, num, host, variantName, fileUrl } from '../ui.js';
import { runModels, runCounts, DEFAULT_MODELS, xp } from '../explain.js';
import { fairnessOk } from '../labwords.js';
import { dropdown } from '../dropdown.js';
import { runOptions } from './run.js';

const LOOP_SVG = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M12.5 8a4.5 4.5 0 1 1-1.4-3.3M12.5 2.5v3h-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square"/></svg>`;

// The loop, left to right, with the pipeline's names. `gate` = the human approval that comes right after the step.
const STEPS = [
  { key: 'discover', label: 'Competitors', tool: 'Exa search', kind: 'agent', gate: { n: 1, label: 'You pick the shops' } },
  { key: 'capture', label: 'Captures', tool: 'Firecrawl · Playwright', kind: 'agent' },
  { key: 'patterns', label: 'Patterns', tool: 'Gemini vision', kind: 'agent', gate: { n: 2, label: 'You pick the ideas' } },
  { key: 'build', label: 'Variants', tool: 'OpenCode · Claude', kind: 'agent', loop: 'Checks fail? Retry, stronger model' },
  { key: 'lab', label: 'Lab', tool: 'GPT-6 Luna shoppers', kind: 'test', gate: { n: 3, label: 'You approve go-live' } },
  { key: 'live', label: 'Live test', tool: 'Your shop · SQLite', kind: 'test', gate: { n: 4, label: 'You pick the winner' } },
  { key: 'winner', label: 'Winner', tool: 'Everyone sees it', kind: 'people' },
];

function diagram(run) {
  const state = (k) => run?.stages?.find((s) => s.key === k);
  const cells = [];
  let col = 1;
  const cols = [];
  for (const s of STEPS) {
    const st = state(s.key);
    cols.push('minmax(0, 1fr)');
    cells.push(`<div class="loop__node loop__node--${s.kind}${st ? ` is-${st.state}` : ''}" role="listitem" style="--c:${col};--r:2" data-step="${s.key}">
      <span class="loop__name">${st ? statusIcon(st.state, { size: 'xs' }) : ''}${esc(s.label)}</span>
      <span class="loop__tool">${esc(s.tool)}</span>
      ${st?.count ? `<span class="loop__count">${esc(s.key === 'winner' && run.approvals?.winner?.approved ? variantName(run, run.approvals.winner.items[0]) : st.count)}</span>` : ''}
      ${s.loop ? `<span class="loop__inline">${LOOP_SVG}${esc(s.loop)}</span>` : ''}
      ${s.key === 'lab' ? `<span class="loop__inline">${LOOP_SVG}Shoppers split? Revise</span>` : ''}
    </div>`);
    if (s.key === 'build') cells.push(`<div class="loop__retry" aria-hidden="true" style="--c:${col};--r:1"><span class="loop__loop-label">${esc(s.loop)}</span><i class="loop__arc"></i></div>`);
    if (s.key === 'build') cells.push(`<div class="loop__revise" aria-hidden="true" style="--c:${col} / span 2;--r:3"><i class="loop__arc"></i><span class="loop__loop-label">Shoppers split? Revise with their objections</span></div>`);
    col++;
    if (s.gate) {
      const a = run?.approvals?.[['competitors', 'patterns', 'golive', 'winner'][s.gate.n - 1]];
      const waiting = run?.pendingGate === ['competitors', 'patterns', 'golive', 'winner'][s.gate.n - 1];
      cols.push('44px');
      cells.push(`<div class="loop__gate${a?.approved ? ' is-done' : waiting ? ' is-waiting' : ''}" role="listitem" style="--c:${col};--r:2">
        <span class="loop__gate-mark" title="Your approval ${s.gate.n} of 4">${ICONS.person}</span>
        <span class="loop__gate-label"><b>${s.gate.n}</b> ${esc(s.gate.label)}</span>
      </div>`);
      col++;
    }
  }
  return `<div class="loop" style="--cols:${cols.join(' ')}">
    <div class="loop__grid" role="list" aria-label="The agent loop: Competitors, Captures, Patterns, Variants with retries, Lab with revise rounds, Live test, Winner. You approve four times.">${cells.join('')}</div>
    <div class="loop__legend">
      <span><i class="loop__key loop__key--agent"></i>The agent works</span>
      <span><i class="loop__key loop__key--test"></i>Testing with shoppers</span>
      <span><i class="loop__key loop__key--people"></i>You decide</span>
    </div>
  </div>`;
}

// ---------- step by step ----------
const spend = (x) => (x > 0 ? money(x) : null);
function itemName(run, gate, id) {
  if (gate === 'competitors') return run.competitors?.sites?.find((s) => s.id === id)?.name || id;
  if (gate === 'patterns') return run.patterns?.patterns?.find((p) => p.id === id)?.title || id;
  return variantName(run, id);
}
function stepRows(run, S) {
  const m = run ? runModels(run) : { build: [] };
  const k = run ? runCounts(run) : null;
  const cost = run?.cost;
  const st = (key) => run?.stages?.find((s) => s.key === key);
  const sites = run?.competitors?.sites || [];
  const pats = run?.patterns?.patterns || [];
  const ph = Object.values(run?.phases || {});
  const results = Object.values(run?.lab?.results || {});
  const visitors = (S.results?.arms || []).reduce((s, a) => s + (a.visitors || 0), 0);
  const winner = run?.approvals?.winner?.approved ? run.approvals.winner.items[0] : null;
  const filtered = run ? run.log.filter((e) => ['filter_candidates', 'reject_candidates', 'cap_candidates'].includes(e.decision)).length : 0;
  const capStage = st('capture');
  const rows = [
    {
      key: 'discover',
      name: 'Competitors',
      text: `Searches the web for shops that sell what you sell, in your country and language${run?.brief?.options?.competitors_abroad === false ? '' : ' and, unless you turn it off, in other countries too'}, and has a judge model grade each one against your catalog: how much of your range it sells, its price level, what kind of shop it is and how big. Language and country are read from the page, not the domain ending. Local shops and shops abroad are ranked in two separate pools: a local shop’s match is 60% that relevance, 25% how often and how high searches found it and 15% a domain from your country; a shop abroad is 75% relevance and 25% search, never marked down for language or domain. Ties are broken by range, then searches, never at random. Local shops fill the list first; shops abroad take at most about 40% of the places. Everything it leaves out is listed with why, and you can add a site back.`,
      tools: ['Exa search', 'Exa find-similar', `Judge: ${modelName(m.judge || DEFAULT_MODELS.judge)}`],
      nums: run && sites.length ? [k.searches + k.similar ? `${k.searches + k.similar} Exa calls` : null, `${sites.length} shops proposed`, sites.some((x) => x.abroad) ? `${sites.filter((x) => x.abroad).length} abroad` : null, run.competitors?.left_out ? `${run.competitors.left_out.length} left out, with why` : filtered ? 'filtered list kept in the log' : null, spend(cost.discovery)] : null,
      files: ['competitors.json'],
    },
    { gate: 'competitors', n: 1, text: 'You pick which shops it learns from.' },
    {
      key: 'capture',
      name: 'Captures',
      text: 'Opens the pages you picked when the run started (by default home, category, product and cart, one each; up to three category or product pages per shop) on your shop and each approved competitor, and saves a full-page screenshot plus the page structure. All shops are captured at the same time; the pages of one shop go one after another, a little over a second apart. Each page gets up to 30 seconds with Firecrawl, or 25 seconds in the local browser it falls back to. A shop is given up when its home page fails, after 2 failed pages (a missing page doesn’t count) or after 3 minutes, with a short reason. A product page only counts when it shows real product signals (a price, an add-to-cart button or product data), and links that would change something on the site (add to cart, wishlist) are never followed. Cookie banners, popups, chat bubbles and open menus are closed before each screenshot; a popup that was open is saved first as its own screenshot (“Home · popup”), so the patterns step still learns from it.',
      tools: ['Firecrawl', 'Playwright (headless Chrome)'],
      nums: run && capStage?.count ? [capStage.count, capStage.note || null, Object.entries(k.methods).map(([a, b]) => `${a} ${b}`).join(', ') || null] : null,
      files: ['captures/<site>/<page>.png', 'captures/<site>/<page>.json', 'captures/<site>/<page>-<n>.png', 'captures/<site>/<page>-popup.png'],
    },
    {
      key: 'patterns',
      name: 'Patterns',
      text: 'A vision model looks at every screenshot, marks conversion patterns from a fixed list (banners, popups, social proof, offer framing and more) and ranks the ones your shop doesn’t have. Score = 0.40·how common + 0.25·visible + 0.20·cheap to build + 0.15, then × 0.6 when it needs facts you haven’t given, × 0.2 when you already have it, and × what earlier runs on your shop learned (lost live × 0.3, dropped × 0.75, never tried +0.05). Every idea shows that sum with its own numbers, and the approval starts with the top 3 buildable ideas ticked.',
      tools: [`Vision: ${modelName(m.vision || DEFAULT_MODELS.vision)}`],
      nums: run && pats.length ? [`${pats.length} ideas`, `${pats.filter((p) => p.needs_facts).length} need facts`, spend(cost.patterns)] : null,
      files: ['patterns.json', 'patterns/evidence/*.png'],
    },
    { gate: 'patterns', n: 2, text: 'You pick 3–4 ideas to build.' },
    {
      key: 'build',
      name: 'Variants',
      loop: 'retry',
      text: 'A coding agent writes each idea as a small add-on to your shop behind a feature flag. Four checks must pass: build, shopping, visible and phone, and a design review scores how well it fits your shop. A failure goes back to the coding agent as feedback, on a stronger model when needed. A variant still failing after its last attempt stays out of the test; the console says why in plain words (“Its title is too wide on a phone”). One that passes everything but scores below the design bar still goes to the lab, marked “Below design bar”, and you decide at go-live.',
      tools: ['OpenCode', ...(m.build.length ? m.build.map(modelName) : [modelName(DEFAULT_MODELS.build), `${modelName(DEFAULT_MODELS.escalate)} on escalation`]), 'Playwright checks'],
      nums: run && ph.length ? [`${ph.filter((p) => ['voting', 'scored'].includes(p.phase)).length} of ${ph.length} verified`, `${k.attempts} attempts`, `${k.retries} retries`, `${k.escalations} escalations`, spend(cost.build)] : null,
      files: ['variants/<variant>.json', `${run?.where?.variantsDir || 'shop/variants'}/<variant>/`],
    },
    {
      key: 'lab',
      name: 'Lab',
      loop: 'revise',
      text: 'A panel of made-up shoppers built for your shop (customer groups from your brief and catalog, reused while those stay the same) judges each variant in two ways. In the screenshot vote, every shopper sees your current page next to the new version, rates both from 1 to 10 and picks one. In browsing, a few shoppers click through one version as if shopping, and we count who adds to cart. Together they give one verdict in words: Clear win, Leaning better, Unclear, Leaning worse or Clear loss. First comes a fairness check: the same page twice, where a fair panel sees no difference. A clear win that shoppers also rate at least +0.5 out of 10 higher is recommended for the live test; a clear loss is left out; anything unclear is improved once with the shoppers’ objections, then it is your call. If that improved round can’t be built, the earlier round is kept and you decide at go-live. Answers from one AI model count as one opinion, not many. Synthetic shoppers get the direction right about 7 times in 10: the live test decides.',
      tools: [`Shoppers: ${modelName(m.lab || DEFAULT_MODELS.lab)}${(run?.lab?.results && Object.values(run.lab.results).some((r) => (r.models || []).length > 1)) ? ' and other model families' : ''}`, `${run?.brief?.options?.persona_count || 20} personas`],
      nums: run && (run.lab?.aa || results.length) ? [run.lab.aa ? (fairnessOk(run.lab.aa) === false ? 'fairness: panel leans a bit' : 'fairness: panel is fair') : null, `${results.length} scored`, `${results.filter((r) => r.decision === 'promote').length} promoted`, `${k.revises} revise ${k.revises === 1 ? 'round' : 'rounds'}`, `${num(k.votes)} votes`, spend(cost.lab)] : null,
      files: ['lab/personas/pool.json', 'lab/aa.json', 'lab/<variant>.json', 'lab/votes/*.jsonl', 'lab/browse/*.jsonl'],
    },
    { gate: 'golive', n: 3, text: 'You choose what goes live and how to split the traffic.' },
    {
      key: 'live',
      name: 'Live test',
      text: 'Real visitors are split across the versions you approved; a cookie keeps each one on the same version. The shop logs every page view and add to cart.',
      tools: ['Your shop', 'SQLite events', 'Kill switch'],
      nums: run?.approvals?.golive?.approved ? [`${Object.keys(run.approvals.golive.split || {}).length} versions`, S.results ? `${num(visitors)} visitors` : null] : null,
      files: [run?.where?.eventsDb || 'shop/data/events.sqlite', run?.where?.experimentFile || 'shop/data/experiment.json'],
    },
    { gate: 'winner', n: 4, text: 'You pick the winner and end the test.' },
    {
      key: 'winner',
      name: 'Winner',
      text: 'Every visitor now sees the version you picked. Turn on “Make it permanent” and it becomes part of your shop; future runs know it’s there. The run’s files stay, so you can inspect every decision later.',
      tools: [],
      nums: winner ? [`${variantName(run, winner)} won`, cost.total > 0 ? `total LLM spend ${money(cost.total)}` : null] : null,
      files: ['approvals.json', 'log.jsonl'],
    },
  ];
  return `<ol class="howsteps">${rows
    .map((r) => {
      if (r.gate) {
        const a = run?.approvals?.[r.gate];
        return `<li class="howstep howstep--gate"><span class="howstep__mark">${ICONS.person}</span><div><p class="howstep__name">Your approval ${r.n} of 4</p><p>${esc(r.text)}${
          a ? ` <span class="muted">${a.approved ? `Done by ${esc(a.by)}${a.items?.length ? `: ${esc(a.items.map((id) => itemName(run, r.gate, id)).join(', '))}` : ''}.` : `Stopped by ${esc(a.by)}.`}</span>` : run?.pendingGate === r.gate ? ' <b class="howstep__now">Waiting for you now.</b>' : ''
        }</p></div></li>`;
      }
      const s = st(r.key);
      return `<li class="howstep" data-step="${r.key}">
        <span class="howstep__mark howstep__mark--${r.key === 'winner' ? 'people' : ['lab', 'live'].includes(r.key) ? 'test' : 'agent'}">${s ? statusIcon(s.state, { size: 'sm', label: false }) : ''}</span>
        <div>
          <p class="howstep__name">${esc(r.name)}${r.loop ? `<span class="tag tag--agent">${LOOP_SVG}${r.loop === 'retry' ? 'retries itself' : 'revise loop'}</span>` : ''}</p>
          <p>${esc(r.text)}</p>
          ${r.tools.length ? `<p class="howstep__tools">${r.tools.map((t) => `<span class="chip chip--neutral">${esc(t)}</span>`).join('')}</p>` : ''}
          ${r.nums ? `<p class="howstep__nums"><span class="howstep__k">This run</span>${r.nums.filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}</p>` : ''}
          <p class="howstep__files">${r.files.map((f) => `<code>${esc(f)}</code>`).join(' ')}</p>
        </div>
      </li>`;
    })
    .join('')}</ol>`;
}

// ---------- where things live ----------
function branchUrl(run) {
  const u = Object.values(run?.publish?.variants || {}).find((v) => v?.ok && typeof v.url === 'string')?.url;
  const m = u && u.match(/^(https:\/\/github\.com\/[^/]+\/[^/]+\/tree\/)(.+?)\/(?:shop|shops)\//);
  return m ? m[1] + m[2] : null;
}
function where(run) {
  const w = run?.where;
  const runDir = w?.runDir || 'runs/<run_id>';
  const tree = branchUrl(run);
  const published = Object.values(run?.publish?.variants || {}).filter((v) => v?.ok).length;
  return `<div class="where">
    <div class="where__col">
      <h3 class="h4">${ICONS.file}Run files${xp('files')}</h3>
      <p><code>${esc(runDir)}/</code> on the server.</p>
      <p class="muted small">Every step reads and writes here: brief, competitors, captures, patterns, variants, lab results, your approvals and the log. That is why any step can be rerun from what is on disk.</p>
      ${run ? `<p class="muted small">${num(run.files.length)} files. <a class="link" href="/runs/${encodeURIComponent(run.run_id)}" data-nav>Open the run</a> and use Export log in its Agent activity column to download the full log and the file list.</p>` : ''}
    </div>
    <div class="where__col">
      <h3 class="h4">${ICONS.agent}Variant code</h3>
      <p><code>${esc(w?.variantsDir || 'shop/variants')}/&lt;variant&gt;/</code> in the shop, which reads it on every page view.</p>
      <p class="muted small">Each verified build is also pushed to GitHub on branch <code>${esc(w?.branch || 'variants/<run_id>')}</code>, one commit per variant and round.</p>
      ${tree ? `<a class="link" href="${esc(tree)}" target="_blank" rel="noopener noreferrer">Open the branch on GitHub${ICONS.external}</a><span class="muted small"> ${published} ${published === 1 ? 'commit' : 'commits'}</span>` : run ? '<p class="muted small">Nothing from this run is on GitHub yet.</p>' : ''}
    </div>
    <div class="where__col">
      <h3 class="h4">${ICONS.activity}Live events</h3>
      <p><code>${esc(w?.eventsDb || 'shop/data/events.sqlite')}</code>, the shop’s SQLite database.</p>
      <p class="muted small">One row per page view, add to cart and checkout, tagged with the visitor and the version they saw. The live split itself is <code>${esc(w?.experimentFile || 'shop/data/experiment.json')}</code>.</p>
      ${run ? `<a class="link" href="${esc((run.publicShopUrl || '').replace(/\/$/, ''))}/dashboard" target="_blank" rel="noopener noreferrer">Shop dashboard${ICONS.external}</a>` : ''}
    </div>
  </div>`;
}

// Before the loop: where a run comes from (the Shops page and a shop's own page).
const BEFORE = [
  ['1. Add a shop', 'Shops is your catalogue of shop cards. Add a shop opens a drawer with three sources: a shop on this server not in the catalogue yet (the whole loop), any website by its address, or a project from your hosting (Vercel, when it is switched on). Then about the shop, then a check. Sites not on this server stay analysis only: no building or live tests without the Splitpath snippet.'],
  ['2. Run settings', 'Each shop keeps four choices for all its runs: shoppers in the lab, I’m feeling lucky, competitors you know and shops from other countries. The agent picks the rest: up to 5 competitors and one home, category, product and cart page per shop.'],
  ['3. Start a run now', 'One run by hand, with the saved settings. It is marked Manual.'],
  ['4. Automatic runs', 'A schedule per shop: every day, week, 2 weeks or month, at a time of day on the server’s clock. The console checks every minute and starts the run, marked Scheduled. It skips a time while the shop’s previous run is unfinished, and runs once on start-up if it was off at a due time.'],
  ['5. Thresholds', 'Each schedule checks before a run starts (a monthly AI budget, a cool-down after a winner, no unfinished run) and filters while it runs (a spending limit per run, and enough new ideas at a minimum score after the patterns step, or it ends as “nothing new worth testing”). After 3 bad scheduled runs in a row the schedule pauses until you resume it.'],
  ['6. Run on its own (autopilot)', 'On by default for scheduled runs (“Ask me at every step” turns it off). Your standing approval: the console approves each step when its rule passes — the agent’s own shop selection (at least 2 shops like yours), the top 3 new ideas at the minimum score, and for go-live only versions that passed every check and the lab recommends, with your shop at 50% — and writes it as by “auto-rule” with who set the rule and the numbers. A failed check makes the run wait for you at that step, with the reason. Take over or stop any run at any time.'],
  ['7. Make a clear winner permanent', 'Off by default, under autopilot. Only with it on is the winner automatic: real visitors only, 95% sure, 1000 visitors per version, never a paused version; after 14 days without a clear winner your shop stays as it is. Off: the run waits for you even with a clear winner. With little traffic it rarely triggers, on purpose. Reverting is not available yet.'],
  ['Your approvals stay', 'Runs you start by hand always stop at the four approvals. Scheduled runs on autopilot approve a step only when its check passes; everything automatic is in the timeline and under “Changed automatically”. The shop page shows what a run usually costs.'],
];

const GLOSSARY = [
  ['Manual run', 'A run you started with Start a run now on a shop’s page (and every run from before schedules existed).'],
  ['Scheduled run', 'A run the shop’s schedule started on its own. On autopilot (the default) it approves each step whose checks pass; otherwise it waits for you.'],
  ['Approved automatically', 'A step autopilot approved for you on your standing rule (by “auto-rule”), with the numbers that met the rule.'],
  ['Nothing new worth testing', 'A scheduled run that ended after the patterns step because too few ideas were both strong enough and new for the shop. You were not asked to pick ideas.'],
  ['Control', 'Your shop as it is today. Every test compares against it, so you always know what “better” means.'],
  ['Variant', 'Your shop with one change, built from one idea. It lives behind a feature flag, so control is never touched.'],
  ['Arm', 'One version in the live test, control included. Each visitor is put in one arm and stays there.'],
  ['Fairness check (A/A)', 'Shoppers see the same page twice. A fair panel sees no difference; a few seeing one means small results may be noise.'],
  ['Rated higher', 'How many points out of 10 shoppers rated the new version above your shop, on average. At least +0.5 is needed to recommend it.'],
  ['Screenshot vote and browsing', 'The two ways the lab asks shoppers: pick between two screenshots, or click through one version as if shopping.'],
  ['Lab verdict', 'Clear win, Leaning better, Unclear, Leaning worse or Clear loss: the screenshot vote and browsing together. “How sure” says how far it is from a coin toss; answers are grouped by AI model family, so many answers from one model count as one opinion. Not the chance to win the live test.'],
  ['Shopper panel', 'The synthetic shoppers built for one shop, in groups of customer types. Every variant of a run is judged by the same panel.'],
  ['Confidence interval', 'The range the true rate likely sits in (95% sure). With few visitors it is wide; it narrows as visitors arrive.'],
  ['Add-to-cart rate', 'Visitors who put at least one item in the cart, divided by all visitors of that version. The number the live test compares.'],
  ['Revise', 'When shoppers are split, the agent rebuilds the variant with their objections as the brief and tests it again, once.'],
  ['Needs facts', 'An idea that would need numbers your shop hasn’t given us, like reviews or stock. We don’t build it with made-up data.'],
];

export function renderHow(S) {
  const run = S.run && (!S.route.runId || S.run.run_id === S.route.runId) ? S.run : null;
  const runs = S.runs || [];
  return `<section class="page page--how">
    <header class="page__head page__head--row">
      <div>
        ${headline('How it works.')}
        <p class="lede">Splitpath is an agent that runs an A/B test for your shop. It does the research, the building and the testing, and checks with you at the four points that matter.</p>
      </div>
      ${
        runs.length
          ? `<div class="how__run">
              ${run ? statusIcon(run.status === 'error' ? 'failed' : run.status === 'waiting' ? 'waiting' : run.status, { size: 'sm' }) : ''}
              <span id="how-run-l">${run ? `Real numbers from <a class="link" href="/runs/${encodeURIComponent(run.run_id)}" data-nav>${esc(host(run.brief.shop_url))}</a>` : 'Fill this page with the numbers of'}</span>
              ${dropdown({ id: 'how-run', label: 'Run whose numbers this page shows', labelledby: 'how-run-l', value: run?.run_id || '', size: 'sm', attrs: 'data-action="switch-run"', options: runOptions(runs, { none: run ? null : 'Choose a run' }) })}
            </div>`
          : ''
      }
    </header>
    <section class="card how-loop" aria-labelledby="how-loop-title">
      <div class="card__head"><h2 class="h3" id="how-loop-title">The loop${xp('how-page')}</h2><span class="muted small">Teal loops are the agent changing its plan from a result.</span></div>
      ${diagram(run)}
    </section>
    <div class="how-cols block">
      <section aria-labelledby="how-steps-title">
        <h2 class="h2" id="how-steps-title">Step by step</h2>
        ${stepRows(run, S)}
      </section>
      <aside class="how-side">
        <section class="card" aria-labelledby="how-shops-title">
          <div class="card__head"><h2 class="h3" id="how-shops-title">${ICONS.shop}Shops, settings and schedules${xp('how-shops')}</h2></div>
          <dl class="gloss">${BEFORE.map(([t, d]) => `<div><dt>${esc(t)}</dt><dd>${esc(d)}</dd></div>`).join('')}</dl>
        </section>
        <section class="card" aria-labelledby="how-where-title">
          <div class="card__head"><h2 class="h3" id="how-where-title">Where things live</h2></div>
          ${where(run)}
        </section>
        <section class="card" aria-labelledby="how-gloss-title">
          <div class="card__head"><h2 class="h3" id="how-gloss-title">Words we use</h2></div>
          <dl class="gloss">${GLOSSARY.map(([t, d]) => `<div><dt>${esc(t)}</dt><dd>${esc(d)}</dd></div>`).join('')}</dl>
        </section>
      </aside>
    </div>
  </section>`;
}

export { fileUrl };
