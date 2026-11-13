// Synthetic lab: personas compare desktop screenshots of control and variant, rate both 1-10 and pick one.
// aa(runDir, opts) -> lab/aa.json (control vs control); score(runDir, { variantId, revision }, opts) -> lab/<variantId>.json.
// Bias control: neutral labels A/B, balanced order shuffled with a fixed seed, temperature 0. Every LLM call is cached.
import '../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJson, writeJson, now } from '../../lib/contracts.js';
import { chat, imagePart } from '../../lib/openrouter.js';
import { OfflineMiss, isOffline } from '../../lib/cache.js';
import { meanSe, normCdf } from '../../lib/stats.js';
import { loadPersonas, personaCard } from './personas.js';
import { ensureShots } from './shots.js';

export const THRESHOLDS = { promote: Number(process.env.LAB_PROMOTE ?? 0.8), drop: Number(process.env.LAB_DROP ?? 0.2) };
export const decide = (p) => (p >= THRESHOLDS.promote ? 'promote' : p <= THRESHOLDS.drop ? 'drop' : 'revise');
/** Chosen from the model comparison in agent/lab/README.md. PERSONA_MODEL (env) or opts.model override it. */
export const DEFAULT_MODEL = 'openai/gpt-6-luna';
export const personaModel = (opts = {}) => opts.model || process.env.PERSONA_MODEL || DEFAULT_MODEL;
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

function voteMessages(persona, ctx, imgA, imgB) {
  return [
    { role: 'system', content: `You are role-playing one real online shopper. Stay in character: judge only what this person would notice and care about in the first seconds on the page. You are not a designer or a conversion expert.\n\n${personaCard(persona)}` },
    { role: 'user', content: [
      { type: 'text', text: `You open the ${PAGE_WORDS[ctx.page]} of a small Romanian online shop selling ${ctx.category}. Below are two versions of the same page: desktop screenshots of the top part of the page. They are labelled Version A and Version B; the labels and their order are random and mean nothing.\n\nQuestion: on which version would you be more likely to add a product to your cart (now or later in this visit)?` },
      { type: 'text', text: 'Version A:' }, imagePart(imgA),
      { type: 'text', text: 'Version B:' }, imagePart(imgB),
      { type: 'text', text: 'Answer with JSON only:\n- reason: 1-2 sentences in English, in your own voice, naming the concrete visible element(s) that made the difference for you (a banner and its message, prices, buttons, missing or confusing information, clutter, layout). Describe the versions by what they show (e.g. "the version with the shipping banner"), not by their letters. If they look the same to you, say so.\n- rating_a, rating_b: integers from 1 to 10, how likely you are to add a product to your cart on that version.\n- pick: "A", "B" or "neither" (no real difference, or you would not buy on either).' },
    ] },
  ];
}
function checkVote(j) {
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
  if (misses === tries.length) throw new OfflineMiss(`offline: no cached vote for persona ${persona.id}`);
  return { persona_id: persona.id, variant_first: variantFirst, labels: roleOf, valid: false, attempts: tries.length, raw, error, cost_usd: cost };
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } }));
  return out;
}

// ---------- scoring ----------
const r4 = (x) => Math.round(x * 1e4) / 1e4;
export function scoreVotes(votes) {
  const valid = votes.filter((v) => v.valid);
  const ds = valid.map((v) => v.d);
  const { mean, se, n } = meanSe(ds);
  let probability;
  if (!n) probability = 0.5;
  else if (se < 1e-9) probability = Math.abs(mean) < 1e-9 ? 0.5 : (ds.filter((d) => d > 0).length + 0.5) / (n + 1); // all identical (float noise aside): sign-based
  else probability = normCdf(mean / se);
  probability = Math.min(0.999, Math.max(0.001, probability)); // never claim certainty from ~20 synthetic votes
  const picks = { variant: 0, control: 0, neither: 0 };
  for (const v of valid) picks[v.pick]++;
  return { probability: r4(probability), mean_diff: r4(mean), std_error: r4(se), persona_count: n, invalid_votes: votes.length - n, picks };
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
async function summarizeReasons(valid, ctx, opts) {
  const fallback = heuristicReasons(valid);
  if (!valid.some((v) => v.d !== 0)) return { reasons: fallback, cost: 0 };
  const lines = valid.map((v) => `[${v.d > 0 ? 'preferred variant' : v.d < 0 ? 'preferred control' : 'no preference'} ${v.rating_variant} vs ${v.rating_control}] ${v.reason}`).join('\n');
  const prompt = `Synthetic shoppers compared screenshots of the control and a variant of the ${ctx.page} page of an online shop.\nThe variant: ${ctx.title}. ${ctx.description}\nTheir reasons (rating variant vs control):\n${lines}\n\nGroup the reasons into distinct points. Return:\n- for: up to 4 points why shoppers preferred the variant\n- against: up to 4 points why shoppers preferred the control or what about the variant itself put them off (include objections from shoppers with no preference)\nOnly include points about what differs between the two versions or what the variant could change; leave out complaints that apply equally to both (the product range, prices, missing specs) unless the variant could address them. Each point: one sentence, concrete (name the visible element), actionable for a designer revising the variant, ending with the number of shoppers who said it, e.g. "(6 shoppers)". Most common first. Use only what the shoppers said; do not add advice of your own. Empty list if none.`;
  let cost = 0;
  // Second try under another cache tag: a transient empty reply would otherwise be replayed from the cache forever.
  for (const cacheTag of ['lab-summary-v2', 'lab-summary-v2-retry']) {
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

// ---------- stage entry points ----------
function context(runDir, opts) {
  const brief = readJson(runDir, 'brief.json');
  const n = opts.personaCount ?? brief.options?.persona_count ?? 20;
  return { brief, personas: loadPersonas(n), model: personaModel(opts), shopUrl: opts.shopUrl || process.env.LAB_SHOP_URL || brief.shop_url, o: { ...opts, offline: isOffline(opts) || Boolean(brief.options?.offline) } };
}

async function runLab(runDir, { kind, variantId, revision, page, shots, ctx, personas, model, o, votesFile }) {
  const t0 = Date.now();
  Object.assign(lastStats, { kind, variantId, latencies: [] });
  const flags = variantFirstFlags(personas.length);
  const votes = await pool(personas, CONCURRENCY, (p, i) => vote(p, flags[i], shots, ctx, model, o));
  fs.mkdirSync(path.join(runDir, 'lab/votes'), { recursive: true });
  fs.writeFileSync(path.join(runDir, 'lab/votes', votesFile), votes.map((v) => JSON.stringify(v)).join('\n') + '\n');
  const s = scoreVotes(votes);
  const valid = votes.filter((v) => v.valid);
  const { reasons, cost } = kind === 'ab' ? await summarizeReasons(valid, ctx, o) : { reasons: heuristicReasons(valid), cost: 0 };
  const enough = s.persona_count >= MIN_VALID_SHARE * personas.length;
  const decision = kind === 'aa' || !enough ? 'ask' : decide(s.probability);
  Object.assign(lastStats, { wall_ms: Date.now() - t0, votes: votes.length, attempts: votes.reduce((a, v) => a + v.attempts, 0) });
  return {
    variant_id: variantId, revision, kind, page, ...s, top_reasons: reasons, decision, thresholds: { ...THRESHOLDS }, model,
    cost_usd: Math.round((votes.reduce((a, v) => a + (v.cost_usd ?? 0), 0) + cost) * 1e6) / 1e6, created_at: now(),
  };
}

/** A/A check: control against a second, separate screenshot of control (home page). Should land near 0.5. */
export async function aa(runDir, opts = {}) {
  const { brief, personas, model, shopUrl, o } = context(runDir, opts);
  const page = opts.page || 'home';
  const shots = await ensureShots(runDir, shopUrl, page, [{ name: `control-${page}`, variant: 'control' }, { name: `control-${page}-aa`, variant: 'control' }], o);
  const ctx = { page, category: brief.category, title: 'A/A check', description: 'Both sides are the unchanged shop.' };
  const r = await runLab(runDir, { kind: 'aa', variantId: 'control', revision: 0, page, ctx, personas, model, o, votesFile: 'aa-r0.jsonl',
    shots: { control: shots[`control-${page}`], variant: shots[`control-${page}-aa`] } });
  return writeJson(runDir, 'lab/aa.json', r);
}

/** A/B score of one verified variant against control on the pattern's page. Keeps earlier revisions in history. */
export async function score(runDir, { variantId, revision }, opts = {}) {
  const { brief, personas, model, shopUrl, o } = context(runDir, opts);
  const v = readJson(runDir, `variants/${variantId}.json`);
  revision ??= v.revision ?? 0;
  const pattern = readJson(runDir, 'patterns.json').patterns.find((p) => p.id === v.pattern_id);
  if (!pattern) throw new Error(`lab: pattern ${v.pattern_id} of ${variantId} not in patterns.json`);
  const page = pattern.page;
  const shots = await ensureShots(runDir, shopUrl, page, [
    { name: `control-${page}`, variant: 'control', hint: v.preview_url },
    { name: `${variantId}-r${revision}-${page}`, variant: variantId, hint: v.preview_url },
  ], o);
  const ctx = { page, category: brief.category, title: pattern.title, description: pattern.description };
  const r = await runLab(runDir, { kind: 'ab', variantId, revision, page, ctx, personas, model, o, votesFile: `${variantId}-r${revision}.jsonl`,
    shots: { control: shots[`control-${page}`], variant: shots[`${variantId}-r${revision}-${page}`] } });
  const prev = readJson(runDir, `lab/${variantId}.json`, null);
  if (prev) {
    const { history = [], ...rest } = prev;
    r.history = prev.revision === revision ? history : [...history, rest];
  }
  return writeJson(runDir, `lab/${variantId}.json`, r);
}
