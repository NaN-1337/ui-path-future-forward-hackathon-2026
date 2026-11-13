# Headline

Headlines in Poppins with tight tracking and the square full stop. Two voices: everyday (Poppins Bold, sentence case) and campaign (Poppins Black, all caps).

```html
<h2 class="uip-headline">From piloting<br>
  <span class="uip-robots">to scaling<span class="uip-stop">.</span></span></h2>

<h2 class="uip-headline uip-headline--campaign">
  <span class="uip-agents">Agents<span class="uip-stop">.</span></span><br>
  <span class="uip-robots">Robots<span class="uip-stop">.</span></span><br>
  <span class="uip-people">People<span class="uip-stop">.</span></span></h2>
```

**You provide:** the words, the heading level, the line breaks, and a ground (`surface` by theme, or a `uip-ground--*` panel).

- Sizes: `uip-headline--xl` (64px), default (48px), `--md` (32px), `--sm` (24px). Campaign: `--xl` (96px), default (64px), `--md` (40px).
- Write campaign headlines in normal case in the markup; the class upper-cases them.
- Wrap every closing full stop in `uip-stop` so it renders square. Keep the "." inside the span.
- Colour by role with `uip-agents`, `uip-robots`, `uip-people`; use `uip-ink` for the rest. Two colours plus the stop is the limit.
- The stop may take a different brand colour from its line for distinction.
- Break lines yourself. Short lines stack best; check that descenders and ascenders do not touch.
- Use campaign style for large-format campaign work only. Everyday pages, documents and UI use the Bold sentence-case headline.

Do not set headlines in Inter (Canva templates excepted), track them loosely, or end them with a round full stop.
