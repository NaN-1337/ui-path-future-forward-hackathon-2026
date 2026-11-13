// Traffic split as whole percentages that always add up to 100. Pure functions (no DOM), shared by the go-live panel
// and the unit tests. The numbers are stored as weights in approvals.golive.split; the runner and shop normalise
// weights, so 50/30/20 works directly.

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const sum = (ids, m) => ids.reduce((s, id) => s + (Number(m[id]) || 0), 0);

/**
 * Split `total` (an integer) over `ids` in proportion to `weights`, as integers that add up to exactly `total`
 * (largest remainder; ties go to the earlier id). Zero weights everywhere means an even split.
 */
export function apportion(ids, weights, total) {
  if (!ids.length) return {};
  const w = ids.map((id) => Math.max(0, Number(weights[id]) || 0));
  const ws = w.reduce((a, b) => a + b, 0);
  const exact = ws > 0 ? w.map((x) => (x / ws) * total) : ids.map(() => total / ids.length);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k][1]]++;
  return Object.fromEntries(ids.map((id, i) => [id, out[i]]));
}

/** Everyone equal (the first arms get the spare points: 34/33/33). Locks are cleared. */
export function evenSplit(ids) {
  return apportion(ids, {}, 100);
}

/**
 * The user typed `value` for arm `id`. Locked arms keep their share; the other unlocked arms absorb the difference in
 * proportion to their shares in `base` (the values when the user started editing, so keystrokes do not drift).
 * Returns { split, value, capped } where `capped` says the typed value could not be honoured in full.
 */
export function rebalance(ids, base, locked, id, value) {
  const lockedIds = ids.filter((x) => x !== id && locked[x]);
  const lockedSum = sum(lockedIds, base);
  const others = ids.filter((x) => x !== id && !locked[x]);
  const want = clamp(Math.round(Number(value) || 0), 0, 100);
  if (!others.length) {
    // Nothing else can move: this arm is whatever the locked arms leave.
    const v = Math.max(0, 100 - lockedSum);
    return { split: { ...pick(ids, base), [id]: v }, value: v, capped: v !== want };
  }
  const v = Math.min(want, Math.max(0, 100 - lockedSum));
  const rest = 100 - lockedSum - v;
  return { split: { ...pick(ids, base), [id]: v, ...apportion(others, base, rest) }, value: v, capped: v !== want };
}

/** A new arm joins with an equal share, taken proportionally from the unlocked arms. */
export function addArm(ids, current, locked, newId) {
  const all = ids.includes(newId) ? ids : [...ids, newId];
  const base = { ...pick(all, current), [newId]: 0 };
  return rebalance(all, base, locked, newId, Math.floor(100 / all.length)).split;
}

/** An arm leaves; its share goes to the unlocked arms in proportion (to every arm if all are locked). */
export function removeArm(ids, current, locked, goneId) {
  const rest = ids.filter((x) => x !== goneId);
  if (!rest.length) return {};
  const lockedIds = rest.filter((x) => locked[x]);
  const free = rest.filter((x) => !locked[x]);
  const target = free.length ? free : rest;
  const fixed = free.length ? sum(lockedIds, current) : 0;
  return { ...pick(rest, current), ...apportion(target, current, 100 - fixed) };
}

/** Bring any map to whole percentages over `ids` adding up to 100 (proportional; even if all zero). */
export function normalize(ids, current) {
  return apportion(ids, current, 100);
}

export function isValidSplit(ids, split) {
  if (!ids.length) return false;
  const vals = ids.map((id) => split[id]);
  return vals.every((v) => Number.isInteger(v) && v >= 0 && v <= 100) && vals.reduce((a, b) => a + b, 0) === 100 && vals.some((v) => v > 0);
}

/** "Out of every 100 visitors, 50 see your current shop, 30 see A and 20 see B." */
export function splitSentence(ids, split, name) {
  const parts = ids.filter((id) => split[id] > 0).map((id) => `${split[id]} see ${name(id)}`);
  if (!parts.length) return 'Nobody would see anything. Give at least one version some traffic.';
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  return `Out of every 100 visitors, ${list}.`;
}

function pick(ids, m) {
  return Object.fromEntries(ids.map((id) => [id, Number(m[id]) || 0]));
}
