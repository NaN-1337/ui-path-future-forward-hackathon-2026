# Splitpath — an AI agent that finds, builds and tests conversion ideas for small online shops

**UiPath Future Forward Hackathon 2026 · track: Agents in Action**

A small shop doesn't have a conversion team or the traffic to A/B test many ideas. Splitpath does the work of one:
it studies competitor shops, spots what they do that the shop doesn't, **builds** those ideas into the shop as real
variants, **tests** them with synthetic shoppers first, and only then puts the survivors in a **live A/B test** with
real visitors. The owner stays in control at four approvals, and every decision the agent takes is written down with
its reason.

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

| Step | What the agent does | Tools |
|---|---|---|
| **Competitors** | Finds similar shops (domestic, and same-niche abroad) and, in *I'm feeling lucky* mode, top-performing shops in other niches plus published conversion research. Scores each against the shop's real catalog; shows what it left out and why. **You approve the list.** | Exa search, Gemini 3.8 Flash judge |
| **Captures** | Full-page screenshots of home, category, product and cart for each shop. Closes cookie banners/popups first (popups are saved separately, they're patterns too), finds pages even when a shop names them oddly (sitemap, structured data, an AI pick, clicking like a person), gives up on blocked sites without stalling the run. | Firecrawl, Playwright |
| **Patterns** | A vision model marks banners, benefit rows, reviews, offer framing, popups… on every page, with evidence crops. Ranks the gaps your shop has by how common, how visible and how cheap they are — and by what earlier runs on this shop learned. Ideas that need facts the shop can't back (reviews, stock, discounts) are flagged and never built with invented data. **You pick 3–4.** | Gemini 3.8 Flash (vision) |
| **Variants** | Builds each idea as a variant of the shop with a coding agent, then checks it: builds, shopping still works, visible, fine on a phone, and a design review against the shop's own design. A failed check goes back to the builder with the failure; no improvement → a different approach or model. | OpenCode with Claude Opus 5.5 (Sonnet / GPT-6.1 Sol on retries), Sonnet 5.5 design reviewer |
| **Lab** | A shopper panel generated **for this shop** (from its catalog, prices and terms) judges each variant twice: a side-by-side screenshot vote by a panel mixed across 7 AI model families, and browsing sessions where shoppers actually use the shop (scroll, open products, add to cart). Promotes only with a meaningful, consistent preference; otherwise revises once with the shoppers' objections, or asks you. A fairness check (identical pages) runs first. | 7 model families via OpenRouter, Playwright |
| **Live test** | **You approve what goes live and the traffic split (%).** Real visitors get a version by cookie; views, add-to-cart and checkout are logged; a kill switch pauses a variant if it errors. | our own split + stats (Wilson intervals) |
| **Winner** | **You pick the winner** and can make it permanent: it becomes part of the shop for everyone, and the next run starts from the improved shop. | |

![The lab: who judged, the fairness check, and each variant's verdict](docs/img/lab.png)

## Why it's an agent, not a pipeline (Agent design)

The next step always depends on what just happened — all visible on the run's timeline with the reason:

- **Blocked or odd sites:** a site that times out or blocks bots is skipped with a reason; pages are found by other means when the usual URLs don't exist; if fewer than two competitors can be read, the agent asks the owner for replacements.
- **Build retries driven by check failures:** the failing check's output (e.g. *"Volt's own deal bar covers this block"*, *"title is 8 px too wide on a phone"*, *"design 5/10: …"*) is fed into the next attempt; no improvement → change approach or model.
- **The revise loop:** an unclear lab result sends the variant back to the builder with the shoppers' objections; if the improved round can't be built, the last working version is kept and the owner decides.
- **Honest lab decisions:** effect size + picks + confidence clustered by model family; flags like "neither page relevant" or "shoppers built for another shop" hand the decision to the owner instead of guessing.
- **Memory across runs:** a per-shop history book (adopted / won / lost live / dropped / inconclusive) changes how ideas are ranked next time, so runs don't loop over the same ideas.
- **One live test per shop:** a second go-live waits for the first to end instead of mixing visitors.

## Judging criteria → where to look

| Criterion | Evidence |
|---|---|
| **Working result** | One run goes from shop URL to a live split; every step writes inspectable files under `runs/<run_id>/` (validated against JSON Schemas in `contracts/`); variant code is pushed to `variants/<run_id>`; `node scripts/prod-e2e.js` drives the deployed console end to end. |
| **User value** | Six realistic shops in different verticals, each with patterns it already has; a run ends with tested, on-brand variants and real-visitor numbers, without a conversion team. |
| **Agent design** | See the section above; every decision is a line in `log.jsonl` with its reason. |
| **Originality** | The closed loop from competitor (and cross-niche, research-backed) evidence → built variants → synthetic shoppers who vote *and* browse → gated live test → permanent adoption and memory. |
| **Usability & control** | Four approvals, a **Stop run** button at any step, plain-language explanations, and an **Explain** mode (press `?`) that annotates every number on every screen with what it is, how the agent got it and which file it comes from. |

![Explain mode inside an approval panel](docs/img/explain.png)

## What the builder produces

Variants must look like the shop's own designer made them — the builder gets the shop's design tokens and a design brief, and a reviewer scores every build.

![Before (left) and after a design-reviewed build (right)](docs/img/before-after.png)

## Trust and safety

- **No invented claims:** variants may only state facts from the shop's facts file (prices, shipping threshold, returns, delivery…); a build that claims anything else fails its check.
- **Approvals are never bypassed in code;** stages never write approvals.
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
- Variants are built into our own shop engine. For a shop that isn't running on Splitpath, a run is analysis-only (competitors, captures, ranked ideas) — building and live testing would need a small snippet on that site, which is designed but not built.

## Team & credits

Built for the UiPath Future Forward Hackathon 2026 by:

- **Vlad-Nicolae Badii**
- **Eduard Niță** — console design system (`console/DESIGN.md`)
- **Alex Vlăduț**
- **Robert Năstase**

with Claude Code orchestrating coding agents (Claude, GPT and Gemini models) under the team's direction. Research basis: SimAB (2026), data-driven persona agents (2026) and SimGym (2026) — see `docs/PLAN.md`.
