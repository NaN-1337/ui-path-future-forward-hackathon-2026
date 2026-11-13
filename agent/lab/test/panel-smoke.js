// node agent/lab/test/panel-smoke.js [--capture] [model ...]
// Smoke test for persona-panel candidates: one vote (two 1024 px JPEG screenshots, strict JSON schema) and one browsing step
// (viewport JPEG + element list + tool schema) per model. Prints validity, latency, tokens and cost; writes panel-smoke.json.
// --capture (re)takes the fixtures from the deployed shop (SMOKE_SHOP_URL, default http://localhost:3000): read-only GETs with a
// forced ?variant= and cookie ab_internal=1. Calls go through lib/openrouter.js (cached), so reruns cost nothing.
import '../../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chat } from '../../../lib/openrouter.js';
import { loadPersonas } from '../personas.js';
import { voteMessages, VOTE_SCHEMA, checkVote } from '../index.js';
import { observe, stepMessages, checkDecision, STEP_SCHEMA, DEVICES } from '../browse.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, 'fixtures/panel');
const args = process.argv.slice(2);
const SHOP = process.env.SMOKE_SHOP_URL || 'http://localhost:3000';
const CANDIDATES = [
  'openai/gpt-6-luna', 'anthropic/claude-haiku-5.5', 'google/gemini-3.8-flash', 'google/gemini-3.1-flash-lite', 'google/gemma-4-31b-it',
  'z-ai/glm-5.3-flash', 'moonshotai/kimi-k3', 'qwen/qwen3.8-flash', 'qwen/qwen3-vl-30b-a3b-instruct', 'mistralai/mistral-small-2603',
  'meta-llama/llama-4-maverick', 'meta-llama/llama-4-scout', 'x-ai/grok-4.3', 'bytedance-seed/seed-2.0-mini', 'xiaomi/mimo-v2.6-flash',
  'minimax/minimax-m3.1-flash', 'nvidia/nemotron-3.5-super-vl',
];
const models = args.filter((a) => !a.startsWith('--')).length ? args.filter((a) => !a.startsWith('--')) : CANDIDATES;

async function captureFixtures() {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    for (const [name, variant] of [['control', 'control'], ['variant', 'v-p1-benefits']]) {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 0.75, locale: 'ro-RO', reducedMotion: 'reduce' });
      await ctx.addCookies([{ name: 'ab_internal', value: '1', url: SHOP }, { name: 'ab_popups', value: 'off', url: SHOP }]);
      const tab = await ctx.newPage();
      await tab.goto(`${SHOP}/?variant=${variant}`, { waitUntil: 'networkidle' });
      await tab.screenshot({ path: path.join(FIX, `${name}-home.jpg`), type: 'jpeg', quality: 70, clip: { x: 0, y: 0, width: 1366, height: 1800 }, fullPage: true });
      await ctx.close();
    }
    const ctx = await browser.newContext({ ...DEVICES.desktop, locale: 'ro-RO', reducedMotion: 'reduce' });
    await ctx.addCookies([{ name: 'ab_internal', value: '1', url: SHOP }]);
    const tab = await ctx.newPage();
    await tab.goto(`${SHOP}/c/alergare?variant=v-p1-benefits`, { waitUntil: 'networkidle' });
    const obs = await observe(tab, 'desktop');
    fs.writeFileSync(path.join(FIX, 'browse-step.jpg'), obs.shot);
    fs.writeFileSync(path.join(FIX, 'browse-step.json'), JSON.stringify({ state: obs.state, state_hash: obs.state_hash }, null, 2));
    await ctx.close();
  } finally { await browser.close(); }
}

if (args.includes('--capture') || !fs.existsSync(path.join(FIX, 'browse-step.json'))) { fs.mkdirSync(FIX, { recursive: true }); await captureFixtures(); }
const [voter, shopper] = loadPersonas(2);
const obs = JSON.parse(fs.readFileSync(path.join(FIX, 'browse-step.json'), 'utf8'));
const shotB64 = fs.readFileSync(path.join(FIX, 'browse-step.jpg')).toString('base64');
const prev = [{ n: 1, page: '/', action: 'click', target: 'e3', reason: 'I want to see the running shoes.', effect: { ok: true } }];
const ctx = { page: 'home', category: 'running and outdoor gear' };

const rows = [];
await Promise.all(models.map(async (model) => {
  const row = { model };
  for (const [kind, call] of [
    ['vote', () => chat({ model, messages: voteMessages(voter, ctx, path.join(FIX, 'control-home.jpg'), path.join(FIX, 'variant-home.jpg')), schema: VOTE_SCHEMA, temperature: 0, max_tokens: 2000, cacheTag: 'panel-smoke-vote' })],
    ['step', () => chat({ model, messages: stepMessages(shopper, 'desktop', obs, prev, ctx, shotB64), schema: STEP_SCHEMA, temperature: 0, max_tokens: 700, cacheTag: 'panel-smoke-step' })],
  ]) {
    const t0 = Date.now();
    try {
      const r = await call();
      const ms = Date.now() - t0;
      const j = r.json ?? null;
      const ok = kind === 'vote' ? Boolean(checkVote(j)) : !checkDecision(j, obs.state).error;
      row[kind] = {
        ok, strict_json: r.json !== null, ms, cost: r.cost_usd ?? 0, in: r.usage?.prompt_tokens, out: r.usage?.completion_tokens,
        reasoning: r.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
        answer: kind === 'vote' ? (j ? `${j.rating_a}/${j.rating_b} pick ${j.pick}` : String(r.content).slice(0, 80)) : (j ? `${j.tool}(${j.target})` : String(r.content).slice(0, 80)),
      };
    } catch (e) { row[kind] = { ok: false, error: String(e.message).slice(0, 160), ms: Date.now() - t0 }; }
  }
  rows.push(row);
}));
rows.sort((a, b) => models.indexOf(a.model) - models.indexOf(b.model));
const f = (x) => (x?.ok ? `ok ${(x.ms / 1000).toFixed(1)}s $${(x.cost ?? 0).toFixed(5)} in${x.in}/out${x.out}${x.reasoning ? `/r${x.reasoning}` : ''} ${x.answer}` : `FAIL ${x?.error ?? x?.answer ?? ''}`);
for (const r of rows) console.log(`${r.model.padEnd(34)} vote: ${f(r.vote).padEnd(66)} step: ${f(r.step)}`);
const total = rows.reduce((a, r) => a + (r.vote?.cost ?? 0) + (r.step?.cost ?? 0), 0);
console.log(`total cost (incl. cached) $${total.toFixed(4)}`);
fs.writeFileSync(path.join(HERE, 'panel-smoke.json'), JSON.stringify({ created_at: new Date().toISOString(), shop: SHOP, rows }, null, 2) + '\n');
