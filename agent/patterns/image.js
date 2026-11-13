// Local image work with Playwright (no network): read PNG size, cut tiles, cut evidence crops, reject blank crops.
import '../../lib/env.js';
import fs from 'node:fs';
import { chromium } from 'playwright';

/** { width, height } from the PNG IHDR chunk. */
export function pngSize(file) {
  const b = Buffer.alloc(24);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, b, 0, 24, 0); } finally { fs.closeSync(fd); }
  if (b.readUInt32BE(12) !== 0x49484452) throw new Error(`not a PNG: ${file}`);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

/** Tile rects covering the page top-down: tileH tall, `overlap` px shared, at most maxTiles. */
export function tileRects({ width, height }, { tileH = 1400, overlap = 200, maxTiles = 6 } = {}) {
  if (height <= tileH) return [{ x: 0, y: 0, w: width, h: height }];
  const rects = [];
  for (let y = 0; rects.length < maxTiles; y += tileH - overlap) {
    const top = Math.min(y, height - tileH);
    rects.push({ x: 0, y: top, w: width, h: tileH });
    if (top + tileH >= height) break;
  }
  return rects;
}

/** Opens one browser; images are loaded into a page so crops are plain screenshots with a clip. */
export async function openImager() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 });
  const loaded = new Map();
  async function load(file) {
    if (loaded.has(file)) return loaded.get(file);
    const page = await ctx.newPage();
    const { width, height } = pngSize(file);
    await page.setViewportSize({ width, height: Math.min(height, 2000) });
    await page.setContent(`<html><body style="margin:0;background:#fff"><img id="i" style="display:block" src="data:image/png;base64,${fs.readFileSync(file).toString('base64')}"></body></html>`);
    await page.waitForFunction(() => document.getElementById('i').complete && document.getElementById('i').naturalWidth > 0);
    const entry = { page, width, height };
    loaded.set(file, entry);
    return entry;
  }
  return {
    load,
    /** Writes the clip of `file` to outPath. Returns { ok, reason, stddev }. */
    async crop(file, rect, outPath, { checkBlank = true } = {}) {
      const { page, width, height } = await load(file);
      const x = Math.max(0, Math.floor(rect.x)), y = Math.max(0, Math.floor(rect.y));
      const w = Math.min(width - x, Math.ceil(rect.w)), h = Math.min(height - y, Math.ceil(rect.h));
      if (w < 24 || h < 16) return { ok: false, reason: `degenerate ${w}x${h}` };
      let stddev = null;
      if (checkBlank) {
        stddev = await page.evaluate(({ x, y, w, h }) => {
          const img = document.getElementById('i');
          const sw = Math.min(w, 400), sh = Math.min(h, 400);
          const c = document.createElement('canvas'); c.width = sw; c.height = sh;
          const g = c.getContext('2d'); g.drawImage(img, x, y, w, h, 0, 0, sw, sh);
          const d = g.getImageData(0, 0, sw, sh).data;
          let s = 0, s2 = 0, n = 0;
          for (let i = 0; i < d.length; i += 4) { const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; s += l; s2 += l * l; n++; }
          const m = s / n; return Math.sqrt(Math.max(0, s2 / n - m * m));
        }, { x, y, w, h });
        if (stddev < 5) return { ok: false, reason: `blank (luma stddev ${stddev.toFixed(1)})`, stddev };
      }
      fs.writeFileSync(outPath, await page.screenshot({ fullPage: true, clip: { x, y, width: w, height: h } }));
      return { ok: true, stddev, rect: { x, y, w, h } };
    },
    async close() { await browser.close(); },
  };
}
