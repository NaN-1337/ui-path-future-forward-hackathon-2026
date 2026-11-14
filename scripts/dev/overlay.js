// The dev "overlay root": .dev-runtime/app is a mirror of the repo made of symlinks (code is live, edit and reload),
// except the places where the system writes data: runs/, history/, .cache/, shop/data, shop/variants and every
// shops/<pack>/{runtime,variants}. Those are real folders owned by dev mode. Every dev process runs with
// NODE_OPTIONS=--preserve-symlinks, so the repo root it sees (lib/env.js ROOT) IS the overlay: every default path
// (runs/, history/, shop runtime, adopted/, variants/) lands in .dev-runtime and nothing else needs to be redirected.
// A real .env is never visible (the overlay has none), and no repo file is ever written.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';

const DATA_DIRS = new Set(['runs', 'history', '.cache']);
const isDot = (n) => n.startsWith('.');
const link = (target, at) => { fs.rmSync(at, { recursive: true, force: true }); fs.symlinkSync(target, at); };

/** Remove every symlink below `dir` (one level), keep real folders and their data. */
function dropLinks(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isSymbolicLink()) fs.unlinkSync(path.join(dir, e.name));
}

export function registryFor(repo, portBase) {
  const reg = JSON.parse(fs.readFileSync(path.join(repo, 'shops/registry.json'), 'utf8'));
  return { shops: reg.shops.map((s, i) => ({ ...s, port: portBase + i, public_url: `http://localhost:${portBase + i}` })) };
}

/** Build (or refresh the links of) the overlay. Returns its path. */
export function buildOverlay({ repo, base, portBase, keep }) {
  const app = path.join(base, 'app');
  if (!keep) fs.rmSync(base, { recursive: true, force: true });
  fs.mkdirSync(app, { recursive: true });
  for (const d of ['', 'shop', 'shops']) dropLinks(path.join(app, d));
  const registry = registryFor(repo, portBase);

  // 1. top level: link everything except data folders, dot-files (.env, .git, ...) and the two engine folders
  for (const e of fs.readdirSync(repo, { withFileTypes: true })) {
    if (isDot(e.name) || DATA_DIRS.has(e.name) || ['shop', 'shops', 'prod-e2e-shots'].includes(e.name)) continue;
    link(path.join(repo, e.name), path.join(app, e.name));
  }
  for (const d of DATA_DIRS) fs.mkdirSync(path.join(app, d), { recursive: true });

  // 2. shop/ (Poteca engine + data): link all but data/ and variants/
  const shopDir = path.join(app, 'shop');
  fs.mkdirSync(path.join(shopDir, 'data'), { recursive: true });
  fs.mkdirSync(path.join(shopDir, 'variants'), { recursive: true });
  for (const e of fs.readdirSync(path.join(repo, 'shop'), { withFileTypes: true })) {
    if (['data', 'variants'].includes(e.name)) continue;
    link(path.join(repo, 'shop', e.name), path.join(shopDir, e.name));
  }
  for (const e of fs.readdirSync(path.join(repo, 'shop/data'), { withFileTypes: true })) {
    if (e.isFile() && /\.json$/.test(e.name) && e.name !== 'experiment.json') link(path.join(repo, 'shop/data', e.name), path.join(shopDir, 'data', e.name));
  }

  // 3. shops/: registry with dev ports (real file), packs linked except runtime/ and variants/
  const shopsDir = path.join(app, 'shops');
  fs.mkdirSync(shopsDir, { recursive: true });
  fs.writeFileSync(path.join(shopsDir, 'registry.json'), JSON.stringify(registry, null, 2) + '\n');
  for (const e of fs.readdirSync(path.join(repo, 'shops'), { withFileTypes: true })) {
    if (e.name === 'registry.json') continue;
    const src = path.join(repo, 'shops', e.name);
    if (!e.isDirectory() || !fs.existsSync(path.join(src, 'shop.json'))) { link(src, path.join(shopsDir, e.name)); continue; }
    const dst = path.join(shopsDir, e.name);
    dropLinks(dst);
    fs.mkdirSync(path.join(dst, 'runtime'), { recursive: true });
    fs.mkdirSync(path.join(dst, 'variants'), { recursive: true });
    for (const f of fs.readdirSync(src, { withFileTypes: true })) {
      if (['runtime', 'variants', 'shots'].includes(f.name)) continue;
      link(path.join(src, f.name), path.join(dst, f.name));
    }
  }
  return { app, registry };
}

const cp = (a, b) => fs.cpSync(a, b, { recursive: true });
const TEXT = /\.(json|jsonl|md)$/;
function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p); else yield p;
  }
}

/** Copy the fixtures (dev/) into the overlay: runs, history books, variant folders, the live-results DB rows. */
export function seed({ repo, app, registry, defaultBase = 4000 }) {
  const dev = path.join(repo, 'dev');
  if (!fs.existsSync(path.join(dev, 'runs'))) throw new Error('dev/runs is missing; the fixtures are part of the repo (dev/).');
  cp(path.join(dev, 'runs'), path.join(app, 'runs'));
  cp(path.join(dev, 'ledgers'), path.join(app, 'history'));
  // Fixture files carry the default dev URLs (localhost:4000..4005); patch them when another port base is used.
  const base = registry.shops[0].port;
  if (base !== defaultBase) {
    for (const root of [path.join(app, 'runs'), path.join(app, 'history')]) for (const f of walk(root)) {
      if (!TEXT.test(f) || fs.statSync(f).size > 2e6) continue;
      let t = fs.readFileSync(f, 'utf8');
      const n = t.replace(/http:\/\/localhost:(400[0-5])\b/g, (_, p) => `http://localhost:${base + Number(p) - defaultBase}`);
      if (n !== t) fs.writeFileSync(f, n);
    }
  }
  // variant folders the fixture runs built, plus the tracked sample variant of Poteca
  const variantsDir = (s) => path.join(app, s.pack || 'shop', 'variants');
  for (const s of registry.shops) {
    const from = [!s.pack && path.join(repo, 'shop/variants'), path.join(dev, 'shop-variants', s.id)].filter((d) => d && fs.existsSync(d));
    for (const src of from) for (const v of fs.readdirSync(src)) cp(path.join(src, v), path.join(variantsDir(s), v));
  }
  // The shop engines' view of the world: Poteca ended the last fixture run's test, like the deployed shop.
  const runtime = (s) => (s.pack ? path.join(app, s.pack, 'runtime') : path.join(app, 'shop/data'));
  const poteca = registry.shops.find((s) => !s.pack);
  const fixtureRuns = fs.readdirSync(path.join(dev, 'runs'));
  for (const s of registry.shops) {
    const file = path.join(dev, 'ledgers', `${s.id}.jsonl`);
    if (!fs.existsSync(file)) continue;
    const events = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    seedEvents(path.join(runtime(s), 'events.sqlite'), events.filter((e) => e.event === 'live_final' && fixtureRuns.includes(e.run_id)));
  }
  // A pack engine creates its experiment.json without `updated_at`, which the runner's schema check rejects at go-live
  // (found by `npm run dev -- --check`; also true of the deployed packs). Start every pack with a valid "off" file.
  for (const s of registry.shops.filter((x) => x.pack)) {
    const f = path.join(app, s.pack, 'runtime', 'experiment.json');
    if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify({ run_id: null, status: 'off', arms: [], winner: null, updated_at: new Date().toISOString() }, null, 2) + '\n');
  }
  const last = 'prod-e2e-202611132215';
  if (poteca && fixtureRuns.includes(last)) {
    const arms = ['control', 'v-p1-benefits', 'v-p2-benefits', 'v-p3-offer-framing'].map((variant_id) => ({ variant_id, weight: 1 }));
    fs.writeFileSync(path.join(app, 'shop/data/experiment.json'), JSON.stringify({ run_id: last, status: 'ended', arms, winner: 'control', updated_at: new Date().toISOString() }, null, 2) + '\n');
  }
}

/** Rows in the shop's events DB that add up to the arms' final numbers (so a finished run's Live tab has its results). */
function seedEvents(dbFile, finals) {
  if (!finals.length) return;
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new DatabaseSync(dbFile);
  db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, ts TEXT, visitor_id TEXT, variant TEXT, type TEXT CHECK(type IN ('view','add_to_cart','checkout')), path TEXT, run_id TEXT, internal INTEGER DEFAULT 0); CREATE INDEX IF NOT EXISTS events_run ON events(run_id, variant, visitor_id); CREATE TABLE IF NOT EXISTS errors(id INTEGER PRIMARY KEY, ts TEXT, visitor_id TEXT, variant TEXT, path TEXT, run_id TEXT, message TEXT, internal INTEGER DEFAULT 0);`);
  const ins = db.prepare('INSERT INTO events(ts,visitor_id,variant,type,path,run_id,internal) VALUES(?,?,?,?,?,?,0)');
  db.exec('BEGIN');
  for (const f of finals) {
    const t0 = Date.parse(f.ts) - 600_000;
    for (const a of f.data.arms) {
      const views = Math.max(a.visitors, Math.round(a.visitors * 2));
      for (let i = 0; i < a.visitors; i++) {
        const vid = crypto.randomUUID();
        const ts = (k) => new Date(t0 + (i * 17 + k) * 1000).toISOString();
        for (let k = 0; k < Math.floor(views / a.visitors) + (i < views % a.visitors ? 1 : 0); k++) ins.run(ts(k), vid, a.variant_id, 'view', k ? '/p/x' : '/', f.run_id);
        if (i < a.add_to_cart) ins.run(ts(5), vid, a.variant_id, 'add_to_cart', '/cart', f.run_id);
        if (i < (a.checkout ?? 0)) ins.run(ts(9), vid, a.variant_id, 'checkout', '/checkout', f.run_id);
      }
    }
  }
  db.exec('COMMIT');
  db.close();
}
