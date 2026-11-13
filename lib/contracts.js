// Schema validation and safe JSON IO for files under runs/<run_id>/.
import fs from 'node:fs';
import path from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { ROOT } from './env.js';

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const dir = path.join(ROOT, 'contracts');
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.schema.json'))) {
  ajv.addSchema(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), f.replace('.schema.json', ''));
}
/** Map a run-relative path to its schema name. */
export function schemaFor(relPath) {
  const p = relPath.split(path.sep).join('/');
  if (p === 'brief.json') return 'brief';
  if (p === 'competitors.json') return 'competitors';
  if (/^captures\/[^/]+\/[^/]+\.json$/.test(p)) return 'capture';
  if (p === 'patterns.json') return 'patterns';
  if (p === 'research.json') return 'research';
  if (/^variants\/[^/]+\.json$/.test(p)) return 'variant';
  if (/^lab\/[^/]+\.json$/.test(p)) return 'lab-result';
  if (p === 'approvals.json') return 'approvals';
  return null;
}
export function validate(name, obj) {
  const v = ajv.getSchema(name);
  if (!v) throw new Error(`unknown schema ${name}`);
  if (!v(obj)) {
    const msg = v.errors.map((e) => `${e.instancePath || '/'} ${e.message}`).join('; ');
    const err = new Error(`${name} invalid: ${msg}`);
    err.errors = v.errors;
    throw err;
  }
  return obj;
}
export function readJson(runDir, relPath, fallback) {
  const f = path.join(runDir, relPath);
  if (!fs.existsSync(f)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`missing ${relPath} in ${runDir}`);
  }
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}
/** Validate (when a schema applies) then write atomically. */
export function writeJson(runDir, relPath, obj) {
  const name = schemaFor(relPath);
  if (name) validate(name, obj);
  const f = path.join(runDir, relPath);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
  fs.renameSync(tmp, f);
  return obj;
}
export const exists = (runDir, relPath) => fs.existsSync(path.join(runDir, relPath));
export const now = () => new Date().toISOString();
