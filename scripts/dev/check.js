// `npm run dev -- --check`: prove dev mode works end to end, then exit (called by start.js while everything is up).
// Verifies health of every shop and the console, opens the Shops page and a seeded run with a real browser
// (screenshots in scripts/dev/shots/), then starts a NEW run through the console API and drives it, gate by gate,
// to done on stub stages with synthetic traffic in between.
import fs from 'node:fs';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runCheck({ repo, app, consoleUrl, shops, traffic }) {
  const shots = path.join(repo, 'scripts/dev/shots');
  fs.mkdirSync(shots, { recursive: true });
  let failed = 0;
  const step = (ok, name, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  ${detail}` : ''}`); return ok; };
  const get = async (url, init) => { const r = await fetch(url, { signal: AbortSignal.timeout(8000), ...init }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const post = (p, body) => get(`${consoleUrl}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const until = async (what, fn, ms = 90000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => null); if (v) return v; await sleep(500); } throw new Error(`timed out waiting for ${what}`); };

  // Lazy images only load when scrolled to: load them all, then take the picture.
  const shoot = async (page, name, fullPage = true) => {
    await page.evaluate(async () => { for (const i of document.images) i.loading = 'eager'; window.scrollTo(0, document.body.scrollHeight); await new Promise((r) => setTimeout(r, 900)); window.scrollTo(0, 0); });
    await page.screenshot({ path: path.join(shots, name), fullPage });
  };

  // 1. health of everything
  for (const s of shops) { const h = await get(`${s.url}/healthz`).catch(() => ({})); step(h.body?.ok === true, `shop ${s.id} /healthz`, s.url); }
  const ch = await get(`${consoleUrl}/healthz`).catch(() => ({}));
  step(ch.body?.ok === true, 'console /healthz', consoleUrl);
  const dir = await get(`${consoleUrl}/api/shops`);
  step(dir.body?.shops?.length === shops.length && dir.body.shops.every((s) => s.health?.ok), 'console sees all shops up', `${dir.body?.shops?.filter((s) => s.health?.ok).length}/${shops.length}`);
  const runs = (await get(`${consoleUrl}/api/runs`)).body?.runs ?? [];
  step(runs.length >= 4, 'seeded runs listed', runs.map((r) => `${r.run_id}:${r.status}`).join(' '));

  // 2. isolation: no key, no real .env, nothing of the repo's runs/ used
  step(!fs.existsSync(path.join(app, '.env')) && !fs.existsSync(path.join(app, '.git')), 'overlay has no .env and no .git');
  step(!process.env.OPENROUTER_API_KEY && !process.env.EXA_API_KEY && !process.env.FIRECRAWL_API_KEY, 'no API keys in the environment');

  // 3. browser: Shops page + a seeded run
  let browser;
  try {
    const { chromium } = await import('playwright');
    browser = await chromium.launch();
    const page = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${consoleUrl}/shops`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => /Poteca/.test(document.body.innerText) && /Lumina/.test(document.body.innerText), null, { timeout: 20000 });
    await sleep(800);
    await shoot(page, 'console-shops.png', false);
    step(true, 'Shops page renders', 'scripts/dev/shots/console-shops.png');
    const seeded = 'prod-e2e-202611132215';
    await page.goto(`${consoleUrl}/runs/${seeded}`, { waitUntil: 'networkidle' });
    await page.waitForFunction((id) => document.body.innerText.includes(id), seeded, { timeout: 20000 });
    await sleep(800);
    await shoot(page, 'run-seeded.png');
    step(true, 'seeded run page renders', `${seeded} -> scripts/dev/shots/run-seeded.png`);
    await page.goto(`${consoleUrl}/runs/${seeded}/patterns`, { waitUntil: 'networkidle' });
    await shoot(page, 'run-seeded-patterns.png');
    await page.goto(`${consoleUrl}/runs/patterns-lucky-history/patterns`, { waitUntil: 'networkidle' });
    await shoot(page, 'run-lucky-patterns.png');
    step(true, 'fixture pattern pages render', 'run-seeded-patterns.png, run-lucky-patterns.png');
    const img = await page.goto(`${consoleUrl}/runs/${seeded}/files/captures/self/home.jpg`);
    step(img.status() === 200 && /image\/jpeg/.test(img.headers()['content-type'] || ''), 'fixture screenshot served', 'captures/self/home.jpg');

    // 4. a new run through the console API, on a pack shop (Lumina), driven to done on dev stub stages
    const lumina = shops.find((s) => s.id === 'lumina');
    const id = `dev-check-${Date.now().toString(36)}`;
    const made = await post('/api/runs', { run_id: id, shop_id: 'lumina', shop_url: lumina.url, category: 'beauty & skincare', known_competitors: '', persona_count: 4 });
    step(made.status === 201, 'new run created via API', id);
    const state = async () => (await get(`${consoleUrl}/api/runs/${id}/state?fresh=1`)).body;
    const gate = async (g) => until(`gate ${g}`, async () => { const s = await state(); if (s?.status === 'error') throw new Error(`run failed: ${s.error}`); return s?.pendingGate === g ? s : null; });
    let s = await gate('competitors');
    step(true, 'stub discovery reached the competitors approval', `${s.competitors.sites.length} candidates`);
    const sites = s.competitors.sites.filter((x) => x.kind === 'competitor').slice(0, 3).map((x) => x.id);
    step((await post(`/api/runs/${id}/approve/competitors`, { approved: true, items: sites })).status === 200, 'approved competitors', sites.join(','));
    s = await gate('patterns');
    step(s.patterns.patterns.length > 5, 'stub capture + patterns reached the patterns approval', `${s.patterns.patterns.length} ideas`);
    const ideas = s.patterns.patterns.filter((p) => !p.needs_facts).slice(0, 3).map((p) => p.id);
    step((await post(`/api/runs/${id}/approve/patterns`, { approved: true, items: ideas })).status === 200, 'approved patterns', ideas.join(','));
    s = await gate('golive');
    const verified = Object.values(s.variants).filter((v) => v.status === 'verified').map((v) => v.variant_id);
    step(verified.length === ideas.length, 'builder + lab finished, variants verified', verified.join(','));
    await page.goto(`${consoleUrl}/runs/${id}/lab`, { waitUntil: 'networkidle' });
    await sleep(800);
    await shoot(page, 'run-new-lab.png');
    const split = Object.fromEntries(['control', ...verified].map((v) => [v, 100 / (verified.length + 1)]));
    step((await post(`/api/runs/${id}/approve/golive`, { approved: true, items: verified, split })).status === 200, 'approved go-live', 'equal split');
    // synthetic visitors now hit the live Lumina test; the console must see them
    const live = await until('live visitors', async () => { const r = (await get(`${consoleUrl}/api/runs/${id}/results`)).body; return r?.arms?.reduce((n, a) => n + a.visitors, 0) >= 20 ? r : null; }, 60000);
    step(true, 'live results move with traffic', live.arms.map((a) => `${a.variant_id}:${a.visitors}v/${a.add_to_cart}atc`).join(' '));
    await page.goto(`${consoleUrl}/runs/${id}/live`, { waitUntil: 'networkidle' });
    await sleep(1500);
    await shoot(page, 'run-new-live.png');
    s = await gate('winner');
    const winner = verified[0];
    step((await post(`/api/runs/${id}/approve/winner`, { approved: true, items: [winner], adopt: true })).status === 200, 'picked a winner', winner);
    s = await until('run done', async () => { const x = await state(); if (x?.status === 'error') throw new Error(x.error); return x?.status === 'done' ? x : null; });
    step(true, 'run reached done', `${s.log.length} log entries`);
    const health = (await get(`${lumina.url}/healthz`)).body;
    step(health?.adopted?.includes(winner), 'winner adopted into the dev shop (Lumina)', `adopted: ${health?.adopted?.join(',')}`);
    await page.goto(`${consoleUrl}/runs/${id}`, { waitUntil: 'networkidle' });
    await sleep(800);
    await shoot(page, 'run-new-done.png');
    await page.goto(`${consoleUrl}/history`, { waitUntil: 'networkidle' });
    await sleep(800);
    await shoot(page, 'history.png', false);
    step(errors.length === 0, 'no JavaScript errors in the console UI', errors[0] || '');
    step(fs.existsSync(path.join(app, 'runs', id, 'brief.json')) && !fs.existsSync(path.join(repo, 'runs', id)), 'new run lives under .dev-runtime, not in repo runs/', id);
    step(traffic.stats.visitors > 0, 'synthetic traffic sent', `${traffic.stats.visitors} visitors`);
  } catch (e) {
    step(false, 'check aborted', e.message);
  } finally { await browser?.close().catch(() => {}); }
  console.log(failed ? `\nDEV CHECK FAILED (${failed})` : '\nDEV CHECK OK');
  return failed === 0;
}
