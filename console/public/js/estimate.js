// Rough cost and time of a run for a given number of lab shoppers. Pure (unit-tested). Every number is an estimate:
// lab ≈ $0.0009 per shopper vote (agent/lab/README.md, cost per vote), builds on Opus ≈ $0.25–0.45 per variant,
// voting runs 8 shoppers at a time at ~5 s per answer.
export const RATES = { vote: 0.0009, buildLow: 0.25, buildHigh: 0.45, concurrency: 8, secondsPerVote: 5, typicalVariants: 4 };
export const SHOPPERS_MIN = 4;
export const SHOPPERS_MAX = 100;

/** null when n is not a whole number from 4 to 100. */
export function shoppersValue(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= SHOPPERS_MIN && n <= SHOPPERS_MAX ? n : null;
}

export function estimate(shoppers, { variants = RATES.typicalVariants } = {}) {
  const n = shoppersValue(shoppers);
  if (n == null) return null;
  const votes = n * RATES.vote; // one round of votes on one variant
  const perLow = RATES.buildLow + votes;
  const perHigh = RATES.buildHigh + votes;
  const aa = votes; // the fairness (A/A) check runs once per run
  return {
    shoppers: n,
    votes,
    perVariant: [perLow, perHigh],
    total: [variants * perLow + aa, variants * perHigh + aa],
    variants,
    voteSeconds: Math.ceil(n / RATES.concurrency) * RATES.secondsPerVote,
  };
}

export const dollars = (x) => (x < 0.1 ? `$${x.toFixed(3)}` : `$${x.toFixed(2)}`);
export const seconds = (s) => (s < 90 ? `${s} s` : `${Math.round(s / 60)} min`);
