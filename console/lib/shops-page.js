// The Shops page: every shop on this server (registry) plus external sites (pasted URLs that runs used, connected
// Vercel projects), each with its runs. A run belongs to a registry shop by brief.shop_id / its URL (lib/shops.js rules);
// a run on any other URL belongs to that external site.
import { listShops } from '../../lib/shops.js';
import { detectShops, registryShopIdFor, hostOf } from './shop-directory.js';
import { listAllRuns, fetchShopResults } from './run-state.js';
import { publicConnections, listVercelProjects } from './connections.js';
import { listProfiles, readProfile, resolveShop, busyReason, siteIdFor } from './shop-profiles.js';

const slim = (r) => ({
  run_id: r.run_id,
  created_at: r.brief.created_at,
  status: r.status,
  pendingGate: r.pendingGate,
  error: r.error,
  stage: r.stage,
  stages: r.stages,
  lucky: r.lucky,
  trigger: r.trigger || 'manual',
  cost: r.cost,
  persona_count: r.brief.options?.persona_count ?? 20,
  golive: r.golive,
  experiment: r.experiment,
  winner: r.winner,
});

/** Live numbers of a run that went live: experiment status and visitors so far (from the shop's /api/results). */
async function liveOf(run, fetchResults) {
  if (!run?.golive) return null;
  const res = await fetchResults(run.run_id).catch(() => null);
  const visitors = (res?.arms || []).reduce((s, a) => s + (a.visitors || 0), 0);
  const status = run.experiment?.status || (run.status === 'done' ? 'ended' : 'live');
  return { status, reachable: Boolean(res?.reachable), visitors: res?.reachable ? visitors : null, arms: run.golive.arms };
}

function withRuns(entry, runs) {
  const latest = runs[0] ? slim(runs[0]) : null;
  const lastWinner = runs.find((r) => r.winner);
  return {
    ...entry,
    runs: runs.slice(0, 6).map(slim),
    run_count: runs.length,
    latest,
    needs_you: runs.filter((r) => r.pendingGate).map((r) => ({ run_id: r.run_id, gate: r.pendingGate })),
    failed: runs.filter((r) => r.status === 'error').map((r) => ({ run_id: r.run_id, error: r.error })),
    last_winner: lastWinner ? { run_id: lastWinner.run_id, ...lastWinner.winner } : null,
  };
}

export async function shopsPage({ fetchImpl, fetchResults = fetchShopResults, runs = listAllRuns(), shops: registry = listShops() } = {}) {
  const detected = await detectShops({ shops: registry, fetchImpl });
  const byShop = new Map(detected.map((s) => [s.id, []]));
  const byHost = new Map();
  for (const r of runs) {
    const id = r.shop_id && byShop.has(r.shop_id) ? r.shop_id : registryShopIdFor(r.brief, registry);
    if (id && byShop.has(id)) byShop.get(id).push(r);
    else {
      const h = hostOf(r.brief.shop_url);
      if (!byHost.has(h)) byHost.set(h, { url: r.brief.shop_url, runs: [] });
      byHost.get(h).runs.push(r);
    }
  }
  const shops = await Promise.all(
    detected.map(async (s) => {
      const entry = withRuns({ ...s, kind: 'server' }, byShop.get(s.id));
      // In the catalogue: added with "Add a shop" (a profile in state/shops/) or already used by a run. The rest are
      // offered in the Add a shop drawer.
      entry.in_catalogue = Boolean(entry.run_count || readProfile(s.id));
      entry.live = await liveOf(runs.find((r) => r.run_id === entry.latest?.run_id), fetchResults);
      return entry;
    }),
  );

  // External sites: Vercel projects (when connected) and any other URL a run used. Analysis only.
  const external = [];
  const conn = publicConnections();
  let vercel = { connected: conn.vercel.connected, account: conn.vercel.account || null, error: null, total: 0 };
  if (conn.vercel.connected) {
    try {
      const v = await listVercelProjects({ fetchImpl });
      vercel.total = v.projects.length;
      for (const p of v.projects.filter((x) => x.production_url)) {
        const h = hostOf(p.production_url);
        // Added from "Add a shop" (a connected profile of its address): listed once, as that shop.
        if (readProfile(siteIdFor(new URL(p.production_url).origin))?.kind === 'connected') continue;
        const own = byHost.get(h);
        byHost.delete(h);
        const entry = withRuns({ id: `vercel-${p.id}`, kind: 'external', source: 'vercel', name: p.name, vertical: p.framework ? `Vercel project (${p.framework})` : 'Vercel project', public_url: p.production_url, capability: 'analysis', repo: p.repo }, own?.runs || []);
        // A project joins the catalogue on demand (Add a shop) or once a run used it; the rest wait in the drawer.
        entry.in_catalogue = entry.run_count > 0;
        external.push(entry);
      }
    } catch (err) {
      vercel.error = err.message;
    }
  }
  for (const [h, { url, runs: rs }] of byHost) {
    let origin = url;
    try {
      origin = new URL(url).origin;
    } catch {
      // keep as typed
    }
    const id = siteIdFor(origin);
    const prof = resolveShop(id, { registry, runs });
    external.push(withRuns({ id, kind: 'external', source: prof?.kind === 'connected' ? 'connected' : 'pasted', name: prof?.name || h, vertical: prof?.kind === 'connected' ? prof.details?.category || '' : 'Used by earlier runs', public_url: origin, capability: 'analysis' }, rs));
  }
  // Connected shops that have no run yet.
  for (const p of listProfiles().filter((x) => x.kind === 'connected')) {
    if (external.some((e) => e.id === p.id) || detected.some((d) => d.id === p.id)) continue;
    external.push(withRuns({ id: p.id, kind: 'external', source: 'connected', name: p.name, vertical: p.details?.category || '', public_url: p.shop_url, capability: 'analysis' }, []));
  }
  for (const e of external) {
    e.live = null;
    e.in_catalogue ??= true;
    e.cues = null;
  }
  // Each shop's run settings and schedule (state/shops/<id>.json), and whether a scheduled run would wait right now.
  for (const e of [...shops, ...external]) {
    const prof = resolveShop(e.id, { registry, runs });
    if (!prof) continue;
    const busy = busyReason(e.id, runs, registry);
    e.profile = {
      kind: prof.kind,
      settings: prof.settings,
      every: prof.schedule.every,
      schedule_text: prof.schedule_text,
      next_at: prof.next_at,
      last_trigger: prof.triggers[0] || null,
      busy: busy?.reason || null,
      paused: Boolean(prof.paused),
      autopilot: Boolean(prof.autopilot?.enabled),
      auto_winner: Boolean(prof.autopilot?.enabled && prof.autopilot?.auto_adopt_winner),
    };
  }
  return { shops, external, vercel, checked_at: new Date().toISOString(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone || null };
}
