import '../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import { ROOT, SHOP_URL, PUBLIC_SHOP_URL } from '../lib/env.js';
import { runDir } from '../lib/paths.js';
import { readJson } from '../lib/contracts.js';
import {
  listAllRuns,
  getRunState,
  createNewRun,
  startRunner,
  replayRunOffline,
  saveApproval,
  resolveRunFile,
  fetchShopResults,
  runShop,
  readExperiment,
  readPersonas,
  suggestRunId,
  readVariantCode,
} from './lib/run-state.js';
import { renderShell } from './lib/shell.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.CONSOLE_PORT || 3100);
const DESIGN_DIR = path.join(ROOT, 'design/uipath-design-system');

const MIME = {
  '.json': 'application/json; charset=utf-8',
  '.jsonl': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.out': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const VIEWS = ['overview', 'competitors', 'capture', 'patterns', 'variants', 'lab', 'live', 'log'];
const runExists = (id) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(id) && fs.existsSync(path.join(runDir(id), 'brief.json'));

/** Live results joined with the experiment's weights and kill-switch state. */
async function liveResults(runId) {
  const results = await fetchShopResults(runId);
  const exp = readExperiment(runId);
  const arms = exp.run_id === runId ? exp.arms : [];
  return {
    ...results,
    experiment: exp.run_id === runId ? { status: exp.status, winner: exp.winner ?? null, arms } : null,
  };
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());
  app.use('/public', express.static(path.join(__dirname, 'public'), { maxAge: 0, setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));
  // UiPath design system: tokens.css, fonts and component CSS, served locally (no CDN).
  app.use('/ds', express.static(DESIGN_DIR, { maxAge: '1h' }));

  // Build id = start time of this server process; the client reloads itself when it changes (new deploy).
  const BUILD = String(Date.now());
  app.get('/healthz', (req, res) => res.json({ ok: true, build: BUILD }));
  app.get('/api/build', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ build: BUILD }); });

  // ---------- pages (one app shell; the client renders every view) ----------
  const page = (req, res) => {
    const id = req.params.id;
    const notFound = id && !runExists(id);
    res.status(notFound ? 404 : 200).send(renderShell({ shopUrl: SHOP_URL, publicShopUrl: PUBLIC_SHOP_URL }));
  };
  app.get('/', page);
  app.get('/runs', page);
  app.get('/how', page);
  app.get('/runs/:id', page);
  app.get(`/runs/:id/:view(${VIEWS.join('|')})`, page);

  // ---------- JSON API ----------
  app.get('/api/runs', (req, res) => {
    const runs = listAllRuns();
    res.set('Cache-Control', 'no-store');
    res.json({
      runs,
      actionRequired: runs.filter((r) => r.pendingGate).map((r) => ({ run_id: r.run_id, gate: r.pendingGate })),
      suggestedRunId: req.query.shop_url ? suggestRunId(String(req.query.shop_url)) : null,
    });
  });

  app.post('/api/runs', (req, res) => {
    try {
      const { runId, spawned } = createNewRun(req.body || {});
      res.status(201).json({ run_id: runId, runner: spawned });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // ?fresh=1 skips every server-side cache (the manual refresh button and the first read after an approval).
  app.get('/api/runs/:id/state', (req, res) => {
    const state = runExists(req.params.id) ? getRunState(req.params.id, { fresh: req.query.fresh === '1' }) : null;
    if (!state) return res.status(404).json({ error: 'Run not found' });
    res.set('Cache-Control', 'no-store');
    res.json(state);
  });

  app.post('/api/runs/:id/approve/:gate', (req, res) => {
    const { id, gate } = req.params;
    try {
      const approvals = saveApproval(id, gate, req.body || {});
      // Answer with the state as it is on disk right now, so the UI can redraw without waiting for its next poll.
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, approvals, state: getRunState(id, { fresh: true }) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/runs/:id/resume', (req, res) => {
    const brief = readJson(runDir(req.params.id), 'brief.json', null);
    if (!brief) return res.status(404).json({ error: 'Run not found' });
    res.json(startRunner(req.params.id, { offline: Boolean(brief.options?.offline) }));
  });

  app.post('/api/runs/:id/replay', (req, res) => {
    try {
      const { runId } = replayRunOffline(req.params.id);
      res.status(201).json({ run_id: runId });
    } catch (err) {
      res.status(404).json({ error: err.message });
    }
  });

  app.get('/api/runs/:id/results', async (req, res) => {
    if (!runExists(req.params.id)) return res.status(404).json({ error: 'Run not found' });
    res.set('Cache-Control', 'no-store');
    res.json(await liveResults(req.params.id));
  });

  app.get('/api/personas', (req, res) => res.json(readPersonas()));

  // Code of one variant this run built, read from the run's shop variants folder (never outside it).
  app.get('/api/runs/:id/variants/:vid/code', (req, res) => {
    const { status, body } = readVariantCode(req.params.id, req.params.vid);
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.status(status).json(body);
  });

  // QR code for the public shop, generated locally.
  app.get('/api/qr.svg', async (req, res) => {
    const target = /^[a-z0-9][a-z0-9-]{0,63}$/.test(String(req.query.run || '')) ? runShop(String(req.query.run)).publicUrl : PUBLIC_SHOP_URL;
    const svg = await QRCode.toString(target, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#182126', light: '#ffffff' } });
    res.type('image/svg+xml').send(svg);
  });

  // ---------- form fallbacks (work without JavaScript) ----------
  app.post('/runs', (req, res) => {
    try {
      const { runId } = createNewRun(req.body || {});
      res.redirect(303, `/runs/${encodeURIComponent(runId)}`);
    } catch (err) {
      res.status(400).type('text/plain').send(err.message);
    }
  });
  app.post('/runs/:id/approve/:gate', (req, res) => {
    try {
      saveApproval(req.params.id, req.params.gate, req.body || {});
      res.redirect(303, `/runs/${encodeURIComponent(req.params.id)}`);
    } catch (err) {
      res.status(400).type('text/plain').send(err.message);
    }
  });

  // ---------- run files (read-only, confined to the run dir) ----------
  app.get('/runs/:id/files/*', (req, res) => {
    const dir = runDir(req.params.id);
    if (!fs.existsSync(dir)) return res.status(404).send('Run not found');
    let relPath;
    try {
      relPath = decodeURIComponent(req.params[0] || '');
    } catch {
      return res.status(400).send('Invalid file path');
    }
    const abs = resolveRunFile(dir, relPath);
    if (!abs) return res.status(403).send('Forbidden or missing file');
    const ext = path.extname(abs).toLowerCase();
    res.type(MIME[ext] || 'application/octet-stream');
    res.set('X-Content-Type-Options', 'nosniff');
    res.sendFile(abs);
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const app = createApp();
  app.listen(PORT, () => {
    console.log(`Console listening on http://localhost:${PORT}`);
  });
}
