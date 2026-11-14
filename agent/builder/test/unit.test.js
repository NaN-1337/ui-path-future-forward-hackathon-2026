// node --test agent/builder/test/unit.test.js   (no network, no browser, no paid calls)
// Reviewer prompt per pattern type, human message mapping, retry strategy, design-only verified rule,
// placement recipes and the prompt sections that carry them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../../lib/env.js';
import { reviewRubric, reviewIntro, overlayLint } from '../design.js';
import { patternMode, recommendPlacement, placementBrief, builtinName, RECIPES, recipeSlots } from '../placement.js';
import { humanLine, humanDetail, designDetail, designScore, failureReason, attemptError, technical, passDetail, DESIGN_WARNING_PREFIX } from '../messages.js';
import { coverLine } from '../check-browser.js';
import { improved, decideNext, allowExtra, pickDesignOnly, changeApproachText, describeApproach, DEFAULT_ESCALATE_MODEL } from '../retry.js';
import { buildPrompt, nestedPlaceholders, failureText, claimRule } from '../prompt.js';
import { runBuildCheck } from '../check-build.js';

const P = (type, page = 'home', extra = {}) => ({ id: 'p1', type, page, title: 't', description: 'd', visibility: 3, ...extra });
const files = (slots, css = '') => ({ 'variant.json': JSON.stringify({ id: 'v-x', pattern_id: 'p1', title: 't', slots, css: 'style.css' }), 'style.css': css });
const INLINE = ['banner', 'benefits', 'proof', 'offer_framing', 'catalogue_highlight', 'rewards', 'carousel'];
const OVERLAY_MARK = /covering or dimming the page behind it .* is EXPECTED and is NOT a fault/i;
const INLINE_MARK = /aligned to the page grid and its neighbours/;

// The owner's sentences must read like text for people (same test the console applies, plus no selectors/HTML).
const looksHuman = (s) => /^[A-Z“"']/.test(s) && s.length <= 200 && !/[<>{}[\]#=→]|check failed|error:|uncaught|exception|\bselector\b|\.(css|js|html|json)\b|https?:\/\/|\d+(px|ms)\b|data-pattern|add-to-cart\b(?! button)/i.test(s);

// ---------------------------------------------------------------------------------------------
test('reviewer prompt: popup is judged as an overlay (covering content is expected)', () => {
  const p = P('popup');
  assert.equal(patternMode(p), 'overlay');
  const r = reviewRubric({ pattern: p });
  assert.match(r, OVERLAY_MARK);
  assert.match(r, /close/);
  assert.match(r, /Pattern: popup/);
  assert.doesNotMatch(r, INLINE_MARK);
  const intro = reviewIntro({ pattern: p, mode: 'overlay', placement: 'an overlay dialog in global.body_end', probe: { hasClose: true, close: true, esc: false, backdrop: true, once: true, focus: true, atcFree: true }, tokens: [['--accent', '#0B5FFF']] });
  assert.match(intro, /judged as an OVERLAY \(covering the page is expected\)/);
  assert.match(intro, /Intended placement: an overlay dialog in global\.body_end/);
  assert.match(intro, /Esc closes it: NO/);
  assert.match(intro, /the close button closes it: yes/);
});

test('reviewer prompt: takeover inline = campaign block; takeover built in global.body_end = overlay', () => {
  const p = P('takeover');
  const inl = files({ 'home.hero_after': 'a.html' });
  const ovl = files({ 'global.body_end': 'a.html' });
  assert.equal(patternMode(p, inl), 'inline');
  assert.equal(patternMode(p, ovl), 'overlay');
  const r1 = reviewRubric({ pattern: p, mode: patternMode(p, inl) });
  assert.match(r1, INLINE_MARK);
  assert.match(r1, /takeover = a full-width campaign block/);
  assert.match(r1, /floating card, a modal or a box pasted over the hero is the wrong pattern/);
  assert.doesNotMatch(r1, OVERLAY_MARK);
  const r2 = reviewRubric({ pattern: p, mode: patternMode(p, ovl) });
  assert.match(r2, OVERLAY_MARK);
  const intro = reviewIntro({ pattern: p, mode: 'inline', placement: 'inline in the home page flow, in home.hero_after', probe: { esc: false }, tokens: [] });
  assert.match(intro, /judged as an INLINE element/);
  assert.doesNotMatch(intro, /Esc/); // probe facts only for overlays
});

test('reviewer prompt: inline types keep today\'s criteria plus their own type line', () => {
  for (const t of INLINE) {
    const p = P(t, t === 'catalogue_highlight' ? 'category' : 'home');
    assert.equal(patternMode(p, files({ 'global.body_end': 'a.html' })), 'inline', `${t} stays inline even in body_end`);
    const r = reviewRubric({ pattern: p });
    assert.match(r, INLINE_MARK, t);
    assert.doesNotMatch(r, OVERLAY_MARK, t);
    assert.match(r, new RegExp(`Pattern: ${t.replace('_', ' ')}`, 'i'), t);
    assert.match(r, /summary is for the shop owner/, t);
  }
});

test('overlay lint: behaviour that breaks the floor becomes a must-fix finding', () => {
  assert.deepEqual(overlayLint({ hasClose: true, close: true, esc: true, once: true, atcFree: true }), []);
  const msgs = overlayLint({ hasClose: false, esc: false, once: false, atcFree: false }).map((l) => l.msg);
  assert.deepEqual(msgs, ['no close button', 'Esc does not close it', 'it opens again after a reload', 'it opens on the product page over add-to-cart']);
});

// ---------------------------------------------------------------------------------------------
test('human messages: a builtin covering the variant is named in words (the Volt case)', () => {
  const line = coverLine({ info: { kind: 'builtin', type: 'offer_framing', slot: 'global.top', text: 'Black Friday Volt', tag: '<span class="vt-deal__ends">' }, kind: 'covered', sel: '[data-pattern="p6"]', page: 'home', shopName: 'Volt' });
  assert.equal(humanDetail('visibility', [line], { page: 'home' }), 'Volt\'s own offer bar (“Black Friday Volt”) covers this block on the home page.');
  // the technical half stays for the log and the next prompt
  assert.match(technical(line), /\[data-pattern="p6"\] is covered by <span class="vt-deal__ends"> \(builtin offer_framing in global\.top\) — Volt's own/);
  const col = coverLine({ info: { kind: 'builtin', type: 'carousel', slot: 'home.hero_after', text: 'Black Friday Volt', tag: '<button class="vt-car__next">', ix: 40, iy: 40 }, kind: 'collision', sel: '[data-pattern="p1"]', page: 'home', shopName: 'Volt' });
  assert.equal(humanDetail('visibility', [col]), 'This block overlaps Volt\'s own carousel (“Black Friday Volt”) on the home page.');
  const other = coverLine({ info: { kind: 'header', tag: '<header class="site-header">' }, kind: 'covered', sel: '[data-pattern="p1"]', page: 'category', shopName: 'Volt' });
  assert.equal(humanDetail('visibility', [other]), 'The shop\'s header covers this block on the category page.');
});

test('human messages: mobile overflow says how many px, with the text (the p6 case)', () => {
  const raw = '- text does not fit (clipped/overflowing): <div class="p6-head"> needs 344px but is 336px wide (text “Black Friday la Volt”)';
  assert.equal(humanDetail('mobile', raw), 'On a phone the text “Black Friday la Volt” is 8 px too wide for its box and gets cut off.');
  assert.equal(humanDetail('mobile', '- text does not fit (clipped/overflowing): <div class="x"> needs 400px but is 390px wide'), 'On a phone a line of text is 10 px too wide for its box and gets cut off.');
});

test('human messages: every known raw problem maps to a plain sentence without selectors or HTML', () => {
  const cases = {
    build: [
      'style.css: selector "#product-form" is not scoped (must start with html[data-variant="v-p1-popup"])',
      'claim about guarantee, award or superlative ("garant") is not backed by facts.json — remove it',
      'numbers not backed by facts.json: 5, 99 (use {{shop.*}} placeholders; write no other numbers)',
      'top.html: <form> is not allowed in a snippet', 'top.html: <script> is not allowed in a snippet (put JS in script.js)',
      'script.js: JavaScript syntax error: Unexpected token', 'no element with data-pattern="p1" in any slot snippet (the visible pattern must be wrapped in it)',
      'unknown slot "home.top" (allowed: …)', 'no slot renders on the cart page; use one of: cart.summary_after', 'variant.json is missing',
      'top.html: external URL "https://x.com/a.png" (only relative shop paths like /p/<slug> are allowed)', 'mentions competitor "acme" — use only our own wording and brand',
      'top.html: links must not carry ?variant= or &track= (the shop assigns variants itself; a forced variant in a link breaks live tracking)',
      'variant is 52000 bytes; keep it under 40000', 'top.html: unclosed <div>',
    ],
    smoke: ['product page: clicking #add-to-cart did not add to the cart: locator.click: timed out | <div class="bx-overlay"></div> intercepts pointer events', 'home page console error: Uncaught TypeError: x is null', 'cart page: HTTP 500', 'home page rendered data-variant="control" instead of "v-x" (the shop ignored the variant: check variant.json)'],
    visibility: ['[data-pattern="p1"] starts at y=1004px, below the fold (must start within the first 784px)', '[data-pattern="p1"] is too small (30x10px); it must be clearly visible', '[data-pattern="p1"] is covered by <div class="x">', '[data-pattern="p1"] is transparent (effective opacity 0.20)', 'no element [data-pattern="p1"] on the home page', '[data-pattern="p1"]: popup cannot be closed (close button not found; Esc does not close it)'],
    mobile: ['home page scrolls sideways on a 390px phone: content is 640px wide (something…)', '[data-pattern="p1"] is 640px wide, wider than the 390px phone screen', 'text overlaps other text: "Livrare" and "Retur"', 'text smaller than 11px is unreadable on a phone: "mic" (9px)', '[data-pattern="p1"] (position:fixed) covers #add-to-cart on the phone screen', '#add-to-cart is covered by <div class="t"> (part of [data-pattern="p1"]) when a phone user scrolls to it', 'product page: tapping #add-to-cart on a phone did not add to the cart: timed out'],
  };
  for (const [check, lines] of Object.entries(cases)) for (const l of lines) {
    const h = humanLine(check, l, { page: 'home' });
    assert.ok(looksHuman(h), `${check}: "${l}" -> "${h}"`);
    assert.doesNotMatch(h, /found a problem/, `${check}: no specific mapping for "${l}"`);
  }
  assert.equal(humanLine('build', cases.build[0]), 'Its styles are not limited to this variant, so they would change the rest of the shop.');
  assert.equal(humanLine('visibility', cases.visibility[0], { page: 'home' }), 'The new element starts 1004 px down the home page, below the first screen; it must be visible without scrolling.');
  assert.equal(humanLine('smoke', cases.smoke[0]), 'Add to cart stops working on the product page: something covers the button.');
});

test('human messages: design detail, score parsing, attempt error and failure_reason', () => {
  const below = designDetail({ score: 5, bar: 7, pass: false, summary: 'It floats over the hero banner. The phone layout is cramped. More text.', lint: [{ msg: 'literal colours in CSS: #fff', fix: 'x' }] });
  assert.ok(below.startsWith(`${DESIGN_WARNING_PREFIX} 5/10, needs 7.`), below);
  assert.match(below, /It floats over the hero banner\. The phone layout is cramped\. It also breaks a design rule \(literal colours in CSS\)\./);
  assert.doesNotMatch(below, /More text/);
  assert.equal(designScore(below), 5);
  const px = designDetail({ score: 8, bar: 7, pass: true, summary: 'The 8px corners and the `<button>` match. Fine.' });
  assert.equal(px, 'Design review: 8/10 (bar 7). The 8 px corners and the match. Fine.');
  assert.ok(looksHuman(px.replace(/^Design review: \d+\/10 \(bar \d+\)\. /, '')));
  assert.equal(designScore(designDetail({ score: 8, bar: 7, pass: true, summary: 'Native.' })), 8);
  assert.equal(designScore('score 6/10 (pass needs ≥7) · brand 7'), 6, 'old records still parse');
  const checks = { build: { pass: true, detail: passDetail('build', { files: 3, slots: ['global.top'] }) }, smoke: { pass: true, detail: 'ok' }, visibility: { pass: false, detail: 'Volt\'s own offer bar (“Black Friday Volt”) covers this block on the home page.' }, mobile: { pass: true, detail: 'ok' }, design: null };
  assert.equal(attemptError(checks), 'visibility check failed: Volt\'s own offer bar (“Black Friday Volt”) covers this block on the home page.');
  const fr = failureReason(checks, 3);
  assert.equal(fr, 'Volt\'s own offer bar (“Black Friday Volt”) covers this block on the home page. Gave up after 3 attempts.');
  assert.ok(looksHuman(fr.split('. ')[0]));
  assert.equal(failureReason({}, 1, 'The coding agent did not finish this attempt.'), 'The coding agent did not finish this attempt. Gave up after 1 attempt.');
  for (const k of ['build', 'smoke', 'mobile']) assert.ok(looksHuman(passDetail(k, { files: 3, slots: ['global.body_end'], w: 360, h: 120 })), k);
  assert.ok(looksHuman(passDetail('visibility', { page: 'home', overlay: true, closes: 'with its close button or Esc' })));
});

// ---------------------------------------------------------------------------------------------
const S = (n, failed, score = null, extra = {}) => ({ n, failed, score, core: !failed.some((k) => k !== 'design'), problems: [], model: 'anthropic/claude-opus-5.5', ...extra });
const OPTS = { model: 'anthropic/claude-opus-5.5', escalateModel: DEFAULT_ESCALATE_MODEL };

test('retry: improvement is judged on the failing check (pipeline stage, design score, same problem)', () => {
  assert.equal(improved(S(1, ['build']), S(2, ['design'], 5)), true, 'got further');
  assert.equal(improved(S(1, ['design'], 5), S(2, ['design'], 5)), false, 'p1-popup: 5 -> 5');
  assert.equal(improved(S(1, ['design'], 5), S(2, ['design'], 6)), true, 'score rose');
  assert.equal(improved(S(2, ['design'], 4), S(3, ['visibility'])), false, 'p6-takeover: design 4 -> visibility fail is a regression');
  assert.equal(improved(S(1, ['mobile'], null, { problems: ['text does not fit: needs 344px but is 336px'] }), S(2, ['mobile'], null, { problems: ['text does not fit: needs 350px but is 336px'] })), false, 'same problem again');
  assert.equal(improved(S(1, ['mobile'], null, { problems: ['a', 'b'] }), S(2, ['mobile'], null, { problems: ['c'] })), true, 'fewer problems');
});

test('retry: same model while improving; change approach + escalate model when a retry did not improve', () => {
  assert.deepEqual(decideNext([S(1, ['build'])], OPTS).approach, 'fix');
  assert.equal(decideNext([S(1, ['build'])], OPTS).model, OPTS.model);
  const fix = decideNext([S(1, ['build']), S(2, ['design'], 5)], OPTS);
  assert.equal(fix.approach, 'fix');
  assert.equal(fix.model, OPTS.model);
  const ch = decideNext([S(1, ['design'], 5), S(2, ['design'], 5)], OPTS);
  assert.equal(ch.approach, 'change');
  assert.equal(ch.model, 'openai/gpt-6.1-sol');
  assert.match(ch.reason, /did not improve.*design score did not rise \(5 → 5\).*switch to openai\/gpt-6\.1-sol/);
  // the escalated attempt did not improve either -> change again, back on the builder model
  const back = decideNext([S(1, ['design'], 5), S(2, ['design'], 5), S(3, ['design'], 5, { model: 'openai/gpt-6.1-sol' })], OPTS);
  assert.equal(back.approach, 'change');
  assert.equal(back.model, OPTS.model);
  // BUILDER_ESCALATE_MODEL = builder model -> never switches
  assert.equal(decideNext([S(1, ['design'], 5), S(2, ['design'], 5)], { model: 'm', escalateModel: 'm' }).model, 'm');
  const regress = decideNext([S(1, ['mobile']), S(2, ['design'], 4), S(3, ['visibility'])], OPTS);
  assert.equal(regress.approach, 'change');
});

test('retry: a 4th attempt only while the design score is rising', () => {
  assert.equal(allowExtra([S(1, ['build']), S(2, ['design'], 5), S(3, ['design'], 6)], 3), true);
  assert.equal(allowExtra([S(1, ['build']), S(2, ['design'], 5), S(3, ['design'], 5)], 3), false, 'flat');
  assert.equal(allowExtra([S(1, ['design'], 6), S(2, ['design'], 5)], 3), false, 'not at the limit');
  assert.equal(allowExtra([S(1, ['build']), S(2, ['design'], 5), S(3, ['mobile'])], 3), false, 'functional failure');
  assert.equal(allowExtra([S(1, ['design'], 4), S(2, ['design'], 5), S(3, ['design'], 6), S(4, ['design'], 7)], 3), false, 'hard cap: never a 5th');
});

test('design-only rule: best functionally passing attempt is verified with a design warning; functional failures still fail', () => {
  assert.equal(pickDesignOnly([S(1, ['mobile']), S(2, ['design'], 4), S(3, ['visibility'])]).n, 2, 'p6-takeover history -> attempt 2');
  assert.equal(pickDesignOnly([S(1, ['build']), S(2, ['design'], 5), S(3, ['design'], 5)]).n, 3, 'p1-popup history -> the later of a tie');
  assert.equal(pickDesignOnly([S(1, ['design'], 6), S(2, ['design'], 5)]).n, 1, 'highest score wins');
  assert.equal(pickDesignOnly([S(1, ['build']), S(2, ['smoke']), S(3, ['mobile'])]), null);
  assert.equal(pickDesignOnly([S(1, ['visibility', 'design'], 3)]), null, 'design plus a functional failure is not design-only');
});

test('retry text: names the previous approach and why it failed', () => {
  const a = describeApproach({ files: files({ 'global.body_end': 'p.html' }, 'html[data-variant="v-x"] .p { position: absolute; }'), box: { w: 360, h: 208, y: 569 } });
  assert.equal(a, 'an absolutely positioned element in global.body_end (360×208 px at y=569)');
  const t = changeApproachText({ prevApproach: a, why: 'Below the design bar: 4/10, needs 7. A floating popover pasted over the hero.', recipe: 'takeover in home.hero_after' });
  assert.match(t, /^Previous approach: an absolutely positioned element in global\.body_end .* It failed because Below the design bar: 4\/10, needs 7\. A floating popover pasted over the hero\. Do NOT polish that approach again: try a different layout or placement, following the recipe above \(takeover in home\.hero_after\)/);
});

// ---------------------------------------------------------------------------------------------
const VOLT_LAYOUT = {
  desktop: {
    maxZ: 2,
    slots: [{ slot: 'global.top', top: 0, bottom: 40, builtins: 1 }, { slot: 'global.header_after', top: 130, bottom: 176, builtins: 1 }, { slot: 'home.hero_after', top: 516, bottom: 1004, builtins: 1 }, { slot: 'home.grid_before', top: 1400, bottom: 1400, builtins: 0 }, { slot: 'global.body_end', top: 3000, bottom: 3000, builtins: 0 }],
    builtins: [{ type: 'offer_framing', slot: 'global.top', box: { x: 0, y: 0, w: 1280, h: 40 }, position: 'static', z: null, text: 'Black Friday Volt' }, { type: 'carousel', slot: 'home.hero_after', box: { x: 38, y: 516, w: 1204, h: 488 }, position: 'static', z: null, text: 'Black Friday Volt' }],
  },
  mobile: { slots: [], builtins: [{ type: 'offer_framing', slot: 'global.top', box: { x: 0, y: 0, w: 390, h: 58 }, position: 'static', z: null, text: 'Black Friday Volt' }] },
  builtins: [{ id: 'hero-carousel', type: 'carousel', title: 'Carusel', slots: ['home.hero_after'] }],
};

test('placement: recipes give each type a slot; takeover goes first in home.hero_after when a builtin fills it', () => {
  for (const t of Object.keys(RECIPES)) for (const pg of ['home', 'category', 'product', 'cart']) assert.ok(recipeSlots(t, pg).length, `${t} on ${pg} has a slot`);
  assert.deepEqual(recipeSlots('popup', 'home'), ['global.body_end']);
  assert.deepEqual(recipeSlots('banner', 'cart'), ['global.top', 'global.header_after']);
  const tk = recommendPlacement({ pattern: P('takeover', 'home', { id: 'p6' }), layout: VOLT_LAYOUT });
  assert.equal(tk.slot, 'home.hero_after');
  assert.equal(tk.firstInSlot, true);
  assert.match(tk.note, /order: -1/);
  const pop = recommendPlacement({ pattern: P('popup'), layout: VOLT_LAYOUT });
  assert.equal(pop.mode, 'overlay');
  assert.equal(pop.slot, 'global.body_end');
  assert.ok(pop.z >= 1000);
  // below-fold not required -> no reordering
  assert.equal(recommendPlacement({ pattern: P('takeover', 'home', { visibility: 2 }), layout: VOLT_LAYOUT }).firstInSlot, false);
  assert.equal(builtinName({ type: 'offer_framing', slot: 'global.top', text: 'Black Friday Volt' }, 'Volt'), 'Volt\'s own offer bar (“Black Friday Volt”)');
  const { text } = placementBrief({ pattern: P('takeover', 'home', { id: 'p6' }), variantId: 'v-p6-takeover', layout: VOLT_LAYOUT, shopName: 'Volt' });
  assert.match(text, /full-width campaign block/);
  assert.match(text, /never a floating card/);
  assert.match(text, /Slot to use: home\.hero_after/);
  assert.match(text, /html\[data-variant="v-p6-takeover"\] \[data-slot="home\.hero_after"\]/);
  assert.match(text, /Volt's own offer bar \(“Black Friday Volt”\): type offer_framing in global\.top; desktop y=0-40px/);
  assert.match(text, /renders AFTER Volt's own carousel/);
});

test('prompt: popup gets the overlay recipe and rule; inline types are told not to overlay; change approach section', () => {
  const facts = JSON.parse(fs.readFileSync(path.join(ROOT, 'shops/volt/facts.json'), 'utf8'));
  const pop = P('popup');
  const pb = placementBrief({ pattern: pop, variantId: 'v-p1-popup', layout: VOLT_LAYOUT, shopName: 'Volt' });
  const p1 = buildPrompt({ variantId: 'v-p1-popup', pattern: pop, facts, attempt: 1, revision: 0, placement: pb.text });
  assert.match(p1, /## Recipe for a popup/);
  assert.match(p1, /localStorage key "v-p1-popup-seen"/);
  assert.match(p1, /location\.pathname === '\/'/);
  assert.match(p1, /This is a popup: while open it may cover the home page/);
  assert.match(p1, /nested facts: .*\{\{shop\.discounts\.0\.label\}\}/);
  const ban = buildPrompt({ variantId: 'v-b', pattern: P('banner'), facts, attempt: 1, revision: 0 });
  assert.match(ban, /Do not overlay the page/);
  const retry = { approach: 'change', model: 'openai/gpt-6.1-sol', reason: 'attempt 2 did not improve on attempt 1', text: 'Previous approach: X. It failed because Y. Do NOT polish that approach again.' };
  const p3 = buildPrompt({ variantId: 'v-p1-popup', pattern: pop, facts, attempt: 3, revision: 0, previousFailure: '[design] FAIL: Below the design bar: 5/10', retry });
  assert.match(p3, /## Attempt 3: change approach/);
  assert.match(p3, /Previous approach: X\. It failed because Y\./);
  assert.doesNotMatch(p3, /fix the previous attempt/);
  assert.ok(nestedPlaceholders(facts).includes('{{shop.discounts.0.ends_label}}'));
  const ft = failureText({ build: { pass: true, detail: 'ok' }, smoke: { pass: true, detail: 'ok' }, visibility: { pass: false, detail: 'Volt\'s own offer bar covers this block on the home page.' }, mobile: { pass: true, detail: 'ok' } }, null, { visibility: '- [data-pattern="p6"] is covered by <span class="vt-deal__ends">' });
  assert.match(ft, /\[visibility\] FAIL: Volt's own offer bar covers this block on the home page\.\n- \[data-pattern="p6"\] is covered by <span class="vt-deal__ends">/);
});

test('claims: the rule and the build check follow the shop\'s facts (Volt backs discounts and warranty)', () => {
  const volt = JSON.parse(fs.readFileSync(path.join(ROOT, 'shops/volt/facts.json'), 'utf8'));
  const poteca = JSON.parse(fs.readFileSync(path.join(ROOT, 'shop/data/facts.json'), 'utf8'));
  assert.match(claimRule(volt), /The facts DO back .*discount or promo \(from discounts\).*guarantee or warranty \(from warranty_months\)/);
  assert.match(claimRule(volt), /până pe \{\{shop\.discounts\.0\.ends_label\}\}/);
  assert.doesNotMatch(claimRule(poteca), /DO back/);
  assert.match(claimRule(poteca), /discount or promo.*guarantee or warranty.*: the shop cannot back them/);
  const mk = (text) => ({ 'variant.json': JSON.stringify({ id: 'v-x', pattern_id: 'p3', title: 't', slots: { 'product.price_after': 'a.html' } }), 'a.html': `<div data-pattern="p3">${text}</div>` });
  const pat = { id: 'p3', type: 'offer_framing', page: 'product' };
  assert.equal(runBuildCheck({ files: mk('Garanție {{shop.warranty_months}} de luni'), variantId: 'v-x', pattern: pat, facts: volt }).pass, true, 'Volt: warranty is backed (the v-p3 attempt 1 failure)');
  assert.equal(runBuildCheck({ files: mk('Garanție de 2 ani'), variantId: 'v-x', pattern: pat, facts: poteca }).pass, false, 'Poteca: no warranty fact');
  assert.equal(runBuildCheck({ files: mk('Cel mai bun preț'), variantId: 'v-x', pattern: pat, facts: volt }).pass, false, 'superlatives still need awards');
});
