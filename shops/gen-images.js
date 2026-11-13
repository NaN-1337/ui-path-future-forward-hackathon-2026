// Generate a pack's images with an OpenRouter image model, cached by prompt, then resize/encode to webp with Chromium.
// Usage: node shops/gen-images.js <pack-id> [--only file1,file2] [--model id] [--dry]
// Prompts live in shops/<id>/image-prompts.json: { model, style, images: [{ file, prompt, aspect, width, height }] }.
// Generations are cached in .cache/openrouter-images (OFFLINE=1 re-encodes from cache only). Spend is printed per call.
import '../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { cached, hashKey } from '../lib/cache.js';
import { CACHE_DIR } from '../lib/paths.js';
import { ROOT } from '../lib/env.js';

const args = process.argv.slice(2);
const id = args[0];
if (!id) { console.error('usage: node shops/gen-images.js <pack-id> [--only a.webp,b.webp] [--model id] [--dry]'); process.exit(2); }
const flag = (n) => { const i = args.indexOf(n); return i > -1 ? args[i + 1] : null; };
const only = flag('--only')?.split(',');
const dry = args.includes('--dry');
const pack = path.join(ROOT, 'shops', id);
const spec = JSON.parse(fs.readFileSync(path.join(pack, 'image-prompts.json'), 'utf8'));
const model = flag('--model') || spec.model || 'google/gemini-2.5-flash-image';
const MAX = 148 * 1024;

async function generate(body) {
  return cached('openrouter-images', { body }, async () => {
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
      const url = data.choices?.[0]?.message?.images?.[0]?.image_url?.url ?? null;
      return { dataUrl: url, cost_usd: data.usage?.cost ?? null, model: data.model, text: data.choices?.[0]?.message?.content ?? '' };
    }
    throw new Error('openrouter: retries exhausted');
  }, { shouldCache: (v) => Boolean(v?.dataUrl) });
}

const browser = await chromium.launch();
const page = await browser.newPage();
let spend = 0;
let fresh = 0;
for (const img of spec.images) {
  if (only && !only.includes(img.file)) continue;
  const prompt = `${img.prompt} ${spec.style}`.trim();
  if (dry) { console.log(img.file, '::', prompt); continue; }
  const body = { model, modalities: ['image', 'text'], messages: [{ role: 'user', content: prompt }], image_config: { aspect_ratio: img.aspect || '1:1' }, usage: { include: true } };
  const wasFresh = !fs.existsSync(path.join(CACHE_DIR, 'openrouter-images', `${hashKey({ body })}.json`));
  const r = await generate(body);
  if (wasFresh) { fresh++; spend += r.cost_usd || 0; }
  if (!r.dataUrl) { console.log(`${img.file}: NO IMAGE (${r.text.slice(0, 120)})`); continue; }
  const [w, h] = [img.width || 800, img.height || 800];
  // Cover-crop to w×h, encode webp, step quality down until under MAX.
  const out = await page.evaluate(async ({ src, w, h, max }) => {
    const im = new Image(); im.src = src; await im.decode();
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
    const s = Math.max(w / im.naturalWidth, h / im.naturalHeight);
    const dw = im.naturalWidth * s, dh = im.naturalHeight * s;
    g.drawImage(im, (w - dw) / 2, (h - dh) / 2, dw, dh);
    for (const q of [0.82, 0.76, 0.7, 0.64, 0.58, 0.5, 0.42]) {
      const u = c.toDataURL('image/webp', q);
      if ((u.length - 23) * 0.75 < max) return { u, q, src: [im.naturalWidth, im.naturalHeight] };
    }
    return { u: c.toDataURL('image/webp', 0.35), q: 0.35, src: [im.naturalWidth, im.naturalHeight] };
  }, { src: r.dataUrl, w, h, max: MAX });
  const buf = Buffer.from(out.u.split(',')[1], 'base64');
  const dest = path.join(pack, 'public', img.file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  console.log(`${img.file}: ${out.src.join('x')} -> ${w}x${h} q${out.q} ${(buf.length / 1024).toFixed(0)} KB ${wasFresh ? `fresh $${(r.cost_usd || 0).toFixed(4)} ${r.model}` : 'cached'}`);
}
await browser.close();
console.log(`done: ${fresh} fresh generations, spend this run $${spend.toFixed(4)}`);
