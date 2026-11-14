// node agent/discovery/test/find-pages-check.js
// LIVE check of the page finder on real shops whose pages the old link heuristics missed or found wrongly:
//   forit.ro (product: the category page shows no product links; cart: no link, only a header drawer), evomag.ro (the "category" was a
//   product page), flanco.ro (cart behind /cos was blocked; Magento /checkout/cart), ideall.ro (if reachable),
//   rei.com (cart: /ShoppingCart, the old /cart probe was a 404), i-run.com (abroad, as in wide-check).
// Prints per site / page: URL found, found_by, confidence, validated (the finder's own check, or for heuristic pages an independent
// cheap check), then replays everything with OFFLINE=1 into fresh run dirs: zero network and identical capture files.
// Default CACHE_DIR (warm), temp RUNS_DIR, our shop is a local stand-in on port 4650.
// Guards: at most 10 Firecrawl requests (FIND_CHECK_FIRECRAWL_MAX; further ones fail with a transient error and fall back to the local
// browser); OpenRouter cost is summed from the live responses, printed and capped at $0.30.
// Also: flanco.ro's cart (a Magento minicart drawer; /checkout/cart/ 404s for Firecrawl and Cloudflare blocks the local browser) must be
// found by navigation through Firecrawl actions, and no HTTP 429 / 803 outcome may be left in the cache (rate limits are transient).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'find-pages-'));
process.env.RUNS_DIR = TMP;
await import('../../../lib/env.js');
const { writeJson, readJson } = await import('../../../lib/contracts.js');
const { capture, netStats } = await import('../index.js');
const { fetchPage, probeProduct } = await import('../finder.js');
const { categoryConfidence, isCartPath } = await import('../links.js');
const { startStaticShop, close } = await import('./fake-servers.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const FC_MAX = Number(process.env.FIND_CHECK_FIRECRAWL_MAX || 10);
const spend = { firecrawl: 0, firecrawlBlocked: 0, openrouter: 0, cost: 0, hosts: {} };
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url ?? String(input);
  const host = new URL(url).hostname;
  spend.hosts[host] = (spend.hosts[host] || 0) + 1;
  if (host === 'api.firecrawl.dev') {
    if (spend.firecrawl >= FC_MAX) { spend.firecrawlBlocked++; throw new Error(`firecrawl 429: this check's budget of ${FC_MAX} Firecrawl requests is used up`); }
    spend.firecrawl++;
  }
  const res = await realFetch(input, init);
  if (host === 'openrouter.ai') {
    spend.openrouter++;
    try { const j = await res.clone().json(); spend.cost += Number(j?.usage?.cost) || 0; } catch { /* ignore */ }
  }
  return res;
};

const ours = await startStaticShop(4650);
const RUNS = [
  { id: 'ro', category: 'electronice și gadgeturi (telefoane, audio, casă smart)', country: 'RO', language: 'ro', sites: [
    { id: 'forit-ro', url: 'https://www.forit.ro' },
    { id: 'evomag-ro', url: 'https://www.evomag.ro' },
    { id: 'flanco-ro', url: 'https://www.flanco.ro' },
    { id: 'ideall-ro', url: 'https://www.ideall.ro' },
  ] },
  { id: 'abroad', category: 'echipament alergare și outdoor', country: 'RO', language: 'ro', sites: [
    { id: 'rei-com', url: 'https://www.rei.com', abroad: true, country: 'US' },
    { id: 'i-run-com', url: 'https://www.i-run.com', abroad: true, country: 'FR' },
  ] },
];
const setup = (run, suffix) => {
  const runId = `find-${run.id}-${suffix}`;
  const dir = path.join(TMP, runId);
  fs.mkdirSync(dir, { recursive: true });
  writeJson(dir, 'brief.json', { run_id: runId, shop_url: 'http://127.0.0.1:4650', country: run.country, language: run.language, category: run.category, price_positioning: 'mid', known_competitors: run.sites.map((s) => s.url), options: { persona_count: 20, max_revise_rounds: 1, competitors_abroad: true }, created_at: '2026-11-14T09:00:00.000Z' });
  writeJson(dir, 'competitors.json', { generated_at: '2026-11-14T09:00:00.000Z', source: 'user', sites: run.sites.map((s) => ({ ...s, name: s.id, reason: 'find-pages-check', kind: 'competitor', approved: true })) });
  writeJson(dir, 'approvals.json', { competitors: { approved: true, by: 'find-pages-check (plays the user)', at: '2026-11-14T09:00:00.000Z', items: run.sites.map((s) => s.id) } });
  return { runId, dir };
};
const failures = [];
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures.push(msg); };
const tree = (dir) => { const out = {}; if (!fs.existsSync(dir)) return out; const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out[path.relative(dir, f)] = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); }); walk(dir); return out; };
const cut = (s, n) => (String(s ?? '').length > n ? `${String(s).slice(0, n - 1)}…` : String(s ?? ''));

const rows = [];
const online = {};
try {
  for (const run of RUNS) {
    const { runId, dir } = setup(run, 'a');
    online[run.id] = dir;
    const logs = [];
    const t0 = Date.now();
    console.log(`\n=== ${run.id}: capture ${run.sites.map((s) => s.id).join(', ')} (category "${run.category}")`);
    const r = await capture(dir, { log: (e) => logs.push(e) });
    console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s; per site ${JSON.stringify(r.seconds)}`);
    for (const e of logs.filter((x) => x.data?.site !== 'self' && ['page_found', 'page_not_found', 'site_given_up', 'cart_unavailable', 'not_a_product', 'try_next_product', 'try_next_category', 'skip_failed_site', 'skip_blocked_site'].includes(x.decision) || /^site_/.test(x.decision))) {
      console.log(`  [${e.level || 'info'}] ${e.decision}: ${cut(e.reason, 300)}`);
      if (e.data?.tried?.length) console.log(`      tried: ${e.data.tried.join(' · ')}`);
    }
    for (const s of run.sites) {
      for (const page of ['home', 'category', 'product', 'cart']) {
        const j = readJson(dir, `captures/${s.id}/${page}.json`, null);
        if (!j) { rows.push({ site: s.id, page, status: '(missing)' }); continue; }
        // the capture's own top-level found_by / confidence / validated (every captured page has them, heuristic pages too)
        const found_by = j.status === 'ok' ? j.found_by ?? '(missing)' : '-';
        const confidence = j.status === 'ok' ? String(j.confidence ?? '(missing)') : '-';
        const validated = j.status !== 'ok' ? '-' : j.validated === true ? 'yes' : j.validated === false ? 'NO' : j.validated === null ? 'null' : '(missing)';
        rows.push({ site: s.id, page, status: j.status, method: j.method, url: j.status === 'ok' ? j.url : '', found_by, confidence, validated, error: j.error, note: j.note, debug: j.debug });
      }
    }
  }

  console.log('\n=== found pages');
  console.log('site        page      status  method      found_by    conf  validated  url / error');
  for (const x of rows) console.log(`${x.site.padEnd(11)} ${x.page.padEnd(9)} ${String(x.status).padEnd(7)} ${String(x.method || '').padEnd(11)} ${String(x.found_by || '').padEnd(11)} ${String(x.confidence || '').padEnd(5)} ${String(x.validated || '').padEnd(10)} ${x.status === 'ok' ? cut(x.url, 90) : cut(x.error, 110)}`);
  const pick = (site, page) => rows.find((x) => x.site === site && x.page === page) || {};
  check(pick('forit-ro', 'product').status === 'ok', 'forit.ro: a product page is captured (was "No product link found")');
  check(pick('forit-ro', 'cart').status === 'ok', 'forit.ro: the cart is captured (was a 404 on /cos-de-cumparaturi)');
  check(pick('evomag-ro', 'category').status === 'ok' && categoryConfidence(pick('evomag-ro', 'category').url, RUNS[0].category) >= 0.4, `evomag.ro: the category is a real category page, not a product (${pick('evomag-ro', 'category').url})`);
  check(pick('rei-com', 'cart').status === 'ok' && /ShoppingCart/.test(pick('rei-com', 'cart').url), 'rei.com: cart captured at /ShoppingCart (was a 404 on the /cart probe)');
  // flanco.ro's cart is a Magento minicart drawer inside the home page; /checkout/cart/ is a 404 for Firecrawl and Cloudflare blocks the
  // local browser: found by navigation through Firecrawl actions (open home, dismiss overlays, click the header cart control, screenshot).
  const fl = pick('flanco-ro', 'cart');
  console.log(`flanco.ro cart: ${fl.status} ${fl.method || ''} found_by=${fl.found_by} validated=${fl.validated} url=${fl.url || ''}\n  note: ${fl.note || fl.error || ''}`);
  check(fl.status === 'ok' && fl.method === 'firecrawl' && fl.found_by === 'navigation' && fl.validated === 'yes' && /opened the cart drawer via Firecrawl/.test(fl.note || ''), 'flanco.ro: cart found by navigation through Firecrawl (found_by navigation, validated, "opened the cart drawer via Firecrawl")');
  check(rows.filter((x) => x.status === 'ok' && x.found_by !== 'heuristic').length >= 2, 'the fallback found at least 2 pages');
  check(!rows.some((x) => x.status === 'ok' && x.validated === 'NO' && x.found_by !== 'heuristic'), 'no page found by the fallback failed its own check');
  check(rows.filter((x) => x.status === 'ok').every((x) => ['heuristic', 'jsonld', 'sitemap', 'map', 'llm', 'navigation'].includes(x.found_by) && x.confidence !== '(missing)' && x.validated !== '(missing)'), 'every captured page has found_by / confidence / validated');
  // Rate limits are transient: no HTTP 429 / 803 outcome may be in the cache (evomag.ro limited us before; those entries were removed).
  const slowEntries = [];
  for (const ns of ['browser', 'firecrawl', 'discovery-page', 'discovery-sitemap']) {
    const d = path.join(ROOT, '.cache', ns);
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) { try { const v = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')).value || {}; const c = v.statusCode ?? v.code; if (c === 429 || c >= 600) slowEntries.push(`${ns}/${f} (${c}) ${v.finalUrl || ''}`); } catch { /* skip */ } }
  }
  check(slowEntries.length === 0, `no HTTP 429 / 803 outcome in the default cache${slowEntries.length ? `: ${slowEntries.join('; ')}` : ''}`);
  const limitedRows = rows.filter((x) => /limiting automated visits|slow down/.test(`${x.error || ''} ${x.debug || ''}`));
  console.log(`evomag.ro now: ${rows.filter((x) => x.site === 'evomag-ro').map((x) => `${x.page}=${x.status}${x.status === 'ok' ? `(${x.method})` : ''}`).join(' ')}; pages that answered "slow down" this run: ${limitedRows.map((x) => `${x.site}/${x.page}`).join(', ') || 'none'}`);

  console.log(`\nlive spend: OpenRouter ${spend.openrouter} call(s), $${spend.cost.toFixed(4)}; Firecrawl ${spend.firecrawl} request(s)${spend.firecrawlBlocked ? ` (+${spend.firecrawlBlocked} refused by the check's budget)` : ''}; network by kind ${JSON.stringify(netStats.byKind)}`);
  check(spend.cost <= 0.3, `OpenRouter cost $${spend.cost.toFixed(4)} <= $0.30`);
  check(spend.firecrawl <= FC_MAX, `Firecrawl requests ${spend.firecrawl} <= ${FC_MAX} (cap enforced in this check; ${spend.firecrawlBlocked} further request(s) refused and sent to the local browser instead)`);
  for (const run of RUNS) { const v = spawnSync('node', ['scripts/validate-run.js', `find-${run.id}-a`], { cwd: ROOT, env: { ...process.env, RUNS_DIR: TMP }, encoding: 'utf8' }); console.log(`validate-run find-${run.id}-a:`, v.stdout.trim(), v.stderr.trim()); check(v.status === 0, `validate-run find-${run.id}-a passes`); }

  // ---- OFFLINE replay: zero network, identical competitor captures
  console.log('\n=== OFFLINE=1 replay');
  process.env.OFFLINE = '1';
  netStats.calls = 0; netStats.byKind = {};
  const before = { ...spend, hosts: { ...spend.hosts } };
  const external = () => Object.entries(spend.hosts).filter(([h]) => !/^(127\.|localhost)/.test(h)).reduce((n, [, c]) => n + c, 0);
  const extBefore = Object.entries(before.hosts).filter(([h]) => !/^(127\.|localhost)/.test(h)).reduce((n, [, c]) => n + c, 0);
  for (const run of RUNS) {
    const { dir } = setup(run, 'b');
    const t0 = Date.now();
    await capture(dir, { log: () => {} });
    const tA = tree(path.join(online[run.id], 'captures')), tB = tree(path.join(dir, 'captures'));
    const names = [...new Set([...Object.keys(tA), ...Object.keys(tB)])].filter((n) => !n.startsWith('self/')).sort();
    // A page that was rate-limited (or hit a transient Firecrawl error) online is deliberately NOT cached, so an offline replay cannot
    // reproduce it (its captured_at is "now" and its debug text differs). Those files are listed and left out of the byte comparison.
    const volatile = names.filter((n) => n.endsWith('.json') && fs.existsSync(path.join(online[run.id], 'captures', n)) && /slow down|transiently/.test(JSON.parse(fs.readFileSync(path.join(online[run.id], 'captures', n), 'utf8')).debug || ''));
    if (volatile.length) console.log(`${run.id}: not replayable by design (rate-limited / transient online, never cached): ${volatile.join(', ')}`);
    const diff = names.filter((n) => tA[n] !== tB[n] && !volatile.includes(n));
    console.log(`${run.id}: replayed in ${((Date.now() - t0) / 1000).toFixed(1)} s; compared ${names.length} files, differing: ${diff.join(', ') || 'none'}`);
    check(diff.length === 0, `${run.id}: offline replay reproduces every competitor capture byte for byte`);
  }
  console.log(`offline network: external fetches ${external() - extBefore}, kinds ${JSON.stringify(netStats.byKind)}`);
  check(external() - extBefore === 0 && netStats.calls === 0, 'offline replay: zero network (fetch, Firecrawl, OpenRouter, browser)');
  delete process.env.OFFLINE;
} finally {
  await close(ours);
}
console.log(`\n${failures.length ? `FAILED (${failures.length}):\n - ${failures.join('\n - ')}` : 'ALL CHECKS PASSED'}\nartifacts: ${TMP}`);
process.exit(failures.length ? 1 : 0);
