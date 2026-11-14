// DEV stage: lab scores without personas or a model. Same deterministic scores as agent/stubs/lab.js, plus the
// screenshots and vote file of a real lab run, so the lab tab has pictures and the votes link opens.
import path from 'node:path';
import { readJson, writeJson, now } from '../../../lib/contracts.js';
import { decide, THRESHOLDS } from '../../../agent/stubs/lab.js';
import { tplDir, copyInto, sleep } from './_kit.js';

const T = tplDir();
const result = (variantId, revision, kind, probability, page, extra = {}) => ({ variant_id: variantId, revision, kind, page, probability, persona_count: 20, invalid_votes: 0, mean_diff: Number(((probability - 0.5) / 5).toFixed(3)), std_error: 0.03, picks: { variant: Math.round(probability * 20), control: 20 - Math.round(probability * 20), neither: 0 }, top_reasons: { for: ['Dev stand-in: the extra block makes delivery terms clearer (9 shoppers)', 'Dev stand-in: easy to spot above the fold (5 shoppers)'], against: ['Dev stand-in: pushes the products lower on the page (4 shoppers)', 'Dev stand-in: wording is generic (2 shoppers)'] }, decision: kind === 'aa' ? 'ask' : decide(probability), thresholds: THRESHOLDS, model: 'dev-fixture', cost_usd: 0, created_at: now(), ...extra });

export async function aa(runDir) {
  await sleep(500);
  copyInto(path.join(T, 'lab/shots/control-home.jpg'), runDir, 'lab/shots/control-home.jpg');
  copyInto(path.join(T, 'lab/shots/control-home-aa.jpg'), runDir, 'lab/shots/control-home-aa.jpg');
  copyInto(path.join(T, 'lab/votes/aa-r0.jsonl'), runDir, 'lab/votes/aa-r0.jsonl');
  return writeJson(runDir, 'lab/aa.json', result('control', 0, 'aa', 0.51, 'home', { votes_file: 'lab/votes/aa-r0.jsonl' }));
}
export async function score(runDir, { variantId, revision = 0 }) {
  await sleep(700);
  const v = readJson(runDir, `variants/${variantId}.json`);
  const pattern = readJson(runDir, 'patterns.json').patterns.find((p) => p.id === v.pattern_id);
  const n = Number(variantId.replace(/\D/g, '')) || 1;
  const p = Math.min(0.97, [0.86, 0.55, 0.12, 0.6][(n - 1) % 4] + revision * 0.3);
  const tpage = pattern.page === 'home' ? 'home' : 'product';
  const control = `lab/shots/control-${tpage}.jpg`, variant = `lab/shots/${variantId}-r${revision}-${tpage}.jpg`, votes = `lab/votes/${variantId}-r${revision}.jsonl`;
  copyInto(path.join(T, control), runDir, control);
  copyInto(path.join(T, tpage === 'home' ? 'lab/shots/v-p1-benefits-r0-home.jpg' : 'lab/shots/v-p2-benefits-r0-product.jpg'), runDir, variant);
  copyInto(path.join(T, tpage === 'home' ? 'lab/votes/v-p1-benefits-r0.jsonl' : 'lab/votes/v-p2-benefits-r0.jsonl'), runDir, votes);
  const prev = readJson(runDir, `lab/${variantId}.json`, null);
  const r = result(variantId, revision, 'ab', p, pattern.page, { shots: { control, variant }, votes_file: votes });
  if (prev) r.history = [...(prev.history ?? []), { ...prev, history: undefined }];
  return writeJson(runDir, `lab/${variantId}.json`, r);
}
