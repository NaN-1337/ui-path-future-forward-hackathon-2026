// Where a pattern goes and how it is judged:
//  - RECIPES: per pattern type, a short concrete build recipe and the slot(s) to use on each page.
//  - patternMode(): 'overlay' (popup, or a takeover the agent built as an overlay in global.body_end) or 'inline'.
//  - The shop's builtins: listed from <pack>/builtins/*/variant.json and measured on the control page of the
//    private shop (box, position, z-index, text), so the coding agent knows what not to sit under or collide
//    with, and the checks can name a builtin in human words ("Volt's own offer bar").
// Pure helpers are exported for the unit tests; measureLayout() needs a browser.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../lib/env.js';
import { VIEWPORT, MOBILE_VIEWPORT, pagePaths } from './check-browser.js';

const FIXED_VID = '00000000-0000-4000-8000-000000000000';
export const OVERLAY_Z = 1000;

// Slot order per page = preferred first. '*' = any page.
export const RECIPES = {
  popup: {
    mode: 'overlay',
    slots: { '*': ['global.body_end'] },
    recipe: ({ variantId, page, z }) => (page === 'product' ? `A small panel that opens on load in a bottom corner of the product page (global.body_end): the data-pattern element is position:fixed (z-index:${z}), at most 360px wide on desktop and calc(100% - 32px) on a phone, placed so it never overlaps #add-to-cart (check the control screenshots; on a phone keep it under 30% of the screen height). No backdrop. Content: a short heading, one sentence, one link to a shop page and a close button <button type="button" data-close aria-label="Închide"> with a 44px hit area. The element starts with the hidden attribute; script.js opens it only on product pages (${PAGE_TEST.product}) and only once per visitor (localStorage key "${variantId}-seen", set when it opens; guard localStorage with try/catch), immediately after load (no delay over 300 ms, no entrance animation); it closes on the close button and on Esc. No e-mail field and no subscribe promise.` : `A dialog that opens on load over the ${page} page. Put it in global.body_end. The data-pattern element is a position:fixed layer (inset:0; z-index:${z}) that holds a dim backdrop (color-mix() of the ink token and transparent, about 45%) and ONE centred panel: max-width 440px on desktop; on a phone width calc(100% - 32px) and max-height 85vh with its own scrolling. Panel content: a short heading, one or two sentences, one primary link to a shop page, and a close button <button type="button" data-close aria-label="Închide"> with a 44px hit area. The layer starts with the hidden attribute; script.js opens it ${PAGE_TEST[page] ? `only on the ${page} page (${PAGE_TEST[page]})` : 'on the page it belongs to'} and only once per visitor (localStorage key "${variantId}-seen", set when it opens; guard localStorage with try/catch), immediately after load (no delay over 300 ms, no entrance animation). Close it on the close button, on Esc and on a click on the backdrop; move focus into the panel when it opens and back to the page when it closes. No e-mail field and no subscribe promise (the shop cannot send anything): the action is a link to a shop page. Covering the page while open is expected; it must never stay open (it always closes) and never appear on another page.`),
  },
  takeover: {
    mode: 'inline',
    slots: { home: ['home.hero_after'], category: ['category.grid_before'], product: ['product.atc_after'], cart: ['cart.summary_after'] },
    recipe: ({ slot }) => `A full-width campaign block that takes over the top of the page in ${slot}: one large block aligned to the page container like the shop's hero (desktop 260-420px tall), with a headline, one or two lines of support and one primary link to a shop page; on a phone it stacks and stays under 520px tall. It sits in the normal page flow: never a floating card, never position:fixed or absolute over other content, never a modal, no close button. Model its type scale and spacing on the shop's own hero.`,
  },
  banner: {
    mode: 'inline',
    slots: { '*': ['global.top', 'global.header_after'] },
    recipe: ({ slot }) => `A full-width strip in ${slot}: one short message and at most one link, content aligned to the page container, 40-56px tall on desktop, at most two lines on a phone. Normal page flow: not fixed, not sticky, no close button needed.`,
  },
  benefits: {
    mode: 'inline',
    slots: { home: ['global.header_after', 'home.hero_after'], category: ['category.grid_before', 'global.header_after'], product: ['product.atc_after', 'product.price_after'], cart: ['cart.summary_after'] },
    recipe: ({ slot }) => `A row of 3-4 benefits in ${slot} (drawn icon + short label + the fact), in the normal page flow; on a phone a 2x2 grid or a compact list.`,
  },
  offer_framing: {
    mode: 'inline',
    slots: { product: ['product.price_after'], cart: ['cart.summary_after'], category: ['category.grid_before'], home: ['home.hero_after', 'home.grid_before'] },
    recipe: ({ slot }) => `A compact block in ${slot} that frames what the price includes (label/value rows aligned to the column it sits in), in the normal page flow.`,
  },
  proof: {
    mode: 'inline',
    slots: { product: ['product.price_after'], category: ['category.grid_before', 'category.card_badge'], home: ['home.grid_before'], cart: ['cart.summary_after'] },
    recipe: ({ slot }) => `Proof set in type in ${slot}: the fact large, its meaning in one quiet line; facts only; normal page flow.`,
  },
  catalogue_highlight: {
    mode: 'inline',
    slots: { category: ['category.card_badge'], home: ['home.grid_before'], product: ['product.price_after'], cart: ['cart.summary_after'] },
    recipe: ({ slot }) => (slot === 'category.card_badge'
      ? 'A small label in category.card_badge (rendered inside every product image): position it in an image corner that no builtin badge uses, 4px inset, legible at phone size, never covering the product.'
      : `A small highlight in ${slot}, in the normal page flow.`),
  },
  rewards: {
    mode: 'inline',
    slots: { product: ['product.atc_after'], cart: ['cart.summary_after'], home: ['home.hero_after'], category: ['category.grid_before'] },
    recipe: ({ slot }) => `One line in ${slot} that explains the reward with numbers from facts only, a single drawn icon at most, normal page flow.`,
  },
  carousel: {
    mode: 'inline',
    slots: { home: ['home.grid_before', 'home.hero_after'], category: ['category.grid_before'], product: ['product.atc_after'], cart: ['cart.summary_after'] },
    recipe: ({ slot }) => `A row of cards in ${slot} that scrolls sideways inside itself (overflow-x:auto, scroll-snap), arrows optional, no autoplay; the page itself must not scroll sideways.`,
  },
};
const PAGE_TEST = {
  home: "location.pathname === '/'",
  category: "location.pathname.startsWith('/c/')",
  product: "location.pathname.startsWith('/p/')",
  cart: "location.pathname === '/cart'",
};

/** Preferred slots for a pattern type on a page. */
export function recipeSlots(type, page) {
  const r = RECIPES[type];
  if (!r) return [];
  return r.slots[page] || r.slots['*'] || [];
}

/** 'overlay' for popups and for a takeover built as an overlay in global.body_end; otherwise 'inline'. */
export function patternMode(pattern, files = null) {
  if (pattern.type === 'popup') return 'overlay';
  if (pattern.type === 'takeover' && files) {
    try {
      const vj = JSON.parse(files['variant.json'] || '{}');
      if (vj.slots && Object.keys(vj.slots).includes('global.body_end')) return 'overlay';
    } catch {}
  }
  return 'inline';
}

// ---------------------------------------------------------------------------------------------
// Builtins: static list + human names
// ---------------------------------------------------------------------------------------------

const TYPE_WORDS = {
  banner: 'announcement bar', benefits: 'benefits row', carousel: 'carousel', catalogue_highlight: 'product badges',
  offer_framing: 'offer box', popup: 'popup', takeover: 'campaign block', proof: 'rating block', rewards: 'loyalty block',
};
/** "offer bar", "carousel"… what a shop owner calls a builtin of this type in this slot. */
export function builtinWord(type, slot) {
  if (type === 'offer_framing' && /^global\.(top|header_after)$/.test(slot || '')) return 'offer bar';
  if (type === 'benefits' && /^global\./.test(slot || '')) return 'benefits bar';
  return TYPE_WORDS[type] || 'element';
}
/** "Volt's own offer bar (“Black Friday Volt”)". */
export function builtinName({ type, slot, text }, shopName) {
  const owner = shopName ? `${shopName}'s own` : "The shop's own";
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return `${owner} ${builtinWord(type, slot)}${t ? ` (“${t.length > 32 ? `${t.slice(0, 30).trim()}…` : t}”)` : ''}`;
}

/** The pack's builtins from <pack>/builtins/*\/variant.json: [{ id, type, title, slots }]. Poteca (no pack) has none. */
export function packBuiltins(pack = process.env.SHOP_PACK) {
  if (!pack) return [];
  const dir = path.resolve(ROOT, pack, 'builtins');
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!e.isDirectory()) continue;
    try {
      const vj = JSON.parse(fs.readFileSync(path.join(dir, e.name, 'variant.json'), 'utf8'));
      out.push({ id: vj.id || e.name, type: vj.pattern_type || 'element', title: vj.title || '', slots: Object.keys(vj.slots || {}) });
    } catch {}
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Measuring the control page
// ---------------------------------------------------------------------------------------------

/** In-page: slots and builtins of the current page (runs inside the browser). */
function measureInPage() {
  const firstText = (el) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      const s = t.textContent.replace(/\s+/g, ' ').trim();
      if (s.length >= 2 && getComputedStyle(t.parentElement).display !== 'none') return s.slice(0, 60);
    }
    return '';
  };
  const box = (el) => {
    // A wrapper's own box can be empty when its child is positioned: union of the element and its children.
    const rs = [el, ...el.children].map((x) => x.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
    if (!rs.length) return null;
    const l = Math.min(...rs.map((r) => r.left)), t = Math.min(...rs.map((r) => r.top)), r = Math.max(...rs.map((r) => r.right)), b = Math.max(...rs.map((r) => r.bottom));
    return { x: Math.round(l), y: Math.round(t + scrollY), w: Math.round(r - l), h: Math.round(b - t) };
  };
  const posOf = (el) => {
    for (const x of [el, ...el.children]) { const p = getComputedStyle(x).position; if (p !== 'static') return p; }
    return 'static';
  };
  const zOf = (el) => {
    for (const x of [el, ...el.children]) { const z = getComputedStyle(x).zIndex; if (z !== 'auto') return Number(z); }
    return null;
  };
  const slots = [...document.querySelectorAll('[data-slot]')].map((s) => {
    const r = s.getBoundingClientRect();
    return { slot: s.dataset.slot, top: Math.round(r.top + scrollY), bottom: Math.round(r.bottom + scrollY), builtins: s.querySelectorAll(':scope > [data-builtin]').length };
  });
  const seen = new Set();
  const builtins = [];
  for (const b of document.querySelectorAll('[data-builtin]')) {
    const slot = b.closest('[data-slot]')?.dataset.slot || '';
    const key = `${slot}|${b.dataset.builtin}`;
    if (seen.has(key)) continue; // card badges repeat per product: the first one is enough
    seen.add(key);
    builtins.push({ type: b.dataset.builtin, slot, box: box(b), position: posOf(b), z: zOf(b), text: firstText(b) });
  }
  let maxZ = 0;
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.position !== 'static' && cs.zIndex !== 'auto') maxZ = Math.max(maxZ, Number(cs.zIndex) || 0);
  }
  return { slots, builtins, maxZ, docH: document.documentElement.scrollHeight };
}

/**
 * measureLayout({ browser, origin, page }) -> { page, desktop: {slots, builtins, maxZ}, mobile: {...}, builtins: [static list] }
 * Control page, cookie ab_popups=off (as the checks see it); builtin popups are listed from the pack (static).
 */
export async function measureLayout({ browser, origin, page }) {
  const url = `${origin}${pagePaths()[page]}?variant=control`;
  const out = { page, builtins: packBuiltins() };
  for (const [kind, opts] of [['desktop', { viewport: VIEWPORT }], ['mobile', { viewport: MOBILE_VIEWPORT, isMobile: true, hasTouch: true }]]) {
    const ctx = await browser.newContext({ locale: 'ro-RO', reducedMotion: 'reduce', ...opts });
    try {
      await ctx.addCookies([{ name: 'ab_popups', value: 'off', url: origin }, { name: 'ab_vid', value: FIXED_VID, url: origin }]);
      await ctx.route('**/*', (r) => (r.request().url().startsWith(origin) || /^(data|blob):/.test(r.request().url()) ? r.continue() : r.abort()));
      const p = await ctx.newPage();
      await p.goto(url, { waitUntil: 'load', timeout: 15000 });
      await p.waitForTimeout(300);
      out[kind] = await p.evaluate(measureInPage);
    } finally { await ctx.close(); }
  }
  return out;
}

/**
 * The slot to recommend for this pattern on this shop, with how to stay above the fold when a builtin already
 * fills that slot. Pure (layout = measureLayout() output or null).
 */
export function recommendPlacement({ pattern, layout }) {
  const slots = recipeSlots(pattern.type, pattern.page);
  const mode = RECIPES[pattern.type]?.mode || 'inline';
  const fold = VIEWPORT.height - 16;
  const onPage = (s) => (layout?.desktop?.slots || []).find((x) => x.slot === s);
  let slot = slots[0] || null, firstInSlot = false, note = '';
  if (mode === 'inline' && layout?.desktop && slots.length) {
    // Prefer the first recommended slot whose snippet would start above the fold (when it must), else put the
    // block first inside the slot (before the builtin) with CSS order.
    const cands = slots.map((s) => ({ s, m: onPage(s) })).filter((c) => c.m);
    const ok = cands.find((c) => !(pattern.visibility >= 3) || c.m.bottom < fold);
    if (ok) slot = ok.s;
    else if (cands.length) {
      slot = cands[0].s;
      const m = cands[0].m;
      if (m.builtins && m.top < fold) {
        firstInSlot = true;
        note = `The shop's own element already fills ${slot} (y=${m.top}-${m.bottom}px), so a snippet there would start at y≈${m.bottom}px, below the fold. Put your block FIRST in the slot: html[data-variant="ID"] [data-slot="${slot}"] { display: flex; flex-direction: column; } and order: -1 on your data-pattern element (keep a gap to the builtin below it with margin or gap).`;
      }
    }
  }
  return { mode, slot, slots, firstInSlot, note, z: Math.max(OVERLAY_Z, (layout?.desktop?.maxZ || 0) + 10) };
}

const fmtBox = (b) => (b ? `y=${b.y}-${b.y + b.h}px, x=${b.x}-${b.x + b.w}px` : 'not visible');

/** Prompt section: the type recipe + recommended slot + the shop's builtins to stay clear of. */
export function placementBrief({ pattern, variantId, layout, shopName }) {
  const rec = recommendPlacement({ pattern, layout });
  const R = RECIPES[pattern.type];
  const lines = [];
  lines.push(`## Recipe for a ${pattern.type} (follow it; it is what the reviewers expect)`);
  if (R) {
    lines.push(R.recipe({ variantId, page: pattern.page, slot: rec.slot, z: rec.z }));
    lines.push(`Slot to use: ${rec.slot}${rec.slots.length > 1 ? ` (alternatives that also fit: ${rec.slots.filter((s) => s !== rec.slot).join(', ')})` : ''}.`);
    if (rec.note) lines.push(rec.note.replace('"ID"', `"${variantId}"`));
  } else lines.push('Build it in the slot that fits the description, in the normal page flow.');
  const desk = layout?.desktop?.builtins || [];
  const mob = layout?.mobile?.builtins || [];
  const stat = layout?.builtins || [];
  if (desk.length || stat.length) {
    lines.push(`\n## ${shopName || 'The shop'}'s own built-in elements (every visitor sees them, control included)`);
    lines.push(`Your element must not sit under, on top of, or collide with these, and must not duplicate one of them (if it shares a topic, it adds something they do not show). Measured on the control ${pattern.page} page (desktop 1280px / phone 390px):`);
    for (const b of desk) {
      const m = mob.find((x) => x.slot === b.slot && x.type === b.type);
      lines.push(`  - ${builtinName(b, shopName)}: type ${b.type} in ${b.slot}; desktop ${fmtBox(b.box)}; phone ${fmtBox(m?.box)}; position ${b.position}${b.z != null ? `, z-index ${b.z}` : ''}.`);
    }
    for (const b of stat.filter((s) => s.slots.some((sl) => sl === 'global.body_end') && ['popup', 'takeover'].includes(s.type))) {
      lines.push(`  - ${shopName || 'The shop'}'s own ${builtinWord(b.type, 'global.body_end')} "${b.title}" (global.body_end): opens on load for real visitors but is switched off during the automatic checks; do not build a second popup with the same purpose.`);
    }
    const sameSlot = desk.filter((b) => b.slot === rec.slot);
    if (sameSlot.length) lines.push(`Your snippet in ${rec.slot} renders AFTER ${sameSlot.map((b) => builtinName(b, shopName)).join(' and ')} in the same slot.`);
    if (rec.mode === 'overlay') lines.push(`An overlay goes above everything: use z-index ${rec.z} or more (the highest z-index on the page is ${layout?.desktop?.maxZ || 0}).`);
    else lines.push('Keep the element in the normal page flow (no position:absolute/fixed over neighbours, no negative margins); a badge in category.card_badge must use a different corner than the builtin badges.');
  }
  return { text: lines.join('\n'), rec };
}

/** One line for the design reviewer: where the element is supposed to be. */
export function intendedPlacement({ pattern, files, layout }) {
  const mode = patternMode(pattern, files);
  let slots = [];
  try { slots = Object.keys(JSON.parse(files?.['variant.json'] || '{}').slots || {}); } catch {}
  const rec = recommendPlacement({ pattern, layout });
  if (mode === 'overlay') return `an overlay dialog in global.body_end that opens on load over the ${pattern.page} page and closes with its close button, Esc and the backdrop`;
  return `inline in the ${pattern.page} page flow, in ${slots.join(' + ') || rec.slot || 'its slot'}${rec.slot && !slots.includes(rec.slot) ? ` (recipe slot: ${rec.slot})` : ''}`;
}
