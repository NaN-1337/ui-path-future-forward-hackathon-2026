// node agent/lab/cli.js <run_id> aa
// node agent/lab/cli.js <run_id> score <variant_id> [revision]
// Options: --model <id> (single-model panel)  --personas <n>  --browse <sessions>  --offline  --shop-url <url>
import '../../lib/env.js';
import { runDir } from '../../lib/paths.js';
import { aa, score } from './index.js';

const [runId, cmd, ...rest] = process.argv.slice(2);
const WITH_VALUE = ['--model', '--personas', '--shop-url', '--browse'];
const flag = (n) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
const pos = rest.filter((a, i) => !a.startsWith('--') && !WITH_VALUE.includes(rest[i - 1]));
if (!runId || !['aa', 'score'].includes(cmd) || (cmd === 'score' && !pos[0])) {
  console.error('usage: cli.js <run_id> aa | score <variant_id> [revision]  [--model m] [--personas n] [--browse n] [--offline] [--shop-url u]');
  process.exit(2);
}
const opts = { offline: rest.includes('--offline'), model: flag('--model'), personaCount: flag('--personas') ? Number(flag('--personas')) : undefined, browseSessions: flag('--browse') !== undefined ? Number(flag('--browse')) : undefined, shopUrl: flag('--shop-url') };
const r = cmd === 'aa' ? await aa(runDir(runId), opts) : await score(runDir(runId), { variantId: pos[0], revision: pos[1] !== undefined ? Number(pos[1]) : undefined }, opts);
const { history, ...shown } = r;
console.log(JSON.stringify({ ...shown, history_len: history?.length ?? 0 }, null, 2));
