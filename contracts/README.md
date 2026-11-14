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
