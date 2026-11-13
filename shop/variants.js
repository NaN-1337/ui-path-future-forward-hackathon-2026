import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const SHOP = path.dirname(fileURLToPath(import.meta.url));
export const slots = ['global.top','global.header_after','global.body_end','home.hero_after','home.grid_before','category.grid_before','category.card_badge','product.price_after','product.atc_after','cart.summary_after'];
const warned = new Set();
export function registry() {
  const root = path.resolve(process.env.SHOP_VARIANTS_DIR || path.join(SHOP, 'variants'));
  const found = new Map();
  if (!fs.existsSync(root)) return found;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue; // skip builder staging dirs
    try {
      const dir = path.join(root, entry.name);
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'variant.json'), 'utf8'));
      if (!/^[a-zA-Z0-9_-]+$/.test(meta.id) || meta.id !== entry.name || meta.id === 'control' || typeof meta.pattern_id !== 'string' || !meta.slots || typeof meta.slots !== 'object' || Array.isArray(meta.slots)) throw Error('Invalid metadata');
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
export function slotHtml(variant, name, facts, product) {
  const snippet = variant?.snippets[name] || '';
  return `<div data-slot="${name}">${snippet.replace(/{{\s*(shop|product)\.([\w]+)\s*}}/g, (_, source, field) => escape((source === 'shop' ? facts : product)?.[field]))}</div>`;
}
