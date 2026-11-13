// Read-only code view with line numbers and light syntax colouring, done locally (no CDN, no library).
// Covers what a variant folder holds: variant.json, HTML snippets, scoped CSS and plain JS.
import { esc } from './dom.js';

const STR = /"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?/y;
const PLACEHOLDER = /\{\{\s*[\w.]+\s*\}\}/g;

// ---------- tokenizers: each returns [[cls, text], ...] covering the whole input ----------
function sticky(text, rules) {
  const out = [];
  let i = 0;
  let plain = '';
  const flush = () => {
    if (plain) out.push(['', plain]);
    plain = '';
  };
  outer: while (i < text.length) {
    for (const [re, cls] of rules) {
      re.lastIndex = i;
      const m = re.exec(text);
      if (m && m[0].length) {
        flush();
        out.push([cls, m[0]]);
        i += m[0].length;
        continue outer;
      }
    }
    plain += text[i++];
  }
  flush();
  return out;
}

const JSON_RULES = [
  [/"(?:[^"\\\n]|\\.)*"(?=\s*:)/y, 'key'],
  [/"(?:[^"\\\n]|\\.)*"/y, 'str'],
  [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y, 'num'],
  [/\b(?:true|false|null)\b/y, 'kw'],
  [/[{}[\],:]/y, 'pun'],
];

const JS_KW =
  'const|let|var|function|return|if|else|for|while|do|of|in|new|class|extends|this|typeof|instanceof|async|await|try|catch|finally|throw|import|export|from|default|break|continue|switch|case|null|undefined|true|false|void|delete|yield';
const JS_RULES = [
  [/\/\/[^\n]*/y, 'com'],
  [/\/\*[\s\S]*?(?:\*\/|$)/y, 'com'],
  [/`(?:[^`\\]|\\[\s\S])*`?/y, 'str'],
  [STR, 'str'],
  [new RegExp(`\\b(?:${JS_KW})\\b`, 'y'), 'kw'],
  [/\b\d+(?:\.\d+)?\b/y, 'num'],
  [/[A-Za-z_$][\w$]*(?=\s*\()/y, 'fn'],
  [/[A-Za-z_$][\w$]*/y, ''],
];

function html(text) {
  const out = [];
  const re = /<!--[\s\S]*?(?:-->|$)|<\/?[A-Za-z][\w:-]*|[^<]+|</g;
  let m;
  while ((m = re.exec(text))) {
    const t = m[0];
    if (t.startsWith('<!--')) out.push(['com', t]);
    else if (/^<\/?[A-Za-z]/.test(t)) {
      out.push(['tag', t]);
      // attributes up to the closing ">"
      const attr = /\s+|[^\s=>/"']+|=|"[^"]*"?|'[^']*'?|\/?>|\//y;
      attr.lastIndex = re.lastIndex;
      let a;
      while ((a = attr.exec(text))) {
        const s = a[0];
        if (/^\/?>$/.test(s)) {
          out.push(['tag', s]);
          break;
        }
        if (/^\s+$/.test(s) || s === '=' || s === '/') out.push(['', s]);
        else if (/^["']/.test(s)) out.push(['str', s]);
        else out.push(['attr', s]);
      }
      re.lastIndex = attr.lastIndex || text.length;
      if (!a) re.lastIndex = text.length;
    } else out.push(['', t]);
  }
  return out;
}

const CSS_VALUE = [
  [/\/\*[\s\S]*?(?:\*\/|$)/y, 'com'],
  [STR, 'str'],
  [/!important\b/y, 'kw'],
  [/#[0-9a-fA-F]{3,8}\b/y, 'num'],
  [/-?(?:\d*\.)?\d+(?:[a-z%]+)?/y, 'num'],
  [/[\w-]+(?=\()/y, 'fn'],
  [/[\w-]+/y, ''],
];
const CSS_SEL = [
  [/\/\*[\s\S]*?(?:\*\/|$)/y, 'com'],
  [STR, 'str'],
  [/@[\w-]+/y, 'kw'],
  [/[^\s"'/@,]+/y, 'sel'],
];
/** CSS with a little structure: selectors, then `property: value;` inside rule blocks (nested @media works). */
function css(text) {
  const out = [];
  const stack = [];
  let seg = '';
  const inDecl = () => stack.at(-1) === 'decl';
  const flushSeg = (end) => {
    if (!seg) return;
    if (end === '{' || !inDecl()) out.push(...sticky(seg, CSS_SEL));
    else {
      // declaration: property up to the first ":" outside comments
      const m = seg.match(/^(\s*(?:\/\*[\s\S]*?\*\/\s*)*)([\w-]+)(\s*:)([\s\S]*)$/);
      if (m) {
        if (m[1]) out.push(...sticky(m[1], CSS_VALUE));
        out.push(['prop', m[2]], ['pun', m[3]], ...sticky(m[4], CSS_VALUE));
      } else out.push(...sticky(seg, CSS_VALUE));
    }
    seg = '';
  };
  const re = /\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|[{};]|[^{};"'/]+|\//g;
  let m;
  while ((m = re.exec(text))) {
    const t = m[0];
    if (t === '{') {
      const prelude = seg.trim();
      flushSeg('{');
      out.push(['pun', t]);
      stack.push(/^@(?:media|supports|layer|container|document)\b/.test(prelude) ? 'rules' : 'decl');
    } else if (t === '}') {
      flushSeg('}');
      out.push(['pun', t]);
      stack.pop();
    } else if (t === ';') {
      flushSeg(';');
      out.push(['pun', t]);
    } else seg += t;
  }
  flushSeg('');
  return out;
}

export const LANG_NAMES = { json: 'JSON', html: 'HTML', css: 'CSS', js: 'JavaScript', text: 'Text' };

export function tokenize(text, lang) {
  if (lang === 'json') return sticky(text, JSON_RULES);
  if (lang === 'js') return sticky(text, JS_RULES);
  if (lang === 'css') return css(text);
  if (lang === 'html') return html(text);
  return [['', text]];
}

/** Highlighted HTML, one string per source line. `{{shop.*}}` placeholders are marked in every language. */
export function highlightLines(text, lang) {
  const lines = [''];
  for (const [cls, raw] of tokenize(String(text ?? '').replace(/\r\n?/g, '\n'), lang)) {
    // split each token on placeholders, then on newlines (a span never crosses a line)
    let last = 0;
    const parts = [];
    for (const m of raw.matchAll(PLACEHOLDER)) {
      if (m.index > last) parts.push([cls, raw.slice(last, m.index)]);
      parts.push(['ph', m[0]]);
      last = m.index + m[0].length;
    }
    if (last < raw.length) parts.push([cls, raw.slice(last)]);
    for (const [c, t] of parts) {
      t.split('\n').forEach((piece, i) => {
        if (i) lines.push('');
        if (piece) lines[lines.length - 1] += c ? `<span class="t-${c}">${esc(piece)}</span>` : esc(piece);
      });
    }
  }
  if (lines.length > 1 && lines.at(-1) === '') lines.pop(); // trailing newline is not a line of its own
  return lines;
}

/** The code block: a numbered list of lines (numbers come from CSS counters, so copying skips them). */
export function codeBlock(text, lang, { label = '' } = {}) {
  const lines = highlightLines(text, lang);
  return `<div class="codeview" role="region" aria-label="${esc(label || 'Code')}" tabindex="0">
    <ol class="codeview__lines" style="--digits:${String(lines.length).length}">${lines.map((l) => `<li>${l || ' '}</li>`).join('')}</ol>
  </div>`;
}
