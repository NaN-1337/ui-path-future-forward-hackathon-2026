// Exit: 0 waiting/done, 1 error/rejected, 2 usage, 130 SIGINT, 143 SIGTERM.
import '../../lib/env.js';
import { runDir } from '../../lib/paths.js';
import { appendLog } from '../../lib/log.js';
import { advance } from './index.js';
import { acquireLock } from './lock.js';
const [runId, ...flags] = process.argv.slice(2);
if (!runId || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(runId) || flags.some((f) => !['--watch', '--offline'].includes(f))) {
  console.error('usage: run.js <run_id> [--watch] [--offline]'); process.exit(2);
}
const dir = runDir(runId);
let release;
try { release = acquireLock(dir); } catch (e) { console.error(e.message); process.exit(1); }
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.once(signal, () => { release(); process.exit(code); });
try {
  for (;;) {
    const r = await advance(dir, { offline: flags.includes('--offline'), lockHeld: true });
    console.log(JSON.stringify(r));
    if (r.state === 'stopped') process.exitCode = 1;
    if (!flags.includes('--watch') || r.state !== 'waiting') break;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
} catch (e) {
  appendLog(dir, { step: 'error', decision: 'error', level: 'error', input: {}, reason: e.message.slice(0, 500) });
  console.error(e.message); process.exitCode = 1;
} finally { release(); }
