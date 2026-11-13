# Shop commerce fixes — implementation report

Implemented all seven requested engine fixes. Only `shop/` was edited; no installs, commits, state-changing git commands, or deployed-service changes. Test servers used 4493, 4500–4509, 4600–4601, 4610 and 4800; all were stopped.

## Changes

- `shop/pricing.js` (new): shared first-matching facts discount lookup, rounded discounted unit price/subtotal, Romanian money formatting, option-label inference/override.
- `shop/pack-views.js`: discounted cart prices with struck-through originals, discounted subtotals and checkout shipping threshold, money formatting, Romanian option labels. Controls retain native form semantics and work without JS.
- `shop/views.js`: same money, cart discount/subtotal and option-label rules for Poteca.
- `shop/variants.js`: documented formatted/discount-label placeholders, preserving raw numeric values and escaping substitutions.
- `shop/pack.js`: single-file font families now get weight range 100 900, as do Variable/wght filenames.
- `shop/public/pack.css`: themed, wrapping cart controls with 44px targets and keyboard focus styling, shared by all four layouts.
- `shop/server.js`: pack-branded startup log; safe additive internal-column migrations on events and errors (historical rows default 0), internal event/error recording, default results/dashboard exclusion, API include_internal override. Event type CHECK retained; assignment and tracking behavior unchanged. Error-protection dashboard excludes internal traffic; kill-switch calculations retain their existing behavior.
- `shop/test/commerce.js` (new): discounted totals/shipping, fractional/thousands money, placeholders, labels, font detection, old database migration, event CHECK, internal/external visitors, dashboard exclusion including errors, live Volt cart update/remove/checkout and startup branding.
- `shop/test/packs.js`: test ports moved to ≥4400; checks cart control styling/target size in every layout and device.
- `shop/test/poteca-check.js`: test port moved to 4493.
- `shop/test/cart-shots.js` (new): reproducible before/after cart captures with disposable servers and storage.
- `shop/test/shoot-pack.js` (new): copy of the requested shops/shoot-pack.js with imports/output redirected under shop/. The original writes screenshots into shops/*, which is forbidden for this workstream, so it was not run directly. The copy also uses the engine builtin wrapper to locate popup children (Bunătăți has no data-pattern wrapper) and checks overlay dismissal only for global.body_end overlays (Pași Mici's hero takeover is an inline section).
- `shop/test/shots/cart-fixes/`: four before/after cart PNGs.
- `shop/test/shots/pack-review/`: desktop/mobile pack renderer captures.
- `shop/test/COMMERCE-REPORT.md`: this report. Existing ignored `shop/test/shots/packs/` and Poteca shots were refreshed by the checks.

## New placeholders

Formatted money placeholders are numbers **without** currency suffixes; append `RON` or `{{shop.currency}}` in snippets.

| Placeholder | Value/example |
| --- | --- |
| `{{product.price_fmt}}` | Romanian catalog price, `27,90` or `1.495` |
| `{{product.sale_price_fmt}}` | Rounded discounted price, `1.196`; empty without a discount |
| `{{shop.free_shipping_threshold_fmt}}` | Romanian threshold, e.g. `1.500` |
| `{{product.rating_fmt}}` | Romanian product rating from facts.reviews[slug], `4,7` |
| `{{shop.store_rating.rating_fmt}}` | Romanian store rating, `4,8` |
| `{{product.discount_label}}` | First matching facts.discounts[].label |
| `{{product.discount_ends_label}}` | Same entry's ends_label |

Missing optional facts produce empty strings. Raw `product.price`, `product.sale_price`, product/store ratings and all original facts placeholders retain numeric values for scripts. The new list is also documented at the top of shop/variants.js for copying into SHOP.md.

## Poteca before/after

`node shop/test/poteca-check.js --baseline` ran **before implementation** (test port was first moved to 4493). Final check: **8/8 PNGs byte-identical**, desktop/mobile home, category, product and cart. No current Poteca screenshot output changed, so there are no intentional screenshot differences to list. All catalog option lists still infer Mărime.

Behavior deliberately corrected for future fractional/discount facts: `27,9 RON` → `27,90 RON`; a 1495 RON item with a 20% discount charges 1196 instead of 1495; internal traffic stops contributing to dashboard/results. Current Poteca prices are whole numbers and it has no discount facts, so these do not change its captured pages.

## Cart screenshots

- Volt: [before](/home/vba/.t3/scratch/2026-11-13-hi-claude-can-you-orchestrate-64893e2d/shop/test/shots/cart-fixes/volt-before.png), [after](/home/vba/.t3/scratch/2026-11-13-hi-claude-can-you-orchestrate-64893e2d/shop/test/shots/cart-fixes/volt-after.png).
- Bunătăți: [before](/home/vba/.t3/scratch/2026-11-13-hi-claude-can-you-orchestrate-64893e2d/shop/test/shots/cart-fixes/bunatati-before.png), [after](/home/vba/.t3/scratch/2026-11-13-hi-claude-can-you-orchestrate-64893e2d/shop/test/shots/cart-fixes/bunatati-after.png).

Commands: `node shop/test/cart-shots.js before` before implementation; `node shop/test/cart-shots.js after` after implementation (both exit 0).

Volt before: `Grafit · 1.495 RON`, subtotal `1.495 RON`; after: `Variantă: Grafit · <del>1.495 RON</del> 1.196 RON`, subtotal `1.196 RON`, themed controls. Bunătăți shows the same non-discounted first product (`9,49 RON`) before/after with themed controls and Variantă label; discounted grocery math is covered by the shared calculation tests. Screenshots were visually inspected.

## Verification commands and output

All commands below exited 0. SQLite prints its usual experimental warning; no dependency or browser errors occurred.

### `node shop/test/poteca-check.js`

```text
(node:159550) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
PASS product → cart → checkout; visitor 775a5568-0d4d-4ebc-87b6-b9f1dfacc818 assigned control; results add_to_cart ≥ 1
PASS 40 fresh contexts split: {"v-sample-banner":25,"control":15}
PASS forced previews: visible sample + filled facts; no assignment cookies or live events, including add-to-cart
PASS dashboard table and QR render
PASS 8 control screenshots (1366px desktop / 390px mobile), no horizontal overflow
PASS 8/8 Poteca before/after PNGs byte-identical (therefore pixel-identical)
```

### `node shop/test/packs.js`

```text
PASS pack defaults port=4500: runtime/db/experiment creation, default variants discovery, live cookies, 3/5-error kill switch, paused/invalid experiment fallback
PASS pack-demo layout=dense port=4501: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS pack-demo layout=classic port=4502: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS pack-demo layout=editorial port=4503: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS pack-demo layout=boutique port=4504: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS bunatati layout=dense port=4505: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS casa-lemn layout=editorial port=4506: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS lumina layout=boutique port=4507: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS pasi-mici layout=boutique port=4508: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS volt layout=dense port=4509: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS nested/absent facts, escaped placeholders; absolute/relative SHOP_PACK; ab_popups=off server-side skip with variant unaffected
```

### `node shop/test/commerce.js`

```text
PASS discount cart math, discounted shipping threshold, money 27,90 / 1.196, raw/formatted/escaped/absent placeholders, size and custom labels
PASS font weights: single family file, Variable name, [wght] axis, multiple static weights
(node:160737) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
PASS existing DB migration preserves rows and type CHECK; two assigned visitors: default=1, include_internal=2; dashboard excludes internal; Volt branding; cart update/remove/checkout
```

### `node scripts/fake-e2e.js`

```text
61/61 valid
start     start                 Run started for http://localhost:3000.
discovery proposed_competitors  Found 3 candidate shops for you to review.
approval  wait_approval         Waiting for you to approve the competitor list.
capture   captured              We can compare 3 competitor shops and skip 0 unavailable sites.
patterns  ranked_gaps           Ranked 4 possible improvements for your shop.
approval  wait_approval         Waiting for you to choose the patterns to build.
lab       aa_check              The identical-page test is near an even split, as expected.
build     build                v-p1-banner Building Free shipping threshold bar so shoppers can compare it with your current shop.
build     build                v-p2-benefits Building Benefit icons under price so shoppers can compare it with your current shop.
build     retry_build          v-p1-banner Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p1-banner Free shipping threshold bar passed its build, shopping, visibility and phone checks.
build     retry_build          v-p2-benefits Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p2-benefits Benefit icons under price passed its build, shopping, visibility and phone checks.
lab       promote              v-p1-banner Shoppers preferred this variant, so we recommend including it in the live test.
lab       revise               v-p2-benefits The result is unclear, so we will improve this variant using shopper feedback.
revise    revise               v-p2-benefits We will revise Benefit icons under price using shoppers' objections before testing it again.
build     build                v-p2-benefits Building Benefit icons under price so shoppers can compare it with your current shop.
build     build                v-p4-offer-framing Building Distance to free shipping in cart so shoppers can compare it with your current shop.
build     retry_build          v-p2-benefits Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p2-benefits Benefit icons under price passed its build, shopping, visibility and phone checks.
build     retry_build          v-p4-offer-framing Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p4-offer-framing Distance to free shipping in cart passed its build, shopping, visibility and phone checks.
lab       promote              v-p2-benefits Shoppers preferred this variant, so we recommend including it in the live test.
lab       revise               v-p4-offer-framing The result is unclear, so we will improve this variant using shopper feedback.
revise    revise               v-p4-offer-framing We will revise Distance to free shipping in cart using shoppers' objections before testing it again.
build     build                v-p4-offer-framing Building Distance to free shipping in cart so shoppers can compare it with your current shop.
build     retry_build          v-p4-offer-framing Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p4-offer-framing Distance to free shipping in cart passed its build, shopping, visibility and phone checks.
lab       promote              v-p4-offer-framing Shoppers preferred this variant, so we recommend including it in the live test.
approval  wait_approval         Lab testing is complete; approve the variants and traffic split to go live.
golive    live                  Your approved traffic split is active for 4 arms.
approval  wait_approval         The live test is running; choose a winner when you are ready.
winner    winner                You chose control as the winner, so the live test has ended.
done      done                  Your experiment is complete.
FAKE E2E OK: fake-mwfk43vq (34 log entries) in /tmp/fake-e2e-iyeuO4
```

### `for id in lumina volt casa-lemn bunatati pasi-mici; do node shops/check-pack.js "$id"; done`

```text
PASS lumina: 3 categories, 12 products, 17 images, 1.31 MB, builtins [banner, popup, proof]; lacks [catalogue_highlight, rewards, offer_framing, takeover, benefits, carousel]
PASS volt: 3 categories, 12 products, 19 images, 0.84 MB, builtins [benefits, catalogue_highlight, carousel, offer_framing]; lacks [banner, popup, rewards, takeover, proof]
PASS casa-lemn: 3 categories, 11 products, 15 images, 1.10 MB, builtins [benefits, offer_framing]; lacks [banner, catalogue_highlight, popup, rewards, takeover, carousel, proof]
PASS bunatati: 3 categories, 12 products, 16 images, 0.94 MB, builtins [catalogue_highlight, banner, rewards, popup]; lacks [offer_framing, takeover, benefits, carousel, proof]
  ! facts.json: banane sale price 5.19 is not a whole RON amount
  ! facts.json: ulei-floarea-soarelui sale price 7.99 is not a whole RON amount
  ! facts.json: paste-penne sale price 4.39 is not a whole RON amount
  ! facts.json: suc-portocale sale price 9.19 is not a whole RON amount
  ! builtins/b-card-badges/badge.html: no data-pattern wrapper (ok for builtins: the engine wraps them in data-builtin)
  ! builtins/b-delivery-banner/top.html: no data-pattern wrapper (ok for builtins: the engine wraps them in data-builtin)
  ! builtins/b-loyalty-points/product.html: no data-pattern wrapper (ok for builtins: the engine wraps them in data-builtin)
  ! builtins/b-loyalty-points/cart.html: no data-pattern wrapper (ok for builtins: the engine wraps them in data-builtin)
  ! builtins/b-postcode-popup/popup.html: no data-pattern wrapper (ok for builtins: the engine wraps them in data-builtin)
  ! builtins/b-postcode-popup/script.js: touches #add-to-cart; make sure it stays usable
PASS pasi-mici: 3 categories, 12 products, 17 images, 1.22 MB, builtins [catalogue_highlight, carousel, takeover]; lacks [banner, popup, rewards, offer_framing, benefits, proof]
  ! builtins/b-new-badges/badge.html: no data-pattern wrapper (ok for builtins: the engine wraps them in data-builtin)
  ! builtins/b-school-carousel/carousel.html: no data-pattern wrapper (ok for builtins: the engine wraps them in data-builtin)
  ! builtins/b-winter-takeover/takeover.html: no data-pattern wrapper (ok for builtins: the engine wraps them in data-builtin)
```

### Pack rendering

Commands run (each exit 0):

```sh
node shop/test/shoot-pack.js lumina 4800
node shop/test/shoot-pack.js volt 4800
node shop/test/shoot-pack.js casa-lemn 4800
node shop/test/shoot-pack.js bunatati 4800
node shop/test/shoot-pack.js pasi-mici 4800
```

First three commands were run through a loop; Bunătăți and Pași Mici were rerun after correcting the copied renderer's popup-selector assumption described above. All five rendered desktop/mobile home/category/product/cart, loaded all images without page errors or failed requests, and had no mobile horizontal overflow. Lumina and Bunătăți popups were verified visible, dismissible, and omitted with ab_popups=off. Final output:

```text
PASS lumina
PASS volt
PASS casa-lemn
PASS bunatati
PASS pasi-mici
```

Screenshots: `shop/test/shots/pack-review/<id>/`. Complete last-two renderer logs: `shop/test/tmp/fix-logs/shoot-bunatati.log`, `shop/test/tmp/fix-logs/shoot-pasi-mici.log`.

`node --check` on changed engine/test modules and `git diff --check -- shop` exited 0 without output.

## Limits

No production databases, services or ports were touched. Deployed-service behavior was not verified; local disposable servers were. The direct shops/shoot-pack.js command was deliberately replaced with the shop-local copy to obey ownership rules. Pack validators' advisory warnings about fractional discounts and missing data-pattern wrappers remain pack-owned; they are listed above and do not fail validation.
