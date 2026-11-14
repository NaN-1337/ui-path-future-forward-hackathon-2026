# Console design system: rules for every agent

Read this before you touch `console/public/`. Several agents rewrite pages in parallel. These rules keep the pages from clashing. A rule says "never"? Then it means never. If a rule blocks you, propose a change in your report. Do not work around it.

The look stays as it is: UiPath tokens, square corners, no shadows, Poppins headings and Inter for UI text. Quality comes from finish: interactions, loading states, motion and grouped data. It does not come from new decoration.

## 1. Who owns which file

| File | Owner | You may |
|---|---|---|
| `public/css/pages/<page>.css` | that page's agent | edit, if you own the page |
| `public/js/views/<page>.js` | that page's agent | edit, if you own the page |
| `public/css/tokens.css`, `base.css`, `shell.css` | design system | propose only |
| `public/css/components/*.css` | design system | propose only |
| `public/app.css` (the @import list) | design system | propose only (it may only gain one line for a new page) |
| `public/js/ui.js`, `dom.js`, `dropdown.js`, `fold.js`, `explain.js`, `app.js` | shared | the smallest possible edit, listed in your report |

These are the pages, and the views that each CSS file styles:

| CSS | View(s) |
|---|---|
| `overview.css` | `overview.js`: Overview (`/`: key figures, needs your input, changed automatically, live tests, agents working, next scheduled runs, recent runs) and Runs |
| `shops.css` | `shops.js`: Shops (`/shops`: the catalogue and the Add a shop drawer) and a shop's page (`/shops/<id>`); the health line |
| `run.css` | `run.js`: run header (with the Research and Activity log links), pipeline (the step navigation), Runs list in the sidebar |
| `feed.css` | `feed.js`: activity rail, Activity log |
| `stages.css` | `stages.js`: Competitors, Captures, Patterns, Variants |
| `lab.css` | `lab.js` |
| `live.css` | `live.js` |
| `approvals.css` | `approvals.js` and `split.js`: the four approval panels |
| `how.css` | `how.js` |
| `research.css` | `research.js` |
| `history.css` | `history.js` |
| `connections.css` | `connections.js` |

Each CSS file's header lists the classes it owns.

- **Prefix every new class with your page:** `.lab-…`, `.hist-…`, `.live-…`. Never add an unprefixed class in a page file.
- **Select only your own markup.** A page file never selects a component class on its own (`.btn {…}`, `.card {…}`, `.dd__btn {…}`). A page file never selects another page's classes.
- **Layout of a component inside your page is fine:** `.lab-grid .card { grid-column: span 2 }`. Width, grid placement and margins are allowed. Restyling it is not: no colour, border, font or padding changes. Is the component wrong? Then propose the fix to the component.
- **No `!important` and no `#id` selectors in page CSS.**
- **Need a new page?** Create `css/pages/<page>.css` with the header and add one `@import` line at the end of `app.css`.

## 2. Tokens: no raw values

Use only `var(--…)`. Never use a hex, rgb or hsl colour in a page file.

| Need | Use |
|---|---|
| Text size | `--text-xs` 12, `--text-sm` 13, `--text-md` 14 (body), `--text-lg` 16, `--text-xl` 20, `--text-2xl` 24, `--text-num` 44 (one hero number) |
| Headings | the classes `.h1`–`.h5` and `.lede` (base.css), never font sizes of your own |
| Line height | `--lh-tight` (headings, numbers), `--lh-snug` (labels), `--lh-body` |
| Spacing | `--space-1` 4 … `--space-16` (UiPath scale). Use `--gutter` for page padding |
| Motion | `--dur-instant` 80ms (hover, border), `--dur-fast` 140ms (open/close), `--dur-base` 220ms (content arriving), `--dur-slow` 360ms (panels); `--ease-out`, `--ease-in-out`; `--stagger` 40ms and `--rise` 6px (cards arriving together), `--dur-count` 600ms (KPI count-up) |
| Accents | `--accent-{attn,live,agent,auto,spend}` (+ `-ink`, `-tint`): Overview and Shops only, see below |
| Key figure | `--text-kpi` 32px: the four figures of the Overview's key-figure band |
| Layers | `--z-raised`, `--z-sticky`, `--z-topbar`, `--z-dropdown`, `--z-panel`, `--z-explain`, `--z-modal`, `--z-toast`. Never a z-index number |
| Controls | `--control-sm` 34px (toolbars, filters), `--control-md` 38px (forms) |
| Borders | `1px solid var(--line)` (structure), `var(--line-soft)` (inside a card), `--border-field`, `--border-strong` (an open or selected surface) |

Colour has a meaning. Never use colour as decoration.

| Colour | Means |
|---|---|
| Teal `--agent*` | the agent did this |
| Ink `--people`, black | you, the human |
| Purple `--test*` | testing: lab, live split |
| Orange `--attn-tint`, `.btn--attn`, `.uip-cta` | the ONE action that needs you now. At most one per screen |
| `--ok*`, `--fail*`, `--warn*` | outcome only |

**Accents (Overview and Shops only, owner decision 2026-11-14).** The owner found Overview and Shops too bland, so those two pages (and the drawer, kpi and site-frame components they use) may colour an icon tile, a key figure or a bar by its meaning, with the `--accent-*` tokens: `attn` (needs you, orange), `live` (live tests, purple like all testing), `agent` (agents working, teal), `auto` (automatic: schedules, autopilot), `spend` (AI spend, neutral). Each has a solid, an `-ink` (text/icon on its tint, ≥ 4.5:1) and a `-tint`. Every other page keeps the rule above. A shop's own colours (its palette swatches and mark on Shops) are data from its theme, set as computed inline values, never console colours.

Is a token missing? Propose it. Do not hard-code it.

## 3. Components: use these, do not rebuild them

**Navigation.** Pages are in the sidebar; Runs is its last item and opens to every run. Inside a run, the pipeline is the only step navigation: each node opens the page of the same name (Competitors, Captures, Patterns, Variants, Lab, Live test, Winner). Views that are not steps (Research, Activity log) are links in the run header. Use these names everywhere a step is named.


| Need | Use | Where |
|---|---|---|
| Choose one of several | `dropdown({ id, label, value, options, attrs, size })` | `js/dropdown.js`, `components/dropdown.css` |
| Button | `.btn` (+ `--ghost`, `--quiet`, `--sm`, `--attn`, `--danger`), `.icon-btn`, `.uip-cta` for the main action | buttons.css |
| Run or stage state | `statusIcon(state)`, `statusPill(status)` | ui.js, status.css |
| Short label | `chip(text, tone)`; `.tag`, `.role` | status.css |
| Label-over-value numbers | `<dl class="stats"><div><dt>Label</dt><dd>Value</dd></div></dl>` | data.css |
| Box | `.card` (+ `.card__head`), `.note--*`, `.callout`, `.empty-card` | surfaces.css |
| Table | `.table` inside `.table-card`, `.row-link` | table.css |
| Screenshot | `.shot`, `.compare`, `.thumb`; the lightbox opens through `gallery.js` | media.css |
| Modal, toast, tooltip | `.modal`, `.toast`, `.tip-wrap` + `.tip` | overlays.css |
| Form | `.field` (+ `__hint`, `__error`), `.seg`, `.switch`, `.check`, `.disclosure` | forms.css |
| Loading | `statusIcon('running')`, `skeleton()`, `.btn.is-busy` | ui.js, loading.css |
| Code | `.codebox`, `.codeview` | code.css |
| Explain marker | `xp('topic')` | explain.js |
| Card with more than its essentials | `foldButton(key, { name, where })` + `foldBody(key, html, { where, cls })` | `js/fold.js`, `components/fold.css` |
| A task opened on demand, over the page (Add a shop) | `.drawer-scrim` + `<section class="drawer" role="dialog" aria-modal="true">` with `.drawer__head/__body/__foot`; app.js traps Tab and closes on Escape, focus returns to the opener. A bottom sheet on phones | `components/drawer.css` |
| Key figures that belong together | `.kpis > .kpi.kpi--{attn,live,agent,auto,spend}` (icon tile `.kpi__ic`, `.kpi__value` with `data-count` for the count-up, `.kpi__sub`, `.kpi__bars` day bars, `.kpi__pulse` for something live); `.is-on` fills the icon tile when the figure is not zero. One band, never four cards | `components/kpi.css`, `js/motion.js` |
| A shop's home page | `siteFrame({ thumb, host, name, small })`: a browser frame around `/api/shops/<id>/thumb`; without a thumbnail its initial and a globe | `js/ui.js`, `components/frame.css` |
| Cards arriving together | `.rise` with `style="--i: n"` (0–8): a short staggered rise, on insertion only | `components/frame.css` |

**Dropdown.** `dropdown()` is the only select control. Never render a `<select>` and never use `appearance: none` on one. Options are `{ value, label, hint?, group?, button? }`:

- `hint` is one muted line under the label, such as a status or a date.
- `group` puts adjacent options under a heading, for example runs grouped by shop.
- `button` is shorter text for the closed state.

The hidden native select carries your `data-*` attrs and fires a bubbling `change`, so handlers in `app.js` work unchanged. While a dropdown is open it holds `data-morph-skip`, so polling never closes it. Give it a stable `id` that is unique on the page.

## 4. Interaction

- Every clickable thing has a hover state, a `:focus-visible` state (the global focus ring, never removed) and a disabled state.
- Hover changes the border or the background, never the size or position.
- Pressing a button that starts work sets `.is-busy`, sets `disabled` and changes the label to the verb in progress ("Reloading…"). It never just freezes.
- Keyboard: anything a mouse can do, Tab plus Enter/Space can do. Escape closes the top-most layer. `?` is reserved for Explain.
- Pointer targets are at least `--control-sm` (34px) high on desktop and 40px on mobile.
- Text that can be long truncates with an ellipsis and has a `title` attribute. It never wraps a button or chip onto two lines.

## 5. Loading states

There are three tools. Use nothing else.

1. **The agent is working on it:** `statusIcon('running')`, the 2×2 pixel loader, next to the words that say what it is doing ("Reading the history book…").
2. **First load of a panel whose shape you know:** `skeleton({ lines, title, block })`, in the same box the content will fill, so nothing jumps when it arrives. Show it only when the wait can exceed about 300ms.
3. **An action is in flight:** `.btn.is-busy`.

Never use a sweeping shimmer gradient, a centred page spinner, or a blank screen. Content that arrives can take `.arrive` once; the morph only adds it to new nodes, so it does not repeat on polling.

## 6. Motion

- Motion explains a change of state: open/close, arrive, move. It is never decoration and never loops, except the pixel loader and skeletons.
- Use durations and easing from the tokens only. Enter uses `--ease-out`. Do not animate exits; remove the element.
- Animate only `opacity` and `transform`, plus `border-color`/`background-color` on hover. Never animate `width`, `height`, `top` or `left`.
- Never animate on every poll. A re-render must look still unless the data changed.
- `prefers-reduced-motion` is handled globally in base.css. Do not override it. (`.rise` turns its delay off there too: a delay is not shortened by the global rule.)
- Geist-style, for the Overview and Shops: quick (`--dur-base`), ease-out, interruptible; cards that arrive together rise a few pixels in a short stagger; KPI figures count up only when their value changed (`js/motion.js` remembers the last value, so polling never replays it); the drawer slides in, nothing animates out. The only loops besides the pixel loader and skeletons: the live pulse square (`.kpi__pulse`, the Overview's live tag) and the current-step square of a working agent, both stepped like the pixel loader.

## 7. Grouping data

- **One screen, one question.** The page head says what the screen is for; `.lede` is one sentence.
- **Numbers that belong together** go in one `.stats` row, label over value, with tabular figures. Never put four numbers in four separate cards.
- **Group by what the user decides on, not by file.** Runs go by shop. Events go by step. Variants go by idea.
- **Order inside a group:** what needs you first, then running, then done. Within each of those, newest first.
- **Fold heavy cards.** A card that carries more than what you decide on shows the essentials and a Details button (`fold.js`); the rest opens underneath. Keep the button in one place so opening never moves the card's head. Never fold away what an approval needs to be decided, and keep a card's Explain marker on its folded part. Open/closed is remembered per card for the browser tab.
- **One level of boxing.** Never put a card inside a card. Inside a card, separate parts with `--line-soft` and spacing.
- **Empty states** say what will appear here and what makes it appear, in one sentence (`.empty-card`, `.empty`).

## 8. Never

- Never use `<select>`, a native-looking control, or a custom scrollbar of your own. Scrollbars are global, in base.css.
- Never use `border-radius` above 0, `box-shadow` used as elevation (inset 1–3px lines are allowed), or gradients.
- Never add new colours, new fonts, new font sizes, or a `z-index` number.
- Never use a coloured `border-left` accent as decoration.
- Never use inline `style=""` for anything but a computed value (a width %, a position).
- Never edit a file you do not own. Never "fix" another page's CSS from yours.

## 9. Explain mode is part of the change

Any new or changed panel, field or number needs its Explain topic in `js/explain.js`. The topic says what it is, how the agent produced it, what the numbers mean, and which `runs/` files it comes from. Add the topic's `xp('key')` marker next to its heading. If the change alters the agent's process, update `js/views/how.js`. A UI change without Explain coverage is not done.

## 10. Before you hand in

1. Snapshot the styles before your change and after it, with the dev console running (`npm run dev`, console on port 4100):
   ```
   node console/test/style-guard.mjs snap /tmp/before.json   # before your change
   node console/test/style-guard.mjs snap /tmp/after.json    # after
   node console/test/style-guard.mjs diff /tmp/before.json /tmp/after.json
   ```
   Changes may appear only on your own screens. A change on another page means you broke the ownership rules: fix it. Small width changes from live timers are noise. Is Playwright's browser missing? Then set `CHROME=/usr/bin/google-chrome`.
2. Run `npm test` and `node scripts/fake-e2e.js`.
3. Look at your screens at 1440×900 and 390×844, and with Explain on.
4. Your report lists the files you changed and any shared-file edits. It also lists component or token changes you propose rather than make.
