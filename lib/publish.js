// Publishes verified variant code to GitHub: branch variants/<run_id>, one commit per build/revision.
// Enabled with PUBLISH_VARIANTS=1 (deployed system). Never throws: returns { ok, url, commit, error }.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from './env.js';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }).trim();
export function repoWebUrl() {
  try {
    const u = git(ROOT, 'remote', 'get-url', 'origin');
    const m = u.match(/github\.com[:/](.+?)(\.git)?$/);
    return m ? `https://github.com/${m[1]}` : null;
  } catch { return null; }
}
const queue = [];
let busy = false;
/** Serialised so parallel builds don't race on one worktree. */
export function publishVariant(opts) {
  return new Promise((resolve) => { queue.push({ opts, resolve }); drain(); });
}
async function drain() {
  if (busy) return;
  busy = true;
  while (queue.length) { const { opts, resolve } = queue.shift(); resolve(publishNow(opts)); }
  busy = false;
}
function publishNow({ runId, variantId, revision = 0, srcDir, title = '' }) {
  if (process.env.PUBLISH_VARIANTS !== '1') return { ok: false, skipped: true };
  const web = repoWebUrl();
  const branch = `variants/${runId}`;
  const wt = path.join(ROOT, '.publish', runId);
  // Mirror the variant where it lives in the repo (shop/variants/... or shops/<id>/variants/...).
  const relDir = path.relative(ROOT, path.dirname(srcDir)).split(path.sep).join('/');
  try {
    if (!fs.existsSync(path.join(wt, '.git'))) {
      fs.mkdirSync(path.dirname(wt), { recursive: true });
      git(ROOT, 'fetch', '-q', 'origin', 'main');
      let base = 'origin/main';
      try { git(ROOT, 'fetch', '-q', 'origin', branch); base = `origin/${branch}`; } catch {}
      git(ROOT, 'worktree', 'add', '-q', '-B', branch, wt, base);
    }
    const dest = path.join(wt, relDir, variantId);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.cpSync(srcDir, dest, { recursive: true });
    git(wt, 'add', '-f', '--', path.join(relDir, variantId));
    let commit = git(wt, 'rev-parse', 'HEAD');
    if (git(wt, 'status', '--porcelain', '--', path.join(relDir, variantId))) {
      git(wt, '-c', 'user.name=Splitpath agent', '-c', 'user.email=agent@splitpath.invalid', 'commit', '-q', '-m',
        `variant ${variantId} r${revision}${title ? ` — ${title}` : ''}\n\nBuilt and verified by the Splitpath builder for run ${runId}.`);
      commit = git(wt, 'rev-parse', 'HEAD');
    }
    git(wt, 'push', '-q', '-u', 'origin', branch);
    return { ok: true, branch, commit, url: web ? `${web}/tree/${branch}/${relDir}/${variantId}` : null, commit_url: web ? `${web}/commit/${commit}` : null };
  } catch (e) {
    return { ok: false, error: String(e.stderr || e.message).slice(0, 300) };
  }
}
