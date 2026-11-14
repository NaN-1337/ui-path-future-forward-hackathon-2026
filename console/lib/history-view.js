// The History page of one shop: its ledger (history/<shop_id>.jsonl, lib/history.js) as a timeline of runs and an
// "Ideas" table per pattern_key. Read-only: only the runner writes the ledger.
import { readHistory, summarizeHistory } from '../../lib/history.js';

export const HISTORY_REPO = 'https://github.com/NaN-1337/ui-path-future-forward-hackathon-2026';
export const historyBranchUrl = (shopId) => `${HISTORY_REPO}/tree/history/${encodeURIComponent(shopId)}`;

export const OUTCOMES = {
  adopted: { label: 'Adopted', tone: 'people', order: 0 },
  won_live: { label: 'Won live', tone: 'done', order: 1 },
  beat_control_not_picked: { label: 'Beat current shop, not picked', tone: 'done', order: 2 },
  lost_live: { label: 'Lost live', tone: 'fail', order: 2 },
  promoted_not_live: { label: 'Promoted, not sent live', tone: 'done', order: 3 },
  inconclusive: { label: 'Inconclusive', tone: 'warn', order: 3 },
  dropped: { label: 'Dropped', tone: 'fail', order: 4 },
  proposed_only: { label: 'Suggested only', tone: 'neutral', order: 5 },
  new: { label: 'New', tone: 'neutral', order: 6 },
};

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
/** Drop the old " (best lab score 0.97)" from a history note. */
export const stripOldScore = (note) => String(note || '').replace(/\s*\(best lab score [0-9.]+\)/g, '');

/** Pure: events (ledger lines) + summary (summarizeHistory) -> what the page shows. */
export function buildHistoryView(shopId, events, summary) {
  const byRun = new Map();
  const run = (id) => {
    if (!byRun.has(id))
      byRun.set(id, { run_id: id, started_at: null, shop_url: null, lucky: false, proposed: [], picked: [], built: {}, lab: {}, went_live: null, final: null, winner: null, adopted: [], reverted: [], titles: {} });
    return byRun.get(id);
  };
  for (const e of events) {
    if (!e || typeof e.run_id !== 'string') continue;
    const r = run(e.run_id);
    r.started_at ??= e.ts;
    if (e.variant_id && e.title) r.titles[e.variant_id] = e.title;
    const d = e.data || {};
    switch (e.event) {
      case 'run_started':
        r.started_at = e.ts;
        r.shop_url = d.shop_url ?? null;
        r.lucky = Boolean(d.lucky);
        break;
      case 'patterns_proposed':
        r.proposed = (d.patterns || []).map((p) => ({ key: p.key, id: p.id, title: p.title, rank: p.rank, score: num(p.score), origin: p.origin || 'niche', needs_facts: Boolean(p.needs_facts) }));
        break;
      case 'patterns_selected':
        r.picked = Array.isArray(d.keys) ? d.keys : [];
        break;
      case 'variant_built': {
        const prev = r.built[e.variant_id];
        if (!prev || (d.revision ?? 0) >= prev.revision)
          r.built[e.variant_id] = { variant_id: e.variant_id, key: e.pattern_key, title: e.title, status: d.status, revision: d.revision ?? 0, attempts: d.attempts ?? null, cost_usd: num(d.cost_usd) };
        break;
      }
      case 'lab_scored': {
        const rounds = r.lab[e.variant_id]?.rounds || [];
        // Lab v3 events carry confidence + effect_points (+ flags); older ones only the uncalibrated probability.
        rounds.push({ revision: d.revision ?? 0, probability: num(d.probability), confidence: num(d.confidence), effect_points: num(d.effect_points), flags: Array.isArray(d.flags) ? d.flags.filter((f) => typeof f === 'string') : [], decision: d.decision ?? null, persona_count: d.persona_count ?? null });
        r.lab[e.variant_id] = { variant_id: e.variant_id, key: e.pattern_key, title: e.title, rounds, ...rounds.at(-1) };
        break;
      }
      case 'went_live':
        r.went_live = { at: e.ts, arms: (d.arms || []).map((a) => ({ variant_id: a.variant_id, weight: num(a.weight) })) };
        break;
      case 'live_final':
        r.final = { at: e.ts, arms: (d.arms || []).map((a) => ({ variant_id: a.variant_id, visitors: num(a.visitors), add_to_cart: num(a.add_to_cart), rate: num(a.rate), ci_low: num(a.ci_low), ci_high: num(a.ci_high) })) };
        break;
      case 'winner':
        r.winner = { at: e.ts, variant_id: d.winner ?? e.variant_id ?? null, adopt: Boolean(d.adopt) };
        break;
      case 'adopted':
        r.adopted.push({ at: e.ts, variant_id: e.variant_id, key: e.pattern_key ?? null, title: e.title ?? null, github_url: typeof d.github_url === 'string' && /^https:\/\//.test(d.github_url) ? d.github_url : null });
        break;
      case 'reverted':
        r.reverted.push({ at: e.ts, variant_id: e.variant_id, key: e.pattern_key ?? null });
        break;
      default:
        break;
    }
  }
  const titleOfKey = (r, k) => r.proposed.find((p) => p.key === k)?.title || k;
  const runs = [...byRun.values()].map((r) => {
    const name = (vid) => (vid === 'control' ? 'Current shop' : r.titles[vid] || vid);
    const stage = r.adopted.length ? 'adopted' : r.winner ? 'winner' : r.went_live ? 'live' : Object.keys(r.lab).length ? 'lab' : Object.keys(r.built).length ? 'build' : r.picked.length ? 'picked' : r.proposed.length ? 'proposed' : 'started';
    return {
      run_id: r.run_id,
      started_at: r.started_at,
      shop_url: r.shop_url,
      lucky: r.lucky,
      stage,
      proposed: r.proposed,
      picked: r.picked.map((k) => ({ key: k, title: titleOfKey(r, k) })),
      built: Object.values(r.built),
      lab: Object.values(r.lab),
      went_live: r.went_live && { ...r.went_live, arms: r.went_live.arms.map((a) => ({ ...a, name: name(a.variant_id) })) },
      final: r.final && { ...r.final, arms: r.final.arms.map((a) => ({ ...a, name: name(a.variant_id) })) },
      winner: r.winner && { ...r.winner, name: name(r.winner.variant_id) },
      adopted: r.adopted.map((a) => ({ ...a, title: a.title || name(a.variant_id) })),
      reverted: r.reverted,
    };
  });
  runs.sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)));

  // Best honest lab result per idea (highest confidence among lab v3 rounds), from the events themselves.
  const bestLab = {};
  for (const e of events) {
    if (e?.event !== 'lab_scored' || !e.pattern_key) continue;
    const d = e.data || {};
    const c = num(d.confidence);
    const eff = num(d.effect_points);
    if (c == null || eff == null) continue;
    const cur = bestLab[e.pattern_key];
    if (!cur || c > cur.confidence) bestLab[e.pattern_key] = { confidence: c, effect_points: eff, flags: Array.isArray(d.flags) ? d.flags : [], run_id: e.run_id };
  }
  const ideas = Object.values(summary || {}).map((h) => {
    const [type, page] = String(h.key).split('@');
    return {
      key: h.key,
      type,
      page,
      title: h.titles?.[0] || h.key,
      outcome: h.outcome,
      label: OUTCOMES[h.outcome]?.label || h.outcome,
      tone: OUTCOMES[h.outcome]?.tone || 'neutral',
      times_proposed: h.times_proposed,
      times_tested: h.times_tested,
      best_probability: num(h.best_probability),
      best_lab: bestLab[h.key] || null,
      live_rate_lift: num(h.live_rate_lift),
      last_decision: h.last_decision ?? null,
      last_run: h.last_run ?? null,
      runs: h.runs || [],
      // lib/history.js writes "(best lab score 0.97)": the old uncalibrated probability, never shown as a chance.
      note: stripOldScore(h.note || ''),
    };
  });
  ideas.sort((a, b) => (OUTCOMES[a.outcome]?.order ?? 9) - (OUTCOMES[b.outcome]?.order ?? 9) || String(b.last_run).localeCompare(String(a.last_run)) || a.key.localeCompare(b.key));
  const count = (o) => ideas.filter((i) => i.outcome === o).length;
  return {
    shop_id: shopId,
    github_url: historyBranchUrl(shopId),
    events: events.length,
    runs,
    ideas,
    totals: { runs: runs.length, ideas: ideas.length, adopted: count('adopted'), won_live: count('won_live'), lost_live: count('lost_live'), tested: ideas.filter((i) => i.times_tested > 0).length },
  };
}

/** Read the ledger through lib/history.js and build the page. */
export function historyPage(shopId) {
  return buildHistoryView(shopId, readHistory(shopId), summarizeHistory(shopId));
}
