// Copy of shops/shoot-pack.js with output redirected to shop/ to respect workstream ownership.
// Render a pack on the engine and screenshot it: node shops/shoot-pack.js <pack-id> <port ≥ 4800>
// Starts shop/server.js with SHOP_PACK and throwaway DB/experiment/variants (in os.tmpdir), shoots home/category/product/cart
// at 1366 and 390 px into shops/<id>/shots/, checks builtins render (data-builtin), no horizontal overflow at 390 px,
// popups dismissible and skipped with cookie ab_popups=off. Stops the server it started.
import '../../lib/env.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { ROOT } from '../../lib/env.js';

const [id, portArg] = process.argv.slice(2);
const port = Number(portArg);
if (!id || !(port >= 4800) || (port >= 3000 && port <= 3005)) { console.error('usage: node shops/shoot-pack.js <pack-id> <port ≥ 4800>'); process.exit(2); }
const pack = path.join(ROOT, 'shops', id);
const catalog = JSON.parse(fs.readFileSync(path.join(pack, 'catalog.json'), 'utf8'));
const builtins = fs.existsSync(path.join(pack, 'builtins')) ? fs.readdirSync(path.join(pack, 'builtins')).map((d) => JSON.parse(fs.readFileSync(path.join(pack, 'builtins', d, 'variant.json'), 'utf8'))) : [];
const overlays = builtins.filter((b) => ['popup', 'takeover'].includes(b.pattern_type) && b.slots['global.body_end']);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `pack-${id}-`));
const shots = path.join(ROOT, 'shop/test/shots/pack-review', id);
fs.mkdirSync(shots, { recursive: true });

const server = spawn(process.execPath, ['shop/server.js'], {
  cwd: ROOT,
  env: { ...process.env, SHOP_PACK: `shops/${id}`, SHOP_PORT: String(port), SHOP_DB: path.join(tmp, 'events.sqlite'), EXPERIMENT_FILE: path.join(tmp, 'experiment.json'), SHOP_VARIANTS_DIR: path.join(tmp, 'variants') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
server.stdout.on('data', (d) => { log += d; });
server.stderr.on('data', (d) => { log += d; });
const base = `http://localhost:${port}`;
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? '  ok ' : '  ✗  '} ${msg}`); if (!ok) failures++; };

try {
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
  const product = catalog.products[0];
  const pages = { home: '/', category: `/c/${catalog.categories[0].slug}`, product: `/p/${product.slug}`, cart: '/cart' };
  // Where each builtin should show up, from its slots.
  const slotPage = (s) => (s.startsWith('global.') ? Object.keys(pages) : s === 'category.card_badge' ? ['home', 'category'] : [s.split('.')[0]]);
  const browser = await chromium.launch();
  for (const [vp, size] of Object.entries({ desktop: { width: 1366, height: 900 }, mobile: { width: 390, height: 844 } })) {
    console.log(`${id} ${vp}`);
    // 1) First visit, no cookie: overlays must show and be dismissible (home only).
    if (overlays.length) {
      const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      await page.goto(base + '/', { waitUntil: 'networkidle' });
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(shots, `${vp}-home-popup.jpg`), type: 'jpeg', quality: 80 });
      for (const o of overlays) {
        const el = page.locator(`[data-builtin="${o.pattern_type}"] > :first-child`).first();
        check(await el.isVisible(), `${o.id}: ${o.pattern_type} visible on first visit`);
        const closer = el.locator('button[aria-label="Închide"], button[data-close], button[data-lm-close]').first();
        if (await closer.count()) { await closer.click(); check(!(await el.isVisible()), `${o.id}: dismissible`); }
      }
      await page.goto(base + pages.product, { waitUntil: 'networkidle' });
      check(await page.locator('#add-to-cart').isVisible(), 'after dismissing: #add-to-cart visible on product page');
      await ctx.close();
    }
    // 2) Pages with ab_popups=off (what builder checks and lab screenshots see).
    const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 1 });
    await ctx.addCookies([{ name: 'ab_popups', value: 'off', url: base }]);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('requestfailed', (r) => errors.push(`request failed ${r.url()}`));
    page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
    for (const [name, url] of Object.entries(pages)) {
      if (name === 'cart') {
        await page.goto(base + pages.product, { waitUntil: 'networkidle' });
        await page.click('#add-to-cart');
        await page.waitForTimeout(400);
      }
      await page.goto(base + url, { waitUntil: 'networkidle' });
      await page.waitForTimeout(300);
      const found = await page.$$eval('[data-builtin]', (els) => els.filter((e) => e.offsetParent || e.querySelector('*')).map((e) => e.getAttribute('data-builtin')));
      for (const b of builtins) for (const s of Object.keys(b.slots)) if (slotPage(s).includes(name)) {
        const want = !(['popup', 'takeover'].includes(b.pattern_type) && s === 'global.body_end');
        check(found.includes(b.pattern_type) === want, `${name}: ${b.id} (${b.pattern_type}, ${s}) ${want ? 'rendered' : 'skipped with ab_popups=off'}`);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (vp === 'mobile') check(overflow <= 0, `${name}: no horizontal overflow at 390px (scrollWidth - innerWidth = ${overflow})`);
      // Full-page shots: load lazy images first so nothing below the fold is blank.
      await page.evaluate(async () => {
        document.querySelectorAll('img[loading="lazy"]').forEach((i) => { i.loading = 'eager'; });
        await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
      });
      const broken = await page.$$eval('img', (imgs) => imgs.filter((i) => !i.naturalWidth).map((i) => i.getAttribute('src')));
      check(!broken.length, `${name}: all images load${broken.length ? ' (broken: ' + broken.join(', ') + ')' : ''}`);
      await page.screenshot({ path: path.join(shots, `${vp}-${name}.jpg`), fullPage: true, type: 'jpeg', quality: 80 });
    }
    check(!errors.length, `no page errors / failed requests${errors.length ? ': ' + [...new Set(errors)].join('; ') : ''}`);
    await ctx.close();
  }
  await browser.close();
} finally {
  server.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (/Error|warn/i.test(log)) console.log(log.split('\n').filter((l) => /Error|warn/i.test(l) && !/ExperimentalWarning|trace-warnings/.test(l)).join('\n'));
console.log(`${failures ? 'FAIL' : 'PASS'} ${id}: shots in ${shots}`);
process.exit(failures ? 1 : 0);
