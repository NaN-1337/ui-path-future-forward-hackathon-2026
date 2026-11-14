// node agent/patterns/test/patterns-check.js
// Builds a run from the fixtures (RUNS_DIR env, default runs/), runs the patterns stage, prints the ranked table,
// compares bbox accuracy of vision models against hand-labelled boxes (fixtures/truth.json), and prints a
// fingerprint of patterns.json + evidence so an OFFLINE=1 rerun can be checked for identical output.
// Env: RUN_ID (default patterns-check), COMPARE_MODELS (comma list), OFFLINE=1 (cache only; counts fetch calls).
//   ABROAD=outdoorshop        mark those fixture sites `abroad: true` (counts 0.5 in how-common)
//   SELF_PACK=lumina          replace the `self` captures by fixtures/self-packs/<pack> (clean pages + their popup screenshots, as discovery now
//                             writes them): the stage must find the newsletter popup on our own shop through the popup image
//   COMPETITOR_POPUP=sportano  give that fixture competitor's home page a popup screenshot (a copy of the Lumina newsletter popup): the popup
//                             must show up as popup evidence (crop taken from the popup image), and the clean home page keeps its own patterns
//   EXTRA_PAGES=4camping/product-2=sportano/product,self/product-2=4camping/product
//                             add extra captures (<site>/<label>=<fixture site>/<fixture label>): the PNG is copied (so the vision
//                             cache hits), the capture json gets the new site/page/index. Both unset = the default run (same fingerprint as before).
import '../../../lib/env.js';
// `node --test` (npm test) globs **/test/**/*.js: never scrape or spend credits from the test runner.
if (process.env.NODE_TEST_CONTEXT) { console.log('# skipped: run this script directly, not via node --test'); process.exit(0); }

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

// Count every fetch: in OFFLINE mode the stage must make none (Playwright crops are local and do not use fetch).
let fetchCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (...a) => { fetchCalls++; if (process.env.OFFLINE === '1') throw new Error(`network call in offline mode: ${a[0]}`); return realFetch(...a); };

// Deterministic: an empty history book unless HISTORY_DIR is given (the real ledger would change the ranking run to run).
if (!process.env.HISTORY_DIR) process.env.HISTORY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'patterns-history-'));
const { runDir: runDirFor } = await import('../../../lib/paths.js');
const { writeJson, now } = await import('../../../lib/contracts.js');
const { run, extractSites, DEFAULT_MODEL } = await import('../index.js');
const { openImager } = await import('../image.js');
const { iou } = await import('../extract.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, 'fixtures');
const RUN_ID = process.env.RUN_ID || 'patterns-check';
const dir = runDirFor(RUN_ID);
const offline = process.env.OFFLINE === '1';

// 1. Fresh run dir from fixtures (captures are copied; nothing else is reused).
fs.rmSync(dir, { recursive: true, force: true });
fs.cpSync(path.join(FIX, 'captures'), path.join(dir, 'captures'), { recursive: true });
if (process.env.SELF_PACK) { // our own shop from a shop pack: clean pages plus popup screenshots
  fs.rmSync(path.join(dir, 'captures/self'), { recursive: true, force: true });
  fs.cpSync(path.join(FIX, 'self-packs', process.env.SELF_PACK), path.join(dir, 'captures/self'), { recursive: true });
}
if (process.env.COMPETITOR_POPUP) {
  const id = process.env.COMPETITOR_POPUP, f = path.join(dir, 'captures', id, 'home.json');
  fs.copyFileSync(path.join(FIX, 'self-packs/lumina/home-popup.png'), path.join(dir, 'captures', id, 'home-popup.png'));
  const cap = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, JSON.stringify({ ...cap, popup: { screenshot: `captures/${id}/home-popup.png`, kind: 'newsletter', text: '-10% reducere la prima comanda. Abonează-te la newsletter.' } }, null, 2) + '\n');
}
const SITES = [
  { id: 'outdoorshop', url: 'https://outdoorshop.ro/', name: 'Outdoor Shop' },
  { id: 'sportano', url: 'https://sportano.ro/', name: 'Sportano' },
  { id: '4camping', url: 'https://www.4camping.ro/', name: '4camping' },
];
writeJson(dir, 'brief.json', { run_id: RUN_ID, shop_url: 'http://localhost:4300', country: 'RO', language: 'ro', category: 'outdoor', price_positioning: 'mid', known_competitors: SITES.map((s) => s.url), options: { persona_count: 20, offline, max_revise_rounds: 1 }, created_at: now() });
writeJson(dir, 'competitors.json', { generated_at: now(), source: 'user', sites: SITES.map((s) => ({ ...s, reason: 'test fixture: Romanian outdoor/sports shop', kind: 'competitor', approved: true, capture_status: 'ok' })) });
const ABROAD = (process.env.ABROAD || '').split(',').filter(Boolean);
for (const s of ABROAD) { const site = JSON.parse(fs.readFileSync(path.join(dir, 'competitors.json'), 'utf8')).sites.find((x) => x.id === s); if (!site) throw new Error(`ABROAD: unknown site ${s}`); }
if (ABROAD.length) {
  const c = JSON.parse(fs.readFileSync(path.join(dir, 'competitors.json'), 'utf8'));
  for (const s of c.sites) if (ABROAD.includes(s.id)) Object.assign(s, { abroad: true, country: 'PL' });
  writeJson(dir, 'competitors.json', c);
}
for (const spec of (process.env.EXTRA_PAGES || '').split(',').filter(Boolean)) {
  const [to, from] = spec.split('=');
  const [site, label] = to.split('/'), [fsite, flabel] = from.split('/');
  const m = /^(home|category|product|cart)(?:-(\d+))?$/.exec(label);
  const cap = JSON.parse(fs.readFileSync(path.join(FIX, 'captures', fsite, `${flabel}.json`), 'utf8'));
  fs.mkdirSync(path.join(dir, 'captures', site), { recursive: true });
  fs.copyFileSync(path.join(FIX, 'captures', fsite, `${flabel}.png`), path.join(dir, 'captures', site, `${label}.png`));
  writeJson(dir, `captures/${site}/${label}.json`, { ...cap, site, page: m[1], ...(m[2] && { index: Number(m[2]) }), screenshot: `captures/${site}/${label}.png`, note: `test fixture: copy of ${from}` });
}
// A blocked page, as discovery writes it when a site answers 403: the stage must skip it and say so.
writeJson(dir, 'captures/4camping/cart.json', { site: '4camping', page: 'cart', url: 'https://www.4camping.ro/cos/', captured_at: now(), method: 'playwright', status: 'blocked', error: 'HTTP 403 (synthetic, test)', screenshot: null });
// The test plays the user here (like scripts/approve.js); the stage itself never writes approvals.json.
writeJson(dir, 'approvals.json', { competitors: { approved: true, by: 'patterns-check (test user)', at: now(), items: SITES.map((s) => s.id) } });

// 2. Run the stage.
const t0 = Date.now();
const logs = [];
const out = await run(dir, { offline, log: (e) => logs.push(e) });
const secs = ((Date.now() - t0) / 1000).toFixed(1);

const pad = (s, n) => String(s).padEnd(n);
console.log(`\n== patterns.json  run=${RUN_ID}  dir=${dir}  model=${out.model}  ${secs}s ==`);
console.log(`self_audit.present_types: ${JSON.stringify(out.self_audit.present_types)}`);
console.log(`self_audit.notes: ${out.self_audit.notes}`);
console.log(`\n${pad('rank', 5)}${pad('id', 5)}${pad('type', 20)}${pad('page', 9)}${pad('freq', 6)}${pad('have', 6)}${pad('cost', 5)}${pad('vis', 4)}${pad('facts', 6)}${pad('score', 7)}title / evidence`);
for (const p of out.patterns) {
  console.log(`${pad(p.rank, 5)}${pad(p.id, 5)}${pad(p.type, 20)}${pad(p.page, 9)}${pad(p.frequency.toFixed(2), 6)}${pad(p.we_have ? 'yes' : 'no', 6)}${pad(p.build_cost, 5)}${pad(p.visibility, 4)}${pad(p.needs_facts ? 'YES' : 'no', 6)}${pad(p.score.toFixed(3), 7)}${p.title}`);
  for (const e of p.evidence) console.log(`${' '.repeat(29)}↳ ${e.crop}  bbox=[${e.bbox.join(',')}]`);
}
const popupEv = out.patterns.flatMap((p) => p.evidence.filter((e) => /popup shown over the page/.test(e.note)).map((e) => `${p.id} ${p.type}@${p.page} ← ${e.site} ${e.crop}`));
console.log(`\npopup evidence (crops taken from popup screenshots): ${popupEv.length}${popupEv.length ? `\n  ${popupEv.join('\n  ')}` : ''}`);
console.log('\nDescriptions:');
for (const p of out.patterns) console.log(`  ${p.id} ${p.description}${p.facts_note ? `\n      facts_note: ${p.facts_note}` : ''}`);
console.log('\nsummary:', JSON.stringify({ ...out.summary, pages: out.summary.pages.length }, null, 0));
for (const l of logs) console.log(`log: ${l.decision}: ${l.reason}`);

// 3. Crop sanity: every evidence file exists, is a PNG, and is not tiny.
let badCrops = 0;
for (const p of out.patterns) for (const e of p.evidence) {
  const f = path.join(dir, e.crop);
  const ok = fs.existsSync(f) && fs.readFileSync(f).subarray(1, 4).toString() === 'PNG' && fs.statSync(f).size > 500;
  if (!ok) { badCrops++; console.log(`BAD CROP ${e.crop}`); }
}
console.log(`evidence crops: ${out.patterns.reduce((s, p) => s + p.evidence.length, 0)} written, ${badCrops} bad, ${out.summary.rejected_crops.length} rejected before writing`);

// 4. Model comparison on hand-labelled pages.
const truth = JSON.parse(fs.readFileSync(path.join(FIX, 'truth.json'), 'utf8')).pages;
const models = (process.env.COMPARE_MODELS || `${DEFAULT_MODEL},anthropic/claude-haiku-5.5,z-ai/glm-5.3-flash,qwen/qwen3.7-flash`).split(',').filter(Boolean);
const truthSites = [...new Set(Object.keys(truth).map((k) => k.split('/')[0]))];
console.log(`\n== model comparison (${Object.values(truth).flat().length} labelled elements on ${Object.keys(truth).join(', ')}) ==`);
console.log(`${pad('model', 30)}${pad('recall@.3', 10)}${pad('meanIoU', 9)}${pad('typeOK', 8)}${pad('instances', 10)}${pad('tiles', 6)}${pad('cost $', 9)}errors`);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'patterns-cmp-'));
const imager = await openImager();
const compare = [];
try {
  for (const model of models) {
    const { results } = await extractSites(dir, truthSites, { model, offline, imager, tmpDir });
    const byKey = new Map(results.map((r) => [`${r.site}/${r.label}`, r.res]));
    let hits = 0, sumIoU = 0, n = 0, typeOK = 0, inst = 0, tiles = 0, cost = 0, errs = 0;
    for (const [k, list] of Object.entries(truth)) {
      const res = byKey.get(k);
      if (!res) continue;
      inst += res.instances.length; tiles += res.tiles; cost += res.cost_usd; errs += res.errors.length;
      for (const t of list) {
        n++;
        const tb = { x: t.bbox[0], y: t.bbox[1], w: t.bbox[2], h: t.bbox[3] };
        const best = Math.max(0, ...res.instances.filter((i) => t.types.includes(i.type)).map((i) => iou(i.bbox, tb)));
        const anyBest = Math.max(0, ...res.instances.map((i) => iou(i.bbox, tb)));
        sumIoU += best; if (best >= 0.3) hits++; if (anyBest >= 0.3 && best >= 0.3) typeOK++;
      }
    }
    const row = { model, recall: hits / n, meanIoU: sumIoU / n, typeOK: `${typeOK}/${n}`, instances: inst, tiles, cost, errors: errs };
    compare.push(row);
    console.log(`${pad(model, 30)}${pad(`${hits}/${n}`, 10)}${pad(row.meanIoU.toFixed(3), 9)}${pad(row.typeOK, 8)}${pad(inst, 10)}${pad(tiles, 6)}${pad(cost.toFixed(4), 9)}${errs}`);
  }
} finally { await imager.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); }

// 5. Fingerprint for the offline-identical check (generated_at excluded).
const h = crypto.createHash('sha256');
const pj = JSON.parse(fs.readFileSync(path.join(dir, 'patterns.json'), 'utf8'));
delete pj.generated_at;
h.update(JSON.stringify(pj));
for (const f of fs.readdirSync(path.join(dir, 'patterns/evidence')).sort()) h.update(f).update(fs.readFileSync(path.join(dir, 'patterns/evidence', f)));
console.log(`\nfingerprint(patterns.json minus generated_at + evidence PNGs): ${h.digest('hex').slice(0, 16)}`);
console.log(`stage cost this run (from cache records): $${out.summary.cost_usd}   fetch calls this process: ${fetchCalls}   offline=${offline}`);
console.log(`validate: ${process.env.RUNS_DIR ? `RUNS_DIR=${process.env.RUNS_DIR} ` : ''}node scripts/validate-run.js ${RUN_ID}`);
process.exit(badCrops || !out.patterns.length ? 1 : 0);
