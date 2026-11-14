// DEV stage: the ranked improvement ideas of a real finished run (29 patterns with evidence crops), plus the shop's history.
import path from 'node:path';
import { readJson, writeJson, now } from '../../../lib/contracts.js';
import { summarizeHistory } from '../../../lib/history.js';
import { shopForBrief } from '../../../lib/shops.js';
import { tplDir, readTpl, templateFor, copyInto, sleep } from './_kit.js';

const HISTORY_KEYS = ['key', 'times_proposed', 'times_tested', 'best_probability', 'last_decision', 'live_rate_lift', 'outcome', 'last_run', 'note'];
export async function run(runDir, opts = {}) {
  const brief = readJson(runDir, 'brief.json');
  const id = templateFor(brief);
  const t = JSON.parse(JSON.stringify(readTpl('patterns.json', id)));
  await sleep(800);
  let hist = {};
  try { hist = summarizeHistory(shopForBrief(brief).id, { excludeRunId: brief.run_id }); } catch { /* no ledger yet */ }
  const patterns = t.patterns.map((p) => {
    for (const e of p.evidence || []) if (e.crop) copyInto(path.join(tplDir(id), e.crop), runDir, e.crop);
    const h = hist[`${p.type}@${p.page}`];
    const history = h && Object.fromEntries(HISTORY_KEYS.filter((k) => k in h).map((k) => [k, h[k]]));
    return { ...p, selected: false, ...(history && { history }) };
  });
  return writeJson(runDir, 'patterns.json', { ...t, generated_at: now(), model: 'dev-fixture', patterns });
}
