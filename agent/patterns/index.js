// Patterns stage: competitor captures + our own shop -> ranked gaps with screenshot evidence (patterns.json).
// run(runDir, opts) reads captures/<site>/<page>.{png,json} for approved competitors and `self`,
// writes patterns/evidence/*.png and patterns.json. Every LLM call is cached; offline replays from cache.
// Lucky mode (brief.options.lucky): approved kind "inspiration" sites are extracted too, research.json findings are matched,
// and every pattern gets origin / novelty / research (see README.md, Ranking).
// History book (lib/history.js, read only): every pattern gets `history` from earlier runs on the same shop, folded into the score.
import '../../lib/env.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJson, writeJson, now } from '../../lib/contracts.js';
import { chat, untrusted, MODELS } from '../../lib/openrouter.js';
import { isOffline } from '../../lib/cache.js';
import { ROOT } from '../../lib/env.js';
import { openImager } from './image.js';
import { extractPage } from './extract.js';
import { rankGroups, backableClaims, relaxInconclusive } from './rank.js';
import { summarizeHistory, readHistory } from '../../lib/history.js';
import { shopForBrief } from '../../lib/shops.js';
import { WRITE_SCHEMA, writeMessages } from './prompt.js';

// Chosen from the bbox comparison in test/patterns-check.js (see README.md in this folder).
export const DEFAULT_MODEL = 'google/gemini-3.8-flash';
const MARGIN = 12;
const MAX_EVIDENCE = 4;
const MIN_CROP = { w: 260, h: 120 }; // tiny elements (badges, price tags) keep some surrounding context

/** bbox + margin; small elements grow around their centre to MIN_CROP so a badge is shown on its card. evidence.bbox stays exact. */
export function cropRect(b) {
  const w = Math.max(b.w + 2 * MARGIN, MIN_CROP.w);
  const h = b.w >= 600 ? b.h + 2 * MARGIN : Math.max(b.h + 2 * MARGIN, MIN_CROP.h); // wide strips: no vertical padding (it would pull in the next strip)
  return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
}
const PAGES = ['home', 'category', 'product', 'cart'];
export const ABROAD_WEIGHT = 0.5; // an abroad competitor counts half in how-common (numerator and denominator)

/** Earlier runs on this run's shop: { shopId, map, active } or null. Read only; the runner writes the ledger. */
export function loadHistory(runDir, brief) {
  let shopId;
  try { shopId = shopForBrief(brief).id; } catch { return null; }
  const runId = brief?.run_id || path.basename(runDir);
  const others = readHistory(shopId).filter((e) => e.run_id !== runId);
  return { shopId, map: summarizeHistory(shopId, { excludeRunId: runId }), active: others.length > 0, events: others.length };
}

function loadFacts() {
  const f = process.env.FACTS_FILE || path.join(ROOT, 'shop/data/facts.json');
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
}

/** The popup screenshot a capture saved before closing the popup: new top-level `popup`, or the older structure.popup. */
export const popupOf = (cap) => {
  const p = cap?.popup?.screenshot ? cap.popup : cap?.structure?.popup?.screenshot ? cap.structure.popup : null;
  return p ? { screenshot: p.screenshot, kind: p.kind || 'newsletter', text: typeof p.text === 'string' ? p.text : '' } : null;
};

/**
 * Usable captures of one site: [{ page, n, label, file, capture }] plus skipped notes. `page` is the page type;
 * a type can have several captures (captures/<site>/<page>.json = 1st, <page>-<n>.json = nth, see contracts/README.md);
 * `label` is "product" or "product-2" (file and evidence names).
 * A capture that kept a popup screenshot (newsletter / discount modal, closed before the clean page screenshot) adds one more entry right
 * after its page: same `page` type, `label` "<label>-popup", `popup: true`, `file` the popup PNG, `capture.markdown` the popup's own text.
 */
export function sitePages(runDir, site) {
  const dir = path.join(runDir, 'captures', site);
  const pages = [], skipped = [];
  if (!fs.existsSync(dir)) { skipped.push({ site, page: '*', reason: 'no captures' }); return { pages, skipped }; }
  const found = [];
  for (const f of fs.readdirSync(dir)) {
    const m = /^(home|category|product|cart)(?:-(\d+))?\.json$/.exec(f);
    if (m && (!m[2] || Number(m[2]) >= 2)) found.push({ page: m[1], n: m[2] ? Number(m[2]) : 1 });
  }
  found.sort((a, b) => PAGES.indexOf(a.page) - PAGES.indexOf(b.page) || a.n - b.n);
  for (const { page, n } of found) {
    const label = n > 1 ? `${page}-${n}` : page;
    const cap = readJson(runDir, `captures/${site}/${label}.json`, null);
    if (!cap) continue;
    const png = path.join(runDir, cap.screenshot || `captures/${site}/${label}.png`);
    if (cap.status !== 'ok') { skipped.push({ site, page: label, reason: `${cap.status}${cap.error ? `: ${cap.error}` : ''}` }); continue; }
    if (!fs.existsSync(png) || fs.statSync(png).size < 1000) { skipped.push({ site, page: label, reason: 'screenshot missing or empty' }); continue; }
    pages.push({ page, n, label, file: png, capture: cap });
    const pop = popupOf(cap);
    const popPng = pop && path.join(runDir, pop.screenshot);
    if (pop && fs.existsSync(popPng) && fs.statSync(popPng).size >= 1000) pages.push({ page, n, label: `${label}-popup`, file: popPng, popup: true, capture: { ...cap, markdown: pop.text } });
  }
  return { pages, skipped };
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

/** Extract every usable page of the given sites. Returns [{ site, page, file, res }]. */
export async function extractSites(runDir, sites, { model, offline, imager, tmpDir }) {
  const jobs = [], skipped = [];
  for (const site of sites) {
    const s = sitePages(runDir, site);
    skipped.push(...s.skipped);
    for (const p of s.pages) jobs.push({ site, ...p });
  }
  const results = await pool(jobs, 3, async (j) => ({ ...j, res: await extractPage({ ...j, model, imager, tmpDir, offline }) }));
  // (a popup job carries popup: true: extractPage reads only the popup from that image)
  return { results, skipped };
}

const fmt = (facts) => ({ threshold: facts?.free_shipping_threshold, currency: facts?.currency || 'RON', returns: facts?.return_days, delivery: facts?.delivery_days, pay: (facts?.payment_methods || []).join(' / ') });
function fallbackText(type, page, facts, needs_facts) {
  const f = fmt(facts);
  const where = { home: 'home page', category: 'category page', product: 'product page', cart: 'cart' }[page];
  const T = {
    banner: ['Free-shipping bar above the header', `Thin bar above the header on every page stating free delivery for orders over ${f.threshold} ${f.currency}.`],
    benefits: ['Service benefits row', `Row of icons on the ${where}: free delivery over ${f.threshold} ${f.currency}, ${f.returns}-day returns, delivery in ${f.delivery}, payment by ${f.pay}.`],
    offer_framing: ['Distance to free shipping', `On the ${where}, show how much is left to reach free delivery over ${f.threshold} ${f.currency}, next to the price or order total.`],
    catalogue_highlight: ['Badges on product cards', `Small labels on product cards on the ${where} highlighting a real attribute from the catalogue (e.g. category or free delivery over ${f.threshold} ${f.currency}).`],
    carousel: ['Slider on the ' + where, `A slider with arrows on the ${where} cycling through our categories or products from the catalogue.`],
    proof: ['Ratings and reviews near products', needs_facts ? `Star rating and review count near the product title on the ${where}. Needs real review data; not built until the shop has it.` : `Star rating and review count from our real reviews near the product title on the ${where}.`],
    popup: ['Newsletter popup', `A dismissible popup on the ${where} inviting visitors to subscribe; no discount is promised because facts.json has none.`],
    rewards: ['Loyalty programme teaser', needs_facts ? `A block on the ${where} inviting visitors to a loyalty club. Needs a real programme; not built until the shop has one.` : `A block on the ${where} inviting visitors to join our loyalty programme as described in our facts.`],
    takeover: ['Campaign hero takeover', `A full-width campaign hero at the top of the ${where} with one call to action, using only our facts (free delivery over ${f.threshold} ${f.currency}).`],
  };
  const [title, description] = T[type];
  return { title, description: needs_facts && !/not built/.test(description) ? `${description} Needs facts the shop does not have yet.` : description };
}

/** Rejects model text that names a competitor or states a number not in facts.json. */
function textIsClean(text, facts, banned) {
  const low = text.toLowerCase();
  if (banned.some((b) => b && b.length > 2 && low.includes(b.toLowerCase()))) return false;
  const factStr = JSON.stringify(facts || {});
  return (text.match(/\d+/g) || []).every((n) => factStr.includes(n));
}

/** The one-phrase "what is new for the niche" lead for lucky-mode patterns; null for plain niche patterns. */
export function noveltyPhrase(r) {
  if (r.origin === 'cross_niche') return `Seen on leading shops outside your niche; none of your competitors do it.`;
  if (r.origin === 'research') return `Recommended by conversion research (${r.strong ? 'strong' : r.findings?.some((f) => f.strength === 'moderate') ? 'moderate' : 'weak'} evidence); not seen on any competitor.`;
  return null;
}

async function writeTexts(rows, facts, { offline, banned, shop, siteInfo }) {
  const abroad = rows.some((r) => r.abroad);
  const lucky = rows.some((r) => r.origin);
  const retry = rows.some((r) => r.history?.outcome === 'inconclusive');
  const items = rows.map((r) => {
    const item = {
      key: `${r.type}|${r.page}`, type: r.type, page: r.page, we_have: r.we_have, needs_facts: r.needs_facts,
      observed: untrusted('model summaries of competitor elements', r.ev.map((e) => e.inst.what).slice(0, 4).join(' | ')),
    };
    // Lucky-mode fields are added only when present, so lucky-off prompts (and their cache keys) stay unchanged.
    if (r.abroad) item.seen_in = r.abroad_only ? 'abroad' : 'abroad and at home';
    if (r.origin && r.origin !== 'niche') item.origin = r.origin;
    if (r.origin === 'cross_niche') {
      item.novelty = `shown by ${r.inspiration.length} top shop(s) outside our niche, by none of our competitors`;
      // Discovery's one-line reason per inspiration site tells the model what kind of shop it is ("beauty", "electronics").
      const why = r.inspiration.map((id) => siteInfo?.get(id)?.reason).filter(Boolean);
      if (why.length) item.inspiration_kind = untrusted('why these shops were chosen (discovery notes)', why.join(' | '));
    }
    if (r.history?.outcome === 'inconclusive') item.history = `tested ${r.history.times_tested}x on this shop without a clear result; earlier titles: ${(r.history_titles || []).join(' | ') || 'unknown'}`;
    if (r.findings?.length) item.research = untrusted('research practices (our summaries of published studies)', r.findings.map((f) => `${f.strength}: ${f.practice}`).join(' | '));
    return item;
  });
  let byKey = new Map(), cost = 0, error = null;
  try {
    const c = await chat({ model: MODELS.text, messages: writeMessages({ facts, items, shop, lucky, retry, abroad }), schema: WRITE_SCHEMA, temperature: 0, max_tokens: Math.max(4000, 200 * items.length), cacheTag: 'patterns:write' }, { offline });
    // ≤ 20 patterns keep max_tokens 4000 (cache keys of earlier runs stay valid); more patterns get room to finish the JSON.
    if (!c.json?.items) error = `unparseable writer output (${String(c.content || '').length} chars); templates used`;
    byKey = new Map((c.json?.items || []).map((i) => [i.key, i]));
    cost = c.cost_usd || 0;
  } catch (e) { if (offline) throw e; error = e.message.slice(0, 200); }
  const texts = rows.map((r) => {
    const fb = fallbackText(r.type, r.page, facts, r.needs_facts);
    const got = byKey.get(`${r.type}|${r.page}`);
    const ok = got && got.title && got.description && textIsClean(`${got.title} ${got.description}`, facts, banned);
    const t = ok ? { title: got.title.slice(0, 80), description: got.description.slice(0, 400), text_source: 'llm' } : { ...fb, text_source: 'template' };
    // Lucky mode: a cross-niche or research-only pattern must say what is new for the niche; add the phrase if the text lacks it.
    const lead = noveltyPhrase(r);
    if (lead && !/competitor/i.test(t.description)) t.description = `${lead} ${t.description}`.slice(0, 480);
    return t;
  });
  return { texts, cost, error };
}

export async function run(runDir, opts = {}) {
  const offline = isOffline(opts);
  const model = opts.model || process.env.PATTERNS_MODEL || DEFAULT_MODEL;
  const log = typeof opts.log === 'function' ? opts.log : () => {};
  const comps = readJson(runDir, 'competitors.json', { sites: [] });
  const approvals = readJson(runDir, 'approvals.json', {});
  const approvedIds = approvals.competitors?.approved ? approvals.competitors.items : comps.sites.filter((s) => s.approved).map((s) => s.id);
  const siteInfo = new Map(comps.sites.map((s) => [s.id, s]));
  const brief = readJson(runDir, 'brief.json', {});
  const lucky = brief?.options?.lucky === true;
  const kindOf = (id) => siteInfo.get(id)?.kind ?? 'competitor';
  const isAbroad = (id) => siteInfo.get(id)?.abroad === true;
  // Inspiration sites are only used in lucky mode; frequency never counts them (nor reference sites).
  const competitorIds = approvedIds.filter((id) => id !== 'self' && (lucky || kindOf(id) !== 'inspiration'));
  const inspirationIds = competitorIds.filter((id) => kindOf(id) === 'inspiration');
  const research = lucky ? readJson(runDir, 'research.json', null) : null;
  const findings = research?.findings || [];
  const facts = loadFacts();
  const backable = backableClaims(facts);

  const evidenceDir = path.join(runDir, 'patterns/evidence');
  fs.rmSync(evidenceDir, { recursive: true, force: true });
  fs.mkdirSync(evidenceDir, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'patterns-'));
  const imager = await openImager();
  let results, skipped;
  const rejected = [];
  try {
    ({ results, skipped } = await extractSites(runDir, [...competitorIds, 'self'], { model, offline, imager, tmpDir }));
    for (const site of new Set(skipped.map((s) => s.site))) {
      const list = skipped.filter((s) => s.site === site);
      log({ step: 'patterns', decision: 'skip_page', level: 'warn', reason: `Skipped ${list.length} page(s) of ${site === 'self' ? 'our shop' : site} (${list.map((s) => `${s.page}: ${s.reason}`).join('; ')}); the ranking uses the pages that were captured.`, input: { site, pages: list.map((s) => s.page) } });
    }

    // Self audit.
    const selfRes = results.filter((r) => r.site === 'self');
    const selfFound = selfRes.flatMap((r) => r.res.instances.map((i) => ({ type: i.type, page: r.page, label: r.label })));
    const selfPages = new Set(selfRes.map((r) => r.page)); // page types: any of our pages of a type that shows the idea counts

    // Group competitor instances per (type, page), best first.
    const observed = new Set(results.filter((r) => r.site !== 'self' && r.res.calls > 0).map((r) => r.site));
    const freqSites = competitorIds.filter((id) => observed.has(id) && kindOf(id) === 'competitor');
    const inspObserved = inspirationIds.filter((id) => observed.has(id));
    const groups = new Map();
    const siteWeights = new Map(freqSites.filter(isAbroad).map((id) => [id, ABROAD_WEIGHT]));
    for (const r of results.filter((x) => x.site !== 'self')) {
      for (const inst of r.res.instances) {
        const key = `${inst.type}|${r.page}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ site: r.site, page: r.page, label: r.label, file: r.file, inst, ...(r.popup && { popup: true }) });
      }
    }
    // Crop evidence: per group, best instance per site first, until MAX_EVIDENCE good crops.
    const used = new Map();
    for (const [key, list] of groups) {
      // Competitor evidence first; inspiration crops fill the remaining slots (no-op when lucky is off).
      const insp = (e) => (kindOf(e.site) === 'inspiration' ? 1 : 0);
      // Home-market evidence before abroad evidence (no-op without abroad sites).
      const abr = (e) => (isAbroad(e.site) ? 1 : 0);
      list.sort((a, b) => insp(a) - insp(b) || abr(a) - abr(b) || b.inst.confidence - a.inst.confidence || b.inst.bbox.w * b.inst.bbox.h - a.inst.bbox.w * a.inst.bbox.h);
      const chosen = [], perSite = new Map();
      for (const e of list) {
        if (chosen.length >= MAX_EVIDENCE || perSite.get(e.site)) continue;
        const base = `${e.inst.type}-${e.site}-${e.label}`;
        const n = (used.get(base) || 0) + 1;
        const rel = `patterns/evidence/${base}${n > 1 ? `-${n}` : ''}.png`;
        const r = await imager.crop(e.file, cropRect(e.inst.bbox), path.join(runDir, rel));
        if (!r.ok) { rejected.push({ key, site: e.site, reason: r.reason }); continue; }
        used.set(base, n);
        perSite.set(e.site, true);
        chosen.push({ ...e, crop: rel });
      }
      groups.set(key, chosen);
    }
    for (const [k, v] of groups) if (!v.length) groups.delete(k);

    const hist = loadHistory(runDir, brief);
    let rows = rankGroups({
      groups, selfFound, selfPages, backable, history: hist,
      competitorSites: freqSites.length ? freqSites : [...observed].filter((id) => kindOf(id) !== 'inspiration'),
      siteWeights,
      lucky: lucky ? { inspirationSites: inspObserved, findings } : null,
    });
    const banned = [...competitorIds, ...competitorIds.map((id) => siteInfo.get(id)?.name), ...competitorIds.map((id) => { try { return new URL(siteInfo.get(id)?.url).hostname.replace(/^www\./, '').split('.')[0]; } catch { return null; } })].filter(Boolean);
    const shop = { country: brief?.country, category: brief?.category };
    const { texts, cost: textCost, error: textError } = await writeTexts(rows, facts, { offline, banned, shop, siteInfo });
    rows.forEach((r, i) => { r.text = texts[i]; });
    // Inconclusive ideas with a materially different title this time lose their history penalty; re-rank.
    rows = relaxInconclusive(rows, (r) => r.text.title, hist);

    const patterns = rows.map((r, i) => ({
      id: `p${i + 1}`, type: r.type, page: r.page, title: r.text.title, description: r.text.description,
      evidence: r.ev.map((e) => ({ site: e.site, page: e.page, crop: e.crop, bbox: [e.inst.bbox.x, e.inst.bbox.y, e.inst.bbox.w, e.inst.bbox.h], note: `${e.inst.what} (confidence ${e.inst.confidence.toFixed(2)})${isAbroad(e.site) ? '; shop abroad' : ''}${e.popup ? '; seen in the popup shown over the page' : ''}` })),
      frequency: r.frequency, we_have: r.we_have, build_cost: r.build_cost, visibility: r.visibility, score: r.score, rank: r.rank,
      needs_facts: r.needs_facts, ...(r.facts_note && { facts_note: r.facts_note }), selected: false,
      ...(lucky && { origin: r.origin, novelty: r.novelty, research: r.research }),
      ...(r.history && { history: r.history }),
    }));
    const presentTypes = [...new Set(selfFound.map((s) => s.type))];
    const cost = results.reduce((s, r) => s + r.res.cost_usd, 0) + textCost;
    const errors = results.flatMap((r) => r.res.errors.map((e) => `${r.site}/${r.page} ${e}`));
    const out = writeJson(runDir, 'patterns.json', {
      generated_at: now(),
      model: `${model} (vision), ${MODELS.text} (text)`,
      self_audit: {
        present_types: presentTypes,
        notes: selfRes.length
          ? `Audited ${selfRes.length} page(s) of our shop (${[...new Set(selfRes.map((r) => r.label))].join(', ')}): ${selfFound.map((s) => `${s.type} on ${s.label}`).join(', ') || 'no conversion patterns found'}.`
          : 'Our shop (site self) had no usable capture, so every pattern is treated as missing.',
      },
      patterns,
    });
    const summary = {
      model, pages: results.map((r) => `${r.site}/${r.label}`), skipped, rejected_crops: rejected, errors,
      frequency_sites: freqSites, ...(siteWeights.size && { abroad_sites: [...siteWeights.keys()] }), cost_usd: Math.round(cost * 10000) / 10000, calls: results.reduce((s, r) => s + r.res.calls, 0),
      text_sources: rows.map((r) => r.text.text_source),
      ...(textError && { text_error: textError }),
    };
    if (hist) {
      const outcomes = {};
      for (const r of rows) outcomes[r.history.outcome] = (outcomes[r.history.outcome] || 0) + 1;
      summary.history = { shop_id: hist.shopId, events: hist.events, outcomes };
      if (hist.active) {
        const moved = rows.filter((r) => !['new', 'proposed_only', 'won_live'].includes(r.history.outcome));
        log({ step: 'patterns', decision: 'history', reason: `History book for ${hist.shopId}: ${hist.events} earlier event(s). ${moved.length ? moved.map((r) => `${r.type}@${r.page} ${r.history.outcome}${r.history.outcome === 'inconclusive' && r.hist_factor === 1 ? ' (new design, no penalty)' : ''}`).join(', ') : 'No earlier idea was adopted, dropped or lost'}; ${outcomes.new || 0} never-tried idea(s) get a small bonus.`, input: { shop_id: hist.shopId, outcomes } });
      }
    }
    if (lucky) {
      const used = new Set(rows.flatMap((r) => r.research || []));
      summary.lucky = {
        inspiration_sites: inspObserved, research_file: !!research, findings: findings.length,
        unmatched_findings: findings.filter((f) => !used.has(f.id)).map((f) => f.id),
        origins: Object.fromEntries(['niche', 'cross_niche', 'research'].map((o) => [o, rows.filter((r) => r.origin === o).length])),
      };
      const cross = rows.filter((r) => r.origin === 'cross_niche'), ro = rows.filter((r) => r.origin === 'research');
      log({ step: 'patterns', decision: 'lucky_patterns', reason: `Lucky mode: ${inspObserved.length} inspiration site(s) analysed and ${findings.length} research finding(s) read; ${cross.length} pattern(s) are new for the niche (${cross.map((r) => `${r.type} on ${r.page}`).join(', ') || 'none'}), ${ro.length} come from research only.`, input: { inspiration_sites: inspObserved, findings: findings.map((f) => f.id), research_file: !!research } });
      if (!research) log({ step: 'patterns', decision: 'no_research', level: 'warn', reason: 'Lucky mode is on but research.json is missing; patterns use screenshots only.', input: {} });
    }
    if (errors.length) log({ step: 'patterns', decision: 'extract_errors', level: 'warn', reason: `${errors.length} screenshot tile(s) could not be analysed; ranking uses the rest.`, input: { errors: errors.slice(0, 5) } });
    return { ...out, summary };
  } finally {
    await imager.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
