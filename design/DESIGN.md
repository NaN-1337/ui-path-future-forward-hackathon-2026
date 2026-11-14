# Splitpath design system

Splitpath is the main app: the console in `console/` where a user watches the product agent find competitor patterns, build variants, screen them in the synthetic lab and run the live A/B test. This file extracts its design system so other surfaces (presentation slides, one-pagers) look like the same product.

Sources of truth, in order:

1. `design/uipath-design-system/` holds the brand layer: `tokens.css`/`tokens.json`, the fonts, the components and `README.md` (voice, colour, type, pixels, logo rules).
2. `console/public/app.css` is the product layer, built on those tokens. Every rule below comes from one of these two.

If this file disagrees with them, the source wins. Update this file.

## Character

Splitpath has square corners everywhere, no drop shadows, white grounds and a Deep Blue sidebar. It looks flat, gridded and calm. Colour means *who* is acting, not decoration. Square pixels are the only graphic motif.

## Colour

### Brand palette (from `tokens.css`)

| Token | Hex | Use |
| --- | --- | --- |
| `--bright-white` | `#ffffff` | Canvas. Never an emphasis colour. |
| `--deep-blue` | `#182126` | Ink (`--ink`), sidebar ground, primary outline buttons, step numbers. |
| `--robotic-orange` | `#fa4616` | The one thing to act on: primary CTA, active nav bar, "waiting for you" status, the square full stop. |
| `--agentic-teal` | `#0ba2b3` | The agent's work: running state, agent notes, agent bars. |
| `--testing-purple` | `#8b288a` | Testing only: lab and live test. |
| `--offset-grey` | `#d9d9d9` | Lines and rules (`--line`), pixel fill on white. |
| `--bright-blue` | `#ccf2ff` | Agent tint (`--agent-tint`). |
| `--dark-blue` | `#1e6482` | Agent ink (`--agent-ink`). |
| `--slate-1` … `--slate-4` | `#a0aab9` `#646e78` `#3c464b` `#2d373c` | Sidebar text, dividers and active fill on Deep Blue. |
| `--neutral-1` | `#f6f6f6` | Subtle ground (`--bg-subtle`), raised surfaces. |
| `--neutral-4` | `#616161` | Muted text (`--ink-muted`). |
| `--purple-3` | `#721472` | Test ink (`--test-ink`). |

### Role colours (the core idea)

The header comment of `app.css` sets these four roles:

- **Teal = the agent's work.** `--agent` teal, `--agent-ink` dark blue, `--agent-tint` bright blue.
- **Ink/black = the user's approvals.** `--people` is black. The user approves at four points: competitors, patterns, go-live and the final winner.
- **Purple = testing.** Used for the lab and the live test: `--test` `#8b288a`, `--test-ink` `#721472`, `--test-tint` `#f7edf7`, `--test-tint-2` `#e9cfe9`.
- **Orange = the one thing to act on.** Ration it: one orange element per view.

A small square `.role` chip (8×8px, `role--agent` / `role--people`) marks who does each step.

### Functional status colours

These are not brand accents. Use them only for state.

| State | Mark | Ink | Tint |
| --- | --- | --- | --- |
| ok / done | `#1d7f4e` | `#145c38` | `#e6f3ec` |
| fail | `#a32200` (offset orange) | `#8a1d00` | `#fbebe5` |
| warn | `#f0a01e` | `#8a4b00` | `#fdf2df` |
| attention | `#fa4616` border | Deep Blue text | `#fff0ea` |

### Contrast limits

- Orange on white is 3.5:1 and teal on white is 3.1:1. Use them as text only at 24px or larger.
- Set small text in `--ink` (Deep Blue) or `--ink-muted`.

## Typography

| Role | Face | Console setting |
| --- | --- | --- |
| Display / headings | Poppins Bold 700 (SemiBold 600 for h3/h4) | `.h1` 30px/1.15, −0.035em · `.h2` 22px/1.2, −0.022em · `.h3` 16px/1.3 · `.h4` 15px |
| Brand headlines (marketing, slides) | Poppins Bold, −0.045em, line-height 1.115 | `headline-xl` 64 · `-lg` 48 · `-md` 32 · `-sm` 24 |
| Big numbers | Poppins Bold 64px, −0.045em (`data-point`) | Lab score `.bignum` uses 44px |
| UI and body | Inter Regular 400 / Bold 700 | Body 14px/1.5. Dense UI text 12.5–13.5px. Lede 15px muted, max 72ch. |
| CTA label | Poppins SemiBold, −0.025em | `.btn-cta` 15px |
| Code / ids | System mono stack (`--mono`) | Run ids and file names only |

Rules:

- Headlines are sentence case and end in a square full stop: wrap the stop in `.uip-stop`, which renders it in orange.
- A headline may colour one role word (agents teal, people ink). Use at most two colours plus the stop.
- Bold does the emphasis work: weights are almost all 700, with 400 for body. Don't add italics or all-caps eyebrows.
- Fonts live locally in `design/uipath-design-system/fonts/`: Poppins 600/700/900 and Inter 400/700/800. Don't load them from a CDN.
- Fallback is Arial. For PowerPoint use Arial Bold headlines, Arial Black data points and Arial body (`ppt-*` styles).

## Space, shape, depth

- Spacing scale: `--space-1` 4 · 2 8 · 3 12 · 4 16 · 6 24 · 8 32 · 12 48 · 16 64 (px).
- Console rhythm:
  - card padding 20px;
  - gaps between cards 16px;
  - page gutter 32px (24px under 1380px, 40px from 1700px).
- Corners are always 0 (`--radius-none`). No rounded buttons, cards or bars.
- No drop shadows. The only `box-shadow` uses are inset rules acting as borders. Examples: a 3px inset teal or purple edge marks a selected or test row, and a 1–2px inset ring marks a people-owned item.
- Structure comes from 1px `--line` (`#d9d9d9`) borders and from 3px coloured left edges:
  - `.note`: green ok, amber warn, orange-red fail, teal agent, black people;
  - active nav item: orange.

## Layout

```
+----------+--------------------------------------+-----------+
| sidebar  | topbar (56px)                        |           |
| 232px    +--------------------------------------+ activity  |
| Deep     | main: stage cards on white,          | rail      |
| Blue     | 32px gutter, max 1320px              | 360px     |
| nav,     |                                      | (agent    |
| run      |                                      |  feed)    |
| steps    |                                      |           |
+----------+--------------------------------------+-----------+
```

- Left-aligned throughout.
- The sidebar holds:
  - the brand: a 26px two-pixel mark (orange top-left, teal bottom-right) plus "Splitpath" in Poppins Bold 20px, −0.045em;
  - the nav: slate text, with an orange 3px left bar on the active item;
  - the run's step list with status icons.
- Breakpoints: 1700, 1440, 1380, 1180 and 760px. Under 760px the layout stacks to one column.

## Components (console)

- **Buttons.**
  - `.uip-cta` / `.btn-cta` is the primary action: orange fill, white label; hover `--orange-4`.
  - `.btn` is the secondary action: white with a 1px Deep Blue border and 13.5px bold label. Variants: `--sm`, `--ghost` (grey border), `--quiet` (no border, muted), `--danger` (fail tint on hover), `--attn` (orange border on attention tint).
  - Keep one primary button per view.
- **Status icon `.si`.** A 16px square, filled by state: done green, failed red, waiting orange, stopped slate, warn amber, pending outlined. *Running* is a 2×2 grid of teal pixels that step in opacity (1.2s, `steps()`); it's the only ambient motion.
- **Pills `.pill`.** A 1px currentColor border with a tinted fill and 12.5px bold text. Running uses teal tint, waiting has an orange border, done green, failed red.
- **Cards `.card`.** White, 1px line, 20px padding, square. `.card__head` sits on a baseline row. Grids: `.grid-2` and `.cards--3` (auto-fill, min 240px).
- **Notes and callouts.** A tinted strip with a 3px left edge in the role or status colour.
- **Steps `.steps`.** A 26px Deep Blue square holding the white Poppins step number, then the agent's action (14px) and the user's action (bold 13.5px). Use numbers only for the real six-step loop.
- **Meter `.meter`.** A flat bar with the value always shown as text.
- **Pixels `.px`.**
  - One 16px unit per composition, placed in diagonal or stepped runs, usually pinned to a corner of a card.
  - Fill is `--pixel-fill` (grey on white, slate on Deep Blue), with the odd teal or orange unit.
  - Never use white pixels, and don't make a Tetris board.

## Motion

- Motion is sparse and functional: the running-pixel loader, hover colour shifts, and `--ease: cubic-bezier(0.2, 0.7, 0.2, 1)` for panels.
- `prefers-reduced-motion` turns it off.
- No entrance animations in the console.
- Slides are the exception (`slides/motion.css`). Builds animate transform and opacity only, with ease-out `cubic-bezier(0.16, 1, 0.3, 1)`. The only transition motif is a pixel wipe in the dark slide ground.

## Voice

Plain, direct, peer-to-peer:

- Headlines are short declarative fragments ending in a full stop.
- CTAs are 2–3 words in sentence case (console uses "Start run", "Pick winner", "Resume", "New run").
- No emoji and no jargon.
- Name things by what the user sees: "competitors", "patterns", "variants", "lab", "live test", "winner".

## Using it on slides

- 16:9 canvas on `--bright-white`. Use full-bleed dark slides for section breaks or the title. Their ground is navy `#0e2e44` (`--ground` in `slides/deck.css`; Deep Blue read as grey on screen and Dark Blue was too light). Muted text, lines, pixels and slots on it are mixed from that colour. Black is allowed as the platform ground.
- Title: brand headline sizes (64/48px at 1920 wide), Poppins Bold, −0.045em, with an orange square full stop. Body: Inter 24px or larger.
- Keep the role colours as on screen:
  - teal for anything the agent does;
  - black/ink for the four human approvals;
  - purple for the lab and live test;
  - orange only for the single takeaway or ask on a slide.
- Data: one number per point (Poppins Bold), a short label, and a flat bar in orange or teal on a grey track. Use real figures from runs only.
- Pixels: at most one cluster per slide, one unit size, in a corner away from the logo.
- No logo file is bundled. Use the Splitpath two-pixel mark and the wordmark. Never redraw the UiPath logo; get it from the UiPath Brand Center.
- Screenshots of the console go in square-cornered frames with a 1px `--line` border and no shadow.
