// Style guard: proves a page change did not restyle anything else (console/DESIGN.md, "Before you hand in").
//   node console/test/style-guard.mjs snap <file.json>         computed styles of every element, every screen x desktop/mobile
//   node console/test/style-guard.mjs diff <before> <after>    grouped differences, per screen
//   node console/test/style-guard.mjs lint                     static DESIGN.md checks (no server needed); exit 1 on a violation
// snap needs the dev console (npm run dev, port 4100; BASE=... to change). Uses fixture run lumina-j35q.
// CHROME=/path/to/chrome when Playwright's own browser is not installed (e.g. /usr/bin/google-chrome).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const PROPS = ['display', 'position', 'top', 'left', 'width', 'height', 'margin', 'padding', 'border-top', 'border-bottom', 'border-left', 'border-right', 'color', 'background-color', 'background-image', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-transform', 'gap', 'grid-template-columns', 'flex-direction', 'align-items', 'justify-content', 'opacity', 'z-index', 'box-shadow', 'outline', 'transform', 'white-space', 'visibility', 'text-align'];
const R = 'lumina-j35q';
// / is the Overview (the dashboard); /shops the shop list with the connect stepper; /shops/lumina a shop's page
// (settings, schedule). /new redirects to /shops, so it is not a screen of its own.
// /connections exists only with CONSOLE_FEATURES=vercel (otherwise it shows the Overview).
const VERCEL = (process.env.CONSOLE_FEATURES || '').split(',').includes('vercel');
const SCREENS = [['/'], ['/', 'explain'], ['/shops'], ['/shops', 'explain'], ['/shops/lumina'], ['/shops/lumina', 'explain'], ['/runs'], ['/history'], ['/history', 'explain'], ...(VERCEL ? [['/connections']] : []), ['/how?run=' + R],
  ...['competitors', 'capture', 'patterns', 'research', 'variants', 'lab', 'live'].map((v) => [`/runs/${R}/${v}`]),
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

// ---------- lint: the DESIGN.md "never" rules that a grep can prove ----------
const PUB = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'public');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
const lineOf = (src, i) => src.slice(0, i).split('\n').length;

function lint() {
  const bad = [];
  const rel = (f) => path.relative(path.join(PUB, '..', '..'), f);
  const check = (files, re, why, { strip = true } = {}) => {
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      const body = strip ? noComments(src) : src;
      for (const m of body.matchAll(re)) bad.push(`${rel(f)}:${lineOf(body, m.index)}  ${why}: ${m[0].trim().slice(0, 80)}`);
    }
  };
  const js = walk(path.join(PUB, 'js')).filter((f) => f.endsWith('.js'));
  const pages = walk(path.join(PUB, 'css', 'pages')).filter((f) => f.endsWith('.css'));
  const allCss = walk(path.join(PUB, 'css')).filter((f) => f.endsWith('.css'));
  // 1. dropdown() is the only select control.
  check(js.filter((f) => !f.endsWith(`${path.sep}dropdown.js`)), /<select\b/g, 'native <select> (use dropdown())', { strip: false });
  // 2. No scoped <style> blocks in views: page CSS lives in css/pages/<page>.css.
  check(js, /<style[\s>]/g, '<style> in JS (move it to css/pages/)', { strip: false });
  // 3. Page files use tokens only.
  check(pages, /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/g, 'raw colour in a page file');
  check(pages, /z-index:\s*-?\d/g, 'z-index number in a page file (use --z-*)');
  check(pages, /font-size:\s*[\d.]+(?:px|rem|em)\b/g, 'raw font size in a page file (use --text-*)');
  check(pages, /!important/g, '!important in a page file');
  check(pages, /(?<=^|[\s,{])#[a-zA-Z][\w-]*\s*[{,:.\[]/gm, '#id selector in a page file');
  // 4. Square corners everywhere.
  check(allCss, /border-radius:(?!\s*0(?:px)?\s*[;}]|\s*var\(--radius-none\))[^;}]+/g, 'border-radius above 0');
  // 5. Explain coverage: every marker has a topic, and no marker that HEAD had is gone.
  const keysIn = (src) => new Set([...src.matchAll(/\bxp\('([a-z-]+)'/g), ...src.matchAll(/, '', '([a-z-]+)'\)/g)].map((m) => m[1]));
  const now = new Set(js.flatMap((f) => [...keysIn(fs.readFileSync(f, 'utf8'))]));
  let before = null;
  try {
    const base = process.env.LINT_BASE || 'HEAD';
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
    const files = execFileSync('git', ['ls-tree', '-r', '--name-only', base, 'console/public/js'], { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.js'));
    before = new Set(files.flatMap((f) => [...keysIn(execFileSync('git', ['show', `${base}:${f}`], { cwd: root, encoding: 'utf8' }))]));
  } catch {}
  // Markers retired on purpose together with the UI they explained (named here, so a lost marker is never silent):
  // the Overview's old new-run form (shop picker, "About your shop", "More options") and its "Waiting for you" block
  // went away when runs moved to the shop pages (Shops, /shops/<id>); their place is taken by connect-*, shop-*,
  // known-competitors and ov-needs.
  const RETIRED = new Set(['shop-picker', 'about-shop', 'new-competitors', 'new-pages', 'waiting']);
  if (before) for (const k of before) if (!now.has(k) && !RETIRED.has(k)) bad.push(`console/public/js  Explain marker xp('${k}') was in ${process.env.LINT_BASE || 'HEAD'} and is gone`);
  const topics = fs.readFileSync(path.join(PUB, 'js', 'explain.js'), 'utf8');
  for (const k of now) if (!new RegExp(`\\n  '?${k}'?: \\{`).test(topics)) bad.push(`console/public/js/explain.js  xp('${k}') has no topic`);
  if (bad.length) {
    console.log(bad.join('\n'));
    console.log(`\n${bad.length} DESIGN.md violations.`);
    process.exitCode = 1;
  } else console.log(`lint ok: ${js.length} JS files, ${pages.length} page CSS files, ${allCss.length} CSS files, ${now.size} Explain markers${before ? ` (none lost since ${process.env.LINT_BASE || 'HEAD'})` : ''}.`);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'snap' && args[0]) await snap(args[0]);
else if (cmd === 'diff' && args[1]) diff(args[0], args[1]);
else if (cmd === 'lint') lint();
else console.log('usage: style-guard.mjs snap <file.json> | diff <before.json> <after.json> | lint');
