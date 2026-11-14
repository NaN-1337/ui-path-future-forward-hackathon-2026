# Sources for the figures in the deck

The slides do not show sources. They are kept here for questions.

## Slide 03, De ce contează

- **2,5–2,8 mld $ în 2026.** A/B testing market, estimated by industry trackers, projected from 2,5 mld $ in 2025 (figure supplied by the team on 14 Nov 2026; add the tracker links here before the pitch). The slide shows only the 2026 range. It replaces the earlier 1,2–1,5 mld $ for 2025 with ~11% growth a year, which was a narrower software-only estimate.
- **1 din 3.** Ron Kohavi et al., "Online Experimentation at Microsoft" (2009; the slide no longer names Microsoft): about a third of tested ideas improve the metric they were meant to improve. https://ai.stanford.edu/~ronnyk/ExPThinkWeek2009Public.pdf
- **~36.000 $ pe an.** Typical Optimizely contract, from third-party estimates. Optimizely does not publish prices.
  - https://spendflo.com/vendors/optimizely
  - https://costbench.com/software/feature-flags/optimizely-feature-experimentation/
- **Săptămâni.** A test needs enough traffic to reach a result; on a typical shop that takes weeks. This is a general claim, not one study.

## Slide 02, Ce e un test A/B

**+43% cumpărări cu B.** EA SimCity pre-order page, 2013, without the $20-off banner (Optimizely case study). Details in `slides/shots/ab/SOURCES.md`.

## Slides 04–05, the product (04 the workflow, 05 the demo intro)

Facts come from the code on main (commit c7162bd): `docs/BRIEF.md`, `agent/lab/README.md`, `agent/builder/`, `agent/runner/`, `shop/README.md` (kill switch: an arm pauses on errors, control never).

- **Live Test → Patterns loop (slide 04).** The intended workflow: live results feed the next round of patterns. The code does not implement it yet.
- **The lab** (no longer its own slide; for questions). Thresholds: promote at 0.80 or more, drop at 0.20 or less, otherwise one revise round with the shoppers' objections back to the builder, then you decide (`THRESHOLDS` in `agent/lab/index.js`, `agent/runner/index.js`). For questions, synthetic A/B panels predict the winning direction about 70% of the time:
  - SimAB: 67% overall, 75–83% on high-confidence cases. https://arxiv.org/html/2603.01024v1
  - SimGym v2: 77%. https://arxiv.org/html/2605.19219v1
  - Data-driven personas: 0.75–0.80 (best configuration; 0.70–0.90 with open e-commerce personas). https://arxiv.org/html/2609.01038
- **~2 minute pe variantă.** Measured on Poteca, 20 votes + 12 sessions (`agent/lab/README.md`).

## Slide B1, backup: Synthetic Lab

The slide shows only the lab mechanics (the team's lab notes, section 3.5); the papers below are not on it and are kept here for questions. How the lab works comes from `agent/lab/README.md` on **origin/main** (5b545d5). The local main at 5e3d5e3 still has the older single-model, screenshot-only lab, so read the lab from origin/main.

- **Panel per magazin.** `pools.js`: one call derives 5 segments of who buys at the shop (from the brief, catalog, prices and the facts that shape shoppers: delivery, returns, payment, warranty and so on), then personas are generated in batches of 20. Poteca keeps its fixed hand-written pool. Votes are spread round-robin over 7 model families (`models.js`: OpenAI gpt-6-luna, Anthropic claude-haiku-5.5, Google gemini-3.1-flash-lite, Zhipu glm-5.3-flash, Alibaba qwen3-vl-30b, Mistral small-2603, Meta llama-4-scout).
- **Vot pe capturi.** 20 personas (`persona_count`), desktop screenshots, balanced A/B order, rating 1–10, a pick and a reason.
- **Sesiuni de navigare.** 12 sessions (`BROWSE_SESSIONS`), between-subjects (each persona browses one arm), tools: scroll, click, open product, add to cart, back, view cart, leave; max 8 steps. Success = add to cart. Unlike SimGym there is **no traffic grounding** and there are far fewer sessions, so browsing is a second behavioural signal, not a conversion estimate. Say so if asked.
- **Verdict** (`verdict.js`, v3). The two signals are pooled (`combined`). Promote needs combined ≥ 0.80 AND an effect ≥ 0.5 rating points AND more picks for the variant than for the control AND variant picks ≥ 25% of valid votes. Drop at combined ≤ 0.20 (or a clear negative effect). Otherwise revise, with the shoppers' reasons sent back to the builder. "Nu consumă trafic real": a dropped variant never reaches the live split.
- **~2 minute și ~0,05 $ per variantă.** Measured on Poteca, 20 votes + 12 sessions, fresh calls (lab README).

Papers (checked on arXiv on 14 Nov 2026):

- **SimAB** (arXiv 2603.01024, 1 Mar 2026), 47 historical A/B tests: 67% overall. Tests that reach significance within 70 agents: 75%; within 20 agents: above 80%. The slide says "peste 80% când panelul e sigur". https://arxiv.org/html/2603.01024v1
- **SimGym** (arXiv 2605.19219, 19 May 2026), 50 shops in 16 countries: 77% directional alignment with real add-to-cart shifts (Pearson 0.55, 600 agents per simulation). https://arxiv.org/html/2605.19219v1 . Earlier version (arXiv 2602.01443, Feb 2026): 69% sign alignment. The arXiv summary gives 2,020 storefronts, not 20 shops, so check the paper before quoting a shop count. https://arxiv.org/html/2602.01443v1
- **Data-Driven Persona-Conditioned Agents** (arXiv 2609.01038; v1 1 Sep 2026, v2 9 Oct 2026), 40 tests (20 CTR, 20 subscriptions): best configuration 0.75 (CTR) and 0.80 (subscriptions); with open e-commerce personas 0.70–0.90 depending on the metric. A single generic persona: 0.40 (CTR) and 0.60 (subscriptions), no better than no persona at all (0.45 / 0.65). The slide uses 75–80% and 40–60%. https://arxiv.org/html/2609.01038
- **~70–80%** on the takeaway: the range of these three results (67% to 80%+).

## Logos on slide 04

`slides/logos/` holds the official logos of the tools and model makers the code uses, shown only to say we use them. They are trademarks of their owners. Files come from Simple Icons (CC0: Playwright, OpenCode, Node.js, SQLite, Cloudflare; brand colours added) and LobeHub Icons (MIT: Exa, Firecrawl, Claude, OpenAI, Gemini, Z.ai, Qwen, Mistral, Meta, OpenRouter). Which stage uses which: discovery Exa, Firecrawl, Playwright; patterns Gemini via OpenRouter; builder OpenCode with Claude, checks in Playwright; lab panel OpenAI, Anthropic, Google, Z.ai (GLM), Qwen, Mistral, Meta (`agent/lab/models.js`; the slide shows only OpenAI, Claude, Gemini and Meta Llama, the files for the other three stay unused); live test Node.js, SQLite, Cloudflare Tunnel.

## For questions: what is missing on the market

The slide no longer shows this. Some tools cover parts: Coframe generates and tests page variants live; Shopify SimGym and Wingify offer synthetic shoppers. None that we found learns from competitors, changes the live site and simulates shoppers end to end. Phrase it that way if asked.
