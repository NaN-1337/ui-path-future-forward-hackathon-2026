// STUB used when STAGES=stub (fake e2e). The real module lives in agent/patterns/index.js.
import fs from 'node:fs';
import path from 'node:path';
import { writeJson, now } from '../../lib/contracts.js';
import { STUB_PNG } from './stub-png.js';

const SAMPLE = [
  ['banner', 'home', 'Free shipping threshold bar', 'Top bar stating the free-shipping threshold from facts.json', 1, 3, false],
  ['benefits', 'product', 'Benefit icons under price', 'Row of delivery/returns/payment benefits under the price', 1, 3, false],
  ['proof', 'product', 'Review stars near title', 'Star rating and review count near product title', 2, 2, true],
  ['offer_framing', 'cart', 'Distance to free shipping in cart', 'Progress bar: X left to free shipping', 2, 2, false],
];
export async function run(runDir, opts = {}) {
  fs.mkdirSync(path.join(runDir, 'patterns/evidence'), { recursive: true });
  const patterns = SAMPLE.map(([type, page, title, description, build_cost, visibility, needs_facts], i) => {
    const crop = `patterns/evidence/p${i + 1}.png`;
    fs.writeFileSync(path.join(runDir, crop), STUB_PNG);
    return { id: `p${i + 1}`, type, page, title, description, evidence: [{ site: 'site-1', page, crop }], frequency: 0.67, we_have: false, build_cost, visibility, score: 1 - i * 0.1, rank: i + 1, needs_facts, ...(needs_facts && { facts_note: 'Shop has no real reviews' }), selected: false };
  });
  return writeJson(runDir, 'patterns.json', { generated_at: now(), model: 'stub', self_audit: { present_types: ['carousel'] }, patterns });
}
