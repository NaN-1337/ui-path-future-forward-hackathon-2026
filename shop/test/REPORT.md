# Shop delivery report

All edits are under `shop/`. No git mutation, install, deployment, external asset, LLM call, or approval write was performed.

## Files

- `server.js`: Express routes, weighted live assignment, SQLite events/errors, API results, dashboard/QR, automatic variant pause.
- `variants.js`: request-time folder registry, safe asset paths, placeholders, slot rendering.
- `views.js`: Romanian home/category/product/cart/checkout views.
- `data/catalog.json`: three categories and twelve products; `data/facts.json`: supported shop facts. No default live experiment is shipped.
- `public/app.js`, `public/style.css`, thirteen original SVGs in `public/images/`.
- `variants/v-sample-banner/{variant.json,top.html,style.css}`.
- `test/{smoke.js,guardrails.js,variants.js}`, eight PNGs in `test/shots/`.
- `.gitignore`, `README.md`, this report. Disposable DB/config/candidate files under `test/tmp/` are ignored.

## Commands and observed output

`node --check shop/server.js` and `node --check shop/views.js`: exit 0, no output.

Created `shop/test/tmp/experiment.json` with:

```json
{"run_id":"shop-smoke","status":"live","arms":[{"variant_id":"control","weight":1},{"variant_id":"v-sample-banner","weight":1}],"updated_at":"2026-11-13T00:00:00.000Z"}
```

Started the first isolated server:

```sh
SHOP_PORT=4310 SHOP_DB=shop/test/tmp/events.sqlite EXPERIMENT_FILE=shop/test/tmp/experiment.json PUBLIC_SHOP_URL=http://localhost:4310 node shop/server.js
```

Output: Node's SQLite experimental-feature warning, then `Poteca shop listening on 4310`.

```sh
curl -s localhost:4310/?variant=control | grep -o 'data-variant="[^"]*"'
# data-variant="control"
curl -s 'localhost:4310/?variant=v-sample-banner' | grep -o 'data-pattern="[^"]*"'
# data-pattern="sample"
SHOP_URL=http://localhost:4310 node shop/test/smoke.js
```

```text
PASS product → cart → checkout; visitor a8bbaea2-1762-480b-9d57-07b554e8a1b2 assigned control; results add_to_cart ≥ 1
PASS 40 fresh contexts split: {"control":27,"v-sample-banner":13}
PASS forced previews: visible sample + filled facts; no assignment cookies or live events, including add-to-cart
PASS dashboard table and QR render
PASS 8 control screenshots (1366px desktop / 390px mobile), no horizontal overflow
```

```sh
TEST_EXPERIMENT_FILE=shop/test/tmp/experiment.json SHOP_URL=http://localhost:4310 node shop/test/guardrails.js
```

```text
PASS browser JS errors pause variant at 3/5 unique visitors; existing visitor and forced paused variant fall back to control; dashboard shows paused
PASS experiment status read per request; off creates no assignment cookies
PASS malformed experiment fails closed to control
```

Server output: `Kill switch paused v-sample-banner: 3/5 visitors with errors`.

Stopped first server, copied the sample into `shop/test/tmp/candidates/`, and started:

```sh
SHOP_PORT=4310 SHOP_DB=shop/test/tmp/events.sqlite EXPERIMENT_FILE=shop/test/tmp/experiment.json SHOP_VARIANTS_DIR=shop/test/tmp/candidates PUBLIC_SHOP_URL=http://localhost:4310 node shop/server.js
TEST_VARIANTS_DIR=shop/test/tmp/candidates SHOP_URL=http://localhost:4310 node shop/test/variants.js
SHOP_URL=http://localhost:4310 node shop/test/smoke.js
```

```text
PASS SHOP_VARIANTS_DIR, runtime folder discovery, every slot, category card context, facts/product placeholders, CSS/JS inclusion
PASS unknown, malformed and missing-asset variants fall back to control without crashing
PASS product → cart → checkout; visitor 6ce2afee-fce9-470b-a333-da2eb2909cec assigned v-sample-banner; results add_to_cart ≥ 1
PASS 40 fresh contexts split: {"v-sample-banner":16,"control":24}
PASS forced previews: visible sample + filled facts; no assignment cookies or live events, including add-to-cart
PASS dashboard table and QR render
PASS 8 control screenshots (1366px desktop / 390px mobile), no horizontal overflow
```

The second run refreshed all screenshots after the mobile wordmark fix. Desktop home and mobile product were visually inspected. Registry tests generated expected warnings for malformed metadata and a missing stylesheet.

`curl -s 'localhost:4310/api/results?run_id=shop-smoke'`:

```json
{"arms":[{"variant_id":"control","visitors":52,"views":54,"add_to_cart":1,"checkout":1,"rate":0.019230769230769232,"ci_low":0.0034027204090655225,"ci_high":0.10120746268024422},{"variant_id":"v-sample-banner","visitors":30,"views":32,"add_to_cart":1,"checkout":1,"rate":0.03333333333333333,"ci_low":0.0059084379948573795,"ci_high":0.16670751396958874}],"metric":"add_to_cart","updated_at":"2026-11-13T20:07:44.045Z"}
```

`curl -s localhost:4310/healthz`:

```json
{"ok":true,"variants":["control","v-sample-banner"]}
```

`node scripts/fake-e2e.js`: exit 0. Output began `61/61 valid`, printed the full 34-entry approved fake-run timeline (including build retry, revision, go-live and winner gates), and ended:

```text
FAKE E2E OK: fake-mwfepwij (34 log entries) in /tmp/fake-e2e-olpCKX
```

Both shop servers were stopped; neither port 3000 nor 3100 was used.

## Assumptions, proposals, limits

- The supplied schema and SHOP contract remain unchanged. Proposed documentation additions only: describe `SHOP_DB`, `SHOP_VARIANTS_DIR`, `/api/error`, `ab_run`, catalog shape, and the chosen kill-switch threshold. No interface change is required for builder/lab.
- Chosen fictional facts: free shipping from 350 RON, 30-day returns, 2–4 working days delivery, 19 RON standard shipping, card/cash-on-delivery. No review claims. Lead may change these in facts.json.
- Traffic estimate uses a two-sided normal approximation with α=0.05 and 80% power, based on observed rates; equal rates/no data explicitly show that more data is needed.
- Did not verify public phone access, a real public QR URL, deployment, real payments, or statistical significance. QR generation and its browser rendering were verified locally. Checkout intentionally collects no personal/payment information.
- Concurrent external writes to the experiment are not transactionally coordinated across processes. The shop re-reads immediately before an atomic pause write; a lead-level shared config lock would be needed for strict multi-writer serialization.
- No extra dependencies or blocking open questions.
