// Console end-to-end test (Playwright). Starts its own console on CONSOLE_PORT (default 4741) with a temp RUNS_DIR,
// STAGES=stub and a temp EXPERIMENT_FILE, plus a mock shop results API, then:
//   1. creates a run from the "Connect your shop" card,
//   2. completes all four approvals through the approval panels until the run is done,
//   3. screenshots every view at 1440x900 into console/test/shots/,
//   4. if a real sample run is available (SAMPLE_RUN_DIR, default runs/int-1 in this or the main checkout),
//      copies it into the temp RUNS_DIR (read-only source) and screenshots its competitors, captures, patterns,
//      variant detail, lab and go-live approval. That copy is never approved and its runner is never started.
//   5. explain mode (toggle, numbered callouts, a card whose run file opens), How it works, live-number wording,
//      Done within 2 s of approving the winner, the manual no-cache refresh;
//   6. on a copy of the deployed run prod-e2e-202611132215 (PROD_RUN_DIR) with its variant folders copied into a
//      temp SHOP_VARIANTS_DIR: the variant Code tab and its GitHub links, and the screenshot gallery
//      (← / →, arrow buttons, click halves, zoom, Esc, swipe on a touch screen).
// Usage: node console/test/e2e.js        (never uses ports 3000/3100; stops everything it starts)
import '../../lib/env.js';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { ROOT } from '../../lib/env.js';

const PORT = Number(process.env.CONSOLE_PORT || 4741);
const SHOP_PORT = Number(process.env.MOCK_SHOP_PORT || PORT + 1);
if ([3000, 3100].includes(PORT) || [3000, 3100].includes(SHOP_PORT)) throw new Error('Ports 3000/3100 belong to the deployed system');
if (PORT < 4700) throw new Error('Use CONSOLE_PORT >= 4700 for tests');
const BASE_URL = `http://127.0.0.1:${PORT}`;
const SHOTS_DIR = path.join(ROOT, 'console/test/shots');
const PUBLIC_SHOP_URL = process.env.PUBLIC_SHOP_URL || 'https://shop.bdycot.com';
const VIEWPORT = { width: 1440, height: 900 };

function mainCheckoutRoot() {
  try {
    const g = fs.readFileSync(path.join(ROOT, '.git'), 'utf8').match(/gitdir:\s*(.+)/);
    return g ? path.resolve(ROOT, g[1].trim(), '..', '..', '..') : null;
  } catch {
    return null;
  }
}
const SAMPLE_RUN_DIR = [process.env.SAMPLE_RUN_DIR, path.join(ROOT, 'runs/int-1'), mainCheckoutRoot() && path.join(mainCheckoutRoot(), 'runs/int-1')].find(
  (d) => d && fs.existsSync(path.join(d, 'brief.json')),
);
// A deployed run whose verified variants were pushed to GitHub (publish.json), plus the shop folder holding its
// variant code. Both are copied (read-only sources); the copy is never approved and its runner never started.
const PROD_ID = 'prod-e2e-202611132215';
const PROD_RUN_DIR = [process.env.PROD_RUN_DIR, path.join(ROOT, 'runs', PROD_ID), mainCheckoutRoot() && path.join(mainCheckoutRoot(), 'runs', PROD_ID)].find(
  (d) => d && fs.existsSync(path.join(d, 'publish.json')),
);
const PROD_VARIANTS_DIR = [process.env.PROD_VARIANTS_DIR, mainCheckoutRoot() && path.join(mainCheckoutRoot(), 'shop/variants'), path.join(ROOT, 'shop/variants')].find(
  (d) => d && PROD_RUN_DIR && fs.readdirSync(path.join(PROD_RUN_DIR, 'variants')).some((f) => f.endsWith('.json') && fs.existsSync(path.join(d, f.replace(/\.json$/, ''), 'variant.json'))),
);

// ---------- mock shop: /api/results computed from the experiment file the runner writes ----------
function wilson(k, n) {
  if (!n) return [0, 0];
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
const FAKE = [
  [64, 7],
  [61, 13],
  [59, 9],
  [57, 6],
  [60, 10],
];
function startMockShop(expFile) {
  const srv = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname !== '/api/results') return res.end('{}');
    let exp = null;
    try {
      exp = JSON.parse(fs.readFileSync(expFile, 'utf8'));
    } catch {
      // no experiment yet
    }
    const runId = url.searchParams.get('run_id');
    const ids = exp && exp.run_id === runId ? exp.arms.map((a) => a.variant_id) : ['control'];
    const arms = ids.map((variant_id, i) => {
      const [visitors, atc] = exp && exp.run_id === runId ? FAKE[i % FAKE.length] : [0, 0];
      const [lo, hi] = wilson(atc, visitors);
      return { variant_id, visitors, views: Math.round(visitors * 1.6), add_to_cart: atc, checkout: Math.floor(atc / 2), rate: visitors ? atc / visitors : 0, ci_low: lo, ci_high: hi };
    });
    res.end(JSON.stringify({ arms, metric: 'add_to_cart', updated_at: new Date().toISOString() }));
  });
  return new Promise((resolve) => srv.listen(SHOP_PORT, '127.0.0.1', () => resolve(srv)));
}

async function waitForServer(timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if ((await fetch(`${BASE_URL}/healthz`)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Console server did not respond on ${BASE_URL} within ${timeoutMs}ms`);
}

async function settle(page) {
  // Let polling render, fonts load and visible images finish decoding.
  await page.waitForTimeout(700);
  await page.evaluate(() => document.fonts.ready);
  await page
    .waitForFunction(() => [...document.images].filter((i) => i.loading !== 'lazy' || i.getBoundingClientRect().top < innerHeight).every((i) => i.complete), null, { timeout: 8000 })
    .catch(() => {});
}
async function shot(page, name) {
  await page.waitForSelector('.toast', { state: 'detached', timeout: 6000 }).catch(() => {});
  await settle(page);
  await page.screenshot({ path: path.join(SHOTS_DIR, `${name}.png`) });
  console.log(`  shot ${name}.png`);
}
/** Scroll so `selector` sits just under the sticky top bar. */
async function scrollTo(page, selector, offset = 72) {
  await page.evaluate(
    ([sel, off]) => {
      const el = document.querySelector(sel);
      if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - off);
    },
    [selector, offset],
  );
  await page.waitForTimeout(250);
}
const feedCount = (page) => page.locator('#feed > li').count();

async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  for (const f of fs.readdirSync(SHOTS_DIR)) if (f.endsWith('.png')) fs.unlinkSync(path.join(SHOTS_DIR, f));

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'console-e2e-'));
  const runsDir = path.join(tmpRoot, 'runs');
  const expFile = path.join(tmpRoot, 'experiment.json');
  fs.mkdirSync(runsDir, { recursive: true });
  const sampleId = SAMPLE_RUN_DIR ? path.basename(SAMPLE_RUN_DIR) : null;
  const variantsDir = path.join(tmpRoot, 'shop-variants');
  fs.mkdirSync(variantsDir, { recursive: true });
  const prodId = PROD_RUN_DIR ? path.basename(PROD_RUN_DIR) : null;
  if (PROD_RUN_DIR) {
    fs.cpSync(PROD_RUN_DIR, path.join(runsDir, prodId), { recursive: true, preserveTimestamps: true, filter: (src) => !/runner\.(lock|pid)$/.test(src) });
    for (const f of fs.readdirSync(path.join(PROD_RUN_DIR, 'variants')).filter((x) => x.endsWith('.json'))) {
      const src = PROD_VARIANTS_DIR && path.join(PROD_VARIANTS_DIR, f.replace(/\.json$/, ''));
      if (src && fs.existsSync(src)) fs.cpSync(src, path.join(variantsDir, path.basename(src)), { recursive: true, preserveTimestamps: true });
    }
    console.log(`Deployed run copied (read-only source): ${PROD_RUN_DIR}; variant code from ${PROD_VARIANTS_DIR || '(none found)'}`);
  } else {
    console.log(`No ${PROD_ID} run found; skipping the Code tab and gallery checks on real data.`);
  }
  if (SAMPLE_RUN_DIR) {
    fs.cpSync(SAMPLE_RUN_DIR, path.join(runsDir, sampleId), {
      recursive: true,
      filter: (src) => !/runner\.(lock|pid)$/.test(src),
    });
    console.log(`Sample run copied (read-only source): ${SAMPLE_RUN_DIR}`);
  } else {
    console.log('No sample run found; skipping the real-data screenshots.');
  }

  const shop = await startMockShop(expFile);
  const serverProc = spawn(process.execPath, [path.join(ROOT, 'console/server.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      CONSOLE_PORT: String(PORT),
      RUNS_DIR: runsDir,
      CACHE_DIR: path.join(tmpRoot, 'cache'),
      STAGES: 'stub',
      EXPERIMENT_FILE: expFile,
      SHOP_URL: `http://127.0.0.1:${SHOP_PORT}`,
      PUBLIC_SHOP_URL,
      SHOP_VARIANTS_DIR: variantsDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stderr.on('data', (d) => process.stderr.write(`[console] ${d}`));

  const problems = [];
  let browser;
  let runId;
  try {
    await waitForServer();
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && problems.push(`console error: ${m.text()}`));
    page.on('request', (r) => {
      const u = r.url();
      if (!u.startsWith(BASE_URL) && !u.startsWith('data:')) problems.push(`external request: ${u}`);
    });

    // 1. Overview: connect your shop
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.fill('#shop_url', 'poteca-demo.ro');
    await shot(page, '01-overview');
    await page.click('.disclosure > summary');
    await page.fill('#category', 'trail running shoes');
    await page.fill('#known_competitors', 'https://a.test\nhttps://b.test\nhttps://c.test');
    runId = `e2e-${Date.now().toString(36)}`;
    await page.fill('#run_id', runId);
    await page.click('#shop_url');
    await scrollTo(page, '.onboard');
    await shot(page, '01b-overview-connect-your-shop');

    await Promise.all([page.waitForURL(`**/runs/${runId}`), page.click('form[data-form="new-run"] button[type="submit"]')]);

    // 2. Competitors gate
    await page.waitForSelector('.turn [data-gate="competitors"]', { timeout: 20000 });
    const n0 = await feedCount(page);
    assert.ok(n0 >= 3, `Expected >= 3 activity entries at the competitors gate, got ${n0}`);
    assert.equal(await page.locator('.pnode--waiting').count(), 1, 'One pipeline node should need the user');
    await shot(page, '02-run-pipeline-and-activity');

    await page.click('.turn [data-gate="competitors"]');
    await page.waitForSelector('[data-panel="competitors"]');
    await page.fill('#appr-by', 'judge-demo');
    await page.fill('#appr-comment', 'All three look like us');
    await shot(page, '03-approval-competitors');
    await page.click('[data-panel="competitors"] [data-action="approve"]');
    await page.waitForSelector('.toast');
    await page.waitForSelector('[data-panel]', { state: 'detached' });

    // 3. Patterns gate
    await page.waitForSelector('.turn [data-gate="patterns"]', { timeout: 20000 });
    const n1 = await feedCount(page);
    assert.ok(n1 > n0, `Activity should grow after the competitors approval (${n0} -> ${n1})`);
    assert.ok((await page.locator('#feed').innerText()).includes('judge-demo approved 3 shops'), 'The approval shows in the activity feed');
    await page.click('.turn [data-gate="patterns"]');
    await page.waitForSelector('[data-panel="patterns"]');
    assert.equal(await page.locator('[data-panel="patterns"] .pattern.is-blocked input[disabled]').count(), 1, 'The needs_facts idea cannot be picked');
    assert.equal(await page.inputValue('#appr-by'), 'judge-demo', 'Approver name is remembered');
    const imgsOk = await page.evaluate(() => [...document.querySelectorAll('[data-panel="patterns"] .pattern__ev img')].every((i) => i.complete && i.naturalWidth > 0));
    assert.ok(imgsOk, 'Evidence crops load');
    await shot(page, '04-approval-patterns');
    await page.click('[data-panel="patterns"] [data-action="approve"]');
    await page.waitForSelector('[data-panel]', { state: 'detached' });

    // 4. Go-live gate (after builds with a retried check, the A/A check and revise rounds)
    await page.waitForSelector('.turn [data-gate="golive"]', { timeout: 30000 });
    const n2 = await feedCount(page);
    assert.ok(n2 > n1, `Activity should grow after the patterns approval (${n1} -> ${n2})`);
    const feedText = await page.locator('#feed').innerText();
    for (const s of ['A/A check', 'Retry', 'Revise', 'Promote']) assert.ok(feedText.includes(s), `Activity should include "${s}"`);

    // 4a. Explain mode: toggle, numbered callouts, a card with run files that open in the artifact viewer
    assert.equal(await page.locator('.xp[data-xp]').count(), 0, 'No callouts while explain mode is off');
    await page.click('.xp-toggle');
    await page.waitForSelector('.xp[data-xp="pipeline"]');
    const markers = await page.locator('#app .xp[data-xp]').count();
    assert.ok(markers >= 6, `Explain mode should mark the main regions, got ${markers}`);
    assert.equal(await page.getAttribute('.xp-toggle', 'aria-pressed'), 'true');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, '19-explain-run-page');
    await page.click('.xp[data-xp="pipeline"]');
    await page.waitForSelector('.xp-card[data-xp-card="pipeline"]');
    const pipelineN = (await page.$$eval('#app .xp[data-xp]', (els) => els.map((e) => e.dataset.xp))).indexOf('pipeline') + 1;
    assert.equal(await page.locator('.xp-card__n').innerText(), String(pipelineN), 'The card number matches the callout (screen order)');
    assert.ok((await page.locator('.xp-card__foot').innerText()).includes(`${pipelineN} of ${markers}`));
    const card = await page.locator('.xp-card').innerText();
    for (const t of ['The pipeline', 'How the agent made it', 'How to read it', 'log.jsonl']) assert.ok(card.includes(t), `Callout card should say "${t}"`);
    const cardBox = await page.locator('.xp-card').boundingBox();
    assert.ok(cardBox.x >= 0 && cardBox.y >= 0 && cardBox.x + cardBox.width <= VIEWPORT.width && cardBox.y + cardBox.height <= VIEWPORT.height, 'Callout card stays inside the window');
    await shot(page, '20-explain-callout-card');
    await page.click('.xp-card [data-action="xp-step"][data-dir="1"]');
    await page.waitForFunction(() => document.querySelector('.xp-card')?.dataset.xpCard !== 'pipeline', null, { timeout: 3000 });
    await page.click('.xp-card [data-action="xp-step"][data-dir="-1"]');
    await page.waitForSelector('.xp-card[data-xp-card="pipeline"]');
    await page.click('.xp-card .xp-file[data-file-path="log.jsonl"]');
    await page.waitForFunction(() => document.getElementById('artifact-modal-body')?.innerText.includes('wait_approval'), null, { timeout: 5000 });
    assert.equal(await page.locator('.xp-card').count(), 0, 'The card closes when its file opens');
    await page.click('#artifact-modal-close');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.xp[data-xp="pipeline"]');
    assert.equal(await page.getAttribute('.xp-toggle', 'aria-pressed'), 'true', 'Explain mode is remembered');
    await page.keyboard.press('?');
    await page.waitForSelector('.xp[data-xp]', { state: 'detached' });

    await page.click('.turn [data-gate="golive"]');
    await page.waitForSelector('[data-panel="golive"]');
    await page.fill('[data-weight="control"]', '2');
    await page.click('#appr-comment');
    await shot(page, '05-approval-golive');
    await page.click('[data-panel="golive"] [data-action="approve"]');
    await page.waitForSelector('[data-panel]', { state: 'detached' });

    // 5. Live test + winner gate. Simulate the shop's kill switch pausing one arm (it writes experiment.json).
    await page.waitForSelector('.turn [data-gate="winner"]', { timeout: 20000 });
    const exp = JSON.parse(fs.readFileSync(expFile, 'utf8'));
    assert.equal(exp.run_id, runId);
    const golive = JSON.parse(fs.readFileSync(path.join(runsDir, runId, 'approvals.json'), 'utf8')).golive;
    assert.equal(golive.split.control, 2, 'Traffic weight for control is recorded');
    if (exp.arms.length > 2) {
      exp.arms[exp.arms.length - 1].paused = true;
      exp.updated_at = new Date().toISOString();
      fs.writeFileSync(expFile, JSON.stringify(exp, null, 2));
    }
    await page.click('.pnode[data-key="live"] button');
    await page.waitForSelector('.arm .bignum');
    await page.waitForFunction(() => document.querySelectorAll('.arm.is-paused').length >= 1, null, { timeout: 8000 });
    await page.waitForFunction(() => !document.querySelector('.view--live')?.innerText.includes('Loading live results'), null, { timeout: 8000 });
    await shot(page, '07-live-test');
    await page.waitForSelector('.view--live .noise');
    const liveText = await page.locator('.view--live').innerText();
    assert.match(liveText, /Likely between \d+\.\d% and \d+\.\d%/, 'Each live card states its range in plain words');
    assert.match(liveText, /With \d+ visitors per version, differences under \d+\.\d points are noise/, 'The live view warns about noise');
    for (const t of ['Visitors', 'Page views', 'Added to cart', 'How to read the cards']) assert.ok(liveText.includes(t), `Live view should explain "${t}"`);
    await scrollTo(page, '.arms');
    await shot(page, '07b-live-cards');

    await page.click('.turn [data-gate="winner"]');
    await page.waitForSelector('[data-panel="winner"] .arm--pick');
    await page.click('[data-panel="winner"] .arm--pick[data-key="v-p1-banner"]');
    await shot(page, '06-approval-winner');
    // 6. Done must show almost instantly: the POST answers with fresh state, then the page polls every 250 ms.
    const t0 = Date.now();
    await page.click('[data-panel="winner"] [data-action="approve"]');
    await page.waitForSelector('#run-status-badge[data-status="done"]', { timeout: 2000 });
    const doneMs = Date.now() - t0;
    console.log(`  winner approved -> Done shown in ${doneMs} ms`);
    assert.ok(doneMs < 2000, `Done should appear within 2 s of approving the winner, took ${doneMs} ms`);
    await page.waitForSelector('[data-panel]', { state: 'detached' });
    const n3 = await feedCount(page);
    assert.ok(n3 > n2, `Activity should grow to done (${n2} -> ${n3})`);
    assert.equal(await page.locator('.pnode--done').count(), 7, 'Every pipeline node is green when done');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, '08-run-done');

    // Manual refresh: a no-cache reload of the state
    const fresh = page.waitForResponse((r) => r.url().includes(`/api/runs/${runId}/state?fresh=1`));
    await page.click('.topbar__refresh');
    assert.equal((await fresh).headers()['cache-control'], 'no-store');

    // 6b. How it works, filled with this run's numbers
    await page.click('.sidebar a[href^="/how"]');
    await page.waitForSelector('.loop__grid');
    await page.waitForSelector('.how__run');
    const how = await page.locator('.page--how').innerText();
    for (const t of ['Discover', 'Capture', 'Patterns', 'Build', 'Lab', 'Live', 'Winner', 'Your approval 4 of 4', 'Where things live', 'variants/' + runId, 'P(better)', 'Confidence interval', 'Needs facts', 'This run']) {
      assert.ok(how.includes(t), `How it works should mention "${t}"`);
    }
    assert.equal(await page.locator('.loop__gate').count(), 4, 'The four approvals are marked on the loop');
    await shot(page, '21-how-it-works');
    await scrollTo(page, '.how-cols');
    await shot(page, '21b-how-it-works-steps');
    await page.goto(`${BASE_URL}/runs/${runId}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#run-status-badge[data-status="done"]');

    // 7. Agent log with artifacts; file viewer; traversal blocked
    await page.click('.nav--run a[href$="/log"]');
    await page.waitForSelector('.feed--wide');
    await page.click('a.file-link[data-file-path="brief.json"]');
    await page.waitForSelector('#artifact-modal');
    await page.waitForFunction((id) => document.getElementById('artifact-modal-body')?.innerText.includes(id), runId, { timeout: 5000 });
    await page.click('#artifact-modal-close');
    await shot(page, '09-agent-log');
    const traversal = await fetch(`${BASE_URL}/runs/${runId}/files/..%2F..%2Fpackage.json`);
    assert.ok(!traversal.ok && traversal.status >= 400, `Path traversal must be blocked, got HTTP ${traversal.status}`);

    // 8. Contracts of the finished run
    const validateOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts/validate-run.js'), runId], {
      cwd: ROOT,
      env: { ...process.env, RUNS_DIR: runsDir },
      encoding: 'utf8',
    }).trim();
    console.log(`validate-run.js ${runId}: ${validateOut}`);
    assert.ok(/^(\d+)\/\1 valid$/.test(validateOut), `Unexpected validate output: ${validateOut}`);

    // 9. Real-data views from the copied sample run
    if (sampleId) {
      const base = `${BASE_URL}/runs/${sampleId}`;
      await page.goto(`${base}/competitors`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.site');
      await shot(page, '10-sample-competitors');
      await scrollTo(page, '.grid-2.block');
      await shot(page, '10b-sample-filtered-out');

      await page.goto(`${base}/capture`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.capture-grid');
      await scrollTo(page, '.stage');
      await shot(page, '11-sample-captures');

      await page.goto(`${base}/patterns`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.pattern');
      await scrollTo(page, '.stage');
      await shot(page, '12-sample-patterns');

      await page.goto(`${base}/variants`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.variants-table');
      const revised = await page.evaluate(() => {
        const s = window.__STATE__.run;
        return Object.values(s.lab.results).find((r) => r.history?.length)?.variant_id || Object.keys(s.phases)[0];
      });
      await page.click(`tr[data-variant="${revised}"]`);
      await scrollTo(page, '.variant-detail');
      await shot(page, '13-sample-variant-detail');

      await page.goto(`${base}/lab`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.pgrid');
      await scrollTo(page, '.stage');
      await shot(page, '14-sample-lab-fairness-and-shoppers');
      await page.click(`.tab[data-variant="${revised}"]`);
      await page.waitForSelector(`.lab-main[data-key^="lab-${revised}-"] button.ptile.is-selected`, { timeout: 8000 });
      const tiles = await page.locator(`.lab-main[data-key^="lab-${revised}-"] button.ptile`).count();
      assert.ok(tiles >= 4, `Persona tiles should render from the votes file, got ${tiles}`);
      await page.locator('.lab-main button.ptile.ptile--control').first().click().catch(() => {});
      await scrollTo(page, '.tabs');
      await shot(page, '15-sample-lab-revised-variant');
      await scrollTo(page, '.lab-main + .card');
      await shot(page, '16-sample-lab-evidence-and-history');

      const sample = await (await fetch(`${BASE_URL}/api/runs/${sampleId}/state`)).json();
      if (sample.pendingGate) {
        await page.goto(`${base}?approve=${sample.pendingGate}`, { waitUntil: 'networkidle' });
        await page.waitForSelector(`[data-panel="${sample.pendingGate}"]`);
        await shot(page, `17-sample-approval-${sample.pendingGate}`);
      }
      const after = JSON.parse(fs.readFileSync(path.join(runsDir, sampleId, 'approvals.json'), 'utf8'));
      const before = JSON.parse(fs.readFileSync(path.join(SAMPLE_RUN_DIR, 'approvals.json'), 'utf8'));
      assert.deepEqual(Object.keys(after), Object.keys(before), 'The sample run copy was not approved by the test');
    }

    // 9b. The deployed run: variant Code tab with GitHub links, and the screenshot gallery
    if (prodId) {
      const publish = JSON.parse(fs.readFileSync(path.join(PROD_RUN_DIR, 'publish.json'), 'utf8'));
      await page.goto(`${BASE_URL}/runs/${prodId}/variants`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.variants-table');
      const vid = await page.evaluate(() => Object.keys(window.__STATE__.run.phases)[0]);
      await page.click('#variant-code-tab');
      await page.waitForSelector('.codeview__lines li', { timeout: 8000 });
      const names = await page.$$eval('.codefile__name', (els) => els.map((e) => e.textContent));
      assert.equal(names[0], 'variant.json', `variant.json comes first, got ${names.join(', ')}`);
      assert.ok(names.some((n) => n.endsWith('.html')) && names.includes('style.css'), `Code tab lists the variant files: ${names.join(', ')}`);
      const entry = Object.entries(publish.variants).find(([k]) => k.startsWith(`${vid}@`))?.[1];
      assert.equal(await page.getAttribute('#code-gh-link', 'href'), entry.url, 'View on GitHub points at the published folder');
      assert.equal(await page.getAttribute('#code-commit-link', 'href'), entry.commit_url, 'View commit points at the commit');
      await page.click('.codefile[data-file="style.css"]');
      await page.waitForFunction(() => document.querySelector('.codebox__name')?.textContent === 'style.css');
      assert.ok((await page.locator('.codeview .t-prop').count()) > 3, 'CSS is coloured locally');
      await scrollTo(page, '.variant-detail');
      await shot(page, '22-variant-code-tab');

      // Gallery over the capture grid (reading order: site by site, page by page)
      await page.goto(`${BASE_URL}/runs/${prodId}/capture`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.capture-grid .shot__frame');
      const thumbs = await page.locator('.capture-grid [data-action="lightbox"]').count();
      await page.locator('.capture-grid [data-action="lightbox"]').first().click();
      await page.waitForSelector('.lightbox #lb-img');
      const count = () => page.locator('#lb-count').innerText();
      const caption = () => page.locator('#lb-caption').innerText();
      assert.equal(await count(), `1 / ${thumbs}`);
      const cap1 = await caption();
      assert.match(cap1, / · Home page$/, `Caption says site and page: ${cap1}`);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction((n) => document.getElementById('lb-count')?.innerText === `3 / ${n}`, thumbs, { timeout: 3000 });
      const cap3 = await caption();
      assert.notEqual(cap3, cap1, 'Caption follows the image');
      assert.match(cap3, / · Product page$/, `Third image is the product page of the same site: ${cap3}`);
      assert.match(await page.getAttribute('.lb__tool[target="_blank"]', 'href'), /\/files\/captures\/.+\.png$/, 'Open original links the file');
      await page.waitForFunction(() => document.getElementById('lb-img')?.complete);
      await shot(page, '23-gallery-open');
      await page.click('.lb__nav--next');
      await page.waitForFunction((n) => document.getElementById('lb-count')?.innerText === `4 / ${n}`, thumbs);
      const img = await page.locator('#lb-img').boundingBox();
      await page.mouse.click(img.x + img.width * 0.2, img.y + Math.min(img.height, 600) / 2);
      await page.waitForFunction((n) => document.getElementById('lb-count')?.innerText === `3 / ${n}`, thumbs);
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction((n) => document.getElementById('lb-count')?.innerText === `${n} / ${n}`, thumbs);
      await page.keyboard.press('z');
      await page.waitForSelector('.lightbox.is-zoomed');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.lightbox', { state: 'detached' });
      const after = fs.readdirSync(path.join(runsDir, prodId)).sort();
      assert.ok(!after.includes('runner.pid') && !after.includes('runner.lock'), 'The deployed run copy was never started');
    }

    // 10. Phone width sanity: no horizontal page scroll on the run page
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await phone.goto(`${BASE_URL}/runs/${runId}/live`, { waitUntil: 'networkidle' });
    await phone.waitForSelector('.runhead');
    await settle(phone);
    const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `Phone layout scrolls sideways by ${overflow}px`);
    await phone.screenshot({ path: path.join(SHOTS_DIR, '18-phone-live-test.png') });
    await phone.close();

    // 10b. Swipe through the gallery on a touch screen
    if (prodId) {
      const touchCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
      const tp = await touchCtx.newPage();
      tp.on('pageerror', (e) => problems.push(`page error (touch): ${e.message}`));
      await tp.goto(`${BASE_URL}/runs/${prodId}/capture`, { waitUntil: 'networkidle' });
      await tp.locator('.capture-grid [data-action="lightbox"]').first().tap();
      await tp.waitForSelector('.lightbox #lb-img');
      const cdp = await touchCtx.newCDPSession(tp);
      const swipe = async (x0, x1) => {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: 420 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: (x0 + x1) / 2, y: 424 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1, y: 428 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      };
      await swipe(320, 80);
      await tp.waitForFunction(() => document.getElementById('lb-count')?.innerText.startsWith('2 / '), null, { timeout: 3000 });
      await swipe(80, 320);
      await tp.waitForFunction(() => document.getElementById('lb-count')?.innerText.startsWith('1 / '), null, { timeout: 3000 });
      await tp.waitForTimeout(400);
      await tp.screenshot({ path: path.join(SHOTS_DIR, '24-phone-gallery.png') });
      console.log('  shot 24-phone-gallery.png (swiped next and back)');
      await touchCtx.close();
    }

    assert.deepEqual(problems, [], `Browser problems:\n${problems.join('\n')}`);
    console.log(`E2E PASS: run=${runId}, activity entries=${n3}, shots in ${SHOTS_DIR}`);
  } finally {
    if (browser) await browser.close();
    serverProc.kill('SIGTERM');
    await new Promise((r) => shop.close(r));
    // Stop the stub runner the console spawned for the test run.
    for (const f of ['runner.pid', 'runner.lock']) {
      try {
        const raw = fs.readFileSync(path.join(runsDir, runId || '-', f), 'utf8').trim();
        const pid = Number(raw.startsWith('{') ? JSON.parse(raw).pid : raw);
        if (pid > 0) process.kill(pid, 'SIGTERM');
      } catch {
        // already gone
      }
    }
    await new Promise((r) => setTimeout(r, 300));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
