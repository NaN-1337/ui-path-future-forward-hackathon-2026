UiPath's identity is built from one unit, the pixel: square, solid, modular. Four colours carry it (Robotic Orange, Deep Blue, Bright White, Agentic Teal), three typefaces speak it (Poppins, Urbane Rounded, Inter), and colour itself has meaning: orange is robots, teal is agents, white or black is people.

## Voice

Write like a person talking to a peer: human, direct, warm, no jargon.

- **Friendly.** It is a conversation, not a lecture. Use contractions and "we" and "you".
- **Empathetic.** Start from what the reader needs and how the change feels to them, not from features.
- **Down-to-earth.** No showing off. Stay practical and grounded.
- **Engaging.** Say something the reader didn't know, with a twist worth repeating. Some humour is welcome.
- Get to the point: lead with the why and the benefit.
- Make it skimmable: short sentences, short paragraphs, white space, headers that earn the next line.
- Headlines are short, declarative fragments that end in a full stop: "Agents. Robots. People. All in sync." "From piloting to scaling." "Built to work with everything."
- CTA labels are two or three words in sentence case: "Try UiPath free", "Get started", "Register now", "Get the e-book".
- No emoji. Product names keep their trademark marks (UiPath Maestro™).

## Colour

Colour is about purpose, not prominence.

- `bright-white` is the canvas. It gives the other colours room; it is never an emphasis colour.
- `robotic-orange` is the hero. Use it for impact: headlines, CTAs, key highlights. Ration it so it still grabs attention.
- `deep-blue` and `agentic-teal` give contrast and structure. `deep-blue` is the ground for brand content; `black` is the ground for platform-specific content.
- Secondary and tertiary colours support: they guide the eye, separate sections and colour charts. They never compete with the primaries.
- `testing-purple` and `purple-1` to `purple-4` appear only in testing-related content.

**Roles.** When a story involves agents, robots and people, colour the words: `agents` (teal) for agents, `robots` (orange) for robots, `people` for people (white on dark grounds, black on white and light grounds). Use this in headlines and key phrases only, at 24px or larger; `robotic-orange` and `agentic-teal` are 3.5:1 and 3.1:1 on `bright-white`, too low for body copy. Set small text in `ink`.

**Grounds.** Three themes carry the page grounds: Bright White (`light`), Deep Blue (`deep`) and Black (`black`). `surface`, `ink`, `ink-muted`, `rule`, `people`, `pixel-fill` and `focus` change with the theme; the brand palette does not. For a panel in another brand colour use a `uip-ground--orange`, `--teal`, `--bright-blue`, `--deep`, `--black` or `--white` class, which re-points the same tokens.

**Combinations.**

- Cool tints (`bright-blue`, `teal-1` to `teal-4`, `dark-blue`) go with `agentic-teal`; warm tints (`orange-1` to `orange-4`, `offset-orange`) go with `robotic-orange`.
- Cool and warm can meet when they differ clearly in lightness. Check legibility whenever bold colours are layered.
- Pair saturated colours with `deep-blue`, `black` or `bright-white`.
- Do not introduce accent colours from outside the palette.

**Gradient.** One gradient exists: linear, `robotic-orange` at 0%, `bright-white` at 50%, `agentic-teal` at 100% (class `uip-gradient`). It is for outlined-pixel strokes and Creative Studio artwork, not for backgrounds or buttons.

**Known low-contrast pairs kept from the brand book.** White text on a `robotic-orange` fill (the primary CTA, text on orange grounds) is 3.5:1; white on `agentic-teal` is 3.1:1. Both pass only for large type. Keep such text at 24px or more where you can, and use `deep-blue` on teal for anything smaller.

## Typography

- **Headlines:** Poppins Bold, sentence case, tracking -45 (`-0.045em`), tight leading. Styles `headline-xl` to `headline-sm`.
- **Campaign headlines:** Poppins Black, ALL CAPS, tracking -45, leading 120 on 140. Styles `campaign-xl` to `campaign-md`. For large-scale campaign work, not everyday material.
- **Subheadlines:** Urbane Rounded Medium, sentence case, auto leading (`subheadline`). Urbane Rounded is a paid Adobe Fonts face and is not bundled; without a licence the family falls back to Poppins. On the web, Poppins Semi Bold or Bold is the approved alternative (`subheadline-alt`).
- **Body:** Inter Regular (`body-lg`, `body`, `body-sm`, `caption`); Inter Bold for emphasis.
- **Full stop.** Headlines end in a square full stop, not Poppins' round one. Wrap the final stop in `uip-stop`. The stop may take a brand colour to match or contrast the copy; use that for distinction, not decoration.
- A headline may switch colour by line or phrase (deep blue then orange, white then teal). Keep to two colours plus the stop.
- Check that ascenders and descenders on tightly leaded lines do not collide.
- **PowerPoint and fallback:** Arial. Arial Black for data points, Arial Bold for headlines (line spacing 0.8), Arial Regular for body (line spacing 1.0). Styles `ppt-data`, `ppt-headline`, `ppt-body`. Arial is also the backup wherever the brand fonts cannot load.
- **Canva:** Inter Extra Bold headlines (tracking -45, no full stop at the end), Inter Regular for subheadline and body. Keep each template's preset fonts.
- **Chinese:** Noto Sans TC (Traditional) and Noto Sans SC (Simplified), Bold and Regular.

## Calls to action

Use the `CTAButton` component. Label in Poppins Semi Bold (`cta`), sentence case, tracking -25, two or three words, with equal padding around the text. Where Poppins is unavailable use Inter Bold (`cta-fallback`) with the same rules.

Pick the variant by the ground it sits on:

| Ground | Button |
| --- | --- |
| `bright-white` and light grounds | `robotic-orange` fill, white label |
| `robotic-orange` | `bright-white` fill, `deep-blue` label |
| `agentic-teal` | `deep-blue` fill, white label |
| `deep-blue`, `black`, photography | white outline, white label |

## Pixels

Pixels are the graphic system: square units on one grid that bring structure and rhythm. Treat them as a metaphor for automation, not as decoration.

- One pixel size per composition (`pixel-unit`), all on the same grid. Do not mix large and small at random.
- Build flow: diagonal runs and stepped clusters that lead the eye to the message. If it looks like a Tetris board, start again.
- Fill by ground: `pixel-fill` on `surface` (`offset-grey` on white, `slate-4` on Deep Blue), `teal-1` on `bright-blue`, `teal-4` or `teal-3` on `agentic-teal`, `orange-4` or `orange-3` on `robotic-orange`. Large pixels in `robotic-orange`, `agentic-teal` or `deep-blue` may build a composition on white.
- Never use white pixels: they fight white logos and white text.
- Pixels may sit on photos and dark grounds when they add impact. If solid pixels are already in the layout, use `OutlinedPixels` on the image instead of repeating them.
- **Outlined pixels** hold or frame a few words. Outline colour matches text colour (white with white, black with black); the gradient stroke works with either. The message stays dominant. Reserve them for high-impact formats.
- Pixels anchor speaker headshots and separate content areas; show at most four speakers in one composition.

## Logo

No logo file is bundled. Take the corporate logo and the glyph from the UiPath Brand Center and add them to the Logos asset group; until then, components show the name in plain type in a `uip-logo-slot`. Never redraw, retype, recolour, stretch, crop or rotate the logo.

- **Versions:** white-out on coloured grounds and photography; black on white or light grounds. The all-orange logo is digital-only, for places that flip between light and dark mode (email signatures); never in print.
- **Clear space:** the height of the logo's "U" on every side; more in dense layouts.
- **Minimum size:** 80px wide on screen, 1in (25mm) in print.
- **Position:** any of the four corners, or centred at the top or bottom, aligned to the layout grid. Keep ad text no higher than the bottom of the logo.
- **On photography:** white-out version in a darker, calm corner.
- **Never:** place it on `teal-1`; recolour it beyond the white, black and all-orange versions; outline, extrude, rotate or stretch it; crop it down to "Ui"; crowd it with other graphics.
- **Glyph:** only in small UI spaces where the brand is already established (app icons, favicons, internal tools), at 128, 64 or 32px. Use the square-cornered glyph for profile images on third-party apps.
- **Lockups and co-branding:** lockups are made only by UiPath Creative Studio. Co-branding always uses the corporate logo, with a dividing line between partners, balanced by visual weight.

## Icons and Otto

- Icons are line icons from the UiPath icon library (also in the PowerPoint template). None are bundled; do not substitute another icon set without flagging it.
- Pair icon and ground by role: the agent-face icon on `agentic-teal`, the robot-face icon on `robotic-orange`, the human icon on `bright-white` or a light neutral. See `RoleTile`.
- Otto, the brand avatar, appears only in community programmes, developer-facing events and internal communications. Never as filler or background; match his expression to the tone; never rotate, crop or distort him. No Otto artwork is bundled.

## Photography

- Real subjects, places and situations. Natural, candid, not staged or over-polished.
- Three subjects: urban landscape (clear perspective), nature (a focal point or leading lines; no generic landscapes), people (collaboration, focus, curiosity).
- Strong composition, real contrast, and open space for headlines, pixels and the logo.
- Avoid cluttered crops, washed-out images and accent colours from outside the palette.

## Layout

- Square corners everywhere (`radius-none`). No shadows.
- Build on a grid; let alignment and white space do the structuring.
- Space with `space-1` to `space-16`; keep `space-8` between the edge of an ad or tile and its logo and text.
- Charts and data points use colour to mark the key insight, not to decorate: `robotic-orange` or `agentic-teal` on a `rule` track, with the number always shown as text.
