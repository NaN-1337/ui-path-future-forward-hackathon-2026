# Lab: mixed persona panel, screenshot votes and browsing sessions

`agent/lab/index.js` exports `aa(runDir, opts)`, `score(runDir, { variantId, revision }, opts)`, `THRESHOLDS`, `decide(p)`, `combine()` (same stage interface as `agent/stubs/lab.js`). Each scoring has two signals:

1. **Votes**: 20 personas from a *mixed* model panel compare desktop screenshots of control and variant (rate 1–10, pick one).
2. **Browsing sessions**: 12 personas use the shop in a real browser with tools, between-subjects (each persona browses one arm).

The decision uses `combined_probability`; `probability` stays the vote probability (backward compatible).

## Votes
1. **Screenshots** (`shots.js`, Playwright): desktop 1366 px wide, top 1800 px, of `<shop><page>?variant=<id>` with cookies `ab_popups=off` (shop popups would hide the difference) and `ab_internal=1`. Page from the pattern (`patterns.json` → `page`): home `/`, cart `/cart` (first product added first), category/product from `variant.preview_url` if it points there, else the first `/c/` or `/p/` link on home. A shop that renders a different `data-variant` than requested makes the lab throw. The PNG (`lab/shots/<name>.png`) is what the console shows; when a shot is taken, a 1024 px wide JPEG copy (`lab/shots/llm/<name>.jpg`) is made for the models (fewer image tokens). Shots are **reused, never retaken**, and existing PNG-only shots never get a JPEG later, so cached votes stay valid.
2. **Personas**: the first N of the fixed pool `personas.json` (N = `brief.options.persona_count`, default 20).
3. **Panel**: persona *i* (index in the pool) votes with `panel[i % panel.length]`, so every first-N subset is mixed (models.js). With 7 models and 20 personas: 3 personas each, 2 for the last.
4. **Vote**: persona card as system prompt, both images as "Version A"/"Version B", balanced seeded order (`LAB_SEED`), temperature 0, strict JSON schema `{reason, rating_a, rating_b, pick}`; one corrective retry. Concurrency 8 (`LAB_CONCURRENCY`). Raw votes, each with its `model`, go to `lab/votes/<variant>-r<rev>.jsonl` (`aa-r0.jsonl`).
5. **Dropping a model**: if at least 2 of a model's votes and at least half of them (`LAB_MODEL_MAX_INVALID`, 0.5) are invalid after the retry, the model is dropped for the run: its personas are re-asked by the surviving models (round-robin again), browsing uses only the survivors, and later scorings in the run start without it. Which model and why is in `lab/votes/<file>.panel.json` (`panel_in`, `assigned`, `dropped[{model, invalid, total, reason}]`, `panel_out`) and in `result.models[]` (dropped model: `personas: 0`, `invalid: n`, probability null). Invalid answers are cached separately (`lab-vote-invalid`), so an offline replay reproduces them.
6. **Score**: d = (rating_variant − rating_control)/10 per valid vote; P = Φ(mean / se_eff), **se_eff = √(se² + 0.1²/n)**, clamped to [0.001, 0.999]; `std_error` reports se_eff. Ratings move in whole points (d in steps of 0.1). A near-unanimous panel has a tiny sample se, so a single persona with a one-point preference used to give Φ(±1) = 0.16/0.84. The mixed-panel A/A hit exactly that: 19 ties and one qwen vote of −1 point gave 0.159. One rating step of measurement noise per vote fixes it (that A/A → 0.41); strong effects still clamp at 0.999.
7. **result.models[]**: per model family, its personas' probability, mean_diff, picks and invalid count, so the console can show agreement across families.

## Browsing sessions (`browse.js`)
Personas use OUR shop through tools, as SimGym does (browsing agents with session memory and persona context), but with no traffic grounding and few sessions. They are a behavioural second signal, not a conversion estimate.

- **Where**: the run's *local* shop URL only: `opts.shopUrl` / `LAB_SHOP_URL` / a loopback `brief.shop_url` / the registered shop whose `public_url` the brief names (lib/shops.js registry). A non-loopback origin is refused. Every request to another origin is aborted at the network layer (`blocked third-party requests` in the test output). Sessions start on `/` for home/cart patterns, else on the same category/product page the vote shows (cached: `lab-browse-start`).
- **Not botting**: `?variant=<id>` is forced on every document/fetch request (rewritten if a link drops it), `&track` is stripped, cookie `ab_internal=1`, and the session aborts if the page's own `shop-context` says `track: true`. At most 3 concurrent sessions per process in one shared Chromium (`LAB_BROWSE_CONCURRENCY` ≤ 3). Minimum 1.5 s per step (`LAB_BROWSE_DWELL_MS`), also when the decision comes from the cache. There is no typing tool, and a click on a submit button of a form with text/email/phone fields is refused. The demo checkout button is allowed. `ab_popups=off` is **not** set: personas see the shop's popups and deal with them (the element list leaves out anything covered by an overlay and flags the overlay).
- **Each step**: the persona's model gets its persona card, device and memory of earlier steps (action, own reason, what happened). It also gets a viewport JPEG (desktop: 1280×800 layout at 0.8 → 1024×640; phone: 412×839 Android) and a compact list of visible, uncovered interactive elements (`e7 link "Terra Trail" -> /p/terra-trail`, wrapped with `untrusted()`; no query strings, so variant ids never show). It answers strict JSON `{thought, tool, target, friction}` and uses one tool: `scroll(up|down)`, `click(eN)`, `open_product(name)`, `add_to_cart(option?)`, `go_back`, `view_cart`, `leave(reason)`. Max 8 steps (`LAB_BROWSE_MAX_STEPS`). Clicking a `<select>` reports its options (a native dropdown shows nothing headless). Two identical actions in a row add a nudge to the memory; a third ends the visit (`stuck: true`, counted as `left`, listed in friction).
- **Device**: `personaDevice(p)` derives it from the persona's session context: social/messaging arrivals and phone/tablet mentions are mobile (13 of the first 20, 45 of 100).
- **Outcome per session**: `checkout` > `added_to_cart` > `bounced` (never left the landing page) > `left`; plus `error` and `replay_diverged`, which are excluded from the statistics. Add-to-cart is seen from the shop's own `POST /api/event` (or the no-JS `POST /cart`), with the cart counter going up as a fallback.
- **Assignment**: between-subjects. Consecutive personas form pairs; the pool interleaves segments and readiness, so a pair is two similar-intent shoppers from different segments. A seeded coin (`LAB_SEED`) picks which one browses the variant. The same split is used by the A/A, so the A/A measures exactly the imbalance of the A/B split; its control-arm sessions are shared with the A/B (cache hits).
- **Statistic**: success = add-to-cart. P(rate_variant > rate_control) with independent Beta(1+s, 1+n−s) posteriors (uniform priors), exact closed form for integer parameters (Evan Miller's formula; checked against Monte Carlo: 4/6 vs 2/6 → 0.8569 vs MC 0.8568). Symmetric counts give exactly 0.5. Clamped to [0.001, 0.999].
- **Files**: transcripts in `lab/browse/<variant>-r<rev>.jsonl` (A/A: `aa-r0.jsonl`), one session per line: persona, model, device, arm, start, steps `[{n, page, shot, action, target, reason, friction, effect{ok, note, events}}]`, outcome, friction, cost. Step screenshots are in `lab/browse/shots/<sha>.jpg`, content-addressed, so identical screens are stored once. Summary in `result.browse` (`sessions, design, arms{control,variant}{sessions, add_to_cart, checkout, bounced, avg_steps, rate}, probability, friction, transcripts_file, cost_usd`). Variant-arm friction also goes into the reason summary, so `top_reasons.against` (revise feedback) includes what blocked shoppers while browsing.
- **Cost and time** (measured on Poteca, 20 votes + 12 sessions): about 2 minutes and about $0.05 per scoring with fresh calls.

## Combining
`combined = (1 − w)·p_vote + w·p_browse`, a linear opinion pool. It stays between the two signals, so neither an over-confident unanimous vote (0.999) nor a noisy 6-vs-6 browse result decides alone.

`w = I / (I + valid votes)`, with `I = valid sessions × 4·p̄(1−p̄)` and p̄ the pooled add-to-cart rate of both arms. n·p(1−p) is the information a binary outcome carries about a relative (log-odds) difference. A session therefore counts as much as one vote when half the shoppers add to cart (fewer sessions, but each is behaviour on the real pages). It counts less when almost nobody, or almost everybody, adds to cart, because then the sessions say little about which arm converts better.

| case (20 votes, 12 sessions) | w | combined |
|---|---|---|
| vote 0.988, browse 0/6 vs 0/6 | 0 | 0.988 (browsing abstains) |
| A/A vote 0.5, browse 1/6 vs 0/6 (P 0.77) | 0.155 | 0.54 |
| vote 0.999, browse variant 0/6 vs control 4/6 (P 0.02) | 0.348 | 0.66 → revise (behaviour vetoes promotion) |
| vote 0.5, browse 4/6 vs 0/6 (P 0.98) | 0.348 | 0.67 → revise |
| vote 0.999, browse 3/6 vs 3/6 | 0.375 | 0.81 |

`LAB_BROWSE_WEIGHT` fixes w instead. If browsing is off or unusable, combined = p_vote. Decision on combined: promote ≥ 0.80, drop ≤ 0.20, else revise (`LAB_PROMOTE` / `LAB_DROP`); fewer than half the votes valid → `ask`; A/A is always `ask`, with `aa_ok` = both vote and combined within 0.5 ± 0.15.

## Replay and caching
- Votes: `lib/openrouter.js` cache (request body) plus `lab-vote-invalid`.
- Browsing: every observed page state goes to `lab-browse-page`, keyed by session (run id, persona and card hash, model, device, variant + revision, start page, origin) + step + path so far. Every decision goes to `lab-browse-decision`, keyed by session + step + **page-state hash** + path so far. The page-state hash covers path, scroll bucket, element list, visible text with digits folded (clocks and countdowns do not change it), cart count and overlay.
- **OFFLINE** replays sessions from those entries: zero network, no browser. A missing page state or decision means the path differs from the recording → the session stops as `replay_diverged`. A live session that failed leaves a note (`lab-browse-session`), so its replay reproduces the error rather than a divergence.
- **`LAB_BROWSE_REPLAY=1`** replays against the live shop: decisions only from the cache, and a live page state that differs from the recorded one stops the session as `replay_diverged`. Use it to check that the shop still behaves as recorded. A normal online run records again: a changed page leads to fresh decisions.

## Model panel (13 Nov, `test/panel-smoke.js`)
Candidates came from `GET /api/v1/models`, filtered on image input + `structured_outputs`, cheapest per family. One vote (two 1024 px JPEGs) and one browse step (viewport + elements + tool schema) each; all 17 candidates returned schema-valid JSON on both (smoke cost $0.044).

| family | model | vote call | browse step | why |
|---|---|---|---|---|
| OpenAI | openai/gpt-6-luna | 6.0 s, $0.00064 | 4.8 s, $0.00027 | previous single-model default; grounded reasons |
| Anthropic | anthropic/claude-haiku-5.5 | 3.2 s, $0.00057 | 2.2 s, $0.00032 | fast, reliable |
| Google | google/gemini-3.1-flash-lite | 2.0 s, $0.00090 | 1.3 s, $0.00067 | 4× cheaper than gemini-3.8-flash ($0.0039/vote) |
| Zhipu | z-ai/glm-5.3-flash | 6.6 s, $0.00096 | 1.9 s, $0.00030 | cheapest per token |
| Alibaba | qwen/qwen3-vl-30b-a3b-instruct | 2.9 s, $0.00056 | 2.4 s, $0.00027 | qwen3.8-flash reasons: 12 s/vote |
| Mistral | mistralai/mistral-small-2603 | 2.8 s, $0.00077 | 1.0 s, $0.00031 | fast |
| Meta | meta-llama/llama-4-maverick | 2.8 s, $0.00200 | 1.7 s, $0.00080 | strongest open Llama with vision |

Also verified, available via `PERSONA_MODELS`: llama-4-scout, gemma-4-31b-it, bytedance-seed/seed-2.0-mini, xiaomi/mimo-v2.6-flash, minimax/minimax-m3.1-flash, nvidia/nemotron-3.5-super-vl. Left out: moonshotai/kimi-k3 ($16/M output: $0.008 per browse step), x-ai/grok-4.3 ($0.006/vote, 7–8 s). Amazon Nova has no structured outputs on OpenRouter.

`PERSONA_MODELS=a,b,c` sets the panel; `PERSONA_MODEL` or `--model` gives a single-model panel (the earlier luna/haiku/glm comparison, `test/compare-models.js` → `test/model-comparison.json`, used that). Reason summaries use `LAB_SUMMARY_MODEL` (default luna).

## Commands
```
node agent/lab/test/browse-check.js [--variant v-p1-benefits] [--shop http://localhost:3000] [--personas 20] [--sessions 12] [--results-run <run_id>]
OFFLINE=1 node agent/lab/test/browse-check.js     # replay: 0 fetch calls, 0 browsers, numbers and session paths identical
node agent/lab/test/lab-check.js [--model m] [--browse 0] [--no-shop] [--no-static]   # single-model static/shop checks (votes)
node agent/lab/test/panel-smoke.js [--capture] [model ...]                             # panel candidates: one vote + one browse step each
node agent/lab/cli.js <run_id> aa | score <variant_id> [revision] [--model m] [--personas n] [--offline] [--shop-url u]
node agent/lab/gen-personas.js                                                         # regenerate the pool (cached)
```
Env: `PERSONA_MODELS`, `PERSONA_MODEL`, `LAB_MODEL_MAX_INVALID`, `BROWSE_SESSIONS` (12, 0 disables), `LAB_BROWSE_MAX_STEPS` (8), `LAB_BROWSE_CONCURRENCY` (3, max 3), `LAB_BROWSE_DWELL_MS` (1500), `LAB_BROWSE_WEIGHT`, `LAB_BROWSE_REPLAY`, `LAB_SHOP_URL`, `LAB_SUMMARY_MODEL`, `LAB_CONCURRENCY`, `LAB_SEED`, `LAB_PROMOTE`, `LAB_DROP`, `LAB_SHOT_SETTLE_MS`, `LAB_SHOT_MAX_HEIGHT`, `LAB_FIXTURE_PORT` (4520), `LAB_SHOP_PORT` (4510).
