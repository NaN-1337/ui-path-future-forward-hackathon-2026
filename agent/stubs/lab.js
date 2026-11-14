// STUB used when STAGES=stub (fake e2e). The real module lives in agent/lab/index.js. Deterministic fake scores.
import { readJson, writeJson, now } from '../../lib/contracts.js';

export const THRESHOLDS = { promote: Number(process.env.LAB_PROMOTE ?? 0.8), drop: Number(process.env.LAB_DROP ?? 0.2) };
export const decide = (p) => (p >= THRESHOLDS.promote ? 'promote' : p <= THRESHOLDS.drop ? 'drop' : 'revise');

function result(variantId, revision, kind, probability, page) {
  return { variant_id: variantId, revision, kind, page, probability, persona_count: 20, invalid_votes: 0, mean_diff: (probability - 0.5) / 5, std_error: 0.03, picks: { variant: 10, control: 8, neither: 2 }, top_reasons: { for: ['stub reason for'], against: ['stub reason against'] }, decision: kind === 'aa' ? 'ask' : decide(probability), thresholds: THRESHOLDS, model: 'stub', cost_usd: 0, created_at: now() };
}
export async function aa(runDir, opts = {}) {
  return writeJson(runDir, 'lab/aa.json', result('control', 0, 'aa', 0.51, 'home'));
}
export async function score(runDir, { variantId, revision = 0 }, opts = {}) {
  const v = readJson(runDir, `variants/${variantId}.json`);
  const pattern = readJson(runDir, 'patterns.json').patterns.find((p) => p.id === v.pattern_id);
  const n = Number(variantId.replace(/\D/g, '')) || 1;
  const p = [0.86, 0.55, 0.12, 0.6][(n - 1) % 4] + revision * 0.3;
  const prev = readJson(runDir, `lab/${variantId}.json`, null);
  const r = result(variantId, revision, 'ab', Math.min(0.97, p), pattern.page);
  if (prev) r.history = [...(prev.history ?? []), { ...prev, history: undefined }];
  return writeJson(runDir, `lab/${variantId}.json`, r);
}

/** Stub of the per-run shopper panel (real one: agent/lab/index.js preparePersonas). */
export async function preparePersonas(runDir) {
  return { status: 'reused', summary: 'Reused the stub shopper panel (fake run).', personas: Array.from({ length: 20 }, (_, i) => ({ id: `p${i + 1}` })), ref: { shop_id: 'stub', file: null }, cost_usd: 0 };
}
