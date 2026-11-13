// node agent/patterns/test/self-audit-check.js [pack ...]   (default: lumina volt)
// Self-audit on the shop-pack test shops (contracts/SHOP-PACKS.md): starts the shop engine for each pack on a 43xx port,
// captures home / first category / first product as site `self` (fullPage, no ab_popups cookie: like discovery's self-capture),
// runs the patterns extractor on them and compares what it finds with the pack's builtins. Then checks that needs_facts
// follows the pack's facts.json via FACTS_FILE. Paid vision calls are cached (.cache/patterns-extract); OFFLINE=1 replays.
import '../../../lib/env.js';
if (process.env.NODE_TEST_CONTEXT) { console.log('# skipped: run this script directly, not via node --test'); process.exit(0); }

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { ROOT } from '../../../lib/env.js';

const { extractSites } = await import('../index.js');
const { openImager } = await import('../image.js');
const { backableClaims, factsVerdict } = await import('../rank.js');

const packs = process.argv.slice(2).length ? process.argv.slice(2) : ['lumina', 'volt'];
const offline = process.env.OFFLINE === '1';
const W = 1366, MAX_H = 2800;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slotPage = (slot) => (slot.startsWith('global.') ? '*' : slot.split('.')[0]);
let failed = 0;

for (const [i, id] of packs.entries()) {
  const pack = path.join(ROOT, 'shops', id);
  const facts = JSON.parse(fs.readFileSync(path.join(pack, 'facts.json'), 'utf8'));
  const catalog = JSON.parse(fs.readFileSync(path.join(pack, 'catalog.json'), 'utf8'));
  const builtins = fs.readdirSync(path.join(pack, 'builtins')).map((b) => JSON.parse(fs.readFileSync(path.join(pack, 'builtins', b, 'variant.json'), 'utf8')));
  const run = fs.mkdtempSync(path.join(os.tmpdir(), `self-audit-${id}-`));
  const port = 4361 + i;
  const pages = { home: '/', category: `/c/${catalog.categories[0].slug}`, product: `/p/${catalog.products[0].slug}` };
  console.log(`\n== ${id} (port ${port}) builtins: ${builtins.map((b) => `${b.pattern_type}@${Object.keys(b.slots).map(slotPage).join('/')}`).join(', ')}`);

  if (!offline || !fs.existsSync(path.join(HERE(), 'fixtures/self-packs', id))) {
    const env = { ...process.env, SHOP_PACK: `shops/${id}`, SHOP_PORT: String(port), SHOP_VARIANTS_DIR: path.join(run, 'variants'), SHOP_DB: path.join(run, 'events.sqlite'), EXPERIMENT_FILE: path.join(run, 'experiment.json') };
    const srv = spawn(process.execPath, ['shop/server.js'], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; srv.stderr.on('data', (d) => { err += d; });
    try {
      for (let t = 0; t < 50; t++) { try { if ((await fetch(`http://localhost:${port}/healthz`)).ok) break; } catch { /* starting */ } await sleep(200); }
      const browser = await chromium.launch();
      const page = await (await browser.newContext({ viewport: { width: W, height: 900 } })).newPage();
      for (const [name, url] of Object.entries(pages)) {
        await page.goto(`http://localhost:${port}${url}`, { waitUntil: 'load' });
        await sleep(800);
        const h = Math.min(MAX_H, await page.evaluate(() => document.documentElement.scrollHeight));
        const dir = path.join(HERE(), 'fixtures/self-packs', id);
        fs.mkdirSync(dir, { recursive: true });
        await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true, clip: { x: 0, y: 0, width: W, height: h } });
        fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ site: 'self', page: name, url: `http://localhost/${id}${url}`, captured_at: new Date().toISOString(), method: 'playwright', status: 'ok', screenshot: `captures/self/${name}.png`, viewport: { width: W, height: 900 }, markdown: (await page.evaluate(() => document.body.innerText)).slice(0, 4000) }, null, 2) + '\n');
      }
      await browser.close();
    } finally { srv.kill(); }
    if (err.trim()) console.log(`  shop stderr: ${err.trim().slice(0, 300)}`);
  }
  fs.cpSync(path.join(HERE(), 'fixtures/self-packs', id), path.join(run, 'captures/self'), { recursive: true });

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'self-audit-tiles-'));
  const imager = await openImager();
  let results;
  try { ({ results } = await extractSites(run, ['self'], { model: process.env.PATTERNS_MODEL || 'google/gemini-3.8-flash', offline, imager, tmpDir: tmp })); } finally { await imager.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
  const found = results.flatMap((r) => r.res.instances.map((x) => ({ ...x, page: r.page })));
  for (const r of results) console.log(`  ${r.page.padEnd(9)} ${r.res.instances.map((x) => x.type).join(', ') || '(none)'}   [$${r.res.cost_usd.toFixed(4)}, ${r.res.errors.length} errors]`);
  for (const b of builtins) {
    const where = Object.keys(b.slots).map(slotPage);
    const hit = found.some((f) => f.type === b.pattern_type && (where.includes('*') || where.includes(f.page)));
    console.log(`  ${hit ? 'ok  ' : 'MISS'} builtin ${b.id} (${b.pattern_type} on ${where.join('/')}) seen by self-audit`);
    if (!hit) failed++;
  }
  // needs_facts against this pack's facts (what FACTS_FILE gives the stage in a real run).
  const back = backableClaims(facts);
  const probe = [['proof', ['reviews_ratings']], ['offer_framing', ['countdown_deadline', 'discount_price']], ['popup', ['coupon_code']], ['rewards', ['loyalty_points']], ['catalogue_highlight', ['stock_level']]];
  console.log(`  needs_facts with shops/${id}/facts.json: ${probe.map(([t, c]) => `${t}[${c.join('+')}]=${factsVerdict(t, [{ claims: c }], back).needs_facts ? 'YES' : 'no'}`).join('  ')}`);
  fs.rmSync(run, { recursive: true, force: true });
}
function HERE() { return path.dirname(new URL(import.meta.url).pathname); }
console.log(failed ? `\n${failed} builtin(s) not seen` : '\nall builtins seen by the self-audit');
process.exit(failed ? 1 : 0);
