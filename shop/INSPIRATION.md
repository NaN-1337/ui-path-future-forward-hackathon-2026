# Poteca: photo and layout direction

Patterns only. Nothing here is copied from any site. Research was limited: most retailer pages blocked WebFetch (403, 429, parse errors), so only partial evidence exists (see section 5). Parts of the spec below come from general e-commerce practice, not from what was observed.

## 1. Product photography (all 12 as one shoot)

- Background: flat `#EBEFEA`, the same as the current card fill, so photos sit in the cards with no visible edge. Edges must be seamless, no vignette. Fallback if cutouts are used: render on `#EBEFEA` in post.
- Canvas: 1440x1320 px (12:11), exported at 960x880 and 480x440. Keep one file per product plus an optional second view.
- Margin: product bounding box fills about 68-72% of the width and 62-66% of the height, centred, about 14% clear space at each side. Same visual scale across a type, not the same pixel size. Bottle and bag are tall, so limit them by height.
- Light: one large soft box from the upper left, plus a white fill card on the right. Neutral 5500 K, no coloured gels, no hard highlights. Exposure matched across all 12 (check the background reads the same hex in every file).
- Shadow: soft contact shadow directly under the product, about 15-20% opacity, warm-neutral grey (`#2B3A30` at low alpha), 20-30 px blur, slightly wider than the product. No reflection, no floor line. This matches the shadow in the current SVGs.
- Angles:
  - Shoes: lateral side profile, toe pointing left, camera at sole height with a slight 10 degree downward tilt. One shoe only. Second view: three-quarter front.
  - Apparel (jacket, tee, long-sleeve, shorts): ghost mannequin, front, all four consistent. Flat-lay is acceptable only if used for all four. Do not mix. Zip closed to the chin on the jacket, sleeves relaxed, no wrinkles. Second view: back.
  - Packs (18 L, 24 L): front three-quarter, standing upright, lightly filled to hold shape, straps tucked or hung naturally. Second view: side.
  - Bottle: straight front, upright, label or logo facing the camera, lid closed. Dry, no condensation.
  - Cap: three-quarter front, on a hidden form so the crown holds shape. Second view: side.
- Colourways: keep to the existing palette (forest green, slate blue, terracotta, sand, charcoal). Product colours should be muted and earthy so none clashes with the sage background.
- Branding: plain or invented "Poteca" marks only. No real brand logos.

## 2. Hero / lifestyle photo

- Scene: a runner or hiker seen from behind or in profile on a narrow ridge trail in the Carpathians. Candidates: the Bucegi plateau, the Fagaras ridge, Piatra Craiului. Alpine meadow, scattered spruce, rocky crest. Figure small in the frame (10-15% of the height), which leaves room for the headline.
- Mood: calm, early morning, a bit of mist in the valleys. Not heroic, no summit-pose cliches, no faces.
- Colour grade: slightly desaturated, cool shadows (teal-green), soft warm highlights (sand/cream, like the sun disc in the current illustration). Lift the blacks a little. The dominant greens should land near `#42695A`-`#244E3F`. Avoid orange sunsets and saturated blue sky.
- Clothing in shot: use pieces from the catalogue (slate-blue jacket, green shoes) so the hero advertises real products.
- Format: 4:3 landscape, delivered at 1600x1200. The page crops it to roughly 630x560 on the right half (about 9:8), so keep the subject and trail in the centre-right.
- Page text stays in the left panel. Do not put text on the photo, except the short caption already used.

## 3. Category tile photo

- Three tiles (Alergare, Imbracaminte, Echipament). Today each tile is about 182 px wide for the image and 170 px high.
- Option A (cheap): reuse the section 1 hero product of each category on `#EBEFEA`, cropped tighter (product fills about 80%).
- Option B (richer): a lifestyle detail crop in the same grade as the hero: shoes on a stony trail, a jacket sleeve with a zipper against grass, a pack on a rock. Square 1:1, 600x600 source, shallow depth of field, no people's faces.
- Pick one option for all three. Do not mix product cut-outs and lifestyle crops.

## 4. Layout / UX ideas (facts only, no claims)

1. Second image on hover (shoe three-quarter, apparel back, pack side). Cheap. Swap with a short fade, keep the card size fixed.
2. Colour swatches under the product name, only if facts.json lists colours. Costly: needs one shoot per colour and variant logic.
3. Lifestyle image as a banner in each category page header (about 1200x300 crop of the hero grade). Cheap.
4. Product page gallery: main image 12:11 plus a thumbnail strip, with one lifestyle shot last. Cheap to medium.
5. Spec strip on the card or product page (weight, volume, drop, material), taken from facts.json, in the existing small grey type. Cheap.
6. Category filter chips above the grid (for example Trail / Road for shoes). Medium.
7. "Wear it with" row on the product page linking to two other catalogue items, based on a fixed manual pairing. Medium.
8. Light, editorial split section on the home page: one large lifestyle photo plus one line of text and one link. Cheap, and it reuses the hero grade.

Not to be added: reviews, ratings, discounts, stock counts, "bestseller" or urgency badges, free-shipping lines, sustainability claims not in facts.json.

## 4b. What the big brands do (seen in a real browser)

- Patagonia home: full-bleed candid people-in-motion photo, natural light, headline on the left over the image.
- Patagonia grid: ghost-mannequin apparel, front, on a warm off-white tile, ~75–80% width; hover swaps to an on-body shot; swatches under the image.
- Patagonia product page: very large product shot on a soft tinted backdrop; every colourway reuses the exact same shot.
- Arc'teryx home: cool, muted palette (snow, stone), tight crops on gear in use, little sky.
- Arc'teryx footwear grid: single shoe, lateral, toe left, tilted 10–15° toe-down, warm sand backdrop, real soft shadow, tall 3:4 tiles; dark lifestyle crops for sub-category tiles.
- Salomon shoe grid: flat light-grey tiles, single shoe side-on from slightly above, ~85% width, identical angle for every product.
- Shared rule: one angle, one backdrop, one light per category, never mixed; colourways are always the same shot. (On and Hoka were not visible: consent wall / bot check.)

## 5. Sites looked at

Fetching was blocked for most of these. The notes below say what was actually seen versus what is general knowledge.

- Salomon (https://www.salomon.com/en-us/shop/men/shoes/trail-running): the one page that returned content (the fetch tool's result was not clearly labelled, but it matched this URL's order). Consistent front-view product shots, lifestyle shots of a runner on a ridge, restrained light page with image+title tiles and short caps labels. Took the "runner small in a ridge landscape" hero idea and the restrained tile pattern.
- Patagonia (https://www.patagonia.com/shop/mens-jackets-vests): the page returned a maintenance notice. No evidence from this page.
- Hoka (https://www.hoka.com): fetch failed (parse error). Not used as evidence.
- Arc'teryx (https://www.arcteryx.com/us/en/c/mens/shell-jackets): 403, no content. Not used as evidence.
- On (https://www.on.com/en-us/shop/mens/shoes/trail): empty page. Not used as evidence.
- Cotopaxi (https://www.cotopaxi.com/collections/backpacks): 429, no content.
- Decathlon Romania (https://www.decathlon.ro/buticuri/camping-drumetie): 403. Search results only confirm a category listing with colour filters, which supports the swatch/filter idea (idea 2, 6).
- Romanian specialists (Sportisimo, Alpinind): 403 and DNS failure. No evidence.

Gap: the specs in sections 1-3 come mostly from standard product-photo practice and the existing Poteca palette, not from verified observation of these shops. If time allows, check a few shops by hand in a normal browser before the shoot, in particular the ghost-mannequin choice and the hover image.
