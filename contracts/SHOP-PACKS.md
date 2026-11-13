# Shop packs — many test shops on one engine

Owned by the lead. The shop engine (`shop/server.js`) serves one **pack** per process. Poteca is the default pack (legacy layout `shop/data`, `shop/variants`, `shop/public`). Every other test shop is a folder `shops/<id>/`. Everything in contracts/SHOP.md (variant selection, events, slots, variant folders, rules) applies to every pack unchanged.

## Engine environment

| Env | Meaning | Default |
| --- | --- | --- |
| `SHOP_PACK` | Pack folder, e.g. `shops/lumina` | unset = Poteca legacy layout |
| `SHOP_PORT` | Port | 3000 |
| `SHOP_VARIANTS_DIR` | Variant folders | `<pack>/variants` (Poteca: `shop/variants`) |
| `SHOP_DB` | Events SQLite | `<pack>/runtime/events.sqlite` (Poteca: `shop/data/events.sqlite`) |
| `EXPERIMENT_FILE` | Live split | `<pack>/runtime/experiment.json` (Poteca: `shop/data/experiment.json`) |
| `PUBLIC_SHOP_URL` | Public URL for QR/links | from shops/registry.json |

`<pack>/variants/` and `<pack>/runtime/` are gitignored.

## Pack layout

```
shops/<id>/
  shop.json        identity + theme + brief defaults (below)
  catalog.json     same shape as shop/data/catalog.json (categories, products with slug, name, price, images, description, sizes/options…)
  facts.json       same keys as shop/data/facts.json, plus optional facts that unlock patterns (below)
  builtins/        patterns the shop ALREADY has — each a folder in the exact variant format of SHOP.md
    <name>/variant.json, *.html, style.css, script.js
  public/          images (webp/png/jpg/svg), optional fonts — served under /static/ (or the engine's existing static prefix)
```

### shop.json
```json
{
  "id": "lumina",
  "name": "Lumina",
  "tagline": "…",
  "vertical": "beauty & skincare",
  "language": "ro", "country": "RO", "currency": "RON",
  "price_positioning": "premium",
  "theme": {
    "palette": { "bg": "#…", "surface": "#…", "ink": "#…", "muted": "#…", "accent": "#…", "accent_ink": "#…", "line": "#…" },
    "font_heading": "…", "font_body": "…",
    "radius": 0,
    "layout": "classic | editorial | dense | boutique"
  },
  "hero": { "title": "…", "text": "…", "image": "hero.webp", "cta": "…" },
  "brief": { "category": "…", "known_competitors": ["https://…", "https://…"] }
}
```
The engine maps the palette/fonts/radius to CSS variables and supports the four `layout` presets (different header/hero/grid arrangements and densities) so packs look like different brands, not recolours.

### facts.json additions (all optional)
Anything a variant states must be here. These unlock patterns that otherwise need facts:
- `reviews`: `{ "<product-slug>": { "rating": 4.6, "count": 128 } }` and/or `store_rating: { "rating": 4.8, "count": 2140, "source": "…" }`
- `stock`: `{ "<product-slug>": 7 }`
- `free_returns`: true
- `discounts`: `[{ "label": "…", "percent": 15, "ends_at": "2026-11-30T23:59:00+02:00", "products": ["slug", …] | "all" }]`
- `loyalty`: `{ "name": "…", "points_per_ron": 1, "ron_per_100_points": 5 }`
- `financing`: `{ "months": 12, "apr": 0, "min_order": 1500 }`
- `newsletter`: `{ "discount_percent": 10 }`
Builtins may use these facts via `{{shop.*}}` placeholders the engine fills (it exposes facts.json under `shop.`).

### builtins
A builtin is rendered for **every** visitor and arm, including `control`, before any variant snippet in the same slot, wrapped in an element with `data-builtin="<pattern type>"` (the fixed type list of patterns.schema.json). The self-audit of the patterns stage therefore sees them as things the shop already has. Popups/takeovers must be deterministic for screenshots (open on load with no animation, or a fixed delay ≤ 300ms) and dismissible, and must not hide `#add-to-cart` permanently.

## Registry — shops/registry.json (lead)
```json
{ "shops": [
  { "id": "poteca", "name": "Poteca", "vertical": "outdoor & running", "port": 3000, "pack": null, "public_url": "https://shop.bdycot.com" },
  { "id": "lumina", "name": "Lumina", "vertical": "beauty & skincare", "port": 3001, "pack": "shops/lumina", "public_url": "https://lumina.bdycot.com" }
] }
```
`lib/shops.js` resolves a run's shop from `brief.shop_id` or by matching `brief.shop_url` against `public_url` / `http://localhost:<port>`, and gives every stage the pack's facts file, variants dir and experiment file.

## Popups and automated checks (cookie `ab_popups=off`)
Builtin popups/takeover overlays must not render (or must hide themselves immediately, before first paint where possible) when the request carries the cookie `ab_popups=off`. Real visitors never have it. The builder's smoke/visibility/mobile checks and the lab's screenshots set it so a shop's own popup does not cover the page being evaluated; the discovery self-capture does NOT set it, so the self-audit still sees the popup. Variant popups (built by the builder) ignore this cookie.
The engine should implement it server-side for any builtin whose `pattern_type` is `popup` or `takeover` and that sits in `global.body_end` (skip rendering it), so builtins don't need their own JS for this.

## Discount labels
Each `facts.discounts[]` entry may carry `ends_label` (human date, e.g. "30 noiembrie, ora 23:59"). The engine exposes the matching discount per product as `{{product.discount_label}}` and `{{product.discount_ends_label}}`.

## Running a shop
`node scripts/run-shop.js <id>` starts the engine for a registered shop with the env from shops/registry.json. Deployed as user services `hackathon-shop@<id>` (ports 3001–3005); Poteca stays `hackathon-shop` on 3000.
