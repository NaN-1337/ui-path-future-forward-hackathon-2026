// Plain-language messages for the shop owner. The checks produce technical problem lines (selectors, file
// names, px values); those stay in the attempt's agent_log and in the next attempt's prompt. What the owner
// sees (checks[].detail, failure_reason, attempts[].error) is built here: short sentences, no selectors, no HTML.
// Pure functions, unit-tested in agent/builder/test/unit.test.js.

export const CHECK_NAMES = { build: 'code check', smoke: 'shopping check', visibility: 'visibility check', mobile: 'phone check', design: 'design review' };
export const DESIGN_WARNING_PREFIX = 'Below the design bar:';

const SLOT_WORDS = {
  'global.top': 'at the very top of every page',
  'global.header_after': 'under the header on every page',
  'global.body_end': 'as a layer over the page',
  'home.hero_after': 'under the hero on the home page',
  'home.grid_before': 'above the product grid on the home page',
  'category.grid_before': 'above the product grid on category pages',
  'category.card_badge': 'on every product card',
  'product.price_after': 'under the price on product pages',
  'product.atc_after': 'under the add-to-cart button on product pages',
  'cart.summary_after': 'in the cart summary',
};
export const slotWords = (s) => SLOT_WORDS[s] || 'on the page';
const n = (x) => Number(x);
const quote = (s) => `“${String(s).replace(/^["“]|["”]$/g, '').trim()}”`;
const sentence = (s) => { const t = String(s).trim(); return t ? `${t[0].toUpperCase()}${t.slice(1)}${/[.!?…]$/.test(t) ? '' : '.'}` : ''; };

// [check(s) or '*', regex on the raw problem line, (match, ctx) => human sentence]
const RULES = [
  // build (agent/builder/check-build.js)
  ['build', /variant\.json is missing/, () => 'The variant’s settings file is missing'],
  ['build', /variant\.json is not valid JSON/, () => 'The variant’s settings file is broken'],
  ['build', /variant\.json ("id"|"pattern_id"|needs a non-empty "title"|has unknown keys|"slots" must)|slot "[^"]+" (must point|points to missing)|variant\.json "(css|js)" (must|points)/, () => 'The variant’s settings file is incomplete'],
  ['build', /unknown slot "([^"]+)"/, () => 'It asks for a place on the page the shop does not have'],
  ['build', /no slot renders on the (\w+) page/, (m) => `It is not placed on the ${m[1]} page it was meant for`],
  ['build', /selector .* is not scoped/, () => 'Its styles are not limited to this variant, so they would change the rest of the shop'],
  ['build', /unbalanced "\}"|unclosed "\{"/, () => 'Its stylesheet has a syntax error'],
  ['build', /JavaScript syntax error/, () => 'Its script has a syntax error'],
  ['build', /(fetch\(\)|XMLHttpRequest|WebSocket|EventSource|sendBeacon|dynamic import\(\)|eval\/new Function|document\.write) is not allowed/, () => 'Its script tries to load or run outside code, which variants may not do'],
  ['build', /external URL|@import is not allowed|external request/, () => 'It loads something from another website, which variants may not do'],
  ['build', /must not carry \?variant=/, () => 'One of its links would switch shoppers into preview mode'],
  ['build', /<(script|style|form|iframe|object|embed|link|meta|base|frame|frameset)> is not allowed/, (m) => ({ script: 'Its HTML contains a script, which belongs in the script file', style: 'Its HTML contains styles, which belong in the stylesheet', form: 'Its HTML contains a form, which variants may not use' }[m[1]] || 'Its HTML uses a tag variants may not use')],
  ['build', /inline event handler/, () => 'Its HTML wires up clicks inline instead of in the script file'],
  ['build', /another element with id="add-to-cart"/, () => 'It adds a second add-to-cart button'],
  ['build', /malformed|unclosed <|closing <\/\w+> does not match/, () => 'Its HTML is malformed'],
  ['build', /no element with data-pattern=/, () => 'The new element is not marked, so the checks cannot find it'],
  ['build', /numbers not backed by facts\.json: ([^(]+)/, (m) => `It states numbers the shop’s facts do not back (${m[1].trim()})`],
  ['build', /claim about ([^(]+?) \("([^"]*)"\) is not backed/, (m) => `It makes a claim about ${m[1].trim()} (${quote(m[2])}) that the shop’s facts do not back`],
  ['build', /mentions competitor "([^"]+)"/, () => 'It mentions a competitor by name'],
  ['build', /variant is (\d+) bytes/, (m) => `It is too large (${Math.round(n(m[1]) / 1000)} KB; the limit is 40 KB)`],
  ['build', /not referenced by variant\.json|only \.html, \.css, \.js|unexpected entry/, () => 'It contains files the shop does not use'],
  ['build', /is empty$/, () => 'One of its snippets is empty'],

  // smoke
  ['smoke', /(\w+) page: HTTP (\d+)/, (m) => `The ${m[1]} page does not load with this variant (error ${m[2]})`],
  ['smoke', /(\w+) page rendered data-variant="[^"]*" instead of/, (m) => `The shop ignored the variant on the ${m[1]} page (its settings were not accepted)`],
  ['smoke', /clicking #add-to-cart did not add to the cart.*intercepts pointer events/, () => 'Add to cart stops working on the product page: something covers the button'],
  ['smoke', /clicking #add-to-cart did not add to the cart/, () => 'Add to cart stops working on the product page'],
  ['smoke', /(\w+) page failed to load/, (m) => `The ${m[1]} page does not finish loading with this variant`],
  ['smoke', /(\w+) page (console error|uncaught exception)/, (m) => `The variant causes a script error on the ${m[1]} page`],
  ['smoke', /external request blocked/, () => 'The variant tries to load something from another website'],

  // visibility (the "covered by" and builtin collision lines carry their own human text from check-browser.js)
  ['visibility', /no element \S+ on the (\w+) page/, (m) => `The new element does not appear on the ${m[1]} page`],
  ['visibility', /is not visible \(display/, () => 'The new element is hidden'],
  ['visibility', /is transparent/, () => 'The new element is almost invisible (transparent)'],
  ['visibility', /is too small \((\d+)x(\d+)px\)/, (m) => `The new element is too small to notice (${m[1]} × ${m[2]} px)`],
  ['visibility', /off-screen horizontally/, () => 'The new element is outside the screen'],
  ['visibility', /starts at y=(\d+)px, below the fold/, (m, c) => `The new element starts ${m[1]} px down the ${c.page || ''} page, below the first screen; it must be visible without scrolling`.replace('  ', ' ')],
  ['visibility', /is covered by/, (m, c) => `Something else on the page covers the new element on the ${c.page || ''} page`.replace('  ', ' ')],
  ['visibility', /has no visible text/, () => 'The new element has no visible text'],
  ['visibility', /popup cannot be closed/, () => 'The popup cannot be closed: neither its close button nor Esc hides it'],
  ['visibility', /visibility check failed/, () => 'The page did not load in time for the visibility check'],

  // mobile
  ['mobile', /(\w+) page scrolls sideways on a (\d+)px phone: content is (\d+)px wide/, (m) => `On a phone the ${m[1]} page scrolls sideways (the content is ${m[3]} px wide on a ${m[2]} px screen)`],
  ['mobile', /is (\d+)px wide, wider than the (\d+)px phone screen/, (m) => `On a phone the new element is ${m[1]} px wide, wider than the ${m[2]} px screen`],
  ['mobile', /sticks out of the (\d+)px phone screen/, () => 'On a phone the new element sticks out of the screen'],
  ['mobile', /text does not fit \(clipped\/overflowing\): .*?needs (\d+)px but is (\d+)px wide(?:.*?text “([^”]+)”)?/, (m) => `On a phone ${m[3] ? `the text ${quote(m[3])}` : 'a line of text'} is ${n(m[1]) - n(m[2])} px too wide for its box and gets cut off`],
  ['mobile', /text runs off the (\d+)px screen: "([^"]*)"/, (m) => `On a phone the text ${quote(m[2])} runs off the screen`],
  ['mobile', /text overlaps other text: "([^"]*)" and "([^"]*)"/, (m) => `On a phone the text ${quote(m[1])} overlaps ${quote(m[2])}`],
  ['mobile', /text smaller than (\d+)px is unreadable on a phone: "([^"]*)" \(([\d.]+)px\)/, (m) => `On a phone the text ${quote(m[2])} is too small to read (${m[3]} px)`],
  ['mobile', /\(position:\w+\) covers #add-to-cart/, () => 'On a phone the new element covers the add-to-cart button'],
  ['mobile', /#add-to-cart is covered by .*\(part of /, () => 'On a phone the new element covers the add-to-cart button when you scroll to it'],
  ['mobile', /#add-to-cart is covered by/, () => 'On a phone something covers the add-to-cart button when you scroll to it'],
  ['mobile', /#add-to-cart is missing at phone width/, () => 'On a phone the add-to-cart button is missing'],
  ['mobile', /#add-to-cart no longer fits the phone screen/, () => 'On a phone the add-to-cart button no longer fits the screen'],
  ['mobile', /tapping #add-to-cart on a phone did not add to the cart/, () => 'On a phone tapping add to cart does not add the product'],
  ['mobile', /is not visible at phone width/, () => 'On a phone the new element is hidden'],
  ['mobile', /is too small at phone width \((\d+)x(\d+)px\)/, (m) => `On a phone the new element is too small to notice (${m[1]} × ${m[2]} px)`],
  ['mobile', /no element \S+ on the (\w+) page at phone width/, (m) => `On a phone the new element does not appear on the ${m[1]} page`],
  ['mobile', /(\w+) page \(phone\) (console error|uncaught exception)/, (m) => `On a phone the variant causes a script error on the ${m[1]} page`],
  ['mobile', /(\w+) page failed at phone width/, (m) => `On a phone the ${m[1]} page does not finish loading with this variant`],
  ['mobile', /external request blocked/, () => 'The variant tries to load something from another website'],

  // any check: crashes of the check itself
  ['*', /check crashed/, (m, c) => `The ${CHECK_NAMES[c.check] || 'check'} could not finish (the page did not respond in time)`],
];

/**
 * One raw problem line -> one plain sentence. A line may carry its own human text after " ⟂ " (written by the
 * check, e.g. "Volt's own offer bar covers this block"); that wins over the rules.
 */
export function humanLine(check, raw, ctx = {}) {
  const line = String(raw || '').replace(/^\s*-\s*/, '').trim();
  if (!line) return '';
  const own = line.split(' ⟂ ')[1];
  if (own) return sentence(own);
  for (const [k, re, fn] of RULES) {
    if (k !== '*' && k !== check) continue;
    const m = line.match(re);
    if (m) return sentence(fn(m, { ...ctx, check }));
  }
  return sentence(`The ${CHECK_NAMES[check] || 'check'} found a problem${ctx.page ? ` on the ${ctx.page} page` : ''}`);
}
/** Raw problem lines (strings or "- a\n- b" text) -> unique human sentences, in order. */
export function humanLines(check, raw, ctx = {}) {
  const lines = (Array.isArray(raw) ? raw : String(raw || '').split('\n')).map((l) => String(l).replace(/^\s*-\s*/, '').trim()).filter(Boolean);
  return [...new Set(lines.map((l) => humanLine(check, l, ctx)).filter(Boolean))];
}
/** Raw text for the coding agent and the agent_log: technical half, then the owner's sentence after a dash. */
export const technical = (raw) => String(raw || '').split(' ⟂ ').join(' — ');

/** The owner-facing detail of a failed check: at most 3 sentences, the first one short. */
export function humanDetail(check, raw, ctx = {}) {
  const hs = humanLines(check, raw, ctx);
  if (!hs.length) return sentence(`The ${CHECK_NAMES[check]} failed`);
  const shown = hs.slice(0, 3).join(' ');
  return hs.length > 3 ? `${shown} ${hs.length - 3} more in the build log.` : shown;
}

/** Owner-facing pass details. */
export function passDetail(check, info = {}) {
  switch (check) {
    case 'build': return `The code is valid, limited to this variant and states only facts the shop backs (${info.files} files, placed ${(info.slots || []).map(slotWords).join(' and ') || 'on the page'}).`;
    case 'smoke': return `All ${info.pages || 4} pages load with the variant, without script errors, and add to cart still works.`;
    case 'visibility': return info.overlay
      ? `The popup opens on the ${info.page} page, nothing covers it and it closes${info.closes ? ` (${info.closes})` : ''}.`
      : `Visible on the ${info.page} page${info.aboveFold ? ' without scrolling' : ''}, not covered by anything (${info.w} × ${info.h} px).`;
    case 'mobile': return `Works on a phone: no sideways scrolling, the text fits and add to cart still works (${info.w} × ${info.h} px).`;
    default: return 'Passed.';
  }
}

/** Design review detail for the owner (the reviewer's issues and CSS fixes stay in the log and the next prompt). */
/** Reviewer prose for people: no tags, units spaced ("8 px"), no CSS selectors in backticks. */
export const plain = (t) => String(t || '').replace(/<\/?[a-z][^>]*>/gi, '').replace(/`[^`]*`/g, (m) => m.slice(1, -1)).replace(/(\d)(px|ms)\b/g, '$1 $2').replace(/\s+/g, ' ').trim();

export function designDetail({ score, bar, pass, summary, lint = [] }) {
  const s = plain(summary);
  const short = s.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ');
  const rules = lint.length ? ` It also breaks ${lint.length === 1 ? 'a design rule' : `${lint.length} design rules`} (${lint.slice(0, 3).map((l) => l.msg.replace(/:.*$/, '').replace(/\s*\([^)]*\)/g, '')).join('; ')}).` : '';
  if (pass) return `Design review: ${score}/10 (bar ${bar}). ${short}`.trim();
  return `${DESIGN_WARNING_PREFIX} ${score}/10, needs ${bar}.${short ? ` ${short}` : ''}${rules}`;
}
/** The 1-10 score in a design detail (new or old format), or null. */
export function designScore(detail) {
  const m = String(detail || '').match(/(?:^score |Design review: |Below the design bar: )(\d+)(?:\/10)/);
  return m ? Number(m[1]) : null;
}

/** attempts[].error: "<check> check failed: <first human sentence>" (the console strips the prefix). */
export function attemptError(checks) {
  const k = ['build', 'smoke', 'visibility', 'mobile', 'design'].find((x) => checks[x] && !checks[x].pass);
  if (!k) return 'the checks did not run';
  const first = String(checks[k].detail || '').split(/(?<=\.)\s+/)[0];
  return `${k} check failed: ${first}`;
}
/** failure_reason of a failed variant: the human problem first, then how hard the builder tried. */
export function failureReason(checks, attempts, error = '') {
  const k = ['build', 'smoke', 'visibility', 'mobile', 'design'].find((x) => checks?.[x] && !checks[x].pass);
  const first = k ? String(checks[k].detail || '').split(/(?<=\.)\s+/)[0] : sentence(error || 'The checks did not run');
  return `${first} Gave up after ${attempts} attempt${attempts === 1 ? '' : 's'}.`;
}
