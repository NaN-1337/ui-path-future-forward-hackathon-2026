// One-time fixture capture for the patterns stage: node agent/patterns/test/capture-fixtures.js [site ...]
// Captures home + product pages of a few public Romanian outdoor/sports shops into
// test/fixtures/captures/<site>/<page>.png + .json (capture.schema.json layout), plus a plain `self` shop.
// Lucky-mode inspiration site (outside the niche, English): only when named, e.g. `capture-fixtures.js glossier`;
// written to test/fixtures/inspiration/captures/<site>/ so the lucky-off check never sees it.
// Polite: one browser tab, ≥1.5 s between requests to a site, pages clipped to MAX_H so fixtures stay small.
// Sites that block headless browsers (403 / bot walls) are left out, not worked around.
import '../../../lib/env.js';
// `node --test` (npm test) globs **/test/**/*.js: never scrape or spend credits from the test runner.
if (process.env.NODE_TEST_CONTEXT) { console.log('# skipped: run this script directly, not via node --test'); process.exit(0); }

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { validate } from '../../../lib/contracts.js';
import { ROOT } from '../../../lib/env.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'fixtures/captures');
const OUT_INSPIRATION = path.join(HERE, 'fixtures/inspiration/captures');
const MAX_H = Number(process.env.FIXTURE_MAX_H || 2800);
const W = 1366;
const SITES = [
  { id: 'outdoorshop', url: 'https://outdoorshop.ro/', product: /\/products\/[^/?#]+$/ },
  { id: 'sportano', url: 'https://sportano.ro/', product: /\/p\/\d+\/[^/?#]+$/ },
  { id: '4camping', url: 'https://www.4camping.ro/', product: /\/p\/[^/?#]+\/?$/, category: 'https://www.4camping.ro/c/rucsacuri-genti-si-valize/' },
  // Inspiration (lucky mode): a well-known DTC beauty shop, captured once (home + one product page).
  { id: 'glossier', url: 'https://www.glossier.com/', product: /\/products\/[^/?#]+$/, inspiration: true },
];
const only = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ACCEPT = /^(accept|accepta|acceptă|accept all|acceptați|acceptati|accepta tot|acceptă tot|acceptați toate|accepta toate|acceptă toate|sunt de acord|de acord|allow all|permite toate|ok|am înțeles|am inteles)/i;

async function dismissConsent(page) {
  for (const frame of page.frames()) {
    const buttons = await frame.$$('button, a[role=button], [role=button], input[type=button]').catch(() => []);
    for (const b of buttons) {
      const t = ((await b.innerText().catch(() => '')) || (await b.getAttribute('value').catch(() => '')) || '').trim();
      if (t && t.length < 40 && ACCEPT.test(t) && (await b.isVisible().catch(() => false))) {
        await b.click({ timeout: 2000 }).catch(() => {});
        await sleep(800);
        return t;
      }
    }
  }
  return null;
}

// Fixture-only size reduction: posterize to 4 bits per channel in a canvas so PNGs compress ~3x.
// Text and layout stay readable for the vision model; real captures from discovery are used unchanged.
let helper;
async function shrinkPng(buf) {
  if (!helper) { helper = await page.context().newPage(); await helper.setContent('<canvas id=c></canvas>'); }
  const b64 = await helper.evaluate(async (src) => {
    const img = new Image(); img.src = src; await img.decode();
    const c = document.getElementById('c'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height); const a = d.data;
    for (let i = 0; i < a.length; i += 4) { a[i] &= 0xf0; a[i + 1] &= 0xf0; a[i + 2] &= 0xf0; }
    g.putImageData(d, 0, 0);
    return c.toDataURL('image/png').split(',')[1];
  }, `data:image/png;base64,${buf.toString('base64')}`);
  return Buffer.from(b64, 'base64');
}

async function shoot(page, site, pageName, url, out = OUT) {
  const dir = path.join(out, site);
  fs.mkdirSync(dir, { recursive: true });
  const meta = { site, page: pageName, url, captured_at: new Date().toISOString(), method: 'playwright', status: 'ok', screenshot: `captures/${site}/${pageName}.png`, viewport: { width: W, height: 900 } };
  try {
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await sleep(2500);
    if (res && res.status() >= 400) throw Object.assign(new Error(`HTTP ${res.status()}`), { blocked: res.status() === 403 || res.status() === 429 });
    const consent = await dismissConsent(page);
    // Scroll through the clipped area so lazy images load, then return to top.
    for (let y = 0; y < MAX_H; y += 700) { await page.evaluate((yy) => window.scrollTo(0, yy), y); await sleep(250); }
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(1200);
    const h = Math.min(MAX_H, await page.evaluate(() => document.documentElement.scrollHeight));
    const buf = await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: W, height: h } });
    fs.writeFileSync(path.join(dir, `${pageName}.png`), await shrinkPng(buf));
    meta.title = await page.title();
    meta.markdown = (await page.evaluate(() => document.body.innerText)).replace(/\n{2,}/g, '\n').slice(0, 6000);
    meta.structure = { headings: await page.evaluate(() => [...document.querySelectorAll('h1,h2,h3')].slice(0, 40).map((e) => `${e.tagName}: ${e.innerText.trim().slice(0, 80)}`)), consent_dismissed: consent, clipped_height: h };
  } catch (e) {
    meta.status = e.blocked ? 'blocked' : 'failed';
    meta.error = e.message.split('\n')[0];
    meta.screenshot = null;
  }
  validate('capture', meta);
  fs.writeFileSync(path.join(dir, `${pageName}.json`), JSON.stringify(meta, null, 2) + '\n');
  console.log(site, pageName, meta.status, meta.error || '', url);
  return meta;
}

function selfHtml(kind) {
  const facts = JSON.parse(fs.readFileSync(path.join(ROOT, 'shop/data/facts.json'), 'utf8'));
  const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'shop/data/catalog.json'), 'utf8'));
  const img = (p) => { const f = path.join(ROOT, 'shop/public', p.image); return fs.existsSync(f) ? `data:image/svg+xml;base64,${fs.readFileSync(f).toString('base64')}` : ''; };
  const head = `<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;font-family:system-ui,sans-serif;color:#222;background:#fafaf7}
    header{display:flex;justify-content:space-between;align-items:center;padding:18px 40px;border-bottom:1px solid #ddd;background:#fff}
    header b{font-size:24px} nav a{margin-left:24px;color:#333;text-decoration:none}
    .hero{position:relative;height:380px;background:#557a66;color:#fff;display:flex;flex-direction:column;justify-content:center;padding:0 80px}
    .hero h1{font-size:44px;margin:0 0 12px}.dots{position:absolute;bottom:18px;left:50%;display:flex;gap:8px}
    .dots i{width:10px;height:10px;border-radius:50%;background:#fff;opacity:.5}.dots i:first-child{opacity:1}
    .arrow{position:absolute;top:50%;font-size:40px;opacity:.7}.l{left:20px}.r{right:20px}
    .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:24px;padding:40px}
    .card{background:#fff;border:1px solid #e5e5e5;padding:12px}.card img,.pimg{width:100%;aspect-ratio:1;object-fit:cover;background:#eee}
    .price{font-weight:600}.btn{background:#222;color:#fff;border:0;padding:14px 28px;font-size:16px}
    .pdp{display:grid;grid-template-columns:1fr 1fr;gap:48px;padding:40px 80px}footer{padding:40px;color:#777;border-top:1px solid #ddd}
  </style></head><body><header><b>${facts.name}</b><nav>${cat.categories.map((c) => `<a href="#">${c.name}</a>`).join('')}<a href="#">Coș (0)</a></nav></header>`;
  const foot = `<footer>${facts.name} · ${facts.contact_email}</footer></body></html>`;
  if (kind === 'home') {
    return `${head}<section class="hero"><span class="arrow l">‹</span><h1>Echipament pentru potecă</h1><p>Colecția de toamnă</p><span class="arrow r">›</span><div class="dots"><i></i><i></i><i></i></div></section>
      <h2 style="padding:0 40px">Produse</h2><div class="grid">${cat.products.slice(0, 12).map((p) => `<div class="card"><img src="${img(p)}"><div>${p.name}</div><div class="price">${p.price} ${facts.currency}</div></div>`).join('')}</div>${foot}`;
  }
  const p = cat.products[0];
  return `${head}<div class="pdp"><img class="pimg" src="${img(p)}"><div><h1>${p.name}</h1><p>${p.type}</p><p class="price" style="font-size:28px">${p.price} ${facts.currency}</p><button class="btn">Adaugă în coș</button><p style="margin-top:32px;line-height:1.6">${p.description}</p></div></div>${foot}`;
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: 900 }, locale: 'ro-RO' });
const page = await ctx.newPage();
if (!only.length || only.includes('self')) {
  for (const kind of ['home', 'product']) {
    const dir = path.join(OUT, 'self');
    fs.mkdirSync(dir, { recursive: true });
    await page.setContent(selfHtml(kind), { waitUntil: 'load' });
    await page.screenshot({ path: path.join(dir, `${kind}.png`), fullPage: true });
    const meta = { site: 'self', page: kind, url: `fixture://self/${kind}`, captured_at: new Date().toISOString(), method: 'playwright', status: 'ok', screenshot: `captures/self/${kind}.png`, viewport: { width: W, height: 900 }, title: 'Poteca', markdown: (await page.evaluate(() => document.body.innerText)).slice(0, 4000) };
    validate('capture', meta);
    fs.writeFileSync(path.join(dir, `${kind}.json`), JSON.stringify(meta, null, 2) + '\n');
    console.log('self', kind, 'ok');
  }
}
for (const s of SITES.filter((s) => (only.length ? only.includes(s.id) : !s.inspiration))) {
  const out = s.inspiration ? OUT_INSPIRATION : OUT;
  const home = await shoot(page, s.id, 'home', s.url, out);
  let productUrl = null;
  if (s.category && home.status === 'ok') { await sleep(1500); await shoot(page, s.id, 'category', s.category, out); }
  if (home.status === 'ok') {
    const links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.href.split('#')[0].split('?')[0]));
    productUrl = links.find((l) => s.product.test(l));
  }
  await sleep(1500);
  if (productUrl) await shoot(page, s.id, 'product', productUrl, out);
  else console.log(s.id, 'product', 'no product link found');
  await sleep(1500);
}
await browser.close();
