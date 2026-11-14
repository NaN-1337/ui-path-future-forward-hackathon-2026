// Browsing sessions: a persona uses OUR shop in a real browser (Playwright) for up to MAX_STEPS steps.
// Each step the persona's model sees a viewport screenshot (JPEG, ~1024 px wide on desktop) plus a compact list of the visible
// interactive elements, remembers its earlier steps, and picks exactly one tool:
//   scroll(dir) · click(element) · open_product(name) · add_to_cart(option?) · go_back · view_cart · leave(reason)
//
// Not botting: only our own shop (loopback origin, every other origin is aborted at the network layer), variant forced with
// ?variant=<id> on every document/fetch request (never &track=1), cookie ab_internal=1, ≤3 concurrent browsers process-wide,
// a minimum dwell per step, no typing tool at all and submit buttons of forms that ask for personal data are refused.
// The shop's popups are NOT switched off (no ab_popups=off): personas deal with them like people do.
//
// Replay: every observed page state is stored in the cache (lab-browse-page, keyed by session + step + path so far) and every
// decision in lab-browse-decision, keyed by session + step + page-state hash + path so far. OFFLINE replays sessions from
// those entries without a browser; a missing entry means the path differs from the recording -> outcome replay_diverged.
// LAB_BROWSE_REPLAY=1 replays against the live shop: decisions come only from the cache, and a page state that differs from
// the recorded one stops the session as replay_diverged.
import '../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chat, untrusted } from '../../lib/openrouter.js';
import { cacheDir, hashKey, isOffline, OfflineMiss } from '../../lib/cache.js';
import { personaCard, personaDevice } from './personas.js';
import { countryName } from './pools.js';
/** Same wording as before for RO shops (cached decisions stay valid). */
const shopPhrase = (ctx) => (ctx.country && ctx.country !== 'RO' ? `a small online shop in ${countryName(ctx.country)}` : 'a small Romanian online shop');

export const BROWSE_VERSION = 'browse-v3';
export const MAX_STEPS = Number(process.env.LAB_BROWSE_MAX_STEPS || 8);
// Sessions only ever hit our own shop, so we can run several at once; capped to keep the VPS responsive.
export const BROWSER_CONCURRENCY = Math.max(1, Math.min(10, Number(process.env.LAB_BROWSE_CONCURRENCY || 6)));
const DWELL_MS = Number(process.env.LAB_BROWSE_DWELL_MS || 1500);
const MAX_ELEMENTS = 45;
export const TOOLS = ['scroll', 'click', 'open_product', 'add_to_cart', 'go_back', 'view_cart', 'leave'];
/** Counters of this process (tests assert zero browser launches offline). */
export const stats = { browserLaunches: 0, steps: 0, decisionsFresh: 0, decisionsCached: 0, blockedRequests: 0, rewrittenRequests: 0 };

export const DEVICES = {
  // 1280x800 layout rendered at 0.8 -> a 1024x640 screenshot.
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 0.8 },
  // Android phone (Pixel 7 class) at 1x: 412x839 screenshot.
  mobile: {
    viewport: { width: 412, height: 839 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  },
};

// ---------- small helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** One Chromium per process, shared by concurrent runBrowse() calls (the runner scores two variants at once). */
let sharedBrowser = null, browserUsers = 0;
/** Process-wide semaphore: at most BROWSER_CONCURRENCY live sessions, even when the runner scores two variants at once. */
let active = 0;
const waiting = [];
async function acquire() {
  if (active < BROWSER_CONCURRENCY) { active++; return; }
  await new Promise((r) => waiting.push(r));
}
function release() {
  const next = waiting.shift();
  if (next) next(); else active--;
}

// Raw cache entries (same file format as lib/cache.js cached()) so page states can be compared and overwritten.
function entryFile(ns, key) { return path.join(cacheDir(ns), `${hashKey(key)}.json`); }
function readEntry(ns, key) {
  const f = entryFile(ns, key);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).value : null;
}
function writeEntry(ns, key, value) {
  const f = entryFile(ns, key);
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ key: hashKey(key), namespace: ns, created_at: new Date().toISOString(), value }));
  fs.renameSync(tmp, f);
}

// ---------- observation (runs in the page) ----------
function observeInPage(maxEls) {
  const vw = innerWidth, vh = innerHeight;
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  for (const e of document.querySelectorAll('[data-lab-id]')) e.removeAttribute('data-lab-id');
  const roleOf = (el) => {
    const t = el.tagName.toLowerCase(), r = el.getAttribute('role');
    if (r) return r;
    if (t === 'a') return 'link';
    if (t === 'select') return 'select';
    if (t === 'input') return `input:${(el.type || 'text').toLowerCase()}`;
    if (t === 'textarea') return 'input:text';
    return 'button';
  };
  const nameOf = (el) => {
    const t = el.tagName.toLowerCase();
    if (t === 'select') {
      const lab = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
      const opts = [...el.options].map((o) => clean(o.textContent)).filter(Boolean);
      return `${clean(lab?.textContent) || 'choose'}: ${clean(el.selectedOptions[0]?.textContent)} (options: ${opts.slice(0, 14).join(', ')}${opts.length > 14 ? ', …' : ''})`;
    }
    let n = clean(el.getAttribute('aria-label')) || clean(el.innerText);
    if (!n) n = clean([...el.querySelectorAll('img[alt]')].map((i) => i.alt).join(' '));
    if (!n) n = clean(el.getAttribute('title') || el.getAttribute('placeholder') || (t === 'input' ? el.value : ''));
    return n.slice(0, 90);
  };
  // An element counts only if it is on screen and not covered (e.g. by a popup backdrop) at the centre of its visible part.
  const usable = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 3 || r.height < 3 || r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false;
    const x = (Math.max(r.left, 0) + Math.min(r.right, vw)) / 2, y = (Math.max(r.top, 0) + Math.min(r.bottom, vh)) / 2;
    const top = document.elementFromPoint(x, y);
    return Boolean(top) && (top === el || el.contains(top) || top.contains(el) || (top.tagName === 'LABEL' && top.control === el));
  };
  const out = [], seen = new Set();
  const sel = 'a[href], button, select, input:not([type=hidden]), textarea, summary, [role=button], [role=link], [role=tab], [role=checkbox]';
  for (const el of document.querySelectorAll(sel)) {
    if (out.length >= maxEls) break;
    if (!usable(el)) continue;
    const role = roleOf(el), name = nameOf(el);
    let href = null;
    if (el.tagName === 'A') { try { const u = new URL(el.href, location.href); href = u.origin === location.origin ? u.pathname : 'external'; } catch {} }
    const k = `${role}|${name}|${href}`;
    if (!name && !href) continue;
    if (seen.has(k)) continue;
    seen.add(k);
    const id = `e${out.length + 1}`;
    el.setAttribute('data-lab-id', id);
    out.push({ id, role, name, ...(href && { href }) });
  }
  // A popup/overlay: the element at the centre of the screen sits in a fixed layer that covers most of the viewport.
  let overlay = false;
  for (let n = document.elementFromPoint(vw / 2, vh / 2); n && n !== document.body; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.position === 'fixed') { const r = n.getBoundingClientRect(); if (r.width * r.height > 0.35 * vw * vh) { overlay = true; break; } }
  }
  // Visible text (for the state hash only; the model reads it from the screenshot).
  const texts = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let len = 0;
  for (let t = walker.nextNode(); t && len < 4000; t = walker.nextNode()) {
    const s = clean(t.textContent);
    if (!s || !t.parentElement) continue;
    const r = t.parentElement.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= vh || r.width === 0) continue;
    texts.push(s); len += s.length;
  }
  const cart = document.querySelector('#cart-count');
  const max = Math.max(0, document.documentElement.scrollHeight - vh);
  return {
    path: location.pathname, title: clean(document.title).slice(0, 120), h1: clean(document.querySelector('h1')?.innerText).slice(0, 120),
    cart_count: cart ? clean(cart.textContent) : null, scroll_y: Math.round(scrollY), scroll_max: Math.round(max), vh,
    overlay, elements: out, text: texts.join(' | ').slice(0, 4000),
  };
}

/** Page-state hash: what the persona can see and do. Digits are folded so clocks/countdowns do not change it; scroll in 100 px buckets. */
export function stateHash(s) {
  const dig = (x) => String(x ?? '').replace(/\d+/g, '#');
  return hashKey({
    p: s.path, y: Math.round(s.scroll_y / 100), atEnd: s.scroll_y >= s.scroll_max - 4, h1: dig(s.h1), cart: s.cart_count, o: s.overlay,
    e: s.elements.map((e) => [e.role, dig(e.name), e.href ?? null]), t: dig(s.text),
  });
}

async function settle(page) {
  try { await page.waitForLoadState('domcontentloaded', { timeout: 10000 }); } catch {}
  try { await page.waitForLoadState('networkidle', { timeout: 3000 }); } catch {}
  try { await page.evaluate(() => document.fonts?.ready); } catch {}
  await sleep(300);
}

export async function observe(page, device) {
  await settle(page);
  const state = await page.evaluate(observeInPage, MAX_ELEMENTS);
  const shot = await page.screenshot({ type: 'jpeg', quality: 60, animations: 'disabled', caret: 'hide' });
  const { text, ...shown } = state;
  return { state: { ...shown, text }, state_hash: stateHash(state), shot, device };
}

// ---------- the persona's turn ----------
export const STEP_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['thought', 'tool', 'target', 'friction'],
  properties: {
    thought: { type: 'string', description: 'One sentence in your own voice: what you notice on this screen and why you take this action.' },
    tool: { type: 'string', enum: TOOLS },
    target: { type: 'string', description: 'scroll: "down" or "up"; click: an element id from the list, e.g. "e7"; open_product: the product name; add_to_cart: the size/option you want or ""; leave: why you leave, a few words; go_back/view_cart: ""' },
    friction: { type: 'string', description: 'Anything on this screen that confuses, annoys, slows or blocks you. Empty string if nothing.' },
  },
};

function describeState(s) {
  const where = s.scroll_max <= 4 ? 'the whole page fits on the screen' : s.scroll_y >= s.scroll_max - 4 ? 'you are at the bottom of the page' : s.scroll_y <= 4 ? 'top of the page, more below' : `${Math.round((100 * s.scroll_y) / s.scroll_max)}% down the page, more below`;
  const els = s.elements.map((e) => `${e.id} ${e.role} "${e.name}"${e.href ? ` -> ${e.href}` : ''}`).join('\n');
  return [
    `Page address: ${s.path}`,
    `Page title: ${s.title}`,
    `Cart: ${s.cart_count ?? 'unknown'} item(s)`,
    `Scroll: ${where}`,
    s.overlay ? 'Something is covering most of the page (a popup or overlay).' : null,
    'Visible things you can click or tap right now (id, role, name):',
    untrusted('our-shop-page', els || '(nothing clickable is visible)'),
  ].filter(Boolean).join('\n');
}

// Same action, or the very same thought on the same page (a model cycling through element ids without reading its memory).
const sameAction = (a, b) => a && b && a.page === b.page && ((a.action === b.action && a.target === b.target) || (a.reason && a.reason === b.reason));
/** How many of the last steps repeat the very same action on the same page. */
export const repeats = (steps) => { let k = 0; for (let i = steps.length - 1; i > 0 && sameAction(steps[i], steps[i - 1]); i--) k++; return k ? k + 1 : steps.length ? 1 : 0; };
const STUCK_AFTER = 3;

function memoryLines(prev) {
  if (!prev.length) return 'This is the first screen of your visit.';
  const lines = prev.slice(-7).map((s) => {
    const fx = s.effect ? (s.effect.ok ? (s.effect.note ? ` -> ${s.effect.note}` : '') : ` -> did not work: ${s.effect.note}`) : '';
    return `${s.n}. on ${s.page}: ${s.action}${s.target ? `(${s.target})` : ''} — "${String(s.reason).slice(0, 160)}"${fx}`;
  });
  const k = repeats(prev);
  if (k >= 2) lines.push(`Note: you did exactly the same thing ${k} times in a row and it did not get you further. Do something else or leave.`);
  return 'Earlier in this visit (oldest first):\n' + lines.join('\n');
}

export function stepMessages(persona, device, obs, prev, ctx, shotB64) {
  const screen = device === 'mobile' ? 'your phone (small touch screen, you tap and scroll with your thumb)' : 'your laptop';
  return [
    { role: 'system', content: `You are role-playing one real online shopper. Stay in character; you are not a tester or a designer.\n\n${personaCard(persona)}\n\nRight now you are on ${screen}, visiting ${shopPhrase(ctx)} that sells ${ctx.category}. Behave the way this person would in this session: look at what is on the screen, scroll, open what interests you, and leave whenever you would really leave (nothing for you, not convinced, no time, just looking). Use the cart the way this person would: people often add an item they like to the cart to keep it while they look around or before checking delivery, and many leave without buying anything. This is a demo shop: never enter personal data.\n\nEach turn you get a screenshot of your screen, the page address and a numbered list of what you can click. Choose exactly one action:\n- scroll: target "down" or "up"\n- click: target = an element id from the list (e.g. "e7")\n- open_product: target = a product name you can see\n- add_to_cart: target = the size or option you want ("" if none); only on a product page\n- go_back: target ""\n- view_cart: target ""\n- leave: target = why you leave, in a few words` },
    { role: 'user', content: [
      { type: 'text', text: `Step ${prev.length + 1} of at most ${MAX_STEPS}.\n${memoryLines(prev)}\n\n${describeState(obs.state)}` },
      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${shotB64}` } },
      { type: 'text', text: 'Answer with JSON only: thought (one sentence, English, your own voice), tool, target, friction ("" if nothing bothers you).' },
    ] },
  ];
}

export function checkDecision(j, state) {
  if (!j || typeof j !== 'object') return { error: 'not a JSON object' };
  const tool = String(j.tool ?? '').trim().toLowerCase();
  if (!TOOLS.includes(tool)) return { error: `unknown tool "${j.tool}"` };
  let target = String(j.target ?? '').trim();
  if (tool === 'click') {
    const id = (target.match(/\be\d+\b/i) || [])[0]?.toLowerCase();
    if (!id || !state.elements.some((e) => e.id === id)) return { error: `click target "${target}" is not an element id from the list` };
    target = id;
  }
  if (tool === 'scroll') target = /up/i.test(target) ? 'up' : 'down';
  if (tool === 'open_product' && !target) return { error: 'open_product needs a product name' };
  if (typeof j.thought !== 'string' || !j.thought.trim()) return { error: 'missing thought' };
  return { tool, target: target.slice(0, 120), thought: j.thought.trim().slice(0, 400), friction: String(j.friction ?? '').trim().slice(0, 300) };
}
const parseLoose = (c) => { const m = String(c ?? '').match(/\{[\s\S]*\}/); try { return m ? JSON.parse(m[0]) : null; } catch { return null; } };

/**
 * One decision, cached under lab-browse-decision by session + step + page-state hash + path so far.
 * Invalid answers are cached too (so a replay reproduces them); network errors are not.
 */
async function decide(sess, obs, prev, dkey, env) {
  const cachedD = readEntry('lab-browse-decision', dkey);
  if (cachedD) { stats.decisionsCached++; return cachedD; }
  if (env.offline || env.replay) throw new OfflineMiss('no cached decision for this page state');
  const b64 = obs.shot.toString('base64');
  const base = stepMessages(sess.persona, sess.device, obs, prev, env.ctx, b64);
  let cost = 0, lastErr = null, raw = null;
  for (let i = 0; i < 2; i++) {
    const messages = i === 0 ? base : [...base, { role: 'user', content: `Your previous answer was not valid (${lastErr}). Reply with only the JSON object with keys thought, tool, target, friction; for click use an id from the list.` }];
    const r = await chat({ model: sess.model, messages, schema: STEP_SCHEMA, temperature: 0, max_tokens: 700, cacheTag: i ? 'lab-browse-retry' : 'lab-browse' }, { offline: false });
    cost += r.cost_usd ?? 0;
    raw = r.json ?? parseLoose(r.content);
    const d = checkDecision(raw, obs.state);
    if (!d.error) {
      const out = { valid: true, attempts: i + 1, ...d, cost_usd: cost };
      writeEntry('lab-browse-decision', dkey, out);
      stats.decisionsFresh++;
      return out;
    }
    lastErr = d.error;
  }
  const out = { valid: false, attempts: 2, error: lastErr, raw_excerpt: JSON.stringify(raw)?.slice(0, 200) ?? null, cost_usd: cost };
  writeEntry('lab-browse-decision', dkey, out);
  stats.decisionsFresh++;
  return out;
}

// ---------- acting on the page ----------
/** True if this click would submit a form that has fields for personal data (we never submit those). */
async function submitsPersonalData(loc) {
  return loc.evaluate((e) => {
    const form = e.form || e.closest('form');
    if (!form) return false;
    const isSubmit = (e.tagName === 'BUTTON' && (e.getAttribute('type') || 'submit') === 'submit') || (e.tagName === 'INPUT' && /^(submit|image)$/i.test(e.type));
    if (!isSubmit) return false;
    return [...form.querySelectorAll('input, textarea')].some((i) => i.tagName === 'TEXTAREA' || /^(text|email|tel|password|number|search|url|date)$/i.test(i.type));
  }).catch(() => false);
}

async function clickLoc(page, loc) {
  if (await submitsPersonalData(loc)) return { ok: false, note: 'refused: lab personas never submit forms that ask for personal data' };
  try {
    await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    await loc.click({ timeout: 4000 });
  } catch (e) {
    const m = String(e.message);
    return { ok: false, note: /intercepts pointer events/.test(m) ? 'something on top of the page blocked the click' : /not visible|outside of the viewport/.test(m) ? 'that element is not visible' : 'the click did not work' };
  }
  return { ok: true };
}

async function act(page, d, obs, sess) {
  const before = page.url();
  let r;
  switch (d.tool) {
    case 'scroll': {
      const y0 = await page.evaluate(() => scrollY);
      await page.evaluate((dy) => window.scrollBy({ top: dy, behavior: 'instant' }), (d.target === 'up' ? -1 : 1) * Math.round(obs.state.vh * 0.8));
      await sleep(250);
      const y1 = await page.evaluate(() => scrollY);
      r = y1 === y0 ? { ok: false, note: `already at the ${d.target === 'up' ? 'top' : 'bottom'}` } : { ok: true };
      break;
    }
    case 'click': {
      const loc = page.locator(`[data-lab-id="${d.target}"]`).first();
      const tag = await loc.evaluate((e) => e.tagName).catch(() => null);
      if (tag === 'SELECT') {
        // A native dropdown shows nothing in a headless browser: tell the persona what it lists instead.
        const opts = await loc.evaluate((e) => [...e.options].map((o) => o.textContent.trim()));
        r = { ok: true, note: `the dropdown lists: ${opts.join(', ')} (pick one with add_to_cart)` };
        break;
      }
      r = await clickLoc(page, loc);
      if (r.ok && tag === 'A') r.link = true;
      break;
    }
    case 'open_product': {
      const want = fold(d.target).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 1);
      const links = await page.$$eval('a[href]', (as) => as.map((a, i) => {
        let p = ''; try { p = new URL(a.href, location.href).pathname; } catch {}
        return { i, p, text: `${a.innerText} ${[...a.querySelectorAll('img[alt]')].map((x) => x.alt).join(' ')}`.replace(/\s+/g, ' ').trim() };
      }));
      let best = null, bestScore = 0;
      for (const l of links) {
        if (!/^\/p\//.test(l.p)) continue;
        const words = new Set(fold(`${l.text} ${l.p.replace(/[-/]/g, ' ')}`).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/));
        const score = want.filter((w) => words.has(w)).length / Math.max(1, want.length);
        if (score > bestScore) { best = l; bestScore = score; }
      }
      r = best && bestScore >= 0.5 ? await clickLoc(page, page.locator('a[href]').nth(best.i)) : { ok: false, note: `no product called "${d.target}" on this page` };
      break;
    }
    case 'add_to_cart': {
      let btn = page.locator('#add-to-cart');
      if (!(await btn.count())) btn = page.getByRole('button', { name: /adaug[aă]? în coș|adauga in cos|add to (cart|bag)/i });
      if (!(await btn.count())) { r = { ok: false, note: 'there is no add-to-cart button on this page' }; break; }
      let note = '';
      if (d.target) {
        const sel = page.locator('form:has(#add-to-cart) select, #product-form select').first();
        if (await sel.count()) {
          const opts = await sel.evaluate((s) => [...s.options].map((o) => ({ v: o.value, t: o.textContent.trim() })));
          const want = fold(d.target).replace(/^(marime|marimea|size)\s*/i, '').trim();
          const hit = opts.find((o) => fold(o.t) === want || fold(o.v) === want) || opts.find((o) => fold(o.t).includes(want) && want.length > 0);
          if (hit) await sel.selectOption(hit.v).catch(() => {});
          else note = `option "${d.target}" is not offered; kept ${opts[0]?.t ?? 'the default'}`;
        }
      }
      const res = await clickLoc(page, btn.first());
      if (res.ok) {
        // Give the shop's own script time to post the add_to_cart event.
        for (let i = 0; i < 20 && !sess.pendingEvents.includes('add_to_cart'); i++) await sleep(150);
      }
      r = res.ok ? { ok: true, ...(note && { note }) } : res;
      break;
    }
    case 'go_back': {
      const res = await page.goBack({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => null);
      r = res ? { ok: true } : { ok: false, note: 'there was no previous page' };
      break;
    }
    case 'view_cart': {
      const link = page.locator('a[href^="/cart"], a[href*="/cart?"]').first();
      if (await link.count()) r = await clickLoc(page, link);
      if (!r?.ok) {
        const u = new URL('/cart', sess.origin);
        await page.goto(u.toString(), { waitUntil: 'domcontentloaded', timeout: 15000 });
        r = { ok: true, note: 'opened the cart by address' };
      }
      break;
    }
    default:
      r = { ok: true };
  }
  await settle(page);
  const { link, ...res } = r;
  if (res.ok && (link || d.tool === 'open_product') && page.url() === before && !sess.pendingEvents.length) res.note = res.note || 'the page did not change';
  const events = sess.pendingEvents.splice(0);
  return { ...res, ...(events.length && { events }) };
}

// ---------- one session ----------
function outcomeOf(rec) {
  if (rec.diverged_at !== undefined) return 'replay_diverged';
  if (!rec.valid) return 'error';
  if (rec.checkout) return 'checkout';
  if (rec.added_to_cart) return 'added_to_cart';
  const pages = new Set(rec.steps.map((s) => s.page));
  if (rec.final_page) pages.add(rec.final_page);
  return pages.size <= 1 ? 'bounced' : 'left';
}

async function runSession(sess, env) {
  const rec = {
    session: sess.id, persona_id: sess.persona.id, model: sess.model, device: sess.device, arm: sess.arm, variant: sess.variant,
    revision: sess.revision, start: sess.startPath, steps: [], valid: true, added_to_cart: false, checkout: false, cost_usd: 0,
  };
  const live = !env.offline;
  let ctx = null, page = null;
  const hist = [];
  try {
    if (live) {
      ctx = await env.browser().then((b) => b.newContext({ ...DEVICES[sess.device], locale: 'ro-RO', timezoneId: 'Europe/Bucharest', reducedMotion: 'reduce' }));
      await ctx.addCookies([{ name: 'ab_internal', value: '1', url: sess.origin }]); // excluded from analytics; ab_popups is NOT set on purpose
      await ctx.route('**/*', (route) => {
        const req = route.request();
        let u;
        try { u = new URL(req.url()); } catch { return route.abort(); }
        if (u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
        if (u.origin !== sess.origin) { stats.blockedRequests++; return route.abort('blockedbyclient'); }
        const t = req.resourceType();
        if (t === 'document' || t === 'fetch' || t === 'xhr') {
          let changed = false;
          if (u.searchParams.get('variant') !== sess.variant) { u.searchParams.set('variant', sess.variant); changed = true; }
          if (u.searchParams.has('track')) { u.searchParams.delete('track'); changed = true; }
          if (changed) { stats.rewrittenRequests++; return route.continue({ url: u.toString() }); }
        }
        return route.continue();
      });
      page = await ctx.newPage();
      ctx.on('page', (p) => { if (p !== page) p.close().catch(() => {}); }); // no new tabs/windows
      sess.pendingEvents = [];
      page.on('response', (res) => {
        const req = res.request();
        if (req.method() !== 'POST' || res.status() >= 400) return;
        let p; try { p = new URL(req.url()).pathname; } catch { return; }
        if (p === '/api/event') { let t; try { t = JSON.parse(req.postData() || '{}').type; } catch {} if (t === 'add_to_cart' || t === 'checkout') sess.pendingEvents.push(t); }
        else if (p === '/cart') sess.pendingEvents.push('add_to_cart'); // no-JS add-to-cart form
      });
      const start = new URL(sess.startPath, sess.origin);
      start.searchParams.set('variant', sess.variant);
      const res = await page.goto(start.toString(), { waitUntil: 'domcontentloaded', timeout: 20000 });
      if (!res || res.status() >= 400) throw new Error(`start page HTTP ${res?.status()}`);
      const { rendered, track } = await page.evaluate(() => {
        let t = null; try { t = JSON.parse(document.getElementById('shop-context')?.textContent || 'null')?.track ?? null; } catch {}
        return { rendered: document.documentElement.getAttribute('data-variant'), track: t };
      });
      if (rendered && rendered !== sess.variant) throw new Error(`shop rendered data-variant="${rendered}" instead of ${sess.variant}`);
      // Safety: a forced preview is never tracked. If the shop says it would track this visitor, stop before doing anything.
      if (track === true) throw new Error('shop reports this preview as tracked traffic; session aborted');
    }
    let lastCart = null;
    for (let step = 0; step <= MAX_STEPS; step++) {
      const tStep = Date.now();
      rec._next = step;
      const pkey = { v: BROWSE_VERSION, s: sess.key, step, hist: hashKey(hist) };
      let obs;
      if (live) {
        obs = await observe(page, sess.device);
        stats.steps++;
        const shotSha = sha(obs.shot).slice(0, 20);
        const shotFile = path.join(cacheDir('lab-browse-shots'), `${shotSha}.jpg`);
        if (!fs.existsSync(shotFile)) fs.writeFileSync(shotFile, obs.shot);
        const recorded = readEntry('lab-browse-page', pkey);
        if (env.replay && recorded && recorded.state_hash !== obs.state_hash) { rec.diverged_at = step; rec.diverged_note = 'live page differs from the recorded page state'; break; }
        if (env.replay && !recorded) { rec.diverged_at = step; rec.diverged_note = 'no recorded page state for this path'; break; }
        obs.shot_sha = shotSha;
        obs.effect_prev = step > 0 ? rec.steps[step - 1].effect ?? null : null;
        writeEntry('lab-browse-page', pkey, { state: obs.state, state_hash: obs.state_hash, shot_sha: shotSha, effect_prev: obs.effect_prev });
      } else {
        const e = readEntry('lab-browse-page', pkey);
        if (!e) { if (!replayedError(rec, env, step)) { rec.diverged_at = step; rec.diverged_note = 'no recorded page state for this path'; } break; }
        obs = { ...e };
        if (step > 0) rec.steps[step - 1].effect = e.effect_prev;
      }
      if (env.shotsDir) copyShot(obs.shot_sha, env.shotsDir);
      // Cart count going up counts as an add-to-cart even if the event was not seen.
      const cartNow = Number.parseInt(obs.state.cart_count, 10);
      if (Number.isFinite(cartNow) && lastCart !== null && cartNow > lastCart && step > 0) {
        const fx = rec.steps[step - 1].effect || (rec.steps[step - 1].effect = { ok: true });
        if (!(fx.events || []).includes('add_to_cart')) fx.events = [...(fx.events || []), 'add_to_cart'];
      }
      if (Number.isFinite(cartNow)) lastCart = cartNow;
      if (step === MAX_STEPS) { rec.final_page = obs.state.path; break; }
      const dkey = { v: BROWSE_VERSION, s: sess.key, step, state: obs.state_hash, hist: hashKey(hist) };
      let d;
      try { d = await decide(sess, obs, rec.steps, dkey, env); } catch (e) {
        if (e instanceof OfflineMiss) { if (!replayedError(rec, env, step)) { rec.diverged_at = step; rec.diverged_note = 'no recorded decision for this page state'; } break; }
        throw e;
      }
      rec.cost_usd += d.cost_usd ?? 0;
      if (!d.valid) {
        rec.valid = false;
        rec.steps.push({ n: step + 1, page: obs.state.path, shot: obs.shot_sha, action: 'invalid', target: '', reason: d.error, friction: '' });
        break;
      }
      rec.steps.push({ n: step + 1, page: obs.state.path, shot: obs.shot_sha, action: d.tool, target: d.target, reason: d.thought, friction: d.friction, ...(d.attempts > 1 && { attempts: d.attempts }) });
      if (d.tool === 'leave') { rec.final_page = obs.state.path; break; }
      // A model that keeps repeating one action is stuck, not shopping: end the visit there (counted as leaving, flagged).
      if (repeats(rec.steps) >= STUCK_AFTER) { rec.stuck = true; rec.final_page = obs.state.path; break; }
      hist.push([obs.state_hash, d.tool, d.target]);
      if (live) {
        rec._next = step + 1; // an exception while acting shows up in a replay as the missing next page state
        rec.steps.at(-1).effect = await act(page, d, obs, sess);
        const left = DWELL_MS - (Date.now() - tStep); // minimum time per step, also when the decision came from the cache
        if (left > 0) await sleep(left);
      }
    }
  } catch (e) {
    rec.valid = false;
    rec.error = String(e.message).slice(0, 300);
    rec.error_step = rec._next;
  } finally {
    if (ctx) await ctx.close().catch(() => {});
  }
  // Live sessions leave a note on how they ended, so an offline replay can tell a recorded error from a divergence.
  if (live && !env.replay) writeEntry('lab-browse-session', { v: BROWSE_VERSION, s: sess.key }, rec.error ? { error: rec.error, error_step: rec.error_step } : { ok: true });
  delete rec._next;
  for (const s of rec.steps) {
    if (s.effect?.events?.includes('add_to_cart')) rec.added_to_cart = true;
    if (s.effect?.events?.includes('checkout')) { rec.checkout = true; rec.added_to_cart = true; }
  }
  rec.friction = [...new Set(rec.steps.map((s) => s.friction).filter(Boolean)), ...rec.steps.filter((s) => s.effect && !s.effect.ok).map((s) => `${s.action}${s.target ? ` "${s.target}"` : ''} failed: ${s.effect.note}`)];
  if (rec.stuck) rec.friction.push(`kept repeating ${rec.steps.at(-1).action}${rec.steps.at(-1).target ? ` "${rec.steps.at(-1).target}"` : ''} on ${rec.steps.at(-1).page} (model stuck; visit ended)`);
  rec.outcome = outcomeOf(rec);
  rec.cost_usd = Math.round(rec.cost_usd * 1e6) / 1e6;
  return rec;
}

/** Offline: a missing entry at the step where the recorded live session failed reproduces that error instead of a divergence. */
function replayedError(rec, env, step) {
  const note = readEntry('lab-browse-session', { v: BROWSE_VERSION, s: env.currentKey(rec) });
  if (!note?.error || note.error_step !== step) return false;
  rec.valid = false; rec.error = note.error; rec.error_step = step;
  return true;
}

function copyShot(shotSha, dir) {
  if (!shotSha) return;
  const dst = path.join(dir, `${shotSha}.jpg`);
  if (fs.existsSync(dst)) return;
  const src = path.join(cacheDir('lab-browse-shots'), `${shotSha}.jpg`);
  if (fs.existsSync(src)) { fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(src, dst); }
}

// ---------- assignment and statistics ----------
function rng(seedStr) {
  let a = crypto.createHash('sha256').update(seedStr).digest().readUInt32LE(0);
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/**
 * Balanced between-subjects assignment: consecutive personas form pairs (the pool interleaves segments and readiness, so a pair is
 * two similar-intent shoppers from different segments); a seeded coin decides which one of each pair browses the variant.
 * Returns 'variant' | 'control' per persona. Odd count: the last persona gets a seeded arm.
 */
export function assignArms(n, seed) {
  const r = rng(`${seed}:arms`);
  const arms = [];
  for (let i = 0; i < n; i += 2) {
    const first = r() < 0.5 ? 'variant' : 'control';
    arms.push(first);
    if (i + 1 < n) arms.push(first === 'variant' ? 'control' : 'variant');
  }
  return arms;
}

const LOGF = [0];
const logFact = (n) => { for (let i = LOGF.length; i <= n; i++) LOGF[i] = LOGF[i - 1] + Math.log(i); return LOGF[n]; };
const lnGammaInt = (n) => logFact(n - 1); // all Beta parameters here are positive integers
const lnBeta = (a, b) => lnGammaInt(a) + lnGammaInt(b) - lnGammaInt(a + b);
/**
 * P(θ_variant > θ_control) with independent Beta(1 + successes, 1 + failures) posteriors (uniform prior), exact closed form
 * for integer parameters (Evan Miller): Σ_{i=0}^{αB-1} B(αA+i, βA+βB) / ((βB+i) B(1+i, βB) B(αA, βA)), B = variant, A = control.
 */
export function probBBetter(sA, nA, sB, nB) {
  const aA = 1 + sA, bA = 1 + nA - sA, aB = 1 + sB, bB = 1 + nB - sB;
  let p = 0;
  for (let i = 0; i < aB; i++) p += Math.exp(lnBeta(aA + i, bA + bB) - Math.log(bB + i) - lnBeta(1 + i, bB) - lnBeta(aA, bA));
  return Math.min(1, Math.max(0, p));
}

const words = (s) => new Set(fold(s).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 3));
const similar = (a, b) => { const A = words(a), B = words(b); const i = [...A].filter((w) => B.has(w)).length; return i / Math.max(1, Math.min(A.size, B.size)) >= 0.5; };

export function summarizeSessions(recs, planned) {
  const arms = {};
  for (const arm of ['control', 'variant']) {
    const rs = recs.filter((r) => r.arm === arm && r.outcome !== 'replay_diverged' && r.outcome !== 'error');
    const atc = rs.filter((r) => r.added_to_cart).length;
    arms[arm] = {
      sessions: rs.length, add_to_cart: atc, checkout: rs.filter((r) => r.checkout).length, bounced: rs.filter((r) => r.outcome === 'bounced').length,
      avg_steps: rs.length ? Math.round((rs.reduce((a, r) => a + r.steps.length, 0) / rs.length) * 10) / 10 : 0, rate: rs.length ? r4(atc / rs.length) : 0,
    };
  }
  const c = arms.control, v = arms.variant;
  const probability = c.sessions && v.sessions ? r4(Math.min(0.999, Math.max(0.001, probBBetter(c.add_to_cart, c.sessions, v.add_to_cart, v.sessions)))) : null;
  // Friction: what personas named or ran into, variant arm first, near-duplicates removed.
  const friction = [];
  for (const arm of ['variant', 'control']) {
    for (const r of recs.filter((x) => x.arm === arm)) for (const f of r.friction || []) {
      const line = `[${arm}] ${f}`;
      if (friction.length < 10 && !friction.some((x) => similar(x, line))) friction.push(line);
    }
  }
  return {
    sessions: recs.length, planned, valid: c.sessions + v.sessions, arms, probability, friction,
    diverged: recs.filter((r) => r.outcome === 'replay_diverged').length, errors: recs.filter((r) => r.outcome === 'error').length, stuck: recs.filter((r) => r.stuck).length,
    cost_usd: Math.round(recs.reduce((a, r) => a + (r.cost_usd || 0), 0) * 1e6) / 1e6,
  };
}

// ---------- entry ----------
/**
 * runBrowse({ runDir, runId, shopUrl, kind, arms: { control: { variant, revision }, variant: { variant, revision } }, startPath,
 *             personas, modelOf(persona, index), seed, file, ctx: { category } }, opts)
 * -> { records, summary }. Transcripts are written to runDir/lab/browse/<file>.
 */
export async function runBrowse(spec, opts = {}) {
  const offline = isOffline(opts);
  const replay = !offline && (opts.replayBrowse ?? process.env.LAB_BROWSE_REPLAY === '1');
  const origin = new URL(spec.shopUrl).origin;
  const host = new URL(origin).hostname;
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) throw new Error(`browsing sessions run only against a local shop URL, got ${origin}`);
  const armOf = assignArms(spec.personas.length, spec.seed);
  const sessions = spec.personas.map((p, i) => {
    const arm = armOf[i];
    const a = spec.arms[arm];
    const device = personaDevice(p);
    const model = spec.modelOf(p, i);
    const key = { run: spec.runId, persona: p.id, card: hashKey(personaCard(p)), model, device, variant: a.variant, revision: a.revision, start: spec.startPath, origin };
    return { id: `${spec.file.replace(/\.jsonl$/, '')}:${p.id}`, persona: p, arm, variant: a.variant, revision: a.revision, device, model, origin, startPath: spec.startPath, key: hashKey(key) };
  });
  const keyOf = new Map(sessions.map((s) => [s.id, s.key]));
  let usedBrowser = false;
  const env = {
    offline, replay, ctx: spec.ctx, shotsDir: path.join(spec.runDir, 'lab/browse/shots'), currentKey: (rec) => keyOf.get(rec.session),
    browser: () => { if (!usedBrowser) { usedBrowser = true; browserUsers++; } return (sharedBrowser ??= import('playwright').then(({ chromium }) => { stats.browserLaunches++; return chromium.launch(); })); },
  };
  const records = new Array(sessions.length);
  let next = 0;
  const worker = async () => {
    while (next < sessions.length) {
      const i = next++;
      if (offline) { records[i] = await runSession(sessions[i], env); continue; }
      await acquire();
      try { records[i] = await runSession(sessions[i], env); } finally { release(); }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(offline ? 4 : BROWSER_CONCURRENCY, sessions.length) }, worker));
  } finally {
    if (usedBrowser && --browserUsers === 0 && sharedBrowser) { const b = sharedBrowser; sharedBrowser = null; await (await b).close().catch(() => {}); }
  }
  const dir = path.join(spec.runDir, 'lab/browse');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, spec.file), records.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return { records, summary: summarizeSessions(records, sessions.length) };
}
