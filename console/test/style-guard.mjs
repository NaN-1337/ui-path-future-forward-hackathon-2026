// Style guard: proves a page change did not restyle anything else (console/DESIGN.md, "Before you hand in").
//   node console/test/style-guard.mjs snap <file.json>         computed styles of every element, 18 screens x desktop/mobile
//   node console/test/style-guard.mjs diff <before> <after>    grouped differences, per screen
// Needs the dev console (npm run dev, port 4100; BASE=... to change). Uses fixture run lumina-j35q.
// CHROME=/path/to/chrome when Playwright's own browser is not installed (e.g. /usr/bin/google-chrome).
import fs from 'node:fs';

const PROPS = ['display', 'position', 'top', 'left', 'width', 'height', 'margin', 'padding', 'border-top', 'border-bottom', 'border-left', 'border-right', 'color', 'background-color', 'background-image', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-transform', 'gap', 'grid-template-columns', 'flex-direction', 'align-items', 'justify-content', 'opacity', 'z-index', 'box-shadow', 'outline', 'transform', 'white-space', 'visibility', 'text-align'];
const R = 'lumina-j35q';
const SCREENS = [['/'], ['/new'], ['/runs'], ['/history'], ['/shops'], ['/connections'], ['/how?run=' + R],
  ...['competitors', 'capture', 'patterns', 'research', 'variants', 'lab', 'live', 'log'].map((v) => [`/runs/${R}/${v}`]),
  [`/runs/${R}/lab`, 'gate'], [`/runs/${R}/lab`, 'explain'], ['/runs/patterns-lucky-history/patterns', 'gate']];

async function snap(file) {
  const { chromium } = await import('playwright');
  const base = process.env.BASE || 'http://127.0.0.1:4100';
  const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME, args: ['--headless=new'] } : {});
  const out = {};
  try {
    for (const [vw, width, height] of [['desktop', 1440, 900], ['mobile', 390, 844]]) {
      const ctx = await b.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
      const p = await ctx.newPage();
      for (const [url, mode = ''] of SCREENS) {
        await p.goto(base + url, { waitUntil: 'networkidle' }).catch(() => {});
        const click = async (sel) => { const l = p.locator(sel).first(); if (await l.count()) await l.click().catch(() => {}); };
        if (mode === 'gate') await click('[data-action="open-gate"]');
        if (mode === 'explain') await click('[data-action="toggle-explain"]');
        await p.waitForTimeout(1000);
        out[`${vw} ${url} ${mode}`.trim()] = await p.evaluate((PROPS) => {
          const res = {};
          const path = (el) => { const a = []; for (let e = el; e && e !== document.body; e = e.parentElement) a.unshift(`${e.tagName.toLowerCase()}:${[...e.parentElement.children].indexOf(e)}`); return a.join('>'); };
          for (const el of document.body.querySelectorAll('*')) {
            if (el.closest('svg') && el.tagName !== 'svg') continue;
            const cs = getComputedStyle(el);
            res[`${path(el)}|${el.getAttribute('class') || ''}`] = PROPS.map((k) => cs.getPropertyValue(k)).join('¦');
          }
          return res;
        }, PROPS);
      }
      await ctx.close();
    }
  } finally {
    await b.close();
  }
  fs.writeFileSync(file, JSON.stringify(out));
  console.log(`${Object.keys(out).length} screens -> ${file}`);
}

function diff(fa, fb) {
  const [A, B] = [fa, fb].map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  let total = 0;
  for (const screen of Object.keys(A)) {
    if (!B[screen]) continue;
    const groups = {};
    for (const el in A[screen]) {
      const a = A[screen][el], b = B[screen][el];
      if (b === undefined || a === b) continue;
      const x = a.split('¦'), y = b.split('¦');
      const what = PROPS.filter((_, i) => x[i] !== y[i]).map((p) => `${p}: ${x[PROPS.indexOf(p)]} -> ${y[PROPS.indexOf(p)]}`).join('; ');
      const key = `.${(el.split('|')[1] || el.split('|')[0].split('>').pop()).split(' ').join('.')}  ${what}`;
      groups[key] = (groups[key] || 0) + 1;
    }
    const keys = Object.keys(groups);
    if (!keys.length) continue;
    total += keys.length;
    console.log(`\n${screen}`);
    for (const k of keys.slice(0, 12)) console.log(`  ${groups[k]}x ${k.slice(0, 240)}`);
    if (keys.length > 12) console.log(`  ... ${keys.length - 12} more`);
  }
  const added = Object.keys(B).reduce((n, s) => n + Object.keys(B[s]).filter((e) => !A[s]?.[e]).length, 0);
  console.log(`\n${total} changed style groups; ${added} elements only in <after> (new markup or live data).`);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'snap' && args[0]) await snap(args[0]);
else if (cmd === 'diff' && args[1]) diff(args[0], args[1]);
else console.log('usage: style-guard.mjs snap <file.json> | diff <before.json> <after.json>');
