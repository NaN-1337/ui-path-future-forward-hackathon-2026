// Generates a pack's images from <pack>/images.json with an OpenRouter image model, cached by request body.
// Usage: node shops/bunatati/tools/gen-images.js shops/<id> [--only=name,name]
// images.json: { "model": "...", "style": "...", "size": 800, "quality": 0.8,
//                "images": [{ "file": "images/x.webp", "prompt": "...", "aspect": "1:1", "w": 800, "h": 800, "crop_x": 0.5 }] }
// crop_x / crop_y: anchor of the cover crop (0 = left/top, 0.5 = centre, 1 = right/bottom).
// Raw model output is cached under .cache/openrouter-image/ (OFFLINE=1 works from cache);
// files are cover-cropped, resized and encoded to webp with Chromium (no image libraries needed).
import '../../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { cached } from '../../../lib/cache.js';
import { chromium } from 'playwright';

const packDir = path.resolve(process.argv[2] || '.');
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const spec = JSON.parse(fs.readFileSync(path.join(packDir, 'images.json'), 'utf8'));
const MODEL = process.env.IMAGE_MODEL || spec.model;

let fresh = 0;
async function generate(prompt, aspect) {
  const body = {
    model: MODEL, modalities: ['image', 'text'], usage: { include: true },
    messages: [{ role: 'user', content: prompt }],
    ...(aspect && { image_config: { aspect_ratio: aspect } }),
  };
  return cached('openrouter-image', { body }, async () => {
    const key = process.env.OPENROUTER_API_KEY;
    if (!key) throw new Error('OPENROUTER_API_KEY not set');
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'agentic-ab-hackathon' },
        body: JSON.stringify(body),
      });
      if (res.status === 429 || res.status >= 500) { await new Promise((r) => setTimeout(r, 2000 * (attempt + 1))); continue; }
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(`openrouter ${res.status}: ${JSON.stringify(data.error || data).slice(0, 300)}`);
      const msg = data.choices?.[0]?.message || {};
      fresh += data.usage?.cost || 0;
      return { url: msg.images?.[0]?.image_url?.url || null, cost_usd: data.usage?.cost ?? null, model: data.model, text: String(msg.content || '').slice(0, 200) };
    }
    throw new Error('openrouter retries exhausted');
  }, { shouldCache: (v) => Boolean(v?.url) });
}

const browser = await chromium.launch();
const page = await browser.newPage();
let made = 0;
for (const img of spec.images) {
  const name = path.basename(img.file).replace(/\.\w+$/, '');
  if (only.length && !only.includes(name)) continue;
  const r = await generate(`${img.prompt}\n\n${spec.style}`, img.aspect || '1:1');
  if (!r.url) { console.log(`x ${img.file}: no image (${r.text})`); continue; }
  const w = img.w || spec.size || 800, h = img.h || w;
  const q = img.quality ?? spec.quality ?? 0.8;
  const ax = img.crop_x ?? 0.5, ay = img.crop_y ?? 0.5;
  const dataUrl = await page.evaluate(async ({ src, w, h, q, ax, ay }) => {
    const im = new Image(); im.src = src; await im.decode();
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const s = Math.max(w / im.naturalWidth, h / im.naturalHeight);
    const dw = im.naturalWidth * s, dh = im.naturalHeight * s;
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(im, (w - dw) * ax, (h - dh) * ay, dw, dh);
    return c.toDataURL('image/webp', q);
  }, { src: r.url, w, h, q, ax, ay });
  const buf = Buffer.from(dataUrl.split(',')[1], 'base64');
  const out = path.join(packDir, 'public', img.file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  made++;
  console.log(`ok ${img.file} ${w}x${h} ${(buf.length / 1024).toFixed(0)} KB  cost=$${r.cost_usd ?? '?'} ${r.model || ''}`);
}
await browser.close();
console.log(`done: ${made} files, fresh spend this run $${fresh.toFixed(4)} (model ${MODEL})`);
