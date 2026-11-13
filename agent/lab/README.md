# Lab: synthetic screenshot voting

`agent/lab/index.js` exports `aa(runDir, opts)`, `score(runDir, { variantId, revision }, opts)`, `THRESHOLDS`, `decide(p)` (same interface as `agent/stubs/lab.js`).

## How a score is made
1. **Screenshots** (`shots.js`, Playwright): desktop 1366 px wide, top 1800 px, of `<shop><page>?variant=<id>`. The page comes from the pattern (`patterns.json` → `page`): home `/`, cart `/cart` (the first product is added first so the cart is not empty), category/product from `variant.preview_url` if it points there, else the first `/c/` or `/p/` link on home. If the shop renders a different `data-variant` than requested, the lab throws: an unknown variant must not be scored as control. Shots go to `runs/<id>/lab/shots/` (`control-<page>.png`, `control-<page>-aa.png`, `<variant>-r<rev>-<page>.png`) and are **reused, never retaken**, so cached votes stay valid and offline replay needs no shop.
2. **Personas**: the first N of the fixed pool `personas.json` (100, from `gen-personas.js`; five segments interleaved so any first-N is mixed; 28 just browsing, 37 comparing, 35 ready to buy). N = `brief.options.persona_count` (default 20).
3. **Vote**: each persona (system prompt = persona card) sees both images as "Version A" / "Version B". A balanced, seeded shuffle (`LAB_SEED`) puts the variant first for exactly half of the personas. Temperature 0, strict JSON schema `{reason, rating_a, rating_b, pick}`. An invalid answer gets one retry with a corrective message; after that the vote counts as invalid. Concurrency is 8 (`LAB_CONCURRENCY`). Raw votes are written to `lab/votes/<variant>-r<rev>.jsonl` (`aa-r0.jsonl`), with the labels mapped back to control/variant.
4. **Score**: d = (rating_variant − rating_control)/10 per valid vote; `mean_diff`, `std_error`; P = Φ(mean/se), clamped to [0.001, 0.999]. If se = 0: all ties give 0.5, otherwise P is sign-based, (k+0.5)/(n+1). Decision: promote ≥ 0.80, drop ≤ 0.20, otherwise revise (`LAB_PROMOTE` / `LAB_DROP`). If fewer than half the votes are valid the decision is `ask`. A/A is always `ask`.
5. **Reasons**: one cached call (`LAB_SUMMARY_MODEL`, default = persona model) groups persona reasons into ≤4 concrete, actionable `for` / `against` points with shopper counts. It drops complaints that apply equally to both versions, so `against` can go straight back to the builder as revise feedback. If the call fails twice, the fallback is the strongest persona reasons, deduplicated.
6. **History**: rescoring a new revision moves the previous result into `history`; rescoring the same revision keeps `history` as it is.

Offline (`opts.offline`, `brief.options.offline` or `OFFLINE=1`): saved shots plus cached LLM calls only. A missing shot or vote throws `OfflineMiss`.

## Model choice (open decision, 13 Nov)
Default: **`openai/gpt-6-luna`** (`PERSONA_MODEL` overrides). 20 personas per scenario, static fixtures (`test/compare-models.js`) plus the real shop's `v-sample-banner`:

| model | valid JSON (first try) | A/A P | broken vs clean P | clean vs broken P | instant popup P (v/c/n) | shop banner P (v/c/n), mean_diff | avg call | cost per vote |
|---|---|---|---|---|---|---|---|---|
| anthropic/claude-haiku-5.5 | 80/80 (80/80) | 0.5 | 0.001 | 0.999 | 0.001 (0/20/0) | 0.999 (20/0/0), +0.145 | 2.3 s | ~$0.0007 |
| **openai/gpt-6-luna** | 80/80 (80/80) | 0.5 | 0.001 | 0.999 | 0.001 (0/20/0) | 0.999 (19/1/0), +0.090 | 4.6 s | ~$0.0008 |
| z-ai/glm-5.3-flash | 80/80 (80/80) | 0.5 | 0.001 | 0.999 | 0.001 (0/20/0) | 0.999 (17/1/2), +0.090 | 4.2–6.5 s | ~$0.0009 |

All three are equal on validity, A/A and direction. The choice rests on reading the votes. Luna's reasons cite what is really on the screenshot (429 RON trail shoe, 289 RON jacket, 18 L backpack) and include dissent. Haiku was unanimous and twice described differences that are not there ("more spacious hero", "less winter-gear wording"). GLM's reasons are long and it was the slowest. Haiku is about 2× faster; use `PERSONA_MODEL=anthropic/claude-haiku-5.5` if wall time matters more. With 100 personas (luna), the shop banner scored 0.999 with picks 81/14/5 and a real minority objection: the 350 RON threshold felt like pressure to spend (19 shoppers).

Caveat: identical screenshots make A/A trivially 0.5 (every persona answers "the same"). The test does show that order and labels do not create a fake preference; it does not measure persona noise.

## Commands
```
node agent/lab/test/lab-check.js [--model m] [--personas 20] [--fresh] [--no-shop] [--no-static]   # A/A + A/B checks, writes RUNS_DIR/lab-check-<model>.summary.json
OFFLINE=1 node agent/lab/test/lab-check.js                                                          # replay: 0 fetch calls, 0 browsers, numbers must match
node agent/lab/test/compare-models.js [model ...]                                                   # model table (test/model-comparison.json)
node agent/lab/cli.js <run_id> aa | score <variant_id> [revision] [--model m] [--personas n] [--offline] [--shop-url u]
node agent/lab/gen-personas.js                                                                      # regenerate pool (cached; ~$0.15 fresh)
```
Env: `LAB_SHOP_URL` (overrides `brief.shop_url` for screenshots), `PERSONA_MODEL`, `LAB_SUMMARY_MODEL`, `LAB_CONCURRENCY`, `LAB_SEED`, `LAB_PROMOTE`, `LAB_DROP`, `LAB_SHOT_SETTLE_MS` (1200), `LAB_SHOT_MAX_HEIGHT` (1800), `LAB_FIXTURE_PORT` (4520), `LAB_SHOP_PORT` (4510).
