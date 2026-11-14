// DEV stage: competitors and captures from fixture runs (dev/runs), "self" captured for real from the local dev shop.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson, now } from '../../../lib/contracts.js';
import { TEMPLATE, LUCKY, tplDir, readTpl, isLucky, templateFor, copyInto, hashPick, slugify, sleep } from './_kit.js';

const PAGES = ['home', 'category', 'product', 'cart'];
const POOL = ['4camping-ro', 'trisport-ro', 'rockpoint-ro'];

export async function discover(runDir, opts = {}) {
  const brief = readJson(runDir, 'brief.json');
  const t = JSON.parse(JSON.stringify(readTpl('competitors.json', templateFor(brief))));
  await sleep(600); // let the "finding competitors" state be visible in the UI
  const max = brief.options?.max_competitors ?? 5;
  const known = brief.known_competitors.map((url) => ({ id: slugify(url), url, name: new URL(url).hostname.replace(/^www\./, ''), reason: 'You told us about this shop.', kind: 'competitor', approved: null, score: 0.97, capture_status: 'pending' }));
  const ids = new Set(known.map((s) => s.id));
  const rest = t.sites.filter((s) => !ids.has(s.id)).map((s) => ({ ...s, approved: null, capture_status: 'pending' }));
  let room = Math.max(0, max - known.length);
  const sites = [...known, ...rest.filter((s) => s.kind !== 'competitor' || room-- > 0)];
  if (isLucky(brief)) {
    const research = readTpl('research.json', LUCKY);
    if (research) writeJson(runDir, 'research.json', research);
  }
  return writeJson(runDir, 'competitors.json', { generated_at: now(), source: 'stub', sites, ...(t.left_out && { left_out: t.left_out }) });
}

/** Real screenshots of the local dev shop (needs Chromium); null when that is not possible. */
async function shootSelf(runDir, shopUrl, pages) {
  let browser;
  try {
    const { chromium } = await import('playwright');
    const get = async (p) => (await fetch(new URL(p, shopUrl), { signal: AbortSignal.timeout(4000) })).text();
    const home = await get('/');
    const cat = home.match(/href="(\/c\/[^"?#]+)/)?.[1];
    const prod = (await get(cat || '/')).match(/href="(\/p\/[^"?#]+)/)?.[1] || home.match(/href="(\/p\/[^"?#]+)/)?.[1];
    const urls = { home: '/', category: cat, product: prod, cart: '/cart' };
    browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const out = {};
    for (const page of pages) {
      if (!urls[page]) continue;
      const p = await ctx.newPage();
      await p.goto(new URL(urls[page], shopUrl).href, { waitUntil: 'load', timeout: 15000 });
      const file = path.join(runDir, 'captures/self', `${page}.jpg`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      await p.screenshot({ path: file, type: 'jpeg', quality: 60, fullPage: true });
      out[page] = { title: await p.title(), viewport: { width: 1280, height: (await p.evaluate(() => document.documentElement.scrollHeight)) || 800 }, url: p.url() };
      await p.close();
    }
    return out;
  } catch { return null; } finally { await browser?.close().catch(() => {}); }
}

export async function capture(runDir, opts = {}) {
  const brief = readJson(runDir, 'brief.json');
  const comps = readJson(runDir, 'competitors.json');
  const approved = readJson(runDir, 'approvals.json').competitors?.items ?? [];
  const cap = brief.options?.capture || {};
  const pages = cap.pages?.length ? PAGES.filter((p) => cap.pages.includes(p)) : PAGES;
  const sources = [isLucky(brief) ? LUCKY : null, TEMPLATE].filter(Boolean);
  const sites = [{ id: 'self', url: brief.shop_url }, ...comps.sites.filter((s) => approved.includes(s.id))];
  for (const s of sites) {
    // The shop captures already on disk (fixture runs resumed in dev) are kept as they are.
    if (PAGES.some((p) => fs.existsSync(path.join(runDir, 'captures', s.id, `${p}.json`)))) continue;
    await sleep(250);
    const real = s.id === 'self' ? await shootSelf(runDir, process.env.SHOP_URL || brief.shop_url, pages) : null;
    const from = s.id === 'self' ? TEMPLATE : sources.find((id) => fs.existsSync(path.join(tplDir(id), 'captures', s.id))) ?? TEMPLATE;
    const donor = s.id === 'self' || from !== TEMPLATE || POOL.includes(s.id) ? s.id : hashPick(s.id, POOL);
    for (const page of pages) for (let n = 1; n <= (cap.per_type?.[page] ?? 1); n++) {
      const base = n === 1 ? page : `${page}-${n}`;
      const shot = `captures/${s.id}/${base}.jpg`;
      const tj = readTpl(`captures/${donor}/${page}.json`, from);
      if (!tj) continue;
      const fromReal = real?.[page];
      if (!fromReal && !copyInto(path.join(tplDir(from), `captures/${donor}/${page}.jpg`), runDir, shot)) continue;
      if (fromReal && n > 1) fs.copyFileSync(path.join(runDir, `captures/${s.id}/${page}.jpg`), path.join(runDir, shot));
      writeJson(runDir, `captures/${s.id}/${base}.json`, { ...tj, site: s.id, page, url: fromReal?.url || (s.id === 'self' ? brief.shop_url : s.url), captured_at: now(), method: fromReal ? 'playwright' : tj.method, status: 'ok', screenshot: shot, title: fromReal?.title || tj.title, ...(fromReal && { viewport: fromReal.viewport }), ...(n > 1 && { index: n }) });
    }
  }
  return { sites: sites.map((s) => s.id) };
}
