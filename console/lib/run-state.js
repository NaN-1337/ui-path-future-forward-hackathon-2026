import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, SHOP_URL, PUBLIC_SHOP_URL } from '../../lib/env.js';
import { RUNS_DIR, runDir, ensureDir, listRuns, rel } from '../../lib/paths.js';
import { readJson, writeJson, validate, exists, now } from '../../lib/contracts.js';
import { readLog } from '../../lib/log.js';

const EXPERIMENT_FILE = process.env.EXPERIMENT_FILE || path.join(ROOT, 'shop/data/experiment.json');

export function readExperiment() {
  if (!fs.existsSync(EXPERIMENT_FILE)) {
    return { run_id: null, status: 'off', arms: [], winner: null, updated_at: null };
  }
  try {
    return JSON.parse(fs.readFileSync(EXPERIMENT_FILE, 'utf8'));
  } catch {
    return { run_id: null, status: 'off', arms: [], winner: null, updated_at: null };
  }
}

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

export function createNewRun(input) {
  const runId = String(input.run_id || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(runId)) {
    throw new Error('Run ID must be 3–64 lowercase letters, digits, or hyphens (starting with a letter or digit).');
  }
  const dir = runDir(runId);
  if (fs.existsSync(path.join(dir, 'brief.json'))) {
    throw new Error(`Run "${runId}" already exists.`);
  }

  const knownCompetitors = String(input.known_competitors || '')
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const personaCount = Number(input.persona_count) === 100 ? 100 : 20;
  const offline = Boolean(input.offline);

  const brief = {
    run_id: runId,
    shop_url: String(input.shop_url || '').trim(),
    country: String(input.country || 'RO').trim() || 'RO',
    language: String(input.language || 'ro').trim() || 'ro',
    category: String(input.category || 'running shoes').trim() || 'running shoes',
    price_positioning: ['budget', 'mid', 'premium'].includes(input.price_positioning) ? input.price_positioning : 'mid',
    known_competitors: knownCompetitors,
    ...(String(input.notes || '').trim() ? { notes: String(input.notes).trim() } : {}),
    options: {
      persona_count: personaCount,
      offline,
      max_revise_rounds: 1,
    },
    created_at: now(),
  };

  validate('brief', brief);
  ensureDir(dir);
  writeJson(dir, 'brief.json', brief);
  const spawned = startRunner(runId, { offline });
  return { runId, brief, spawned };
}

export function replayRunOffline(sourceRunId) {
  const srcDir = runDir(sourceRunId);
  if (!exists(srcDir, 'brief.json')) {
    throw new Error(`Run "${sourceRunId}" does not exist.`);
  }
  const srcBrief = readJson(srcDir, 'brief.json');
  const suffix = Date.now().toString(36).slice(-5);
  const base = `${sourceRunId}-replay-${suffix}`.slice(0, 64).replace(/-+$/, '');
  const newDir = ensureDir(runDir(base));

  const newBrief = {
    ...srcBrief,
    run_id: base,
    options: {
      ...(srcBrief.options || {}),
      offline: true,
    },
    created_at: now(),
  };

  writeJson(newDir, 'brief.json', newBrief);
  const spawned = startRunner(base, { offline: true });
  return { runId: base, brief: newBrief, spawned };
}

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

export function getPendingGate(log, approvals) {
  // Check the latest wait_approval gate in log.jsonl where approvals.json lacks it
  for (let i = log.length - 1; i >= 0; i--) {
    const entry = log[i];
    if (entry.decision === 'done' || entry.decision === 'rejected') return null;
    if (entry.decision === 'wait_approval' && entry.data?.gate) {
      const gate = entry.data.gate;
      if (!approvals || !approvals[gate]) return gate;
      return null;
    }
  }
  return null;
}

export function computeStepper(dir, log, approvals, pendingGate) {
  const hasComp = exists(dir, 'competitors.json');
  const hasPatterns = exists(dir, 'patterns.json');
  const hasAA = exists(dir, 'lab/aa.json');
  const variantsDir = path.join(dir, 'variants');
  const labDir = path.join(dir, 'lab');
  const hasVariants = fs.existsSync(variantsDir) && fs.readdirSync(variantsDir).some((f) => f.endsWith('.json'));
  const hasLabVariants = fs.existsSync(labDir) && fs.readdirSync(labDir).some((f) => f.endsWith('.json') && f !== 'aa.json');

  const last = log.at(-1);
  const isDone = last?.decision === 'done';
  const isRejected = (g) => approvals?.[g] && approvals[g].approved === false;
  const isApproved = (g) => approvals?.[g] && approvals[g].approved === true;

  const stepState = (key) => {
    if (pendingGate === key) return 'waiting';
    if (isRejected(key)) return 'rejected';
    if (isApproved(key)) return 'done';
    return null;
  };

  const discoveryState = hasComp ? 'done' : log.length > 0 && !isDone ? 'active' : 'upcoming';

  const compState = stepState('competitors') || (hasComp && !approvals?.competitors ? 'waiting' : 'upcoming');

  const patState =
    stepState('patterns') ||
    (isApproved('competitors') && !hasPatterns && !isDone ? 'active' : 'upcoming');

  const goliveState = stepState('golive') || 'upcoming';

  const buildState = (() => {
    if (goliveState === 'done' || goliveState === 'waiting' || isDone) return 'done';
    if (isApproved('patterns')) {
      if (hasLabVariants && !log.some((e, idx) => e.step === 'build' && idx > log.length - 2)) {
        // Check if currently in build or lab
        if (last?.step === 'build' || last?.step === 'revise') return 'active';
        if (last?.step === 'lab' || last?.step === 'decide') return 'done';
      }
      if (last?.step === 'build' || last?.step === 'revise') return 'active';
      if (hasVariants) return 'done';
      return 'active';
    }
    return 'upcoming';
  })();

  const labState = (() => {
    if (goliveState === 'done' || goliveState === 'waiting' || isDone) return 'done';
    if (hasAA || hasLabVariants || last?.step === 'lab' || last?.step === 'decide') {
      if (last?.step === 'lab' || last?.step === 'decide' || last?.step === 'revise') return 'active';
      return hasLabVariants ? 'active' : 'upcoming';
    }
    return 'upcoming';
  })();

  const liveState = (() => {
    if (isDone || isApproved('winner')) return 'done';
    if (isRejected('winner')) return 'rejected';
    if (isApproved('golive')) return 'active';
    return 'upcoming';
  })();

  const winnerState = (() => {
    if (isDone) return 'done';
    if (pendingGate === 'winner') return 'waiting';
    if (isRejected('winner')) return 'rejected';
    if (isApproved('winner')) return 'done';
    return 'upcoming';
  })();

  return [
    { key: 'discovery', label: 'Discovery', state: discoveryState },
    { key: 'competitors', label: 'Competitors', state: compState },
    { key: 'patterns', label: 'Patterns', state: patState },
    { key: 'build', label: 'Build', state: buildState },
    { key: 'lab', label: 'Lab', state: labState },
    { key: 'golive', label: 'Go-live', state: goliveState },
    { key: 'live', label: 'Live', state: liveState },
    { key: 'winner', label: 'Winner', state: winnerState },
  ];
}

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
  if (relPath === 'brief.json') return '1. Brief';
  if (relPath === 'competitors.json' || relPath.startsWith('captures/')) return '2. Discovery & Captures';
  if (relPath === 'patterns.json' || relPath.startsWith('patterns/')) return '3. Patterns';
  if (relPath.startsWith('variants/')) return '4. Variants';
  if (relPath.startsWith('lab/')) return '5. Synthetic Lab';
  if (relPath === 'approvals.json') return '6. Approvals';
  if (relPath === 'log.jsonl' || relPath === 'runner.out') return '7. Runner Logs';
  return 'Other';
}

export function resolveRunFile(dir, relPath) {
  if (!relPath || typeof relPath !== 'string') return null;
  const clean = relPath.replace(/^\/+/, '');
  const realBase = fs.realpathSync(dir);
  const candidate = path.resolve(realBase, clean);
  if (!candidate.startsWith(realBase + path.sep)) return null;
  if (!fs.existsSync(candidate)) return null;
  const realTarget = fs.realpathSync(candidate);
  if (!realTarget.startsWith(realBase + path.sep)) return null;
  if (!fs.statSync(realTarget).isFile()) return null;
  return realTarget;
}

export function getRunSummary(runId) {
  const dir = runDir(runId);
  const brief = readJson(dir, 'brief.json', null);
  if (!brief) return null;
  const log = safeReadLog(dir);
  const approvals = readJson(dir, 'approvals.json', {});
  const runner = getRunnerStatus(dir);
  const pendingGate = getPendingGate(log, approvals);
  const last = log.at(-1) || null;

  let status = 'idle';
  if (last?.decision === 'done') status = 'done';
  else if (last?.decision === 'rejected') status = 'stopped';
  else if (last?.level === 'error' && !runner.running) status = 'error';
  else if (pendingGate) status = 'waiting';
  else if (runner.running) status = 'running';

  return {
    run_id: runId,
    brief,
    status,
    pendingGate,
    runner,
    logCount: log.length,
    lastLog: last,
    approvalsCount: Object.keys(approvals).length,
  };
}

export function listAllRuns() {
  return listRuns()
    .map((id) => getRunSummary(id))
    .filter(Boolean)
    .sort((a, b) => String(b.brief.created_at).localeCompare(String(a.brief.created_at)));
}

export function getRunDetail(runId) {
  const dir = runDir(runId);
  const brief = readJson(dir, 'brief.json', null);
  if (!brief) return null;

  const log = safeReadLog(dir);
  const approvals = readJson(dir, 'approvals.json', {});
  const competitors = readJson(dir, 'competitors.json', null);
  const patterns = readJson(dir, 'patterns.json', null);
  const aa = readJson(dir, 'lab/aa.json', null);
  const runner = getRunnerStatus(dir);
  const pendingGate = getPendingGate(log, approvals);
  const stepper = computeStepper(dir, log, approvals, pendingGate);
  const files = listRunFiles(dir);

  const variants = {};
  const variantsDir = path.join(dir, 'variants');
  if (fs.existsSync(variantsDir)) {
    for (const f of fs.readdirSync(variantsDir)) {
      if (f.endsWith('.json')) {
        const v = readJson(dir, `variants/${f}`, null);
        if (v) variants[v.variant_id] = v;
      }
    }
  }

  const labResults = {};
  const labDir = path.join(dir, 'lab');
  if (fs.existsSync(labDir)) {
    for (const f of fs.readdirSync(labDir)) {
      if (f.endsWith('.json') && f !== 'aa.json') {
        const r = readJson(dir, `lab/${f}`, null);
        if (r) labResults[r.variant_id] = r;
      }
    }
  }

  // Scan lab/shots/ for extra control/variant screenshots
  const labShots = {};
  const shotsDir = path.join(dir, 'lab/shots');
  if (fs.existsSync(shotsDir)) {
    for (const f of fs.readdirSync(shotsDir)) {
      if (!f.endsWith('.png') && !f.endsWith('.jpg') && !f.endsWith('.webp')) continue;
      for (const vid of Object.keys(variants)) {
        if (f.includes(vid)) {
          labShots[vid] = labShots[vid] || [];
          labShots[vid].push(`lab/shots/${f}`);
        }
      }
    }
  }

  const selfCaptures = {};
  for (const page of ['home', 'category', 'product', 'cart']) {
    if (exists(dir, `captures/self/${page}.png`)) {
      selfCaptures[page] = `captures/self/${page}.png`;
    }
  }

  const experiment = readExperiment();
  const last = log.at(-1) || null;
  let status = 'idle';
  if (last?.decision === 'done') status = 'done';
  else if (last?.decision === 'rejected') status = 'stopped';
  else if (last?.level === 'error' && !runner.running) status = 'error';
  else if (pendingGate) status = 'waiting';
  else if (runner.running) status = 'running';

  return {
    run_id: runId,
    runDir: dir,
    status,
    brief,
    log,
    approvals,
    pendingGate,
    stepper,
    runner,
    competitors,
    patterns,
    aa,
    variants,
    labResults,
    labShots,
    selfCaptures,
    experiment,
    files,
    shopUrl: SHOP_URL,
    publicShopUrl: PUBLIC_SHOP_URL,
    runsDir: RUNS_DIR,
  };
}

export function saveApproval(runId, gate, body) {
  const dir = runDir(runId);
  if (!exists(dir, 'brief.json')) throw new Error(`Unknown run ${runId}`);
  const validGates = ['competitors', 'patterns', 'golive', 'winner'];
  if (!validGates.includes(gate)) throw new Error(`Invalid gate ${gate}`);

  const approved = body.approved === true || body.approved === 'true' || body.action === 'approve';
  const by = String(body.by || 'owner').trim() || 'owner';
  const comment = String(body.comment || '').trim();
  const rawItems = Array.isArray(body.items) ? body.items : typeof body.items === 'string' && body.items ? [body.items] : [];
  let items = rawItems.map((x) => String(x).trim()).filter(Boolean);

  if (gate === 'competitors') {
    const comps = readJson(dir, 'competitors.json', null);
    if (approved && items.length === 0) {
      throw new Error('Select at least one site to approve, or choose Reject.');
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
      throw new Error('Select at least one buildable pattern to approve, or choose Reject.');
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
      throw new Error('Select at least one variant to go live, or choose Reject.');
    }
    const split = {};
    const rawSplit = body.split && typeof body.split === 'object' ? body.split : {};
    const ctrlWeight = Number(rawSplit.control ?? 1);
    split.control = Number.isFinite(ctrlWeight) && ctrlWeight >= 0 ? ctrlWeight : 1;
    for (const vid of items) {
      const w = Number(rawSplit[vid] ?? 1);
      split[vid] = Number.isFinite(w) && w >= 0 ? w : 1;
    }
    entry.split = split;

    // Compute overrides relative to lab decisions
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
      throw new Error('Choose one winning arm (a variant or control).');
    }
  }

  const approvals = readJson(dir, 'approvals.json', {});
  approvals[gate] = entry;
  writeJson(dir, 'approvals.json', approvals);
  return approvals;
}

export async function fetchShopResults(runId) {
  const url = `${SHOP_URL.replace(/\/$/, '')}/api/results?run_id=${encodeURIComponent(runId)}`;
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
