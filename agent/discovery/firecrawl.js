// Firecrawl over plain fetch (REST v2). One scrape = markdown + links + full-page screenshot.
// The screenshot is downloaded immediately (Firecrawl URLs expire) into cacheDir('screenshots').
// Deterministic outcomes (blocked, 404) are cached; transient ones (402/429/5xx, timeouts) throw and are not.
import fs from 'node:fs';
import path from 'node:path';
import '../../lib/env.js';
import { cached, cacheDir, hashKey } from '../../lib/cache.js';
import { VIEWPORT, MAX_SHOT_HEIGHT, MAX_MARKDOWN, DISMISS_JS, countNet, politely, hostOf, detectBlock, clip, parseOverlayResult } from './util.js';
import { cropPng, pngInfo, isPng } from './png.js';

const BASE = 'https://api.firecrawl.dev/v2';
export const hasFirecrawl = () => Boolean(process.env.FIRECRAWL_API_KEY);
// At most FIRECRAWL_CONCURRENCY live scrapes at once (the plan queues the rest until they time out). A page that
// would have to wait goes straight to the local browser instead; cache hits never need a slot.
const FC_LIMIT = Math.max(1, Number(process.env.FIRECRAWL_CONCURRENCY || 3));
let fcActive = 0;
export function tryAcquireSlot() { if (fcActive >= FC_LIMIT) return false; fcActive++; return true; }
export function releaseSlot() { fcActive = Math.max(0, fcActive - 1); }
const scrapeInput = (url, opts = {}) => ({ v: VERSION, url, viewport: VIEWPORT, maxHeight: MAX_SHOT_HEIGHT, ...(opts.intl && { location: 'US' }) });
export const isCachedScrape = (url, opts = {}) => fs.existsSync(path.join(cacheDir('firecrawl'), `${hashKey(scrapeInput(url, opts))}.json`));
const headers = () => ({ Authorization: `Bearer ${process.env.FIRECRAWL_API_KEY}`, 'content-type': 'application/json' });
const VERSION = 2; // 2: scoped overlay dismissal (cookie, newsletter, chat, region, drawer) + popup screenshot
// A slow shop must not hold the run: Firecrawl gives up on the page after 30 s, our request after 40 s, the screenshot download after 15 s.
// (Neither is part of the cache key, so a cached scrape stays valid.)
export const SCRAPE_TIMEOUT_MS = Number(process.env.FIRECRAWL_TIMEOUT_MS || 30000);
const REQUEST_TIMEOUT_MS = SCRAPE_TIMEOUT_MS + 10000;

const scrollActions = Array.from({ length: 4 }, () => [{ type: 'scroll', direction: 'down' }, { type: 'wait', milliseconds: 500 }]).flat();

/**
 * scrape(url, opts) -> { status: 'ok'|'blocked'|'failed', error?, title, markdown, links[], screenshot (file name in cache dir) | null, statusCode, captured_at, cache_key }
 */
export async function scrape(url, opts = {}) {
  // opts.intl (inspiration sites abroad): ask Firecrawl for a US / English visit. Only then is it part of the cache key.
  const input = scrapeInput(url, opts);
  const cache_key = hashKey(input);
  const value = await cached('firecrawl', input, async () => {
    if (!hasFirecrawl()) throw new Error('FIRECRAWL_API_KEY not set');
    await politely(hostOf(url));
    countNet('firecrawl');
    const body = {
      url,
      formats: ['markdown', 'links', { type: 'screenshot', fullPage: true, quality: 85, viewport: VIEWPORT }],
      onlyMainContent: false, blockAds: true, waitFor: 1500, timeout: SCRAPE_TIMEOUT_MS,
      ...(opts.intl && { location: { country: 'US', languages: ['en-US'] } }),
      // 1. a viewport screenshot while popups are still up (kept only if a newsletter/discount modal was there),
      // 2. dismiss overlays (clicks only inside them), real Escape, 3. scroll for lazy images, 4. dismiss late popups.
      actions: [
        { type: 'wait', milliseconds: 1500 },
        { type: 'screenshot', fullPage: false, quality: 80 },
        { type: 'executeJavascript', script: DISMISS_JS },
        { type: 'wait', milliseconds: 500 },
        { type: 'press', key: 'Escape' },
        { type: 'wait', milliseconds: 300 },
        ...scrollActions,
        { type: 'executeJavascript', script: DISMISS_JS },
        { type: 'wait', milliseconds: 400 },
      ],
    };
    const res = await fetch(`${BASE}/scrape`, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const data = await res.json().catch(() => ({}));
    const captured_at = new Date().toISOString();
    if (res.status === 402 || res.status === 429 || res.status >= 500) throw new Error(`firecrawl ${res.status}: ${String(data.error || '').slice(0, 160)}`); // transient / ours: not cached
    const d = data.data || {};
    const statusCode = d.metadata?.statusCode ?? null;
    if (!res.ok || data.success === false) {
      const msg = String(data.error || `HTTP ${res.status}`).slice(0, 200);
      // Firecrawl reports target-side refusals in the error text; those are deterministic, so cache them as outcomes.
      if (/403|forbidden|blocked|captcha|denied|not supported|robots/i.test(msg)) return { status: 'blocked', error: `Firecrawl could not read the page: ${msg}`, statusCode, captured_at, title: '', markdown: '', links: [], screenshot: null };
      throw new Error(`firecrawl ${res.status}: ${msg}`);
    }
    const markdown = clip(d.markdown || '', MAX_MARKDOWN);
    const title = d.metadata?.title || '';
    const finalUrl = d.metadata?.url || d.metadata?.sourceURL || url;
    const block = detectBlock({ statusCode, text: d.markdown || '', title });
    let screenshot = null;
    if (d.screenshot) {
      const img = await fetch(d.screenshot, { signal: AbortSignal.timeout(15000) });
      const buf = Buffer.from(await img.arrayBuffer());
      if (img.ok && isPng(buf)) {
        const out = cropPng(buf, MAX_SHOT_HEIGHT);
        screenshot = `fc-${cache_key}.png`;
        fs.writeFileSync(path.join(cacheDir('screenshots'), screenshot), out);
      }
    }
    // What the overlay script found and dismissed (two passes), and the popup screenshot when a promo modal was up.
    const passes = (d.actions?.javascriptReturns || []).map((x) => parseOverlayResult(x?.value ?? x)).filter(Boolean);
    const overlays = { dismissed: passes.flatMap((p) => p.dismissed || []), popup: null, popup_kind: null, popup_text: '' };
    const promo = passes[0]?.promo ? 'newsletter' : null;
    const popupText = passes[0]?.found?.find((f) => f.kind === 'newsletter')?.text || '';
    const shot0 = d.actions?.screenshots?.[0];
    if (promo && shot0) {
      try {
        const img = await fetch(shot0, { signal: AbortSignal.timeout(10000) });
        const buf = Buffer.from(await img.arrayBuffer());
        if (img.ok && isPng(buf)) { overlays.popup = `fc-${cache_key}-popup.png`; overlays.popup_kind = promo; overlays.popup_text = popupText; fs.writeFileSync(path.join(cacheDir('screenshots'), overlays.popup), buf); }
      } catch { /* the popup screenshot is a bonus */ }
    }
    if (block.blocked) return { status: 'blocked', error: block.reason, statusCode, captured_at, title, markdown, links: d.links || [], screenshot, finalUrl, overlays };
    if (statusCode >= 400) return { status: 'failed', error: `HTTP ${statusCode}${statusCode === 404 ? ' (page not found)' : ''}`, statusCode, captured_at, title, markdown, links: d.links || [], screenshot, finalUrl, overlays };
    if (!screenshot) return { status: 'failed', error: 'Firecrawl returned no screenshot', statusCode, captured_at, title, markdown, links: d.links || [], screenshot: null, finalUrl, overlays };
    return { status: 'ok', statusCode, captured_at, title, markdown, links: d.links || [], screenshot, finalUrl, overlays };
  }, opts);
  return { ...value, cache_key, size: value.screenshot ? pngInfo(fs.readFileSync(path.join(cacheDir('screenshots'), value.screenshot))) : null };
}

/** Firecrawl map: URLs on a site, optionally filtered by a search term. Used when home-page links reveal no category/product. */
export async function map(url, search, opts = {}) {
  const input = { v: VERSION, endpoint: 'map', url, search, limit: 100 };
  return cached('firecrawl', input, async () => {
    if (!hasFirecrawl()) throw new Error('FIRECRAWL_API_KEY not set');
    await politely(hostOf(url));
    countNet('firecrawl');
    const res = await fetch(`${BASE}/map`, { method: 'POST', headers: headers(), body: JSON.stringify({ url, search, limit: 100 }), signal: AbortSignal.timeout(60000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`firecrawl map ${res.status}: ${String(data.error || '').slice(0, 160)}`);
    return { links: (data.links || []).map((l) => (typeof l === 'string' ? l : l.url)).filter(Boolean) };
  }, opts);
}
