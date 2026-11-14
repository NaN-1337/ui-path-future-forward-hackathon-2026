// Publish every registered shop (and the console) through the Cloudflare tunnel, no dashboard clicks.
//   node scripts/sync-tunnel.js [--dry-run]
// Reads shops/registry.json, rewrites the ingress of ~/.cloudflared/hackathon.yml (keeps tunnel id and
// credentials), ensures a proxied CNAME <host> -> <tunnel>.cfargotunnel.com for each hostname, then
// restarts the user service hackathon-tunnel. Needs CF_API_TOKEN in ~/.config/cloudflared/api.env
// (Tunnel:Edit, DNS:Edit, Zone:Read on the zone). The console stays behind Cloudflare Access.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import '../lib/env.js';
import { listShops } from '../lib/shops.js';

const DRY = process.argv.includes('--dry-run');
const CFG = process.env.TUNNEL_CONFIG || path.join(os.homedir(), '.cloudflared/hackathon.yml');
const tokenFile = path.join(os.homedir(), '.config/cloudflared/api.env');
const token = process.env.CF_API_TOKEN || (fs.existsSync(tokenFile) && fs.readFileSync(tokenFile, 'utf8').match(/CF_API_TOKEN=(\S+)/)?.[1]);
if (!token) { console.error(`no CF_API_TOKEN (expected in ${tokenFile})`); process.exit(2); }
const CONSOLE = { hostname: process.env.CONSOLE_HOST || 'console.bdycot.com', port: 3100 };

const yml = fs.readFileSync(CFG, 'utf8');
const tunnelId = yml.match(/^tunnel:\s*(\S+)/m)?.[1];
const credLine = yml.match(/^credentials-file:.*$/m)?.[0];
if (!tunnelId || !credLine) throw new Error(`cannot read tunnel id/credentials from ${CFG}`);

// The presentation (scripts/serve-slides.js), public like the shops. SLIDES_HOST= (empty) leaves it out.
const SLIDES = { hostname: process.env.SLIDES_HOST ?? 'slides.bdycot.com', port: Number(process.env.SLIDES_PORT || 3200) };
const routes = [
  ...listShops().map((s) => ({ hostname: new URL(s.public_url).hostname, port: s.port })),
  CONSOLE,
  ...(SLIDES.hostname ? [SLIDES] : []),
];
const zoneName = routes[0].hostname.split('.').slice(-2).join('.');
const next = [
  `tunnel: ${tunnelId}`,
  credLine,
  '',
  'ingress:',
  ...routes.flatMap((r) => [`  - hostname: ${r.hostname}`, `    service: http://localhost:${r.port}`]),
  '  - service: http_status:404',
  '',
].join('\n');

const api = async (p, init = {}) => {
  const res = await fetch(`https://api.cloudflare.com/client/v4${p}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
  const d = await res.json();
  if (!d.success) throw new Error(`${p}: ${JSON.stringify(d.errors)}`);
  return d.result;
};
const [zone] = await api(`/zones?name=${zoneName}`);
const target = `${tunnelId}.cfargotunnel.com`;
for (const r of routes) {
  const existing = await api(`/zones/${zone.id}/dns_records?name=${r.hostname}`);
  const rec = existing.find((x) => x.type === 'CNAME');
  if (rec && rec.content === target && rec.proxied) { console.log(`dns ok      ${r.hostname}`); continue; }
  if (existing.some((x) => x.type !== 'CNAME')) { console.log(`dns SKIP    ${r.hostname}: a non-CNAME record exists, leaving it alone`); continue; }
  if (DRY) { console.log(`dns would ${rec ? 'fix' : 'add'} ${r.hostname}`); continue; }
  const body = JSON.stringify({ type: 'CNAME', name: r.hostname, content: target, proxied: true, comment: 'hackathon shop tunnel' });
  await (rec ? api(`/zones/${zone.id}/dns_records/${rec.id}`, { method: 'PUT', body }) : api(`/zones/${zone.id}/dns_records`, { method: 'POST', body }));
  console.log(`dns ${rec ? 'fixed' : 'added'}   ${r.hostname} -> ${target}`);
}
if (next === yml) console.log('tunnel config unchanged');
else if (DRY) console.log(`would write ${CFG}:\n${next}`);
else {
  fs.copyFileSync(CFG, `${CFG}.bak`);
  fs.writeFileSync(CFG, next);
  execFileSync('systemctl', ['--user', 'restart', 'hackathon-tunnel']);
  console.log(`tunnel config written (${routes.length} hostnames), hackathon-tunnel restarted`);
}
