# Poteca shop: add-to-cart confirmation, product scene band, cart quantity

- **Date:** 2026-11-13
- **Type:** Changed
- **Milestone:** —

## What changed
- After "Adaugă în coș" the button reads "Adăugat" for about two seconds and the cart count lifts once. The lift is skipped for people who asked for reduced motion. The "Adăugat în coș." status line is unchanged.
- The product page shows one product photo beside the buy column. The category's outdoor photo moved to a full-width band below, so the empty area next to the second photo is gone.
- The cart has a quantity picker (1–10) per item that updates on change. Without JavaScript an "Actualizează" button submits it. The new endpoint is `POST /cart/update` with slug, size and qty, where 0 removes the item. "Elimină" has a larger tap target.

## Why
From the Impeccable critique of the shop: weak add-to-cart feedback, an empty area on the product page, and no quantity control in the cart.

## Notes
Changing the quantity is not logged as an `add_to_cart` event. The metric counts visitors who add, so the numbers stay comparable. `#add-to-cart`, `#cart-message`, `#cart-count`, `#size` and all variant slots are unchanged.
