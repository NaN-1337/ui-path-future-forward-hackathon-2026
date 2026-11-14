# Sources for the figures in the deck

The slides do not show sources. They are kept here for questions.

## Slide 03, De ce contează

- **1,2–1,5 mld $, ~11% pe an.** A/B testing software market in 2025. Estimates from market research firms, which differ from each other:
  - Spherical Insights: https://www.sphericalinsights.com/reports/ab-testing-software-market
  - MarketIntelo: https://marketintelo.com/report/ab-testing-platform-market
  - 360iResearch gives a similar range.
- **1 din 3.** Ron Kohavi et al., "Online Experimentation at Microsoft" (2009; the slide no longer names Microsoft): about a third of tested ideas improve the metric they were meant to improve. https://ai.stanford.edu/~ronnyk/ExPThinkWeek2009Public.pdf
- **~36.000 $ pe an.** Typical Optimizely contract, from third-party estimates. Optimizely does not publish prices.
  - https://spendflo.com/vendors/optimizely
  - https://costbench.com/software/feature-flags/optimizely-feature-experimentation/
- **Săptămâni.** A test needs enough traffic to reach a result; on a typical shop that takes weeks. This is a general claim, not one study.

## Slide 02, Ce e un test A/B

**+43% cumpărări cu B.** EA SimCity pre-order page, 2013, without the $20-off banner (Optimizely case study). Details in `slides/shots/ab/SOURCES.md`.

## Slides 04–09, the product

Facts come from the code on main (commit c7162bd): `docs/BRIEF.md`, `agent/lab/README.md`, `agent/builder/`, `agent/runner/`, `shop/README.md` (kill switch: an arm pauses on errors, control never).

- **Slide 08, "cam 7 din 10 ori".** Synthetic A/B panels predict the winning direction about 70% of the time:
  - SimAB: 67% overall, 75–83% on high-confidence cases. https://arxiv.org/html/2603.01024v1
  - SimGym v2: 77%. https://arxiv.org/html/2605.19219v1
  - Data-driven personas: 0.75–0.90. https://arxiv.org/html/2609.01038
- **~2 minute pe variantă.** Measured on Poteca, 20 votes + 12 sessions (`agent/lab/README.md`).
- **Slide 06, the self-correcting loop** (main 5f8e0f1). Build retries: up to 3 attempts, each fed the failed check and screenshots (`agent/builder/index.js`, `BUILDER_MAX_ATTEMPTS`). Design check: vision model scores the variant against the control on desktop, close-up and phone, pass at 7/10 (`agent/builder/design.js`, `DESIGN_PASS`). Revise: the top 5 shopper objections, browsing friction included, go back to the builder, one round by default, then you decide (`agent/runner/index.js`, `max_revise_rounds`). Browsing can veto a vote win, and the lab asks you when model families disagree or ratings are too low (`agent/lab/README.md`, "Combining" and "Flags").

## Logos on slide 05

`slides/logos/` holds the official logos of the tools and model makers the code uses, shown only to say we use them. They are trademarks of their owners. Files come from Simple Icons (CC0: Playwright, OpenCode, Node.js, SQLite, Cloudflare; brand colours added) and LobeHub Icons (MIT: Exa, Firecrawl, Claude, OpenAI, Gemini, Z.ai, Qwen, Mistral, Meta, OpenRouter). Which stage uses which: discovery Exa, Firecrawl, Playwright; patterns Gemini via OpenRouter; builder OpenCode with Claude, checks in Playwright; lab panel OpenAI, Anthropic, Google, Z.ai (GLM), Qwen, Mistral, Meta (`agent/lab/models.js`; the slide shows only OpenAI, Claude, Gemini and Meta Llama, the files for the other three stay unused); live test Node.js, SQLite, Cloudflare Tunnel.

## For questions: what is missing on the market

The slide no longer shows this. Some tools cover parts: Coframe generates and tests page variants live; Shopify SimGym and Wingify offer synthetic shoppers. None that we found learns from competitors, changes the live site and simulates shoppers end to end. Phrase it that way if asked.
