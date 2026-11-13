# patterns stage

`run(runDir, opts)` → `patterns.json` + `patterns/evidence/*.png` (schema: contracts/patterns.schema.json).
CLI: `node agent/patterns/cli.js <run_id> [--offline] [--model <openrouter id>]`.
Check: `node agent/patterns/test/patterns-check.js` (fixtures → run `patterns-check`, ranked table, model comparison, fingerprint).

## Pipeline
1. **Inputs**: `captures/<site>/<page>.{png,json}` for approved competitors (`approvals.json` competitors.items, falling back to
   `competitors.json` approved=true) and `self`. Pages with status `blocked`/`failed`, or a missing/empty PNG, are skipped
   (returned in `summary.skipped` and logged as `skip_page`).
2. **Tiling** (`image.js`): full-page PNGs are cut into 1366×1400 tiles with 200 px overlap, at most 6 tiles
   (`PATTERNS_TILE_H`, `PATTERNS_MAX_TILES`). Tiles are cut with Playwright from a local page (no network).
3. **Extraction** (`extract.js`, `prompt.js`): one vision call per tile via `lib/openrouter.js chat()`, strict JSON schema,
   temperature 0. The model returns `type` (fixed list), a box normalized 0–1000 (`ymin,xmin,ymax,xmax`), a one-line
   description in its own words, `claims` (what facts the element asserts) and confidence. Page text from the capture
   `.json` goes in wrapped with `untrusted()`. Boxes are mapped back to page pixels; boxes > 70 % of a tile (except
   popup/takeover) and confidence < 0.85 (`PATTERNS_MIN_CONF`) are dropped; same-type boxes seen in two overlapping tiles are merged.
   Each tile result is cached under `.cache/patterns-extract/` keyed by (screenshot sha256, tile rect, model, prompt version),
   on top of the `openrouter` cache, so offline replay needs no image re-encoding and no network.
4. **Evidence crops**: bbox + 12 px margin → `patterns/evidence/<type>-<site>-<page>[-n].png`. Crops smaller than 24×16 or
   with luma std-dev < 5 (blank) are rejected (`summary.rejected_crops`). Up to 4 evidence crops per pattern, max 1 per site.
5. **Self audit**: same extractor on `self` → `self_audit.present_types`.
6. **Merge & rank** (`rank.js`): one pattern per (type, page) across sites.

## Ranking
```
score = (0.40·frequency + 0.25·(visibility−1)/2 + 0.20·(3−build_cost)/2 + 0.15) × (we_have ? 0.2 : 1) × (needs_facts ? 0.6 : 1)
```
- `frequency` = approved *competitor* sites (kind `competitor`, ≥1 analysed page) showing the type on that page ÷ number of such sites.
  Reference sites still give evidence but do not count.
- `we_have`: self shows the type on the same page; for global types (banner, popup, takeover), or when self has no capture of that page, on any page.
- `visibility`: 3 if the topmost instance starts above the fold (y < 900), 2 if y < 1800, else 1; popup/takeover are always 3.
- `build_cost` by type in our slot system: banner, benefits = 1; catalogue_highlight, offer_framing, carousel, popup, proof = 2; rewards, takeover = 3.
- Patterns we already have keep 20 % of their score (max 0.2, below any buildable gap); patterns our facts cannot back keep 60 % (shown, flagged, ranked lower).

## needs_facts
Each instance carries `claims`. Claims our shop can back come from `shop/data/facts.json` (`FACTS_FILE` env):
free_shipping (free_shipping_threshold), returns (return_days), delivery_time (delivery_days), payment_methods, contact_support,
plus reviews/stock/discounts/coupons/loyalty/warranty only if facts.json grows such keys. Without facts.json only shipping
threshold, returns, delivery and payment are backable. A pattern `needs_facts` when no observed instance could be rebuilt from
backable facts (an instance mixing backable and unbackable claims counts as buildable from its backable part); proof always
needs reviews/store rating and rewards a loyalty programme. `facts_note` says which competitor claims we cannot back.

## Titles and descriptions
One cached text call (`MODELS.text`) writes title + description per pattern from our facts only; competitor observations are
passed as untrusted model summaries. Output naming a competitor (id, name, domain stem) or containing a number not in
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
