// DEV stage: "builds" a variant without an LLM. Writes the build record (one failed attempt for every third variant,
// so the retry state shows up) and a tiny real variant folder in the shop, so ?variant=<id> previews and live arms work.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson, now } from '../../../lib/contracts.js';
import { shopForBrief, shopPaths } from '../../../lib/shops.js';
import { tplDir, readTpl, copyInto, sleep } from './_kit.js';

const SLOT = { home: 'home.hero_after', category: 'category.grid_before', product: 'product.price_after', cart: 'cart.summary_after' };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export async function build(runDir, { patternId, variantId, revision = 0, feedback = [] }, opts = {}) {
  const brief = readJson(runDir, 'brief.json');
  const pattern = readJson(runDir, 'patterns.json').patterns.find((p) => p.id === patternId);
  if (!pattern) throw new Error(`unknown pattern ${patternId}`);
  const shop = shopPaths(shopForBrief(brief));
  const base = { variant_id: variantId, pattern_id: patternId, flag: variantId, revision, revise_feedback: feedback, preview_url: shop.localUrl ? `${shop.localUrl}/?variant=${variantId}` : null, updated_at: now() };
  if (pattern.needs_facts) {
    return writeJson(runDir, `variants/${variantId}.json`, { ...base, status: 'blocked_needs_facts', attempts: [], checks: { build: null, smoke: null, visibility: null }, failure_reason: pattern.facts_note || 'needs facts the shop cannot back', preview_url: null });
  }
  await sleep(900);
  // The variant folder (engine format, contracts/SHOP.md): one snippet in one slot, CSS scoped to this arm.
  const dir = path.join(process.env.SHOP_VARIANTS_DIR || shop.variantsDir, variantId);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const slot = pattern.type === 'banner' ? 'global.top' : SLOT[pattern.page] || 'home.hero_after';
  fs.writeFileSync(path.join(dir, 'snippet.html'), `<div data-pattern="${esc(patternId)}" class="dev-variant"><strong>${esc(pattern.title)}</strong><span>Dev-mode stand-in${revision ? ` (revision ${revision})` : ''}</span></div>\n`);
  fs.writeFileSync(path.join(dir, 'style.css'), `html[data-variant="${variantId}"] .dev-variant{display:flex;gap:12px;align-items:baseline;justify-content:center;padding:14px 20px;background:#fff7d6;color:#3b3200;border-block:1px solid #e6d37a;font:600 15px/1.4 system-ui,sans-serif}\nhtml[data-variant="${variantId}"] .dev-variant span{font-weight:400;opacity:.7}\n`);
  fs.writeFileSync(path.join(dir, 'variant.json'), JSON.stringify({ id: variantId, pattern_id: patternId, title: pattern.title, slots: { [slot]: 'snippet.html' }, css: 'style.css' }, null, 2) + '\n');
  // Screenshots: the real build shots of the template run (home, or the product page for everything else).
  const n = Number(patternId.replace(/\D/g, '')) || 1;
  const failFirst = n % 3 === 1 && revision === 0;
  const kind = pattern.page === 'home' ? 'v-p1-benefits-r0-a1-home' : 'v-p2-benefits-r0-a1-product';
  const shot = (k, a, suffix = '') => { const rel = `variants/shots/${variantId}-r${revision}-a${a}-${pattern.page}${suffix}.jpg`; copyInto(path.join(tplDir(), 'variants/shots', `${kind}${suffix}.jpg`), runDir, rel); return rel; };
  const ok = (detail, artifact) => ({ pass: true, detail, ...(artifact && { artifact }) });
  const passed = { build: ok(`ok: 3 files, slots ${slot}`), smoke: ok(`ok: 4 pages render data-variant="${variantId}" with no console errors; add-to-cart ok (cart 0→1)`), visibility: ok(`ok: [data-pattern="${patternId}"] visible on ${pattern.page}`, shot('v', failFirst ? 2 : 1)), mobile: ok('ok at 390x844: no sideways scroll', shot('v', failFirst ? 2 : 1, '-mobile')) };
  const attempts = [];
  if (failFirst) attempts.push({ n: 1, started_at: now(), checks: { build: passed.build, smoke: { pass: false, detail: 'stub: add-to-cart button hidden by the new block' }, visibility: null }, error: 'smoke failed', agent_log: 'dev stand-in builder: simulated failed smoke check', model: 'dev-fixture', cost_usd: 0 });
  attempts.push({ n: attempts.length + 1, started_at: now(), checks: passed, agent_log: 'dev stand-in builder: simulated passing build', model: 'dev-fixture', cost_usd: 0 });
  const screenshots = { [pattern.page]: passed.visibility.artifact, [`${pattern.page}-mobile`]: passed.mobile.artifact };
  return writeJson(runDir, `variants/${variantId}.json`, { ...base, status: 'verified', attempts, checks: passed, failure_reason: null, screenshots, cost_usd: 0 });
}
