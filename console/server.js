import '../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { SHOP_URL, PUBLIC_SHOP_URL } from '../lib/env.js';
import { runDir } from '../lib/paths.js';
import { readJson } from '../lib/contracts.js';
import {
  listAllRuns,
  getRunDetail,
  createNewRun,
  startRunner,
  replayRunOffline,
  saveApproval,
  resolveRunFile,
  fetchShopResults,
} from './lib/run-state.js';
import {
  esc,
  fmtTime,
  renderRunsPage,
  renderRunPage,
  renderGatePanel,
  renderTimelineEntry,
  renderFilesPanelInner,
  renderStepperHtml,
  renderWinnerResultsInner,
} from './lib/views.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.CONSOLE_PORT || 3100);

const MIME = {
  '.json': 'application/json; charset=utf-8',
  '.jsonl': 'text/plain; charset=utf-8',
  '.out': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

function renderApprovalsSummary(approvals) {
  return Object.entries(approvals || {})
    .map(
      ([gate, a]) => `<div class="approval-chip ${a.approved ? 'is-ok' : 'is-rej'}">
        <strong>${esc(gate)}</strong>: ${a.approved ? 'Approved' : 'Rejected'} by ${esc(a.by)} at ${esc(fmtTime(a.at))}
        ${a.items?.length ? `(<span class="mono">${esc(a.items.join(', '))}</span>)` : ''}
        ${a.comment ? ` — “${esc(a.comment)}”` : ''}
      </div>`,
    )
    .join('');
}

export function createApp() {
  const app = express();
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());
  app.use('/public', express.static(path.join(__dirname, 'public')));

  app.get('/healthz', (req, res) => {
    res.json({ ok: true });
  });

  app.get('/', (req, res) => {
    const runs = listAllRuns();
    res.send(renderRunsPage({ runs, shopUrl: SHOP_URL, publicShopUrl: PUBLIC_SHOP_URL }));
  });

  app.post('/runs', (req, res) => {
    try {
      const { runId } = createNewRun(req.body || {});
      res.redirect(303, `/runs/${encodeURIComponent(runId)}`);
    } catch (err) {
      const runs = listAllRuns();
      res.status(400).send(
        renderRunsPage({
          runs,
          shopUrl: SHOP_URL,
          publicShopUrl: PUBLIC_SHOP_URL,
          error: err.message,
          formValues: req.body || {},
        }),
      );
    }
  });

  app.get('/runs/:id', async (req, res) => {
    const detail = getRunDetail(req.params.id);
    if (!detail) return res.status(404).send(`Run "${esc(req.params.id)}" not found.`);
    const shopResults = detail.pendingGate === 'winner' ? await fetchShopResults(detail.run_id) : null;
    res.send(renderRunPage(detail, shopResults));
  });

  app.post('/runs/:id/resume', (req, res) => {
    const dir = runDir(req.params.id);
    const brief = readJson(dir, 'brief.json', null);
    if (!brief) return res.status(404).send('Run not found.');
    startRunner(req.params.id, { offline: Boolean(brief.options?.offline) });
    res.redirect(303, `/runs/${encodeURIComponent(req.params.id)}`);
  });

  app.post('/runs/:id/replay', (req, res) => {
    try {
      const { runId } = replayRunOffline(req.params.id);
      res.redirect(303, `/runs/${encodeURIComponent(runId)}`);
    } catch (err) {
      res.status(404).send(err.message);
    }
  });

  app.post('/runs/:id/approve/:gate', async (req, res) => {
    const { id, gate } = req.params;
    try {
      const body = { ...(req.body || {}) };
      if (!body.split && gate === 'golive') {
        const split = {};
        if (body.split_control !== undefined) split.control = Number(body.split_control);
        for (const [k, v] of Object.entries(body)) {
          if (k.startsWith('split_') && k !== 'split_control') {
            split[k.slice(6)] = Number(v);
          }
        }
        if (Object.keys(split).length > 0) body.split = split;
      }
      saveApproval(id, gate, body);
      res.redirect(303, `/runs/${encodeURIComponent(id)}`);
    } catch (err) {
      const detail = getRunDetail(id);
      if (!detail) return res.status(404).send('Run not found.');
      const shopResults = detail.pendingGate === 'winner' ? await fetchShopResults(id) : null;
      res.status(400).send(renderRunPage(detail, shopResults, err.message));
    }
  });

  app.get('/runs/:id/gate', async (req, res) => {
    const detail = getRunDetail(req.params.id);
    if (!detail) return res.status(404).send('');
    const shopResults = detail.pendingGate === 'winner' ? await fetchShopResults(detail.run_id) : null;
    res.send(renderGatePanel(detail, shopResults));
  });

  app.get('/runs/:id/timeline', (req, res) => {
    const detail = getRunDetail(req.params.id);
    if (!detail) return res.status(404).send('');
    const since = Math.max(0, Number(req.query.since) || 0);
    const slice = detail.log.slice(since);
    res.send(slice.map((e, i) => renderTimelineEntry(e, since + i)).join(''));
  });

  app.get('/runs/:id/files-panel', (req, res) => {
    const detail = getRunDetail(req.params.id);
    if (!detail) return res.status(404).send('');
    res.send(renderFilesPanelInner(detail.run_id, detail.files));
  });

  app.get('/runs/:id/winner-results', async (req, res) => {
    const detail = getRunDetail(req.params.id);
    if (!detail) return res.status(404).send('');
    const shopResults = await fetchShopResults(detail.run_id);
    const candidateIds = ['control', ...(detail.approvals?.golive?.items || [])];
    const armsById = Object.fromEntries((shopResults?.arms || []).map((a) => [a.variant_id, a]));
    res.send(renderWinnerResultsInner(detail.run_id, candidateIds, armsById, shopResults));
  });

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
    res.sendFile(abs);
  });

  app.get('/api/runs/:id/state', (req, res) => {
    const detail = getRunDetail(req.params.id);
    if (!detail) return res.status(404).json({ error: 'Run not found' });
    const last = detail.log.at(-1);
    const advancing = Boolean(!detail.pendingGate && last?.decision === 'wait_approval' && last.data?.gate && detail.approvals?.[last.data.gate]);
    res.json({
      run_id: detail.run_id,
      status: detail.status,
      pendingGate: detail.pendingGate,
      advancing,
      runner: detail.runner,
      logCount: detail.log.length,
      filesCount: detail.files.length,
      stepperHtml: renderStepperHtml(detail.stepper),
      approvals: detail.approvals,
      approvalsSummaryHtml: renderApprovalsSummary(detail.approvals),
    });
  });

  app.get('/api/runs/:id/results', async (req, res) => {
    const detail = getRunDetail(req.params.id);
    if (!detail) return res.status(404).json({ error: 'Run not found' });
    const shopResults = await fetchShopResults(detail.run_id);
    res.json(shopResults);
  });

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const app = createApp();
  app.listen(PORT, () => {
    console.log(`Console listening on http://localhost:${PORT}`);
  });
}
