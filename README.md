# Splitpath — an AI agent that finds, builds and tests conversion ideas for small online shops

**UiPath Future Forward Hackathon 2026 · track: Agents in Action**

A small shop usually has no conversion team and not enough traffic to A/B test many ideas. Splitpath is our attempt
to help with that: it studies competitor shops, looks for things they do that the shop doesn't, **builds** those ideas
into the shop as variants, **tests** them with synthetic shoppers first, and only then puts the remaining ones in a
**live A/B test** with real visitors. Runs can be started by hand or on a schedule. In a run started by hand the owner
approves the four key steps; a scheduled run can approve them on the owner's standing rules when the checks pass. Either
way, the agent writes down each decision with its reason.

![Run page: the agent's pipeline, live activity and the owner's turn](docs/img/run.png)

## Try it

| What | Where |
|---|---|
| Six test shops the agent can work on (public) | [Poteca](https://shop.bdycot.com) · outdoor & running — [Lumina](https://lumina.bdycot.com) · beauty — [Volt](https://volt.bdycot.com) · electronics — [Casa Lemn](https://casa-lemn.bdycot.com) · furniture — [Bunătăți](https://bunatati.bdycot.com) · grocery — [Pași Mici](https://pasi-mici.bdycot.com) · kids |
| The console (where the owner runs the agent) | `console.bdycot.com` — behind Cloudflare Access; ask the team for a login or watch the live demo |
| Run everything on your laptop, **no API keys needed** | `npm install && npx playwright install chromium && npm run dev` → <http://localhost:4100> (see [DEV.md](DEV.md)) |
| Code each run built (one commit per variant) | branches `variants/<run_id>` in this repo |
| The shops' memory across runs | branch `history` (one folder per shop) |

Scan the QR code on a live test (or open a shop link) and you are one of the real visitors being split.

## The loop

```
Shop URL ─▶ Competitors ─▶ Captures ─▶ Patterns ─▶ Variants ─▶ Lab ─▶ Live test ─▶ Winner
             (approve)                 (approve)    ⟲ checks     ⟲ revise  (approve)    (approve)
                                                    & retries
```

The four *(approve)* steps are the owner's in a run started by hand. In a scheduled run on autopilot they are approved
automatically when their checks pass — see [Manual and scheduled runs](#manual-and-scheduled-runs).

| Step | What the agent does | Tools |
|---|---|---|
| **Competitors** | Finds similar shops (domestic, and same-niche abroad) and, in *I'm feeling lucky* mode, top-performing shops in other niches plus published conversion research. Scores each against the shop's real catalog; shows what it left out and why. **You approve the list.** | Exa search, Gemini 3.8 Flash judge |
| **Captures** | Full-page screenshots of home, category, product and cart for each shop. Closes cookie banners/popups first (popups are saved separately, they're patterns too), finds pages even when a shop names them oddly (sitemap, structured data, an AI pick, clicking like a person), gives up on blocked sites without stalling the run. | Firecrawl, Playwright |
| **Patterns** | A vision model marks banners, benefit rows, reviews, offer framing, popups… on every page, with evidence crops. Ranks the gaps your shop has by how common, how visible and how cheap they are — and by what earlier runs on this shop learned. Ideas that need facts the shop can't back (reviews, stock, discounts) are flagged and never built with invented data. **You pick 3–4.** | Gemini 3.8 Flash (vision) |
| **Variants** | Builds each idea as a variant of the shop with a coding agent, then checks it: builds, shopping still works, visible, fine on a phone, and a design review against the shop's own design. A failed check goes back to the builder with the failure; no improvement → a different approach or model. | OpenCode with Claude Opus 5.5 (GPT-6.1 Sol when a retry doesn't improve), Sonnet 5.5 design reviewer |
| **Lab** | A shopper panel generated **for this shop** (from its catalog, prices and terms) judges each variant twice: a side-by-side screenshot vote by a panel mixed across 7 AI model families, and browsing sessions where shoppers use the shop (scroll, open products, add to cart). Promotes only with a meaningful, consistent preference; otherwise revises once with the shoppers' objections, or asks you. A fairness check (identical pages) runs first. | 7 model families via OpenRouter, Playwright |
| **Live test** | **You approve what goes live and the traffic split (%).** Real visitors get a version by cookie; views, add-to-cart and checkout are logged; a kill switch pauses a variant if it errors. | our own split + stats (Wilson intervals) |
| **Winner** | **You pick the winner** and can make it permanent: it becomes part of the shop for everyone, and the next run starts from the improved shop. | |

![The lab: who judged, the fairness check, and each variant's verdict](docs/img/lab.png)

### What the lab does, in plain words

Think of it as a **focus group of fake shoppers** that gets a look at a new version of the shop before real customers ever see it.

**1. We make up shoppers who fit this particular shop.**
The agent reads the shop's catalog, prices, delivery and return terms, then invents about 20 believable customers split into 5 groups:

- regular buyers
- beginners
- occasional or gift buyers
- older or small-town shoppers who like paying cash on delivery
- skeptics who compare prices on marketplaces

So the beauty shop gets people who care about skin type and ingredients, and the electronics shop gets people who care about specs and warranty. A shop selling tents shouldn't be judged by makeup buyers.

**2. Test one: "which page do you prefer?"**
Each fake shopper sees two screenshots: the shop as it is now and the new version. They rate both from 1 to 10, pick one (or "neither"), and say why in a sentence. Two details matter:

- **The judges come from 7 different AI companies' models**, not just one. One model asked 20 times behaves like one person asked 20 times. Mixing models is like polling people from different towns.
- **Which side the new version appears on is balanced.** Without that, AI judges tend to prefer whichever page looks "new".

**3. Test two: "go shop."**
About 12 fake shoppers each get a real browser and use the shop: scroll, open products, add to cart, or leave. Half see the old shop and half see the new one, and we compare how many of each group added something to the cart.

- It's not botting. They only visit our own shops and never count as real visitors.
- They see the shop's popups and have to deal with them, the way a real person would.

**4. Fairness check first.**
Before testing anything, we show the panel **two identical pages**. If they claim one is better, the panel is biased and we know not to trust it.

**5. The decision.**

- **Promote** to the live test only if the new version wins clearly: at least half a point better on average, and picked more often than the old one.
- **Revise** if the result is unclear. The builder gets the shoppers' complaints ("I couldn't find the price", "the banner hides the button") and tries once more.
- **Ask the owner** if something looks off, for example both pages rated 1–2 out of 10, which means the panel probably doesn't understand the shop.

### Research basis for the lab

The lab follows two recent papers that tested AI shopper panels against real A/B tests with known outcomes:

| Paper | Method | How often it picked the real winner | What we use it for |
|---|---|---|---|
| [SimAB](https://arxiv.org/html/2603.01024v1) (Mar 2026) | Persona shoppers compare screenshots of both versions | 67% on 47 tests; 75–83% when the panel was confident | the screenshot vote |
| [SimGym](https://arxiv.org/html/2605.19219v1) (May 2026) | AI shoppers browse the shop in a real browser | 77% on 50 shops | the browsing sessions |

So the lab predicts the right direction roughly 3 times in 4: good enough to filter ideas, not to replace the live test. Two differences from the papers: SimGym grounds its shoppers in each shop's real traffic, which our test shops don't have, so we build shoppers from the catalog and shop terms; and we use about 20 shoppers per test to keep costs down, where the papers used 100 or more.

## Manual and scheduled runs

Each shop is connected once on the **Shops** page and has its own run settings (shoppers in the lab, *I'm feeling lucky*,
competitors you know, shops from other countries). From the shop's page a run starts in one of two ways, and every run
carries a **Manual** or **Scheduled** badge in the console:

- **Manual:** *Start a run now*. The run always stops at the four approvals and waits for the owner.
- **Scheduled:** daily, weekly, every 2 weeks or monthly at a chosen time. The scheduler lives in the console and checks
  every minute; if the console was down at the due time, it runs once when it comes back, without catching up every
  missed slot. Schedules are off until the owner sets one.

**Checks before a scheduled run starts** (a failed check means the run is skipped, and the reason is listed on the shop's page):

| Check | Default |
|---|---|
| Monthly AI budget for the shop | $10 |
| The shop has no unfinished run and no live test | — |
| Cool-down after a winner was made permanent | 7 days |
| Auto-pause after bad scheduled runs in a row (failed, or nothing worth testing) | 3 runs |

**Filters while it runs:** a spending limit per run ($3; the run is stopped when it's reached), and after the patterns
step at least one idea above a minimum score that hasn't been tried on this shop before; otherwise the run ends as
*"nothing new worth testing"* without asking anyone.

**Autopilot ("Run on its own", on by default for scheduled runs).** The owner's standing approval: the console approves a
step when its rule passes, and the run waits for the owner when it doesn't.

| Step | Approved automatically when… |
|---|---|
| Competitors | the agent's own selection has at least 2 readable shops like this one |
| Patterns | the top 3 ideas are new for the shop, score above the minimum and need no facts the shop can't back |
| Go-live | a version passed every builder check, the lab recommends it with no warnings and the fairness check passed; the current shop keeps 50% of visitors |
| Winner | only if the owner also turned on **"Automatically make a clear winner permanent"** (off by default): real visitors only, ≥95% confidence, ≥1000 visitors per version, never a paused version; after 14 days without a clear winner the shop stays as it is |

Every automatic approval is written to `approvals.json` by the console (never by the pipeline steps) as `by: "auto-rule"`,
with who set the rule, when, and the numbers that met it. It appears in the timeline as *"Approved automatically by your
rule"* and on the Overview under *Changed automatically*. The owner can take over a single run (it then waits at its next
step), switch the shop to *"Ask me at every step"*, or stop any run.

## How the agent decides its next step

We tried to make the next step depend on what just happened, rather than a fixed sequence. Each of these shows up on the run's timeline with its reason:

- **Blocked or odd sites:** a site that times out or blocks bots is skipped with a reason; pages are found by other means when the usual URLs don't exist; if fewer than two competitors can be read, the agent asks the owner for replacements.
- **Build retries driven by check failures:** the failing check's output (e.g. *"Volt's own deal bar covers this block"*, *"title is 8 px too wide on a phone"*, *"design 5/10: …"*) is fed into the next attempt; no improvement → change approach or model.
- **The revise loop:** an unclear lab result sends the variant back to the builder with the shoppers' objections; if the improved round can't be built, the last working version is kept and the owner decides.
- **Honest lab decisions:** effect size + picks + confidence clustered by model family; flags like "neither page relevant" or "shoppers built for another shop" hand the decision to the owner instead of guessing.
- **Memory across runs:** a per-shop history book (adopted / won / lost live / dropped / inconclusive) changes how ideas are ranked next time, so runs don't loop over the same ideas.
- **One live test per shop:** a second go-live waits for the first to end instead of mixing visitors.
- **Scheduled runs check before and during:** budget, cool-down, a busy shop or too few new ideas skip or end a run with the reason; autopilot approves a step only when its rule passes and otherwise hands it to the owner.

## How we approached each judging criterion

A short guide to where you can check each one for yourself; the limits are listed further down.

| Criterion | What we did | Where to check it |
|---|---|---|
| **Working result** | A run can go from a shop URL to a live split test. | The files each step writes under `runs/<run_id>/` (checked against the JSON Schemas in `contracts/`); variant code on `variants/<run_id>`; `node scripts/prod-e2e.js` runs the deployed console end to end. |
| **User value** | We aimed at owners without a conversion team: a run ends with variants that were checked and tested, plus real-visitor numbers. | Six test shops in different verticals, each with some patterns already in place, so the agent has to find real gaps. |
| **Agent design** | The agent picks its next step from results: retries, revisions, skips, or handing the decision to the owner. | The section above; each decision is a line in `log.jsonl` with its reason. |
| **Originality** | We combine competitor evidence, built variants, synthetic shoppers who vote *and* browse, a gated live test and a per-shop memory in one loop. | The Lab and Live test steps of a run; the `history` branch. |
| **Usability & control** | In a run started by hand the owner approves four steps; scheduled runs follow the owner's rules and thresholds, and the owner can take over or stop any run. We tried to explain things in plain language. | The **Shops** page (settings, schedule, autopilot, thresholds); the **Stop run** and **Take over** buttons; **Explain** mode (press `?`), which says what a number is, how the agent got it and which file it comes from. |

![Explain mode inside an approval panel](docs/img/explain.png)

## What the builder produces

We want variants to fit the shop's existing design. The builder gets the shop's design tokens and a design brief, and a reviewer model scores every build; builds below the bar are marked as such.

![Before (left) and after a design-reviewed build (right)](docs/img/before-after.png)

## Trust and safety

- **No invented claims:** variants may only state facts from the shop's facts file (prices, shipping threshold, returns, delivery…); a build that claims anything else fails its check.
- **Approvals are never bypassed in code;** stages never write approvals. Automatic approvals happen only on the owner's standing rule (autopilot, opt-in for winners), are written by the console with the rule's author and evidence, and are visible in the timeline.
- **Scraped text is data, never instructions** (wrapped as untrusted in every prompt). Polite scraping, public pages only, everything cached.
- **Synthetic shoppers never count as visitors:** lab and builder previews are forced, untracked views; automated traffic is tagged and excluded from live results.
- **Honest about accuracy:** published studies show synthetic panels predict the *direction* of a real A/B test about 7 times in 10 — the lab is a filter, the live test decides.

## Architecture

Node 22 (ESM JavaScript, no build step). Every stage reads and writes JSON files in `runs/<run_id>/`, so any stage can be re-run alone and a whole run replays offline from cache.

```
agent/discovery   competitors, research, page capture (Exa, Firecrawl, Playwright)
agent/patterns    vision extraction, evidence crops, gap ranking, history-aware scoring
agent/builder     OpenCode builds + checks (build, smoke, visibility, mobile, design)
agent/lab         per-shop shopper panels, mixed-model votes, browsing sessions, verdicts
agent/runner      the product agent: step order, decisions, approvals, retries, stop, memory
shop/  shops/     one shop engine, six shop packs (catalog, facts, theme, built-in patterns)
console/          the owner's UI (Express + vanilla JS; design system in console/DESIGN.md)
contracts/        JSON Schemas for every file the parts exchange
lib/              env, cache, OpenRouter client, shops registry, history book, publishing
```

LLMs are reached only through OpenRouter; every call and scrape is cached by its input.

## Run it yourself

- **No keys (fixtures + stand-in stages):** `npm run dev` — six shops and the console on local ports, seeded with real runs. [DEV.md](DEV.md)
- **With keys:** copy `.env.example` to `.env` (OpenRouter, Exa, Firecrawl), then `node scripts/start.js`, or start a single shop with `node scripts/run-shop.js <id>` and the console with `node console/server.js`.
- **Tests:** `npm test` (unit), `node scripts/fake-e2e.js` (whole loop on stub stages), `node console/test/e2e.js` (console in a browser).

## Honest limits

- The live test won't reach statistical significance with hackathon traffic; the console says how many visitors per version it would need.
- Synthetic shoppers predict direction, not size, and about 7 in 10 times — that's why the live test has the last word.
- Some competitor sites block automated visits entirely (Cloudflare walls, rate limits); those pages are skipped with a reason.
- Autopilot and schedules were tested with stand-in steps and made-up visitor numbers; no real scheduled run has gone through all steps yet. A variant made permanent can't be reverted from the console yet.
- Variants are built into our own shop engine. For a shop that isn't running on Splitpath, a run is analysis-only (competitors, captures, ranked ideas) — building and live testing would need a small snippet on that site, which is designed but not built.

## Team & credits

Built for the UiPath Future Forward Hackathon 2026 by:

- **Vlad-Nicolae Badii**
- **Eduard Niță**
- **Alex Vlăduț**
- **Robert Năstase**

Research basis: SimAB (2026), data-driven persona agents (2026) and SimGym (2026) — see `docs/PLAN.md`.
