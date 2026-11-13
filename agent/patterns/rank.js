// Gap ranking: merge instances across sites per (type, page), then score.
//
// score = (0.40·frequency + 0.25·vis + 0.20·cheap + 0.15) × (we_have ? 0.2 : 1) × (needs_facts ? 0.6 : 1)
//   frequency = share of approved competitor sites (with ≥1 usable capture) showing the type on that page
//   vis       = (visibility − 1) / 2      visibility 3 = top of the box within the first 900 px (above the fold)
//   cheap     = (3 − build_cost) / 2      build_cost from the type and our slot system (contracts/SHOP.md)
//   0.15      = base so a lone, visible, cheap gap still beats a common pattern we already have
// Patterns we already have keep 20 % of their score (≤ 0.2, below every buildable gap, whose minimum is 0.15 + 0.4/sites); patterns our facts cannot back keep 60 %, so they
// stay visible to the owner (flagged) but sink below buildable gaps.

export const FOLD = 900;

// Cost in our slot system: 1 = one static snippet in an existing slot; 2 = snippet + per-product data or JS;
// 3 = new mechanism (loyalty, full-page takeover with its own creative).
export const BASE_COST = { banner: 1, benefits: 1, catalogue_highlight: 2, offer_framing: 2, carousel: 2, popup: 2, proof: 2, rewards: 3, takeover: 3 };
// Types that live on every page (global slots), so a self instance on any page counts as "we have it".
const GLOBAL = new Set(['banner', 'popup', 'takeover']);

/** Which claim kinds our facts can back. facts may be null (file missing). */
export function backableClaims(facts) {
  const f = facts || { free_shipping_threshold: true, return_days: true, delivery_days: true, payment_methods: true };
  const has = (...keys) => keys.some((k) => f[k] !== undefined && f[k] !== null && !(Array.isArray(f[k]) && !f[k].length));
  const ok = new Set(['none', 'product_categories', 'new_arrivals']);
  if (has('free_shipping_threshold')) ok.add('free_shipping');
  if (has('return_days')) ok.add('returns');
  if (has('delivery_days')) ok.add('delivery_time');
  if (has('payment_methods')) ok.add('payment_methods');
  if (has('contact_email', 'contact_phone')) ok.add('contact_support');
  if (has('reviews', 'review_count', 'rating')) ok.add('reviews_ratings');
  if (has('store_rating')) ok.add('store_rating');
  if (has('stock', 'stock_counts')) ok.add('stock_level');
  if (has('sale', 'discounts', 'old_prices')) ok.add('discount_price');
  if (has('coupon_codes')) ok.add('coupon_code');
  if (has('loyalty')) ok.add('loyalty_points');
  if (has('warranty')) ok.add('authenticity_warranty');
  return ok;
}

const CLAIM_LABEL = {
  reviews_ratings: 'product reviews/ratings', store_rating: 'a store rating', stock_level: 'stock counts', countdown_deadline: 'offer deadlines',
  live_viewers: 'live visitor counts', sold_count: 'sold counts', discount_price: 'sale prices/discounts', coupon_code: 'coupon codes',
  loyalty_points: 'a loyalty programme', authenticity_warranty: 'authenticity/warranty guarantees', brand_logos: 'brand partnerships',
};
// Types that cannot exist without a specific fact, whatever the model tagged.
const TYPE_NEEDS = { proof: ['reviews_ratings', 'store_rating'], rewards: ['loyalty_points'] };

/** needs_facts: true when no observed instance could be rebuilt using only facts we can back. */
export function factsVerdict(type, instances, backable) {
  const unback = (claims) => claims.filter((c) => !backable.has(c));
  const typeNeeds = TYPE_NEEDS[type];
  const typeOk = !typeNeeds || typeNeeds.some((c) => backable.has(c));
  const buildable = typeOk && instances.some((i) => unback(i.claims.length ? i.claims : ['none']).length === 0 || hasBackableCore(i.claims, backable));
  const missing = [...new Set([...(typeOk ? [] : typeNeeds), ...instances.flatMap((i) => unback(i.claims))])].filter((c) => CLAIM_LABEL[c]);
  const okUsed = [...new Set(instances.flatMap((i) => i.claims).filter((c) => backable.has(c) && c !== 'none'))];
  let note;
  if (!buildable) note = `Competitors back this with ${missing.map((c) => CLAIM_LABEL[c]).join(', ') || 'facts we do not have'}; facts.json has none of these, so it is not built with invented data unless the owner adds real facts.`;
  else if (missing.length) note = `Competitors also show ${missing.map((c) => CLAIM_LABEL[c]).join(', ')}; we leave those out and use only ${okUsed.length ? okUsed.join(', ') : 'neutral content'} from facts.json.`;
  return { needs_facts: !buildable, facts_note: note };
}
// An element mixing claims (e.g. benefits row with free shipping + "original products") is buildable from its backable part,
// unless the type is inherently about a fact we lack.
function hasBackableCore(claims, backable) {
  return claims.some((c) => backable.has(c) && !['none', 'product_categories', 'new_arrivals'].includes(c));
}

export function visibilityOf(type, instances) {
  if (['popup', 'takeover'].includes(type)) return 3;
  const best = Math.min(...instances.map((i) => i.bbox.y));
  if (best < FOLD) return 3;
  if (best < 2 * FOLD) return 2;
  return 1;
}

export function score({ frequency, visibility, build_cost, we_have, needs_facts }) {
  const s = (0.4 * frequency + 0.25 * (visibility - 1) / 2 + 0.2 * (3 - build_cost) / 2 + 0.15) * (we_have ? 0.2 : 1) * (needs_facts ? 0.6 : 1);
  return Math.round(s * 1000) / 1000;
}

/**
 * groups: Map key "type|page" -> [{ site, page, inst, crop }]
 * selfFound: [{ type, page }] ; selfPages: Set of pages captured for self ; competitorSites: ids counted for frequency
 */
export function rankGroups({ groups, selfFound, selfPages, competitorSites, backable }) {
  const rows = [];
  for (const [key, ev] of groups) {
    const [type, page] = key.split('|');
    const sitesShowing = new Set(ev.filter((e) => competitorSites.includes(e.site)).map((e) => e.site));
    const frequency = competitorSites.length ? Math.round((sitesShowing.size / competitorSites.length) * 1000) / 1000 : 0;
    const we_have = GLOBAL.has(type) || !selfPages.has(page)
      ? selfFound.some((s) => s.type === type)
      : selfFound.some((s) => s.type === type && s.page === page);
    const insts = ev.map((e) => e.inst);
    const { needs_facts, facts_note } = factsVerdict(type, insts, backable);
    const visibility = visibilityOf(type, insts);
    const build_cost = BASE_COST[type];
    rows.push({ type, page, ev, frequency, we_have, needs_facts, facts_note, visibility, build_cost, score: score({ frequency, visibility, build_cost, we_have, needs_facts }), sites: [...sitesShowing] });
  }
  const order = (t) => ['banner', 'benefits', 'offer_framing', 'catalogue_highlight', 'proof', 'carousel', 'popup', 'rewards', 'takeover'].indexOf(t);
  rows.sort((a, b) => b.score - a.score || b.frequency - a.frequency || order(a.type) - order(b.type) || a.page.localeCompare(b.page));
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}
