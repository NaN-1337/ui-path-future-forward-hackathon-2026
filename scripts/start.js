// One command: shop (3000) + console (3100). Console spawns runners for runs.
import '../lib/env.js';
import { spawn } from 'node:child_process';
const procs = [['shop', 'shop/server.js'], ['console', 'console/server.js']].map(([name, file]) => {
  const p = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const tag = (d) => d.toString().split('\n').filter(Boolean).forEach((l) => console.log(`[${name}] ${l}`));
  p.stdout.on('data', tag); p.stderr.on('data', tag);
  p.on('exit', (c) => { console.log(`[${name}] exited ${c}`); procs.forEach((q) => q.kill()); process.exit(c ?? 1); });
  return p;
});
process.on('SIGINT', () => procs.forEach((p) => p.kill()));
process.on('SIGTERM', () => procs.forEach((p) => p.kill()));
