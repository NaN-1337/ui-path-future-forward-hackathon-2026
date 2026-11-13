// node scripts/validate-run.js <run_id> — validates every contract file in the run.
import fs from 'node:fs';
import path from 'node:path';
import '../lib/env.js';
import { runDir } from '../lib/paths.js';
import { schemaFor, validate } from '../lib/contracts.js';
const dir = runDir(process.argv[2]);
let bad = 0, n = 0;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
  const f = path.join(d, e.name);
  if (e.isDirectory()) return walk(f);
  const relp = path.relative(dir, f).split(path.sep).join('/');
  if (relp === 'log.jsonl') { fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).forEach((l, i) => { n++; try { validate('log-entry', JSON.parse(l)); } catch (e) { bad++; console.log(`log.jsonl:${i + 1} ${e.message}`); } }); return; }
  const s = schemaFor(relp);
  if (!s) return;
  n++;
  try { validate(s, JSON.parse(fs.readFileSync(f, 'utf8'))); } catch (e) { bad++; console.log(`${relp}: ${e.message}`); }
});
walk(dir);
console.log(`${n - bad}/${n} valid`);
process.exit(bad ? 1 : 0);
