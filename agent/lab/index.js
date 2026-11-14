// Synthetic lab, two signals per variant:
//  1. Votes: a mixed-model persona panel compares desktop screenshots of control and variant, rates both 1-10 and picks one.
//  2. Browsing: a subset of personas uses the shop in a real browser (browse.js), between-subjects, one arm each.
// aa(runDir, opts) -> lab/aa.json (control vs control); score(runDir, { variantId, revision }, opts) -> lab/<variantId>.json.
// Bias control: neutral labels A/B, balanced order shuffled with a fixed seed, temperature 0. Every LLM call is cached.
// The decision uses combined_probability (votes + browsing, see combine()); `probability` stays the vote probability.
import { ROOT } from '../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJson, writeJson, now } from '../../lib/contracts.js';
import { chat } from '../../lib/openrouter.js';
import { OfflineMiss, isOffline, hashKey, cached } from '../../lib/cache.js';
import { meanSe, normCdf } from '../../lib/stats.js';
import { listShops, shopPaths } from '../../lib/shops.js';
import { personaCard } from './personas.js';
import { resolvePool, runPoolHeader, RUN_POOL_FILE, countryName } from './pools.js';
import { ensureShots, llmImage, browseStartPath } from './shots.js';
import { startingPanel, readPanelRecord, modelForIndex, shouldDrop } from './models.js';
import { runBrowse } from './browse.js';

export const THRESHOLDS = { promote: Number(process.env.LAB_PROMOTE ?? 0.8), drop: Number(process.env.LAB_DROP ?? 0.2) };
export const decide = (p) => (p >= THRESHOLDS.promote ? 'promote' : p <= THRESHOLDS.drop ? 'drop' : 'revise');
/** Single-model default (summary model, and the persona model when PERSONA_MODEL or opts.model asks for one). The persona panel is models.js. */
export const DEFAULT_MODEL = 'openai/gpt-6-luna';
export const personaModel = (opts = {}) => opts.model || process.env.PERSONA_MODEL || DEFAULT_MODEL;
/** Browsing sessions per scoring (BROWSE_SESSIONS, default 12, 0 disables). */
export const browseSessions = (opts = {}) => Number(opts.browseSessions ?? process.env.BROWSE_SESSIONS ?? 12);
const SUMMARY_MODEL = () => process.env.LAB_SUMMARY_MODEL || DEFAULT_MODEL;
const SEED = process.env.LAB_SEED || 'lab-v1';
const CONCURRENCY = Number(process.env.LAB_CONCURRENCY || 8);
const MIN_VALID_SHARE = 0.5; // fewer valid votes than this share -> decision 'ask'
/** Timing/counters of the last aa()/score() call in this process (not written to run files; used by tests). */
export const lastStats = {};

// ---------- deterministic order ----------
function rng(seedStr) {
  let a = crypto.createHash('sha256').update(seedStr).digest().readUInt32LE(0);
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Balanced: half the personas see the variant as A, half as B; which ones is a seeded shuffle. */
export function variantFirstFlags(n, seed = SEED) {
  const flags = Array.from({ length: n }, (_, i) => i % 2 === 0);
  const r = rng(seed);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [flags[i], flags[j]] = [flags[j], flags[i]]; }
  return flags;
}

// ---------- vote ----------
const VOTE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['reason', 'rating_a', 'rating_b', 'pick'],
  properties: {
    reason: { type: 'string', description: '1-2 sentences in your own voice naming the concrete visible elements that made the difference' },
    rating_a: { type: 'integer', description: '1-10: how likely you are to add a product to your cart on version A' },
    rating_b: { type: 'integer', description: '1-10: how likely you are to add a product to your cart on version B' },
    pick: { type: 'string', enum: ['A', 'B', 'neither'] },
  },
};
const PAGE_WORDS = { home: 'home page', category: 'category (product listing) page', product: 'product page', cart: 'cart page' };

/** Image part with the right MIME type (lab JPEGs or legacy PNGs). */
const imgPart = (file) => ({ type: 'image_url', image_url: { url: `data:image/${/\.jpe?g$/i.test(file) ? 'jpeg' : 'png'};base64,${fs.readFileSync(file).toString('base64')}` } });

/** 'a small Romanian online shop' (unchanged wording for RO, so cached votes stay valid) or 'a small online shop in <country>'. */
export const shopPhrase = (ctx) => (ctx.country && ctx.country !== 'RO' ? `a small online shop in ${countryName(ctx.country)}` : 'a small Romanian online shop');
export function voteMessages(persona, ctx, imgA, imgB) {
  return [
    { role: 'system', content: `You are role-playing one real online shopper. Stay in character: judge only what this person would notice and care about in the first seconds on the page. You are not a designer or a conversion expert.\n\n${personaCard(persona)}` },
    { role: 'user', content: [
      { type: 'text', text: `You open the ${PAGE_WORDS[ctx.page]} of ${shopPhrase(ctx)} selling ${ctx.category}. Below are two versions of the same page: desktop screenshots of the top part of the page. They are labelled Version A and Version B; the labels and their order are random and mean nothing.\n\nQuestion: on which version would you be more likely to add a product to your cart (now or later in this visit)?` },
      { type: 'text', text: 'Version A:' }, imgPart(imgA),
      { type: 'text', text: 'Version B:' }, imgPart(imgB),
      { type: 'text', text: 'Answer with JSON only:\n- reason: 1-2 sentences in English, in your own voice, naming the concrete visible element(s) that made the difference for you (a banner and its message, prices, buttons, missing or confusing information, clutter, layout). Describe the versions by what they show (e.g. "the version with the shipping banner"), not by their letters. If they look the same to you, say so.\n- rating_a, rating_b: integers from 1 to 10, how likely you are to add a product to your cart on that version.\n- pick: "A", "B" or "neither" (no real difference, or you would not buy on either).' },
    ] },
  ];
}
export { VOTE_SCHEMA };
export function checkVote(j) {
  if (!j || typeof j !== 'object') return null;
  const ra = Math.round(Number(j.rating_a)), rb = Math.round(Number(j.rating_b));
  const pick = String(j.pick ?? '').trim();
  const pk = /^a$/i.test(pick) ? 'A' : /^b$/i.test(pick) ? 'B' : /^neither$/i.test(pick) ? 'neither' : null;
  if (!(ra >= 1 && ra <= 10 && rb >= 1 && rb <= 10) || !pk || typeof j.reason !== 'string' || !j.reason.trim()) return null;
  return { reason: j.reason.trim(), rating_a: ra, rating_b: rb, pick: pk };
}
function parseLoose(content) {
  const m = String(content ?? '').match(/\{[\s\S]*\}/);
  try { return m ? JSON.parse(m[0]) : null; } catch { return null; }
}
const capFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** Replace leftover letter references ("version B", "B's banner", "prefer A") with control/variant. */
export function mapLabels(text, roleOf) {
  return text
    .replace(/\b(?:version|option|page|design|layout|screenshot|variant)\s+([AB])\b/gi, (_, l) => `the ${roleOf[l.toUpperCase()]}`)
    .replace(/\b([AB])['’]s\b/g, (_, l) => `the ${roleOf[l]}'s`)
    .replace(/\b(prefer|preferred|choose|chose|pick|picked|than|over|on|in|with|and|or|vs\.?)\s+([AB])\b(?![\w-])/g, (_, w, l) => `${w} the ${roleOf[l]}`)
    .replace(/(?<![\w-])B(?![\w-])/g, `the ${roleOf.B}`);
}

async function vote(persona, variantFirst, shots, ctx, model, opts) {
  const roleOf = variantFirst ? { A: 'variant', B: 'control' } : { A: 'control', B: 'variant' };
  const [imgA, imgB] = variantFirst ? [shots.variant, shots.control] : [shots.control, shots.variant];
  const base = voteMessages(persona, ctx, imgA, imgB);
  const tries = [
    { messages: base, cacheTag: 'lab-vote' },
    { messages: [...base, { role: 'user', content: 'Your previous answer was not valid. Reply with only the JSON object with keys reason, rating_a, rating_b, pick.' }], cacheTag: 'lab-vote-retry' },
  ];
  let cost = 0, error = null, misses = 0, raw = null;
  for (let i = 0; i < tries.length; i++) {
    const t0 = Date.now();
    try {
      const r = await chat({ model, ...tries[i], schema: VOTE_SCHEMA, temperature: 0, max_tokens: 2000 }, opts);
      lastStats.latencies?.push(Date.now() - t0);
      cost += r.cost_usd ?? 0;
      raw = r.json ?? parseLoose(r.content);
      const v = checkVote(raw);
      if (v) {
        const rc = roleOf.A === 'control' ? v.rating_a : v.rating_b;
        const rv = roleOf.A === 'variant' ? v.rating_a : v.rating_b;
        const pick = v.pick === 'neither' ? 'neither' : roleOf[v.pick];
        return { persona_id: persona.id, variant_first: variantFirst, labels: roleOf, valid: true, attempts: i + 1, raw: v, rating_control: rc, rating_variant: rv, pick, d: (rv - rc) / 10, reason: capFirst(mapLabels(v.reason, roleOf)), cost_usd: cost };
      }
      error = `invalid answer: ${String(r.content).slice(0, 200)}`;
    } catch (e) {
      if (e instanceof OfflineMiss) misses++;
      else error = e.message.slice(0, 300);
    }
  }
  // Invalid answers are not in the chat cache (it keeps only parseable replies), so the outcome is recorded separately:
  // an offline replay then reproduces the invalid vote instead of failing.
  const invalidKey = { v: 1, model, body: hashKey(base) };
  if (misses === tries.length) {
    const rec = await cached('lab-vote-invalid', invalidKey, async () => null, { offline: true }).catch(() => null);
    if (rec) return rec;
    throw new OfflineMiss(`offline: no cached vote for persona ${persona.id}`);
  }
  const out = { persona_id: persona.id, variant_first: variantFirst, labels: roleOf, valid: false, attempts: tries.length, raw, error, cost_usd: cost };
  if (!misses && error && !/^openrouter|fetch failed|network/i.test(error)) await cached('lab-vote-invalid', invalidKey, async () => out, {});
  return out;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } }));
  return out;
}

// ---------- scoring ----------
const r4 = (x) => Math.round(x * 1e4) / 1e4;
/**
 * Ratings move in whole points, so d moves in steps of 0.1. A near-unanimous panel has a tiny sample se: one persona out of 20
 * with a one-point preference would give P = Φ(±1) = 0.16/0.84 (seen in the mixed-panel A/A). Each vote therefore carries one
 * rating step of measurement noise: se_eff = sqrt(se² + RATING_STEP²/n). Strong effects are unchanged (they still clamp at
 * 0.999); weak ones read more cautiously. std_error reports se_eff.
 */
const RATING_STEP = 0.1;
export function scoreVotes(votes) {
  const valid = votes.filter((v) => v.valid);
  const ds = valid.map((v) => v.d);
  const { mean, se, n } = meanSe(ds);
  const seEff = n ? Math.sqrt(se * se + (RATING_STEP * RATING_STEP) / n) : 0;
  let probability = n ? normCdf(mean / seEff) : 0.5;
  if (n && Math.abs(mean) < 1e-9) probability = 0.5; // float noise
  probability = Math.min(0.999, Math.max(0.001, probability)); // never claim certainty from ~20 synthetic votes
  const picks = { variant: 0, control: 0, neither: 0 };
  for (const v of valid) picks[v.pick]++;
  return { probability: r4(probability), mean_diff: r4(mean), std_error: r4(seEff), persona_count: n, invalid_votes: votes.length - n, picks };
}

const words = (s) => new Set(s.toLowerCase().replace(/[^a-z0-9ăâîșțşţ ]/gi, ' ').split(/\s+/).filter((w) => w.length > 3));
const similar = (a, b) => { const A = words(a), B = words(b); const i = [...A].filter((w) => B.has(w)).length; return i / Math.max(1, Math.min(A.size, B.size)) >= 0.6; };
/** Fallback: strongest reasons first, near-duplicates removed. */
function heuristicReasons(valid) {
  const pickTop = (vs) => vs.sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).reduce((acc, v) => (acc.length < 5 && !acc.some((x) => similar(x, v.reason)) ? [...acc, v.reason] : acc), []);
  return { for: pickTop(valid.filter((v) => v.d > 0)), against: pickTop(valid.filter((v) => v.d < 0)) };
}
const SUMMARY_SCHEMA = { type: 'object', additionalProperties: false, required: ['for', 'against'], properties: { for: { type: 'array', items: { type: 'string' } }, against: { type: 'array', items: { type: 'string' } } } };
/** One cached text call turns persona reasons into deduped, concrete, actionable points (falls back to the heuristic). */
async function summarizeReasons(valid, ctx, opts, friction = []) {
  const fallback = heuristicReasons(valid);
  if (!valid.some((v) => v.d !== 0)) return { reasons: fallback, cost: 0 };
  const lines = valid.map((v) => `[${v.d > 0 ? 'preferred variant' : v.d < 0 ? 'preferred control' : 'no preference'} ${v.rating_variant} vs ${v.rating_control}] ${v.reason}`).join('\n');
  const browsing = friction.length ? `\nProblems other shoppers ran into while browsing the variant in a real browser (count them as shoppers too; only use the ones the variant could change):\n${friction.map((f) => `- ${f}`).join('\n')}\n` : '';
  const prompt = `Synthetic shoppers compared screenshots of the control and a variant of the ${ctx.page} page of an online shop.\nThe variant: ${ctx.title}. ${ctx.description}\nTheir reasons (rating variant vs control):\n${lines}\n${browsing}\nGroup the reasons into distinct points. Return:\n- for: up to 4 points why shoppers preferred the variant\n- against: up to 4 points why shoppers preferred the control or what about the variant itself put them off (include objections from shoppers with no preference)\nOnly include points about what differs between the two versions or what the variant could change; leave out complaints that apply equally to both (the product range, prices, missing specs) unless the variant could address them. Each point: one sentence, concrete (name the visible element), actionable for a designer revising the variant, ending with the number of shoppers who said it, e.g. "(6 shoppers)". Most common first. Use only what the shoppers said; do not add advice of your own. Empty list if none.`;
  let cost = 0;
  // Second try under another cache tag: a transient empty reply would otherwise be replayed from the cache forever.
  for (const cacheTag of friction.length ? ['lab-summary-v3', 'lab-summary-v3-retry'] : ['lab-summary-v2', 'lab-summary-v2-retry']) {
    try {
      const r = await chat({ model: SUMMARY_MODEL(), schema: SUMMARY_SCHEMA, temperature: 0, max_tokens: 8000, cacheTag, messages: [{ role: 'user', content: prompt }] }, opts);
      cost += r.cost_usd ?? 0;
      const j = r.json;
      if (j && Array.isArray(j.for) && Array.isArray(j.against)) return { reasons: { for: j.for.slice(0, 5).map(String), against: j.against.slice(0, 5).map(String) }, cost };
      console.warn(`lab: reason summary unusable (${cacheTag}): ${JSON.stringify(String(r.content).slice(0, 200))}`);
    } catch (e) {
      if (e instanceof OfflineMiss) throw e;
      console.warn(`lab: reason summary failed (${cacheTag}): ${e.message.slice(0, 200)}`);
    }
  }
  console.warn('lab: using deduped persona reasons as top_reasons');
  return { reasons: fallback, cost };
}

// ---------- panel, browsing, combining ----------
const LAB_SCHEMA = JSON.parse(fs.readFileSync(path.join(ROOT, 'contracts/lab-result.schema.json'), 'utf8'));
const keysOf = (props) => new Set(Object.keys(props ?? {}));
const MODEL_KEYS = keysOf(LAB_SCHEMA.properties.models?.items?.properties);
const BROWSE_KEYS = keysOf(LAB_SCHEMA.properties.browse?.properties);
/** Keep only fields the contract knows, so extras (e.g. dropped/drop_reason) appear once the lead adds them to the schema. */
const pick = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k, v]) => keys.has(k) && v !== undefined));

function tallyByModel(votes) {
  const t = {};
  for (const v of votes) { const m = (t[v.model] ??= { total: 0, invalid: 0 }); m.total++; if (!v.valid) m.invalid++; }
  return t;
}

/** Votes from the mixed panel; models with mostly invalid JSON are dropped and their personas re-asked by the survivors. */
async function panelVotes(runDir, personas, flags, shots, ctx, o, panelFile, poolRef) {
  const panelIn = startingPanel(runDir, panelFile, o);
  const assigned = personas.map((_, i) => modelForIndex(panelIn, i));
  // Replay: a model the recorded run dropped may have failed with HTTP errors, which are never cached. Its missing answers
  // replay as the same invalid votes instead of aborting the replay.
  const recordedDrops = new Set((readPanelRecord(runDir, panelFile)?.dropped ?? []).map((d) => d.model));
  const votes = await pool(personas, CONCURRENCY, async (p, i) => {
    try { return { model: assigned[i], ...(await vote(p, flags[i], shots, ctx, assigned[i], o)) }; } catch (e) {
      if (e instanceof OfflineMiss && recordedDrops.has(assigned[i])) return { model: assigned[i], persona_id: p.id, valid: false, attempts: 2, error: 'replay: no cached answer from a model the recorded run dropped', cost_usd: 0 };
      throw e;
    }
  });
  const t1 = tallyByModel(votes);
  const firstError = (m) => String(votes.find((v) => v.model === m && !v.valid)?.error ?? '').replace(/\s+/g, ' ').slice(0, 140);
  const dropped = panelIn.filter((m) => t1[m] && shouldDrop(t1[m])).map((m) => ({ model: m, invalid: t1[m].invalid, total: t1[m].total, reason: `${t1[m].invalid} of ${t1[m].total} answers unusable after a retry (${firstError(m) || 'invalid JSON'})` }));
  let survivors = panelIn.filter((m) => !dropped.some((d) => d.model === m));
  if (!survivors.length) { survivors = panelIn; dropped.length = 0; } // nothing to fall back to: keep everyone, the share of valid votes decides
  if (dropped.length) {
    console.warn(`lab: dropping ${dropped.map((d) => `${d.model} (${d.reason})`).join('; ')}; their personas are re-asked by ${survivors.join(', ')}`);
    const redo = votes.map((v, i) => (dropped.some((d) => d.model === v.model) ? i : -1)).filter((i) => i >= 0);
    await pool(redo, CONCURRENCY, async (i) => {
      const m = modelForIndex(survivors, i);
      votes[i] = { model: m, replaced_model: votes[i].model, ...(await vote(personas[i], flags[i], shots, ctx, m, o)) };
    });
  }
  const record = { ...(poolRef && { persona_pool: poolRef }), panel_in: panelIn, assigned: Object.fromEntries(personas.map((p, i) => [p.id, votes[i].model])), dropped, panel_out: survivors };
  fs.mkdirSync(path.join(runDir, 'lab/votes'), { recursive: true });
  fs.writeFileSync(path.join(runDir, 'lab/votes', panelFile), JSON.stringify(record, null, 2) + '\n');
  const models = panelIn.map((m) => {
    const d = dropped.find((x) => x.model === m);
    if (d) return pick({ model: m, personas: 0, probability: null, mean_diff: null, invalid: d.invalid, dropped: true, drop_reason: d.reason }, MODEL_KEYS);
    const mine = votes.filter((v) => v.model === m);
    const sc = scoreVotes(mine);
    return pick({ model: m, personas: mine.length, probability: sc.persona_count ? sc.probability : null, mean_diff: sc.persona_count ? sc.mean_diff : null, picks: sc.picks, invalid: sc.invalid_votes, dropped: false }, MODEL_KEYS);
  });
  return { votes, models, survivors, dropped };
}

/**
 * combined = (1 - w) * p_vote + w * p_browse  (linear opinion pool; stays between the two signals, so neither an over-confident
 * unanimous vote (0.999) nor a noisy 6-vs-6 browse result decides alone).
 * w = I / (I + valid votes), I = valid sessions × 4·p̄(1−p̄), p̄ = pooled add-to-cart rate of both arms.
 * n·p(1−p) is the information a binary outcome carries about a relative (log-odds) difference: a session counts as much as
 * one vote when half of the shoppers add to cart, and less when almost nobody (or everybody) does, because then the sessions
 * say little about which arm converts better. 0 vs 0 add-to-carts -> w = 0 (combined = vote); 3/6 vs 3/6 with 20 votes ->
 * w = 0.375. LAB_BROWSE_WEIGHT fixes w instead. No usable browsing -> combined = p_vote.
 */
export function browseWeight(validVotes, browse) {
  if (!browse || browse.probability === null || browse.probability === undefined || !browse.valid) return 0;
  const fixed = process.env.LAB_BROWSE_WEIGHT;
  if (fixed !== undefined && fixed !== '') return Math.min(1, Math.max(0, Number(fixed)));
  const n = browse.arms.control.sessions + browse.arms.variant.sessions;
  const p = n ? (browse.arms.control.add_to_cart + browse.arms.variant.add_to_cart) / n : 0;
  const info = n * 4 * p * (1 - p);
  return info > 0 ? info / (info + Math.max(0, validVotes)) : 0;
}
export function combine(pVote, validVotes, browse) {
  const w = browseWeight(validVotes, browse);
  return { combined: r4((1 - w) * pVote + w * (w ? browse.probability : 0)), weight: r4(w) };
}

const LOOPBACK = (u) => { try { return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(u).hostname); } catch { return false; } };
/** The run's local shop URL: explicit opts/LAB_SHOP_URL, a loopback brief URL, or the registered shop whose public URL the brief names. */
export function localShopUrl(brief, opts = {}) {
  const explicit = opts.shopUrl || process.env.LAB_SHOP_URL;
  if (explicit) return explicit;
  if (LOOPBACK(brief.shop_url)) return brief.shop_url;
  const norm = (u) => { try { return new URL(u).origin; } catch { return null; } };
  const hit = listShops().find((s) => s.public_url && norm(s.public_url) === norm(brief.shop_url)) || (brief.shop_id && listShops().find((s) => s.id === brief.shop_id));
  return hit ? shopPaths(hit).localUrl : brief.shop_url;
}

// ---------- stage entry points ----------
/**
 * The run's shoppers, resolved once per run (whichever of aa()/score() comes first) from the run's inputs and written to
 * runs/<id>/lab/personas/pool.json (self-describing header + the exact personas). Later scorings of the same run reuse that file,
 * so every scoring of a run sees the same people, and a replay needs nothing else.
 * -> { personas, header, ref: { shop_id, inputs_hash, file }, summary, status, cost_usd }. The runner can log `summary`.
 */
export async function preparePersonas(runDir, opts = {}) {
  const brief = readJson(runDir, 'brief.json');
  const n = opts.personaCount ?? brief.options?.persona_count ?? 20;
  const need = Math.max(n, browseSessions(opts));
  const o = { ...opts, offline: isOffline(opts) || Boolean(brief.options?.offline) };
  const existing = readJson(runDir, RUN_POOL_FILE, null);
  let out;
  if (existing?.personas?.length >= need) {
    out = { personas: existing.personas, header: existing, status: 'run', summary: existing.summary, cost_usd: 0 };
  } else {
    const r = await resolvePool(brief, need, o);
    const used = r.pool.personas.slice(0, Math.max(need, existing?.personas?.length ?? 0));
    const header = { ...runPoolHeader(r, n, used.length), created_at: now() };
    fs.mkdirSync(path.dirname(path.join(runDir, RUN_POOL_FILE)), { recursive: true });
    fs.writeFileSync(path.join(runDir, RUN_POOL_FILE), JSON.stringify({ ...header, personas: used }, null, 2) + '\n');
    out = { personas: used, header, status: r.status, summary: header.summary, cost_usd: r.cost_usd };
    if (!opts.quiet) console.log(`lab: ${header.summary}`);
  }
  const ref = { shop_id: out.header.shop_id, inputs_hash: out.header.inputs_hash, file: RUN_POOL_FILE };
  lastStats.pool = { ...ref, status: out.status, summary: out.summary, cost_usd: out.cost_usd };
  return { ...out, ref };
}

async function context(runDir, opts) {
  const brief = readJson(runDir, 'brief.json');
  const n = opts.personaCount ?? brief.options?.persona_count ?? 20;
  const pool = await preparePersonas(runDir, opts);
  if (n > pool.personas.length) throw new Error(`persona_count ${n} > pool size ${pool.personas.length}`);
  return { brief, pool, personas: pool.personas.slice(0, n), shopUrl: localShopUrl(brief, opts), o: { ...opts, offline: isOffline(opts) || Boolean(brief.options?.offline) } };
}

async function runLab(runDir, { kind, variantId, revision, page, shots, ctx, personas, pool, o, votesFile, browseSpec }) {
  const t0 = Date.now();
  Object.assign(lastStats, { kind, variantId, latencies: [], pool: lastStats.pool });
  const flags = variantFirstFlags(personas.length);
  const llm = { control: llmImage(shots.control), variant: llmImage(shots.variant) };
  const { votes, models, survivors } = await panelVotes(runDir, personas, flags, llm, ctx, o, votesFile.replace(/\.jsonl$/, '.panel.json'), pool.ref);
  fs.mkdirSync(path.join(runDir, 'lab/votes'), { recursive: true });
  fs.writeFileSync(path.join(runDir, 'lab/votes', votesFile), votes.map((v) => JSON.stringify(v)).join('\n') + '\n');
  const tVotes = Date.now();
  const s = scoreVotes(votes);
  const valid = votes.filter((v) => v.valid);

  // Browsing sessions (between-subjects, balanced pairs, persona i uses the same model family as in the vote).
  let browse = null, browseRecords = [];
  const n = browseSessions(o);
  if (n > 0 && browseSpec) {
    try {
      if (!LOOPBACK(browseSpec.shopUrl)) throw new Error(`no local shop URL for browsing (got ${browseSpec.shopUrl}); set LAB_SHOP_URL`);
      if (n > pool.personas.length) throw new Error(`browse sessions ${n} > run pool size ${pool.personas.length}`);
      const bp = pool.personas.slice(0, n);
      const startPath = await browseStartPath(browseSpec.shopUrl, page, browseSpec.hint, o);
      const file = votesFile;
      const { records, summary } = await runBrowse({
        runDir, runId: path.basename(runDir), shopUrl: browseSpec.shopUrl, arms: browseSpec.arms, startPath, personas: bp,
        modelOf: (p, i) => modelForIndex(survivors, i), seed: SEED, file, ctx: { category: ctx.category, country: ctx.country },
      }, o);
      browseRecords = records;
      browse = { ...summary, design: 'between', transcripts_file: `lab/browse/${file}`, start_path: startPath };
    } catch (e) {
      if (e instanceof OfflineMiss) console.warn(`lab: browsing not replayable offline (${e.message}); scoring on votes only`);
      else console.warn(`lab: browsing sessions skipped: ${String(e.message).slice(0, 300)}`);
    }
  }
  const tBrowse = Date.now();
  const variantFriction = browseRecords.filter((r) => r.arm === 'variant').flatMap((r) => r.friction || []).slice(0, 12);
  const { reasons, cost } = kind === 'ab' ? await summarizeReasons(valid, ctx, o, variantFriction) : { reasons: heuristicReasons(valid), cost: 0 };
  const { combined, weight } = combine(s.probability, s.persona_count, browse);
  const enough = s.persona_count >= MIN_VALID_SHARE * personas.length;
  const decision = kind === 'aa' || !enough ? 'ask' : decide(combined);
  const voteCost = votes.reduce((a, v) => a + (v.cost_usd ?? 0), 0);
  Object.assign(lastStats, { wall_ms: Date.now() - t0, votes_ms: tVotes - t0, browse_ms: tBrowse - tVotes, votes: votes.length, attempts: votes.reduce((a, v) => a + v.attempts, 0), browse_records: browseRecords, browse_weight: weight, browse_full: browse });
  const result = {
    variant_id: variantId, revision, kind, page, ...s, top_reasons: reasons, decision, thresholds: { ...THRESHOLDS },
    model: survivors.length === 1 ? survivors[0] : `panel:${survivors.join(',')}`,
    cost_usd: Math.round((voteCost + cost + (browse?.cost_usd ?? 0)) * 1e6) / 1e6, created_at: now(),
    shots: { control: path.relative(runDir, shots.control).split(path.sep).join('/'), variant: path.relative(runDir, shots.variant).split(path.sep).join('/') },
    votes_file: `lab/votes/${votesFile}`, models,
    ...(browse && { browse: pick({ ...browse, weight, method: 'beta-binomial P(rate_variant > rate_control), uniform priors; add_to_cart = success' }, BROWSE_KEYS) }),
    combined_probability: combined,
  };
  if (kind === 'aa') result.aa_ok = Math.abs(combined - 0.5) <= 0.15 && Math.abs(s.probability - 0.5) <= 0.15;
  return result;
}

/** A/A check: control against a second, separate screenshot of control (home page), and control browsed by both arms. Should land near 0.5. */
export async function aa(runDir, opts = {}) {
  const { brief, pool, personas, shopUrl, o } = await context(runDir, opts);
  const page = opts.page || 'home';
  const shots = await ensureShots(runDir, shopUrl, page, [{ name: `control-${page}`, variant: 'control' }, { name: `control-${page}-aa`, variant: 'control' }], o);
  const ctx = { page, category: brief.category, country: brief.country, title: 'A/A check', description: 'Both sides are the unchanged shop.' };
  const r = await runLab(runDir, { kind: 'aa', variantId: 'control', revision: 0, page, ctx, personas, pool, o, votesFile: 'aa-r0.jsonl',
    shots: { control: shots[`control-${page}`], variant: shots[`control-${page}-aa`] },
    browseSpec: { shopUrl, arms: { control: { variant: 'control', revision: 0 }, variant: { variant: 'control', revision: 0 } } } });
  return writeJson(runDir, 'lab/aa.json', r);
}

/** A/B score of one verified variant against control on the pattern's page. Keeps earlier revisions in history. */
export async function score(runDir, { variantId, revision }, opts = {}) {
  const { brief, pool, personas, shopUrl, o } = await context(runDir, opts);
  const v = readJson(runDir, `variants/${variantId}.json`);
  revision ??= v.revision ?? 0;
  const pattern = readJson(runDir, 'patterns.json').patterns.find((p) => p.id === v.pattern_id);
  if (!pattern) throw new Error(`lab: pattern ${v.pattern_id} of ${variantId} not in patterns.json`);
  const page = pattern.page;
  const shots = await ensureShots(runDir, shopUrl, page, [
    { name: `control-${page}`, variant: 'control', hint: v.preview_url },
    { name: `${variantId}-r${revision}-${page}`, variant: variantId, hint: v.preview_url },
  ], o);
  const ctx = { page, category: brief.category, country: brief.country, title: pattern.title, description: pattern.description };
  const r = await runLab(runDir, { kind: 'ab', variantId, revision, page, ctx, personas, pool, o, votesFile: `${variantId}-r${revision}.jsonl`,
    shots: { control: shots[`control-${page}`], variant: shots[`${variantId}-r${revision}-${page}`] },
    browseSpec: { shopUrl, hint: v.preview_url, arms: { control: { variant: 'control', revision: 0 }, variant: { variant: variantId, revision } } } });
  const prev = readJson(runDir, `lab/${variantId}.json`, null);
  if (prev) {
    const { history = [], ...rest } = prev;
    r.history = prev.revision === revision ? history : [...history, rest];
  }
  return writeJson(runDir, `lab/${variantId}.json`, r);
}
