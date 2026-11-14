// Real end-to-end test against the DEPLOYED system, driven through the console UI like a user.
// Spends real credits (Exa, Firecrawl, OpenRouter) and starts a real live split on the deployed shop.
//
//   node scripts/prod-e2e.js [--console http://localhost:3100 | https://console.bdycot.com (needs CF_ACCESS_CLIENT_ID/SECRET)] [--shop https://shop.bdycot.com]
//        [--competitors url,url] [--category "..."] [--visitors 30] [--shots <dir>]
//
// Steps: open the shop's page under Shops (connect it with the stepper first when it is not listed; --category is only
// used then) → save its run settings with the known competitors → Start a run now (the run name comes from the console)
// → approve competitors (agent's default selection) →
// approve patterns (agent's default picks) → wait for builds + lab → approve go-live →
// send real visitors to the public shop (some add to cart) → check live results → pick winner → done.
import '../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { RUNS_DIR } from '../lib/paths.js';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const CONSOLE = flag('--console', 'http://localhost:3100');
const SHOP = flag('--shop', process.env.PUBLIC_SHOP_URL || 'https://shop.bdycot.com');
const VISITORS = Number(flag('--visitors', 30));
const SHOTS = flag('--shots', path.join(process.cwd(), 'prod-e2e-shots'));
let runId = null; // named by the console (shop host + time) when "Start a run now" is pressed
fs.mkdirSync(SHOTS, { recursive: true });

const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${m}`);
const MIN = 60_000;

const browser = await chromium.launch();
// Behind Cloudflare Access (console.bdycot.com): pass a service token via CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET.
const accessHeaders = process.env.CF_ACCESS_CLIENT_ID
  ? { 'CF-Access-Client-Id': process.env.CF_ACCESS_CLIENT_ID, 'CF-Access-Client-Secret': process.env.CF_ACCESS_CLIENT_SECRET }
  : {};
const consoleCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
if (Object.keys(accessHeaders).length) {
  const origin = new URL(CONSOLE).origin;
  await consoleCtx.route('**/*', (route) => route.continue(route.request().url().startsWith(origin) ? { headers: { ...route.request().headers(), ...accessHeaders } } : {}));
}
const page = await consoleCtx.newPage();
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(e.message));
const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); log(`shot ${name}.png`); };
const feedText = () => page.locator('#feed').innerText().catch(() => '');

async function approve(gate, timeoutMin, before) {
  log(`waiting for the "${gate}" gate (up to ${timeoutMin} min)…`);
  await page.waitForSelector(`.turn [data-gate="${gate}"]`, { timeout: timeoutMin * MIN });
  await shot(`${gate}-0-waiting`);
  await page.click(`.turn [data-gate="${gate}"]`);
  await page.waitForSelector(`[data-panel="${gate}"]`);
  if (before) await before();
  await page.fill('#appr-by', 'prod-e2e');
  await shot(`${gate}-1-panel`);
  await page.click(`[data-panel="${gate}"] [data-action="approve"]`);
  await page.waitForSelector('[data-panel]', { state: 'detached' });
  log(`approved ${gate}`);
}

let failed = null;
try {
  // 1. The shop's page (Shops): connect it first if it is not listed, save the run settings, Start a run now
  await page.goto(`${CONSOLE}/shops`, { waitUntil: 'networkidle' });
  const origin = new URL(SHOP).origin;
  const list = await page.evaluate(async () => (await fetch('/api/shops', { cache: 'no-store' })).json());
  let shopId = [...list.shops, ...list.external].find((s) => { try { return new URL(s.public_url).origin === origin; } catch { return false; } })?.id;
  if (!shopId) {
    await page.fill('#connect-url', SHOP);
    await page.click('.shp-connect button[type="submit"]');
    await page.waitForSelector('#connect-category');
    await page.fill('#connect-category', flag('--category', 'echipament alergare și outdoor'));
    await page.click('.shp-connect button[type="submit"]');
    await page.waitForSelector('.shp-connect__sum');
    await Promise.all([page.waitForURL('**/shops/*'), page.click('.shp-connect button[type="submit"]')]);
    shopId = new URL(page.url()).pathname.split('/')[2];
    log(`connected ${SHOP} as ${shopId}`);
  }
  await page.goto(`${CONSOLE}/shops/${shopId}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#set-known');
  const comps = flag('--competitors', 'https://www.4camping.ro,https://www.trisport.ro');
  await page.fill('#set-known', comps.split(',').join('\n'));
  await page.click('[data-action="shop-save-settings"]');
  await page.waitForFunction(() => document.querySelector('[data-action="shop-save-settings"]')?.disabled);
  await shot('00-shop-settings');
  await Promise.all([page.waitForURL(/\/runs\/[a-z0-9-]+$/), page.click('[data-action="shop-start-run"]')]);
  runId = new URL(page.url()).pathname.split('/')[2];
  log(`run ${runId} started (manual, from ${shopId}'s saved settings)`);

  // 2–3. Competitors and patterns: accept the agent's suggested selection
  await approve('competitors', 6, async () => {
    // keep at most 3 competitors checked to bound capture cost
    const boxes = page.locator('[data-panel="competitors"] input[type="checkbox"]');
    const n = await boxes.count();
    let kept = 0;
    for (let i = 0; i < n; i++) { const b = boxes.nth(i); if (await b.isChecked()) { if (kept >= 3) await b.uncheck(); else kept++; } }
    if (!kept) for (let i = 0; i < Math.min(3, n); i++) await boxes.nth(i).check();
  });
  await approve('patterns', 15);

  // 4. Go-live after real builds + lab
  await approve('golive', 30);
  const text = await feedText();
  log(`activity mentions: ${['A/A', 'Retry', 'Revise', 'Promote', 'Drop'].filter((s) => text.includes(s)).join(', ') || '(none of the key words)'}`);

  // 5. Live: real visitors on the public shop
  await page.waitForSelector('.turn [data-gate="winner"]', { timeout: 3 * MIN });
  const exp = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'shop/data/experiment.json'), 'utf8'));
  log(`experiment live: run=${exp.run_id} arms=${exp.arms.map((a) => `${a.variant_id}:${a.weight}`).join(' ')}`);
  if (exp.run_id !== runId || exp.status !== 'live') throw new Error('experiment.json is not live for this run');
  const counts = {};
  for (let i = 0; i < VISITORS; i++) {
    const ctx = await browser.newContext({ viewport: i % 2 ? { width: 390, height: 844 } : { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: 'ab_internal', value: '1', url: SHOP }]); // test traffic: excluded from real results
    const p = await ctx.newPage();
    await p.goto(SHOP, { waitUntil: 'domcontentloaded' });
    const arm = await p.locator('html').getAttribute('data-variant');
    counts[arm] = (counts[arm] || 0) + 1;
    const product = await p.locator('a[href^="/p/"]').first().getAttribute('href');
    if (product) {
      await p.goto(new URL(product, SHOP).href, { waitUntil: 'domcontentloaded' });
      if (i % 3 !== 0) { await p.locator('#add-to-cart').click(); await p.waitForTimeout(500); }
    }
    await ctx.close();
  }
  log(`sent ${VISITORS} visitors via ${SHOP}: ${JSON.stringify(counts)}`);
  await page.click('.pnode[data-key="live"] button');
  await page.waitForSelector('.arm .bignum', { timeout: 60_000 });
  await page.waitForTimeout(4000);
  await shot('live-results');
  const res = await (await fetch(`${process.env.SHOP_URL || 'http://localhost:3000'}/api/results?run_id=${runId}&include_internal=1`)).json();
  for (const a of res.arms) log(`  ${a.variant_id.padEnd(24)} visitors ${a.visitors}  add_to_cart ${a.add_to_cart}  rate ${(a.rate * 100).toFixed(0)}% [${(a.ci_low * 100).toFixed(0)}–${(a.ci_high * 100).toFixed(0)}]`);
  const total = res.arms.reduce((s, a) => s + a.visitors, 0);
  if (total < VISITORS * 0.8) throw new Error(`results show ${total} visitors, expected ~${VISITORS}`);

  // 6. Winner: best observed rate
  const best = [...res.arms].sort((a, b) => b.rate - a.rate)[0].variant_id;
  await approve('winner', 2, async () => { await page.click(`[data-panel="winner"] .arm--pick[data-key="${best}"]`); });
  await page.waitForSelector('#run-status-badge[data-status="done"]', { timeout: 2 * MIN });
  await shot('done');
  log(`run done; winner ${best}`);

  // 7. Inspectable files
  const v = execFileSync('node', ['scripts/validate-run.js', runId], { encoding: 'utf8' }).trim();
  log(`validate-run: ${v}`);
  if (consoleErrors.length) log(`console page errors: ${consoleErrors.join(' | ')}`);
} catch (e) {
  failed = e;
  await shot('zz-failure').catch(() => {});
  log(`FAILED: ${e.message}`);
} finally {
  await browser.close();
}
const logFile = runId ? path.join(RUNS_DIR, runId, 'log.jsonl') : '';
if (logFile && fs.existsSync(logFile)) {
  console.log('\n--- agent timeline ---');
  for (const l of fs.readFileSync(logFile, 'utf8').trim().split('\n')) {
    const e = JSON.parse(l);
    console.log(`${e.ts.slice(11, 19)} ${e.step.padEnd(9)} ${e.decision.padEnd(22)} ${(e.variant_id || '').padEnd(24)} ${e.reason.slice(0, 140)}`);
  }
}
console.log(failed ? `\nPROD E2E FAILED (${runId})` : `\nPROD E2E OK (${runId}) in ${((Date.now() - t0) / 60000).toFixed(1)} min; shots in ${SHOTS}`);
process.exit(failed ? 1 : 0);
