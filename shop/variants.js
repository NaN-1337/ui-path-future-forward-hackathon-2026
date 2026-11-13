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
import {packRoot, runtimeRoot} from './pack.js';
export const SHOP = path.dirname(fileURLToPath(import.meta.url));
export const slots = ['global.top','global.header_after','global.body_end','home.hero_after','home.grid_before','category.grid_before','category.card_badge','product.price_after','product.atc_after','cart.summary_after'];
const warned = new Set();
function scan(root, builtin = false, adopted = false) {
  const found = new Map();
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); }
  catch (err) {
    if (err.code !== 'ENOENT') console.warn(`Ignoring variant directory ${root}: ${err.message}`);
    return found;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue; // skip builder staging dirs
    try {
      const dir = path.join(root, entry.name);
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'variant.json'), 'utf8'));
      if (!/^[a-zA-Z0-9_-]+$/.test(meta.id) || meta.id !== entry.name || meta.id === 'control' || ((!builtin || adopted) && typeof meta.pattern_id !== 'string') || !meta.slots || typeof meta.slots !== 'object' || Array.isArray(meta.slots)) throw Error('Invalid metadata');
      if (adopted && (typeof meta.pattern_type !== 'string' || !meta.pattern_type || typeof meta.adopted_from?.at !== 'string' || !Number.isFinite(Date.parse(meta.adopted_from.at)))) throw Error('Invalid adoption metadata');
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
      let cssText = meta.css ? read(meta.css) : '';
      if (adopted) {
        // Builder scopes the winner to its preview arm. As baseline it applies to all arms.
        const id = meta.id; // restricted to letters, digits, underscores and hyphens above
        cssText = cssText.replace(new RegExp(`html\\s*\\[\\s*data-variant\\s*=\\s*(?:"${id}"|'${id}'|${id})\\s*\\]`, 'g'), 'html');
      }
      found.set(meta.id, { ...meta, adopted, snippets, cssText, jsText: meta.js ? read(meta.js) : '' });
    } catch (err) {
      const key = `${root}/${entry.name}:${err.message}`;
      if (!warned.has(key)) { console.warn(`Ignoring variant ${entry.name}: ${err.message}`); warned.add(key); }
    }
  }
  return found;
}
// Build a fresh snapshot for each request; no restart is needed after adoption/revert.
export function registry(builtin = false, builtins) {
  if (builtin) {
    const base = scan(path.join(packRoot || SHOP, 'builtins'), true);
    const adopted = [...scan(path.resolve(process.env.ADOPTED_DIR || path.join(runtimeRoot, 'adopted')), true, true).values()]
      .sort((a,b)=>Date.parse(a.adopted_from.at)-Date.parse(b.adopted_from.at)||a.id.localeCompare(b.id));
    for (const item of adopted) {
      // On an id collision the adopted copy wins, in adoption order after pack builtins.
      base.delete(item.id);
      base.set(item.id, item);
    }
    return base;
  }
  const found = scan(path.resolve(process.env.SHOP_VARIANTS_DIR || path.join(packRoot || SHOP, 'variants')));
  for (const item of (builtins || registry(true)).values()) if (item.adopted) found.delete(item.id);
  return found;
}
export function enabledBuiltins(builtins, popupsOff) {
  return builtins.map(b=>popupsOff&&['popup','takeover'].includes(b.pattern_type)?{...b,snippets:Object.fromEntries(Object.entries(b.snippets).filter(([k])=>k!=='global.body_end'))}:b).filter(b=>Object.keys(b.snippets).length);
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
