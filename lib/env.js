// Loads .env (if present) and the local Chromium library path. Import first: `import '../../lib/env.js'`.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// In a git worktree, fall back to the main checkout's .env (it is gitignored, so worktrees lack it).
function mainCheckoutEnv() {
  try {
    const g = fs.readFileSync(path.join(ROOT, '.git'), 'utf8').match(/gitdir:\s*(.+)/);
    return g ? path.join(path.resolve(ROOT, g[1].trim()), '..', '..', '..', '.env') : null;
  } catch { return null; }
}
const envFile = [process.env.ENV_FILE, path.join(ROOT, '.env'), mainCheckoutEnv()].find((f) => f && fs.existsSync(f));
if (envFile) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
// Chromium system libs unpacked without sudo (see DECISIONS.md).
const libs = path.join(os.homedir(), '.local/chromelibs/usr/lib/x86_64-linux-gnu');
if (fs.existsSync(libs) && !(process.env.LD_LIBRARY_PATH || '').includes(libs)) {
  process.env.LD_LIBRARY_PATH = [libs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
}
export const SHOP_URL = process.env.SHOP_URL || 'http://localhost:3000';
export const CONSOLE_URL = process.env.CONSOLE_URL || 'http://localhost:3100';
export const PUBLIC_SHOP_URL = process.env.PUBLIC_SHOP_URL || SHOP_URL;
