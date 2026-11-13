# CTAButton

The call-to-action button: a square-cornered block with a two- or three-word label in sentence case. Pick the variant by the ground the button sits on, not by preference.

| Ground | Classes | Looks like |
| --- | --- | --- |
| `bright-white`, light grounds | `uip-cta` | `robotic-orange` fill, white label |
| `robotic-orange` | `uip-cta uip-cta--white` | white fill, `deep-blue` label |
| `agentic-teal` | `uip-cta uip-cta--dark` | `deep-blue` fill, white label |
| `deep-blue`, `black`, photography | `uip-cta uip-cta--outline` | white outline, white label |

```html
<a class="uip-cta" href="/trial">Try UiPath free</a>
<button type="button" class="uip-cta uip-cta--outline">Get started</button>
```

**You provide:** the label, the element (`a` or `button`) and the variant that matches the ground.

- Label: Poppins Semi Bold, tracking -25, sentence case, two or three words. No full stop.
- Add `uip-cta--inter` where Poppins cannot load (social, Canva, some web contexts): Inter Bold, same tracking, casing and padding.
- Padding is one cap-height on every side of the label; it scales with `font-size`. `uip-cta--lg` sets 20px.
- One CTA per message. Do not stack two filled buttons.
- The white label on `robotic-orange` is 3.5:1, kept from the brand book. Prefer `uip-cta--lg` where the button is the main action.
- Focus shows a solid 2px ring, offset 2px. The brand book defines no hover or pressed state; none is styled.

Do not round the corners, add icons or shadows, or invent other colour pairs.
