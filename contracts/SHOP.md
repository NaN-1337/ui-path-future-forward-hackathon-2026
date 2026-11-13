# Shop interfaces

Shop base URL: `SHOP_URL` env (default `http://localhost:3000`). Pages: `/` home, `/c/<slug>` category, `/p/<slug>` product, `/cart` cart.

## 1. Variant selection
- `?variant=<id>` forces a variant for this request and overrides the cookie. It does NOT set the cookie and does NOT log live events unless `&track=1`. Lab and checks use this.
- Cookie `ab_variant` holds a live visitor's assignment (set on first visit while `experiment.json` status is `live`, weighted by `arms`). Cookie `ab_vid` holds the visitor id.
- `control` is reserved for the unchanged shop. Unknown or disabled ids fall back to control and render `data-variant="control"`.
- Every page renders `<html data-variant="<id>">` so checks can confirm what rendered.

## 2. Events
SQLite table `events(id INTEGER PK, ts TEXT ISO, visitor_id TEXT, variant TEXT, type TEXT CHECK(type IN ('view','add_to_cart','checkout')), path TEXT, run_id TEXT)` in `shop/data/events.sqlite`.
- `view` logged server-side on each page render for live visitors.
- `add_to_cart` / `checkout` via `POST /api/event {type}` (the shop's own JS calls it) and on the server-side cart actions.
- Read API: `GET /api/results?run_id=<id>` → `{ arms: [{ variant_id, visitors, views, add_to_cart, checkout, rate, ci_low, ci_high }], metric: "add_to_cart", updated_at }` (rate = visitors with ≥1 add_to_cart / visitors; Wilson 95% CI).
- Dashboard: `GET /dashboard`.
- Health: `GET /healthz` → `{ ok: true, variants: [...] }`.

## 3. Variant folder format (what the builder writes)
Each variant is one folder `shop/variants/<variant_id>/`, nothing else in the shop changes:

```
shop/variants/v-free-shipping-bar/
  variant.json   { "id": "v-free-shipping-bar", "pattern_id": "p3", "title": "...", "slots": { "global.top": "top.html" }, "css": "style.css", "js": "script.js" }
  top.html       HTML snippet injected into the slot
  style.css      optional, scoped under html[data-variant="<id>"]
  script.js      optional, vanilla JS, no external network
```

Slots (each page renders the ones that apply, in order):
`global.top` (above header), `global.header_after`, `global.body_end` (popups/takeovers), `home.hero_after`, `home.grid_before`, `category.grid_before`, `category.card_badge` (rendered inside each product card; snippet may use `{{product.name}}`, `{{product.price}}`, `{{product.slug}}`), `product.price_after`, `product.atc_after`, `cart.summary_after`.

Snippets may use these placeholders, filled from shop data: `{{shop.name}}`, `{{shop.free_shipping_threshold}}`, `{{shop.currency}}`, `{{shop.return_days}}`, `{{product.*}}` on product/category slots.
Facts the shop can back are in `shop/data/facts.json` (free shipping threshold, return days, delivery days, real review counts if any). A variant must not state any number or claim that is not in facts.json.

Rules: an element with attribute `data-pattern="<pattern_id>"` must wrap the visible pattern (the visibility check looks for it). Add-to-cart button `#add-to-cart` and cart form must keep working. No external URLs, no competitor text, images or brand assets.

Registry: the shop discovers variants by scanning `shop/variants/*/variant.json` at request time (no restart needed).

## Rules the builder enforces (added after the builder delivery)
- CSS must be scoped under `html[data-variant="<id>"]`.
- No `?variant=` or `track=` in variant links (they would push live visitors into preview mode).
- "Free" only for shipping above `free_shipping_threshold`; no free returns, discounts, stock, reviews, urgency or guarantees unless facts.json adds keys for them (`reviews`/`review_count`/`rating`, `stock`, `free_returns`, `discounts`).
- Dot-directories in the variants dir are ignored (builder staging).

## Formatted placeholders and test traffic (engine, all shops)
- Raw values stay as before ({{product.price}} etc.). Romanian-formatted versions (no currency suffix): `{{product.price_fmt}}`, `{{product.sale_price_fmt}}`, `{{shop.free_shipping_threshold_fmt}}` (27,90 / 1.196), `{{product.rating_fmt}}`, `{{shop.store_rating.rating_fmt}}` (4,7). `{{product.discount_label}}` / `{{product.discount_ends_label}}` from the matching facts.discounts entry. Prefer the `_fmt` forms in visible text.
- Cart and checkout apply facts.discounts.
- Requests with cookie `ab_internal=1` (our automated tests) are tracked with `internal=1` and excluded from /api/results and the dashboard unless `?include_internal=1`.
