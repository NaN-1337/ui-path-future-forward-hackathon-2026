// Static "build" check for a candidate variant folder (contracts/SHOP.md §3).
// Pure function of the folder contents + facts + pattern: no network, no browser.
// Detail strings are deterministic (no paths, ports or timestamps) because they are fed
// into the next attempt's prompt and therefore into its cache key.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

export const SLOTS = {
  'global.top': ['home', 'category', 'product', 'cart'],
  'global.header_after': ['home', 'category', 'product', 'cart'],
  'global.body_end': ['home', 'category', 'product', 'cart'],
  'home.hero_after': ['home'],
  'home.grid_before': ['home'],
  'category.grid_before': ['category'],
  'category.card_badge': ['category'],
  'product.price_after': ['product'],
  'product.atc_after': ['product'],
  'cart.summary_after': ['cart'],
};
const ALLOWED_EXT = new Set(['.html', '.css', '.js', '.json']);
const MAX_BYTES = 40_000;
const VOID = new Set(['area', 'br', 'col', 'hr', 'img', 'input', 'source', 'wbr', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'stop', 'use']);
const FORBIDDEN_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'form', 'frame', 'frameset', 'style']);
const SVG_NS = /^https?:\/\/www\.w3\.org\/(2000\/svg|1999\/xlink)$/;

/** Read a candidate folder into { name: content } (top-level regular files only). */
export function readFolder(dir) {
  const files = {};
  if (!fs.existsSync(dir)) return files;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isFile()) continue; // symlinks and subfolders are ignored (and reported by the check)
    files[e.name] = fs.readFileSync(path.join(dir, e.name), 'utf8');
  }
  return files;
}
export function listOddEntries(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !e.isFile()).map((e) => e.name).sort();
}

const fold = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[şș]/g, 's').replace(/[ţț]/g, 't').toLowerCase();

/** Every number the shop can back: numeric values and digits inside string values of facts.json. */
export function factNumbers(facts) {
  const out = new Set();
  const walk = (v) => {
    if (typeof v === 'number') out.add(String(v));
    else if (typeof v === 'string') for (const m of v.matchAll(/\d+(?:[.,]\d+)?/g)) out.add(m[0].replace(',', '.'));
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(facts);
  return out;
}

// Claim families: [label, regex on folded text, facts keys that would back it (any one present)]
export const CLAIMS = [
  ['reviews or ratings', /recenzi|review|rating|\bstele\b|\bstea\b|★|⭐|evaluar|\bnota\b|testimon|clienti multumiti|satisfied customers/, ['reviews', 'review_count', 'rating']],
  ['stock or scarcity', /\bstoc\b|in stock|ultimele|bucati ramase|ramas(e)? doar|\bramase?\b|left in stock|only \d+ left|epuizat|sold out|aproape terminat/, ['stock']],
  ['live activity of other shoppers', /persoane (vad|se uita|au cumparat|privesc)|people (are )?(viewing|looking|bought)|cumparat recent|vandut(e)? recent|in cos acum/, ['activity']],
  ['bestseller or popularity', /best ?seller|cel mai vandut|cele mai vandute|top vanzari|cel mai popular|cele mai populare|preferat(ul|ele) clientilor/, ['bestsellers']],
  ['discount or promo', /reducer|discount|% off|\bpromo|cod de|cupon|voucher|\bsale\b|lichidare|pret redus|\d+\s*%/, ['discounts', 'promo']],
  ['urgency or countdown', /doar azi|azi doar|expira|timp limitat|limited time|countdown|ultima sansa|se termina|grabeste|hurry|ends (in|today)/, ['deadline']],
  ['guarantee or warranty', /garant/, ['guarantee', 'warranty_months', 'warranty']],
  ['award or superlative', /certificat|premiat|award|cel mai bun|cea mai buna|best price|cel mai mic pret|pret minim|nr\.? ?1|#1|numarul 1/, ['awards']],
  ['free shipping', /transport gratuit|livrare gratuita|free shipping|livrare gratis|transport gratis/, ['free_shipping_threshold']],
  ['free returns', /retur(ul|nare|nari)? (este |e )?gratuit|retur gratis|returnare gratuita|free returns?/, ['free_returns']],
  ['returns', /\bretur|\breturn/, ['return_days']],
  ['delivery time', /livrare in|livram in|delivery in|ajunge in|livrare rapida/, ['delivery_days']],
  ['payment methods', /ramburs|plata (cu|la)|card bancar/, ['payment_methods']],
];

/** Visible-ish text of an HTML snippet: text nodes + alt/title/aria-label/placeholder values. */
function htmlText(html) {
  const attrs = [...html.matchAll(/\s(?:alt|title|aria-label|placeholder|value)\s*=\s*("([^"]*)"|'([^']*)')/gi)].map((m) => m[2] ?? m[3]);
  const text = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<svg[\s\S]*?<\/svg>/gi, ' ').replace(/<[^>]*>/g, ' ');
  return [text, ...attrs].join(' ');
}
/** String literals in JS that read like prose (contain a space), template literal text included. */
function jsText(js) {
  const out = [];
  for (const m of js.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
    const s = m[1] ?? m[2] ?? m[3] ?? '';
    if (/^\s*([\w-]+\s*:\s*[^;:]+;?\s*)+$/.test(s) && !/\s[\p{L}]{3,}\s[\p{L}]{3,}/u.test(s.replace(/:[^;]*;?/g, ''))) continue; // CSS declarations, e.g. 'position:fixed;z-index:9'
    if (/\s/.test(s.trim()) || /[A-Za-zăâîșțĂÂÎȘȚ]{4,}/.test(s) && !/^[\w\-#.\[\]="':>\s(),*]+$/.test(s)) out.push(s.includes('<') ? htmlText(s) : s);
  }
  return out.join(' ');
}
function cssText(css) {
  return [...css.matchAll(/content\s*:\s*("([^"]*)"|'([^']*)')/g)].map((m) => m[2] ?? m[3]).join(' ');
}
const stripPlaceholders = (s) => s.replace(/\{\{\s*[\w.]+\s*\}\}/g, ' ');

/** Minimal HTML well-formedness check. Returns problem strings. */
export function htmlProblems(name, html) {
  const p = [];
  const src = html.replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*(\/?)>/g;
  let last = 0, m;
  while ((m = re.exec(src))) {
    const between = src.slice(last, m.index);
    if (/<[a-zA-Z\/!]/.test(between)) p.push(`${name}: malformed tag near "${between.slice(between.search(/<[a-zA-Z\/!]/), between.search(/<[a-zA-Z\/!]/) + 40).trim()}"`);
    last = re.lastIndex;
    const [, close, rawTag, attrs, selfClose] = m;
    const tag = rawTag.toLowerCase();
    if (FORBIDDEN_TAGS.has(tag)) p.push(`${name}: <${tag}> is not allowed in a snippet${tag === 'script' ? ' (put JS in script.js)' : tag === 'style' ? ' (put CSS in style.css)' : ''}`);
    if (!close && /\son[a-z]+\s*=/i.test(attrs)) p.push(`${name}: inline event handler on <${tag}> (attach listeners in script.js)`);
    if (!close && /\sid\s*=\s*["']?(add-to-cart)\b/i.test(attrs)) p.push(`${name}: must not create another element with id="add-to-cart"`);
    if (VOID.has(tag) || selfClose) continue;
    if (!close) stack.push(tag);
    else if (stack.at(-1) === tag) stack.pop();
    else { p.push(`${name}: closing </${tag}> does not match ${stack.length ? `open <${stack.at(-1)}>` : 'any open tag'}`); const i = stack.lastIndexOf(tag); if (i >= 0) stack.length = i; }
  }
  const tail = src.slice(last);
  if (/<[a-zA-Z\/]/.test(tail)) p.push(`${name}: malformed or unclosed tag near "${tail.slice(tail.search(/<[a-zA-Z\/]/), tail.search(/<[a-zA-Z\/]/) + 40).trim()}"`);
  if (stack.length) p.push(`${name}: unclosed <${stack.join('>, <')}>`);
  return p;
}

/** External URL / network use. */
export function externalProblems(name, text, kind) {
  const p = [];
  for (const m of text.matchAll(/(?:https?:)?\/\/[a-z0-9][\w.-]*\.[a-z]{2,}[^\s"'<>)]*/gi)) {
    if (SVG_NS.test(m[0])) continue;
    if (m.index > 0 && /[\w:]/.test(text[m.index - 1]) && !m[0].startsWith('http')) continue; // e.g. "a//b" inside code
    p.push(`${name}: external URL "${m[0].slice(0, 60)}" (only relative shop paths like /p/<slug> are allowed)`);
  }
  if (kind !== 'css' && /[?&](variant|track)=/.test(text)) p.push(`${name}: links must not carry ?variant= or &track= (the shop assigns variants itself; a forced variant in a link breaks live tracking)`);
  if (kind === 'css' && /@import/i.test(text)) p.push(`${name}: @import is not allowed`);
  if (kind === 'js') {
    for (const [re, what] of [[/\bfetch\s*\(/, 'fetch()'], [/XMLHttpRequest/, 'XMLHttpRequest'], [/\bWebSocket\b/, 'WebSocket'], [/\bEventSource\b/, 'EventSource'], [/sendBeacon/, 'sendBeacon'], [/\bimport\s*\(/, 'dynamic import()'], [/\beval\s*\(|new\s+Function\s*\(/, 'eval/new Function'], [/document\.write/, 'document.write']]) {
      if (re.test(text)) p.push(`${name}: ${what} is not allowed (no network, no dynamic code)`);
    }
  }
  return p;
}

/** CSS must be scoped under html[data-variant="<id>"]. */
export function cssProblems(name, css, variantId) {
  const p = [];
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const prefix = `html[data-variant="${variantId}"]`;
  let depth = 0, buf = '', inKeyframes = -1;
  const stackAt = [];
  for (const ch of src) {
    if (ch === '{') {
      const sel = buf.trim(); buf = '';
      if (sel.startsWith('@')) { if (/^@(-\w+-)?keyframes/i.test(sel) && inKeyframes < 0) inKeyframes = depth; stackAt.push(sel); depth++; continue; }
      if (inKeyframes < 0) {
        for (const s of sel.split(',').map((x) => x.trim()).filter(Boolean)) {
          if (!s.replace(/'/g, '"').startsWith(prefix)) p.push(`${name}: selector "${s.slice(0, 60)}" is not scoped (must start with ${prefix})`);
        }
      }
      stackAt.push(sel); depth++;
    } else if (ch === '}') {
      depth--; stackAt.pop(); buf = '';
      if (depth === inKeyframes) inKeyframes = -1;
      if (depth < 0) { p.push(`${name}: unbalanced "}"`); depth = 0; }
    } else if (ch === ';' && depth === 0) {
      if (/@import/i.test(buf)) p.push(`${name}: @import is not allowed`);
      buf = '';
    } else buf += ch;
  }
  if (depth > 0) p.push(`${name}: unclosed "{"`);
  return p.slice(0, 8);
}

/**
 * runBuildCheck({ files, oddEntries, variantId, pattern, facts, competitorNames }) -> { pass, detail, problems }
 */
export function runBuildCheck({ files, oddEntries = [], variantId, pattern, facts, competitorNames = [] }) {
  const p = [];
  for (const e of oddEntries) p.push(`unexpected entry "${e}" (the variant folder holds plain files only, no subfolders or links)`);
  let vj = null;
  if (!files['variant.json']) p.push('variant.json is missing');
  else {
    try { vj = JSON.parse(files['variant.json']); } catch (e) { p.push(`variant.json is not valid JSON: ${e.message.split('\n')[0]}`); }
  }
  const referenced = new Set(['variant.json']);
  if (vj) {
    if (vj.id !== variantId) p.push(`variant.json "id" must be "${variantId}" (got ${JSON.stringify(vj.id)})`);
    if (vj.pattern_id !== pattern.id) p.push(`variant.json "pattern_id" must be "${pattern.id}" (got ${JSON.stringify(vj.pattern_id)})`);
    if (typeof vj.title !== 'string' || !vj.title.trim()) p.push('variant.json needs a non-empty "title"');
    const extra = Object.keys(vj).filter((k) => !['id', 'pattern_id', 'title', 'slots', 'css', 'js'].includes(k));
    if (extra.length) p.push(`variant.json has unknown keys: ${extra.join(', ')}`);
    if (!vj.slots || typeof vj.slots !== 'object' || !Object.keys(vj.slots).length) p.push('variant.json "slots" must map at least one slot to an .html file');
    else {
      for (const [slot, file] of Object.entries(vj.slots)) {
        if (!SLOTS[slot]) p.push(`unknown slot "${slot}" (allowed: ${Object.keys(SLOTS).join(', ')})`);
        if (typeof file !== 'string' || !file.endsWith('.html') || file.includes('/')) { p.push(`slot "${slot}" must point to an .html file in the folder`); continue; }
        if (!files[file]) p.push(`slot "${slot}" points to missing file ${file}`);
        else if (!files[file].trim()) p.push(`${file} is empty`);
        referenced.add(file);
      }
      const pages = new Set(Object.keys(vj.slots).flatMap((s) => SLOTS[s] || []));
      if (!pages.has(pattern.page)) p.push(`no slot renders on the ${pattern.page} page; use one of: ${Object.entries(SLOTS).filter(([, pg]) => pg.includes(pattern.page)).map(([s]) => s).join(', ')}`);
    }
    for (const k of ['css', 'js']) {
      if (vj[k] === undefined || vj[k] === null) continue;
      if (typeof vj[k] !== 'string' || !vj[k].endsWith(`.${k}`) || vj[k].includes('/')) p.push(`variant.json "${k}" must be a .${k} file name in the folder`);
      else if (files[vj[k]] === undefined) p.push(`variant.json "${k}" points to missing file ${vj[k]}`);
      else referenced.add(vj[k]);
    }
  }
  let total = 0;
  for (const [name, content] of Object.entries(files)) {
    total += Buffer.byteLength(content);
    if (!ALLOWED_EXT.has(path.extname(name))) p.push(`file ${name}: only .html, .css, .js and variant.json are allowed`);
    else if (!referenced.has(name)) p.push(`file ${name} is not referenced by variant.json (remove it or reference it)`);
  }
  if (total > MAX_BYTES) p.push(`variant is ${total} bytes; keep it under ${MAX_BYTES}`);

  // Per-file syntax, scoping and network rules
  const htmlFiles = Object.keys(files).filter((n) => n.endsWith('.html'));
  for (const n of htmlFiles) { p.push(...htmlProblems(n, files[n])); p.push(...externalProblems(n, files[n], 'html')); }
  for (const n of Object.keys(files).filter((x) => x.endsWith('.css'))) { p.push(...cssProblems(n, files[n], variantId)); p.push(...externalProblems(n, files[n], 'css')); }
  for (const n of Object.keys(files).filter((x) => x.endsWith('.js'))) {
    try { new vm.Script(files[n], { filename: n }); } catch (e) { p.push(`${n}: JavaScript syntax error: ${e.message}`); }
    p.push(...externalProblems(n, files[n], 'js'));
  }
  const wrapRe = new RegExp(`data-pattern\\s*=\\s*["']${pattern.id}["']`);
  if (!htmlFiles.some((n) => wrapRe.test(files[n]))) p.push(`no element with data-pattern="${pattern.id}" in any slot snippet (the visible pattern must be wrapped in it)`);

  // Claims: numbers and claim families must be backed by facts.json
  const text = stripPlaceholders([
    ...htmlFiles.map((n) => htmlText(files[n])),
    ...Object.keys(files).filter((x) => x.endsWith('.js')).map((n) => jsText(files[n])),
    ...Object.keys(files).filter((x) => x.endsWith('.css')).map((n) => cssText(files[n])),
  ].join(' \n '));
  const allowed = factNumbers(facts);
  const badNums = [...new Set([...text.matchAll(/(?<![\p{L}\d_#&.,])\d+(?:[.,]\d+)?/gu)].map((m) => m[0].replace(',', '.')).filter((n) => !allowed.has(n)))];
  if (badNums.length) p.push(`numbers not backed by facts.json: ${badNums.slice(0, 8).join(', ')} (use {{shop.*}} placeholders; write no other numbers)`);
  const folded = fold(text);
  for (const [label, re, keys] of CLAIMS) {
    const m = folded.match(re);
    if (m && !keys.some((k) => facts[k] !== undefined && facts[k] !== null)) p.push(`claim about ${label} ("${m[0]}") is not backed by facts.json — remove it`);
  }
  const allText = fold(Object.values(files).join(' '));
  for (const c of competitorNames) if (c && new RegExp(`(^|[^a-z0-9])${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(allText)) p.push(`mentions competitor "${c}" — use only our own wording and brand`);

  const problems = [...new Set(p)];
  return { pass: problems.length === 0, problems, detail: problems.length ? problems.map((x) => `- ${x}`).join('\n') : `ok: ${Object.keys(files).length} files, slots ${vj ? Object.keys(vj.slots).join(', ') : ''}` };
}

/** Brand tokens from competitor site ids/domains (evidence.site), used to catch copied names. */
export function competitorTokens(patternsDoc) {
  const stop = new Set(['www', 'shop', 'store', 'com', 'net', 'org', 'self', 'online', 'magazin', 'http', 'https', 'eshop']);
  const out = new Set();
  for (const p of patternsDoc.patterns || []) for (const e of p.evidence || []) {
    if (!e.site || e.site === 'self') continue;
    const s = fold(e.site);
    out.add(s.replace(/^www\./, '').replace(/\.[a-z]{2,}$/, ''));
    for (const t of s.split(/[^a-z0-9]+/)) if (t.length >= 4 && !stop.has(t)) out.add(t);
  }
  return [...out].filter((t) => t.length >= 4 && !stop.has(t));
}
