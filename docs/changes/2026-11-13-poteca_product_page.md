# Poteca shop: full product page template

- **Date:** 2026-11-13
- **Type:** Changed
- **Milestone:** —

## What changed
- Every product page (`/p/<slug>`) now uses one fuller template: a two-photo gallery (product photo plus its category scene), a buy column that stays in view on desktop, a category link with its trail marker, and the "Despre produs" section open by default with the sizes listed.
- New "Livrare și retur" section, collapsed, using only facts.json (delivery days, return days, payment methods).
- New "Tot din <categorie>" row with three more products from the same category (two on phones).
- On phones the gallery scrolls sideways.

## Why
The product page is where add to cart happens, so the lab and live tests need it to look like a real shop page.

## Notes
The variant slots `product.price_after` and `product.atc_after` stay in the same places, and `#size`, `#add-to-cart` and `#cart-message` are unchanged. The delivery section leaves out the free-shipping threshold and shipping cost so they stay available for variants to test. Lab screenshots of control product pages change.
