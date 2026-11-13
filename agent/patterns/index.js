// Patterns stage: competitor captures + our own shop -> ranked gaps with screenshot evidence (patterns.json).
// run(runDir, opts) reads captures/<site>/<page>.{png,json} for approved competitors and `self`,
// writes patterns/evidence/*.png and patterns.json. Every LLM call is cached; offline replays from cache.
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
import { rankGroups, backableClaims } from './rank.js';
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

function loadFacts() {
  const f = process.env.FACTS_FILE || path.join(ROOT, 'shop/data/facts.json');
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
}

/** Usable captures of one site: [{ page, file, capture }] plus skipped notes. */
function sitePages(runDir, site) {
  const dir = path.join(runDir, 'captures', site);
  const pages = [], skipped = [];
  if (!fs.existsSync(dir)) { skipped.push({ site, page: '*', reason: 'no captures' }); return { pages, skipped }; }
  for (const page of PAGES) {
    const cap = readJson(runDir, `captures/${site}/${page}.json`, null);
    if (!cap) continue;
    const png = path.join(runDir, cap.screenshot || `captures/${site}/${page}.png`);
    if (cap.status !== 'ok') { skipped.push({ site, page, reason: `${cap.status}${cap.error ? `: ${cap.error}` : ''}` }); continue; }
    if (!fs.existsSync(png) || fs.statSync(png).size < 1000) { skipped.push({ site, page, reason: 'screenshot missing or empty' }); continue; }
    pages.push({ page, file: png, capture: cap });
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
    proof: ['Ratings and reviews near products', `Star rating and review count near the product title on the ${where}. Needs real review data; not built until the shop has it.`],
    popup: ['Newsletter popup', `A dismissible popup on the ${where} inviting visitors to subscribe; no discount is promised because facts.json has none.`],
    rewards: ['Loyalty programme teaser', `A block on the ${where} inviting visitors to a loyalty club. Needs a real programme; not built until the shop has one.`],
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

async function writeTexts(rows, facts, { offline, banned }) {
  const items = rows.map((r) => ({
    key: `${r.type}|${r.page}`, type: r.type, page: r.page, we_have: r.we_have, needs_facts: r.needs_facts,
    observed: untrusted('model summaries of competitor elements', r.ev.map((e) => e.inst.what).slice(0, 4).join(' | ')),
  }));
  let byKey = new Map(), cost = 0;
  try {
    const c = await chat({ model: MODELS.text, messages: writeMessages({ facts, items }), schema: WRITE_SCHEMA, temperature: 0, max_tokens: 4000, cacheTag: 'patterns:write' }, { offline });
    byKey = new Map((c.json?.items || []).map((i) => [i.key, i]));
    cost = c.cost_usd || 0;
  } catch (e) { if (offline) throw e; }
  const texts = rows.map((r) => {
    const fb = fallbackText(r.type, r.page, facts, r.needs_facts);
    const got = byKey.get(`${r.type}|${r.page}`);
    const ok = got && got.title && got.description && textIsClean(`${got.title} ${got.description}`, facts, banned);
    return ok ? { title: got.title.slice(0, 80), description: got.description.slice(0, 400), text_source: 'llm' } : { ...fb, text_source: 'template' };
  });
  return { texts, cost };
}

export async function run(runDir, opts = {}) {
  const offline = isOffline(opts);
  const model = opts.model || process.env.PATTERNS_MODEL || DEFAULT_MODEL;
  const log = typeof opts.log === 'function' ? opts.log : () => {};
  const comps = readJson(runDir, 'competitors.json', { sites: [] });
  const approvals = readJson(runDir, 'approvals.json', {});
  const approvedIds = approvals.competitors?.approved ? approvals.competitors.items : comps.sites.filter((s) => s.approved).map((s) => s.id);
  const siteInfo = new Map(comps.sites.map((s) => [s.id, s]));
  const competitorIds = approvedIds.filter((id) => id !== 'self');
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
    const selfFound = selfRes.flatMap((r) => r.res.instances.map((i) => ({ type: i.type, page: r.page })));
    const selfPages = new Set(selfRes.map((r) => r.page));

    // Group competitor instances per (type, page), best first.
    const observed = new Set(results.filter((r) => r.site !== 'self' && r.res.calls > 0).map((r) => r.site));
    const freqSites = competitorIds.filter((id) => observed.has(id) && (siteInfo.get(id)?.kind ?? 'competitor') === 'competitor');
    const groups = new Map();
    for (const r of results.filter((x) => x.site !== 'self')) {
      for (const inst of r.res.instances) {
        const key = `${inst.type}|${r.page}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ site: r.site, page: r.page, file: r.file, inst });
      }
    }
    // Crop evidence: per group, best instance per site first, until MAX_EVIDENCE good crops.
    const used = new Map();
    for (const [key, list] of groups) {
      list.sort((a, b) => b.inst.confidence - a.inst.confidence || b.inst.bbox.w * b.inst.bbox.h - a.inst.bbox.w * a.inst.bbox.h);
      const chosen = [], perSite = new Map();
      for (const e of list) {
        if (chosen.length >= MAX_EVIDENCE || perSite.get(e.site)) continue;
        const base = `${e.inst.type}-${e.site}-${e.page}`;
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

    const rows = rankGroups({ groups, selfFound, selfPages, competitorSites: freqSites.length ? freqSites : [...observed], backable });
    const banned = [...competitorIds, ...competitorIds.map((id) => siteInfo.get(id)?.name), ...competitorIds.map((id) => { try { return new URL(siteInfo.get(id)?.url).hostname.replace(/^www\./, '').split('.')[0]; } catch { return null; } })].filter(Boolean);
    const { texts, cost: textCost } = await writeTexts(rows, facts, { offline, banned });

    const patterns = rows.map((r, i) => ({
      id: `p${i + 1}`, type: r.type, page: r.page, title: texts[i].title, description: texts[i].description,
      evidence: r.ev.map((e) => ({ site: e.site, page: e.page, crop: e.crop, bbox: [e.inst.bbox.x, e.inst.bbox.y, e.inst.bbox.w, e.inst.bbox.h], note: `${e.inst.what} (confidence ${e.inst.confidence.toFixed(2)})` })),
      frequency: r.frequency, we_have: r.we_have, build_cost: r.build_cost, visibility: r.visibility, score: r.score, rank: r.rank,
      needs_facts: r.needs_facts, ...(r.facts_note && { facts_note: r.facts_note }), selected: false,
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
          ? `Audited ${selfRes.length} page(s) of our shop (${[...selfPages].join(', ')}): ${selfFound.map((s) => `${s.type} on ${s.page}`).join(', ') || 'no conversion patterns found'}.`
          : 'Our shop (site self) had no usable capture, so every pattern is treated as missing.',
      },
      patterns,
    });
    const summary = {
      model, pages: results.map((r) => `${r.site}/${r.page}`), skipped, rejected_crops: rejected, errors,
      frequency_sites: freqSites, cost_usd: Math.round(cost * 10000) / 10000, calls: results.reduce((s, r) => s + r.res.calls, 0),
      text_sources: texts.map((t) => t.text_source),
    };
    if (errors.length) log({ step: 'patterns', decision: 'extract_errors', level: 'warn', reason: `${errors.length} screenshot tile(s) could not be analysed; ranking uses the rest.`, input: { errors: errors.slice(0, 5) } });
    return { ...out, summary };
  } finally {
    await imager.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
