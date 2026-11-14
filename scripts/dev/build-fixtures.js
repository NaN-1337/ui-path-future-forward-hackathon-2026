// MAINTAINER TOOL (teammates never need it): rebuild dev/ from real finished runs.
//   node scripts/dev/build-fixtures.js [--from /path/to/runs] [--lucky-from /path/to/runs]
// - copies the runs listed in SOURCES, drops process files (runner.pid/out/lock), scrubs secret-looking strings,
//   rewrites the public shop URLs to the dev ports, shrinks every PNG to a small JPG (Chromium, no extra deps)
//   and rewrites the references to it inside the JSON/JSONL files;
// - derives the shop history books (dev/history/<shop>.jsonl) from the runs, the way the runner would have written them;
// - copies the variant folders those runs built (dev/shop-variants/poteca/).
// Needs Chromium (npx playwright install chromium). Read-only on the source; writes only under dev/.
import '../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { ROOT } from '../../lib/env.js';
import { validate } from '../../lib/contracts.js';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const FROM = arg('--from', '/home/vba/hackathon/runs');
const LUCKY_FROM = arg('--lucky-from', path.join(ROOT, 'runs'));
const OUT = path.join(ROOT, 'dev');
const SOURCES = [
  { id: 'prod-e2e-202611132215', from: FROM, shop_id: 'poteca' },
  { id: 'int-1', from: FROM, shop_id: 'poteca' },
  { id: 'lumina-j35q', from: FROM, shop_id: 'lumina' },
  { id: 'patterns-lucky-history', from: LUCKY_FROM, shop_id: 'poteca' },
];
const HISTORY_SRC = arg('--history-from', '/home/vba/hackathon/history');
const DEV_PORT = { poteca: 4000, lumina: 4001, volt: 4002, 'casa-lemn': 4003, bunatati: 4004, 'pasi-mici': 4005 };
const SKIP = new Set(['runner.pid', 'runner.out', 'runner.lock']);
const MAX_W = 720, QUALITY = 0.6;
const SECRET = /(sk-or-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|fc-[A-Za-z0-9]{16,}|exa[-_][A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9._-]{16,}|(?:OPENROUTER|EXA|FIRECRAWL|CLOUDFLARE|VERCEL)_[A-Z_]*KEY\s*=\s*\S+|AKIA[0-9A-Z]{16})/;

// Public URLs of the deployed shops -> the dev ports (a different dev port base is patched at seed time by start.js).
const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'shops/registry.json'), 'utf8')).shops;
const urlMap = [];
for (const s of registry) {
  const dev = `http://localhost:${DEV_PORT[s.id]}`;
  urlMap.push([s.public_url, dev], [`http://localhost:${s.port}`, dev], [`http://127.0.0.1:${s.port}`, dev]);
}
urlMap.push(['http://localhost:4300', 'http://localhost:4000']); // the patterns agent's own test shop
urlMap.push(['NaN-1337/ui-path-future-forward-hackathon-2026', 'example-org/splitpath-demo']); // not our repo name in fixtures
const retarget = (s) => urlMap.reduce((t, [a, b]) => t.split(a).join(b), s);
const IMG_REF = /((?:captures|patterns\/evidence|lab\/shots|variants\/shots)\/[^"\s\\]*?)\.png/g;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'runs'), { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('about:blank');
const imgCache = new Map();
async function toJpg(file) {
  const buf = fs.readFileSync(file);
  const key = crypto.createHash('sha1').update(buf).digest('hex');
  if (imgCache.has(key)) return imgCache.get(key);
  const b64 = await page.evaluate(async ({ b64, maxW, q }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const k = Math.min(1, maxW / img.width);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q).split(',')[1];
  }, { b64: buf.toString('base64'), maxW: MAX_W, q: QUALITY });
  const out = Buffer.from(b64, 'base64');
  imgCache.set(key, out);
  return out;
}

const problems = [];
const scan = (text, where) => { const m = text.match(SECRET); if (m) problems.push(`${where}: ${m[0].slice(0, 12)}…`); };
async function copyTree(src, dst, stats) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP.has(ent.name) || ent.name.endsWith('.tmp')) continue;
    const s = path.join(src, ent.name);
    if (ent.isDirectory()) { await copyTree(s, path.join(dst, ent.name), stats); continue; }
    if (!ent.isFile()) continue;
    if (/\.png$/i.test(ent.name)) {
      const out = await toJpg(s);
      fs.writeFileSync(path.join(dst, ent.name.replace(/\.png$/i, '.jpg')), out);
      stats.images++; stats.before += fs.statSync(s).size; stats.after += out.length;
    } else if (/\.(json|jsonl|md|txt)$/i.test(ent.name)) {
      let t = fs.readFileSync(s, 'utf8');
      scan(t, s);
      t = retarget(t).replace(IMG_REF, '$1.jpg');
      fs.writeFileSync(path.join(dst, ent.name), t);
    } else fs.copyFileSync(s, path.join(dst, ent.name));
  }
}


/** A fixture that has no run log (the patterns agent's test run): let the real runner write one, with the dev stages, in a scratch copy. */
function bootstrapLog(id, dst) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-fixture-'));
  fs.cpSync(dst, path.join(tmp, 'runs', id), { recursive: true });
  const env = { ...process.env, RUNS_DIR: path.join(tmp, 'runs'), HISTORY_DIR: path.join(tmp, 'history'), CACHE_DIR: path.join(tmp, 'cache'), EXPERIMENT_FILE: path.join(tmp, 'experiment.json'), STAGES_DIR: path.join(ROOT, 'scripts/dev/stages'), SHOP_URL: 'http://localhost:4000', PUBLISH_VARIANTS: '0', HISTORY: 'off', OPENROUTER_API_KEY: '', EXA_API_KEY: '', FIRECRAWL_API_KEY: '' };
  console.log(execFileSync(process.execPath, [path.join(ROOT, 'agent/runner/run.js'), id], { env, encoding: 'utf8' }).trim().split('\n').at(-1));
  for (const f of ['log.jsonl', 'runner/capture.json']) { fs.mkdirSync(path.dirname(path.join(dst, f)), { recursive: true }); fs.copyFileSync(path.join(tmp, 'runs', id, f), path.join(dst, f)); }
  fs.rmSync(tmp, { recursive: true, force: true });
}

const stats = { images: 0, before: 0, after: 0 };
const runs = [];
for (const src of SOURCES) {
  const dir = path.join(src.from, src.id);
  if (!fs.existsSync(dir)) throw new Error(`missing source run ${dir}`);
  const dst = path.join(OUT, 'runs', src.id);
  await copyTree(dir, dst, stats);
  const briefFile = path.join(dst, 'brief.json');
  const brief = JSON.parse(fs.readFileSync(briefFile, 'utf8'));
  brief.shop_id = src.shop_id;
  brief.shop_url = `http://localhost:${DEV_PORT[src.shop_id]}`;
  validate('brief', brief);
  fs.writeFileSync(briefFile, JSON.stringify(brief, null, 2) + '\n');
  if (!fs.existsSync(path.join(dst, 'log.jsonl'))) bootstrapLog(src.id, dst); // an agent's test fixture: no log yet
  runs.push({ ...src, dst, brief });
  console.log(`run ${src.id}: ok`);
}

// ---- variant folders the fixture runs built (tiny HTML/CSS), per shop ----
const VARIANT_SRC = { poteca: arg('--variants-from', '/home/vba/hackathon/shop/variants'), lumina: arg('--lumina-variants-from', '/home/vba/hackathon/shops/lumina/variants') };
for (const [shop, from] of Object.entries(VARIANT_SRC)) {
  const wanted = new Set(runs.filter((r) => r.shop_id === shop).flatMap((r) => { const d = path.join(r.dst, 'variants'); return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : []; }));
  for (const v of fs.existsSync(from) ? fs.readdirSync(from) : []) {
    if (!wanted.has(v)) continue;
    for (const f of fs.readdirSync(path.join(from, v))) {
      const t = fs.readFileSync(path.join(from, v, f), 'utf8');
      scan(t, `${shop}/${v}/${f}`);
      const out = path.join(OUT, 'shop-variants', shop, v);
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, f), retarget(t));
    }
  }
}

// ---- history books, derived from the runs the way the runner writes them ----
const patternKey = (p) => `${p.type}@${p.page}`;
const rd = (dir, f, d = null) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return d; } };
const ledgers = {};
for (const r of [...runs].sort((a, b) => a.brief.created_at.localeCompare(b.brief.created_at))) {
  const L = (ledgers[r.shop_id] ||= []);
  const log = fs.readFileSync(path.join(r.dst, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const at = (decision, fallback) => log.find((e) => e.decision === decision)?.ts || fallback;
  const pats = rd(r.dst, 'patterns.json', { patterns: [] }).patterns;
  const byId = Object.fromEntries(pats.map((p) => [p.id, p]));
  const appr = rd(r.dst, 'approvals.json', {});
  const ev = (ts, event, extra = {}) => L.push({ ts, shop_id: r.shop_id, run_id: r.id, event, ...extra });
  ev(log[0]?.ts || r.brief.created_at, 'run_started', { data: { shop_url: r.brief.shop_url, lucky: Boolean(r.brief.options?.lucky) } });
  const rankedAt = at('ranked_gaps');
  if (rankedAt) ev(rankedAt, 'patterns_proposed', { data: { patterns: pats.map((p) => ({ key: patternKey(p), id: p.id, title: p.title, rank: p.rank, score: p.score, origin: p.origin ?? 'niche', needs_facts: p.needs_facts })) } });
  if (appr.patterns?.approved) ev(appr.patterns.at, 'patterns_selected', { data: { keys: pats.filter((p) => appr.patterns.items.includes(p.id)).map(patternKey) } });
  const vdir = path.join(r.dst, 'variants');
  const variants = fs.existsSync(vdir) ? fs.readdirSync(vdir).filter((f) => f.endsWith('.json')).map((f) => rd(vdir, f)) : [];
  const maxRounds = r.brief.options?.max_revise_rounds ?? 1;
  for (const v of variants.sort((a, b) => a.updated_at.localeCompare(b.updated_at))) {
    const p = byId[v.pattern_id];
    if (!p) continue;
    ev(v.updated_at, 'variant_built', { pattern_key: patternKey(p), pattern_id: p.id, variant_id: v.variant_id, title: p.title, data: { status: v.status, revision: v.revision, attempts: v.attempts.length, model: v.attempts.at(-1)?.model ?? null, cost_usd: v.cost_usd ?? null } });
    const lab = rd(r.dst, `lab/${v.variant_id}.json`);
    if (lab) ev(lab.created_at, 'lab_scored', { pattern_key: patternKey(p), pattern_id: p.id, variant_id: v.variant_id, title: p.title, data: { probability: lab.probability, decision: lab.decision === 'revise' && v.revision >= maxRounds ? 'ask' : lab.decision, revision: lab.revision, persona_count: lab.persona_count } });
  }
  const live = log.find((e) => e.decision === 'live');
  if (live) {
    ev(live.ts, 'went_live', { data: { arms: Object.entries(live.input?.split || {}).map(([variant_id, weight]) => ({ variant_id, weight })) } });
    const last = [...log].reverse().find((e) => e.decision === 'results_updated');
    if (appr.winner?.approved && last) ev(appr.winner.at, 'live_final', { data: { arms: last.input.arms.map(({ variant_id, visitors, add_to_cart, rate, ci_low, ci_high }) => ({ variant_id, visitors, add_to_cart, rate, ci_low, ci_high })) } });
  }
  if (appr.winner?.approved) ev(appr.winner.at, 'winner', { variant_id: appr.winner.items[0], data: { winner: appr.winner.items[0], adopt: appr.winner.adopt !== false && appr.winner.items[0] !== 'control' } });
}
fs.mkdirSync(path.join(OUT, 'ledgers'), { recursive: true });
// The real lumina ledger (from the deployed machine) replaces the derived one when present: it has the run's own events.
for (const [shop, events] of Object.entries(ledgers)) {
  const real = path.join(HISTORY_SRC, `${shop}.jsonl`);
  let lines = events;
  if (shop === 'lumina' && fs.existsSync(real)) lines = fs.readFileSync(real, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  lines.sort((a, b) => a.ts.localeCompare(b.ts));
  for (const e of lines) validate('history-event', e);
  fs.writeFileSync(path.join(OUT, 'ledgers', `${shop}.jsonl`), lines.map((e) => retarget(JSON.stringify(e))).join('\n') + '\n');
  console.log(`history ${shop}: ${lines.length} events`);
}
await browser.close();
if (problems.length) { console.error('SECRET-LOOKING STRINGS FOUND, refusing:\n' + problems.join('\n')); fs.rmSync(OUT, { recursive: true, force: true }); process.exit(1); }
console.log(`images ${stats.images}: ${(stats.before / 1e6).toFixed(1)} MB -> ${(stats.after / 1e6).toFixed(1)} MB; secret scan clean`);
