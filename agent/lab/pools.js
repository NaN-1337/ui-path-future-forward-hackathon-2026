// Per-shop persona pools. Every run resolves its shoppers from its own inputs:
//   brief (category, country, language, price_positioning) + the shop's shop.json / catalog / facts (shops on this server)
//   or the brief alone (external shops).
// The inputs are hashed. agent/lab/personas/<shop_id>.json stores the latest pool per shop; same hash and enough personas →
// reused at zero cost. Otherwise: one LLM call derives 5 segments of who really buys there, then personas are generated in
// batches of 20 (4 per segment), only as many batches as the run needs (pool = max(persona_count, browse sessions, 20) ≤ 100).
// Every call goes through lib/openrouter.js (cached), so a pool is a pure function of its inputs: a replay (OFFLINE=1)
// regenerates any pool it ever used from the cache, even if the per-shop file has since moved on.
// Poteca keeps its original pool (agent/lab/personas.json, hand-written segments) so its cached votes stay valid.
// The exact personas a run used are written to runs/<id>/lab/personas/pool.json (not lab/personas.json: lib/contracts.js maps
// every lab/*.json to the lab-result schema).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from '../../lib/env.js';
import { chat, untrusted } from '../../lib/openrouter.js';
import { hashKey } from '../../lib/cache.js';
import { shopForBrief, getShop, listShops } from '../../lib/shops.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LEGACY_FILE = path.join(HERE, 'personas.json');
/** LAB_POOLS_DIR: another store (tests: rebuild every pool from the cache into an empty dir and diff). */
export const POOLS_DIR = process.env.LAB_POOLS_DIR ? path.resolve(process.env.LAB_POOLS_DIR) : path.join(HERE, 'personas');
export const RUN_POOL_FILE = 'lab/personas/pool.json';
export const POOL_MODEL = () => process.env.LAB_POOL_MODEL || 'google/gemini-3.8-flash';
export const MAX_POOL = 100;
const BATCH = 20, SEGMENTS = 5, PER_SEG = BATCH / SEGMENTS;
const GEN_VERSION = 'lab-pool-v1';

const COUNTRY = { RO: 'Romania', MD: 'Moldova', HU: 'Hungary', BG: 'Bulgaria', DE: 'Germany', AT: 'Austria', FR: 'France', IT: 'Italy', ES: 'Spain', PL: 'Poland', GB: 'United Kingdom', UK: 'United Kingdom', US: 'United States', NL: 'Netherlands', CZ: 'Czechia' };
export const countryName = (code) => COUNTRY[String(code || '').toUpperCase()] || String(code || 'Romania');

// ---------- which pool ----------
const LOOPBACK = (u) => { try { return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(u).hostname); } catch { return false; } };
/**
 * The shop whose pool a run uses. opts.personaPool / LAB_PERSONA_POOL (a registry id) wins. A loopback URL that is not in the
 * registry is a dev/test server of the default engine (lab-check fixtures, a Poteca on 4510) → Poteca.
 */
export function poolShop(brief, opts = {}) {
  const forced = opts.personaPool || process.env.LAB_PERSONA_POOL;
  if (forced) return getShop(forced);
  const shop = shopForBrief(brief);
  if (shop.external && LOOPBACK(brief?.shop_url)) return listShops()[0];
  return shop;
}
const isLegacy = (shop) => !shop.external && !shop.pack; // Poteca (legacy layout)

// ---------- inputs ----------
const readJ = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
/** Facts that shape who buys and what they worry about (stock counts, review counts, discount dates left out: they churn). */
const FACT_KEYS = ['name', 'currency', 'free_shipping_threshold', 'shipping_cost', 'delivery_days', 'delivery_note', 'return_days', 'free_returns', 'payment_methods', 'warranty_months', 'assembly', 'financing', 'loyalty', 'newsletter'];
export function poolInputs(brief, shop) {
  const b = { category: String(brief?.category || shop.vertical || ''), country: String(brief?.country || 'RO').toUpperCase(), language: String(brief?.language || 'ro'), price_positioning: brief?.price_positioning || 'mid' };
  if (shop.external) return { v: 1, shop: { id: shop.id, name: shop.name, url: shop.public_url, external: true }, brief: b };
  const base = shop.pack ? path.join(ROOT, shop.pack) : path.join(ROOT, 'shop/data');
  const sj = shop.pack ? readJ(path.join(base, 'shop.json')) || {} : {};
  const cat = readJ(path.join(base, 'catalog.json')) || { categories: [], products: [] };
  const facts = readJ(path.join(base, 'facts.json')) || {};
  return {
    v: 1,
    shop: { id: shop.id, name: sj.name || shop.name, vertical: sj.vertical || shop.vertical, tagline: sj.tagline || '', currency: sj.currency || facts.currency || 'RON' },
    brief: b,
    catalog: {
      categories: (cat.categories || []).map((c) => ({ name: c.name, description: c.description || '' })),
      products: (cat.products || []).map((p) => ({ name: p.name, type: p.type || '', price: p.price, category: p.category, options: p.sizes || p.options || [] })),
    },
    facts: Object.fromEntries(FACT_KEYS.filter((k) => facts[k] !== undefined).map((k) => [k, facts[k]])),
  };
}
export const inputsHash = (inputs) => hashKey({ g: GEN_VERSION, model: POOL_MODEL(), inputs }).slice(0, 16);

function shopDescription(inputs) {
  const { shop, brief, catalog, facts } = inputs;
  const where = countryName(brief.country);
  const lines = [
    `Shop: ${shop.name}${shop.external ? ` (${shop.url})` : ''}, a small independent online shop in ${where}. Category: ${brief.category}${shop.vertical ? ` (${shop.vertical})` : ''}. Price positioning: ${brief.price_positioning}. Site language: ${brief.language}.`,
  ];
  if (shop.tagline) lines.push(`Tagline: ${shop.tagline}`);
  if (catalog) {
    const prices = catalog.products.map((p) => Number(p.price)).filter((x) => x > 0);
    const range = prices.length ? `${Math.min(...prices)}–${Math.max(...prices)} ${shop.currency}` : 'unknown';
    const cats = catalog.categories.map((c) => `- ${c.name}: ${c.description}`).join('\n');
    const prods = catalog.products.map((p) => `- ${p.name} (${p.type}), ${p.price} ${shop.currency}${p.options?.length ? `, options: ${p.options.join(' / ')}` : ''}`).join('\n');
    lines.push(untrusted('shop catalog', `Categories:\n${cats}\nProducts (price range ${range}):\n${prods}\nShop terms: ${JSON.stringify(facts)}`));
  } else {
    lines.push('We only know the brief for this shop (no catalog): infer a plausible range from the category and price positioning.');
  }
  return lines.join('\n');
}

// ---------- LLM calls ----------
const S = { type: 'string' };
const SEG_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['segments'],
  properties: { segments: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['label', 'description'], properties: {
    label: { ...S, description: '2-5 words' },
    description: { ...S, description: 'One or two sentences: who they are, what they need from this shop, budget, typical device, how ready they are to buy, what makes them hesitate' },
  } } } },
};
export function personaSchema(country) {
  return {
    type: 'object', additionalProperties: false,
    required: ['segment', 'name', 'age', 'gender', 'city', 'location_type', 'occupation', 'income', 'activity', 'experience', 'shopping_frequency', 'price_sensitivity', 'research_style', 'trusts', 'goals', 'pain_points', 'arrived_from', 'looking_for', 'readiness', 'time_pressure', 'device', 'personality'],
    properties: {
      segment: { type: 'integer', description: 'Segment number 1-5' },
      name: { ...S, description: `First name and last initial typical for ${country}, e.g. "Ioana P."` },
      age: { type: 'integer' },
      gender: { type: 'string', enum: ['female', 'male'] },
      city: S,
      location_type: { type: 'string', enum: ['capital', 'large_city', 'small_town', 'rural'] },
      occupation: S,
      income: { type: 'string', enum: ['low', 'middle', 'high'] },
      activity: { ...S, description: 'Their life context for THIS shop\'s products, concrete (e.g. skin type and current routine; phone they own now; flat size and who lives there; household size and weekly shopping habits; children\'s ages)' },
      experience: { type: 'string', enum: ['none', 'beginner', 'intermediate', 'advanced'], description: 'How much they know about this product category' },
      shopping_frequency: { ...S, description: 'How often they buy this category online' },
      price_sensitivity: { type: 'string', enum: ['low', 'medium', 'high'] },
      research_style: { ...S, description: 'How they decide: reviews, specs, ingredient lists, friends, quick impulse, comparing tabs...' },
      trusts: { ...S, description: 'What makes them trust (or distrust) a small online shop in this category' },
      goals: { type: 'array', items: S, description: '2-3 concrete goals for this purchase or visit' },
      pain_points: { type: 'array', items: S, description: '2-3 concrete frustrations with online shops in this category' },
      arrived_from: { ...S, description: 'How this session started, e.g. Instagram ad, Google search, friend link on WhatsApp' },
      looking_for: { ...S, description: 'What they hope to find in this session' },
      readiness: { type: 'string', enum: ['just_browsing', 'comparing', 'ready_to_buy'] },
      time_pressure: { ...S, description: 'e.g. on a lunch break on the phone, relaxed evening on the laptop, needs it before a birthday on Saturday' },
      device: { type: 'string', enum: ['mobile', 'desktop'], description: 'Device for this session' },
      personality: { ...S, description: 'One short sentence' },
    },
  };
}

async function deriveSegments(inputs, o) {
  const where = countryName(inputs.brief.country);
  const r = await chat({
    model: POOL_MODEL(), schema: SEG_SCHEMA, temperature: 0, max_tokens: 3000, cacheTag: `${GEN_VERSION}-segments`,
    messages: [
      { role: 'system', content: 'You are a senior e-commerce user researcher. You describe the real customer segments of a shop from its offer, prices and terms. Be concrete and realistic, avoid stereotypes. Write in English.' },
      { role: 'user', content: `${shopDescription(inputs)}

Describe exactly 5 customer segments of shoppers who really visit this shop's website, so that a panel of synthetic shoppers drawn from them reflects its real visitors. Together they must cover:
- the core buyers of this category at this price level (their concrete needs, typical budget per order),
- a beginner / unsure segment that needs guidance,
- an occasional segment (gift buyers, older or small-town shoppers with low tech-savviness, local habits for ${where}${inputs.brief.country === 'RO' ? ' such as cash on delivery (ramburs) and clear delivery and return terms' : ''}),
- a skeptical, bargain-hunting segment that compares with big marketplaces and chains and is often not ready to buy.
For each: who they are, what they need from THIS shop, budget, the device they typically shop on, how ready to buy they are (just browsing / comparing / ready to buy), and what makes them hesitate.` },
    ],
  }, o);
  const segs = r.json?.segments;
  if (!Array.isArray(segs) || segs.length < SEGMENTS) throw new Error(`persona pool: segment call returned ${segs?.length ?? 0} segments (${String(r.content).slice(0, 200)})`);
  return { segments: segs.slice(0, SEGMENTS).map((s) => ({ label: String(s.label), description: String(s.description) })), cost: r.cost_usd ?? 0 };
}

async function generateBatch(inputs, segments, k, used, o) {
  const where = countryName(inputs.brief.country);
  const avoid = used.length ? `\nAlready in the panel (do not repeat these names or near-identical people): ${used.map((p) => `${p.name} ${p.age} ${p.city}`).join('; ')}.` : '';
  const prompt = `${shopDescription(inputs)}

Segments:
${segments.map((s, i) => `${i + 1}. ${s.label}: ${s.description}`).join('\n')}

Create exactly ${BATCH} distinct personas of online shoppers in ${where} who might visit this shop: exactly ${PER_SEG} for each of the 5 segments (set "segment" to its number). This is batch ${k + 1} of the panel.${avoid}
Within each segment, mix readiness realistically (follow the segment description) and vary age, gender, city, income and device (most shoppers in ${where} browse on a phone). Everything about each person must fit THIS shop's category and price level: their life context, goals and pain points name concrete things this shop sells or terms it offers (e.g. "oily skin, wants a vitamin C serum under 200 RON that does not break her out", not "wants good products").`;
  let cost = 0, last = '';
  for (const tag of [`${GEN_VERSION}-batch`, `${GEN_VERSION}-batch-retry`]) {
    const r = await chat({
      model: POOL_MODEL(), temperature: 0, max_tokens: 16000, cacheTag: tag,
      schema: { type: 'object', additionalProperties: false, required: ['personas'], properties: { personas: { type: 'array', items: personaSchema(where) } } },
      messages: [
        { role: 'system', content: 'You create realistic, diverse synthetic shopper personas for user research. Avoid stereotypes and caricatures; vary ages, genders, cities, incomes and attitudes. Write all fields in English except names and city names.' },
        { role: 'user', content: prompt },
      ],
    }, o);
    cost += r.cost_usd ?? 0;
    const groups = Array.from({ length: SEGMENTS }, () => []);
    for (const p of r.json?.personas ?? []) { const s = Number(p.segment) - 1; if (s >= 0 && s < SEGMENTS && groups[s].length < PER_SEG) groups[s].push(p); }
    if (groups.every((g) => g.length === PER_SEG)) return { groups, cost };
    last = `got ${groups.map((g) => g.length).join('/')} per segment`;
  }
  throw new Error(`persona pool: batch ${k + 1} unbalanced after a retry (${last})`);
}

/** Build (or extend) a pool to at least `need` personas. Batches already in `pool` are kept; new ones are cached calls. */
async function buildPool(inputs, hash, need, prev, o) {
  const target = Math.min(MAX_POOL, Math.ceil(Math.max(need, BATCH) / BATCH) * BATCH);
  let cost = 0;
  let segments = prev?.segments;
  if (!segments) { const s = await deriveSegments(inputs, o); segments = s.segments; cost += s.cost; }
  const personas = [...(prev?.personas ?? [])];
  const countryNm = countryName(inputs.brief.country);
  const context = inputs.brief.category;
  for (let k = personas.length / BATCH; personas.length < target; k++) {
    const { groups, cost: c } = await generateBatch(inputs, segments, k, personas, o);
    cost += c;
    // Interleave segments (s1..s5, s1..s5, ...) so any first-N subset is balanced.
    for (let j = 0; j < PER_SEG; j++) for (let s = 0; s < SEGMENTS; s++) {
      const { segment, ...p } = groups[s][j];
      personas.push({ id: `p${String(personas.length + 1).padStart(3, '0')}`, segment: s + 1, ...p, country_name: countryNm, shop_context: context });
    }
  }
  const header = { shop_id: inputs.shop.id, inputs_hash: hash, model: POOL_MODEL(), generator: GEN_VERSION, generated_at: prev?.generated_at && prev.inputs_hash === hash ? prev.generated_at : new Date().toISOString(), inputs, segments };
  return { pool: { ...header, count: personas.length, personas }, cost };
}

// ---------- resolve ----------
const LEGACY_LABELS = ['Trail and mountain runners', 'Beginner city runners', 'Hikers and weekenders', 'Occasional and gift shoppers', 'Skeptical bargain hunters'];
const legacyPool = () => {
  const j = readJ(LEGACY_FILE);
  return { shop_id: 'poteca', inputs_hash: hashKey(j.personas).slice(0, 16), model: j.model, generator: 'gen-personas.js (fixed Poteca pool)', generated_at: j.generated_at, segments: j.segments.map((d, i) => ({ label: LEGACY_LABELS[i] ?? `Segment ${i + 1}`, description: d })), count: j.personas.length, personas: j.personas, legacy: true };
};
const poolFile = (id) => path.join(POOLS_DIR, `${id}.json`);
const writePool = (pool) => { fs.mkdirSync(POOLS_DIR, { recursive: true }); const f = poolFile(pool.shop_id); fs.writeFileSync(`${f}.tmp`, JSON.stringify(pool, null, 2) + '\n'); fs.renameSync(`${f}.tmp`, f); };

/**
 * resolvePool(brief, need, opts) -> { pool, shop, status: 'legacy'|'reused'|'generated'|'extended', cost_usd }
 * Writes agent/lab/personas/<shop_id>.json when the pool is new or grew.
 */
export async function resolvePool(brief, need = 20, opts = {}) {
  const shop = poolShop(brief, opts);
  if (isLegacy(shop)) {
    const pool = legacyPool();
    if (need > pool.count) throw new Error(`persona_count ${need} > pool size ${pool.count}`);
    return { pool, shop, status: 'legacy', cost_usd: 0 };
  }
  if (need > MAX_POOL) throw new Error(`persona_count ${need} > max pool size ${MAX_POOL}`);
  const inputs = poolInputs(brief, shop);
  const hash = inputsHash(inputs);
  const stored = readJ(poolFile(shop.id));
  const same = stored?.inputs_hash === hash ? stored : null;
  if (same && same.personas.length >= need) return { pool: same, shop, status: 'reused', cost_usd: 0 };
  const { pool, cost } = await buildPool(inputs, hash, need, same, opts);
  // Never shrink a stored pool of the same inputs; a different-inputs pool replaces the file (it is reproducible from the cache).
  if (!same || pool.personas.length > same.personas.length) writePool(pool);
  return { pool, shop, status: same ? 'extended' : stored ? 'regenerated' : 'generated', cost_usd: Math.round(cost * 1e6) / 1e6, previous_hash: stored?.inputs_hash ?? null };
}

/** The inputs of a pool in plain words (what the console shows under "built from"). */
export function inputsInWords(inputs, shop) {
  if (!inputs) return ['The fixed Poteca panel: five hand-written segments of Romanian running and outdoor shoppers (generated once, kept so earlier votes stay comparable).'];
  const b = inputs.brief;
  const out = [`Brief: ${b.category}; shoppers in ${countryName(b.country)}; site language ${b.language}; ${b.price_positioning} prices.`];
  if (inputs.catalog) {
    const prices = inputs.catalog.products.map((p) => Number(p.price)).filter((x) => x > 0);
    const cur = inputs.shop.currency;
    out.push(`Catalog: ${inputs.catalog.categories.length} categories (${inputs.catalog.categories.map((c) => c.name).join(', ')}), ${inputs.catalog.products.length} products${prices.length ? `, ${Math.min(...prices)}–${Math.max(...prices)} ${cur}` : ''}.`);
    const f = inputs.facts;
    const terms = [
      f.free_shipping_threshold !== undefined && `free delivery from ${f.free_shipping_threshold} ${cur}`,
      f.shipping_cost !== undefined && `delivery ${f.shipping_cost} ${cur}`,
      f.delivery_days !== undefined && `delivery in ${f.delivery_days}${typeof f.delivery_days === 'number' ? ' day(s)' : ''}`,
      f.return_days !== undefined && `${f.return_days}-day returns${f.free_returns ? ' (free)' : ''}`,
      f.payment_methods && `pay by ${f.payment_methods.join(', ')}`,
      f.warranty_months && `${f.warranty_months}-month warranty`,
      f.financing && `instalments over ${f.financing.months} months`,
      f.loyalty && `loyalty points (${f.loyalty.name})`,
      f.assembly && 'assembly service',
    ].filter(Boolean);
    if (terms.length) out.push(`Shop terms: ${terms.join('; ')}.`);
    out.push(`Shop: ${inputs.shop.name}${inputs.shop.vertical ? `, ${inputs.shop.vertical}` : ''}${inputs.shop.tagline ? ` ("${inputs.shop.tagline}")` : ''}.`);
  } else {
    out.push(`External shop ${shop.public_url || inputs.shop.url}: only the brief is known (no catalog or terms).`);
  }
  return out;
}

const STATUS_WORDS = {
  legacy: 'Fixed pool (Poteca), reused',
  reused: 'Reused: same inputs as the stored pool, no new calls',
  generated: 'Generated for this run (first pool for this shop)',
  regenerated: 'Generated for this run (catalog or brief changed since the stored pool)',
  extended: 'Stored pool extended with more shoppers for this run',
};
/** Self-describing header of runs/<id>/lab/personas/pool.json (the console renders it as is). */
export function runPoolHeader(r, personaCount, count) {
  const { pool, shop, status } = r;
  const legacy = status === 'legacy';
  const fresh = ['generated', 'regenerated', 'extended'].includes(status);
  return {
    shop_id: pool.shop_id,
    shop_name: shop.name || shop.id,
    external: Boolean(shop.external),
    pool_file: legacy ? 'agent/lab/personas.json' : `agent/lab/personas/${pool.shop_id}.json`,
    inputs_hash: pool.inputs_hash,
    inputs_in_words: inputsInWords(legacy ? null : pool.inputs, shop),
    status, status_in_words: STATUS_WORDS[status] ?? status,
    reused: !fresh,
    ...(fresh ? { generated_at: pool.generated_at } : { reused_from: { file: legacy ? 'agent/lab/personas.json' : `agent/lab/personas/${pool.shop_id}.json`, generated_at: pool.generated_at } }),
    ...(r.previous_hash && r.previous_hash !== pool.inputs_hash && { previous_inputs_hash: r.previous_hash }),
    model: pool.model, generator: pool.generator,
    segments: pool.segments.map((s, i) => ({ id: i + 1, label: s.label, description: s.description })),
    persona_count: personaCount, count,
    cost_usd: r.cost_usd,
    summary: poolSummary(r, personaCount),
  };
}

/** One line the runner can log. */
export function poolSummary({ pool, shop, status }, n) {
  const name = shop.name || shop.id;
  const groups = pool.segments.map((s) => s.label).join(', ');
  const from = shop.external ? 'your brief' : 'your catalog';
  switch (status) {
    case 'legacy': return `Using the fixed shopper panel for ${name}: ${n} shoppers from 5 groups (${groups}).`;
    case 'reused': return `Reused the shopper panel for ${name} (${shop.external ? 'brief' : 'catalog and brief'} unchanged): ${n} shoppers from 5 groups (${groups}).`;
    case 'run': return `Reused this run's shopper panel for ${name}: ${n} shoppers.`;
    case 'extended': return `Added shoppers to the panel for ${name}: ${n} shoppers from 5 groups (${groups}).`;
    case 'regenerated': return `Rebuilt the shopper panel for ${name} because the ${shop.external ? 'brief' : 'catalog or brief'} changed: ${n} shoppers from 5 groups (${groups}).`;
    default: return `Built ${n} shoppers for ${name} from ${from}: 5 groups (${groups}).`;
  }
}
