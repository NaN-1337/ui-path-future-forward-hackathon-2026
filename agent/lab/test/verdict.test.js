// node --test agent/lab/test/verdict.test.js — lab v3 verdict: confidence method + decision rules. Pure functions, no network.
// Vote sets are synthetic except where noted; "lumina-j35q v-p2" reproduces that run's 20 saved votes exactly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { voteScore, familyOf, panelConfidence, effectFromVotes, judge, assess, combine, familySplit, RULES } from '../verdict.js';
import { scoreVotes } from '../index.js';

const FAM7 = ['openai/gpt-6-luna', 'anthropic/claude-haiku-5.5', 'google/gemini-3.1-flash-lite', 'z-ai/glm-5.3-flash', 'qwen/qwen3-vl-30b-a3b-instruct', 'mistralai/mistral-small-2603', 'meta-llama/llama-4-scout'];
const vote = (rating_control, rating_variant, pick, model) => ({ valid: true, rating_control, rating_variant, pick, d: (rating_variant - rating_control) / 10, ...(model && { model }) });
const repeat = (n, f) => Array.from({ length: n }, (_, i) => f(i));
/** Round-robin over the 7 families, as models.js assigns personas. */
const rr = (votes) => votes.map((v, i) => ({ ...v, model: FAM7[i % FAM7.length] }));
const run = (votes, extra = {}) => assess({ kind: 'ab', votes, total: votes.length, ...extra });

// lumina-j35q lab/votes/v-p2-benefits-r0.jsonl: one model (gpt-6-luna, no model field on the votes), generic outdoor panel on a beauty shop.
const LUMINA_V2 = [...repeat(8, () => vote(1, 2, 'variant')), ...repeat(5, () => vote(1, 2, 'neither')), ...repeat(7, () => vote(1, 1, 'neither'))];

test('lumina-j35q v-p2: the old P said 0.999 promote; v3 does not promote', () => {
  const old = scoreVotes(LUMINA_V2); // v2 vote P (with the 0.1/√n floor); the run itself recorded v1's 0.999
  assert.ok(old.probability >= 0.99, `v2 P ${old.probability}`); // the QA finding, reproduced
  const r = run(LUMINA_V2, { fallbackModel: 'openai/gpt-6-luna' });
  assert.notEqual(r.decision, 'promote');
  assert.equal(r.decision, 'ask');
  assert.ok(r.flags.includes('low_relevance') && r.flags.includes('majority_no_difference'), r.flags.join(','));
  assert.equal(r.effect_points, 0.65);
  assert.deepEqual(r.mean_ratings, { control: 1, variant: 1.65 });
  // One model family: its 20 answers are one judge, so the confidence stays well short of certainty.
  assert.ok(r.confidence > 0.7 && r.confidence < 0.9, `confidence ${r.confidence}`);
  assert.equal(r.detail.families.length, 1);
  assert.match(r.decision_reasons[0], /neither page relevant/);
});

test('lumina-j35q v-p2 with a stale panel record: stale_panel is flagged first and asks', () => {
  const r = run(LUMINA_V2, { fallbackModel: 'openai/gpt-6-luna', pool: { shop_id: 'poteca', shop_name: 'Poteca', expected_shop_id: 'lumina', expected_shop_name: 'Lumina' } });
  assert.equal(r.decision, 'ask');
  assert.equal(r.flags[0], 'stale_panel');
  assert.match(r.decision_reasons[0], /built for Poteca, not for Lumina/);
});

test('same picks and gaps on a relevant panel (ratings 5→6): rules apply, majority_no_difference is a warning', () => {
  const relevant = LUMINA_V2.map((v) => ({ ...v, rating_control: v.rating_control + 4, rating_variant: v.rating_variant + 4 }));
  const r = run(relevant, { fallbackModel: 'openai/gpt-6-luna' });
  assert.ok(!r.flags.includes('low_relevance'));
  assert.ok(r.flags.includes('majority_no_difference'));
  // Approved rules: confidence ≥ 0.80, effect +0.65 ≥ 0.5, 8 > 0 picks, 40 % ≥ 25 % → promote (with the warning shown).
  assert.equal(r.decision, 'promote', r.decision_reasons.join(' '));
});

test('18 of 20 pick the variant by +3 points across 7 families → promote, high confidence', () => {
  const votes = rr([...repeat(18, () => vote(5, 8, 'variant')), ...repeat(2, () => vote(5, 5, 'neither'))]);
  const r = run(votes);
  assert.equal(r.detail.families.length, 7);
  assert.ok(r.confidence >= 0.98, `confidence ${r.confidence}`);
  assert.equal(r.effect_points, 2.7);
  assert.equal(r.decision, 'promote');
  assert.deepEqual(r.flags, []);
  assert.equal(r.decision_reasons.length, 3);
  assert.match(r.decision_reasons[2], /18 of 20 shoppers picked it/);
});

test('one family cannot be as sure as seven agreeing families', () => {
  const unanimous = repeat(20, () => vote(5, 8, 'variant'));
  const one = panelConfidence(unanimous, { fallbackModel: 'openai/gpt-6-luna' }).confidence;
  const seven = panelConfidence(rr(unanimous)).confidence;
  assert.ok(one >= 0.9 && one <= 0.975, `one family ${one}`);
  assert.ok(seven >= 0.99, `seven families ${seven}`);
});

test('identical pages: confidence exactly 0.5; A/A asks; an A/B that changes nothing revises', () => {
  const same = rr(repeat(20, (i) => vote(3 + (i % 4), 3 + (i % 4), 'neither')));
  const aa = assess({ kind: 'aa', votes: same, total: 20 });
  assert.equal(aa.confidence, 0.5);
  assert.equal(aa.decision, 'ask');
  assert.deepEqual(aa.flags, []);
  const ab = run(same);
  assert.equal(ab.confidence, 0.5);
  assert.equal(ab.decision, 'revise'); // the runner turns it into 'ask' once the revise budget is spent
  assert.deepEqual(ab.flags, ['majority_no_difference', 'small_effect']);
});

test('A/A with one dissenting vote across 7 families stays near 0.5 (browse-check-3000 pattern)', () => {
  const votes = rr([...repeat(19, () => vote(4, 4, 'neither')), vote(4, 3, 'control')]);
  const c = panelConfidence(votes).confidence;
  assert.ok(Math.abs(c - 0.5) <= 0.15, `confidence ${c}`);
});

test('families disagreeing on direction are flagged and not promoted', () => {
  // 4 families like it (+2), 3 prefer the current shop (−2): round-robin, so whole families split.
  const votes = repeat(21, (i) => ((i % 7) < 4 ? vote(5, 7, 'variant', FAM7[i % 7]) : vote(7, 5, 'control', FAM7[i % 7])));
  const r = run(votes);
  assert.ok(r.flags.includes('families_disagree'), r.flags.join(','));
  assert.deepEqual(r.detail.family_split.for.length, 4);
  assert.deepEqual(r.detail.family_split.against.length, 3);
  assert.ok(r.confidence > 0.3 && r.confidence < 0.8, `confidence ${r.confidence}`);
  assert.notEqual(r.decision, 'promote');
});

test('one contrarian family out of seven is not "families disagree"', () => {
  const s = familySplit([0.8, 0.7, 0.9, 0.6, 0.75, 0.8, -0.9].map((mean, i) => ({ family: `f${i}`, n: 3, mean })));
  assert.equal(s.disagree, false);
  assert.equal(familySplit([{ family: 'a', n: 3, mean: 0.6 }, { family: 'b', n: 3, mean: -0.6 }]).disagree, true);
});

test('picks count, not only ratings: same rating gaps, different picks → different confidence', () => {
  const picked = repeat(20, (i) => vote(5, 6, i < 14 ? 'variant' : 'neither'));
  const unpicked = repeat(20, () => vote(5, 6, 'neither'));
  const a = panelConfidence(rr(picked)).confidence, b = panelConfidence(rr(unpicked)).confidence;
  assert.ok(a > b, `${a} vs ${b}`);
});

test('promote needs all four: each missing condition revises with its own reason', () => {
  const base = { kind: 'ab', picks: { variant: 12, control: 2, neither: 6 }, valid: 20, total: 20, effect_points: 1.2, mean_ratings: { control: 5, variant: 6.2 }, confidence: 0.9, combined: 0.9 };
  assert.equal(judge(base).decision, 'promote');
  const cases = [
    [{ combined: 0.75 }, /confidence 0\.75 is below 0\.80/],
    [{ effect_points: 0.4 }, /at least \+0\.5 is needed/],
    [{ picks: { variant: 4, control: 6, neither: 10 } }, /needs more picks than your shop/],
    [{ picks: { variant: 4, control: 1, neither: 15 } }, /only 4 of 20 shoppers picked the variant \(20%/],
  ];
  for (const [patch, re] of cases) {
    const j = judge({ ...base, ...patch });
    assert.equal(j.decision, 'revise', JSON.stringify(patch));
    assert.ok(j.decision_reasons.some((s) => re.test(s)), `${JSON.stringify(patch)}: ${j.decision_reasons.join(' | ')}`);
  }
});

test('drop: confidence ≤ 0.20, or a clear loss on effect with more control picks', () => {
  const base = { kind: 'ab', valid: 20, total: 20, mean_ratings: { control: 6, variant: 5 } };
  const a = judge({ ...base, picks: { variant: 2, control: 12, neither: 6 }, effect_points: -0.3, confidence: 0.15, combined: 0.15 });
  assert.equal(a.decision, 'drop');
  assert.match(a.decision_reasons[0], /at most 0\.20/);
  const b = judge({ ...base, picks: { variant: 3, control: 9, neither: 8 }, effect_points: -0.8, confidence: 0.3, combined: 0.3 });
  assert.equal(b.decision, 'drop');
  assert.match(b.decision_reasons[0], /lower on average, and 9 shoppers picked your shop against 3/);
  // A loss on ratings without more control picks is not enough to drop.
  const c = judge({ ...base, picks: { variant: 6, control: 5, neither: 9 }, effect_points: -0.8, confidence: 0.3, combined: 0.3 });
  assert.equal(c.decision, 'revise');
});

test('ask: fewer than half the votes valid, neither page relevant', () => {
  const few = judge({ kind: 'ab', picks: { variant: 8, control: 0, neither: 1 }, valid: 9, total: 20, effect_points: 2, mean_ratings: { control: 4, variant: 6 }, confidence: 0.95, combined: 0.95 });
  assert.equal(few.decision, 'ask');
  assert.ok(few.flags.includes('few_valid_votes'));
  const low = judge({ kind: 'ab', picks: { variant: 18, control: 0, neither: 2 }, valid: 20, total: 20, effect_points: 1, mean_ratings: { control: 1.5, variant: 2.5 }, confidence: 0.95, combined: 0.95 });
  assert.equal(low.decision, 'ask');
  assert.deepEqual(low.flags, ['low_relevance']);
});

test('deterministic and order-free', () => {
  const votes = rr([...repeat(11, () => vote(4, 6, 'variant')), ...repeat(5, () => vote(5, 4, 'control')), ...repeat(4, () => vote(5, 5, 'neither'))]);
  const a = run(votes), b = run(votes), c = run([...votes].reverse());
  assert.deepEqual(a, b);
  assert.equal(a.confidence, c.confidence);
  assert.equal(a.decision, c.decision);
});

test('browsing pools with the vote confidence, not the old vote P', () => {
  const browse = { probability: 0.02, valid: 12, arms: { control: { sessions: 6, add_to_cart: 4 }, variant: { sessions: 6, add_to_cart: 0 } } };
  const votes = rr(repeat(20, () => vote(5, 8, 'variant')));
  const r = run(votes, { browse });
  const { combined, weight } = combine(r.confidence, 20, browse);
  assert.equal(r.combined_probability, combined);
  assert.ok(weight > 0.3 && r.combined_probability < RULES.promote, `w ${weight} combined ${r.combined_probability}`);
  assert.notEqual(r.decision, 'promote'); // behaviour vetoes promotion
  // A stored browse summary without `valid` (as written to lab results) still weighs in.
  const stored = { probability: 0.02, arms: browse.arms };
  assert.equal(combine(r.confidence, 20, stored).weight, weight);
});

test('score scale and families', () => {
  assert.equal(voteScore(vote(5, 8, 'variant')), 1);
  assert.equal(voteScore(vote(1, 2, 'variant')), 0.75);
  assert.equal(voteScore(vote(1, 2, 'neither')), 0.25);
  assert.equal(voteScore(vote(3, 3, 'neither')), 0);
  assert.equal(voteScore(vote(7, 5, 'control')), -1);
  assert.equal(familyOf('meta-llama/llama-4-scout'), 'meta-llama');
  assert.deepEqual(effectFromVotes([vote(2, 4, 'variant'), { valid: false }]), { effect_points: 2, mean_ratings: { control: 2, variant: 4 } });
});
