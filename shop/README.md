# Poteca demo shop

Node 22 ESM; no build step or network assets. Run `node shop/server.js` (default port 3000; local tests must use another port).

## Integration

- `SHOP_PORT`: HTTP port.
- `SHOP_DB`: SQLite filename; default `shop/data/events.sqlite`.
- `EXPERIMENT_FILE`: experiment JSON; default `shop/data/experiment.json`. Missing, malformed or non-live config serves control without live tracking. Config is read on every request. No live experiment is shipped: the runner writes it after approval.
- `SHOP_VARIANTS_DIR`: variant folder root; default `shop/variants`. Relative paths resolve from the process working directory. Files are rediscovered every request, including variant asset requests.
- `PUBLIC_SHOP_URL`: QR target; default `http://localhost:<SHOP_PORT>`.

Catalog shape is `{ categories: [{ slug, name, description }], products: [{ slug, name, price, category, type, color, image, description, sizes }] }`. Prices are RON. Supported pages: `/`, `/c/alergare`, `/c/imbracaminte`, `/c/echipament`, `/p/terra-trail` (and the other catalog slugs), `/cart`, `/checkout`.

The sample is `/?variant=v-sample-banner`. Forced navigation preserves the preview query across shop links. Forced pages never set assignment cookies. `track=1` explicitly enables live tracking only while the experiment is live; forced AJAX events use the rendered visitor ID without creating an assignment cookie.

Live assignment uses `ab_variant`, `ab_vid`, and `ab_run` (resets assignment when the run changes). Invalid, missing, disabled, or paused variants render control. Preview assets must exist, stay inside their variant directory, and reference a recognized slot, otherwise the entire variant falls back to control with a warning. Snippet substitutions are HTML-escaped. Builder-generated HTML/JS remains trusted application code subject to the builder's verification contract.

Cart state is a separate `shop_cart` cookie containing product slug, size and quantity. Prices always come from the server catalog. Product JS sends `POST /api/event` with `{type:'add_to_cart',slug,size}`; the same endpoint accepts `{type:'checkout'}`. Form POST `/cart` works without JS. Results count unique visitors per arm, unique visitors with an add-to-cart/checkout, total views, and Wilson intervals. `/dashboard?run_id=...` supports a historical results filter; the experiment state and safety section describe the current config.

Errors go to a separate `errors` SQLite table through `/api/error`. Within a five-minute window, an arm pauses after at least five visitors, at least three unique visitors reporting errors, an error rate ≥30%, and an error rate at least 20 percentage points above control. Repeated errors by one visitor do not inflate this count. The pause atomically updates only that arm's `paused` flag and the experiment timestamp. Control is never auto-paused. Dashboard explains the threshold and shows paused arms. Approval files are never touched.

## Checks

See [test/REPORT.md](test/REPORT.md) for the performed checks. `test/smoke.js` expects a live run named `shop-smoke`, with equal-weight control/sample arms. Use an isolated experiment and DB. The guardrail test changes only a disposable experiment explicitly supplied under `shop/test/tmp/`; the variant test creates and removes test folders only in a disposable variants root under that same directory. No additional packages are needed.
