// Formatted placeholders (no currency suffix): {{product.price_fmt}},
// {{product.sale_price_fmt}}, {{shop.free_shipping_threshold_fmt}} use Romanian
// money numbers (27,90 / 1.196); {{product.rating_fmt}} and
// {{shop.store_rating.rating_fmt}} use Romanian ratings (4,7).
// {{product.discount_label}} / {{product.discount_ends_label}} come from the
// first matching facts.discounts entry's label / ends_label. Missing facts are empty.
// Raw {{product.price}}, {{product.sale_price}}, {{product.rating}} and shop facts
// retain their original numeric values for variant scripts.
import {discountFor,unitPrice,numberRo} from './pricing.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {packRoot} from './pack.js';
export const SHOP = path.dirname(fileURLToPath(import.meta.url));
export const slots = ['global.top','global.header_after','global.body_end','home.hero_after','home.grid_before','category.grid_before','category.card_badge','product.price_after','product.atc_after','cart.summary_after'];
const warned = new Set();
export function registry(builtin = false) {
  const root = builtin ? (packRoot && path.join(packRoot,'builtins')) : path.resolve(process.env.SHOP_VARIANTS_DIR || path.join(packRoot || SHOP, 'variants'));
  const found = new Map();
  if (!root || !fs.existsSync(root)) return found;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue; // skip builder staging dirs
    try {
      const dir = path.join(root, entry.name);
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'variant.json'), 'utf8'));
      if (!/^[a-zA-Z0-9_-]+$/.test(meta.id) || meta.id !== entry.name || meta.id === 'control' || (!builtin && typeof meta.pattern_id !== 'string') || !meta.slots || typeof meta.slots !== 'object' || Array.isArray(meta.slots)) throw Error('Invalid metadata');
      if (meta.disabled === true) continue;
      function read(file) {
        if (typeof file !== 'string' || path.isAbsolute(file)) throw Error('Invalid filename');
        const resolved = fs.realpathSync(path.resolve(dir, file));
        if (!resolved.startsWith(fs.realpathSync(dir) + path.sep)) throw Error('File escapes variant folder');
        return fs.readFileSync(resolved, 'utf8');
      }
      const snippets = {};
      for (const [slot, file] of Object.entries(meta.slots)) {
        if (!slots.includes(slot)) throw Error('Unknown slot');
        snippets[slot] = read(file);
      }
      found.set(meta.id, { ...meta, snippets, cssText: meta.css ? read(meta.css) : '', jsText: meta.js ? read(meta.js) : '' });
    } catch (err) {
      const key = `${entry.name}:${err.message}`;
      if (!warned.has(key)) { console.warn(`Ignoring variant ${entry.name}: ${err.message}`); warned.add(key); }
    }
  }
  return found;
}
export const escape = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function fill(snippet, facts, product) {
  const review=facts.reviews?.[product?.slug];
  const discount=discountFor(facts,product);
  const p=product?{...product,rating:review?.rating??'',review_count:review?.count??'',stock:facts.stock?.[product.slug]??'',discount_percent:discount?.percent??'',sale_price:discount?unitPrice(facts,product):'',price_fmt:numberRo(product.price),sale_price_fmt:discount?numberRo(unitPrice(facts,product)):'',rating_fmt:review?.rating==null?'':Number(review.rating).toLocaleString('ro-RO'),discount_label:discount?.label??'',discount_ends_label:discount?.ends_label??''}:undefined;
  return snippet.replace(/{{\s*(shop|product)\.([\w.-]+)\s*}}/g, (_,source,field)=>{
    let value=source==='shop'?{...facts,free_shipping_threshold_fmt:facts.free_shipping_threshold==null?'':numberRo(facts.free_shipping_threshold),store_rating:{...facts.store_rating,rating_fmt:facts.store_rating?.rating==null?'':Number(facts.store_rating.rating).toLocaleString('ro-RO')}}:p;
    for(const key of field.split('.')) value=value!=null&&Object.hasOwn(Object(value),key)?value[key]:undefined;
    return escape(value);
  });
}
export function slotHtml(variant, name, facts, product, builtins=[]) {
  const base=builtins.filter(b=>b.snippets[name]).map(b=>`<div data-builtin="${escape(b.pattern_type||b.pattern_id)}">${fill(b.snippets[name],facts,product)}</div>`).join('');
  return `<div data-slot="${name}">${base}${fill(variant?.snippets[name]||'',facts,product)}</div>`;
}
