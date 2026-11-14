// Gap ranking: merge instances across sites per (type, page), then score.
//
// score = (0.40·frequency + 0.25·vis + 0.20·cheap + 0.15 + 0.20·cross + 0.15·support) × (we_have ? 0.2 : 1) × (needs_facts ? 0.6 : 1)
//   frequency = weighted share of approved competitor sites (with ≥1 usable capture) showing the type on that page:
//               Σ weight(sites showing) ÷ Σ weight(all sites); weight 1, abroad competitors 0.5. A site counts ONCE however many
//               of its pages of that type (home, category, category-2, product, product-2 …) show the idea. No abroad sites = the plain share.
//   vis       = (visibility − 1) / 2      visibility 3 = top of the box within the first 900 px (above the fold)
//   cheap     = (3 − build_cost) / 2      build_cost from the type and our slot system (contracts/SHOP.md)
//   0.15      = base so a lone, visible, cheap gap still beats a common pattern we already have
//   cross     = lucky mode, origin cross_niche only: novelty × (0.5 + 0.5·share of analysed inspiration sites showing it); else 0
//   support   = lucky mode: research support = min(1, best strength weight + 0.1·(other matching findings)); strong 1, moderate 0.6, weak 0.3
// Patterns we already have keep 20 % of their score (≤ 0.2, below every buildable gap, whose minimum is 0.15 + 0.4/sites); patterns our facts cannot back keep 60 %, so they
// stay visible to the owner (flagged) but sink below buildable gaps.
// Research-only patterns (no screenshot anywhere) whose best finding is not "strong" are capped just below the lowest-scoring
// pattern with screenshot evidence, so weak/moderate research never outranks something seen on a real shop.
// Lucky mode off: cross = support = 0, the formula and ranking are exactly the pre-lucky ones.
//
// History book (lib/history.js, earlier runs on the same shop), applied on top:
//   score = (… + hist_bonus) × (we_have ? 0.2 : 1) × (needs_facts ? 0.6 : 1) × hist_factor
//   adopted       → we_have = true (it is part of the shop now)          hist_factor 1
//   lost_live     → hist_factor 0.3                                       (strong penalty)
//   dropped       → hist_factor max(0.25, 1 − 0.25·times_tested)          (0.75, 0.5, 0.25 …: grows with repeats)
//   inconclusive  → hist_factor 0.85, or 1 when this run's title is materially different from every earlier title
//                   (shares < 50 % of the smaller title's content words with each earlier title)
//   won_live, proposed_only → 1
//   new           → hist_bonus 0.05, only when the shop has a non-empty history (with no earlier runs every idea is new: no bonus)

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
  if (has('warranty', 'warranty_months')) ok.add('authenticity_warranty');
  // Shop-pack facts (contracts/SHOP-PACKS.md): newsletter discount backs a coupon/discount-for-email popup,
  // discounts with an end date back a countdown, free_returns backs a returns claim.
  if (has('newsletter')) { ok.add('coupon_code'); ok.add('discount_price'); }
  if (Array.isArray(f.discounts) && f.discounts.some((d) => d && d.ends_at)) ok.add('countdown_deadline');
  if (has('free_returns')) ok.add('returns');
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
export function factsVerdict(type, instances, backable, who = 'Competitors') {
  const unback = (claims) => claims.filter((c) => !backable.has(c));
  const typeNeeds = TYPE_NEEDS[type];
  const typeOk = !typeNeeds || typeNeeds.some((c) => backable.has(c));
  const buildable = typeOk && instances.some((i) => unback(i.claims.length ? i.claims : ['none']).length === 0 || hasBackableCore(i.claims, backable));
  const missing = [...new Set([...(typeOk ? [] : typeNeeds), ...instances.flatMap((i) => unback(i.claims))])].filter((c) => CLAIM_LABEL[c]);
  const okUsed = [...new Set(instances.flatMap((i) => i.claims).filter((c) => backable.has(c) && c !== 'none'))];
  let note;
  if (!buildable) note = `${who} back${who === 'Competitors' ? '' : 's'} this with ${missing.map((c) => CLAIM_LABEL[c]).join(', ') || 'facts we do not have'}; facts.json has none of these, so it is not built with invented data unless the owner adds real facts.`;
  else if (missing.length) note = `${who} also show${who === 'Competitors' ? '' : 's'} ${missing.map((c) => CLAIM_LABEL[c]).join(', ')}; we leave those out and use only ${okUsed.length ? okUsed.join(', ') : 'neutral content'} from facts.json.`;
  return { needs_facts: !buildable, facts_note: note };
}
// An element mixing claims (e.g. benefits row with free shipping + "original products") is buildable from its backable part,
// unless the type is inherently about a fact we lack.
function hasBackableCore(claims, backable) {
  return claims.some((c) => backable.has(c) && !['none', 'product_categories', 'new_arrivals'].includes(c));
}

/** Share of competitor sites showing an idea, weighted: Σ weight(showing) ÷ Σ weight(all). Each site counts once; weights default to 1. */
export function frequencyOf(showing, competitorSites, weights = null) {
  const w = (id) => weights?.get(id) ?? 1;
  const total = competitorSites.reduce((s, id) => s + w(id), 0);
  const hit = [...showing].reduce((s, id) => s + w(id), 0);
  return total ? Math.round((hit / total) * 1000) / 1000 : 0;
}

export function visibilityOf(type, instances) {
  if (['popup', 'takeover'].includes(type)) return 3;
  const best = Math.min(...instances.map((i) => i.bbox.y));
  if (best < FOLD) return 3;
  if (best < 2 * FOLD) return 2;
  return 1;
}

export const STRENGTH = { strong: 1, moderate: 0.6, weak: 0.3 };
// Where a research-only pattern would sit when nothing was observed: global/hero types above the fold, the rest mid-page.
const DEFAULT_VIS = { banner: 3, popup: 3, takeover: 3, carousel: 3 };
// Page used for a research finding that lists no pages.
const DEFAULT_PAGE = { banner: 'home', popup: 'home', takeover: 'home', carousel: 'home', rewards: 'home', catalogue_highlight: 'category', benefits: 'product', offer_framing: 'product', proof: 'product' };

/** Research support 0..1 from matching findings: best strength weight + 0.1 per further finding, capped at 1. */
export function researchSupport(findings) {
  if (!findings?.length) return 0;
  const w = findings.map((f) => STRENGTH[f.strength] ?? 0).sort((a, b) => b - a);
  return Math.min(1, Math.round((w[0] + 0.1 * (w.length - 1)) * 1000) / 1000);
}

/** Findings that support a (type, page): same pattern_type and the page listed (no pages = the type's default page). */
export function matchFindings(findings, type, page) {
  return (findings || []).filter((f) => f.pattern_type === type && (f.pages?.length ? f.pages : [DEFAULT_PAGE[type]]).includes(page));
}

/** Claims a research practice implies (keyword match on our own summary of it), for needs_facts on research-only patterns. */
export function claimsFromText(text) {
  const t = String(text || '').toLowerCase();
  const map = [
    [/review|rating|stars?\b|testimonial/, 'reviews_ratings'], [/countdown|deadline|timer|ends in|limited[- ]time/, 'countdown_deadline'],
    [/stock|scarcity|left in|only \d+ left/, 'stock_level'], [/loyalty|points|rewards? (club|programme|program)|member/, 'loyalty_points'],
    [/coupon|promo code|discount code/, 'coupon_code'], [/discount|sale price|crossed[- ]out|% off|savings?/, 'discount_price'],
    [/free (shipping|delivery)|shipping threshold|delivery threshold/, 'free_shipping'], [/return/, 'returns'],
    [/delivery time|dispatch|ships in|arrives/, 'delivery_time'], [/payment|pay later|instal?lment|cash on delivery/, 'payment_methods'],
    [/people (are )?viewing|live visitors/, 'live_viewers'], [/sold|bought/, 'sold_count'], [/warranty|guarantee|authentic/, 'authenticity_warranty'],
  ];
  const claims = map.filter(([re]) => re.test(t)).map(([, c]) => c);
  return claims.length ? claims : ['none'];
}

export function score({ frequency, visibility, build_cost, we_have, needs_facts, cross = 0, support = 0, hist_bonus = 0, hist_factor = 1 }) {
  const s = (0.4 * frequency + 0.25 * (visibility - 1) / 2 + 0.2 * (3 - build_cost) / 2 + 0.15 + 0.2 * cross + 0.15 * support + hist_bonus) * (we_have ? 0.2 : 1) * (needs_facts ? 0.6 : 1) * hist_factor;
  return Math.round(s * 1000) / 1000;
}

// ---- History book ----
export const HISTORY = { new_bonus: 0.05, lost_live: 0.3, dropped_step: 0.25, dropped_floor: 0.25, inconclusive: 0.85, same_title_overlap: 0.5 };
const HISTORY_FIELDS = ['key', 'times_proposed', 'times_tested', 'best_probability', 'last_decision', 'live_rate_lift', 'outcome', 'last_run', 'note'];

/** patterns.json `history` for one key from a summarizeHistory() map (absent key = outcome "new"). */
export function historyFor(map, key, { active }) {
  const h = map?.[key];
  if (!h) return { key, times_proposed: 0, times_tested: 0, best_probability: null, last_decision: null, live_rate_lift: null, outcome: 'new', last_run: null, note: active ? 'Never suggested on this shop before.' : 'No earlier runs on this shop.' };
  return Object.fromEntries(HISTORY_FIELDS.map((k) => [k, h[k] ?? null]));
}

const STOP = new Set(['the', 'and', 'for', 'with', 'our', 'your', 'page', 'home', 'product', 'category', 'cart', 'homepage', 'shop', 'pe', 'cu', 'din', 'pentru', 'si']);
const words = (t) => new Set(String(t || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
/**
 * True when `title` is a different design from every earlier title of the idea: they share less than half of the
 * smaller title's content words (page names and filler words ignored). Without earlier titles: false (keep the penalty).
 */
export function materiallyDifferent(title, earlier) {
  const a = words(title);
  if (!a.size || !earlier?.length) return false;
  return earlier.every((t) => { const b = words(t); const inter = [...a].filter((w) => b.has(w)).length; return !b.size || inter / Math.min(a.size, b.size) < HISTORY.same_title_overlap; });
}

/** Score inputs from history: { hist_factor, hist_bonus, adopted }. */
export function historyEffect(h, { active, differentDesign = false }) {
  switch (h?.outcome) {
    case 'adopted': return { hist_factor: 1, hist_bonus: 0, adopted: true };
    case 'lost_live': return { hist_factor: HISTORY.lost_live, hist_bonus: 0 };
    case 'dropped': return { hist_factor: Math.max(HISTORY.dropped_floor, 1 - HISTORY.dropped_step * Math.max(1, h.times_tested || 0)), hist_bonus: 0 };
    case 'inconclusive': return { hist_factor: differentDesign ? 1 : HISTORY.inconclusive, hist_bonus: 0 };
    case 'new': return { hist_factor: 1, hist_bonus: active ? HISTORY.new_bonus : 0 };
    default: return { hist_factor: 1, hist_bonus: 0 };
  }
}

function applyHistory(row, hist) {
  if (!hist) return row;
  row.history = historyFor(hist.map, `${row.type}@${row.page}`, hist);
  row.history_titles = hist.map?.[`${row.type}@${row.page}`]?.titles || [];
  const e = historyEffect(row.history, { active: hist.active, differentDesign: row.different_design });
  row.hist_factor = e.hist_factor; row.hist_bonus = e.hist_bonus;
  if (e.adopted) row.we_have = true;
  return row;
}

/**
 * Score, cap and order rows. Research-only rows whose best finding is not strong are capped just below the
 * lowest-scoring row with screenshot evidence. Call again after changing row inputs (e.g. relaxInconclusive).
 */
export function finalizeRanking(rows) {
  for (const r of rows) r.score = score(r);
  const evScores = rows.filter((r) => r.ev.length).map((r) => r.score);
  const minEvidence = evScores.length ? Math.min(...evScores) : null;
  for (const r of rows) {
    if (r.origin === 'research' && !r.strong && minEvidence !== null && r.score >= minEvidence) r.score = Math.max(0, Math.round((minEvidence - 0.001) * 1000) / 1000);
  }
  const order = (t) => ['banner', 'benefits', 'offer_framing', 'catalogue_highlight', 'proof', 'carousel', 'popup', 'rewards', 'takeover'].indexOf(t);
  rows.sort((a, b) => b.score - a.score || (b.ev.length > 0) - (a.ev.length > 0) || b.frequency - a.frequency || order(a.type) - order(b.type) || a.page.localeCompare(b.page));
  return rows.map((r, i) => Object.assign(r, { rank: i + 1 }));
}

/** Inconclusive ideas whose new title differs materially from every earlier one lose their penalty; returns the re-ranked rows. */
export function relaxInconclusive(rows, titleOf, hist) {
  if (!hist) return rows;
  for (const r of rows) {
    if (r.history?.outcome !== 'inconclusive') continue;
    r.different_design = materiallyDifferent(titleOf(r), r.history_titles);
    applyHistory(r, hist);
  }
  return finalizeRanking(rows);
}

/**
 * groups: Map key "type|page" -> [{ site, page, inst, crop }]
 * selfFound: [{ type, page }] ; selfPages: Set of pages captured for self ; competitorSites: ids counted for frequency
 * lucky (optional): { inspirationSites: ids of analysed inspiration sites, findings: research.json findings }.
 *   When given, rows carry origin/novelty/research, research-only rows are added, and the score gets cross/support.
 * siteWeights (optional): Map site id -> weight for frequency (default 1; abroad competitors 0.5), see frequencyOf.
 * history (optional): { map: summarizeHistory() result, active: ledger has entries }. Rows get `history` and its score effect.
 */
export function rankGroups({ groups, selfFound, selfPages, competitorSites, backable, lucky = null, history = null, siteWeights = null }) {
  const rows = [];
  const weHave = (type, page) => (GLOBAL.has(type) || !selfPages.has(page)
    ? selfFound.some((s) => s.type === type)
    : selfFound.some((s) => s.type === type && s.page === page));
  const insp = lucky?.inspirationSites || [];
  for (const [key, ev] of groups) {
    const [type, page] = key.split('|');
    const sitesShowing = new Set(ev.filter((e) => competitorSites.includes(e.site)).map((e) => e.site));
    const frequency = frequencyOf(sitesShowing, competitorSites, siteWeights);
    const abroadShowing = [...sitesShowing].filter((id) => (siteWeights?.get(id) ?? 1) < 1);
    const we_have = weHave(type, page);
    const insts = ev.map((e) => e.inst);
    const { needs_facts, facts_note } = factsVerdict(type, insts, backable);
    const visibility = visibilityOf(type, insts);
    const build_cost = BASE_COST[type];
    const row = { type, page, ev, frequency, we_have, needs_facts, facts_note, visibility, build_cost, sites: [...sitesShowing] };
    if (abroadShowing.length) Object.assign(row, { abroad: true, abroad_only: abroadShowing.length === sitesShowing.size });
    if (lucky) {
      const inspShowing = [...new Set(ev.filter((e) => insp.includes(e.site)).map((e) => e.site))];
      const found = matchFindings(lucky.findings, type, page);
      row.origin = sitesShowing.size || !inspShowing.length ? 'niche' : 'cross_niche';
      row.novelty = Math.round((1 - frequency) * 1000) / 1000;
      row.inspiration = inspShowing;
      row.research = found.map((f) => f.id);
      row.findings = found;
      row.support = researchSupport(found);
      row.cross = row.origin === 'cross_niche' ? Math.round(row.novelty * (0.5 + 0.5 * (insp.length ? inspShowing.length / insp.length : 1)) * 1000) / 1000 : 0;
    }
    rows.push(applyHistory(row, history));
  }
  if (lucky) {
    // Research-only rows: a finding whose (type, page) no captured site shows.
    const extra = new Map();
    for (const f of lucky.findings || []) {
      for (const page of f.pages?.length ? f.pages : [DEFAULT_PAGE[f.pattern_type]]) {
        const key = `${f.pattern_type}|${page}`;
        if (groups.has(key) || extra.has(key)) continue;
        extra.set(key, { type: f.pattern_type, page });
      }
    }
    for (const { type, page } of extra.values()) {
      const found = matchFindings(lucky.findings, type, page);
      const insts = found.map((f) => ({ claims: claimsFromText(f.practice) }));
      const { needs_facts, facts_note } = factsVerdict(type, insts, backable, 'The research');
      rows.push(applyHistory({
        type, page, ev: [], frequency: 0, we_have: weHave(type, page), needs_facts, facts_note, visibility: DEFAULT_VIS[type] || 2, build_cost: BASE_COST[type], sites: [],
        origin: 'research', novelty: 1, inspiration: [], research: found.map((f) => f.id), findings: found, support: researchSupport(found), cross: 0,
        strong: found.some((f) => f.strength === 'strong'),
      }, history));
    }
  }
  return finalizeRanking(rows);
}
