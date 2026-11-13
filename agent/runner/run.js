// node agent/runner/run.js <run_id> [--watch]   (--watch keeps polling approvals until done)
import '../../lib/env.js';
import { runDir } from '../../lib/paths.js';
import { appendLog } from '../../lib/log.js';
import { advance } from './index.js';

const [runId, ...flags] = process.argv.slice(2);
if (!runId) { console.error('usage: run.js <run_id> [--watch] [--offline]'); process.exit(2); }
const dir = runDir(runId);
const opts = { offline: flags.includes('--offline') };
for (;;) {
  let r;
  try { r = await advance(dir, opts); } catch (e) {
    appendLog(dir, { step: 'error', decision: 'error', level: 'error', reason: e.message.slice(0, 500) });
    console.error(e); process.exit(1);
  }
  console.log(JSON.stringify(r));
  if (!flags.includes('--watch') || r.state !== 'waiting') break;
  await new Promise((res) => setTimeout(res, 2000));
}
