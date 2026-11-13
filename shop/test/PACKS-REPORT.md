# Shop pack implementation report

Engine changes are confined to `shop/`. No installs, commits, state-changing git commands, contract/library/script edits, or edits to `shops/<id>/` packs were made. Test servers use ports 4393 and above and terminate in `finally` blocks (including failing checks).

## Files

- `shop/pack.js`: pack paths rooted at the repository (absolute paths supported), identity, local media paths, local font discovery (including variable fonts).
- `shop/server.js`: pack catalog/facts/public/variants/runtime paths, initial off experiment creation, builtin asset routes, pack renderer selection, pack dashboard branding, popup cookie context. Shared assignment, events, results, cart, kill switch, and QR logic retained.
- `shop/variants.js`: reuse folder registry for builtins, nested fact substitution, facts-derived product placeholders, builtin-before-variant slot rendering.
- `shop/pack-views.js`, `shop/public/pack.css`: separate pack templates and four responsive presets. Poteca's `views.js`, `public/style.css`, `public/app.js`, data, and assets were left untouched.
- `shop/test/fixtures/pack-demo/`: two categories, four products/SVGs, dense theme, real test facts, banner and proof builtin folders (with CSS and JS).
- `shop/test/packs.js`: self-starting browser and HTTP checks, disposable variants/runtime/fixture copies, all four layout overrides, available external packs, screenshots.
- `shop/test/poteca-check.js`: self-starting wrapper that runs the existing, unchanged `node shop/test/smoke.js` against port 4393 with a temporary live experiment and database. `--baseline` saves screenshots under ignored `shop/test/tmp/poteca-before/`; a normal run compares against that directory if present.
- `shop/test/shots/{desktop,mobile}-*.png`: current Poteca screenshots refreshed by smoke; eight before/after files byte-identical.
- `shop/test/shots/packs/*.png`: desktop and mobile home/category/product/cart screenshots per fixture layout and per successfully rendered external pack.

## Behavior and assumptions

- Builtin type is `pattern_type`, falling back to `pattern_id`. Use `pattern_type` for builtins whose `pattern_id` is an audit identifier such as `builtin-newsletter-popup`. Builtins retain the standard folder/id matching requirement; they may omit `pattern_id` when `pattern_type` exists.
- `ab_popups=off` removes only `global.body_end` snippets of builtins whose explicit `pattern_type` is `popup` or `takeover`, server-side. Other slots remain. CSS/JS for entirely suppressed builtins are omitted. Variant snippets/assets ignore this cookie.
- Builtin CSS is loaded without variant scoping. Animations/transitions under builtin wrappers are disabled, so pack-authored popups can render deterministically. Dismissal behavior belongs to the pack's snippet/script.
- All facts are accessible below `shop.*`, including nested paths and numeric array indexes. Values are HTML escaped. Product rating/count and stock come from `reviews[slug]` and `stock[slug]`; discount uses the first matching `discounts` entry (`products: "all"` or an array), with sale price rounded to two decimals. Missing optional values are empty strings.
- Ratings, review counts, stock and discount facts never appear in the base templates. A test compares base product HTML with/without those facts and requires exact equality.
- Fonts match the normalized family name to a filename prefix in `public/fonts/`; otherwise system stacks apply. Palette hex values map to CSS variables; radius is pixels. `SHOP_LAYOUT` overrides the pack preset for checks.
- Pack asset paths may be relative, `/images/...`, or `/static/...`; templates resolve them under `/static/`. Existing root asset URLs also work for builtin snippets. Hero `cta_href`, if provided, must be a local path; otherwise CTA targets the first category.
- QR/public URL behavior stays as before: `PUBLIC_SHOP_URL` overrides the localhost URL. The registry/launcher remains responsible for passing that environment value.

## Verification

Baseline command before implementation: `node shop/test/tmp/poteca-check.mjs` (the helper was subsequently promoted to `shop/test/poteca-check.js`). This runs the exact `node shop/test/smoke.js` child command with `SHOP_URL=http://localhost:4393`; its server has `SHOP_PORT=4393`, a temporary `SHOP_DB`, and a temporary `EXPERIMENT_FILE` with run id `shop-smoke`, status `live`, and equal control/sample arm weights.

Baseline output:

```
PASS product → cart → checkout; visitor b945c3cc-6965-460c-ab41-1f89627ae396 assigned control; results add_to_cart ≥ 1
PASS 40 fresh contexts split: {"control":22,"v-sample-banner":18}
PASS forced previews: visible sample + filled facts; no assignment cookies or live events, including add-to-cart
PASS dashboard table and QR render
PASS 8 control screenshots (1366px desktop / 390px mobile), no horizontal overflow
```

Before editing, the eight PNGs were copied into `shop/test/tmp/poteca-before/`. A post-change `node shop/test/poteca-check.js` runs the same smoke and compares PNG bytes with `assert.deepEqual`. Byte identity establishes pixel identity without image-diff tolerances.

`node scripts/fake-e2e.js` exited 0. Output began `61/61 valid`, exercised the fake approval/build/retry/revision/live/winner loop (34 log entries), and ended:

```
FAKE E2E OK: fake-mwfjbmgn (34 log entries) in /tmp/fake-e2e-ROChug
```

`node --check shop/server.js`, `node --check shop/pack.js`, `node --check shop/pack-views.js`, `node --check shop/variants.js`, `node --check shop/test/packs.js`, `node --check shop/test/poteca-check.js`, and `git diff --check -- shop` exited 0 with no output.

The pack checks cover: default runtime/db/experiment creation; default and overridden variants directory; relative and absolute pack paths; live cookies and event results; kill switch and paused/malformed experiment fallback; control/forced variants; builtin ordering; escaped and nested/absent placeholders; builtin/variant CSS and JS; server-side popup suppression without affecting variants; every applicable slot; cart/checkout; dashboard/QR; image decoding; no browser errors, HTTP resource errors, external requests, or horizontal overflow at desktop/390px.

Interim pack runs caught partially written packs while teammates were still creating them. An image assertion also initially checked offscreen lazy images prematurely; it now explicitly loads/decodes every image. Final results are recorded below.

Final Poteca command: `node shop/test/poteca-check.js` (exit 0):

```
PASS product → cart → checkout; visitor 03407fa3-424b-40ea-abd4-cae1b80d36a8 assigned v-sample-banner; results add_to_cart ≥ 1
PASS 40 fresh contexts split: {"v-sample-banner":26,"control":14}
PASS forced previews: visible sample + filled facts; no assignment cookies or live events, including add-to-cart
PASS dashboard table and QR render
PASS 8 control screenshots (1366px desktop / 390px mobile), no horizontal overflow
PASS 8/8 Poteca before/after PNGs byte-identical (therefore pixel-identical)
```

Final pack command: `node shop/test/packs.js` (exit 1, because Volt's images were still absent):

```
PASS pack defaults port=4394: runtime/db/experiment creation, default variants discovery, live cookies, 3/5-error kill switch, paused/invalid experiment fallback
PASS pack-demo layout=dense port=4395: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS pack-demo layout=classic port=4396: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS pack-demo layout=editorial port=4397: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS pack-demo layout=boutique port=4398: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS bunatati layout=dense port=4399: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS lumina layout=boutique port=4400: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS pasi-mici layout=boutique port=4401: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
FAIL volt: volt desktop home broken images: /static/images/hero.webp, /static/images/cat-telefoane.webp, /static/images/cat-audio.webp, /static/images/cat-casa-smart.webp, /static/images/nova-x5.webp, /static/images/nova-x5-pro.webp, /static/images/tableta-pagina-11.webp, /static/images/ceas-orbit-44.webp, /static/images/casti-arc-anc.webp, /static/images/puls-buds.webp, /static/images/boxa-cub.webp, /static/images/soundbar-linia.webp, /static/images/bec-smart-e27.webp, /static/images/camera-wifi-2k.webp, /static/images/incarcator-gan-65.webp, /static/images/baterie-externa-20k.webp
```

The assertion then printed the same missing-URL list as `actual`, expected `[]`, and threw `AggregateError: Pack verification failures`. Volt ran on 4402; its control/variant pages, builtins, cart/checkout, live events, and dashboard checks completed before the image assertion. Its complete desktop/mobile screenshot and resource verification could not be completed. No files were added to that pack to mask the missing assets. `casa-lemn` had no `shop.json` during the final scan and was not tested. Rerun `node shop/test/packs.js` after the pack agents finish; it automatically includes every pack with a `shop.json`.

56 completed pack screenshots were saved (32 fixture layouts, 8 each for Bunătăți/Lumina/Pași Mici). Poteca's eight screenshots and its ignored before images remain available for comparison. Node printed its usual experimental SQLite warning on Poteca server startup; no test/browser errors occurred in the passing runs.

## Remaining work / questions

No engine dependency installation or contract changes are needed. The external pack agents must finish their assets, after which the full pack command should be rerun. The engine implementation and fixture checks are complete; the full suite is explicitly **not green yet** because of the incomplete Volt pack. No other open questions.
