// STUB used when STAGES=stub (fake e2e). The real module lives in agent/builder/index.js. Simulates one failed attempt then success.
import { readJson, writeJson, now } from '../../lib/contracts.js';
import { SHOP_URL } from '../../lib/env.js';

export async function build(runDir, { patternId, variantId, revision = 0, feedback = [] }, opts = {}) {
  const pattern = readJson(runDir, 'patterns.json').patterns.find((p) => p.id === patternId);
  if (!pattern) throw new Error(`unknown pattern ${patternId}`);
  const base = { variant_id: variantId, pattern_id: patternId, flag: variantId, revision, revise_feedback: feedback, preview_url: `${(process.env.PUBLIC_SHOP_URL || SHOP_URL).replace(/\/+$/, '')}/?variant=${variantId}`, updated_at: now() };
  if (pattern.needs_facts) {
    const checks = { build: null, smoke: null, visibility: null };
    return writeJson(runDir, `variants/${variantId}.json`, { ...base, status: 'blocked_needs_facts', attempts: [], checks, failure_reason: pattern.facts_note || 'needs facts the shop cannot back', preview_url: null });
  }
  const ok = { pass: true, detail: 'stub' };
  const attempts = [
    { n: 1, started_at: now(), checks: { build: ok, smoke: { pass: false, detail: 'stub: add-to-cart button hidden by banner' }, visibility: null }, error: 'smoke failed' },
    { n: 2, started_at: now(), checks: { build: ok, smoke: ok, visibility: ok } },
  ];
  return writeJson(runDir, `variants/${variantId}.json`, { ...base, status: 'verified', attempts, checks: attempts[1].checks, failure_reason: null });
}
