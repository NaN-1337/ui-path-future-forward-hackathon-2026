// Synthetic visitors for the dev shops, so live cards move: `npm run dev -- --traffic`.
// Plain HTTP visitors with a cookie jar, only ever sent to the local dev ports. They look like any shopper (no
// internal flag), so they are counted. Each arm gets its own, stable add-to-cart probability, so a "winner" emerges.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hash = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
/** Probability that a visitor of this arm adds to cart: control 12%, variants -4..+10 points, fixed per arm id. */
export const armRate = (id) => (id === 'control' ? 0.12 : 0.12 - 0.04 + (hash(id) % 15) / 100);

class Jar {
  #c = new Map();
  absorb(res) { for (const line of res.headers.getSetCookie?.() ?? []) { const [kv] = line.split(';'); const i = kv.indexOf('='); this.#c.set(kv.slice(0, i).trim(), kv.slice(i + 1)); } }
  get(k) { const v = this.#c.get(k); return v === undefined ? undefined : decodeURIComponent(v); }
  header() { return [...this.#c].map(([k, v]) => `${k}=${v}`).join('; '); }
}

async function visit(shopUrl) {
  const jar = new Jar();
  const f = async (path, init = {}) => {
    const res = await fetch(new URL(path, shopUrl), { redirect: 'manual', signal: AbortSignal.timeout(5000), ...init, headers: { cookie: jar.header(), ...(init.headers || {}) } });
    jar.absorb(res);
    return res;
  };
  const home = await (await f('/')).text();
  const arm = jar.get('ab_variant');
  if (!arm) return null; // no live test on this shop: nothing is tracked, nothing to simulate
  const slugs = [...new Set([...home.matchAll(/href="\/p\/([^"?#]+)/g)].map((m) => m[1]))];
  let slug = slugs[0];
  if (!slug) { const cat = home.match(/href="(\/c\/[^"?#]+)/)?.[1]; if (cat) slug = (await (await f(cat)).text()).match(/href="\/p\/([^"?#]+)/)?.[1]; }
  if (!slug || Math.random() > 0.75) return arm;
  const page = await (await f(`/p/${slug}`)).text();
  if (Math.random() < armRate(arm)) {
    const opt = page.match(/<option([^>]*)>([^<]*)<\/option>/); // first size: value="..." when present, else its text
    const size = opt && (opt[1].match(/value="([^"]*)"/)?.[1] ?? opt[2].replace(/&amp;/g, '&'));
    await f('/cart', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ slug, ...(size && { size }) }).toString() });
    if (Math.random() < 0.4) await f('/api/event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'checkout', path: '/checkout' }) });
  }
  return arm;
}

/** Start the simulator. Returns { stop, stats }. `shops`: [{ id, url }]. */
export function startTraffic(shops, { perSecond = 2, log = () => {} } = {}) {
  let stopped = false;
  const stats = { visitors: 0, byShop: {} };
  (async () => {
    while (!stopped) {
      const shop = shops[Math.floor(Math.random() * shops.length)];
      try {
        const arm = await visit(shop.url);
        if (arm) { stats.visitors++; stats.byShop[shop.id] = (stats.byShop[shop.id] ?? 0) + 1; }
      } catch { /* shop restarting or busy: skip */ }
      await sleep(1000 / perSecond);
    }
  })();
  log(`traffic: ~${perSecond} synthetic visitors/s to ${shops.map((s) => s.url).join(', ')} (only counted while a test is live)`);
  return { stats, stop: () => { stopped = true; } };
}
