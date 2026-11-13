import { capture as stubCapture, discover } from '../../../stubs/discovery.js';
import { readJson, writeJson } from '../../../../lib/contracts.js';
export { discover };
export async function capture(dir, opts) {
  const result = await stubCapture(dir, opts);
  const blocked = readJson(dir, 'test-config.json', {}).blocked ?? [];
  for (const site of blocked) for (const page of ['home', 'category', 'product', 'cart']) {
    const rel = `captures/${site}/${page}.json`;
    writeJson(dir, rel, { ...readJson(dir, rel), status: 'blocked' });
  }
  return result;
}
