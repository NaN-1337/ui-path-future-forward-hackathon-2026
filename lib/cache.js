// Disk cache for every scrape and LLM call, keyed by a hash of the input.
// In offline mode (OFFLINE=1 or opts.offline) a miss throws instead of calling the network.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CACHE_DIR } from './paths.js';

export const hashKey = (input) => crypto.createHash('sha256').update(typeof input === 'string' ? input : JSON.stringify(input)).digest('hex').slice(0, 32);
export const isOffline = (opts) => Boolean(opts?.offline) || process.env.OFFLINE === '1';

export class OfflineMiss extends Error {}

/**
 * cached('openrouter', input, () => fetchSomething(), { offline }) -> value
 * Values are JSON. Binary payloads: store base64 or write files yourself under cacheDir(namespace).
 */
export async function cached(namespace, input, fn, opts = {}) {
  const key = hashKey(input);
  const dir = path.join(CACHE_DIR, namespace);
  const file = path.join(dir, `${key}.json`);
  if (fs.existsSync(file) && !opts.refresh) return JSON.parse(fs.readFileSync(file, 'utf8')).value;
  if (isOffline(opts)) throw new OfflineMiss(`offline cache miss: ${namespace}/${key}`);
  const value = await fn();
  if (opts.shouldCache && !opts.shouldCache(value)) return value; // e.g. empty or unparseable LLM replies
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ key, namespace, created_at: new Date().toISOString(), value }));
  return value;
}
export const cacheDir = (namespace) => {
  const d = path.join(CACHE_DIR, namespace);
  fs.mkdirSync(d, { recursive: true });
  return d;
};
