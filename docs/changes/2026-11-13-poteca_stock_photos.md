# Poteca shop: photos and new brand design

- **Date:** 2026-11-13
- **Type:** Changed
- **Milestone:** —

## What changed
- All 12 products, the home hero and the three category tiles show photos instead of flat SVG illustrations.
- Product photos share one look: cut out, recoloured to the catalog colour, on the card background with a soft shadow.
- Category pages open with a lifestyle banner.
- New brand look built on Romanian trail markers: a red band is the logo and favicon, and each category has its own marker (red band, yellow triangle, blue dot) on signpost-shaped tiles. Type is Barlow, with Barlow Semi Condensed for headings. The page is plain white with near-square corners, the hero headline sits on a white plate over the photo, and the footer is light.
- Generic template touches were removed: caps labels, arrows on links, gradients, hover zoom and rounded pills.
- `shop/INSPIRATION.md` holds the photography spec and notes from Patagonia, Arc'teryx and Salomon.

## Why
The illustrations made the demo shop look unreal, which weakens the screenshots the synthetic lab votes on.

## Notes
Free Unsplash/Pexels photos, sources in `shop/public/images/photos/CREDITS.md`. Two shoe shapes are reused across the four shoes. Fonts are self-hosted (OFL, `shop/public/fonts/LICENSE.md`); no external requests. Class names, ids and variant slots are unchanged, and no conversion patterns (shipping bar, trust badges) were added to control. Lab screenshots of control change, so earlier lab results are not comparable.
