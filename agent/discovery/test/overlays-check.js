// node agent/discovery/test/overlays-check.js
// The scoped overlay script (util.js dismissScript) on a local fixture page (port 4620, no network):
// cookie banner (accept), newsletter discount modal (popup screenshot first, then close), open navigation drawer
// (Escape / close), chat bubble (hidden) — and a "Menu"/"Accept" button OUTSIDE any overlay that must never be clicked.
// Then browser.capture() on the same page: the screenshot is clean, the popup screenshot exists, the note lists them,
// and capture() writes the popup to the top-level `popup` {screenshot, kind, text} of captures/self/home.json (contracts/capture.schema.json),
// not to structure.popup; the file validates against the schema and the popup text is the modal's own text.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'overlays-'));
process.env.CACHE_DIR = path.join(TMP, 'cache');
process.env.RUNS_DIR = path.join(TMP, 'runs'); // before lib/paths.js loads
process.env.FIRECRAWL_API_KEY = '';
await import('../../../lib/env.js');
const { chromium } = await import('playwright');
const { DISMISS_JS, DETECT_OVERLAYS_JS, describeDismissed } = await import('../util.js');
const browser = await import('../browser.js');
const { writeJson, readJson, validate, now } = await import('../../../lib/contracts.js');
const { capture } = await import('../index.js');

const PAGE = `<!doctype html><html lang="ro"><head><meta charset="utf-8"><title>Fixture</title>
<style>body{margin:0;font-family:sans-serif} header{position:fixed;top:0;left:0;right:0;height:60px;background:#123;color:#fff;z-index:5}
main{padding:80px 20px;min-height:1800px} .drawer{position:fixed;top:0;left:0;width:320px;height:100vh;background:#fff;box-shadow:0 0 20px #0005;z-index:20}
.drawer.is-open{display:block} .modal-bg{position:fixed;inset:0;background:#0007;z-index:30} .modal{position:fixed;top:20%;left:30%;width:40%;background:#fff;padding:24px;z-index:31}
#cookie-banner{position:fixed;bottom:0;left:0;right:0;background:#eee;padding:16px;z-index:40} .chat-widget{position:fixed;right:16px;bottom:90px;width:60px;height:60px;border-radius:50%;background:#0a0;z-index:41}</style></head>
<body><header><button id="menu-btn" onclick="document.body.dataset.menu='opened-by-script'">Menu</button> <button id="page-accept" onclick="document.body.dataset.pageaccept='clicked'">Accept</button></header>
<main><h1>Echipament alergare</h1><p>Conținut.</p></main>
<nav class="drawer is-open mobile-menu" aria-hidden="false"><button aria-label="Închide meniul" onclick="this.parentNode.classList.remove('is-open');this.parentNode.style.display='none'">✕</button><ul><li>Alergare</li><li>Outdoor</li></ul></nav>
<div class="modal-bg"></div><div class="modal newsletter-popup" role="dialog" aria-modal="true"><h2>-10% reducere la prima comandă</h2><p>Abonează-te la newsletter.</p><input placeholder="email"><button>Abonează-te</button><button class="close" aria-label="Închide" onclick="this.parentNode.remove();document.querySelector('.modal-bg').remove()">×</button></div>
<div id="cookie-banner">Folosim cookie-uri. <button onclick="this.parentNode.remove()">Accept toate</button> <button>Setări</button></div>
<div class="chat-widget" title="Chat live"></div>
</body></html>`;
const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(PAGE); });
await new Promise((r) => srv.listen(4620, '127.0.0.1', r));
const failures = [];
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures.push(msg); };
try {
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 1366, height: 900 } });
  await page.goto('http://127.0.0.1:4620/');
  const seen = JSON.parse(await page.evaluate(DETECT_OVERLAYS_JS));
  console.log('detected:', JSON.stringify(seen.found.map((f) => f.kind)), 'promo:', seen.promo);
  check(['cookie', 'newsletter', 'drawer', 'chat'].every((k) => seen.found.some((f) => f.kind === k)), 'detects cookie banner, newsletter modal, open drawer and chat widget');
  check(seen.promo === true, 'flags the discount modal as a promo popup (worth its own screenshot)');
  check(!seen.found.some((f) => f.label.includes('menu-btn')), 'the fixed header is not treated as an overlay');
  const r = JSON.parse(await page.evaluate(DISMISS_JS));
  console.log('dismissed:', describeDismissed(r.dismissed));
  const state = await page.evaluate(() => ({
    cookie: Boolean(document.getElementById('cookie-banner')),
    modal: Boolean(document.querySelector('.newsletter-popup')),
    drawer: getComputedStyle(document.querySelector('.drawer')).display !== 'none',
    chat: getComputedStyle(document.querySelector('.chat-widget')).display !== 'none',
    menu: document.body.dataset.menu || '', pageAccept: document.body.dataset.pageaccept || '',
  }));
  check(!state.cookie && !state.modal && !state.drawer && !state.chat, `all overlays gone (${JSON.stringify(state)})`);
  check(!state.menu && !state.pageAccept, 'never clicked a button outside an overlay (header Menu / Accept untouched)');
  check(r.dismissed.find((d) => d.kind === 'cookie')?.how === 'accepted', 'cookie banner accepted with its own button');
  check(r.dismissed.find((d) => d.kind === 'newsletter')?.how === 'closed', 'newsletter modal closed with its close button');
  check(r.dismissed.find((d) => d.kind === 'chat')?.how === 'hidden', 'chat widget hidden, not clicked');
  await b.close();

  // The capture path: popup screenshot before dismissal, clean page screenshot after.
  const cap = await browser.capture('http://127.0.0.1:4620/', { key: 'overlays-fixture' });
  await browser.closeBrowser();
  console.log('capture:', cap.status, JSON.stringify(cap.overlays));
  check(cap.status === 'ok' && cap.overlays?.popup && fs.existsSync(path.join(process.env.CACHE_DIR, 'screenshots', cap.overlays.popup)), 'browser.capture saves the popup screenshot');
  check(cap.overlays.dismissed.length >= 4, `browser.capture lists what it dismissed: ${describeDismissed(cap.overlays.dismissed)}`);
  check(/reducere la prima comand/i.test(cap.overlays.popup_text || ''), `browser.capture returns the popup's own text (${JSON.stringify(String(cap.overlays.popup_text).slice(0, 60))})`);

  // The whole capture() path for our own shop (port 4620 plays it): the contract fields.
  const run = path.join(process.env.RUNS_DIR, 'overlays-run');
  fs.mkdirSync(run, { recursive: true });
  writeJson(run, 'brief.json', { run_id: 'overlays-run', shop_url: 'http://127.0.0.1:4620', country: 'RO', language: 'ro', category: 'echipament alergare', price_positioning: 'mid', known_competitors: [], options: { persona_count: 20, max_revise_rounds: 1, capture: { pages: ['home'] } }, created_at: now() });
  writeJson(run, 'competitors.json', { generated_at: now(), source: 'user', sites: [] });
  writeJson(run, 'approvals.json', { competitors: { approved: true, by: 'overlays-check (plays the user)', at: now(), items: [] } });
  await capture(run, { log: () => {} });
  const home = readJson(run, 'captures/self/home.json');
  console.log('captures/self/home.json popup:', JSON.stringify(home.popup), '| structure.popup:', JSON.stringify(home.structure?.popup), '| note:', home.note);
  check(home.status === 'ok' && home.popup?.screenshot === 'captures/self/home-popup.png' && home.popup.kind === 'newsletter', 'capture(): popup is a top-level field { screenshot, kind } of the capture json');
  check(fs.existsSync(path.join(run, home.popup.screenshot)) && fs.statSync(path.join(run, home.popup.screenshot)).size > 1000, 'capture(): the popup screenshot file is in the run dir');
  check(/reducere la prima comand/i.test(home.popup.text || ''), 'capture(): popup.text is the modal text');
  check(home.structure?.popup === undefined, 'capture(): nothing is written to the old structure.popup');
  check(!home.structure?.debug && home.debug === undefined, 'capture(): an ok page has no debug');
  validate('capture', home);
  console.log('PASS  capture json validates against capture.schema.json');
} finally {
  srv.close();
}
console.log(failures.length ? `FAILED (${failures.length})` : 'ALL CHECKS PASSED');
process.exit(failures.length ? 1 : 0);
