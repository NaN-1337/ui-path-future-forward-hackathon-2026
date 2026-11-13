// node --test agent/patterns/test/  — pure functions only, no network, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tileRects } from '../image.js';
import { toPageBox, mergeInstances, parseInstances } from '../extract.js';
import { backableClaims, factsVerdict, score, rankGroups, visibilityOf } from '../rank.js';
import { cropRect } from '../index.js';

const FACTS = { free_shipping_threshold: 350, currency: 'RON', return_days: 30, delivery_days: '2–4', payment_methods: ['Card'], contact_email: 'x@y' };

test('tiles cover the page with overlap and a cap', () => {
  assert.deepEqual(tileRects({ width: 1366, height: 900 }), [{ x: 0, y: 0, w: 1366, h: 900 }]);
  const t = tileRects({ width: 1366, height: 2800 });
  assert.deepEqual(t.map((r) => r.y), [0, 1200, 1400]);
  assert.equal(t.at(-1).y + t.at(-1).h, 2800);
  assert.equal(tileRects({ width: 1366, height: 20000 }).length, 6);
});

test('normalized boxes map to page pixels; swapped and tiny boxes handled', () => {
  const tile = { x: 0, y: 1200, w: 1366, h: 1400 };
  assert.deepEqual(toPageBox({ xmin: 0, ymin: 0, xmax: 1000, ymax: 100 }, tile), { x: 0, y: 1200, w: 1366, h: 140 });
  assert.deepEqual(toPageBox({ xmin: 1000, ymin: 100, xmax: 0, ymax: 0 }, tile), { x: 0, y: 1200, w: 1366, h: 140 });
  assert.equal(toPageBox({ xmin: 10, ymin: 10, xmax: 11, ymax: 11 }, tile), null);
});

test('same element seen in two overlapping tiles merges into the union', () => {
  // tile 0 (0-1400) sees the cut top of an element at 1300-1500; tile 1 (1200-2600) sees all of it
  const a = { type: 'carousel', bbox: { x: 0, y: 1300, w: 1000, h: 100 }, claims: ['none'], confidence: 0.9, tile: 0 };
  const b = { type: 'carousel', bbox: { x: 0, y: 1300, w: 1000, h: 200 }, claims: ['product_categories'], confidence: 0.95, tile: 1 };
  const c = { type: 'banner', bbox: { x: 0, y: 0, w: 1366, h: 40 }, claims: [], confidence: 0.9, tile: 0 };
  const m = mergeInstances([a, b, c]);
  assert.equal(m.length, 2);
  assert.deepEqual(m.find((i) => i.type === 'carousel').bbox, { x: 0, y: 1300, w: 1000, h: 200 });
});

test('parser accepts wrapper object, bare array and fenced JSON', () => {
  assert.equal(parseInstances({ json: { instances: [1] } }).instances.length, 1);
  assert.equal(parseInstances({ json: [1, 2] }).instances.length, 2);
  assert.equal(parseInstances({ content: 'here:\n```json\n[{"type":"banner"}]\n```' }).instances.length, 1);
  assert.equal(parseInstances({ content: '' }), null);
});

test('needs_facts: reviews and countdowns cannot be backed; shipping can', () => {
  const ok = backableClaims(FACTS);
  assert.equal(factsVerdict('proof', [{ claims: ['reviews_ratings'] }], ok).needs_facts, true);
  assert.equal(factsVerdict('offer_framing', [{ claims: ['countdown_deadline', 'discount_price'] }], ok).needs_facts, true);
  assert.equal(factsVerdict('banner', [{ claims: ['free_shipping', 'coupon_code'] }], ok).needs_facts, false);
  assert.equal(factsVerdict('carousel', [{ claims: [] }], ok).needs_facts, false);
  assert.equal(factsVerdict('proof', [{ claims: ['reviews_ratings'] }], backableClaims({ ...FACTS, review_count: 12 })).needs_facts, false);
  // facts.json missing: only shipping/returns/delivery/payment are backable
  const none = backableClaims(null);
  assert.ok(none.has('free_shipping') && none.has('payment_methods') && !none.has('contact_support'));
});

test('score favours common, missing, visible, cheap; we_have ranks low', () => {
  const top = score({ frequency: 1, visibility: 3, build_cost: 1, we_have: false, needs_facts: false });
  assert.equal(top, 1);
  assert.ok(score({ frequency: 1, visibility: 3, build_cost: 1, we_have: true, needs_facts: false }) < score({ frequency: 0.33, visibility: 1, build_cost: 3, we_have: false, needs_facts: false }));
  assert.equal(visibilityOf('benefits', [{ bbox: { y: 1000 } }]), 2);
  assert.equal(visibilityOf('popup', [{ bbox: { y: 3000 } }]), 3);
  const inst = (type, y, claims = ['none']) => ({ type, bbox: { x: 0, y, w: 100, h: 40 }, claims, what: '', confidence: 0.9 });
  const groups = new Map([
    ['carousel|home', [{ site: 'a', inst: inst('carousel', 100) }, { site: 'b', inst: inst('carousel', 100) }]],
    ['banner|home', [{ site: 'a', inst: inst('banner', 0, ['free_shipping']) }]],
  ]);
  const rows = rankGroups({ groups, selfFound: [{ type: 'carousel', page: 'home' }], selfPages: new Set(['home']), competitorSites: ['a', 'b'], backable: backableClaims(FACTS) });
  assert.deepEqual(rows.map((r) => [r.type, r.rank, r.we_have]), [['banner', 1, false], ['carousel', 2, true]]);
});

test('tiny crops get context, large crops get a margin', () => {
  assert.deepEqual(cropRect({ x: 100, y: 100, w: 60, h: 20 }), { x: 0, y: 50, w: 260, h: 120 });
  assert.deepEqual(cropRect({ x: 0, y: 0, w: 1366, h: 45 }), { x: -12, y: -12, w: 1390, h: 69 });
});
