// Scheduled runs, inside the console server process. Every minute (and once right at start-up) it looks at every
// shop whose schedule is on and whose next due time has passed:
//   - the shop still has an unfinished run (running, waiting for you, paused or failed): nothing starts; a "skipped"
//     entry says why;
//   - otherwise it starts one run from the shop's saved settings, with brief.trigger = "scheduled".
// Pre-checks before a start, in order (shop-profiles.js preCheck): the schedule is paused; the shop is busy (an
// unfinished run or a live test); cool-down after a winner was made permanent; the monthly AI budget. A failed check
// records "skipped" with its plain reason. After 3 scheduled runs in a row that failed, hit the spending limit or found
// nothing new, the schedule pauses until the owner resumes it. While any run with brief.options.guards goes, the tick
// also watches its LLM spend and stops it (stopRun, by "scheduler") past max_spend_usd.
// Autopilot (brief.options.autopilot, scheduled runs only): autopilotTick() looks at every scheduled run waiting at a
// gate and, when that gate's rule passes (console/lib/autopilot.js), writes the approval on the owner's behalf with
// by "auto-rule" (run-state.js saveApproval), exactly as the owner's panel would. A failed check leaves the gate to the
// owner and records why (runs/<id>/autopilot.json). The winner is automatic only with auto_adopt_winner.
// Either way the next due time moves to the first one after now, so a console that was down for days runs once on
// start-up, never a catch-up storm. Starting runs never approves anything; approvals of a scheduled run come only from
// autopilotTick (console/lib/autopilot.js rules, the owner's standing rule), written via saveApproval as by "auto-rule".
// SCHEDULER=off: no timer. SCHEDULER=manual (tests): no timer; POST /api/scheduler/tick { now } drives it with a fake clock.
import { listShops } from '../../lib/shops.js';
import fs from 'node:fs';
import path from 'node:path';
import { runDir } from '../../lib/paths.js';
import { listAllRuns, stopRun, fetchShopResults, readExperiment, saveApproval, getRunState } from './run-state.js';
import { decideCompetitors, decidePatterns, decideGolive, decideWinner, readRunAutopilot, writeRunAutopilot } from './autopilot.js';
import { listProfiles, recordTrigger, startShopRun, resolveShop, preCheck, pauseReason, pauseSchedule, shopIdOfRun } from './shop-profiles.js';
import { nextRunAt, normalizeSchedule } from '../public/js/schedule.js';

export const schedulerMode = () => {
  const v = String(process.env.SCHEDULER || 'on').toLowerCase();
  return ['off', 'manual'].includes(v) ? v : 'on';
};

/**
 * One scheduler. Everything it touches is injectable for tests: the clock, the run list, how a run starts.
 * tick(at) handles every due shop once and returns what it did: [{ shop_id, outcome, run_id?, reason?, due, next_at }].
 */
export function createScheduler({
  now = () => new Date(),
  profiles = listProfiles,
  runs = listAllRuns,
  registry = listShops,
  start = (id, ctx) => startShopRun(id, { trigger: 'scheduled', ...ctx }),
  record = recordTrigger,
  stop = (runId, o) => stopRun(runId, o),
  results = fetchShopResults,
  experiment = readExperiment,
  approve = (runId, gate, body, rule) => saveApproval(runId, gate, body, { rule }),
  runState = (runId) => getRunState(runId, { withFiles: false, fresh: true }),
  log = (msg) => console.log(`[scheduler] ${msg}`),
} = {}) {
  let timer = null;
  let ticking = false;
  const stopping = new Set(); // runs being stopped right now (stopRun takes a few seconds)

  /** Spending limit: stop every unfinished run whose brief carries guards and whose LLM spend passed max_spend_usd. */
  function watchSpend(all, reg) {
    const out = [];
    for (const r of all) {
      const cap = r.brief?.options?.guards?.max_spend_usd;
      if (!(cap > 0) || !['running', 'waiting', 'paused'].includes(r.status) || !(r.cost > cap) || stopping.has(r.run_id)) continue;
      if (fs.existsSync(path.join(runDir(r.run_id), 'stop.json'))) continue;
      stopping.add(r.run_id);
      const reason = `spending limit $${cap.toFixed(2)} reached ($${r.cost.toFixed(2)} spent)`;
      Promise.resolve()
        .then(() => stop(r.run_id, { by: 'scheduler', reason }))
        .catch((err) => log(`${r.run_id}: could not stop (${err.message})`));
      const shopId = shopIdOfRun(r, reg);
      try {
        record(shopId, { at: new Date().toISOString(), due: null, outcome: 'stopped', run_id: r.run_id, reason: `Stopped run ${r.run_id}: ${reason}.` }, undefined);
      } catch {
        // a shop without a profile: the run's own log still says why
      }
      log(`${r.run_id}: stopped, ${reason}`);
      out.push({ shop_id: shopId, outcome: 'stopped', run_id: r.run_id, reason });
    }
    return out;
  }

  function tick(at = now()) {
    if (ticking) return [];
    ticking = true;
    const done = [];
    try {
      const reg = registry();
      let all = runs();
      done.push(...watchSpend(all, reg));
      const due = profiles().filter((p) => p.schedule && p.schedule.every && p.schedule.every !== 'off' && !p.schedule.paused);
      for (const p of due) {
        let s;
        try {
          s = { ...normalizeSchedule(p.schedule, at), ...(p.schedule.anchor ? { anchor: p.schedule.anchor } : {}) };
        } catch (err) {
          log(`${p.id}: schedule ignored (${err.message})`);
          continue;
        }
        // Auto-pause: too many scheduled runs in a row that failed, hit the spending limit or found nothing new.
        const pause = pauseReason(p.id, all, { resumedAfter: p.schedule.resumed_after, registry: reg });
        if (pause) {
          pauseSchedule(p.id, { reason: pause.reason, runs: pause.runs, now: at });
          record(p.id, { at: at.toISOString(), due: null, outcome: 'paused', reason: `Schedule paused: ${pause.reason}. Resume it on this page.` }, p.schedule.next_at);
          log(`${p.id}: paused (${pause.reason})`);
          done.push({ shop_id: p.id, outcome: 'paused', reason: pause.reason });
          continue;
        }
        const next = p.schedule.next_at ? new Date(p.schedule.next_at) : null;
        if (!next || Number.isNaN(next.getTime())) {
          // No due time yet (an old file): set one, never start straight away.
          const n = nextRunAt(s, at);
          record(p.id, { at: at.toISOString(), due: null, outcome: 'planned', reason: 'Schedule picked up; first run planned.' }, n);
          continue;
        }
        if (at < next) continue;
        const nextAt = nextRunAt(s, at);
        const entry = { at: at.toISOString(), due: next.toISOString(), late_min: Math.max(0, Math.round((at - next) / 60000)) };
        const shop = resolveShop(p.id, { registry: reg, runs: all });
        const block = shop ? preCheck(shop, all, { now: at, registry: reg }) : { check: 'unknown', reason: 'This shop is no longer known.' };
        if (block) {
          Object.assign(entry, { outcome: 'skipped', check: block.check, reason: block.reason, ...(block.run_id ? { blocking_run: block.run_id } : {}) });
        } else {
          try {
            const r = start(p.id, { registry: reg, runs: all });
            Object.assign(entry, { outcome: 'started', run_id: r.run_id });
            all = runs(); // the new run counts from now on
          } catch (err) {
            Object.assign(entry, { outcome: 'failed', reason: `Could not start: ${err.message}` });
          }
        }
        record(p.id, entry, nextAt);
        log(`${p.id}: ${entry.outcome}${entry.run_id ? ` ${entry.run_id}` : ''}${entry.reason ? ` (${entry.reason})` : ''}; next ${nextAt ? nextAt.toISOString() : 'none'}`);
        done.push({ shop_id: p.id, ...entry, next_at: nextAt ? nextAt.toISOString() : null });
      }
    } finally {
      ticking = false;
    }
    return done;
  }

  /** Autopilot: approve each waiting gate of a scheduled run whose rule passes; otherwise note why it waits for the owner. */
  async function autopilotTick(at = now()) {
    const out = [];
    let all;
    try {
      all = runs();
    } catch {
      return out;
    }
    const reg = registry();
    for (const r of all) {
      const gate = r.pendingGate;
      if (!gate || r.status !== 'waiting' || r.brief?.trigger !== 'scheduled' || !r.brief?.options?.autopilot?.enabled) continue;
      try {
        const file = readRunAutopilot(r.run_id);
        if (file.took_over) continue;
        const st = runState(r.run_id);
        if (!st || st.pendingGate !== gate) continue;
        const rule = st.autopilot.rule;
        let d;
        if (gate === 'competitors') d = decideCompetitors(st, rule);
        else if (gate === 'patterns') d = decidePatterns(st, rule);
        else if (gate === 'golive') d = decideGolive(st, rule);
        else {
          const exp = experiment(r.run_id);
          if (exp?.run_id !== r.run_id) continue;
          const res = await results(r.run_id);
          const arms = (res?.arms || []).map((a) => ({ ...a, paused: Boolean(exp.arms?.find((e) => e.variant_id === a.variant_id)?.paused) }));
          d = decideWinner(st, rule, { arms, status: exp.status, now: at });
        }
        if (!d.ok) {
          if (file.waiting?.gate !== gate || file.waiting?.reason !== d.reason) writeRunAutopilot(r.run_id, { waiting: { gate, reason: d.reason, at: at.toISOString(), keep_running: Boolean(d.keep_running) } });
          continue;
        }
        approve(r.run_id, gate, d.body, { set_by: gate === 'winner' ? rule.winner_set_by || rule.set_by : rule.set_by, set_at: gate === 'winner' ? rule.winner_set_at || rule.set_at : rule.set_at, evidence: d.evidence });
        writeRunAutopilot(r.run_id, { waiting: null, last: { gate, at: at.toISOString() } });
        const shopId = shopIdOfRun(r, reg);
        if (gate === 'golive' || gate === 'winner') {
          try {
            record(shopId, { at: at.toISOString(), due: null, outcome: d.end ? 'ended' : gate === 'winner' ? 'adopted' : 'live', run_id: r.run_id, reason: d.body.comment }, undefined);
          } catch {
            // no profile: the run's own log and approvals.json still say it
          }
        }
        log(`${r.run_id}: ${gate} approved by autopilot (${d.body.comment})`);
        out.push({ shop_id: shopId, outcome: d.end ? 'ended' : gate === 'winner' ? 'adopted' : 'approved', gate, run_id: r.run_id, items: d.body.items, reason: d.body.comment });
      } catch (err) {
        log(`${r.run_id}: autopilot check failed (${err.message})`);
      }
    }
    return out;
  }

  return {
    tick,
    autopilotTick,
    /** Tick now (a console that was down at a due time runs it once), then every `everyMs`. */
    start(everyMs = 60000) {
      if (timer) return;
      try {
        tick();
      } catch (err) {
        log(`tick failed: ${err.message}`);
      }
      autopilotTick().catch(() => {});
      timer = setInterval(() => {
        try {
          tick();
        } catch (err) {
          log(`tick failed: ${err.message}`);
        }
        autopilotTick().catch((err) => log(`autopilot failed: ${err.message}`));
      }, everyMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    get running() {
      return Boolean(timer);
    },
  };
}
