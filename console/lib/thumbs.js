// Small live thumbnails of the shops on this server: a server-side Playwright screenshot of the home page, cached on
// disk for 10 minutes under the console's runtime cache (CONSOLE_CACHE_DIR, default <CACHE_DIR>/console), never in runs/.
// The page is opened as ?variant=control (a forced preview: the shop never tracks it or assigns a live arm) with the
// cookie ab_popups=off so a welcome popup does not cover the thumbnail.
import '../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { CACHE_DIR } from '../../lib/paths.js';

export const THUMB_TTL_MS = 10 * 60 * 1000;
export const thumbDir = () => path.join(process.env.CONSOLE_CACHE_DIR || path.join(CACHE_DIR, 'console'), 'thumbs');

let browserP = null;
let idle = null;
let queue = Promise.resolve();
const inflight = new Map();

async function browser() {
  clearTimeout(idle);
  if (!browserP) {
    const { chromium } = await import('playwright');
    // No Playwright signal handlers: its SIGTERM handler closes browsers but never exits, which would keep the console
    // alive on `systemctl stop`. server.js closes this browser and exits on SIGTERM/SIGINT instead.
    browserP = chromium.launch({ headless: true, handleSIGTERM: false, handleSIGINT: false, handleSIGHUP: false }).catch((err) => {
      browserP = null;
      throw err;
    });
  }
  return browserP;
}
function closeSoon() {
  clearTimeout(idle);
  idle = setTimeout(async () => {
    const b = browserP;
    browserP = null;
    try {
      await (await b)?.close();
    } catch {
      // already gone
    }
  }, 60_000);
  idle.unref?.();
}

async function shoot(url, file) {
  const b = await browser();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 0.5 });
  try {
    await ctx.addCookies([{ name: 'ab_popups', value: 'off', url }]);
    const page = await ctx.newPage();
    await page.goto(`${url}/?variant=control`, { waitUntil: 'load', timeout: 12_000 });
    await page.waitForTimeout(300);
    const buf = await page.screenshot({ type: 'jpeg', quality: 70 });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, file);
    return file;
  } finally {
    await ctx.close().catch(() => {});
    closeSoon();
  }
}

/** Close the thumbnail browser (shutdown). */
export async function closeThumbs() {
  clearTimeout(idle);
  const b = browserP;
  browserP = null;
  if (b) await (await b.catch(() => null))?.close().catch(() => {});
}

/** Path of a fresh (≤10 min) thumbnail of `url`, taking it if needed. One screenshot at a time; concurrent asks share one. */
export async function thumbnail(id, url, { now = Date.now() } = {}) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) throw new Error('bad shop id');
  const file = path.join(thumbDir(), `${id}.jpg`);
  try {
    if (now - fs.statSync(file).mtimeMs < THUMB_TTL_MS) return file;
  } catch {
    // not taken yet
  }
  if (inflight.has(id)) return inflight.get(id);
  const p = queue.then(() => shoot(url, file));
  queue = p.catch(() => {});
  inflight.set(id, p);
  try {
    return await p;
  } finally {
    inflight.delete(id);
  }
}

/** The last thumbnail on disk even if stale (used when the shop is down right now). */
export function staleThumbnail(id) {
  const file = path.join(thumbDir(), `${id}.jpg`);
  return fs.existsSync(file) ? file : null;
}

export const PLACEHOLDER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400"><rect width="640" height="400" fill="#f4f4f4"/><rect x="292" y="172" width="24" height="24" fill="#d8d8d8"/><rect x="316" y="196" width="24" height="24" fill="#d8d8d8"/><text x="320" y="250" font-family="Inter, Arial, sans-serif" font-size="18" fill="#5d6870" text-anchor="middle">No preview right now</text></svg>`;
