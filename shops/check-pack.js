// Static validator for a shop pack (contracts/SHOP-PACKS.md). No network, no server.
// Usage: node shops/check-pack.js <pack-id> [<pack-id> …]   → exit 1 if any check fails.
// Checks: shop.json, catalog.json, facts.json, builtins/* (variant.json, slots, pattern_type, files, placeholders,
// data-pattern wrapper, no external URLs, numbers backed by facts/catalog), images (exist, < 150 KB), pack size < 6 MB.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_IMAGE = 150 * 1024;
const MAX_PACK = 6 * 1024 * 1024;
const LAYOUTS = ['classic', 'editorial', 'dense', 'boutique'];
const PALETTE = ['bg', 'surface', 'ink', 'muted', 'accent', 'accent_ink', 'line'];
const BASE_FACTS = ['name', 'free_shipping_threshold', 'currency', 'return_days', 'delivery_days', 'shipping_cost', 'payment_methods', 'contact_email'];
// Fields the engine adds to {{product.*}} from facts (shop/variants.js fill()).
const DERIVED = { rating: 'reviews', review_count: 'reviews', stock: 'stock', discount_percent: 'discounts', sale_price: 'discounts' };
const PRODUCT_SLOTS = ['category.card_badge', 'product.price_after', 'product.atc_after'];
const OVERLAY_TYPES = ['popup', 'takeover'];

// Fixed lists come from the contracts, so the check follows them if the lead changes them.
const PATTERN_TYPES = JSON.parse(fs.readFileSync(path.join(ROOT, 'contracts/patterns.schema.json'), 'utf8')).$defs.type.enum;
const SLOTS = [...new Set([...fs.readFileSync(path.join(ROOT, 'contracts/SHOP.md'), 'utf8').matchAll(/`((?:global|home|category|product|cart)\.[a-z_]+)`/g)].map((m) => m[1]))];

const isHex = (v) => typeof v === 'string' && /^#[\da-f]{3,8}$/i.test(v);
const nonEmpty = (v) => typeof v === 'string' && v.trim().length > 0;
// XML namespace URIs inside inline SVG are identifiers, not network requests.
const EXTERNAL = /(?:https?:)?\/\/(?!www\.w3\.org\/)[a-z0-9.-]+\.[a-z]{2,}/i;

function checkPack(id) {
  const dir = path.join(ROOT, 'shops', id);
  const fails = [];
  const warns = [];
  const fail = (m) => fails.push(m);
  const warn = (m) => warns.push(m);
  const readJson = (f) => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { fail(`${f}: ${e.code === 'ENOENT' ? 'missing' : 'invalid JSON: ' + e.message}`); return null; }
  };
  if (!fs.existsSync(dir)) return { id, fails: [`shops/${id} does not exist`], warns, stats: {} };

  // Engine serves public/ under /static/ and accepts "images/x", "/images/x" or "/static/images/x".
  const publicFile = (ref) => path.join(dir, 'public', String(ref).replace(/^\/?static\//, '').replace(/^\/+/, ''));
  const imageRefs = new Set();
  const needImage = (ref, where) => {
    if (!nonEmpty(ref)) return fail(`${where}: image missing`);
    if (EXTERNAL.test(ref) || /^[a-z]+:/i.test(ref)) return fail(`${where}: external/absolute image URL ${ref}`);
    const f = publicFile(ref);
    imageRefs.add(path.relative(dir, f));
    if (!fs.existsSync(f)) fail(`${where}: image not found ${ref}`);
  };

  // --- shop.json
  const shop = readJson('shop.json');
  if (shop) {
    if (shop.id !== id) fail(`shop.json: id "${shop.id}" must equal folder name "${id}"`);
    for (const k of ['name', 'tagline', 'vertical', 'language', 'country', 'currency', 'price_positioning']) if (!nonEmpty(shop[k])) fail(`shop.json: ${k} missing`);
    if (shop.currency && shop.currency !== 'RON') warn(`shop.json: currency ${shop.currency} (expected RON)`);
    const t = shop.theme || {};
    for (const k of PALETTE) if (!isHex(t.palette?.[k])) fail(`shop.json: theme.palette.${k} must be a hex colour`);
    for (const [k, v] of Object.entries(t.palette || {})) if (!PALETTE.includes(k) && (!/^[a-z_]+$/.test(k) || !isHex(v))) fail(`shop.json: theme.palette.${k} extra key must be [a-z_] with a hex value`);
    for (const k of ['font_heading', 'font_body']) if (!nonEmpty(t[k])) fail(`shop.json: theme.${k} missing`);
    if (!Number.isFinite(t.radius) || t.radius < 0) fail('shop.json: theme.radius must be a number ≥ 0');
    if (!LAYOUTS.includes(t.layout)) fail(`shop.json: theme.layout must be one of ${LAYOUTS.join('|')}`);
    // Bundled fonts: optional, named <family>-<weight>.(woff2|woff|ttf|otf) as shop/pack.js fontCss() expects.
    const fontsDir = path.join(dir, 'public/fonts');
    if (fs.existsSync(fontsDir)) {
      const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
      const files = fs.readdirSync(fontsDir).filter((f) => /\.(woff2?|ttf|otf)$/i.test(f));
      for (const k of ['font_heading', 'font_body']) if (t[k] && !files.some((f) => norm(f).startsWith(norm(t[k])))) warn(`shop.json: no bundled font file for ${t[k]} (falls back to system fonts)`);
    }
    const h = shop.hero || {};
    for (const k of ['title', 'text', 'cta']) if (!nonEmpty(h[k])) fail(`shop.json: hero.${k} missing`);
    needImage(h.image, 'shop.json hero.image');
    const b = shop.brief || {};
    if (!nonEmpty(b.category)) fail('shop.json: brief.category missing');
    const kc = b.known_competitors;
    if (!Array.isArray(kc) || kc.length < 2 || kc.length > 3) fail('shop.json: brief.known_competitors must list 2–3 URLs');
    else for (const u of kc) { try { if (new URL(u).protocol !== 'https:') fail(`shop.json: competitor ${u} must be https`); } catch { fail(`shop.json: competitor ${u} is not a URL`); } }
    const { brief, ...rest } = shop;
    if (EXTERNAL.test(JSON.stringify(rest))) fail('shop.json: external URL outside brief.known_competitors');
  }

  // --- catalog.json
  const catalog = readJson('catalog.json');
  const slugs = new Set();
  const productKeys = new Set();
  if (catalog) {
    const cats = new Set();
    if (!Array.isArray(catalog.categories) || !catalog.categories.length) fail('catalog.json: categories missing');
    for (const c of catalog.categories || []) {
      if (!/^[a-z0-9-]+$/.test(c.slug || '')) fail(`catalog.json: category slug "${c.slug}" invalid`);
      if (cats.has(c.slug)) fail(`catalog.json: duplicate category ${c.slug}`);
      cats.add(c.slug);
      for (const k of ['name', 'description']) if (!nonEmpty(c[k])) fail(`catalog.json: category ${c.slug}.${k} missing`);
      if (c.image !== undefined) needImage(c.image, `catalog.json category ${c.slug}.image`);
    }
    const products = catalog.products || [];
    if (products.length < 9 || products.length > 12) warn(`catalog.json: ${products.length} products (brief asks for 9–12)`);
    for (const p of products) {
      Object.keys(p).forEach((k) => productKeys.add(k));
      const where = `catalog.json product ${p.slug}`;
      if (!/^[a-z0-9-]+$/.test(p.slug || '')) fail(`catalog.json: product slug "${p.slug}" invalid`);
      if (slugs.has(p.slug)) fail(`catalog.json: duplicate product ${p.slug}`);
      slugs.add(p.slug);
      for (const k of ['name', 'type', 'description']) if (!nonEmpty(p[k])) fail(`${where}: ${k} missing`);
      if (!Number.isFinite(p.price) || p.price <= 0) fail(`${where}: price must be a positive number`);
      if (!cats.has(p.category)) fail(`${where}: unknown category ${p.category}`);
      if (!Array.isArray(p.sizes) || !p.sizes.length || !p.sizes.every(nonEmpty)) fail(`${where}: sizes must be a non-empty string array`);
      if (p.color !== undefined && !isHex(p.color)) fail(`${where}: color must be hex`);
      needImage(p.image, `${where}.image`);
      for (const [i, im] of (p.images || []).entries()) needImage(im, `${where}.images[${i}]`);
    }
    for (const c of cats) if (!products.some((p) => p.category === c)) warn(`catalog.json: category ${c} has no products`);
    if (EXTERNAL.test(JSON.stringify(catalog))) fail('catalog.json: contains an external URL');
  }

  // --- facts.json
  const facts = readJson('facts.json');
  if (facts) {
    for (const k of BASE_FACTS) if (facts[k] === undefined) fail(`facts.json: ${k} missing (same base keys as shop/data/facts.json)`);
    if (shop && facts.name !== shop.name) fail(`facts.json: name "${facts.name}" differs from shop.json name "${shop.name}"`);
    const slugMap = (obj, key, check) => {
      if (obj === undefined) return;
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return fail(`facts.json: ${key} must be an object keyed by product slug`);
      for (const [s, v] of Object.entries(obj)) { if (!slugs.has(s)) fail(`facts.json: ${key}.${s} is not a catalog product`); else check(s, v); }
    };
    slugMap(facts.reviews, 'reviews', (s, v) => {
      if (!(v?.rating >= 1 && v.rating <= 5)) fail(`facts.json: reviews.${s}.rating must be 1–5`);
      if (!Number.isInteger(v?.count) || v.count < 1) fail(`facts.json: reviews.${s}.count must be a positive integer`);
    });
    slugMap(facts.stock, 'stock', (s, v) => { if (!Number.isInteger(v) || v < 0) fail(`facts.json: stock.${s} must be an integer ≥ 0`); });
    if (facts.store_rating !== undefined) {
      const r = facts.store_rating;
      if (!(r?.rating >= 1 && r.rating <= 5) || !Number.isInteger(r?.count) || !nonEmpty(r?.source)) fail('facts.json: store_rating needs rating 1–5, integer count, source');
    }
    if (facts.free_returns !== undefined && typeof facts.free_returns !== 'boolean') fail('facts.json: free_returns must be boolean');
    if (facts.discounts !== undefined) {
      if (!Array.isArray(facts.discounts)) fail('facts.json: discounts must be an array');
      for (const [i, d] of (facts.discounts || []).entries()) {
        if (!nonEmpty(d.label)) fail(`facts.json: discounts[${i}].label missing`);
        if (!(d.percent > 0 && d.percent < 100)) fail(`facts.json: discounts[${i}].percent must be 1–99`);
        if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?([+-]\d\d:\d\d|Z)$/.test(d.ends_at || '') || Number.isNaN(Date.parse(d.ends_at))) fail(`facts.json: discounts[${i}].ends_at must be ISO 8601 with offset`);
        if (d.products !== 'all' && !(Array.isArray(d.products) && d.products.every((s) => slugs.has(s)))) fail(`facts.json: discounts[${i}].products must be "all" or catalog slugs`);
        if (Array.isArray(d.products) && catalog) for (const s of d.products) {
          const p = catalog.products.find((x) => x.slug === s);
          const sale = p.price * (1 - d.percent / 100);
          if (Math.abs(sale - Math.round(sale)) > 1e-9) warn(`facts.json: ${s} sale price ${sale.toFixed(2)} is not a whole RON amount`);
        }
      }
      const multi = [...slugs].filter((s) => (facts.discounts || []).filter((d) => d.products === 'all' || d.products?.includes(s)).length > 1);
      if (multi.length) warn(`facts.json: products in more than one discount (engine uses the first): ${multi.join(', ')}`);
    }
    if (facts.loyalty !== undefined && !(nonEmpty(facts.loyalty?.name) && facts.loyalty.points_per_ron > 0 && facts.loyalty.ron_per_100_points > 0)) fail('facts.json: loyalty needs name, points_per_ron, ron_per_100_points');
    if (facts.financing !== undefined && !(Number.isInteger(facts.financing?.months) && facts.financing.apr >= 0 && facts.financing.min_order >= 0)) fail('facts.json: financing needs integer months, apr ≥ 0, min_order ≥ 0');
    if (facts.newsletter !== undefined && !(facts.newsletter?.discount_percent > 0 && facts.newsletter.discount_percent < 100)) fail('facts.json: newsletter.discount_percent must be 1–99');
  }

  // Numbers a snippet may state: anything that appears in facts.json or catalog.json.
  const knownNumbers = new Set();
  const collect = (v) => {
    if (typeof v === 'number') knownNumbers.add(String(v));
    else if (typeof v === 'string') for (const m of v.matchAll(/\d+(?:[.,]\d+)?/g)) knownNumbers.add(m[0].replace(',', '.'));
    else if (v && typeof v === 'object') Object.values(v).forEach(collect);
  };
  collect(facts); collect(catalog);

  // --- builtins
  const types = [];
  const bdir = path.join(dir, 'builtins');
  const builtins = fs.existsSync(bdir) ? fs.readdirSync(bdir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')) : [];
  if (!builtins.length) warn('builtins/: none (the shop has no patterns of its own)');
  for (const { name } of builtins) {
    const where = `builtins/${name}`;
    const bpath = path.join(bdir, name);
    let meta;
    try { meta = JSON.parse(fs.readFileSync(path.join(bpath, 'variant.json'), 'utf8')); } catch (e) { fail(`${where}/variant.json: ${e.message}`); continue; }
    if (meta.id !== name) fail(`${where}: variant.json id "${meta.id}" must equal folder name`);
    if (!/^[a-zA-Z0-9_-]+$/.test(meta.id || '')) fail(`${where}: invalid id`);
    if (!PATTERN_TYPES.includes(meta.pattern_type)) fail(`${where}: pattern_type "${meta.pattern_type}" not in ${PATTERN_TYPES.join('|')}`);
    else types.push(meta.pattern_type);
    if (!nonEmpty(meta.title)) warn(`${where}: title missing`);
    if (!meta.slots || typeof meta.slots !== 'object' || !Object.keys(meta.slots).length) { fail(`${where}: slots missing`); continue; }
    const files = [];
    const readFile = (f, label) => {
      if (typeof f !== 'string' || path.isAbsolute(f) || f.includes('..')) { fail(`${where}: ${label} filename "${f}" invalid`); return null; }
      try { const text = fs.readFileSync(path.join(bpath, f), 'utf8'); files.push({ f, text }); return text; } catch { fail(`${where}: ${label} file ${f} missing`); return null; }
    };
    // popups are always overlays; a takeover may also be an in-page hero (e.g. home.hero_after), which is fine
    if ((meta.pattern_type === 'popup' || (meta.pattern_type === 'takeover' && Object.keys(meta.slots).includes('global.body_end'))) && Object.keys(meta.slots).some((s) => s !== 'global.body_end')) fail(`${where}: ${meta.pattern_type} overlays must use only slot global.body_end (engine skips it when cookie ab_popups=off)`);
    for (const [slot, file] of Object.entries(meta.slots)) {
      if (!SLOTS.includes(slot)) fail(`${where}: slot ${slot} not in SHOP.md (${SLOTS.join(', ')})`);
      const html = readFile(file, `slot ${slot}`);
      if (html === null) continue;
      if (!/data-pattern="[^"]+"/.test(html)) warn(`${where}/${file}: no data-pattern wrapper (ok for builtins: the engine wraps them in data-builtin)`);
      for (const m of html.matchAll(/{{\s*(\w+)\.([\w.-]+)\s*}}/g)) {
        const [ph, src, field] = m;
        if (src === 'shop') {
          let v = facts;
          for (const k of field.split('.')) v = v != null && Object.hasOwn(Object(v), k) ? v[k] : undefined;
          if (v === undefined || v === null) fail(`${where}/${file}: ${ph} does not resolve in facts.json`);
          else if (typeof v === 'object') fail(`${where}/${file}: ${ph} resolves to an object, not a value`);
        } else if (src === 'product') {
          if (!PRODUCT_SLOTS.includes(slot)) fail(`${where}/${file}: ${ph} used outside a product slot (${slot})`);
          if (DERIVED[field]) { if (!facts?.[DERIVED[field]]) fail(`${where}/${file}: ${ph} needs facts.${DERIVED[field]}`); else if (DERIVED[field] !== 'discounts' && slugs.size && [...slugs].some((s) => facts[DERIVED[field]][s] === undefined)) warn(`${where}/${file}: ${ph} is empty for products missing from facts.${DERIVED[field]}`); }
          else if (!productKeys.has(field)) fail(`${where}/${file}: ${ph} is not a catalog product field`);
        } else fail(`${where}/${file}: unknown placeholder ${ph}`);
      }
      // Visible text only: drop tags, attributes, entities and placeholders, then every number must be backed.
      const text = html.replace(/<[^>]*>/g, ' ').replace(/{{[^}]*}}/g, ' ').replace(/&[#\w]+;/g, ' ');
      for (const m of text.matchAll(/\d+(?:[.,]\d+)?/g)) {
        const n = m[0].replace(',', '.');
        if (Number(n) > 10 && !knownNumbers.has(n)) fail(`${where}/${file}: number "${m[0]}" in visible text is not in facts.json or catalog.json (use a {{shop.*}} placeholder)`);
      }
    }
    if (meta.css) readFile(meta.css, 'css');
    if (meta.js) readFile(meta.js, 'js');
    for (const { f, text } of files) {
      if (EXTERNAL.test(text)) fail(`${where}/${f}: external URL ${text.match(EXTERNAL)[0]}`);
      if (/data-variant/.test(text) && f.endsWith('.css')) fail(`${where}/${f}: builtin CSS must not be scoped to a variant id (it renders in every arm)`);
      if (/\?variant=|[?&]track=/.test(text)) fail(`${where}/${f}: links must not carry ?variant= or track=`);
      if (f.endsWith('.js') && /\b(fetch|XMLHttpRequest|sendBeacon|WebSocket)\b/.test(text)) fail(`${where}/${f}: builtin JS must not make network calls`);
      if (f.endsWith('.js') && /#add-to-cart|getElementById\(['"]add-to-cart/.test(text)) warn(`${where}/${f}: touches #add-to-cart; make sure it stays usable`);
      for (const m of text.matchAll(/(?:src|href)="(\/static\/[^"]+)"|url\(\s*["']?(\/static\/[^"')]+)/g)) needImage(m[1] || m[2], `${where}/${f}`);
    }
  }

  // --- images and size
  let total = 0;
  const walk = (d) => fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]) : [];
  const skip = (f) => /^(shots|runtime|variants)\//.test(path.relative(dir, f));
  for (const f of walk(dir)) if (!skip(f)) total += fs.statSync(f).size;
  const images = walk(path.join(dir, 'public')).filter((f) => /\.(webp|jpe?g|png|svg|gif|avif)$/i.test(f));
  for (const f of images) {
    const size = fs.statSync(f).size;
    if (size >= MAX_IMAGE) fail(`${path.relative(dir, f)}: ${(size / 1024).toFixed(0)} KB ≥ 150 KB`);
    if (!imageRefs.has(path.relative(dir, f))) warn(`${path.relative(dir, f)}: not referenced by shop/catalog/builtins`);
  }
  if (total >= MAX_PACK) fail(`pack size ${(total / 1048576).toFixed(2)} MB ≥ 6 MB (excluding shots/, runtime/, variants/)`);
  return { id, fails, warns, stats: { products: catalog?.products?.length ?? 0, categories: catalog?.categories?.length ?? 0, builtins: types, images: images.length, mb: (total / 1048576).toFixed(2) } };
}

const ids = process.argv.slice(2);
if (!ids.length) { console.error('usage: node shops/check-pack.js <pack-id> [<pack-id> …]'); process.exit(2); }
let bad = 0;
for (const id of ids) {
  const r = checkPack(id);
  const s = r.stats;
  console.log(`${r.fails.length ? 'FAIL' : 'PASS'} ${id}: ${s.categories} categories, ${s.products} products, ${s.images} images, ${s.mb} MB, builtins [${(s.builtins || []).join(', ')}]; lacks [${PATTERN_TYPES.filter((t) => !(s.builtins || []).includes(t)).join(', ')}]`);
  for (const m of new Set(r.fails)) console.log(`  ✗ ${m}`);
  for (const m of new Set(r.warns)) console.log(`  ! ${m}`);
  if (r.fails.length) bad++;
}
process.exit(bad ? 1 : 0);
