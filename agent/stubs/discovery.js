// STUB used when STAGES=stub (fake e2e). The real module lives in agent/discovery/index.js. Writes valid sample files only.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson, now } from '../../lib/contracts.js';
import { STUB_PNG } from './stub-png.js';

export async function discover(runDir, opts = {}) {
  const brief = readJson(runDir, 'brief.json');
  const urls = brief.known_competitors.length ? brief.known_competitors : ['https://example-shop-a.test', 'https://example-shop-b.test', 'https://example-shop-c.test'];
  const sites = urls.slice(0, 5).map((url, i) => ({ id: `site-${i + 1}`, url, name: new URL(url).hostname, reason: 'stub: provided by user', kind: 'competitor', approved: null, capture_status: 'pending' }));
  return writeJson(runDir, 'competitors.json', { generated_at: now(), source: 'stub', sites });
}
export async function capture(runDir, opts = {}) {
  const comps = readJson(runDir, 'competitors.json');
  const approved = readJson(runDir, 'approvals.json').competitors?.items ?? [];
  const sites = [{ id: 'self', url: readJson(runDir, 'brief.json').shop_url }, ...comps.sites.filter((s) => approved.includes(s.id))];
  for (const s of sites) for (const page of ['home', 'category', 'product', 'cart']) {
    const png = path.join(runDir, 'captures', s.id, `${page}.png`);
    fs.mkdirSync(path.dirname(png), { recursive: true });
    fs.writeFileSync(png, STUB_PNG);
    writeJson(runDir, `captures/${s.id}/${page}.json`, { site: s.id, page, url: s.url, captured_at: now(), method: 'stub', status: 'ok', screenshot: `captures/${s.id}/${page}.png`, title: s.id });
  }
  return { sites: sites.map((s) => s.id) };
}
