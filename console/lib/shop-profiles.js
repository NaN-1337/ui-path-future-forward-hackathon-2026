// Shop profiles: what the console knows about each shop between runs. One JSON file per shop in a gitignored state
// folder (SHOPS_STATE_DIR, default <repo>/state/shops), written atomically (temp file + rename), so the deployed
// checkout never gets dirty. A profile holds:
//   - details the brief needs about the shop (connected shops only; registry shops take theirs from the registry),
//   - run settings used for every run from now on: shoppers in the lab, I'm feeling lucky, competitors you know,
//     shops from other countries (the rest of brief.options is left to the stage defaults),
//   - the schedule of automatic runs, its next due time and the latest triggers (started / skipped and why).
// Shop ids: a registry shop keeps its registry id; any other site is "site-<host>" (the same id the Shops page used).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../lib/env.js';
import { listShops } from '../../lib/shops.js';
import { briefDefaultsFor, registryShopIdFor, hostOf } from './shop-directory.js';
import { normalizeUrl, parsePersonaCount, createNewRun } from './run-state.js';
import { normalizeSchedule, nextRunAt, describeSchedule, DEFAULT_SCHEDULE } from '../public/js/schedule.js';
import { estimate } from '../public/js/estimate.js';
import { readHistory } from '../../lib/history.js';
import { AUTOPILOT_DEFAULTS } from '../public/js/autoadopt.js';

export const stateDir = () => process.env.SHOPS_STATE_DIR || path.join(ROOT, 'state', 'shops');
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_TRIGGERS = 20;
export const UNFINISHED = ['running', 'waiting', 'paused', 'error'];

export const siteIdFor = (url) => `site-${hostOf(url).replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase()}`.slice(0, 64).replace(/-+$/, '');

// ---------- files ----------
const fileOf = (id) => path.join(stateDir(), `${id}.json`);
export function readProfile(id) {
  if (!ID.test(String(id || ''))) return null;
  try {
    return JSON.parse(fs.readFileSync(fileOf(id), 'utf8'));
  } catch {
    return null;
  }
}
export function writeProfile(p) {
  if (!ID.test(String(p?.id || ''))) throw new Error('Not a shop id');
  fs.mkdirSync(stateDir(), { recursive: true });
  const f = fileOf(p.id);
  const tmp = `${f}.${process.pid}.${Date.now().toString(36)}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ ...p, updated_at: new Date().toISOString() }, null, 2)}\n`);
  fs.renameSync(tmp, f);
  return readProfile(p.id);
}
export function listProfiles() {
  let names = [];
  try {
    names = fs.readdirSync(stateDir()).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  return names.map((f) => readProfile(f.slice(0, -5))).filter(Boolean);
}

// ---------- which shop ----------
/** The shop id a run belongs to: its registry shop, else site-<host>. Works on run summaries and on briefs. */
export function shopIdOfRun(r, registry = listShops()) {
  const brief = r.brief || r;
  const id = (r.shop_id && registry.some((s) => s.id === r.shop_id) ? r.shop_id : null) || registryShopIdFor(brief, registry);
  return id || siteIdFor(brief.shop_url);
}
export const runsOfShop = (id, runs, registry = listShops()) => runs.filter((r) => shopIdOfRun(r, registry) === id);

const DETAIL_KEYS = ['category', 'country', 'language', 'price_positioning'];

// ---------- thresholds of scheduled runs ----------
/**
 * Defaults: $10 of AI calls per shop per calendar month; 7 days of cool-down after a winner is made permanent; a run
 * is stopped past $3; a run goes on only when at least 1 idea scores 0.5 or more (patterns' 0–1 score) and is new for
 * the shop. manual_too: Start a run now carries the same run filters (off by default: a manual run is your call).
 */
export const DEFAULT_GUARDS = { monthly_budget_usd: 10, cooldown_days: 7, max_spend_usd: 3, min_idea_score: 0.5, min_new_ideas: 1, manual_too: false };
/** Consecutive scheduled runs that failed, hit the spending limit or found nothing new before the schedule pauses. */
export const PAUSE_AFTER = 3;
export function parseGuards(input = {}, base = DEFAULT_GUARDS) {
  const num = (k, min, max, label, int = false) => {
    const v = input[k];
    if (v === undefined || v === null || v === '') return base[k];
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))) throw new Error(`${label} must be ${int ? 'a whole number' : 'a number'} from ${min} to ${max}.`);
    return Math.round(n * 100) / 100;
  };
  return {
    monthly_budget_usd: num('monthly_budget_usd', 0.5, 500, 'Monthly AI budget'),
    cooldown_days: num('cooldown_days', 0, 60, 'Cool-down after a winner', true),
    max_spend_usd: num('max_spend_usd', 0.1, 100, 'Most a run may spend'),
    min_idea_score: num('min_idea_score', 0, 1, 'Minimum idea score'),
    min_new_ideas: num('min_new_ideas', 0, 10, 'New ideas needed', true),
    manual_too: bool(input.manual_too, base.manual_too),
  };
}
/** The part of the thresholds a run carries in brief.options.guards (the console and the runner act on these). */
export const runGuards = (g) => ({ max_spend_usd: g.max_spend_usd, min_idea_score: g.min_idea_score, min_new_ideas: g.min_new_ideas });
/** Settings a new profile starts with: 20 shoppers, not lucky, the shop's known competitors, shops abroad on. */
const defaultSettings = (known = []) => ({ persona_count: 20, lucky: false, known_competitors: known, competitors_abroad: true });

/**
 * Everything the console knows about one shop, or null: registry shops always exist; a site exists once connected or
 * once a run used its address. kind: registry | connected | site (seen in runs, never connected).
 */
export function resolveShop(id, { registry = listShops(), runs = [] } = {}) {
  if (!ID.test(String(id || ''))) return null;
  const profile = readProfile(id);
  const reg = registry.find((s) => s.id === id);
  let base;
  if (reg) {
    const d = briefDefaultsFor(reg);
    base = { id, kind: 'registry', name: reg.name, vertical: reg.vertical || '', shop_url: reg.public_url, registry_id: reg.id, capability: 'full', details: Object.fromEntries(DETAIL_KEYS.map((k) => [k, d[k]])), known_default: d.known_competitors || [] };
  } else if (profile?.kind === 'connected') {
    base = { id, kind: 'connected', name: profile.name, vertical: profile.details?.category || '', shop_url: profile.shop_url, registry_id: null, capability: 'analysis', details: profile.details, known_default: [] };
  } else {
    const last = runs.find((r) => shopIdOfRun(r, registry) === id);
    if (!last && !profile?.shop_url) return null;
    const b = last ? last.brief : { shop_url: profile.shop_url, ...(profile.details || {}), known_competitors: [] };
    base = { id, kind: 'site', name: hostOf(b.shop_url), vertical: b.category || '', shop_url: new URL(b.shop_url).origin, registry_id: null, capability: 'analysis', details: Object.fromEntries(DETAIL_KEYS.map((k) => [k, b[k]])), known_default: b.known_competitors || [] };
  }
  const settings = { ...defaultSettings(base.known_default), ...(profile?.settings || {}) };
  const schedule = { ...DEFAULT_SCHEDULE, ...(profile?.schedule || {}) };
  const guards = { ...DEFAULT_GUARDS, ...(profile?.guards || {}) };
  const { known_default, ...rest } = base;
  return {
    ...rest,
    settings,
    settings_saved: Boolean(profile?.settings),
    schedule,
    schedule_text: describeSchedule(schedule),
    next_at: schedule.every === 'off' || schedule.paused ? null : schedule.next_at || null,
    paused: schedule.every !== 'off' && schedule.paused ? schedule.paused : null,
    guards,
    guards_saved: Boolean(profile?.guards),
    // Autopilot ("Run on its own", on by default) and "Automatically make a clear winner permanent" (off by default).
    autopilot: { set_by: null, set_at: null, winner_set_by: null, winner_set_at: null, ...AUTOPILOT_DEFAULTS, ...(profile?.autopilot || {}) },
    triggers: profile?.triggers || [],
    connected_at: profile?.connected_at || null,
  };
}

// ---------- connect a shop ----------
/**
 * "Connect your shop": a new shop from its address and the details the brief needs. A shop that is already on this
 * server (registry) is not duplicated: the answer names it. Returns { id, existing }.
 */
export function connectShop(input = {}, { registry = listShops() } = {}) {
  // A shop on this server, picked by id in "Add a shop": it joins the catalogue (a profile file), nothing else changes.
  if (input.shop_id && !input.shop_url) {
    const reg = registry.find((s) => s.id === input.shop_id);
    if (!reg) throw Object.assign(new Error('That shop is not on this server.'), { status: 404 });
    addToCatalogue(reg);
    return { id: reg.id, existing: true };
  }
  const url = normalizeUrl(input.shop_url);
  if (!url) throw new Error('Add your shop’s address.');
  let origin;
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') && u.hostname !== 'localhost') throw new Error('bad');
    origin = u.origin;
  } catch {
    throw new Error(`"${input.shop_url}" is not a web address. Try something like https://myshop.ro.`);
  }
  const reg = registryShopIdFor({ shop_url: origin }, registry);
  if (reg) {
    addToCatalogue(registry.find((s) => s.id === reg));
    return { id: reg, existing: true };
  }
  const category = String(input.category || '').trim();
  if (!category) throw new Error('Say what the shop sells, so the agent can find shops like it.');
  if (category.length > 120) throw new Error('Keep “What it sells” under 120 characters.');
  const country = String(input.country || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw new Error('Country must be a two-letter code, like RO or DE.');
  const language = String(input.language || '').trim().toLowerCase();
  if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(language)) throw new Error('Language must be a code like ro or en.');
  const price = String(input.price_positioning || 'mid');
  if (!['budget', 'mid', 'premium'].includes(price)) throw new Error('Pick a price level: budget, mid-range or premium.');
  const id = siteIdFor(origin);
  if (!ID.test(id)) throw new Error('That address cannot be used as a shop.');
  const existing = readProfile(id);
  const name = String(input.name || '').trim().slice(0, 80) || hostOf(origin);
  writeProfile({
    ...(existing || {}),
    id,
    kind: 'connected',
    name,
    shop_url: origin,
    details: { category, country, language, price_positioning: price },
    connected_at: existing?.connected_at || new Date().toISOString(),
  });
  return { id, existing: false };
}

/** Put a shop on this server in the Shops catalogue: its profile file, with added_at. Never touches its settings. */
function addToCatalogue(reg) {
  if (!reg) return;
  const p = readProfile(reg.id);
  if (p?.added_at) return;
  writeProfile({ ...(p || { id: reg.id, kind: 'registry', name: reg.name, shop_url: reg.public_url }), added_at: new Date().toISOString() });
}

// ---------- settings and schedule ----------
const lastOf = (v) => (Array.isArray(v) ? v.at(-1) : v);
const bool = (v, d) => (v === undefined || v === null || v === '' ? d : [true, 'true', 'on', '1', 1].includes(lastOf(v)));
export function parseKnown(raw) {
  const list = (Array.isArray(raw) ? raw : String(raw || '').split(/[\n,\s]+/)).map((x) => normalizeUrl(String(x))).filter(Boolean);
  for (const u of list) {
    try {
      new URL(u);
    } catch {
      throw new Error(`"${u}" is not a web address.`);
    }
  }
  if (list.length > 20) throw new Error('Name at most 20 competitors.');
  return [...new Set(list)];
}

function ensureProfile(id, ctx) {
  const shop = resolveShop(id, ctx);
  if (!shop) throw Object.assign(new Error('Unknown shop'), { status: 404 });
  const p = readProfile(id) || { id, kind: shop.kind === 'connected' ? 'connected' : shop.kind, name: shop.name, shop_url: shop.shop_url, ...(shop.kind === 'site' ? { details: shop.details } : {}) };
  return { shop, p };
}

/** The four run settings the owner chooses. Everything else in brief.options is left to the stage defaults. */
export function saveSettings(id, input = {}, ctx = {}) {
  const { shop, p } = ensureProfile(id, ctx);
  const settings = {
    persona_count: parsePersonaCount(input.persona_count ?? shop.settings.persona_count),
    lucky: bool(input.lucky, shop.settings.lucky),
    known_competitors: input.known_competitors === undefined ? shop.settings.known_competitors : parseKnown(input.known_competitors),
    competitors_abroad: bool(input.competitors_abroad, shop.settings.competitors_abroad),
  };
  writeProfile({ ...p, settings });
  return resolveShop(id, ctx);
}

/** Save the schedule; its next due time is computed from `now` (never in the past, so saving never starts a run). */
export function saveSchedule(id, input = {}, { now = new Date(), ...ctx } = {}) {
  const { shop, p } = ensureProfile(id, ctx);
  const s = normalizeSchedule(input, now);
  const next = nextRunAt(s, now);
  // Saving keeps a pause (only Resume lifts it, so the owner sees why it stopped) and its acknowledged runs.
  const keep = p.schedule?.paused ? { paused: p.schedule.paused } : {};
  // Turning a schedule on with autopilot showing as on (its default) is the owner's standing approval: record who and when.
  const ap = s.every !== 'off' && !p.autopilot?.set_at ? { autopilot: { ...shop.autopilot, set_by: String(input.by || '').trim().slice(0, 60) || 'owner', set_at: now.toISOString() } } : {};
  writeProfile({ ...p, ...ap, schedule: { ...s, ...keep, resumed_after: p.schedule?.resumed_after || null, next_at: next ? next.toISOString() : null, saved_at: now.toISOString() } });
  return resolveShop(id, ctx);
}

/** The thresholds of this shop's scheduled runs. */
export function saveGuards(id, input = {}, ctx = {}) {
  const { shop, p } = ensureProfile(id, ctx);
  writeProfile({ ...p, guards: parseGuards(input, shop.guards) });
  return resolveShop(id, ctx);
}

/**
 * Autopilot of this shop's scheduled runs: "Run on its own" (enabled, on by default) or "Ask me at every step", and
 * "Automatically make a clear winner permanent" (auto_adopt_winner, off by default), with their numbers. Each switch
 * records who changed it and when: the owner's standing approval.
 */
export function saveAutopilot(id, input = {}, { now = new Date(), ...ctx } = {}) {
  const { shop, p } = ensureProfile(id, ctx);
  const cur = shop.autopilot;
  const by = String(input.by || '').trim().slice(0, 60);
  const enabled = bool(input.enabled, cur.enabled);
  const winner = bool(input.auto_adopt_winner, cur.auto_adopt_winner);
  if ((enabled && !cur.set_at) || (enabled !== cur.enabled) || (winner && !cur.auto_adopt_winner)) {
    if (!by) throw new Error('Say who changes the rule (your name), so every automatic step can be traced to you.');
  }
  const num = (k, min, max, label, int) => {
    const v = input[k];
    if (v === undefined || v === null || v === '') return cur[k];
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))) throw new Error(`${label} must be ${int ? 'a whole number' : 'a number'} from ${min} to ${max}.`);
    return n;
  };
  const next = {
    ...cur,
    enabled,
    auto_adopt_winner: winner,
    max_ideas: num('max_ideas', 1, 4, 'Ideas to build', true),
    min_confidence: num('min_confidence', 0.8, 0.999, 'How sure'),
    min_visitors_per_version: num('min_visitors_per_version', 100, 1000000, 'Visitors per version', true),
    max_live_days: num('max_live_days', 1, 90, 'Most days live', true),
  };
  if (enabled !== cur.enabled || !cur.set_at) Object.assign(next, { set_by: by || cur.set_by || 'owner', set_at: now.toISOString() });
  if (winner !== cur.auto_adopt_winner) Object.assign(next, { winner_set_by: by || 'owner', winner_set_at: now.toISOString() });
  writeProfile({ ...p, autopilot: next });
  return resolveShop(id, ctx);
}

/** Pause the schedule (the scheduler, after PAUSE_AFTER bad runs in a row). */
export function pauseSchedule(id, { reason, runs = [], now = new Date() } = {}) {
  const p = readProfile(id);
  if (!p?.schedule) return null;
  return writeProfile({ ...p, schedule: { ...p.schedule, paused: { at: now.toISOString(), reason, runs } } });
}
/** Resume a paused schedule: the runs that paused it are acknowledged, the next due time counts from now. */
export function resumeSchedule(id, { now = new Date(), runs = [], ...ctx } = {}) {
  const { p } = ensureProfile(id, { runs, ...ctx });
  if (!p.schedule) throw new Error('This shop has no schedule.');
  const s = { ...p.schedule };
  const ack = s.paused?.runs?.[0] || s.resumed_after || null;
  delete s.paused;
  const next = nextRunAt(s, now);
  writeProfile({ ...p, schedule: { ...s, resumed_after: ack, next_at: next ? next.toISOString() : null } });
  return resolveShop(id, { runs, ...ctx });
}

/** The scheduler's note of one due time (started / skipped / failed), newest first, and the next due time. */
export function recordTrigger(id, entry, nextAt) {
  const p = readProfile(id);
  if (!p) return null;
  const triggers = [entry, ...(p.triggers || [])].slice(0, MAX_TRIGGERS);
  if (nextAt === undefined) return writeProfile({ ...p, triggers }); // a note only (a run stopped at its spending limit)
  return writeProfile({ ...p, triggers, schedule: { ...(p.schedule || {}), next_at: nextAt ? new Date(nextAt).toISOString() : null } });
}

// ---------- runs of a shop ----------
const GATE_WORDS = { competitors: 'pick the shops', patterns: 'pick the ideas', golive: 'approve go-live', winner: 'pick the winner' };
/** Why a new scheduled run must wait: the shop's unfinished run, in words. null when the shop is free. */
export function busyReason(id, runs, registry = listShops()) {
  const r = runsOfShop(id, runs, registry).find((x) => UNFINISHED.includes(x.status));
  if (!r) return null;
  if (r.status === 'waiting') return { run_id: r.run_id, reason: `Previous run ${r.run_id} is waiting for you (${GATE_WORDS[r.pendingGate] || 'an approval'}).` };
  if (r.status === 'running') return { run_id: r.run_id, reason: `Previous run ${r.run_id} is still in progress (${r.stage?.label || 'working'}).` };
  if (r.status === 'error') return { run_id: r.run_id, reason: `Previous run ${r.run_id} failed. Resume or stop it first.` };
  return { run_id: r.run_id, reason: `Previous run ${r.run_id} is paused. Resume or stop it first.` };
}

// ---------- pre-checks of a scheduled run ----------
const usd = (x) => `$${(Math.round(x * 100) / 100).toFixed(2)}`;
/** What one run of this shop costs: the average of its finished runs, else the high end of the estimate. */
export function runCostEstimate(shop, runs, registry = listShops()) {
  const priced = runsOfShop(shop.id, runs, registry).filter((r) => ['done', 'stopped'].includes(r.status) && r.cost > 0);
  if (priced.length) return { usd: priced.reduce((s, r) => s + r.cost, 0) / priced.length, basis: 'average', runs: priced.length };
  return { usd: estimate(shop.settings.persona_count || 20)?.total[1] ?? 2, basis: 'estimate', runs: 0 };
}
/** This shop's AI spend in the calendar month of `now` (the console server's clock), by the day each run started. */
export function monthSpend(id, runs, now = new Date(), registry = listShops()) {
  const y = now.getFullYear();
  const m = now.getMonth();
  return runsOfShop(id, runs, registry)
    .filter((r) => {
      const d = new Date(r.brief?.created_at);
      return d.getFullYear() === y && d.getMonth() === m;
    })
    .reduce((s, r) => s + (Number.isFinite(r.cost) ? r.cost : 0), 0);
}
/** The latest time a winner of this shop was made permanent (history book "adopted"), or null. */
export function lastAdoptedAt(id) {
  try {
    const e = readHistory(id).filter((x) => x.event === 'adopted').at(-1);
    return e ? new Date(e.ts) : null;
  } catch {
    return null;
  }
}
const badOutcome = (r) => (r.status === 'error' ? 'failed' : r.ended === 'nothing_new' ? 'found nothing new worth testing' : r.ended === 'nothing_passed' ? 'had nothing that passed the lab' : r.ended === 'spend_cap' ? 'hit the spending limit' : null);
/**
 * Should the schedule pause? The latest PAUSE_AFTER finished scheduled runs (newer than the last Resume) all failed,
 * hit the spending limit or found nothing new. Returns { reason, runs } or null.
 */
export function pauseReason(id, runs, { resumedAfter = null, registry = listShops() } = {}) {
  const mine = runsOfShop(id, runs, registry).filter((r) => r.trigger === 'scheduled');
  const ackAt = resumedAfter ? mine.find((r) => r.run_id === resumedAfter)?.brief?.created_at : null;
  const recent = mine.filter((r) => !ackAt || String(r.brief.created_at) > String(ackAt)).filter((r) => r.status !== 'running' && r.status !== 'waiting' && r.status !== 'paused');
  const last = recent.slice(0, PAUSE_AFTER);
  if (last.length < PAUSE_AFTER || !last.every(badOutcome)) return null;
  const words = [...new Set(last.map(badOutcome))];
  return { reason: `the last ${PAUSE_AFTER} scheduled runs ${words.length === 1 ? words[0] : words.join(' or ')} (${last.map((r) => r.run_id).join(', ')})`, runs: last.map((r) => r.run_id) };
}
/**
 * The pre-checks before a scheduled run, in order: paused, busy (unfinished run or live test), cool-down after a
 * winner, monthly AI budget. null = go; else { check, reason, run_id? } with a plain sentence.
 */
export function preCheck(shop, runs, { now = new Date(), registry = listShops() } = {}) {
  if (shop.paused) return { check: 'paused', reason: `Schedule paused: ${shop.paused.reason}.` };
  const busy = busyReason(shop.id, runs, registry);
  if (busy) return { check: 'busy', reason: busy.reason, run_id: busy.run_id };
  const g = shop.guards;
  const won = g.cooldown_days > 0 ? lastAdoptedAt(shop.id) : null;
  if (won && now - won < g.cooldown_days * 86400000) {
    const left = Math.ceil((g.cooldown_days * 86400000 - (now - won)) / 86400000);
    return { check: 'cooldown', reason: `Cool-down: a winner was made permanent on ${won.toISOString().slice(0, 10)}; it gets ${g.cooldown_days} days to be measured (${left} ${left === 1 ? 'day' : 'days'} left).` };
  }
  const spent = monthSpend(shop.id, runs, now, registry);
  const est = runCostEstimate(shop, runs, registry);
  if (spent + est.usd > g.monthly_budget_usd) {
    return { check: 'budget', reason: `Monthly AI budget: ${usd(spent)} spent this month + about ${usd(est.usd)} for one run would pass the ${usd(g.monthly_budget_usd)} budget.` };
  }
  return null;
}

/** What a run of this shop is started with: the shop's details and its four saved settings. */
export function briefInputFor(shop) {
  return {
    shop_url: shop.shop_url,
    ...(shop.registry_id ? { shop_id: shop.registry_id } : {}),
    ...shop.details,
    known_competitors: (shop.settings.known_competitors || []).join('\n'),
    persona_count: shop.settings.persona_count,
    lucky: Boolean(shop.settings.lucky),
    competitors_abroad: shop.settings.competitors_abroad !== false,
  };
}

/**
 * Start a run of this shop from its saved settings. trigger: manual (Start a run now) | scheduled (the scheduler).
 * Scheduled runs always carry the run filters (brief.options.guards); manual ones only with guards.manual_too.
 */
export function startShopRun(id, { trigger = 'manual', registry = listShops(), runs = [] } = {}) {
  const shop = resolveShop(id, { registry, runs });
  if (!shop) throw Object.assign(new Error('Unknown shop'), { status: 404 });
  const guards = trigger === 'scheduled' || shop.guards.manual_too ? runGuards(shop.guards) : null;
  // Only scheduled runs carry autopilot (the owner's standing approval); manual runs always ask at every step.
  const a = shop.autopilot;
  const when = (x) => (x && !Number.isNaN(Date.parse(x)) ? new Date(x).toISOString() : new Date().toISOString());
  const autopilot = trigger === 'scheduled' && a.enabled
    ? {
        enabled: true,
        set_by: a.set_by || 'owner',
        set_at: when(a.set_at || shop.schedule.saved_at),
        max_ideas: a.max_ideas,
        min_idea_score: shop.guards.min_idea_score,
        auto_adopt_winner: Boolean(a.auto_adopt_winner),
        ...(a.auto_adopt_winner ? { winner_set_by: a.winner_set_by || a.set_by || 'owner', winner_set_at: when(a.winner_set_at || a.set_at) } : {}),
        min_confidence: a.min_confidence,
        min_visitors_per_version: a.min_visitors_per_version,
        max_live_days: a.max_live_days,
      }
    : null;
  const { runId, brief, spawned } = createNewRun(briefInputFor(shop), { trigger, schedule: trigger === 'scheduled' ? shop.schedule_text : '', guards, autopilot });
  return { run_id: runId, brief, runner: spawned };
}
