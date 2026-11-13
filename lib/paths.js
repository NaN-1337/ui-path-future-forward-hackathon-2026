import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.js';

export const RUNS_DIR = process.env.RUNS_DIR || path.join(ROOT, 'runs');
export const CACHE_DIR = process.env.CACHE_DIR || path.join(ROOT, '.cache');
export const runDir = (runId) => path.join(RUNS_DIR, runId);
export const ensureDir = (d) => (fs.mkdirSync(d, { recursive: true }), d);
export const rel = (runDirPath, abs) => path.relative(runDirPath, abs).split(path.sep).join('/');
export const listRuns = () => (fs.existsSync(RUNS_DIR) ? fs.readdirSync(RUNS_DIR).filter((d) => fs.existsSync(path.join(RUNS_DIR, d, 'brief.json'))) : []);
