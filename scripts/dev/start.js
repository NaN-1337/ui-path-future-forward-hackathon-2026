// No-secrets development mode: the whole product on your laptop, nothing outside .dev-runtime/ touched, no keys needed.
//   npm run dev                  all six shops + the console, fixture data, stub stages
//   npm run dev -- --traffic     plus synthetic visitors so live cards move
//   npm run dev -- --keep        keep .dev-runtime/ data from the last session (default: fresh fixtures every start)
//   npm run dev -- --check       start, verify everything with a browser, drive a stub run to done, stop (exit code 0/1)
//   --console-port 4100  --shop-port-base 4000   (or DEV_CONSOLE_PORT / DEV_SHOP_PORT_BASE)
// See DEV.md. This file only uses plain Node: it never reads .env.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startTraffic } from './traffic.js';

// Chromium system libs unpacked without sudo on the lead's VPS (see DECISIONS.md); same rule as lib/env.js. Absent elsewhere: no effect.
const chromeLibs = path.join(os.homedir(), '.local/chromelibs/usr/lib/x86_64-linux-gnu');
if (fs.existsSync(chromeLibs) && !(process.env.LD_LIBRARY_PATH || '').includes(chromeLibs)) process.env.LD_LIBRARY_PATH = [chromeLibs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, env, d) => { const i = argv.indexOf(n); return Number(i >= 0 ? argv[i + 1] : process.env[env] ?? d); };
if (flag('--help') || flag('-h')) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 9).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(0); }
const CONSOLE_PORT = opt('--console-port', 'DEV_CONSOLE_PORT', 4100);
const PORT_BASE = opt('--shop-port-base', 'DEV_SHOP_PORT_BASE', 4000);
const BASE = path.join(REPO, '.dev-runtime');
const DEPLOYED = new Set([3000, 3001, 3002, 3003, 3004, 3005, 3100]);
const die = (m) => { console.error(`dev: ${m}`); process.exit(1); };

const freePort = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).once('listening', () => s.close(() => resolve(true))).listen(port, '127.0.0.1'); });
const waitHealthy = async (url, ms = 40000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if ((await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(1500) })).ok) return true; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 250)); }
  return false;
};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** A tiny stand-in for api.vercel.com so the Connections page is clickable (any token of 8+ characters works). */
function mockVercel() {
  const projects = [
    { id: 'prj_dev1', name: 'demo-shop-ro', framework: 'nextjs', updatedAt: Date.now() - 86400e3, link: { org: 'example-org', repo: 'demo-shop' } },
    { id: 'prj_dev2', name: 'boutique-lumina', framework: 'astro', updatedAt: Date.now() - 5 * 86400e3 },
  ];
  const domains = { prj_dev1: ['demo-shop.example.com'], prj_dev2: ['boutique.example.org'] };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (!/^Bearer\s+\S{8,}/.test(req.headers.authorization || '')) return send(403, { error: { message: 'dev mock: send any token of 8+ characters' } });
    if (u.pathname === '/v2/user') return send(200, { user: { username: 'dev-user', name: 'Dev User' } });
    if (u.pathname === '/v10/projects') return send(200, { projects });
    const m = u.pathname.match(/^\/v9\/projects\/([^/]+)\/domains$/);
    if (m) return send(200, { domains: (domains[m[1]] || []).map((name) => ({ name })) });
    send(404, { error: { message: 'dev mock: not found' } });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

/** Environment of every dev process: stub stages, nothing published, no secrets, everything under .dev-runtime/. */
function devEnv({ app, vercelUrl, ports }) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/(API_KEY|_TOKEN|_SECRET|PASSWORD)$/i.test(k) || /^(ENV_FILE|SHOP_PACK|SHOP_DB|EXPERIMENT_FILE|SHOP_VARIANTS_DIR|ADOPTED_DIR|FACTS_FILE|STAGES|OFFLINE|HISTORY|LAB_SHOP_URL)$/.test(k)) delete env[k];
  for (const k of ['OPENROUTER_API_KEY', 'EXA_API_KEY', 'FIRECRAWL_API_KEY']) env[k] = ''; // present but empty: "no key" for any code that looks
  const flags = '--preserve-symlinks --preserve-symlinks-main --disable-warning=ExperimentalWarning';
  return {
    ...env,
    NODE_OPTIONS: [env.NODE_OPTIONS, flags].filter(Boolean).join(' '),
    DEV_MODE: '1',
    STAGES_DIR: path.join(app, 'scripts/dev/stages'),
    PUBLISH_VARIANTS: '0',
    RUNS_DIR: path.join(app, 'runs'),
    HISTORY_DIR: path.join(app, 'history'),
    CACHE_DIR: path.join(app, '.cache'),
    CONSOLE_CACHE_DIR: path.join(app, '.cache/console'),
    SHOPS_STATE_DIR: path.join(app, 'state/shops'), // shop profiles, run settings and schedules (the scheduler runs: stub stages, no cost)
    SPLITPATH_CONNECTIONS_FILE: path.join(BASE, 'connections.json'),
    VERCEL_API_URL: vercelUrl,
    SHOP_URL: ports.shops[0].url,
    PUBLIC_SHOP_URL: ports.shops[0].url,
    CONSOLE_URL: ports.console,
    CONSOLE_PORT: String(CONSOLE_PORT),
  };
}

async function main() {
  process.removeAllListeners('warning'); // node:sqlite is experimental on Node 22: keep the launcher quiet (children get --disable-warning)
  const { buildOverlay, seed } = await import('./overlay.js');
  for (const p of [CONSOLE_PORT, ...Array.from({ length: 6 }, (_, i) => PORT_BASE + i)]) if (DEPLOYED.has(p)) die(`port ${p} belongs to the deployed system; choose other ports (--console-port, --shop-port-base).`);
  const keep = flag('--keep') && fs.existsSync(path.join(BASE, 'app/runs'));
  const { app, registry } = buildOverlay({ repo: REPO, base: BASE, portBase: PORT_BASE, keep });
  const shops = registry.shops.map((s) => ({ id: s.id, name: s.name, port: s.port, url: `http://localhost:${s.port}` }));
  const consoleUrl = `http://localhost:${CONSOLE_PORT}`;
  for (const port of [CONSOLE_PORT, ...shops.map((s) => s.port)]) if (!(await freePort(port))) die(`port ${port} is already in use (an earlier dev session still running?). Stop it, or pass --console-port / --shop-port-base.`);
  if (!keep) seed({ repo: REPO, app, registry });
  fs.mkdirSync(path.join(BASE, 'logs'), { recursive: true });

  const vercel = await mockVercel();
  const env = devEnv({ app, vercelUrl: vercel.url, ports: { shops, console: consoleUrl } });
  const children = [];
  const start = (name, file, args = [], extra = {}) => {
    const log = fs.createWriteStream(path.join(BASE, 'logs', `${name}.log`));
    const p = spawn(process.execPath, [path.join(app, file), ...args], { cwd: app, env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
    const tee = (d) => { log.write(d); if (!flag('--check')) d.toString().split('\n').filter(Boolean).forEach((l) => console.log(`[${name}] ${l}`)); };
    p.stdout.on('data', tee); p.stderr.on('data', tee);
    p.on('exit', (code, sig) => { log.end(); if (!stopping) { console.error(`dev: ${name} exited (${sig || code}); see .dev-runtime/logs/${name}.log`); stop(1); } });
    children.push(p);
    return p;
  };
  let stopping = false, traffic = null;
  const stop = async (code = 0) => {
    if (stopping) return; stopping = true;
    traffic?.stop();
    // runners the console spawned (detached) and their locks
    const runsDir = path.join(app, 'runs');
    for (const r of fs.existsSync(runsDir) ? fs.readdirSync(runsDir) : []) for (const f of ['runner.pid', 'runner.lock']) {
      try { const pid = Number(fs.readFileSync(path.join(runsDir, r, f), 'utf8').match(/\d+/)?.[0]); if (pid && alive(pid)) process.kill(pid, 'SIGTERM'); } catch { /* none */ }
    }
    for (const c of children) try { c.kill('SIGTERM'); } catch { /* gone */ }
    const end = Date.now() + 4000;
    while (Date.now() < end && children.some((c) => c.exitCode === null && c.signalCode === null)) await new Promise((r) => setTimeout(r, 100));
    for (const c of children) if (c.exitCode === null && c.signalCode === null) try { c.kill('SIGKILL'); } catch { /* gone */ }
    vercel.server.close();
    process.exit(code);
  };
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => stop(0));

  for (const s of shops) start(`shop-${s.id}`, 'scripts/run-shop.js', [s.id]);
  start('console', 'console/server.js');
  const up = await Promise.all([consoleUrl, ...shops.map((s) => s.url)].map((u) => waitHealthy(u)));
  if (up.includes(false)) { console.error(`dev: not everything came up (${[consoleUrl, ...shops.map((s) => s.url)].filter((_, i) => !up[i]).join(', ')}); see .dev-runtime/logs/`); await stop(1); }

  // Runs that wait for an approval need their runner watching, as on the deployed system: resume the seeded ones.
  for (const r of (await (await fetch(`${consoleUrl}/api/runs`)).json()).runs) {
    if (r.status === 'waiting' && !r.runner.running) await fetch(`${consoleUrl}/api/runs/${r.run_id}/resume`, { method: 'POST' }).catch(() => {});
  }
  if (flag('--traffic') || flag('--check')) traffic = startTraffic(shops, { perSecond: flag('--check') ? 6 : 2, log: flag('--check') ? () => {} : console.log });
  if (flag('--check')) {
    const { runCheck } = await import('./check.js');
    const ok = await runCheck({ repo: REPO, app, consoleUrl, shops, traffic });
    return stop(ok ? 0 : 1);
  }
  console.log(`
  Splitpath dev mode (no keys, stub stages, fixture data)

    console   ${consoleUrl}
    shops     ${shops.map((s) => `${s.id} :${s.port}`).join('  ')}
    data      ${path.relative(REPO, app)}/{runs,history,shop,shops/*/runtime}   (fresh each start; --keep to preserve)
    logs      .dev-runtime/logs/
    traffic   ${traffic ? 'on' : 'off (restart with --traffic)'}

  Ctrl+C stops everything.
`);
}
main().catch((e) => { console.error(e); process.exit(1); });
