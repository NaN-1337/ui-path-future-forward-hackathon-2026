# MessageBlock

The standard stack for a message: headline, subheadline, body, one call to action. It fixes the hierarchy and spacing so every hero, card and one-pager reads the same way.

```html
<div class="uip-message">
  <h2 class="uip-headline">Unlock smarter procure-to-pay with
    <span class="uip-agents">agentic automation<span class="uip-stop">.</span></span></h2>
  <p class="uip-subheadline">Reimagine finance</p>
  <p class="uip-body">See how agentic automation improves speed, accuracy, and efficiency.</p>
  <a class="uip-cta" href="/start">Get started</a>
</div>
```

**You provide:** the copy, the ground, and the `CTAButton` variant that matches that ground. Every part but the headline is optional.

- Headline: Poppins Bold (`Headline`). Subheadline: Urbane Rounded Medium, or `uip-subheadline--alt` (Poppins Semi Bold) where Urbane Rounded is not licensed. Body: Inter Regular.
- Lead with the benefit; keep body copy to two or three lines.
- Parts sit `space-4` apart; the block is at most 640px wide.
- Left-align. Centre only in a centred ad layout with the logo centred too.

Do not add a second CTA, an eyebrow in a new typeface, or a coloured subheadline.
