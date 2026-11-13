// Exit: 0 waiting/done, 1 error/rejected, 2 usage, 130 SIGINT, 143 SIGTERM.
import fs from 'node:fs';
import path from 'node:path';
import '../../lib/env.js';
import { runDir } from '../../lib/paths.js';
import { appendLog } from '../../lib/log.js';
import { shopForBrief, shopPaths } from '../../lib/shops.js';
import { acquireLock } from './lock.js';
const [runId, ...flags] = process.argv.slice(2);
if (!runId || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(runId) || flags.some((f) => !['--watch', '--offline'].includes(f))) {
  console.error('usage: run.js <run_id> [--watch] [--offline]'); process.exit(2);
}
const dir = runDir(runId);
// Point every stage at this run's shop (contracts/SHOP-PACKS.md) before the stages are imported.
// Pack shops always override; for Poteca, explicit env (tests) wins.
try {
  const brief = JSON.parse(fs.readFileSync(path.join(dir, 'brief.json'), 'utf8'));
  const shop = shopForBrief(brief);
  const p = shopPaths(shop);
  if (p.external) {
    // Analysis only: no facts we can vouch for, and nothing of ours (variants, live split) may be touched.
    const facts = path.join(dir, 'external-facts.json');
    if (!fs.existsSync(facts)) fs.writeFileSync(facts, '{}\n');
    Object.assign(process.env, { FACTS_FILE: facts, SHOP_VARIANTS_DIR: path.join(dir, 'external-variants'), EXPERIMENT_FILE: path.join(dir, 'external-experiment.json'), SHOP_EXTERNAL: '1' });
    delete process.env.SHOP_PACK;
  }
  const set = (k, v) => { if (!p.external && (p.pack || process.env[k] === undefined)) process.env[k] = v; };
  if (p.pack) process.env.SHOP_PACK = p.pack;
  set('FACTS_FILE', p.factsFile);
  set('SHOP_VARIANTS_DIR', p.variantsDir);
  set('EXPERIMENT_FILE', p.experimentFile);
  if (p.pack) { process.env.SHOP_URL = p.localUrl; process.env.LAB_SHOP_URL = p.localUrl; process.env.PUBLIC_SHOP_URL = p.publicUrl; }
} catch { /* no brief yet: advance() reports it */ }
const { advance } = await import('./index.js');
/** Wait until approvals.json (or the experiment file) changes, or 2s at most — approvals act instantly. */
function nextTick(runDirPath) {
  return new Promise((resolve) => {
    const watchers = [];
    const done = () => { clearTimeout(timer); for (const w of watchers) try { w.close(); } catch {} resolve(); };
    const timer = setTimeout(done, 2000);
    for (const f of [path.join(runDirPath), path.dirname(process.env.EXPERIMENT_FILE || path.join(runDirPath, 'x'))]) {
      try { watchers.push(fs.watch(f, (ev, name) => { if (!name || /approvals\.json$|experiment\.json$/.test(name)) setTimeout(done, 50); })); } catch {}
    }
  });
}
let release;
try { release = acquireLock(dir); } catch (e) { console.error(e.message); process.exit(1); }
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.once(signal, () => { release(); process.exit(code); });
try {
  for (;;) {
    const r = await advance(dir, { offline: flags.includes('--offline'), lockHeld: true });
    console.log(JSON.stringify(r));
    if (r.state === 'stopped') process.exitCode = 1;
    if (!flags.includes('--watch') || r.state !== 'waiting') break;
    await nextTick(dir);
  }
} catch (e) {
  appendLog(dir, { step: 'error', decision: 'error', level: 'error', input: {}, reason: e.message.slice(0, 500) });
  console.error(e.message); process.exitCode = 1;
} finally { release(); }
