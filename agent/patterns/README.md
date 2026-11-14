# patterns stage

`run(runDir, opts)` → `patterns.json` + `patterns/evidence/*.png` (schema: contracts/patterns.schema.json).
CLI: `node agent/patterns/cli.js <run_id> [--offline] [--model <openrouter id>]`.
Checks (run directly, not via `node --test`; paid calls are cached, `OFFLINE=1` replays with zero network):
- `node --test agent/patterns/test/unit.test.js` — pure functions: tiling, boxes, needs_facts, formula, origin/novelty/research, history (synthetic ledger in a temp `HISTORY_DIR`).
- `node agent/patterns/test/patterns-check.js` — lucky off: fixtures → run `patterns-check`, ranked table, model comparison, fingerprint.
  Optional `ABROAD=outdoorshop` (mark fixture sites abroad) and `EXTRA_PAGES=4camping/product-2=sportano/product,self/product-2=4camping/product`
  (extra captures copied from fixture pages) exercise the wider-discovery inputs; unset = the default run and its fingerprint.
  `SELF_PACK=lumina` swaps our own captures for the Lumina fixture (clean pages + popup screenshots) and `COMPETITOR_POPUP=sportano` gives that
  competitor's home page a popup screenshot: the popup must then appear as `popup` evidence. Without popup files the fingerprint is unchanged.
- `node agent/patterns/test/lucky-check.js` — lucky on: same fixtures + one inspiration site (`fixtures/inspiration/captures/glossier`) +
  `fixtures/inspiration/research.json` (a hand-written **test fixture**, fictitious example.org sources). `WITH_HISTORY=1` adds a synthetic history book.
- `node agent/patterns/test/real-run-check.js <run dir>` — any real run (e.g. lucky-mode discovery output), copied read-only into a temp RUNS_DIR.
- `node agent/patterns/test/self-audit-check.js [pack …]` — starts shop packs on 436x ports, captures `self`, checks every builtin is seen
  by the self-audit and that needs_facts follows the pack's facts.json.

## Pipeline
1. **Inputs**: `captures/<site>/<page>.{png,json}` and the extra pages of a type, `<page>-2`, `<page>-3` (`brief.options.capture.per_type`),
   for approved competitors (`approvals.json` competitors.items, falling back to `competitors.json` approved=true) and `self`.
   Every capture is extracted; its page *type* is the `<page>` part. Pages with status `blocked`/`failed`, or a missing/empty PNG,
   are skipped (returned in `summary.skipped` as `product-2` etc. and logged as `skip_page`). Sites with `abroad: true` in competitors.json
   (same niche, other country) are extracted like competitors and count half in `frequency` (see Ranking).
   **Popups**: discovery closes newsletter/discount modals before the page screenshot (so the screenshot is clean) and keeps the modal as
   `<page>-popup.png`, described by the capture json's top-level `popup` `{ screenshot, kind, text }` (older captures: `structure.popup`).
   Each such popup is extracted as one more image of the *same page type* (label `home-popup`, a viewport-size single tile; the prompt says a popup
   is open and only `popup` instances are kept, the page behind it is read from the clean screenshot). So a competitor's discount modal still
   counts as a `popup` pattern with a crop from the popup image (evidence note: "seen in the popup shown over the page"), and our own shop's
   popup (Lumina's newsletter builtin) is found by the self-audit the same way (`self_audit.present_types`, `we_have`). No popup file = nothing changes.
2. **Tiling** (`image.js`): full-page PNGs are cut into 1366×1400 tiles with 200 px overlap, at most 6 tiles
   (`PATTERNS_TILE_H`, `PATTERNS_MAX_TILES`). Tiles are cut with Playwright from a local page (no network).
3. **Extraction** (`extract.js`, `prompt.js`): one vision call per tile via `lib/openrouter.js chat()`, strict JSON schema,
   temperature 0. The model returns `type` (fixed list), a box normalized 0–1000 (`ymin,xmin,ymax,xmax`), a one-line
   description in its own words, `claims` (what facts the element asserts) and confidence. Page text from the capture
   `.json` goes in wrapped with `untrusted()`. Boxes are mapped back to page pixels; boxes > 70 % of a tile (except
   popup/takeover) and confidence < 0.85 (`PATTERNS_MIN_CONF`) are dropped; same-type boxes seen in two overlapping tiles are merged.
   Each tile result is cached under `.cache/patterns-extract/` keyed by (screenshot sha256, tile rect, model, prompt version),
   on top of the `openrouter` cache, so offline replay needs no image re-encoding and no network.
4. **Evidence crops**: bbox + 12 px margin → `patterns/evidence/<type>-<site>-<page or page-n>[-n].png` (e.g. `benefits-4camping-product-2.png`). Crops smaller than 24×16 or
   with luma std-dev < 5 (blank) are rejected (`summary.rejected_crops`). Up to 4 evidence crops per pattern, max 1 per site.
5. **Self audit**: same extractor on `self` → `self_audit.present_types`.
6. **Merge & rank** (`rank.js`): one pattern per (type, page) across sites.
7. **Lucky mode** (`brief.options.lucky === true` only): approved `kind: "inspiration"` sites are extracted like competitors (their
   evidence crops come after competitor crops) and `research.json` findings are matched. Without lucky, inspiration sites and any
   (stale) research.json are ignored and patterns.json has no origin/novelty/research fields.
8. **History book** (`lib/history.js`, read only — the runner writes it): the run's shop is `shopForBrief(brief).id`; the ledger is
   folded per `type@page` excluding this run, attached to every pattern as `history` and folded into the score.

## Ranking
```
score = (0.40·frequency + 0.25·(visibility−1)/2 + 0.20·(3−build_cost)/2 + 0.15
         + 0.20·cross + 0.15·support + hist_bonus)
        × (we_have ? 0.2 : 1) × (needs_facts ? 0.6 : 1) × hist_factor
```
- `frequency` = Σ weight(competitor sites showing the type on that page type) ÷ Σ weight(all competitor sites), rounded to 3 decimals.
  Competitor sites are approved sites of kind `competitor` with ≥1 analysed page; weight **1**, or **0.5 for `abroad: true`** sites
  (numerator and denominator alike). Examples with 2 home + 2 abroad sites: an idea on both abroad sites only = 1/3, on one home site only = 1/3,
  on everything = 1; so a pattern common abroad but absent at home still surfaces, at half the pull. A site counts **once** for a
  pattern however many of its pages of that type (`product`, `product-2`, …) show it; evidence may come from any of them (one crop per
  site, home-market sites before abroad, competitors before inspiration). With one page per type and no abroad site this is the plain
  share `n/N`, and the ranking is byte-identical to before. Reference and inspiration sites still give evidence but never count.
- `we_have`: any of our pages of that page type (`product`, `product-2`, …) shows the type; for global types (banner, popup, takeover), or when self has no capture of that page, on any page.
  Also true when the history book says the idea was **adopted**.
- `visibility`: 3 if the topmost instance starts above the fold (y < 900), 2 if y < 1800, else 1; popup/takeover are always 3.
  Research-only patterns (nothing observed): banner/popup/takeover/carousel 3, others 2.
- `build_cost` by type in our slot system: banner, benefits = 1; catalogue_highlight, offer_framing, carousel, popup, proof = 2; rewards, takeover = 3.
- Patterns we already have keep 20 % of their score (max 0.2, below any buildable gap); patterns our facts cannot back keep 60 % (shown, flagged, ranked lower).

### Lucky mode terms (0 when lucky is off, so the ranking is exactly the pre-lucky one)
- `origin`: `niche` if any competitor shows it (or only reference sites do); `cross_niche` if only inspiration sites show it; `research`
  if it comes only from a research finding whose (pattern_type, page) no captured site shows. Research-only patterns have `evidence: []`
  and `research: [ids]`; their description says what WE would build with our facts; needs_facts comes from keywords in the finding's
  practice (reviews, countdown, stock, loyalty …).
- `novelty` = 1 − frequency (1 = no competitor has it). Informational for niche patterns (frequency already rewards common ones).
- `cross` = novelty × (0.5 + 0.5 · share of analysed inspiration sites showing it), **cross_niche only**. A cross-niche pattern
  (cross ≈ 1) sits about where a niche pattern shown by half the competitors would.
- `support` = min(1, best strength weight + 0.1 · further matching findings), weights strong 1 · moderate 0.6 · weak 0.3.
  A finding matches a pattern when `pattern_type` = type and `pages` contains the page (empty pages → the type's default page).
- Guard: a research-only pattern whose best finding is not `strong` is capped at (lowest score of any pattern with screenshot evidence − 0.001),
  so weak/moderate research never outranks something seen on a real shop. Strong research-only patterns use the formula uncapped.
- Text: cross_niche and research descriptions start with one phrase on what is new for the niche (e.g. "Seen on leading beauty brands;
  none of your competitors do it."). The writer gets each inspiration site's discovery `reason` (untrusted) to name the kind of shop; a
  deterministic phrase is prepended when the text lacks it. Inspiration site names/ids/domains are banned like competitor names.

### History book terms
| outcome (earlier runs) | effect |
| --- | --- |
| `adopted` | `we_have = true` (part of the shop now: ×0.2, ranks with the things we have) |
| `lost_live` | `hist_factor` 0.3 |
| `dropped` (lab) | `hist_factor` max(0.25, 1 − 0.25 · times_tested): 0.75, 0.5, 0.25 … |
| `inconclusive` | `hist_factor` 0.85, or 1 when this run's title is materially different from every earlier title (shares < 50 % of the smaller title's content words; the ledger keeps titles). The writer is asked for a clearly different design. |
| `won_live` (not adopted), `proposed_only` | none |
| `new` | `hist_bonus` +0.05 — only when the shop has earlier events (with an empty ledger every idea is new, so no bonus) |

`patterns[].history` = { key, times_proposed, times_tested, best_probability, last_decision, live_rate_lift, outcome, last_run, note } on
every pattern (outcome `new` when the key never appeared). An empty ledger changes no score.

## needs_facts
Each instance carries `claims`. Claims our shop can back come from `shop/data/facts.json`, or the run's shop pack facts via `FACTS_FILE`
(the runner sets it from `lib/shops.js`). Shop-pack keys: `reviews`/`store_rating` → ratings, `stock`, `discounts` (+ `ends_at` → countdowns),
`newsletter` → coupon/discount-for-email, `loyalty`, `warranty_months`, `free_returns`.
free_shipping (free_shipping_threshold), returns (return_days), delivery_time (delivery_days), payment_methods, contact_support,
plus reviews/stock/discounts/coupons/loyalty/warranty only if facts.json grows such keys. Without facts.json only shipping
threshold, returns, delivery and payment are backable. A pattern `needs_facts` when no observed instance could be rebuilt from
backable facts (an instance mixing backable and unbackable claims counts as buildable from its backable part); proof always
needs reviews/store rating and rewards a loyalty programme. `facts_note` says which competitor claims we cannot back.

## Titles and descriptions
One cached text call (`MODELS.text`) writes title + description per pattern from our facts only; competitor observations are
passed as untrusted model summaries. The shop is described from `brief.country`/`brief.category`. Lucky and history hints are added
to the prompt only when present, so lucky-off/no-history prompts and their cache keys are unchanged. A failed call falls back to
templates and is reported in `summary.text_error`. When a pattern was seen on an abroad shop the writer prompt adds a rule (and `seen_in`): describe what *we* would build for our market,
in our own words, no foreign country/language/currency/brand names (prompt unchanged without abroad sites; abroad evidence notes end with "; shop abroad").
Output naming a competitor (id, name, domain stem) or containing a number not in
facts.json is replaced by a template (`summary.text_sources`).

## Model choice (2026-11-13)
Hand-labelled boxes (`test/fixtures/truth.json`, 13 elements on 3 real pages), same prompt and tiles, temperature 0:

| model | recall (IoU ≥ 0.3, right type) | mean IoU | instances | cost for the 8 tiles |
| --- | --- | --- | --- | --- |
| google/gemini-3.8-flash (**default**) | 12/13 | 0.847 | 21 | $0.062 |
| anthropic/claude-haiku-5.5 | 12/13 | 0.811 | 15 | $0.009 |
| z-ai/glm-5.3-flash | 10/13 | 0.621 | 20 | $0.007 |
| qwen/qwen3.7-flash | 3/13 | 0.183 | 5 | $0.003 (ignores the schema, 4 empty replies) |

Gemini gives the tightest boxes and finds the most elements; a 9-page run costs about $0.14. Haiku is the fallback at
about 1/6 of the cost with slightly looser boxes and fewer finds: `PATTERNS_MODEL=anthropic/claude-haiku-5.5`.
