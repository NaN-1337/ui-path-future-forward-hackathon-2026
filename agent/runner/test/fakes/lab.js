import fs from 'node:fs';
import path from 'node:path';
import { aa as stubAA, score as stubScore } from '../../../stubs/lab.js';
import { readJson, writeJson } from '../../../../lib/contracts.js';
export async function aa(dir, opts) {
  const r = await stubAA(dir, opts);
  const probability = readJson(dir, 'test-config.json', {}).aa ?? r.probability;
  return writeJson(dir, 'lab/aa.json', { ...r, probability });
}
export async function score(dir, args, opts) {
  const config = readJson(dir, 'test-config.json', {});
  if (config.crashLab) { fs.mkdirSync(path.join(dir, 'lab'), { recursive: true }); fs.writeFileSync(path.join(dir, `lab/${args.variantId}.json`), '{"partial":'); throw new Error('simulated mid-lab crash'); }
  const r = await stubScore(dir, args, opts);
  const result = writeJson(dir, `lab/${args.variantId}.json`, { ...r, ...(config.inconclusive ? { probability: 0.55, decision: 'revise' } : {}) });
  if (config.crashAfterScore) throw new Error('crashed after persisting score');
  return result;
}
