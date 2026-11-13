// Connections to other places a shop can live (today: Vercel). The token is stored server-side only, in a 0600 file
// outside the repo (default ~/.config/splitpath/connections.json). It is never sent back to the browser and never logged.
// Vercel REST API (https://vercel.com/docs/rest-api): GET /v2/user, GET /v10/projects, GET /v9/projects/{id}/domains.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../../lib/env.js';

/** API base, overridable for tests (a mocked Vercel API). */
export const vercelApi = () => (process.env.VERCEL_API_URL || 'https://api.vercel.com').replace(/\/+$/, '');

export function connectionsFile() {
  if (process.env.SPLITPATH_CONNECTIONS_FILE) return path.resolve(process.env.SPLITPATH_CONNECTIONS_FILE);
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'splitpath', 'connections.json');
}

function assertOutsideRepo(file) {
  const r = path.relative(ROOT, file);
  if (r === '' || (!r.startsWith('..') && !path.isAbsolute(r))) throw new Error('The connections file must live outside the repository, so a token can never be committed.');
}

function readStore() {
  try {
    const v = JSON.parse(fs.readFileSync(connectionsFile(), 'utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function writeStore(store) {
  const file = connectionsFile();
  assertOutsideRepo(file);
  if (!Object.keys(store).length) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

/** What the browser may see: never the token. */
export function publicConnections() {
  const v = readStore().vercel;
  return {
    vercel: v?.token
      ? { connected: true, account: v.account || null, team: v.team || null, connected_at: v.connected_at || null }
      : { connected: false },
  };
}

export class ConnectionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const TOKEN_RE = /^[A-Za-z0-9_-]{8,200}$/;
const TEAM_RE = /^[A-Za-z0-9_-]{1,100}$/;
const teamQuery = (team) => (!team ? '' : team.startsWith('team_') ? `teamId=${encodeURIComponent(team)}` : `slug=${encodeURIComponent(team)}`);

/** One authenticated GET. Errors carry a plain message; the token never appears in it. */
async function vercelGet(pathname, token, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${vercelApi()}${pathname}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: ctrl.signal });
  } catch (err) {
    throw new ConnectionError(err?.name === 'AbortError' ? 'Vercel did not answer in time. Try again.' : 'Could not reach Vercel from this server.', 502);
  } finally {
    clearTimeout(timer);
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    // not JSON
  }
  if (!res.ok) {
    const said = typeof body?.error?.message === 'string' ? body.error.message.split(token).join('[token]').slice(0, 160) : '';
    if (res.status === 401 || res.status === 403) throw new ConnectionError(`Vercel did not accept this token (HTTP ${res.status}).${said ? ` Vercel says: ${said}` : ''} Create a new one under Account settings → Tokens.`, 401);
    throw new ConnectionError(`Vercel answered HTTP ${res.status}.${said ? ` ${said}` : ''}`, 502);
  }
  return body;
}

/** Verify the token with Vercel, then store it. Returns the public view (no token). */
export async function connectVercel({ token, team } = {}, { fetchImpl } = {}) {
  const t = String(token || '').trim();
  const tm = String(team || '').trim();
  if (!TOKEN_RE.test(t)) throw new ConnectionError('That does not look like a Vercel token. Paste the token exactly as Vercel shows it.');
  if (tm && !TEAM_RE.test(tm)) throw new ConnectionError('Team must be a team ID (team_…) or a team slug.');
  const me = await vercelGet('/v2/user', t, { fetchImpl });
  const u = me?.user || {};
  // A team the token cannot read fails here, not later on the Shops page.
  if (tm) await vercelGet(`/v10/projects?limit=1&${teamQuery(tm)}`, t, { fetchImpl });
  const store = readStore();
  store.vercel = {
    token: t,
    team: tm || null,
    account: { username: typeof u.username === 'string' ? u.username : null, name: typeof u.name === 'string' ? u.name : null },
    connected_at: new Date().toISOString(),
  };
  writeStore(store);
  projectCache = null;
  return publicConnections();
}

export function disconnectVercel() {
  const store = readStore();
  delete store.vercel;
  writeStore(store);
  projectCache = null;
  return publicConnections();
}

const hostOf = (u) => {
  try {
    return new URL(/^https?:\/\//.test(u) ? u : `https://${u}`).host;
  } catch {
    return null;
  }
};
/** Custom domains first, then *.vercel.app; deduplicated hosts. */
function rankDomains(list) {
  const seen = new Set();
  const out = [];
  for (const d of list) {
    const h = hostOf(d);
    if (!h || seen.has(h)) continue;
    seen.add(h);
    out.push(h);
  }
  return out.sort((a, b) => Number(a.endsWith('.vercel.app')) - Number(b.endsWith('.vercel.app')));
}

/** Production hostnames a project object already carries (alias[] with production target, targets.production). */
export function productionDomains(p) {
  const out = [];
  for (const a of Array.isArray(p?.alias) ? p.alias : []) {
    const prod = a?.environment === 'production' || a?.target === 'PRODUCTION';
    if (prod && typeof a.domain === 'string' && !a.redirect) out.push(a.domain);
  }
  const prodTarget = p?.targets?.production;
  for (const a of Array.isArray(prodTarget?.alias) ? prodTarget.alias : []) if (typeof a === 'string') out.push(a);
  if (typeof prodTarget?.aliasFinal === 'string') out.push(prodTarget.aliasFinal);
  return rankDomains(out);
}

let projectCache = null; // { at, key, value }
const PROJECT_TTL_MS = 60_000;

/** The account's (or team's) projects with their production URLs, as importable sites. */
export async function listVercelProjects({ fetchImpl, fresh = false } = {}) {
  const v = readStore().vercel;
  if (!v?.token) throw new ConnectionError('Vercel is not connected.', 409);
  const key = `${v.connected_at}:${v.team || ''}`;
  if (!fresh && projectCache?.key === key && Date.now() - projectCache.at < PROJECT_TTL_MS) return projectCache.value;
  const tq = teamQuery(v.team);
  const projects = [];
  let from = null;
  for (let page = 0; page < 5; page++) {
    const q = ['limit=100', tq, from ? `from=${encodeURIComponent(from)}` : ''].filter(Boolean).join('&');
    const body = await vercelGet(`/v10/projects?${q}`, v.token, { fetchImpl });
    const list = Array.isArray(body) ? body : Array.isArray(body?.projects) ? body.projects : [];
    projects.push(...list);
    from = body?.pagination?.next ?? null;
    if (!from || !list.length) break;
  }
  const out = [];
  for (const p of projects.slice(0, 200)) {
    if (!p || typeof p.id !== 'string') continue;
    let domains = productionDomains(p);
    if (!domains.length) {
      // Not in the list payload: ask for the project's verified production domains.
      try {
        const d = await vercelGet(`/v9/projects/${encodeURIComponent(p.id)}/domains?production=true&verified=true&redirects=false${tq ? `&${tq}` : ''}`, v.token, { fetchImpl });
        domains = rankDomains((d?.domains || []).filter((x) => x && !x.redirect && !x.gitBranch).map((x) => x.name));
      } catch {
        domains = [];
      }
    }
    out.push({
      id: p.id,
      name: String(p.name || p.id),
      framework: typeof p.framework === 'string' ? p.framework : null,
      updated_at: Number.isFinite(p.updatedAt) ? new Date(p.updatedAt).toISOString() : null,
      production_url: domains[0] ? `https://${domains[0]}` : null,
      domains,
      repo: p.link && typeof p.link.repo === 'string' ? `${p.link.org ? `${p.link.org}/` : ''}${p.link.repo}` : null,
    });
  }
  const value = { account: v.account, team: v.team, projects: out, fetched_at: new Date().toISOString() };
  projectCache = { at: Date.now(), key, value };
  return value;
}
