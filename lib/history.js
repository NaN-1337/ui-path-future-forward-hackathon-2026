// The shop's history book: one JSONL ledger per shop across all runs (contracts/README.md "History book").
// Written only by the runner; read by patterns (ranking) and the console (History page).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from './env.js';
import { validate } from './contracts.js';
import { RUNS_DIR } from './paths.js';

// Next to runs/ by default, so a test with a temp RUNS_DIR never touches the real ledger.
export const HISTORY_DIR = process.env.HISTORY_DIR || path.join(path.dirname(RUNS_DIR), 'history');
export const historyFile = (shopId) => path.join(HISTORY_DIR, `${shopId}.jsonl`);
export const patternKey = (p) => `${p.type}@${p.page}`;

export function appendHistory(shopId, event) {
  const e = { ts: new Date().toISOString(), shop_id: shopId, ...event };
  validate('history-event', e);
  fs.mkdirSync(HISTORY_DIR, { recursive: true });
  fs.appendFileSync(historyFile(shopId), JSON.stringify(e) + '\n');
  return e;
}
export function readHistory(shopId) {
  const f = historyFile(shopId);
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/**
 * Fold the ledger per pattern_key. Runs other than `excludeRunId` only (a run never learns from itself).
 * outcome: adopted > won_live > lost_live > inconclusive > dropped > proposed_only > new
 */
export function summarizeHistory(shopId, { excludeRunId } = {}) {
  const events = readHistory(shopId).filter((e) => e.run_id !== excludeRunId);
  const by = {};
  const get = (k) => (by[k] ||= { key: k, times_proposed: 0, times_tested: 0, best_probability: null, last_decision: null, live_rate_lift: null, outcome: 'proposed_only', last_run: null, runs: new Set(), titles: new Set(), _won: false, _lost: false, _adopted: false, _dropped: 0, _inconclusive: 0 });
  const variantKey = {}; // run:variant -> pattern_key
  const liveArms = {}; // run -> Set(variant ids that actually went live)
  for (const e of events) {
    if (e.event === 'patterns_proposed') for (const p of e.data?.patterns || []) { const h = get(p.key); h.times_proposed++; h.runs.add(e.run_id); h.last_run = e.run_id; if (p.title) h.titles.add(p.title); }
    if (e.pattern_key && e.variant_id) variantKey[`${e.run_id}:${e.variant_id}`] = e.pattern_key;
    if (e.event === 'lab_scored' && e.pattern_key) {
      const h = get(e.pattern_key); h.times_tested++; h.last_run = e.run_id;
      const p = e.data?.probability;
      if (typeof p === 'number') h.best_probability = Math.max(h.best_probability ?? 0, p);
      h.last_decision = e.data?.decision ?? h.last_decision;
      if (e.data?.decision === 'drop') h._dropped++;
      if (['revise', 'ask'].includes(e.data?.decision)) h._inconclusive++;
    }
    if (e.event === 'went_live') liveArms[e.run_id] = new Set((e.data?.arms || []).map((a) => a.variant_id));
    if (e.event === 'live_final') {
      const arms = e.data?.arms || [];
      const control = arms.find((a) => a.variant_id === 'control');
      for (const a of arms.filter((x) => x.variant_id !== 'control')) {
        const k = variantKey[`${e.run_id}:${a.variant_id}`];
        if (!k || !control || !a.visitors) continue;
        get(k).live_rate_lift = Number((a.rate - control.rate).toFixed(4));
      }
    }
    if (e.event === 'winner') {
      const w = e.data?.winner;
      for (const [rv, k] of Object.entries(variantKey)) {
        if (!rv.startsWith(`${e.run_id}:`)) continue;
        const vid = rv.slice(e.run_id.length + 1);
        if (vid === w) get(k)._won = true;
        else if (liveArms[e.run_id]?.has(vid)) get(k)._lost = true; // only arms that actually went live can lose live
      }
    }
    if (e.event === 'adopted' && e.pattern_key) get(e.pattern_key)._adopted = true;
    if (e.event === 'reverted' && e.pattern_key) get(e.pattern_key)._adopted = false;
  }
  for (const h of Object.values(by)) {
    // Live outcomes first; otherwise the LAST lab decision decides (an idea revised and then promoted is "promoted", not "inconclusive").
    const lab = h.last_decision;
    h.outcome = h._adopted ? 'adopted'
      : h._won ? 'won_live'
      : h._lost ? (h.live_rate_lift != null && h.live_rate_lift > 0 ? 'beat_control_not_picked' : 'lost_live')
      : lab === 'promote' ? 'promoted_not_live'
      : lab === 'drop' ? 'dropped'
      : ['revise', 'ask'].includes(lab) ? 'inconclusive'
      : 'proposed_only';
    const p = h.best_probability != null ? ` (best lab score ${h.best_probability.toFixed(2)})` : '';
    h.note = {
      adopted: 'Already part of the shop: adopted after winning a live test.',
      won_live: `Won a live test in run ${h.last_run} but was not adopted.`,
      lost_live: `Tested live in run ${h.last_run} and did not win${h.live_rate_lift != null ? ` (${(h.live_rate_lift * 100).toFixed(1)} pts vs control)` : ''}.`,
      inconclusive: `Tested ${h.times_tested}× without a clear result${p}; worth another try only with a different design.`,
      dropped: `Shoppers rejected it ${h._dropped}× in the lab${p}.`,
      proposed_only: `Suggested ${h.times_proposed}× before but never picked.`,
      promoted_not_live: `Shoppers preferred it in the lab${p}, but it was not sent live.`,
      beat_control_not_picked: `Beat the current shop live in run ${h.last_run} (+${((h.live_rate_lift || 0) * 100).toFixed(1)} pts) but another version was picked.`,
    }[h.outcome];
    h.runs = [...h.runs]; h.titles = [...h.titles];
    for (const k of ['_won', '_lost', '_adopted', '_dropped', '_inconclusive']) delete h[k];
  }
  return by;
}

/** Mirror history/<shop>.jsonl and the shop's adopted folder to branch `history` on GitHub (PUBLISH_VARIANTS=1). */
export function mirrorHistory(shopId, { adoptedDir, message } = {}) {
  if (process.env.PUBLISH_VARIANTS !== '1') return { ok: false, skipped: true };
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }).trim();
  const wt = path.join(ROOT, '.publish', '_history');
  try {
    if (!fs.existsSync(path.join(wt, '.git'))) {
      fs.mkdirSync(path.dirname(wt), { recursive: true });
      let base = null;
      try { git(ROOT, 'fetch', '-q', 'origin', 'history'); base = 'origin/history'; } catch {}
      // Detached: several checkouts of this repo (deploy, dev worktrees) can each mirror without fighting over the branch.
      if (base) git(ROOT, 'worktree', 'add', '-q', '--detach', wt, base);
      else { git(ROOT, 'worktree', 'add', '-q', '--detach', wt); git(wt, 'checkout', '-q', '--orphan', 'history-mirror'); git(wt, 'rm', '-rqf', '.'); }
    } else {
      // Start from the latest remote history so another checkout's pushes are kept.
      try { git(wt, 'fetch', '-q', 'origin', 'history'); git(wt, 'checkout', '-q', '--detach', 'FETCH_HEAD'); } catch {}
    }
    const dest = path.join(wt, shopId);
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(historyFile(shopId), path.join(dest, 'history.jsonl'));
    fs.rmSync(path.join(dest, 'adopted'), { recursive: true, force: true });
    if (adoptedDir && fs.existsSync(adoptedDir)) fs.cpSync(adoptedDir, path.join(dest, 'adopted'), { recursive: true });
    fs.writeFileSync(path.join(wt, 'README.md'), '# Shop history books\n\nOne folder per test shop: `history.jsonl` is the ledger of every run (patterns proposed, picked, built, lab scores, live results, winners), `adopted/` holds the variants that won and became part of the shop.\n');
    git(wt, 'add', '-A');
    if (git(wt, 'status', '--porcelain')) git(wt, '-c', 'user.name=Splitpath agent', '-c', 'user.email=agent@splitpath.invalid', 'commit', '-q', '-m', message || `history: ${shopId}`);
    git(wt, 'push', '-q', 'origin', 'HEAD:refs/heads/history');
    const web = git(ROOT, 'remote', 'get-url', 'origin').match(/github\.com[:/](.+?)(\.git)?$/)?.[1];
    return { ok: true, url: web ? `https://github.com/${web}/tree/history/${shopId}` : null };
  } catch (e) {
    return { ok: false, error: String(e.stderr || e.message).slice(0, 300) };
  }
}
