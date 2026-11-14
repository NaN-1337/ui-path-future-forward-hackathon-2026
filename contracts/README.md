# Contracts

Owned by the lead (orchestrator). Workstreams propose changes in their report; they never edit this folder.

Every stage reads and writes files under `runs/<run_id>/`. Validate with `lib/contracts.js` (`validate(name, obj)` / `writeJson(runDir, rel, obj)`).

| File (under runs/<run_id>/) | Schema | Writer | Readers |
| --- | --- | --- | --- |
| brief.json | brief.schema.json | console | discovery, runner |
| competitors.json | competitors.schema.json | discovery | patterns, console |
| captures/<site>/<page>.png + .json | capture.schema.json | discovery | patterns |
| patterns.json (+ patterns/evidence/*.png) | patterns.schema.json | patterns | builder, console |
| variants/<variant_id>.json (+ variants/shots/*.png) | variant.schema.json | builder | lab, runner, console |
| lab/<variant_id>.json, lab/aa.json (+ lab/votes/*.jsonl) | lab-result.schema.json | lab | runner, console |
| approvals.json | approvals.schema.json | console / scripts/approve.js | runner |
| autopilot.json (scheduled runs on autopilot) | — (console-owned: `{ waiting, took_over, last }`) | console | console |
| log.jsonl | log-entry.schema.json | runner (lib/log.js) | console |

Shop-side: `shop/data/experiment.json` (experiment.schema.json), written by runner after go-live approval.
Our own shop is captured as site id `self` under `captures/self/`.

See SHOP.md for the two shop interfaces and the variant folder format.

## Stage module interface

Each stage exports `async function run(runDir, opts)` from `agent/<stage>/index.js` and has a CLI `node agent/<stage>/cli.js <run_id> [...]`.
`opts` always includes `{ offline: boolean, log(entry) }` where `log` appends to log.jsonl through the runner.
Stages never prompt the user and never write approvals.json.

| Stage | Entry | Extra opts |
| --- | --- | --- |
| discovery.discover | `discover(runDir, opts)` → competitors.json | |
| discovery.capture | `capture(runDir, opts)` → captures/ for approved sites + self | |
| patterns | `run(runDir, opts)` → patterns.json | |
| builder | `build(runDir, { patternId, variantId, revision, feedback, ...opts })` → variants/<id>.json | |
| lab | `score(runDir, { variantId, revision, kind: 'ab' }, opts)`; `aa(runDir, opts)` → lab/*.json | |

## Lucky mode ("I'm feeling lucky")
`brief.options.lucky = true` widens discovery beyond the niche:
- **discovery** also proposes up to 3 `kind: "inspiration"` sites (top-performing shops in any vertical/country, chosen on evidence of strong conversion, not traffic alone; each with `evidence[]` sources) and writes **research.json** (research.schema.json): conversion practices found in studies/benchmarks/case studies, each with sources and a strength rating.
- The user approves inspiration sites at the competitors gate like any other site; captures run as usual.
- **patterns** tags each pattern with `origin` (niche / cross_niche / research), `novelty` and supporting `research` finding ids; frequency still counts competitors only; research support and niche novelty raise the score. Research-only patterns may have no screenshot evidence but must cite findings.
- The runner logs a `research` step. Builder and console show the research behind a pattern.

## History book (memory across runs) — history/<shop_id>.jsonl
Every run appends events for its shop through `lib/history.js` (runner only): run_started, patterns_proposed, patterns_selected, variant_built, lab_scored, went_live, live_final (final live numbers at winner time), winner, adopted, reverted. An idea's identity across runs is `pattern_key = <type>@<page>`.
- `summary(shopId)` folds the ledger per pattern_key into an outcome: new · proposed_only · dropped · inconclusive · lost_live · won_live · adopted.
- **patterns** attaches `history` to each pattern and ranks with it: adopted ideas count as things the shop has; ideas that lost live or were dropped twice are pushed down with the reason; inconclusive ones may come back with a new design; never-tried ideas get a small novelty bonus — so runs don't loop over the same ideas.
- **Winner + adopt**: when the winner is a variant and `approvals.winner.adopt` is true (default), the runner copies the variant into the shop's adopted builtins (`<pack>/runtime/adopted/<variant_id>/`, Poteca `shop/data/adopted/`), which the engine renders for everyone like a builtin — the shop's baseline improves run after run. A `reverted` event undoes it.
- The ledger and adopted folders are mirrored to GitHub on branch `history` (one commit per event batch) when PUBLISH_VARIANTS=1.

## Wider discovery and configurable captures
- `brief.options.max_competitors` (1–10, default 5) replaces the fixed cap; `competitors_abroad` (default true) lets same-niche shops from other countries/languages through, tagged `abroad: true` with their `country`.
- `competitors.json.left_out[]`: every candidate not proposed, with `stage` (filtered / rejected / cap), score and why. The console lets the owner add one back (append to `sites`, approved null) before approving.
- `brief.options.capture`: `pages` (subset of home/category/product/cart) and `per_type` {category, product: 1–3}. Extra pages of a type are `captures/<site>/<page>-<n>.png/.json` with `index: n`.
- patterns: an idea seen on several pages of the same type of one site still counts once for that site; abroad competitors count 0.5 in how-common (they're the same niche, different market).

## Capture extras
- `popup` (top-level): a popup captured before it was dismissed — `{ screenshot: '<page>-popup.png', kind, text }`. The patterns stage extracts popup patterns from that image (the main screenshot is clean).
- `debug` (top-level): raw provider/browser error text; the owner sees the short `error`. Older captures may have these under `structure.popup` / `structure.debug`.
- Page finding (agent/discovery/finder.js): fast heuristics first; when they miss, JSON-LD → sitemap/robots.txt → Firecrawl map → a vision-model pick (≤2 calls per page type) → clicking like a person (cart icon, first product card); each candidate gets a cheap page check before a capture is spent; ≤20 s per site. Captures record found_by / confidence / validated.
- Rate limits: a page answering HTTP 429 (or Firecrawl "803" / "too many requests") is recorded `failed`, never cached, and retried by the next run.
- A `found_by: navigation` capture with `method: firecrawl` is a cart-drawer screenshot (viewport size, not full page).
- Capture limits: Firecrawl 30 s per page (request abort 40 s), browser 25 s; sites in parallel (DISCOVERY_CONCURRENCY, default 12), pages within a site sequential at ≥1.1 s; a site is given up after its home fails, 2 failed pages (404s don't count) or 180 s (CAPTURE_SITE_BUDGET_MS).

## Stopping a run — runs/<id>/stop.json
Written only by the console when the owner presses "Stop run": `{ by, at, reason? }`. The runner checks it before every step and between builds: it starts nothing new, ends the run's live test if one is running (everyone sees the current shop), logs `stopped_by_owner` once and exits with state `stopped`. The console also terminates a busy runner process group so a long build doesn't keep going.

## Manual and scheduled runs — brief.trigger
`brief.trigger` is `"manual"` (the owner pressed Start a run now) or `"scheduled"` (the console's scheduler started it from the shop's saved schedule; `brief.schedule` then says which, in words). Briefs without it are manual. Scheduled runs on autopilot get their approvals from the console's standing-rule check (see the autopilot section below); with "Ask me at every step" they stop at the same four approvals as a manual run. Shop profiles, run settings and schedules live outside runs/, in the console's gitignored `state/shops/<shop_id>.json` (SHOPS_STATE_DIR).

## Thresholds for scheduled runs — brief.options.guards
A shop's schedule carries thresholds (state/shops/<id>.json `guards`). **Before** a scheduled run starts the console skips the due time (logged in the shop's trigger list) when: the shop's AI spend this calendar month + one run's estimate would pass `monthly_budget_usd` (default $10); the shop has an unfinished run or a live test; a winner was made permanent less than `cooldown_days` ago (default 7, from history/<shop>.jsonl `adopted`); or the schedule is paused (after 3 consecutive scheduled runs that failed, hit the spending limit or ended `nothing_new`; the owner resumes it). **While** it runs, the brief carries `options.guards { max_spend_usd (default 3), min_idea_score (default 0.5, patterns' 0–1 score), min_new_ideas (default 1) }`: the console calls stopRun(by: "scheduler") once the run's LLM spend passes max_spend_usd, and the runner, right after patterns, ends the run with decision `nothing_new` (step done) when fewer than min_new_ideas buildable ideas score ≥ min_idea_score and are not already adopted / won / lost / dropped in the history book — before the patterns approval, so nothing is approved for the owner. Manual runs carry guards only when the owner ticks "Use these filters for Start a run now too".

## Autopilot for scheduled runs — brief.options.autopilot
Each shop's schedule has **"Run on its own"** (autopilot, ON by default for scheduled runs; the alternative is "Ask me at every step") and, under it, **"Automatically make a clear winner permanent"** (OFF by default). Both are the owner's standing approval, recorded in state/shops/<id>.json `autopilot { enabled, set_by, set_at, max_ideas, auto_adopt_winner, winner_set_by, winner_set_at, min_confidence, min_visitors_per_version, max_live_days }` and copied into each **scheduled** run's `brief.options.autopilot` (manual runs never carry it: they always ask). Stages and the runner never write approvals.json: the **console's scheduler** checks a waiting gate every minute (console/lib/autopilot.js) and, when the gate's rule passes, writes that approval exactly as the owner's panel would (`items`, go-live `split`, winner `adopt`), plus `by: "auto-rule"`, `rule_set_by`, `rule_set_at`, `rule_evidence` and a `comment` that is the timeline line ("Approved automatically by your rule …"). Rules: **competitors** the agent's pre-ticked list when ≥ 2 shops like yours are on it (a repeated ask goes to the owner); **patterns** the top `max_ideas` (3, ≤ 4) buildable ideas scoring ≥ `min_idea_score` that the history book has not settled; **go-live** only variants with every builder check passed (design too), lab `promote`, no trust flags, and only when the A/A fairness check passed: control 50 %, the rest even; none qualifies → `approvals.golive = { approved: false, by: "auto-rule", comment: "Nothing passed the lab: …" }` (the run stops, no live test; it counts toward auto-pause); one live test per shop as before; **winner** only with `auto_adopt_winner`: real visitors only, ≥ `min_confidence` (0.95), ≥ `min_visitors_per_version` (1000) per version, not paused; after `max_live_days` (14) without a clear winner it approves `control` (keep the current shop). A failed check leaves the gate to the owner; the reason is in **runs/<id>/autopilot.json** (console-owned: `{ waiting: {gate, reason, at}, took_over: {by, at} }`). The owner can take over a run (autopilot off for that run) or stop it at any time. `by: "auto-rule"` is refused from the HTTP approve endpoint. Reverting an adoption is not implemented (the history book has a `reverted` event, but nothing un-adopts a variant).
