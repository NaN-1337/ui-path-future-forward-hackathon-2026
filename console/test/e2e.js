import '../../lib/env.js';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { ROOT } from '../../lib/env.js';

const PORT = Number(process.env.CONSOLE_PORT || 4710);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const SHOTS_DIR = path.join(ROOT, 'console/test/shots');

async function isServerUp() {
  try {
    const res = await fetch(`${BASE_URL}/healthz`);
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForServer(timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isServerUp()) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Console server did not respond on ${BASE_URL} within ${timeoutMs}ms`);
}

async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  const alreadyUp = await isServerUp();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'console-e2e-'));
  const runsDir = process.env.RUNS_DIR || path.join(tmpRoot, 'runs');
  const expFile = process.env.EXPERIMENT_FILE || path.join(tmpRoot, 'experiment.json');
  fs.mkdirSync(runsDir, { recursive: true });

  let serverProc = null;
  if (!alreadyUp) {
    serverProc = spawn(process.execPath, [path.join(ROOT, 'console/server.js')], {
      cwd: ROOT,
      env: {
        ...process.env,
        CONSOLE_PORT: String(PORT),
        RUNS_DIR: runsDir,
        STAGES: process.env.STAGES || 'stub',
        EXPERIMENT_FILE: expFile,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    serverProc.stderr.on('data', (d) => process.stderr.write(`[console] ${d}`));
    await waitForServer();
  }

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const page = await context.newPage();

    const runId = `e2e-${Date.now().toString(36)}`;

    // 1. Open home / runs list and fill New run form
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.fill('input[name="run_id"]', runId);
    await page.fill('input[name="shop_url"]', 'http://localhost:4799');
    await page.fill('input[name="category"]', 'trail running shoes');
    await page.fill('textarea[name="known_competitors"]', 'https://a.test\nhttps://b.test\nhttps://c.test');
    await page.screenshot({ path: path.join(SHOTS_DIR, '01-runs-list.png'), fullPage: true });

    await Promise.all([
      page.waitForURL(`**/runs/${runId}`),
      page.click('button[type="submit"]:has-text("Start run")'),
    ]);

    // 2. Wait for Competitors gate
    await page.waitForSelector('[data-gate="competitors"]', { timeout: 15000 });
    const countAfterDiscovery = await page.locator('#run-timeline .tl-item').count();
    assert.ok(countAfterDiscovery >= 3, `Expected >= 3 log entries at competitors gate, got ${countAfterDiscovery}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, '02-gate-competitors.png'), fullPage: true });

    await page.fill('[data-gate="competitors"] input[name="by"]', 'judge-demo');
    await page.fill('[data-gate="competitors"] input[name="comment"]', 'Approve all 3 stub competitors');
    await page.click('[data-gate="competitors"] button[value="approve"]');

    // 3. Wait for Patterns gate (live polling should advance within ~2s)
    await page.waitForSelector('[data-gate="patterns"]', { timeout: 15000 });
    const countAfterPatterns = await page.locator('#run-timeline .tl-item').count();
    assert.ok(
      countAfterPatterns > countAfterDiscovery,
      `Timeline should grow after competitors approval (${countAfterDiscovery} -> ${countAfterPatterns})`,
    );

    // Verify needs_facts card is flagged and disabled, and evidence image loaded
    const disabledCount = await page.locator('[data-gate="patterns"] .pattern-card.is-blocked input[disabled]').count();
    assert.equal(disabledCount, 1, 'Expected 1 needs_facts disabled pattern card');
    const imgLoaded = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('[data-gate="patterns"] .evidence-fig img'));
      return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
    });
    assert.ok(imgLoaded, 'Pattern evidence crop images should load cleanly');
    await page.screenshot({ path: path.join(SHOTS_DIR, '03-gate-patterns.png'), fullPage: true });

    // Confirm localStorage remembered reviewer name
    const rememberedBy = await page.inputValue('[data-gate="patterns"] input[name="by"]');
    assert.equal(rememberedBy, 'judge-demo', 'Reviewer name should be remembered in localStorage');

    await page.click('[data-gate="patterns"] button[value="approve"]');

    // 4. Wait for Go-live gate
    await page.waitForSelector('[data-gate="golive"]', { timeout: 20000 });
    const countAfterLab = await page.locator('#run-timeline .tl-item').count();
    assert.ok(
      countAfterLab > countAfterPatterns,
      `Timeline should grow after patterns approval (${countAfterPatterns} -> ${countAfterLab})`,
    );
    const tlText = await page.locator('#run-timeline').innerText();
    assert.ok(tlText.includes('aa_check'), 'Timeline should include A/A check');
    assert.ok(tlText.includes('retry_build'), 'Timeline should include retry_build warning');
    assert.ok(tlText.includes('revise'), 'Timeline should include revise decision');

    // Verify A/A banner and probability bars are present
    const aaText = await page.locator('.aa-banner').innerText();
    assert.ok(aaText.includes('0.51'), `Expected A/A 0.51 in banner, got: ${aaText}`);
    const probBars = await page.locator('[data-gate="golive"] .prob-bar').count();
    assert.ok(probBars >= 3, `Expected >= 3 probability bars, got ${probBars}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, '04-gate-golive.png'), fullPage: true });

    await page.click('[data-gate="golive"] button[value="approve"]');

    // 5. Wait for Winner gate
    await page.waitForSelector('[data-gate="winner"]', { timeout: 15000 });
    const countAfterGolive = await page.locator('#run-timeline .tl-item').count();
    assert.ok(
      countAfterGolive > countAfterLab,
      `Timeline should grow after go-live approval (${countAfterLab} -> ${countAfterGolive})`,
    );
    await page.screenshot({ path: path.join(SHOTS_DIR, '05-gate-winner.png'), fullPage: true });

    // Pick first variant (not control) or control
    const variantRadio = page.locator('[data-gate="winner"] input[name="items"][value="v-p1-banner"]');
    if (await variantRadio.count()) {
      await variantRadio.check();
    }
    await page.click('[data-gate="winner"] button[value="approve"]');

    // 6. Wait for Done state
    await page.waitForFunction(
      () => document.getElementById('run-status-badge')?.textContent?.trim() === 'Done',
      null,
      { timeout: 15000 },
    );
    const finalCount = await page.locator('#run-timeline .tl-item').count();
    assert.ok(
      finalCount > countAfterGolive,
      `Timeline should grow to done (${countAfterGolive} -> ${finalCount})`,
    );
    await page.screenshot({ path: path.join(SHOTS_DIR, '06-run-done.png'), fullPage: true });

    // 7. Verify Artifact modal works & path traversal is blocked
    await page.click('#files-slot a.file-link[data-file-path="brief.json"]');
    await page.waitForSelector('#artifact-modal[open]', { timeout: 5000 });
    const modalText = await page.locator('#artifact-modal-body').innerText();
    assert.ok(modalText.includes(runId), 'Artifact modal should display brief.json contents');
    await page.click('#artifact-modal-close');

    const traversalRes = await fetch(`${BASE_URL}/runs/${runId}/files/..%2F..%2Fpackage.json`);
    assert.ok(!traversalRes.ok && traversalRes.status >= 400, `Path traversal must be blocked, got HTTP ${traversalRes.status}`);

    // 8. Validate run contracts using scripts/validate-run.js
    const validateOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts/validate-run.js'), runId], {
      cwd: ROOT,
      env: { ...process.env, RUNS_DIR: runsDir },
      encoding: 'utf8',
    }).trim();
    console.log(`validate-run.js ${runId}: ${validateOut}`);
    assert.ok(/^\d+\/\d+ valid$/.test(validateOut), `Unexpected validate output: ${validateOut}`);

    console.log(`E2E PASS: run=${runId}, entries=${finalCount}, shots=${SHOTS_DIR}`);
  } finally {
    if (browser) await browser.close();
    if (serverProc) {
      serverProc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
