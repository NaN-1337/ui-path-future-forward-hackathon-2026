# AdTile

A square ad or social tile: one ground colour, the logo in a corner or centred on an edge, a headline, and at most one supporting line or call to action.

```html
<div class="uip-ad uip-ground--teal">
  <span class="uip-ad__logo uip-ad__logo--tl uip-logo-slot"><img src="uipath-logo-white.svg" alt="UiPath"></span>
  <h2 class="uip-headline uip-headline--md">Built to work with
    <span class="uip-white">everything<span class="uip-stop">.</span></span></h2>
  <a class="uip-cta uip-cta--dark" href="/start">Get started</a>
</div>
```

**You provide:** a `uip-ground--*` class, the official logo file inside `uip-logo-slot` (white-out on coloured and dark grounds, black on white), the headline, and optionally one supporting line, one `CTAButton` and one `Pixels` cluster.

- Logo position: top right by default; `uip-ad__logo--tl`, `--tc`, `--bl`, `--br`, `--bc` for the other approved spots. With a bottom logo add `uip-ad--logo-bottom` so the text starts at the top.
- The tile keeps `space-8` between its edge and the logo and text. Keep text no higher than the bottom of a top logo, and give the logo clear space of its own "U" height.
- Until the logo file is added to the Logos assets, the slot shows the name in plain type. That stand-in is not the logo; never ship it.
- Headline colours on orange: `deep-blue` with one phrase in white. On teal: `deep-blue` with one phrase in white. On Deep Blue: white with role colours. On white: black or `deep-blue` with `robotic-orange`.
- Choose the `CTAButton` variant for the ground.
- One pixel cluster at most, in a corner away from the logo.

Do not place the logo on `teal-1`, crowd it with pixels, or stack several messages in one tile.
