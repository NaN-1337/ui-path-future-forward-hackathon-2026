// Run state for the console: reads runs/<run_id>/ files, derives the pipeline view, writes brief.json and approvals.json.
// The console never runs stages itself; it only spawns the runner (agent/runner/run.js) and records the user's approvals.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, SHOP_URL, PUBLIC_SHOP_URL } from '../../lib/env.js';
import { RUNS_DIR, runDir, ensureDir, listRuns, rel } from '../../lib/paths.js';
import { readJson, writeJson, validate, exists, now } from '../../lib/contracts.js';
import { readLog } from '../../lib/log.js';
import { shopForBrief, shopPaths, listShops } from '../../lib/shops.js';
import { registryShopIdFor } from './shop-directory.js';
import { autopilotOf } from './autopilot-state.js';

const EXPERIMENT_FILE = process.env.EXPERIMENT_FILE || path.join(ROOT, 'shop/data/experiment.json');
export const PERSONAS_FILE = path.join(ROOT, 'agent/lab/personas.json');
export const GATES = ['competitors', 'patterns', 'golive', 'winner'];
export const PAGES = ['home', 'category', 'product', 'cart'];
const variantIdFor = (p) => `v-${p.id}-${p.type.replace(/_/g, '-')}`;

// ---------- cached JSON reads (polling reads the same files every 1.5 s) ----------
const jsonCache = new Map();
/**
 * A file changed within this window of being read is "racy": file timestamps are coarse (a few ms on Linux,
 * up to 2 s elsewhere), so a second same-size write in the same tick would keep the old mtime. Racy entries
 * are never trusted; they are re-read until the file has been quiet for longer than the window (git's
 * "racily clean" rule).
 */
export const RACY_MS = 1500;
/**
 * Parse a JSON file, re-reading it when its inode, mtime, ctime or size changes, or when it changed too
 * recently to trust the timestamps. A half-written file keeps the last good value. `fresh` skips the cache.
 */
export function readJsonCached(abs, fallback = null, transform = (x) => x, { fresh = false } = {}) {
  let st;
  try {
    st = fs.statSync(abs);
  } catch {
    jsonCache.delete(abs);
    return fallback;
  }
  const hit = jsonCache.get(abs);
  if (
    !fresh &&
    hit &&
    hit.ino === st.ino &&
    hit.mtimeMs === st.mtimeMs &&
    hit.ctimeMs === st.ctimeMs &&
    hit.size === st.size &&
    Math.max(st.mtimeMs, st.ctimeMs) < hit.readAt - RACY_MS
  ) {
    return hit.value;
  }
  try {
    const readAt = Date.now();
    const value = transform(JSON.parse(fs.readFileSync(abs, 'utf8')));
    jsonCache.set(abs, { ino: st.ino, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, size: st.size, readAt, value });
    return value;
  } catch {
    return hit ? hit.value : fallback;
  }
}
/** Forget every cached file under `prefix` (a run dir), so the next read comes from disk. */
export function dropCache(prefix) {
  if (!prefix) return jsonCache.clear();
  for (const k of jsonCache.keys()) if (k === prefix || k.startsWith(prefix + path.sep)) jsonCache.delete(k);
}
const readRunJson = (dir, relPath, fallback = null, transform) => readJsonCached(path.join(dir, relPath), fallback, transform);

/** The test shop a run targets (contracts/SHOP-PACKS.md). Poteca keeps the env defaults (tests override them). */
export function runShop(runId) {
  let brief = null;
  try { brief = runId ? JSON.parse(fs.readFileSync(path.join(runDir(runId), 'brief.json'), 'utf8')) : null; } catch {}
  const shop = shopForBrief(brief || {});
  const p = shopPaths(shop);
  if (p.external) return { id: shop.id, name: shop.name, url: p.publicUrl, publicUrl: p.publicUrl, experimentFile: null, external: true };
  return p.pack
    ? { id: shop.id, name: shop.name, url: p.localUrl, publicUrl: p.publicUrl, experimentFile: p.experimentFile, variantsDir: p.variantsDir, db: p.db }
    : {
        id: shop.id,
        name: shop.name,
        url: SHOP_URL,
        publicUrl: PUBLIC_SHOP_URL,
        experimentFile: EXPERIMENT_FILE,
        // Poteca: explicit env wins, exactly like the runner (agent/runner/run.js) and the shop engine.
        variantsDir: process.env.SHOP_VARIANTS_DIR || p.variantsDir,
        db: process.env.SHOP_DB || p.db,
      };
}
export { listShops };

/** Folder that holds a brief's variant code: Poteca shop/variants (or SHOP_VARIANTS_DIR), packs shops/<id>/variants. */
export function variantsDirFor(brief) {
  const p = shopPaths(shopForBrief(brief || {}));
  return p.pack ? p.variantsDir : process.env.SHOP_VARIANTS_DIR || p.variantsDir;
}

/** A path for people to read: relative to the repo when it lives inside it. */
export const displayPath = (abs) => {
  if (!abs) return null; // external shops have no variants dir, events DB or experiment file of ours
  const r = path.relative(ROOT, abs);
  return r && !r.startsWith('..') && !path.isAbsolute(r) ? r.split(path.sep).join('/') : abs;
};

/** Where a run's things live, for the "How it works" page and the explain cards. */
export function runWhere(runId) {
  const s = runShop(runId);
  return {
    runDir: displayPath(runDir(runId)),
    variantsDir: displayPath(s.variantsDir),
    eventsDb: displayPath(s.db),
    experimentFile: displayPath(s.experimentFile),
    branch: `variants/${runId}`,
  };
}

// ---------- variant code (read-only, confined to one variant folder of the run's shop) ----------
const VARIANT_ID = /^v-[a-z0-9-]{1,40}$/;
const CODE_LANG = { '.json': 'json', '.html': 'html', '.htm': 'html', '.css': 'css', '.js': 'js', '.mjs': 'js', '.md': 'text', '.txt': 'text', '.svg': 'html' };
const CODE_MAX_BYTES = 256 * 1024;
const codeOrder = (name) => (name === 'variant.json' ? 0 : /\.html?$/.test(name) ? 1 : /\.css$/.test(name) ? 2 : /\.m?js$/.test(name) ? 3 : 4);

/** The variant's entries in runs/<id>/publish.json ("<variant_id>@r<revision>" keys), newest revision first. */
export function publishFor(publish, vid) {
  const out = [];
  for (const [key, v] of Object.entries(publish?.variants || {})) {
    const m = key.match(/^(.+)@r(\d+)$/);
    if (!m || m[1] !== vid || !v || typeof v !== 'object') continue;
    out.push({
      key,
      revision: Number.isInteger(v.revision) ? v.revision : Number(m[2]),
      ok: v.ok === true,
      url: typeof v.url === 'string' && /^https:\/\//.test(v.url) ? v.url : null,
      commit_url: typeof v.commit_url === 'string' && /^https:\/\//.test(v.commit_url) ? v.commit_url : null,
      commit: typeof v.commit === 'string' ? v.commit : null,
      branch: v.branch || publish.branch || null,
      error: v.error ? String(v.error) : null,
      at: v.at || null,
    });
  }
  return out.sort((a, b) => b.revision - a.revision);
}

/**
 * Files of one variant folder, for the Code tab. Only variants this run built; the folder is resolved from the
 * run's shop (lib/shops.js), symlinks and dot-files are skipped and nothing outside the folder is ever read.
 * Returns { status, body } for the HTTP route.
 */
export function readVariantCode(runId, vid) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(String(runId))) return { status: 404, body: { error: 'Run not found' } };
  if (!VARIANT_ID.test(String(vid))) return { status: 400, body: { error: 'Not a variant id' } };
  const dir = runDir(runId);
  let brief;
  try {
    brief = JSON.parse(fs.readFileSync(path.join(dir, 'brief.json'), 'utf8'));
  } catch {
    return { status: 404, body: { error: 'Run not found' } };
  }
  let record = null;
  try {
    record = JSON.parse(fs.readFileSync(path.join(dir, 'variants', `${vid}.json`), 'utf8'));
  } catch {
    return { status: 404, body: { error: `This run did not build ${vid}.` } };
  }
  const shop = shopForBrief(brief);
  const base = variantsDirFor(brief);
  const folder = path.join(base, vid);
  let publish = null;
  try {
    publish = JSON.parse(fs.readFileSync(path.join(dir, 'publish.json'), 'utf8'));
  } catch {
    // not published (PUBLISH_VARIANTS off) or not yet
  }
  const head = {
    variant_id: vid,
    revision: record?.revision ?? 0,
    shop: { id: shop.id, name: shop.name },
    dir: `${displayPath(folder)}/`,
    branch: publish?.branch || null,
    publish: publishFor(publish, vid),
  };
  let realBase;
  let realFolder;
  try {
    realBase = fs.realpathSync(base);
    realFolder = fs.realpathSync(folder);
  } catch {
    return { status: 404, body: { ...head, files: [], error: `No code folder at ${head.dir} on this server.` } };
  }
  if (realFolder !== path.join(realBase, vid) || !fs.statSync(realFolder).isDirectory()) {
    return { status: 403, body: { error: 'Forbidden' } };
  }
  const files = [];
  let newest = 0;
  for (const ent of fs.readdirSync(realFolder, { withFileTypes: true })) {
    if (ent.name.startsWith('.') || !ent.isFile()) continue; // no dot-files, folders or symlinks
    const abs = path.join(realFolder, ent.name);
    const st = fs.lstatSync(abs);
    if (!st.isFile()) continue;
    newest = Math.max(newest, st.mtimeMs);
    const lang = CODE_LANG[path.extname(ent.name).toLowerCase()] || null;
    const tooBig = st.size > CODE_MAX_BYTES;
    files.push({
      name: ent.name,
      lang: lang || 'binary',
      size: st.size,
      mtime: st.mtime.toISOString(),
      text: lang && !tooBig ? fs.readFileSync(abs, 'utf8') : null,
      note: !lang ? 'Not a text file, so it is not shown here.' : tooBig ? 'Too large to show here.' : null,
    });
  }
  files.sort((a, b) => codeOrder(a.name) - codeOrder(b.name) || a.name.localeCompare(b.name));
  // The folder holds the code of the latest build of this id; a later run with the same pattern id overwrites it.
  const builtAt = Date.parse(record?.updated_at || '');
  const changedLater = Number.isFinite(builtAt) && newest > builtAt + 2 * 60 * 1000;
  return { status: 200, body: { ...head, files, changed_after_build: changedLater } };
}

export function readExperiment(runId) {
  const off = { run_id: null, status: 'off', arms: [], winner: null, updated_at: null };
  const f = runShop(runId).experimentFile;
  return f ? readJsonCached(f, off) || off : off;
}

// ---------- runner process ----------
function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const m = stat.match(/\)\s+([A-Z])/);
    if (m && m[1] === 'Z') return false;
  } catch {
    // non-procfs or already gone
  }
  return true;
}

function readPidFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return null;
    if (raw.startsWith('{')) {
      const obj = JSON.parse(raw);
      return Number.isInteger(Number(obj.pid)) ? Number(obj.pid) : null;
    }
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function getRunnerStatus(dir) {
  const lockPid = readPidFile(path.join(dir, 'runner.lock'));
  if (lockPid && isPidAlive(lockPid)) return { running: true, pid: lockPid, source: 'runner.lock' };
  const ownPid = readPidFile(path.join(dir, 'runner.pid'));
  if (ownPid && isPidAlive(ownPid)) return { running: true, pid: ownPid, source: 'runner.pid' };
  return { running: false, pid: null, source: null };
}

export function startRunner(runId, { offline = false } = {}) {
  const dir = runDir(runId);
  const current = getRunnerStatus(dir);
  if (current.running) return { started: false, alreadyRunning: true, pid: current.pid };

  ensureDir(dir);
  const outPath = path.join(dir, 'runner.out');
  const outFd = fs.openSync(outPath, 'a');
  const args = [path.join(ROOT, 'agent/runner/run.js'), runId, '--watch'];
  if (offline) args.push('--offline');

  const env = { ...process.env };
  if (offline) env.OFFLINE = '1';

  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env,
    detached: true,
    stdio: ['ignore', outFd, outFd],
  });
  fs.closeSync(outFd);
  child.unref();

  fs.writeFileSync(path.join(dir, 'runner.pid'), `${child.pid}\n`);
  return { started: true, alreadyRunning: false, pid: child.pid };
}

/**
 * "Stop run": record the owner's stop (runs/<id>/stop.json), end a busy runner's whole process group (builds, browsers),
 * then let a one-shot runner close the run cleanly (ends a live test, logs stopped_by_owner).
 */
export async function stopRun(runId, { by = 'owner', reason = '' } = {}) {
  const dir = runDir(runId);
  if (!fs.existsSync(path.join(dir, 'brief.json'))) throw new Error('Run not found');
  writeJsonAtomic(path.join(dir, 'stop.json'), { by: String(by).slice(0, 60) || 'owner', at: new Date().toISOString(), ...(reason && { reason: String(reason).slice(0, 300) }) });
  const st = getRunnerStatus(dir);
  if (st.running && st.pid) {
    try { process.kill(-st.pid, 'SIGTERM'); } catch { try { process.kill(st.pid, 'SIGTERM'); } catch {} }
    for (let i = 0; i < 30 && isPidAlive(st.pid); i++) await new Promise((r) => setTimeout(r, 100));
    if (isPidAlive(st.pid)) { try { process.kill(-st.pid, 'SIGKILL'); } catch { try { process.kill(st.pid, 'SIGKILL'); } catch {} } }
  }
  const out = fs.openSync(path.join(dir, 'runner.out'), 'a');
  const child = spawn(process.execPath, [path.join(ROOT, 'agent/runner/run.js'), runId], { cwd: ROOT, env: { ...process.env }, detached: true, stdio: ['ignore', out, out] });
  fs.closeSync(out);
  await new Promise((resolve) => { child.once('exit', resolve); setTimeout(resolve, 8000); });
  return { stopped: true };
}
const writeJsonAtomic = (f, obj) => { fs.writeFileSync(`${f}.tmp`, JSON.stringify(obj, null, 2)); fs.renameSync(`${f}.tmp`, f); };

// ---------- brief / new run ----------
/** "4camping.ro" -> "https://4camping.ro"; keeps http(s) URLs as they are. */
export function normalizeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`;
}

/** A readable run id from the shop host, e.g. "poteca-m3k9". */
export function suggestRunId(shopUrl, stamp = Date.now()) {
  let host = 'run';
  try {
    host = new URL(normalizeUrl(shopUrl)).hostname.replace(/^www\./, '').split('.')[0] || 'run';
  } catch {
    // keep default
  }
  const slug = host.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'run';
  return `${slug.length < 3 ? `${slug}-run` : slug}-${stamp.toString(36).slice(-4)}`;
}

export const PERSONA_MIN = 4;
export const PERSONA_MAX = 100;
/** Shoppers in the lab: a whole number from 4 to 100 (brief.schema.json); empty means the default 20. */
export function parsePersonaCount(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 20;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < PERSONA_MIN || n > PERSONA_MAX) throw new Error(`Shoppers in the lab must be a whole number from ${PERSONA_MIN} to ${PERSONA_MAX}.`);
  return n;
}

export const COMPETITORS_MIN = 1;
export const COMPETITORS_MAX = 10;
export const COMPETITORS_DEFAULT = 5;
const lastOf = (v) => (Array.isArray(v) ? v.at(-1) : v); // a no-JS form sends hidden "off" + checkbox "on"
const truthy = (v) => [true, 'true', 'on', '1', 1].includes(lastOf(v));
/** "Competitors to propose": a whole number from 1 to 10; empty means 5 (brief.options.max_competitors). */
export function parseMaxCompetitors(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return COMPETITORS_DEFAULT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < COMPETITORS_MIN || n > COMPETITORS_MAX) throw new Error(`Competitors to propose must be a whole number from ${COMPETITORS_MIN} to ${COMPETITORS_MAX}.`);
  return n;
}
/**
 * "Pages to capture" -> brief.options.capture, or null for the default (all four types, one page each).
 * capture_pages: array (or comma list) of page types; capture_category / capture_product: 1–3.
 */
export function parseCaptureOptions(input) {
  const raw = input.capture_pages;
  const given = raw !== undefined && raw !== null;
  const list = (Array.isArray(raw) ? raw : String(raw ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);
  const bad = list.find((p) => !PAGES.includes(p));
  if (bad) throw new Error(`"${bad}" is not a page type. Pick from home, category, product and cart.`);
  const pages = given ? PAGES.filter((p) => list.includes(p)) : [...PAGES];
  if (!pages.length) throw new Error('Pick at least one page type to capture.');
  const per = {};
  for (const [key, field, label] of [['category', 'capture_category', 'category'], ['product', 'capture_product', 'product']]) {
    const v = input[field];
    if (v === undefined || v === null || String(v).trim() === '') continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 3) throw new Error(`How many ${label} pages must be 1, 2 or 3.`);
    if (n > 1 && pages.includes(key)) per[key] = n;
  }
  if (pages.length === PAGES.length && !Object.keys(per).length) return null;
  return { pages, ...(Object.keys(per).length ? { per_type: per } : {}) };
}

/**
 * Validate a run request and turn it into a brief.json object (no side effects). `trigger` is who started it: "manual"
 * (the owner; also what POST /api/runs always records) or "scheduled" (the console's scheduler, with `schedule` in words).
 * It is never read from the request body, so a form cannot pass a manual run off as a scheduled one.
 */
export function buildBrief(input, { trigger = 'manual', schedule = '', guards = null, autopilot = null } = {}) {
  const shopUrl = normalizeUrl(input.shop_url);
  if (!shopUrl) throw new Error('Add your shop URL to start.');
  try {
    new URL(shopUrl);
  } catch {
    throw new Error(`"${input.shop_url}" is not a web address. Try something like https://myshop.ro.`);
  }
  const runId = String(input.run_id || '').trim() || suggestRunId(shopUrl);
  if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(runId)) {
    throw new Error('Run name must be 3–64 lowercase letters, digits or hyphens, starting with a letter or digit.');
  }
  const knownCompetitors = String(input.known_competitors || '')
    .split(/[\n,\s]+/)
    .map(normalizeUrl)
    .filter(Boolean);
  for (const u of knownCompetitors) {
    try {
      new URL(u);
    } catch {
      throw new Error(`"${u}" is not a web address.`);
    }
  }
  const personaCount = parsePersonaCount(input.persona_count);
  const lucky = input.lucky === true || input.lucky === 'true' || input.lucky === 'on' || input.lucky === '1';
  const maxCompetitors = parseMaxCompetitors(input.max_competitors);
  // Shops from other countries: on unless the form says otherwise (absent = default on).
  const abroad = input.competitors_abroad === undefined || input.competitors_abroad === null || input.competitors_abroad === '' ? true : truthy(input.competitors_abroad);
  const capture = parseCaptureOptions(input);
  // A shop picked from "Shops on this server": its registry id travels with the brief (lib/shops.js reads it first).
  const shopId = String(input.shop_id || '').trim();
  if (shopId && !listShops().some((s) => s.id === shopId)) throw new Error(`"${shopId}" is not a shop on this server.`);
  const brief = {
    run_id: runId,
    shop_url: shopUrl,
    country: String(input.country || 'RO').trim().toUpperCase() || 'RO',
    language: String(input.language || 'ro').trim() || 'ro',
    category: String(input.category || 'running shoes').trim() || 'running shoes',
    price_positioning: ['budget', 'mid', 'premium'].includes(input.price_positioning) ? input.price_positioning : 'mid',
    known_competitors: knownCompetitors,
    ...(String(input.notes || '').trim() ? { notes: String(input.notes).trim() } : {}),
    options: { persona_count: personaCount, max_revise_rounds: 1, ...(lucky ? { lucky: true } : {}), max_competitors: maxCompetitors, competitors_abroad: abroad, ...(capture ? { capture } : {}), ...(guards ? { guards } : {}), ...(autopilot && trigger === 'scheduled' ? { autopilot } : {}) },
    created_at: now(),
    ...(shopId ? { shop_id: shopId } : {}),
    trigger: trigger === 'scheduled' ? 'scheduled' : 'manual',
    ...(trigger === 'scheduled' && schedule ? { schedule: String(schedule).slice(0, 120) } : {}),
  };
  validate('brief', brief);
  return brief;
}

export function createNewRun(input, meta = {}) {
  const brief = buildBrief(input, meta);
  const runId = brief.run_id;
  const dir = runDir(runId);
  if (fs.existsSync(path.join(dir, 'brief.json'))) {
    throw new Error(`A run called "${runId}" already exists. Pick another name.`);
  }
  ensureDir(dir);
  writeJson(dir, 'brief.json', brief);
  const spawned = startRunner(runId);
  return { runId, brief, spawned };
}

// ---------- log & gates ----------
export function safeReadLog(dir) {
  try {
    return readLog(dir);
  } catch {
    const f = path.join(dir, 'log.jsonl');
    if (!fs.existsSync(f)) return [];
    return fs
      .readFileSync(f, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  }
}

export const isErrorEntry = (e) => Boolean(e && (e.level === 'error' || e.step === 'error'));

/**
 * The latest wait_approval gate in log.jsonl that approvals.json does not have yet.
 * A run whose latest entry is an error has no pending gate: it failed, and approving would not move it. While a resumed
 * runner is alive, a trailing error is from before the resume, so the scan looks past it.
 */
export function getPendingGate(log, approvals, { runnerRunning = false } = {}) {
  if (isErrorEntry(log.at(-1)) && !runnerRunning) return null;
  for (let i = log.length - 1; i >= 0; i--) {
    const entry = log[i];
    if (ENDED.includes(entry.decision) || entry.decision === 'rejected' || entry.decision === 'stopped_by_owner') return null;
    if (entry.decision === 'wait_approval' && entry.data?.gate) {
      const gate = entry.data.gate;
      if (!approvals || !approvals[gate]) return gate;
      // The runner can ask again for a gate it already has (e.g. too few competitors could be read → approve a
      // revised list). A wait logged after the approval means the owner's turn again.
      if (entry.ts && approvals[gate].at && Date.parse(entry.ts) > Date.parse(approvals[gate].at)) return gate;
      return null;
    }
  }
  return null;
}

/**
 * Why the runner process died, from the tail of runner.out, when it crashed without logging (an exception outside the
 * runner's own error handling, e.g. a module that fails to load). null when its last output was a normal state line.
 */
export function runnerCrash(dir) {
  let txt = '';
  try {
    const fd = fs.openSync(path.join(dir, 'runner.out'), 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size, 8192);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      txt = buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
  const lines = txt.split('\n').map((l) => l.trimEnd()).filter(Boolean);
  const tail = [];
  for (let i = lines.length - 1; i >= 0 && !/^\{"state":/.test(lines[i]); i--) tail.unshift(lines[i]);
  if (!tail.length) return null;
  const named = tail.find((l) => /^(?:[A-Z][A-Za-z]*Error\b|Error\b|Uncaught\b)/.test(l.trim()));
  const stack = tail.some((l) => /^\s+at\s/.test(l));
  return named ? named.trim().slice(0, 300) : stack ? tail[0].trim().slice(0, 300) : null;
}

/** Decisions that finish a run: done, an analysis-only result, or "nothing new worth testing" (scheduled-run thresholds). */
export const ENDED = ['done', 'analysis_only', 'nothing_new'];
/** done | stopped | error (Failed) | waiting (Needs you) | running | paused. A failed run is never "waiting". */
export function runStatus(log, runner, pendingGate, crash = null) {
  const last = log.at(-1) || null;
  if (ENDED.includes(last?.decision)) return 'done';
  if (last?.decision === 'rejected' || last?.decision === 'stopped_by_owner') return 'stopped';
  if (!runner.running && (isErrorEntry(last) || crash)) return 'error';
  if (pendingGate) return 'waiting';
  if (runner.running) return 'running';
  return 'paused';
}

/** The reason a failed run shows: its last error entry, else the runner's crash line. */
export function failureReason(log, crash) {
  const e = [...log].reverse().find(isErrorEntry);
  return isErrorEntry(log.at(-1)) ? e?.reason || 'The agent stopped on an error.' : crash || e?.reason || null;
}

// ---------- files ----------
export function listRunFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.tmp') || entry.name === 'runner.pid' || entry.name === 'runner.lock') continue;
        const relPath = rel(dir, abs);
        const stat = fs.statSync(abs);
        files.push({
          path: relPath,
          size: stat.size,
          mtime: stat.mtime.toISOString(),
          group: classifyFileGroup(relPath),
          ext: path.extname(entry.name).toLowerCase(),
        });
      }
    }
  };
  walk(dir);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

function classifyFileGroup(relPath) {
  if (relPath === 'brief.json') return 'Brief';
  if (relPath === 'competitors.json') return 'Competitors';
  if (relPath.startsWith('captures/')) return 'Captures';
  if (relPath === 'patterns.json' || relPath.startsWith('patterns/')) return 'Patterns';
  if (relPath.startsWith('variants/') || relPath === 'publish.json') return 'Variants';
  if (relPath.startsWith('lab/')) return 'Lab';
  if (relPath === 'approvals.json') return 'Approvals';
  if (relPath === 'log.jsonl' || relPath === 'runner.out' || relPath.startsWith('runner/')) return 'Activity log';
  return 'Other';
}

/** Absolute path of a file inside the run dir, or null (blocks traversal and symlinks that leave the run dir). */
export function resolveRunFile(dir, relPath) {
  if (!relPath || typeof relPath !== 'string') return null;
  const clean = relPath.replace(/^\/+/, '');
  let realBase;
  try {
    realBase = fs.realpathSync(dir);
  } catch {
    return null;
  }
  const candidate = path.resolve(realBase, clean);
  if (!candidate.startsWith(realBase + path.sep)) return null;
  if (!fs.existsSync(candidate)) return null;
  const realTarget = fs.realpathSync(candidate);
  if (!realTarget.startsWith(realBase + path.sep)) return null;
  if (!fs.statSync(realTarget).isFile()) return null;
  return realTarget;
}

// ---------- run content ----------
function readDirJson(dir, sub, skip = []) {
  const out = [];
  const abs = path.join(dir, sub);
  if (!fs.existsSync(abs)) return out;
  for (const f of fs.readdirSync(abs).sort()) {
    if (!f.endsWith('.json') || skip.includes(f)) continue;
    const v = readJsonCached(path.join(abs, f), null);
    if (v) out.push(v);
  }
  return out;
}

/**
 * The popup a capture saved before closing it: top-level `popup` { screenshot, kind } (contracts/README.md "Capture
 * extras"), else the older `structure.popup`. Its `text` is the competitor's own copy (untrusted): never sent to the UI.
 */
export function capturePopup(c) {
  const p = c?.popup && typeof c.popup === 'object' && c.popup.screenshot ? c.popup : c?.structure?.popup?.screenshot ? c.structure.popup : null;
  return p && typeof p.screenshot === 'string' ? { screenshot: p.screenshot, kind: typeof p.kind === 'string' ? p.kind : 'popup' } : null;
}
/** Raw provider/browser error text (top-level `debug`, else `structure.debug`), cut short: a tooltip on a failed cell. */
export function captureDebug(c) {
  const d = typeof c?.debug === 'string' ? c.debug : typeof c?.structure?.debug === 'string' ? c.structure.debug : '';
  const t = d.replace(/\s+/g, ' ').trim();
  return t ? (t.length > 400 ? `${t.slice(0, 400)}…` : t) : null;
}
const slimCapture = (c) => ({
  site: c.site,
  page: c.page,
  url: c.url,
  status: c.status,
  method: c.method,
  title: c.title,
  error: c.error,
  screenshot: c.screenshot ?? null,
  ...(c.index > 1 ? { index: c.index } : {}),
  ...(c.note ? { note: c.note } : {}),
  ...(capturePopup(c) ? { popup: capturePopup(c).screenshot, popup_kind: capturePopup(c).kind } : {}),
  ...(c.status !== 'ok' && captureDebug(c) ? { debug: captureDebug(c) } : {}),
  ...(Array.isArray(c.structure?.overlays) && c.structure.overlays.length ? { dismissed: `Closed before the screenshot: ${c.structure.overlays.map((o) => ({ cookie: 'cookie banner', newsletter: 'newsletter popup', chat: 'chat widget', region: 'country selector', drawer: 'open menu', modal: 'popup' })[o.kind] || o.kind).filter((x, i, a) => a.indexOf(x) === i).join(', ')}` } : {}),
});
/** The capture slots a brief asks for: ['home', 'category', 'product', 'product-2', 'cart'] (default: the four types once). */
export function captureSlotKeys(brief) {
  const c = brief?.options?.capture || {};
  const pages = Array.isArray(c.pages) && c.pages.length ? PAGES.filter((p) => c.pages.includes(p)) : PAGES;
  return pages.flatMap((p) => Array.from({ length: (p === 'category' || p === 'product') && Number.isInteger(c.per_type?.[p]) ? Math.min(3, Math.max(1, c.per_type[p])) : 1 }, (_, i) => (i ? `${p}-${i + 1}` : p)));
}
export const captureSlotCount = (brief) => captureSlotKeys(brief).length;
/** home, category, category-2, … in reading order: page type first, then index. */
export const CAPTURE_KEY = /^(home|category|product|cart)(?:-([2-9]))?$/;
export const captureKeyOrder = (a, b) => {
  const [, pa, na] = a.match(CAPTURE_KEY) || [, a, 1];
  const [, pb, nb] = b.match(CAPTURE_KEY) || [, b, 1];
  return PAGES.indexOf(pa) - PAGES.indexOf(pb) || Number(na || 1) - Number(nb || 1);
};

/** captures/<site>/<page>[-<n>].json -> { site: { home, category, product, product-2, …: slim capture } } without the (untrusted, large) page text. */
export function readCaptures(dir) {
  const root = path.join(dir, 'captures');
  const out = {};
  if (!fs.existsSync(root)) return out;
  for (const site of fs.readdirSync(root)) {
    const siteDir = path.join(root, site);
    if (!fs.statSync(siteDir).isDirectory()) continue;
    const keys = fs.readdirSync(siteDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((k) => CAPTURE_KEY.test(k)).sort(captureKeyOrder);
    for (const key of keys) {
      const c = readJsonCached(path.join(siteDir, `${key}.json`), null, slimCapture);
      if (c) (out[site] ||= {})[key] = c;
    }
  }
  return out;
}

const parseAgentLog = (txt = '') => ({
  model: txt.match(/openrouter\/([^\s:·]+)/)?.[1] ?? null,
  cost: Number(txt.match(/\$([0-9.]+)/)?.[1] ?? NaN),
  said: txt.match(/agent said:\s*([\s\S]*?)(?:\nprompt:|$)/)?.[1]?.trim() ?? null,
  prompt: txt.match(/prompt:\s*(\S+)/)?.[1] ?? null,
});

/** Adds model / cost / agent message to each attempt (older records only have them inside agent_log). */
/** Path of a page type on the run's shop (first category/product of its catalog). */
function shopPagePath(runId, page) {
  if (!page || page === 'home') return '/';
  if (page === 'cart') return '/cart';
  try {
    const shop = shopForBrief(JSON.parse(fs.readFileSync(path.join(runDir(runId), 'brief.json'), 'utf8')));
    const catFile = shop.pack ? path.join(ROOT, shop.pack, 'catalog.json') : path.join(ROOT, 'shop/data/catalog.json');
    const cat = JSON.parse(fs.readFileSync(catFile, 'utf8'));
    return page === 'product' ? `/p/${cat.products[0].slug}` : page === 'category' ? `/c/${cat.categories[0].slug}` : '/';
  } catch { return '/'; }
}
/** Preview links must open on the public shop, never on localhost (the console is used remotely). */
export function publicPreview(v, runId) {
  if (!v?.preview_url) return v;
  try {
    const u = new URL(v.preview_url);
    if (!/^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/.test(u.hostname)) return v;
    const pub = runShop(runId).publicUrl;
    if (!pub) return v;
    const base = new URL(pub);
    // Old runs previewed '/' for every variant; a forced preview isn't sticky, so open the variant's own page instead.
    let pathname = u.pathname;
    if (pathname === '/') {
      const page = (readRunJson(runDir(runId), 'patterns.json', { patterns: [] })?.patterns || []).find((x) => x.id === v.pattern_id)?.page;
      pathname = shopPagePath(runId, page) || '/';
    }
    return { ...v, preview_url: `${base.origin}${pathname}${u.search}` };
  } catch { return v; }
}
function enrichVariant(v) {
  const attempts = (v.attempts || []).map((a) => {
    const p = parseAgentLog(a.agent_log);
    return {
      ...a,
      model: a.model ?? p.model,
      cost_usd: typeof a.cost_usd === 'number' ? a.cost_usd : Number.isFinite(p.cost) ? p.cost : null,
      agent_said: p.said,
      prompt_file: p.prompt,
    };
  });
  const cost = typeof v.cost_usd === 'number' ? v.cost_usd : attempts.reduce((s, a) => s + (a.cost_usd || 0), 0);
  return { ...v, attempts, cost_usd: cost };
}

/** Per selected pattern: where its variant is in build -> lab -> decision, read from the log and files. */
export function variantPhases({ log, approvals, patterns, variants, labResults }) {
  const items = approvals?.patterns?.approved ? approvals.patterns.items : [];
  const pats = (patterns?.patterns || []).filter((p) => items.includes(p.id));
  const out = {};
  for (const p of pats) {
    const vid = variantIdFor(p);
    const v = variants[vid];
    const lab = labResults[vid];
    const entries = log.filter((e) => e.variant_id === vid && ['build', 'revise', 'lab'].includes(e.step));
    const last = entries.at(-1);
    let phase = 'queued';
    let decision = null;
    if (p.needs_facts || last?.decision === 'needs_facts') phase = 'blocked';
    else if (!last) phase = v?.status === 'building' ? 'building' : 'queued';
    else if (last.step === 'lab') {
      decision = last.decision;
      phase = decision === 'revise' ? 'building' : 'scored';
    } else if (last.step === 'revise') phase = 'building';
    else if (last.decision === 'verified') phase = lab && lab.revision === v?.revision && v?.status === 'verified' ? 'scored' : 'voting';
    else if (last.decision === 'kept_previous_round') {
      // A revise round that couldn't be built: the earlier round is back in variants/<id>.json with its lab result, and
      // the owner decides at go-live (agent/runner: kept_previous_round).
      phase = lab && lab.revision === v?.revision && v?.status === 'verified' ? 'scored' : 'voting';
      decision = 'ask';
    }
    else if (last.decision === 'failed' || last.decision === 'blocked_needs_facts') phase = 'failed';
    else phase = 'building';
    if (phase === 'scored' && !decision) decision = lab?.decision ?? null;
    out[vid] = {
      variant_id: vid,
      pattern_id: p.id,
      title: p.title,
      page: p.page,
      phase,
      decision,
      revision: v?.revision ?? 0,
      status: v?.status ?? null,
    };
  }
  return out;
}

export function computeCost({ log, variants, labResults, aa }) {
  const discovery = log.reduce((s, e) => s + (e.step === 'discovery' && typeof e.data?.cost_usd === 'number' ? e.data.cost_usd : 0), 0);
  const patterns = log.reduce((s, e) => s + (e.step === 'patterns' && typeof e.data?.cost_usd === 'number' ? e.data.cost_usd : 0), 0);
  const build = Object.values(variants).reduce((s, v) => s + (v.cost_usd || 0), 0);
  const labOne = (r) => (r?.cost_usd || 0) + (r?.history || []).reduce((s, h) => s + (h.cost_usd || 0), 0);
  const lab = labOne(aa) + Object.values(labResults).reduce((s, r) => s + labOne(r), 0);
  const round = (x) => Math.round(x * 10000) / 10000;
  return { discovery: round(discovery), patterns: round(patterns), build: round(build), lab: round(lab), total: round(discovery + patterns + build + lab) };
}

// [key, name, view]. The name is the name of the page the step opens (one naming everywhere: pipeline, page heads,
// Explain, How it works); the key stays the agent's step id.
const STAGE_DEFS = [
  ['discover', 'Competitors', 'competitors'],
  ['capture', 'Captures', 'capture'],
  ['patterns', 'Patterns', 'patterns'],
  ['build', 'Variants', 'variants'],
  ['lab', 'Lab', 'lab'],
  ['live', 'Live test', 'live'],
  ['winner', 'Winner', 'live'],
];
export const GATE_STAGE = { competitors: 'discover', patterns: 'patterns', golive: 'live', winner: 'winner' };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The seven pipeline nodes. state: pending | running | waiting | done | failed | stopped | paused.
 * "paused" = the step is unfinished but no runner process is alive (Resume restarts it).
 */
export function computeStages(ctx) {
  const { log, approvals = {}, competitors, captures = {}, patterns, aa, phases = {}, pendingGate, runner, status, experiment } = ctx;
  const has = (d) => log.some((e) => e.decision === d);
  const approved = (g) => approvals[g]?.approved === true;
  const rejected = (g) => approvals[g]?.approved === false;
  const errored = status === 'error';
  const busy = runner?.running ? 'running' : errored ? 'failed' : 'paused';
  const done = status === 'done';
  const st = {};
  const count = {};

  // Discover
  const sites = competitors?.sites || [];
  if (pendingGate === 'competitors') st.discover = 'waiting';
  else if (rejected('competitors')) st.discover = 'stopped';
  else if (approved('competitors')) st.discover = 'done';
  else st.discover = busy;
  count.discover = sites.length ? (approved('competitors') ? `${approvals.competitors.items.length}/${plural(sites.length, 'shop')}` : plural(sites.length, 'shop')) : '';

  // Capture
  const picked = approved('competitors') ? approvals.competitors.items : [];
  const capEntry = [...log].reverse().find((e) => e.decision === 'captured');
  let okPages = 0;
  let blockedSites = 0;
  const slotKeys = captureSlotKeys(ctx.brief);
  for (const id of picked) {
    const pages = Object.values(captures[id] || {});
    okPages += Object.entries(captures[id] || {}).filter(([k, c]) => slotKeys.includes(k) && c.status === 'ok').length;
    if (pages.length && pages.every((c) => c.status !== 'ok')) blockedSites++;
  }
  if (!approved('competitors')) st.capture = 'pending';
  else if (capEntry) st.capture = (capEntry.input?.usable || []).length === 0 ? 'failed' : 'done';
  else st.capture = busy;
  count.capture = picked.length ? `${okPages}/${picked.length * captureSlotCount(ctx.brief)} pages` : '';
  if (blockedSites) count.captureNote = `${blockedSites} blocked`;

  // Patterns
  const pats = patterns?.patterns || [];
  if (!capEntry) st.patterns = 'pending';
  else if (pendingGate === 'patterns') st.patterns = 'waiting';
  else if (rejected('patterns')) st.patterns = 'stopped';
  else if (approved('patterns')) st.patterns = 'done';
  else st.patterns = busy;
  count.patterns = pats.length ? (approved('patterns') ? `${approvals.patterns.items.length} picked` : plural(pats.length, 'idea')) : '';

  // Build + Lab (they interleave: each variant is built, scored, maybe revised and rebuilt)
  const ph = Object.values(phases);
  const n = (k) => ph.filter((p) => p.phase === k).length;
  const buildable = ph.filter((p) => p.phase !== 'blocked');
  if (!approved('patterns')) st.build = 'pending';
  else if (n('queued') || n('building')) st.build = busy;
  else if (buildable.length && buildable.every((p) => p.phase === 'failed')) st.build = 'failed';
  else st.build = ph.length ? 'done' : busy;
  const builtOk = buildable.filter((p) => p.phase === 'voting' || p.phase === 'scored').length;
  count.build = ph.length ? `${builtOk}/${ph.length} built` : '';
  if (n('failed')) count.buildNote = `${n('failed')} failed`;

  const scored = n('scored');
  if (!approved('patterns')) st.lab = 'pending';
  else if (!aa || n('voting')) st.lab = busy;
  else if (buildable.length && buildable.every((p) => p.phase === 'scored' || p.phase === 'failed')) st.lab = 'done';
  else if (scored) st.lab = busy;
  else st.lab = 'pending';
  const promoted = ph.filter((p) => p.phase === 'scored' && p.decision === 'promote').length;
  count.lab = st.lab === 'done' ? `${promoted} promoted` : buildable.length ? `${scored}/${buildable.length} scored` : aa ? 'fairness checked' : '';
  // The fairness check in words ("panel is fair" / "panel leans a bit"); no number: the Lab view tells the story.
  if (aa) {
    const conf = Number.isFinite(aa.confidence) && Number.isFinite(aa.effect_points) ? (Number.isFinite(aa.combined_probability) ? aa.combined_probability : aa.confidence) : null;
    // aa_ok is the lab's own verdict; older files without it get the same 0.35–0.65 range check (a check, not a chance).
    const c = conf ?? (Number.isFinite(aa.probability) ? aa.probability : null);
    const fair = aa.aa_ok ?? (c != null ? c >= 0.35 && c <= 0.65 : null);
    count.labNote = fair === false ? 'panel leans a bit' : fair ? 'panel is fair' : 'fairness checked';
  }

  // Live
  const liveExp = experiment && experiment.run_id === ctx.runId ? experiment : null;
  if (pendingGate === 'golive') st.live = 'waiting';
  else if (rejected('golive')) st.live = 'stopped';
  else if (done || approved('winner')) st.live = 'done';
  else if (approved('golive')) st.live = has('live') ? (runner?.running || pendingGate === 'winner' ? 'running' : busy) : busy;
  else st.live = 'pending';
  const arms = approved('golive') ? Object.keys(approvals.golive.split || {}).length || approvals.golive.items.length + 1 : 0;
  count.live = arms ? plural(arms, 'arm') : '';
  if (liveExp?.status === 'paused' || liveExp?.arms?.some((a) => a.paused)) count.liveNote = 'kill switch';

  // Winner
  if (pendingGate === 'winner') st.winner = 'waiting';
  else if (rejected('winner')) st.winner = 'stopped';
  else if (done || approved('winner')) st.winner = 'done';
  else st.winner = 'pending';
  count.winner = approved('winner') ? approvals.winner.items[0] : '';

  // A run that stopped on an error marks the first unfinished step as failed.
  if (errored) {
    const k = STAGE_DEFS.map(([key]) => key).find((key) => ['running', 'paused', 'failed'].includes(st[key]));
    if (k) st[k] = 'failed';
  }
  return STAGE_DEFS.map(([key, label, view]) => ({
    key,
    label,
    view,
    state: st[key],
    count: count[key] || '',
    note: count[`${key}Note`] || '',
  }));
}

/** Everything the console UI shows for one run, as one JSON object. */
export function getRunState(runId, { withFiles = true, fresh = false } = {}) {
  const dir = runDir(runId);
  if (fresh) {
    // After an approval (or a manual refresh) never trust a cached read: drop this run's entries and its shop's
    // experiment file, so the answer reflects the disk as it is now.
    dropCache(dir);
    dropCache(runShop(runId).experimentFile);
  }
  const brief = readRunJson(dir, 'brief.json', null);
  if (!brief) return null;

  const log = safeReadLog(dir);
  const approvals = readRunJson(dir, 'approvals.json', {}) || {};
  const competitors = readRunJson(dir, 'competitors.json', null);
  const patterns = readRunJson(dir, 'patterns.json', null);
  const aa = readRunJson(dir, 'lab/aa.json', null);
  const runner = getRunnerStatus(dir);
  const crash = runner.running ? null : runnerCrash(dir);
  const pendingGate = crash ? null : getPendingGate(log, approvals, { runnerRunning: runner.running });
  const status = runStatus(log, runner, pendingGate, crash);

  const variants = Object.fromEntries(readDirJson(dir, 'variants').filter((v) => v.variant_id).map((v) => [v.variant_id, enrichVariant(publicPreview(v, runId))]));
  const labResults = Object.fromEntries(readDirJson(dir, 'lab', ['aa.json']).filter((r) => r.variant_id).map((r) => [r.variant_id, r]));
  const captures = readCaptures(dir);
  const phases = variantPhases({ log, approvals, patterns, variants, labResults });
  const experiment = readExperiment(runId);
  const stages = computeStages({ runId, brief, log, approvals, competitors, captures, patterns, aa, phases, pendingGate, runner, status, experiment });
  const cost = computeCost({ log, variants, labResults, aa });

  const last = log.at(-1) || null;
  const waitEntry = pendingGate ? [...log].reverse().find((e) => e.decision === 'wait_approval' && e.data?.gate === pendingGate) : null;
  const lastWait = [...log].reverse().find((e) => e.decision === 'wait_approval');
  const advancing = Boolean(!pendingGate && lastWait && approvals[lastWait.data?.gate] && log.at(-1) === lastWait);
  const files = withFiles ? listRunFiles(dir) : [];
  const shotsDir = path.join(dir, 'lab/shots');
  const labShots = fs.existsSync(shotsDir) ? fs.readdirSync(shotsDir).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).map((f) => `lab/shots/${f}`) : [];
  const shop = runShop(runId);
  const registryId = registryShopIdFor(brief);

  return {
    run_id: runId,
    status,
    pendingGate,
    waitEntry,
    advancing,
    runner,
    brief,
    approvals,
    log,
    competitors,
    captures,
    patterns,
    variants,
    phases,
    lab: { aa, results: labResults, shots: labShots },
    stages,
    cost,
    startedAt: brief.created_at,
    endedAt: ['done', 'stopped', 'error'].includes(status) ? last?.ts ?? null : null,
    experiment: experiment.run_id === runId ? experiment : null,
    files,
    publish: readRunJson(dir, 'publish.json', null),
    // Autopilot (scheduled runs): the rule from the brief, whether the owner took over, why a gate waits for the owner.
    autopilot: autopilotOf(brief, readRunJson(dir, 'autopilot.json', {}) || {}),
    research: readRunJson(dir, 'research.json', null),
    error: status === 'error' ? failureReason(log, crash) : null,
    where: runWhere(runId),
    shopUrl: shop.url,
    publicShopUrl: shop.publicUrl,
    // capability: "full" on a shop of this server (our engine); "analysis" for any other site.
    shop: { id: shop.id, name: shop.name, registry_id: registryId, capability: registryId ? 'full' : 'analysis' },
  };
}
/** Older name kept for callers outside the console. */
export const getRunDetail = getRunState;

export function getRunSummary(runId) {
  const s = getRunState(runId, { withFiles: false });
  if (!s) return null;
  const current = s.stages.find((x) => x.state === 'waiting') || s.stages.find((x) => ['running', 'failed', 'paused'].includes(x.state)) || [...s.stages].reverse().find((x) => x.state === 'done') || s.stages[0];
  const w = s.approvals.winner?.approved ? s.approvals.winner.items[0] : null;
  const go = s.approvals.golive?.approved ? s.approvals.golive : null;
  return {
    run_id: runId,
    brief: s.brief,
    status: s.status,
    pendingGate: s.pendingGate,
    error: s.error,
    runner: s.runner,
    logCount: s.log.length,
    lastLog: s.log.at(-1) || null,
    approvalsCount: Object.keys(s.approvals).length,
    stage: { key: current.key, label: current.label, state: current.state },
    stages: s.stages.map(({ key, label, state }) => ({ key, label, state })),
    cost: s.cost.total,
    shop_id: s.shop.registry_id,
    lucky: Boolean(s.brief.options?.lucky),
    trigger: s.brief.trigger === 'scheduled' ? 'scheduled' : 'manual',
    // How the run ended early, when it did: "nothing_new" (thresholds) or "spend_cap" (the scheduler's spending limit).
    // A winner made permanent by the owner's standing rule (approvals.winner.by "auto-rule").
    // Autopilot: whether it drives this run, and every approval it wrote (by "auto-rule"), oldest first.
    autopilot: s.autopilot.enabled,
    autopilot_rule: Boolean(s.autopilot.rule),
    auto_actions: GATES.filter((g) => s.approvals[g]?.by === 'auto-rule').map((g) => ({ gate: g, approved: s.approvals[g].approved, items: s.approvals[g].items, names: s.approvals[g].items.map((id) => s.phases[id]?.title || s.patterns?.patterns?.find((p) => p.id === id)?.title || id), at: s.approvals[g].at, comment: s.approvals[g].comment || '' })),
    ended: s.log.some((e) => e.decision === 'nothing_new') ? 'nothing_new' : s.approvals.golive?.approved === false && s.approvals.golive.by === 'auto-rule' ? 'nothing_passed' : s.status === 'stopped' && /spending limit/.test(s.log.at(-1)?.reason || '') ? 'spend_cap' : null,
    golive: go ? { arms: Object.keys(go.split || {}).length || go.items.length + 1 } : null,
    experiment: s.experiment ? { status: s.experiment.status, arms: s.experiment.arms.length } : null,
    winner: w ? { id: w, name: w === 'control' ? 'Current shop' : s.phases[w]?.title || w, adopt: s.approvals.winner.adopt === true } : null,
  };
}

export function listAllRuns() {
  return listRuns()
    .map((id) => getRunSummary(id))
    .filter(Boolean)
    .sort((a, b) => String(b.brief.created_at).localeCompare(String(a.brief.created_at)));
}

// ---------- approvals ----------
/**
 * Record the owner's decision at a gate. `rule` (internal only, never from a request): the winner approval written on
 * the owner's behalf by their standing "make a clear winner permanent" rule: by "auto-rule" plus who set the rule,
 * when, and the live numbers that met it. "auto-rule" is refused from anywhere else.
 */
export function saveApproval(runId, gate, body, { rule = null } = {}) {
  const dir = runDir(runId);
  if (!exists(dir, 'brief.json')) throw new Error(`Unknown run ${runId}`);
  if (!GATES.includes(gate)) throw new Error(`Invalid gate ${gate}`);

  const approved = body.approved === true || body.approved === 'true' || body.action === 'approve';
  const by = rule ? 'auto-rule' : String(body.by || 'owner').trim() || 'owner';
  if (!rule && by.toLowerCase() === 'auto-rule') throw new Error('"auto-rule" is reserved for the shop’s autopilot rules (the console’s scheduler).');
  if (rule) {
    // Autopilot: only scheduled runs whose brief carries it, and never after the owner took the run over.
    const b = readJson(dir, 'brief.json', {});
    if (b.trigger !== 'scheduled' || !b.options?.autopilot?.enabled) throw new Error('This run has no autopilot.');
    if (readJson(dir, 'autopilot.json', {})?.took_over) throw new Error('The owner took this run over; autopilot no longer approves anything in it.');
    if (gate === 'winner' && body.items?.[0] !== 'control' && !b.options.autopilot.auto_adopt_winner) throw new Error('Automatic winners are off for this shop.');
  }
  const comment = String(body.comment || '').trim();
  const rawItems = Array.isArray(body.items) ? body.items : typeof body.items === 'string' && body.items ? [body.items] : [];
  let items = rawItems.map((x) => String(x).trim()).filter(Boolean);

  if (gate === 'competitors') {
    const comps = readJson(dir, 'competitors.json', null);
    if (approved && items.length === 0) {
      throw new Error('Pick at least one shop, or stop the run.');
    }
    if (comps) {
      const updated = {
        ...comps,
        sites: comps.sites.map((s) => ({
          ...s,
          approved: approved ? items.includes(s.id) : false,
        })),
      };
      writeJson(dir, 'competitors.json', updated);
    }
  }

  if (gate === 'patterns') {
    const pats = readJson(dir, 'patterns.json', null);
    if (pats) {
      const blockedIds = new Set(pats.patterns.filter((p) => p.needs_facts).map((p) => p.id));
      items = items.filter((id) => !blockedIds.has(id));
    }
    if (approved && items.length === 0) {
      throw new Error('Pick at least one idea we can build, or stop the run.');
    }
    if (pats) {
      const updated = {
        ...pats,
        patterns: pats.patterns.map((p) => ({
          ...p,
          selected: approved ? items.includes(p.id) : false,
        })),
      };
      writeJson(dir, 'patterns.json', updated);
    }
  }

  const entry = {
    approved,
    by,
    at: now(),
    items: approved ? items : [],
    ...(comment ? { comment } : {}),
  };

  if (gate === 'golive' && approved) {
    if (items.length === 0) {
      throw new Error('Pick at least one variant to go live, or stop the run.');
    }
    // The console sends percentages (they sum to 100); any non-negative weights work, the runner and shop normalise them.
    const split = {};
    const rawSplit = body.split && typeof body.split === 'object' ? body.split : {};
    for (const vid of ['control', ...items]) {
      const raw = rawSplit[vid] ?? 1;
      const w = Number(raw);
      if (raw === '' || !Number.isFinite(w) || w < 0) throw new Error(`Traffic for ${vid === 'control' ? 'your current shop' : vid} must be a number of 0 or more.`);
      split[vid] = w;
    }
    if (!Object.values(split).some((w) => w > 0)) {
      throw new Error('Give at least one arm some traffic.');
    }
    entry.split = split;

    // Record where the user overrides the lab's recommendation.
    const overrides = {};
    const labDir = path.join(dir, 'lab');
    if (fs.existsSync(labDir)) {
      for (const f of fs.readdirSync(labDir)) {
        if (!f.endsWith('.json') || f === 'aa.json') continue;
        const r = readJson(dir, `lab/${f}`, null);
        if (!r) continue;
        const chosen = items.includes(r.variant_id);
        if ((r.decision === 'drop' || r.decision === 'ask' || r.decision === 'revise') && chosen) {
          overrides[r.variant_id] = 'promote';
        } else if (r.decision === 'promote' && !chosen) {
          overrides[r.variant_id] = 'drop';
        }
      }
    }
    if (body.overrides && typeof body.overrides === 'object') {
      for (const [vid, val] of Object.entries(body.overrides)) {
        if (val === 'promote' || val === 'drop') overrides[vid] = val;
      }
    }
    if (Object.keys(overrides).length > 0) {
      entry.overrides = overrides;
    }
  }

  if (gate === 'winner' && approved) {
    if (items.length !== 1) {
      throw new Error('Pick one winner: a variant or the current shop.');
    }
    // "Make it permanent": the runner copies the winning variant into the shop's adopted builtins. Default on.
    if (items[0] !== 'control') entry.adopt = !(body.adopt === false || body.adopt === 'false' || body.adopt === 'off' || body.adopt === '0');
  }
  if (rule) Object.assign(entry, { rule_set_by: String(rule.set_by || 'owner'), rule_set_at: rule.set_at, rule_evidence: rule.evidence || {} });

  const approvals = readJson(dir, 'approvals.json', {});
  approvals[gate] = entry;
  writeJson(dir, 'approvals.json', approvals);
  return approvals;
}

// ---------- competitors: add a left-out candidate back ----------
const slugify = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '') || 'site';
const hostOf = (u) => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
};
/**
 * The owner adds a site the agent left out (competitors.json left_out[]) back to the list, while the competitors gate
 * waits for them. It joins `sites` as a competitor with approved null; the owner then ticks it like any other.
 * Idempotent: adding the same site twice changes nothing. Never touches approvals.json.
 */
export function addBackCompetitor(runId, body = {}) {
  const dir = runDir(runId);
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(runId) || !exists(dir, 'brief.json')) throw new Error(`Unknown run ${runId}`);
  const approvals = readJson(dir, 'approvals.json', {}) || {};
  const pending = getPendingGate(safeReadLog(dir), approvals, { runnerRunning: getRunnerStatus(dir).running });
  if (approvals.competitors || pending !== 'competitors') throw new Error('Sites can only be added back while the list of shops waits for your approval.');
  const comps = readJson(dir, 'competitors.json', null);
  if (!comps) throw new Error('There is no list of shops yet.');
  const domain = String(body.domain || '').trim().toLowerCase();
  const entry = (comps.left_out || []).find((x) => x.domain === domain);
  if (!entry) throw new Error(`${domain || 'That site'} is not in the list of sites the agent left out.`);
  const by = String(body.by || 'owner').trim().slice(0, 60) || 'owner';
  const url = /^https?:\/\//i.test(entry.url || '') ? entry.url : `https://${entry.domain}`;
  const host = hostOf(url);
  if (!host) throw new Error(`${domain} has no usable address.`);
  const existing = comps.sites.find((s) => hostOf(s.url) === host);
  let sites = comps.sites;
  let site = existing;
  if (!existing) {
    if (sites.length >= 12) throw new Error('The list already has 12 shops, the most a run can study. Untick or remove one first.');
    const taken = new Set(sites.map((s) => s.id));
    let id = slugify(host);
    if (id === 'self') id = 'self-site';
    for (let n = 2, base = id; taken.has(id); n++) id = `${base.slice(0, 36)}-${n}`;
    const country = entry.country ? String(entry.country).toUpperCase() : null;
    const ours = String(readJson(dir, 'brief.json').country || '').toUpperCase();
    site = {
      id,
      url,
      name: entry.name || host,
      reason: `Added back by ${by}. ${entry.why}`.slice(0, 400),
      kind: 'competitor',
      approved: null,
      ...(typeof entry.score === 'number' ? { score: entry.score } : {}),
      capture_status: 'pending',
      ...(country ? { country } : {}),
      ...(country && ours && country !== ours ? { abroad: true } : {}),
    };
    sites = [...sites, site];
  }
  const left_out = comps.left_out.map((x) => (x.domain === domain ? { ...x, added_back: true } : x));
  const changed = !existing || !entry.added_back;
  if (changed) writeJson(dir, 'competitors.json', { ...comps, sites, left_out });
  dropCache(dir);
  return { site, added: !existing };
}

// ---------- live results ----------
export async function fetchShopResults(runId) {
  const url = `${runShop(runId).url.replace(/\/$/, '')}/api/results?run_id=${encodeURIComponent(runId)}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      return { reachable: false, url, error: `Shop responded with HTTP ${res.status}`, arms: [] };
    }
    const data = await res.json();
    return { reachable: true, url, ...data };
  } catch (err) {
    return {
      reachable: false,
      url,
      error: err?.name === 'AbortError' ? 'Timed out connecting to shop' : err?.message || 'Shop unreachable',
      arms: [],
    };
  }
}

// ---------- personas (read-only, from the lab's fixed pool) ----------
const shortSegment = (s) => String(s).split(/[(:,]/)[0].trim();
export function readPersonas() {
  return readJsonCached(PERSONAS_FILE, { segments: [], personas: [] }, (raw) => ({
    segments: (raw.segments || []).map((full, i) => ({ id: i + 1, label: shortSegment(full), full })),
    personas: (raw.personas || []).map((p) => ({
      id: p.id,
      name: p.name,
      age: p.age,
      city: p.city,
      occupation: p.occupation,
      segment: p.segment,
      readiness: p.readiness,
      price_sensitivity: p.price_sensitivity,
      looking_for: p.looking_for,
      personality: p.personality,
    })),
  }));
}

/**
 * The shopper panel that judged a run: runs/<id>/lab/personas/pool.json (built per shop and run by the lab), else the
 * lab's old fixed pool agent/lab/personas.json for runs scored before per-shop panels. Pure apart from the reads.
 */
export const RUN_POOL_FILE = 'lab/personas/pool.json';
export function runPersonasSource(dir) {
  const abs = path.join(dir, RUN_POOL_FILE);
  if (fs.existsSync(abs)) return { source: 'run', abs, file: RUN_POOL_FILE };
  return { source: 'fallback', abs: PERSONAS_FILE, file: rel(ROOT, PERSONAS_FILE) };
}
const str = (x) => (typeof x === 'string' ? x : x == null ? '' : String(x));
/** Normalise a pool.json (or the old personas.json) into what the lab view shows. */
export function personaPanel(raw, { source = 'run', file = RUN_POOL_FILE } = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const segments = (Array.isArray(r.segments) ? r.segments : []).map((s, i) =>
    typeof s === 'string' ? { id: i + 1, label: shortSegment(s), description: s } : { id: s.id ?? i + 1, label: str(s.label) || shortSegment(str(s.description)), description: str(s.description) },
  );
  const personas = (Array.isArray(r.personas) ? r.personas : []).map((p) => ({
    id: p.id,
    name: p.name,
    age: p.age,
    city: p.city,
    occupation: p.occupation,
    segment: p.segment,
    readiness: p.readiness,
    price_sensitivity: p.price_sensitivity,
    looking_for: p.looking_for,
    personality: p.personality,
    device: p.device,
  }));
  const counts = {};
  for (const p of personas) counts[p.segment] = (counts[p.segment] || 0) + 1;
  return {
    source,
    file,
    shop_id: r.shop_id ?? null,
    shop_name: r.shop_name ?? null,
    external: Boolean(r.external),
    inputs: (Array.isArray(r.inputs_in_words) ? r.inputs_in_words : []).map(str),
    inputs_hash: r.inputs_hash ?? null,
    status: r.status ?? (source === 'fallback' ? 'fixed' : null),
    status_in_words: str(r.status_in_words),
    reused: r.reused === true,
    reused_from: r.reused_from && typeof r.reused_from === 'object' ? { file: str(r.reused_from.file), generated_at: str(r.reused_from.generated_at) } : null,
    model: r.model ?? null,
    generator: r.generator ?? null,
    cost_usd: Number.isFinite(r.cost_usd) ? r.cost_usd : null,
    count: personas.length,
    created_at: r.created_at ?? r.generated_at ?? null,
    summary: str(r.summary),
    segments: segments.map((s) => ({ ...s, personas: counts[s.id] || 0 })),
    personas,
  };
}
export function readRunPersonas(runId) {
  const src = runPersonasSource(runDir(runId));
  return readJsonCached(src.abs, null, (raw) => personaPanel(raw, src)) || personaPanel(null, src);
}

export { RUNS_DIR };
