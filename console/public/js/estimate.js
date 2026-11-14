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

// Captures and the patterns step: every captured page is cut into up to 6 tiles and each tile is one vision call
// (agent/patterns/README.md), ≈ $0.0005–0.0015 per tile → ≈ $0.003–0.009 per page. Capture takes ≈ 6 s per page,
// three shops at a time. More pages per shop = more vision cost and a longer capture step.
export const CAPTURE_RATES = { visionLow: 0.003, visionHigh: 0.009, secondsPerPage: 6, concurrency: 3 };
export const CAPTURE_PAGES = ['home', 'category', 'product', 'cart'];
export const COMPETITORS_MIN = 1;
export const COMPETITORS_MAX = 10;

/** null when n is not a whole number from 1 to 10. */
export function competitorsValue(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= COMPETITORS_MIN && n <= COMPETITORS_MAX ? n : null;
}
/** Pages per shop for the chosen page types and counts (category / product 1–3 each). */
export function pagesPerShop(pages = CAPTURE_PAGES, { category = 1, product = 1 } = {}) {
  return CAPTURE_PAGES.filter((p) => pages.includes(p)).reduce((s, p) => s + (p === 'category' ? category : p === 'product' ? product : 1), 0);
}
/** Cost and time of capturing + reading the pages of `competitors` shops plus your own. null on invalid input. */
export function captureEstimate({ competitors = 5, pages = CAPTURE_PAGES, category = 1, product = 1 } = {}) {
  const n = competitorsValue(competitors);
  const per = pagesPerShop(pages, { category, product });
  if (n == null || !per) return null;
  const shops = n + 1; // + your shop
  const total = shops * per;
  return {
    shops,
    perShop: per,
    pages: total,
    vision: [total * CAPTURE_RATES.visionLow, total * CAPTURE_RATES.visionHigh],
    seconds: Math.ceil(shops / CAPTURE_RATES.concurrency) * per * CAPTURE_RATES.secondsPerPage,
    baseline: pagesPerShop() * (5 + 1),
  };
}
