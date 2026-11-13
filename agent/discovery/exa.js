// Exa client over plain fetch. Every call goes through lib/cache.js, keyed by the request body.
import '../../lib/env.js';
import { cached } from '../../lib/cache.js';
import { countNet } from './util.js';

const BASE = 'https://api.exa.ai';
export const hasExa = () => Boolean(process.env.EXA_API_KEY);

async function post(endpoint, body, opts) {
  return cached('exa', { endpoint, body }, async () => {
    const key = process.env.EXA_API_KEY;
    if (!key) throw new Error('EXA_API_KEY not set');
    countNet('exa');
    const res = await fetch(`${BASE}${endpoint}`, { method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`exa ${endpoint} ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
    return { results: (data.results || []).map((r) => ({ url: r.url, title: r.title || '', highlights: r.highlights || [], text: r.text || '' })), cost: data.costDollars?.total ?? null };
  }, opts);
}

const HIGHLIGHTS = { highlights: { maxCharacters: 400 } };
export const search = (query, { country, numResults = 10 } = {}, opts) =>
  post('/search', { query, type: 'auto', numResults, ...(country && { userLocation: country }), contents: HIGHLIGHTS }, opts);
export const findSimilar = (url, { numResults = 8 } = {}, opts) =>
  post('/findSimilar', { url, numResults, excludeSourceDomain: true, contents: HIGHLIGHTS }, opts);
/** Title and a short text excerpt for URLs we already know (the owner's competitors). */
export const contents = (urls, opts) =>
  post('/contents', { urls, text: { maxCharacters: 600 } }, opts);
