// node scripts/new-run.js <run_id> <shop_url> [--competitors url,url] [--offline]
import '../lib/env.js';
import { runDir, ensureDir } from '../lib/paths.js';
import { writeJson, now } from '../lib/contracts.js';
const [runId, shopUrl, ...rest] = process.argv.slice(2);
const flag = (n) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
const dir = ensureDir(runDir(runId));
writeJson(dir, 'brief.json', {
  run_id: runId, shop_url: shopUrl, country: flag('--country') || 'RO', language: flag('--language') || 'ro',
  category: flag('--category') || 'running shoes', price_positioning: flag('--price') || 'mid',
  known_competitors: (flag('--competitors') || '').split(',').filter(Boolean),
  options: { persona_count: Number(flag('--personas') || 20), offline: rest.includes('--offline'), max_revise_rounds: 1 },
  created_at: now(),
});
console.log(dir);
