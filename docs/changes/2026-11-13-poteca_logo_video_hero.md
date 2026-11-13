# Poteca shop: new logo, video hero, consistent corners

- **Date:** 2026-11-13
- **Type:** Changed
- **Milestone:** —

## What changed
- New logo and favicon: a path winding up toward a low sun, on a forest-green rounded tile, with a lowercase "poteca" wordmark. The trail-marker signs are gone from the header, hero, category tiles, product page and footer.
- The home hero is now a full-width trail-running clip with the headline set large over its darker lower part. A small button pauses and restarts the clip.
- The clip does not play for automated browsers (lab screenshots, checks) or for people who asked their system for reduced motion. They see a still frame instead, so control screenshots stay stable.
- Corners are consistent: photos are square, and buttons, fields and the cart count use one 4px radius.

## Why
The owner found the marker logo dated and the hero too quiet, and the mixed 2–3px corners looked off.

## Notes
The clip is from Mixkit (free license, 2.5 MB, 720p), credited in `shop/public/images/photos/CREDITS.md`. The `home.hero_after` slot and all ids and class names that variants or checks use are unchanged; `.hero-art` was replaced by `.hero-media`.
