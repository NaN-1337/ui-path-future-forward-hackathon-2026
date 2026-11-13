// Starts a private copy of the shop for checks: own port (>=4400), own variants dir, own DB and
// experiment file, so the deployed shop (3000) and its live split are never touched.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from '../../lib/env.js';

const portFree = (port) => new Promise((resolve) => {
  const s = net.createServer().once('error', () => resolve(false)).once('listening', () => s.close(() => resolve(true)));
  s.listen(port, '127.0.0.1');
});
export async function freePort(from = 4400, to = 4999) {
  const start = from + Math.floor(Math.random() * (to - from));
  for (let i = 0; i <= to - from; i++) {
    const p = from + ((start - from + i) % (to - from + 1));
    if (await portFree(p)) return p;
  }
  throw new Error('no free port in 4400-4999');
}

/** startShop({ variantsDir, workDir }) -> { url, port, stop(), output() } */
export async function startShop({ variantsDir, workDir, timeoutMs = 20_000 }) {
  const server = path.join(ROOT, 'shop/server.js');
  if (!fs.existsSync(server)) throw new Error('shop/server.js is missing');
  let lastErr;
  for (let tries = 0; tries < 3; tries++) {
    const port = await freePort();
    const env = { ...process.env, SHOP_PORT: String(port), SHOP_VARIANTS_DIR: variantsDir, SHOP_DB: path.join(workDir, 'events.sqlite'), EXPERIMENT_FILE: path.join(workDir, 'experiment.json'), SHOP_URL: `http://127.0.0.1:${port}` };
    const child = spawn(process.execPath, [server], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const url = `http://127.0.0.1:${port}`;
    const stop = () => new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode) return resolve();
      child.once('exit', () => resolve());
      child.kill('SIGTERM');
      setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 3000).unref();
    });
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && child.exitCode === null) {
      try {
        const r = await fetch(`${url}/healthz`);
        if (r.ok && (await r.json()).ok) return { url, port, stop, output: () => out };
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    lastErr = new Error(`shop did not become healthy on port ${port}: ${out.slice(-400)}`);
    await stop();
  }
  throw lastErr;
}
