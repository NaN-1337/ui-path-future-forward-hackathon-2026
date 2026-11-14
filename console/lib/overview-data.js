// The Overview dashboard's server-side numbers: live tests (visitors so far and who leads), the next scheduled runs and
// AI spend. The rest of the Overview (needs your input, active agents, recent runs) comes from /api/runs.
import { listShops } from '../../lib/shops.js';
import { listAllRuns, fetchShopResults, getRunState } from './run-state.js';
import { listProfiles, resolveShop, busyReason } from './shop-profiles.js';
import { registryShopIdFor } from './shop-directory.js';

const DAY = 86400000;

/** Live tests running now: one per run whose Live test step is running, with visitors and the leading version. */
async function liveTests(runs, fetchResults, registry) {
  const live = runs.filter((r) => r.stages?.find((s) => s.key === 'live')?.state === 'running');
  return Promise.all(
    live.map(async (r) => {
      const res = await fetchResults(r.run_id).catch(() => null);
      const arms = (res?.arms || []).filter((a) => a && typeof a.variant_id === 'string');
      const visitors = arms.reduce((s, a) => s + (a.visitors || 0), 0);
      const lead = [...arms].filter((a) => a.visitors > 0).sort((a, b) => (b.rate || 0) - (a.rate || 0))[0] || null;
      let leaderName = null;
      if (lead) {
        if (lead.variant_id === 'control') leaderName = 'Current shop';
        else {
          const st = getRunState(r.run_id, { withFiles: false });
          leaderName = st?.phases?.[lead.variant_id]?.title || lead.variant_id;
        }
      }
      const shopId = registryShopIdFor(r.brief, registry);
      const control = arms.find((a) => a.variant_id === 'control');
      return {
        run_id: r.run_id,
        shop_url: r.brief.shop_url,
        // The shop's home page thumbnail (shops on this server only) and the current shop's own rate, for the leader bar.
        shop_id: shopId,
        thumb: shopId ? `/api/shops/${encodeURIComponent(shopId)}/thumb` : null,
        control: control ? { visitors: control.visitors || 0, rate: control.rate ?? null } : null,
        trigger: r.trigger,
        reachable: Boolean(res?.reachable ?? arms.length),
        visitors: arms.length ? visitors : null,
        arms: arms.length || r.golive?.arms || null,
        leader: lead ? { variant_id: lead.variant_id, name: leaderName, rate: lead.rate ?? null } : null,
      };
    }),
  );
}

/** Shops with a schedule on, soonest first, with whether the next one would be skipped right now. */
function nextScheduled(runs, registry) {
  return listProfiles()
    .filter((p) => p.schedule?.every && p.schedule.every !== 'off')
    .map((p) => {
      const s = resolveShop(p.id, { registry, runs });
      if (!s) return null;
      const busy = busyReason(p.id, runs, registry);
      return { shop_id: s.id, name: s.name, shop_url: s.shop_url, schedule_text: s.schedule_text, next_at: s.next_at, would_skip: busy?.reason || null };
    })
    .filter((x) => x && x.next_at)
    .sort((a, b) => String(a.next_at).localeCompare(String(b.next_at)));
}

/** Schedules the scheduler paused (3 bad scheduled runs in a row): they need the owner to resume them. */
function pausedSchedules(runs, registry) {
  return listProfiles()
    .filter((p) => p.schedule?.every && p.schedule.every !== 'off' && p.schedule.paused)
    .map((p) => {
      const s = resolveShop(p.id, { registry, runs });
      return s ? { shop_id: s.id, name: s.name, schedule_text: s.schedule_text, reason: p.schedule.paused.reason, at: p.schedule.paused.at } : null;
    })
    .filter(Boolean);
}

/** AI spend: every run's LLM spend added up, and the part from runs started in the last 7 days. */
export function spendOf(runs, now = new Date()) {
  const cost = (r) => (typeof r.cost === 'number' && Number.isFinite(r.cost) ? r.cost : 0);
  const recent = runs.filter((r) => now - new Date(r.brief?.created_at) <= 7 * DAY);
  const round = (x) => Math.round(x * 10000) / 10000;
  // The last 14 days, oldest first: each day's spend of the runs started that day (server clock, local days).
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const daily = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(now);
    d.setDate(d.getDate() - (13 - i));
    return { day: dayKey(d), usd: 0, runs: 0 };
  });
  const byDay = new Map(daily.map((x) => [x.day, x]));
  for (const r of runs) {
    const at = new Date(r.brief?.created_at);
    const slot = Number.isNaN(at.getTime()) ? null : byDay.get(dayKey(at));
    if (!slot) continue;
    slot.usd += cost(r);
    slot.runs += 1;
  }
  for (const x of daily) x.usd = round(x.usd);
  return {
    daily,
    total: round(runs.reduce((s, r) => s + cost(r), 0)),
    last7: round(recent.reduce((s, r) => s + cost(r), 0)),
    runs: runs.length,
    runs7: recent.length,
    scheduled7: round(recent.filter((r) => r.trigger === 'scheduled').reduce((s, r) => s + cost(r), 0)),
  };
}

export async function overviewData({ runs = listAllRuns(), registry = listShops(), fetchResults = fetchShopResults, now = new Date() } = {}) {
  return {
    live: await liveTests(runs, fetchResults, registry),
    scheduled: nextScheduled(runs, registry),
    paused: pausedSchedules(runs, registry),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
    spend: spendOf(runs, now),
    checked_at: now.toISOString(),
  };
}
