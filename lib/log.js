// Append-only run log. Only the runner calls appendLog; stages receive it as opts.log.
import fs from 'node:fs';
import path from 'node:path';
import { validate } from './contracts.js';

export function appendLog(runDir, entry) {
  const e = { ts: new Date().toISOString(), level: 'info', ...entry };
  validate('log-entry', e);
  fs.mkdirSync(runDir, { recursive: true });
  fs.appendFileSync(path.join(runDir, 'log.jsonl'), JSON.stringify(e) + '\n');
  return e;
}
export function readLog(runDir) {
  const f = path.join(runDir, 'log.jsonl');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
