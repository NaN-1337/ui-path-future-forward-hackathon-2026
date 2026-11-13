# Agentic e-Commerce A/B Testing: Hackathon Plan

Nov 13, 2026 · @Vlad

## Summary

The idea fits the "Agents in Action" brief, and published research supports a synthetic lab as a pre-filter before live testing. The whiteboard version needs three changes:

- **A loop, not a pipeline.** Lab results send each variant forward to live testing, back to the builder, or out. The challenge slide says chained preset steps are not enough.
- **Screenshot voting, not browsing agents.** The lab shows control and variant to 100 synthetic personas and collects their ratings. Browsing agents need real traffic data and hundreds of sessions per test.
- **Feature flags, not separate deployments.** The shop is deployed once and each pattern sits behind a flag. The final live test then becomes a config change.

## Revised flow

&#91;embedded content: variant loop · 10 steps, 4 user approvals\]

The highlighted boxes are the four points where the user approves. A variant with an unclear lab score goes back to the builder with the personas' reasons, or to the user for a decision.

## Step by step

### 1. Competitor discovery

- **Input:** the shop URL plus a short brief (country, category, price positioning, competitors already known). The git repo is needed only for the build step.
- **Method:** crawl our own catalogue for categories, price band and language, then search for similar shops (Exa or a comparable search API).
- **Filter:** same country, language and category overlap. Traffic is not used, because reliable numbers are not available in 24 hours.
- **Marketplaces:** Amazon, eMAG and similar stay out of the competitor set. One or two can be added as tagged reference sites.
- **Approval:** the user confirms the list, capped at 3 to 5 sites.

### 2. Pattern analysis

- A browser tool captures full-page screenshots and the accessibility tree for the home, category, product and cart pages. This is a tool call, not a separate agent.
- A vision model maps each site onto a fixed pattern list (banners, catalogue highlights, popups, rewards, offer framing, takeovers, benefits, carousels, proof), with a screenshot crop as evidence.
- The same extractor runs on our own shop, so the result is a list of gaps.
- Gaps are ranked by how common the pattern is, whether we lack it, build cost and how visible the change is.
- **Approval:** the user picks which patterns to build.

### 3. Variant building

- The shop is deployed once. Each pattern sits behind its own feature flag: `?variant=x` for the lab, a cookie for live traffic.
- After each change the agent builds, runs a browser smoke test (add-to-cart still works), takes a screenshot and checks that the pattern is visible.
- On failure it retries a few times, then marks the variant failed with a reason.
- It flags variants that need facts the shop cannot back, such as fake scarcity or invented reviews.

### 4. Synthetic lab

- **Personas:** a fixed pool of 100, generated once and reused for every variant. Each has demographics, shopping behaviour, goals, pain points and session context. Some are not ready to buy.
- **Question:** each persona sees control and variant together, gives a reason, rates both from 1 to 10 and picks one or neither.
- **Bias control:** neutral labels, order shuffled per persona with a fixed seed, temperature 0.
- **Score:** the average relative difference in ratings across personas, with its standard error, expressed as the probability that the variant is better.
- **Outcome:** a high probability promotes the variant and a low one drops it. In between, the builder revises it using the personas' reasons, or the agent asks the user. The user can override a drop.
- **Sanity check:** an A/A run (a variant against itself) should land near 50/50.
- **Browsing agents** only check that a variant works. They do not estimate conversion.

### 5. Live A/B test

- **Approval:** the user approves which variants go live and the traffic split.
- The agent writes the experiment config and redeploys. Visitors are assigned by cookie.
- Views, add-to-cart and checkout events are logged and shown on a dashboard.
- A kill switch pauses a variant if errors spike.
- **Approval:** the user picks the final winner.

## What the research supports

Synthetic A/B testing predicts which variant wins about 7 times in 10. It predicts direction, not the size of the lift, and 50% would be a coin flip. That replaces the "50 to 80% accuracy" note on the whiteboard.

| Paper | How it tests | What it needs | Directional accuracy |
| --- | --- | --- | --- |
| [SimAB](https://arxiv.org/html/2603.01024v1) (Mar 2026) | Personas vote on screenshots of both variants | Screenshots and a conversion goal | 67% on 47 past tests; 75% to 83% on high-confidence cases (the paper gives both figures) |
| [Data-driven personas](https://arxiv.org/html/2609.01038) (Sep 2026) | Personas rate both variants 1 to 10 from screenshots | Personas built from behavioural data; 100 are enough | 0.75 to 0.90 on 40 tests, depending on the metric |
| [SimGym v1](https://arxiv.org/html/2602.01443v1) (Feb 2026) | Agents browse the live shop through the accessibility tree | The shop's clickstream; 600 agents per shop | 69% on 20 shops |
| [SimGym v2](https://arxiv.org/html/2605.19219v1) (May 2026) | The same, with screenshots added | The same | 77% on 50 shops (95% interval 66 to 87) |

What this means for our design:

- **We follow the first two papers.** They need only screenshots and personas. SimGym needs real traffic data, which a mock shop does not have.
- **A few browsing agents would be noise.** SimGym reached 67% with 50 agents, and fell to 44% with intent-only personas and 42% without session memory.
- **Personas matter.** In the September paper, a single generic-shopper prompt scored between 0.40 and 0.65. This answers "why not a single LLM call".
- **Order must be balanced.** Without it, SimAB's agents preferred the challenger 6 to 17 times more often.
- **Subtle changes are the weak spot.** Screenshots miss page speed, hover states and animations, and SimAB is less accurate on small differences. SimGym was validated on whole theme changes and add-to-cart only.
- **The lab is a filter, not a verdict.** At this accuracy some good variants will be rejected, so every drop stays reversible and the live test decides.

## Fit with the UiPath requirements

The revised design meets every requirement on the challenge slide. Working result is the criterion most at risk, because of scope.

### Why an agent

- **Not a regular program.** Competitor sites are unknown in advance and differ in structure, cookie walls and blocking.
- **Not a fixed workflow.** Which patterns get built, how many fix attempts a build needs, and whether a variant is revised, dropped or promoted all depend on results.
- **Not a single LLM call.** One call cannot build, test or deploy anything, and a single generic prompt scored near chance in the September paper.

### How intermediate results decide the next step

- The audit of our own shop decides which patterns are worth building.
- A failed build or smoke test decides what the builder fixes next.
- The personas' reasons decide how a variant is revised.
- The lab's confidence decides between promoting, dropping and asking the user.

### Scoring

| Criterion | Points | Status | What secures it |
| --- | --- | --- | --- |
| Working result | 30 | Achievable if scoped | 3 competitors, 3 to 4 patterns, a cached run as demo fallback |
| User value | 25 | Strong | Pitch a small shop with too little traffic to test many ideas live |
| Agent design | 20 | Strong with the loop | Revise loop, build retries, handling of blocked scrapes and cookie walls |
| Originality | 15 | Moderate | Synthetic A/B already exists; our contribution is the closed loop from competitor evidence to a gated live test |
| Usability and control | 10 | Strong | Four approval points and a run timeline showing each decision and its reason |

## Scope for 24 hours

The loop from pattern to live split is the core; competitor discovery is the safest part to simplify.

### Build order

1. Mock shop with feature flags and event tracking
2. Builder with the verification loop
3. Synthetic lab
4. Run timeline with approval points
5. Competitor and pattern analysis
6. Live split and dashboard

### First to cut

- Automatic competitor discovery: let the user paste competitor URLs.
- Mobile screenshots.
- Personas built from real purchase data: generate them synthetically.

### Risks

- The builder breaks the shop. The smoke test and retry limit contain this.
- Live scraping fails on stage. Keep a cached run as fallback.
- The lab returns "inconclusive" for small changes. Prefer visible, above-the-fold patterns.
- No real traffic within 24 hours, so the live test will not reach significance.

### Demo

- Show a QR code so the room generates real visits to the live split.
- State when the live test would reach significance at realistic traffic.
- Show the A/A check to make the lab credible.
- Walk the run timeline: each decision, its reason and each approval.

## Open decisions

- [ ] Shop stack: is the mock shop built yet, and in what? This determines how the builder works.
- [ ] Primary metric: add-to-cart is the suggestion, since it is the only metric SimGym validated.
- [ ] Lab thresholds: the probability above which a variant is promoted and below which it is dropped. The papers do not give values.
- [ ] Models: which vision model on OpenRouter runs the personas, within the team's credit budget.

## Tools

Every step except the live split has an off-the-shelf tool, so the team writes the loop and the prompts, not the plumbing. All of them were checked against their current docs on 13 Nov 2026.

| Step | Tool | What we use it for | Watch out for |
| --- | --- | --- | --- |
| Competitor discovery | [Exa](https://docs.exa.ai/reference/find-similar-links) | `findSimilar` takes our shop URL and returns similar sites; `search` covers category queries | Results mix in marketplaces and blogs, so filter by country and let the user confirm |
| Page capture | [Firecrawl](https://docs.firecrawl.dev/features/scrape) | One `scrape` call returns markdown, a full-page screenshot and JSON extracted to our pattern schema; `map` lists a site's URLs to find category, product and cart pages | Screenshot URLs expire after 24 hours: download them at once |
| Variant screenshots | Playwright | Screenshots of our own shop per flag URL, desktop and mobile | None |
| Smoke test and cookie walls | [Stagehand](https://docs.stagehand.dev/) | Natural-language `act`, `extract` and `observe` in a real browser: "add the first product to the cart", "dismiss the cookie banner" | Version 4 has no built-in agent API; we compose the steps ourselves |
| Variant builder | [OpenCode](https://opencode.ai/en/docs/cli) | `opencode run "<task>"` runs a coding agent on the repo without a UI, with an OpenRouter model | One git worktree per variant, so a failed build never touches main |
| Lab and all LLM calls | [OpenRouter](https://openrouter.ai/docs/guides/overview/multimodal/overview) | Chat completions with screenshot input and structured JSON output; the 100 persona calls run in parallel | Not every model accepts images; the models endpoint lists input modalities |
| Flags, live split, stats | Built by us | Our script assigns the variant by cookie and logs views, add-to-cart and checkout to our own database; the dashboard shows the conversion rate per variant | We write the statistics ourselves; a conversion rate with a confidence interval per variant is enough for the demo |
| Run timeline | [Langfuse](https://langfuse.com/integrations/gateways/openrouter) | Traces every LLM call with prompt, output and cost; OpenRouter's Broadcast setting sends traces with no code | Broadcast needs access to the OpenRouter account settings; otherwise use the Langfuse OpenAI wrapper |
| Orchestrator (optional) | [LangGraph with the UiPath SDK](https://docs.uipath.com/sdk/other/latest/developer-guide/using-agents-sdks) | The loop as a graph that pauses at each approval; deployable as a UiPath coded agent with approvals in Action Center | Only if time allows; plain code with a JSON state file also works |

To iterate fast:

- **Cache every scrape and screenshot on disk**, keyed by URL. Later runs read the cache, and the demo has its fallback.
- **Each stage reads and writes JSON files**, so any stage can be rerun alone.
- **Develop the lab with 20 personas**, then switch to 100 for the demo.
- **Generate the persona pool once** and store it.
- **Switch variants with `?variant=x`**, so lab runs need no redeploy.

## Sources

- [SimGym: Traffic-Grounded Browser Agents for Offline A/B Testing in E-Commerce](https://arxiv.org/html/2602.01443v1) (Feb 2026)
- [SimGym: A Framework for A/B Test Simulation in E-Commerce with Traffic-Grounded VLM Agents](https://arxiv.org/html/2605.19219v1) (May 2026)
- [SimAB: Simulating A/B Tests with Persona-Conditioned AI Agents for Rapid Design Evaluation](https://arxiv.org/html/2603.01024v1) (Mar 2026)
- [Data-Driven Persona-Conditioned Agents for A/B Test Simulation](https://arxiv.org/html/2609.01038) (Sep 2026)
