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
  saveApproval,
  addBackCompetitor,
  resolveRunFile,
  fetchShopResults,
  runShop,
  readExperiment,
  readPersonas,
  readRunPersonas,
  suggestRunId,
  readVariantCode, stopRun } from './lib/run-state.js';
import { renderShell } from './lib/shell.js';
import { listShops } from '../lib/shops.js';
import { HISTORY_DIR } from '../lib/history.js';
import { detectShops, localUrlFor } from './lib/shop-directory.js';
import { shopsPage } from './lib/shops-page.js';
import { thumbnail, staleThumbnail, closeThumbs, PLACEHOLDER_SVG } from './lib/thumbs.js';
import { historyPage } from './lib/history-view.js';
import { publicConnections, connectVercel, disconnectVercel, listVercelProjects, ConnectionError } from './lib/connections.js';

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

const VIEWS = ['overview', 'competitors', 'capture', 'patterns', 'research', 'variants', 'lab', 'live', 'log'];
const SHOP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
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
  // The earlier layout is back: the Overview (/) holds the new-run form; old /new and /shops links redirect there.
  app.get(['/new', '/shops'], (req, res) => res.redirect(302, `/${req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''}`));
  app.get('/runs', page);
  app.get('/how', page);
  app.get('/history', page);
  app.get('/connections', page);
  app.get('/runs/:id', page);
  app.get(`/runs/:id/:view(${VIEWS.join('|')})`, page);

  // ---------- JSON API ----------
  app.get('/api/runs', (req, res) => {
    const runs = listAllRuns();
    res.set('Cache-Control', 'no-store');
    res.json({
      runs,
      // A failed run never needs an approval: it shows as Failed with a Resume action instead.
      actionRequired: runs.filter((r) => r.pendingGate && r.status !== 'error').map((r) => ({ run_id: r.run_id, gate: r.pendingGate })),
      failed: runs.filter((r) => r.status === 'error').map((r) => ({ run_id: r.run_id, error: r.error })),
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

  // ?fresh=1 skips every server-side cache ("Reload data" in the agent log, and the first read after an approval).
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

  // The owner adds a site the agent left out back to the competitors list (only while that gate waits). JSON only.
  app.post('/api/runs/:id/competitors/add-back', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
    if (!runExists(req.params.id)) return res.status(404).json({ error: 'Run not found' });
    try {
      const r = addBackCompetitor(req.params.id, req.body || {});
      res.json({ ok: true, ...r, state: getRunState(req.params.id, { fresh: true }) });
    } catch (err) {
      res.status(409).json({ error: err.message });
    }
  });

  app.post('/api/runs/:id/stop', async (req, res) => {
    if (!runExists(req.params.id)) return res.status(404).json({ error: 'Run not found' });
    try {
      await stopRun(req.params.id, { by: req.body?.by, reason: req.body?.reason });
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, state: getRunState(req.params.id, { fresh: true }) });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  app.post('/api/runs/:id/resume', (req, res) => {
    const brief = readJson(runDir(req.params.id), 'brief.json', null);
    if (!brief) return res.status(404).json({ error: 'Run not found' });
    res.json(startRunner(req.params.id, { offline: Boolean(brief.options?.offline) }));
  });

  app.get('/api/runs/:id/results', async (req, res) => {
    if (!runExists(req.params.id)) return res.status(404).json({ error: 'Run not found' });
    res.set('Cache-Control', 'no-store');
    res.json(await liveResults(req.params.id));
  });

  app.get('/api/personas', (req, res) => res.json(readPersonas()));
  // The shopper panel of one run (lab/personas/pool.json; the old fixed pool for runs scored before per-shop panels).
  app.get('/api/runs/:id/personas', (req, res) => {
    if (!runExists(req.params.id)) return res.status(404).json({ error: 'Run not found' });
    res.set('Cache-Control', 'no-store');
    res.json(readRunPersonas(req.params.id));
  });

  // ---------- shops ----------
  // The Shops page: shops on this server (health, builtins, adopted, runs) and external sites.
  app.get('/api/shops', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      res.json(await shopsPage());
    } catch (err) {
      res.status(500).json({ error: `Could not list the shops: ${err.message}` });
    }
  });
  // Shops on this server for the "Start a run" picker (no run data).
  app.get('/api/shops/detect', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ shops: await detectShops({ fresh: req.query.fresh === '1' }) });
  });
  // Live thumbnail of a shop's home page, cached 10 minutes on disk. A placeholder when it cannot be taken.
  app.get('/api/shops/:id/thumb', async (req, res) => {
    const shop = SHOP_ID.test(req.params.id) ? listShops().find((s) => s.id === req.params.id) : null;
    if (!shop) return res.status(404).json({ error: 'Unknown shop' });
    let file = null;
    try {
      file = await thumbnail(shop.id, localUrlFor(shop));
    } catch {
      file = staleThumbnail(shop.id);
    }
    res.set('X-Content-Type-Options', 'nosniff');
    if (!file) return res.set('Cache-Control', 'no-store').type('image/svg+xml').send(PLACEHOLDER_SVG);
    res.set('Cache-Control', 'private, max-age=60');
    res.type('image/jpeg').sendFile(file);
  });

  // ---------- history book (read-only; the runner writes it) ----------
  app.get('/api/history', (req, res) => {
    let ledgers = [];
    try {
      ledgers = fs.readdirSync(HISTORY_DIR).filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, -6));
    } catch {
      // no ledger yet
    }
    const shops = listShops().map((s) => ({ id: s.id, name: s.name, vertical: s.vertical, has_history: ledgers.includes(s.id) }));
    for (const id of ledgers) if (SHOP_ID.test(id) && !shops.some((s) => s.id === id)) shops.push({ id, name: id, vertical: '', has_history: true });
    res.set('Cache-Control', 'no-store');
    res.json({ shops });
  });
  app.get('/api/history/:shopId', (req, res) => {
    if (!SHOP_ID.test(req.params.shopId)) return res.status(400).json({ error: 'Not a shop id' });
    res.set('Cache-Control', 'no-store');
    const shop = listShops().find((s) => s.id === req.params.shopId);
    res.json({ ...historyPage(req.params.shopId), shop: shop ? { id: shop.id, name: shop.name, vertical: shop.vertical, public_url: shop.public_url } : { id: req.params.shopId, name: req.params.shopId } });
  });

  // ---------- connections (Vercel). The token goes in, never out. JSON only, so a cross-site form cannot post here. ----------
  const jsonOnly = (req, res, next) => (req.is('application/json') ? next() : res.status(415).json({ error: 'Send JSON.' }));
  const connErr = (res, err) => res.status(err instanceof ConnectionError ? err.status : 500).json({ error: err instanceof ConnectionError ? err.message : 'Something went wrong on the server.' });
  app.get('/api/connections', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(publicConnections());
  });
  app.post('/api/connections/vercel', jsonOnly, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      res.json(await connectVercel({ token: req.body?.token, team: req.body?.team }));
    } catch (err) {
      connErr(res, err);
    }
  });
  app.delete('/api/connections/vercel', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(disconnectVercel());
  });
  app.get('/api/connections/vercel/projects', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      res.json(await listVercelProjects({ fresh: req.query.fresh === '1' }));
    } catch (err) {
      connErr(res, err);
    }
  });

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
  const server = app.listen(PORT, () => {
    console.log(`Console listening on http://localhost:${PORT}`);
  });
  // Exit promptly on stop: close the thumbnail browser first (at most 2 s), then leave.
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.once(sig, () => {
      setTimeout(() => process.exit(0), 2000).unref();
      server.close();
      closeThumbs().finally(() => process.exit(0));
    });
  }
}
