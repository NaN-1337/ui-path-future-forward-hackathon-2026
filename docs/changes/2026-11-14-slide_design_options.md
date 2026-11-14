# Slide design options

- **Date:** 2026-11-14
- **Type:** Added
- **Milestone:** —

## What changed
- `slides/index.html` is an HTML deck with 20 design options (1A to 9B) for a 5-minute pitch: title, problem, the loop, approvals, stack, lab, live test, demo and close.
- On a phone the options stack for review; tap one, or press Present, to show them one at a time.
- The design system extracted from the console is now in `design/DESIGN.md`, and the slides follow it with local fonts, square line icons and role colours.
- The deck has its own slide engine (`slides/deck.js`, `slides/motion.css`). Moving between a white slide and a dark one plays a pixel wipe; slides on the same ground crossfade. Headline words rise in turn, the orange stop lands last, and the rest of the slide builds in reading order. Swipe, tap or use the arrow keys; `#n` opens slide n.
- New slide 2C explains an A/B test with one documented shop test: Muc-Off's bicycle page, shown as large A and B screenshots, with +106% sales for B. The source and caveats are in `slides/shots/ab/SOURCES.md`.
- The team name is set to Team 1337, and the hackathon line is gone from the title slides.
- Dark slides now use navy `#0e2e44` instead of Deep Blue, which looked grey (Dark Blue was tried and was too light). One variable, `--ground`, sets it, and muted text, lines and slots follow it.
- The deck is now in Romanian, with a friendly and slightly funny tone, and has 4 slides: the opener (SplitPath, the agentic A/B testing platform), what an A/B test is (Muc-Off), why it matters (slow, hard, expensive, the market size and what is missing), and the close, without the repo link. The 20 design options moved to `slides/options.html`. Sources for the figures are in `slides/SOURCES.md`.
- On the A/B slide, the unchanged top of each page dims after the screenshots appear, so the part that changed (category menu in A, products in B) stays lit. The purple outline around B is gone.
- Romanian letters now render in the deck's own fonts. The design-system font files hold basic Latin only, so ă, ș and ț fell back to a system font. `slides/fonts/` adds the Latin Extended part of Poppins and Inter (Fontsource, OFL licence), loaded through `unicode-range` in `slides/deck.css`. Two headlines were rebalanced because the real letters are wider.
- Shorter headlines and plainer Romanian: "A sau B? Decid clienții.", "Merge, dar durează cât o renovare.", "Tu dai OK. Agenții fac restul." The descriptions say one thing each, in everyday words.
- Slide 2 now uses a generated example on our Poteca demo shop instead of Muc-Off: B shows shipping, delivery and returns under the add-to-cart button, using only facts from `shop/data/facts.json`. The +12% add-to-cart figure is illustrative and the slide says so. Everything except that box dims, and the A/B labels sit at the top so they cover nothing. The Muc-Off screenshots stay for `slides/options.html`.
- Slide 2 now shows a real test with its original screenshots: the EA SimCity pre-order page (2013). A had a large "$20 off" banner; B removed it and drove 43% more purchases. The rest of each page dims, so the banner in A and the raised buy buttons in B stay lit. Earlier drawn and generated versions were dropped because they were hard to follow.
- Later copy edits: "1337 Team"; slide 2 asks "Care variantă de site aduce mai multe vânzări?"; slide 3 asks "Cum se fac în prezent testele?", keeps "1 din 3" as the success rate, says the cost also includes paid ads for traffic, and centres the market value without the "Ce lipsește" note, larger and in the middle of the free space under the cards; "Agenții" is orange on the closing slide.
- Five slides now explain the product (without a set number of competitors; step 3 on slide 4 is about the synthetic test and gives each variant a probability; in step 4 you approve the most likely ones for the real test; the pattern list moved into step 1, as what rivals use to sell more), taken from the code on main: what SplitPath does (4 steps), how it is built (agent, stages, files, shop, OpenRouter, with the revise loop), what the agent decides alone and the four approvals you give, why it works (full loop, self-checking builder, no invented claims, every decision explained), and the synthetic lab (personas per shop, blind screenshot votes across 7 model families, 12 browsing sessions, the 0.20 / 0.80 decision scale, A/A, and the honest note that such panels get the direction right about 7 times in 10). The deck now has 9 slides; costs in dollars are left out.
- The architecture slide now shows the five stages in a row: on each stage, what the agent decides alone, and below them the four points where you approve, plus the revise loop from the lab back to the builder. The console/agent split, the `runs/` box and the separate "agent vs you" slide are gone, so the deck has 8 slides.
- On the architecture slide, each stage shows the logos of the tools and AI models it uses (`slides/logos/`, Simple Icons and LobeHub Icons, sources in `slides/SOURCES.md`) instead of their names, and the legend is gone. The "pick the winner" box is gone from that slide, so it shows three approvals.
- Slide 5, discovery: the agent line no longer mentions blocked sites; it now says the agent picks the right rivals itself.
- Slide 5, patterns: the agent line now says it finds what rivals have and you do not, then ranks it.
- Slide 5, builder: the agent line is simpler, it generates a variant from one pattern.
- Slide 5, synthetic lab: the agent line now says it simulates shoppers who vote on the variants.
- Slide 5: each logo now has the technology name next to it, two per row; the flow sits a little higher and the approval boxes a little lower so they do not touch the cards.
- Slide 5 title is now "Arhitectura din spate."
- New slide 06, "Cel mai tare: se corectează singur": the builder, its 5 checks, the synthetic lab and the decision in a row, with the two loops (a failed check goes back to the builder up to 3 times; an unclear lab result sends the shoppers' objections back for a rewrite), and three strong points from the code: a vision design check, browsing that can veto a vote win, and asking you when the models disagree. The deck now has 9 slides.
- Slide 5: one technology per row; the lab card shows only OpenAI, Claude, Gemini and Meta Llama.
- The "Cel mai tare: se corectează singur" slide and the four-point "De ce merge" slide are removed: they were hard to follow. The synthetic lab is now slide 06 and the deck has 7 slides.
- The synthetic lab slide is rebuilt around one number: "Fiecare variantă primește o probabilitate." The builder agent makes the variant, AI shoppers compare it with the original, it gets a probability (0,86 as an example), and the 0,20 / 0,80 scale says what happens next: drop, back to the builder agent with the shoppers' reasons, or to you for OK. The three text columns and the footnote are gone.
- The lab slide gets back some detail, kept short: the builder agent card lists 5 automatic checks, up to 3 attempts and only real shop facts; the AI shoppers card shows 20+ blind screenshot votes and 12 shopping sessions, generated from your catalog across 7 model families; under the probability, votes and in-shop behaviour are combined, about 2 minutes per variant.
- The probability version of the lab slide is dropped. The lab slide is back to the earlier three columns, clearer: "Lab sintetic: cumpărătorii AI votează primii.", one short line per column (shoppers from your catalog, screenshot votes, browsing the shop), big numbers 20–100, 7 and 12, and the 0,20 / 0,80 scale whose middle now reads "înapoi la agentul builder, cu motivele cumpărătorilor". The note is one line.
- The lab slide scale has no numbers now (no 0,20 / 0,80 ticks). It explains in words what happens: "Nu le place" → drop the variant, "Neclar" → back to the builder agent with the shoppers' reasons, "Le place clar" → to you for OK.

## Why
The team needs to pick a slide look before writing the final story.

## Notes
Number slots are grey blocks until a real run exists in `runs/`. The console screenshots come from fake e2e data and are labelled that way. Only transform and opacity animate. With reduced motion on, slides switch instantly.
