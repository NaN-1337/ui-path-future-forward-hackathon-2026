// Why a variant could not be built, in plain words. The builder writes check failures as machine text
// ("visibility check failed: [data-pattern="p6"] is covered by <span class="vt-deal__ends">"); the owner reads a sentence
// ("Volt's own deal bar covers it"). The raw text stays available (a title attribute, the attempt's Details), never as
// the headline. Text the builder already wrote for people passes through unchanged. Pure functions: unit-tested in Node.

// Words in a class name or id -> what a shopper would call that part of the page. First match wins, so the more
// specific words come first. Pattern types (agent/patterns) are in here too: banner, popup, carousel, benefits, proof…
const PART_WORDS = [
  [/countdown|timer/, 'countdown'],
  [/deal|offer|promo|sale|discount|black-?friday/, 'deal bar'],
  [/cookie|consent|gdpr/, 'cookie notice'],
  [/chat|whatsapp|messenger/, 'chat button'],
  [/newsletter|subscribe/, 'newsletter box'],
  [/popup|pop-up|modal|dialog|overlay|takeover/, 'pop-up'],
  [/hero|carousel|slider|slide|swiper/, 'hero banner'],
  [/announce|ribbon|banner|strip|topbar|top-bar/, 'banner'],
  [/benefit|usp|perk|trust|reassur/, 'benefits row'],
  [/review|rating|stars|testimonial|proof/, 'reviews'],
  [/badge|label|tag/, 'badge'],
  [/header|navbar|nav\b|menu|masthead/, 'header'],
  [/footer/, 'footer'],
  [/sticky|fixed|float/, 'sticky bar'],
  [/cart|basket|minicart/, 'cart box'],
];
const TITLE_WORDS = /head|title|heading|\bh[1-4]\b|name/;

/** "Still failing after 3 attempt(s): x" -> "x"; "mobile check failed: y" -> { check: 'mobile', rest: 'y' }. */
function strip(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^still failing after \d+ attempt\(?s?\)?:\s*/i, '');
  s = s.replace(/^not built:\s*/i, '');
  const m = s.match(/^(build|smoke|shopping|visibility|visible|mobile|phone|design)\s+check\s+failed:\s*/i);
  const check = m ? { shopping: 'smoke', visible: 'visibility', phone: 'mobile' }[m[1].toLowerCase()] || m[1].toLowerCase() : null;
  if (m) s = s.slice(m[0].length);
  // A list of problems ("- a\n- b"): the first one is the headline.
  const first = s.split('\n').map((l) => l.replace(/^\s*-\s*/, '').trim()).find(Boolean) || '';
  return { check, rest: first, all: s };
}

/** The class/id words of an HTML-ish tag ("<span class="vt-deal__ends">") or a CSS selector, lower case. */
function tagWords(tag) {
  const cls = (tag.match(/class\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
  const id = (tag.match(/id\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
  const sel = cls || id ? '' : tag.replace(/[<>]/g, '');
  return `${cls} ${id} ${sel}`.toLowerCase().trim();
}
/** BEM blocks first ("vt-deal__ends" -> "vt-deal"): the element is named after the component it belongs to. */
const blocks = (words) => words.split(/\s+/).map((w) => w.split('__')[0]).join(' ');

/** Is this element part of the variant itself (its own pattern id, flag or data-pattern)? */
function isOwnPart(words, ctx) {
  const ids = [ctx.patternId, ctx.variantId].filter(Boolean).map((x) => String(x).toLowerCase());
  return /data-pattern|data-variant/.test(words) || ids.some((id) => new RegExp(`(^|[^a-z0-9])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(words));
}

function coveredBy(tag, ctx) {
  const words = tagWords(tag);
  if (isOwnPart(words, ctx)) return 'Another part of the same variant sits on top of it';
  const part = (PART_WORDS.find(([re]) => re.test(blocks(words))) || PART_WORDS.find(([re]) => re.test(words)))?.[1];
  if (!part) return 'Something on the page sits on top of it';
  return ctx.shopName ? `${ctx.shopName}’s own ${part} covers it` : `The shop’s own ${part} covers it`;
}

/** Does this read like a sentence for people (the fixed builder), not a machine message? */
const looksHuman = (s) =>
  /^[A-Za-z’'"]/.test(s) && /\s/.test(s) && s.length <= 200 && !/[<>{}[\]#=→]|check failed|error:|uncaught|exception|\bselector\b|\.(css|js|html|json)\b|https?:\/\/|\d+(px|ms)\b/i.test(s);
const sentence = (s) => {
  const t = s.trim().replace(/[.\s]+$/, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const CHECK_NAMES = { build: 'build', smoke: 'shopping', visibility: 'visible', mobile: 'phone', design: 'design' };

/**
 * One failure in plain words. ctx: { shopName, patternId, variantId, patternType, check } (all optional; check is the
 * check the text came from, when the caller knows it). Returns { text, kind, raw }: text is one sentence without a full
 * stop, kind the check it is about (visibility | mobile | design | build | claim | smoke | facts | setup | other).
 */
export function plainReason(raw, ctx = {}) {
  const src = String(raw || '').trim();
  const { check: named, rest, all } = strip(src);
  const check = named || ctx.check || null;
  const r = { raw: src };
  const s = rest;
  const low = all.toLowerCase();

  // Below the design bar (verified, but the design review scored it low): "Below the design bar: score 5/10 …".
  const below = src.match(/below the design bar\b[^0-9]*(\d+(?:\.\d+)?)\s*\/\s*10/i);
  if (below) return { ...r, text: `Below the design bar (${below[1]}/10)`, kind: 'design' };

  // Needs facts the shop does not have (status blocked_needs_facts, or the builder's "Not built: …" text).
  if (ctx.status === 'blocked_needs_facts' || /^not built:|only facts in the shop|needs? (real )?facts|facts the shop cannot back|blocked_needs_facts/i.test(src)) {
    const reviews = ctx.patternType === 'proof' || /review|rating|testimonial|stars/i.test(src);
    return { ...r, text: reviews ? 'Needs real reviews — we won’t invent them' : 'Needs facts the shop doesn’t have — we won’t invent them', kind: 'facts' };
  }
  // A claim the shop's facts.json does not back.
  if (/not backed by facts|invented claim|claim .* not (in|backed)/i.test(low)) return { ...r, text: 'It made a claim the shop can’t back up', kind: 'claim' };
  // Covered by another element.
  const cov = all.match(/is covered by\s+(<[^>]*>?|\S+)/i);
  if (cov) return { ...r, text: coveredBy(cov[1], ctx), kind: 'visibility' };
  // Text that does not fit on a phone ("<div class="p6-head"> needs 344px but is 336px wide").
  if (/text does not fit|clipped|needs \d+px but is \d+px/i.test(low)) {
    const tag = (all.match(/<[^>]*>/) || [''])[0];
    return { ...r, text: TITLE_WORDS.test(tagWords(tag)) ? 'Its title is too wide on a phone' : 'Its text doesn’t fit on a phone', kind: 'mobile' };
  }
  if (/horizontal scroll|sideways|wider than the (screen|viewport)|overflows? the (screen|viewport)/i.test(low)) return { ...r, text: 'It makes the page scroll sideways on a phone', kind: 'mobile' };
  if (/too small to tap|tap target|font.*too small|too small to read/i.test(low)) return { ...r, text: 'It’s too small to use on a phone', kind: 'mobile' };
  // Design review score.
  const score = all.match(/score\s+(\d+(?:\.\d+)?)\s*\/\s*10/i);
  if (score && (check === 'design' || /design|pass needs/i.test(low))) return { ...r, text: `Didn’t meet the design bar (${score[1]}/10)`, kind: 'design' };
  // CSS that reaches outside the variant.
  if (/not scoped|unscoped|must start with html\[data-variant/i.test(low)) return { ...r, text: 'Its styles could affect the rest of the shop', kind: 'build' };
  if (/slot/i.test(low) && /not allowed|unknown|invalid/i.test(low)) return { ...r, text: 'It tried to change a part of the page it may not touch', kind: 'build' };
  // The fixed builder writes sentences for people: keep them.
  if (looksHuman(s)) return { ...r, text: sentence(s), kind: check || 'other' };
  // The shop stopped working with it switched on.
  if (/add.to.cart (failed|broke|did not|does not|no longer)|cart 0→0|cart did not/i.test(low)) return { ...r, text: 'Add to cart stopped working with it switched on', kind: 'smoke' };
  if (/console error|page ?error|uncaught|exception|did not render|status 5\d\d/i.test(low)) return { ...r, text: 'It broke the page it was on', kind: 'smoke' };
  if (/not visible|not found on|zero size|display:\s*none|hidden|off-?screen|below the fold|not on screen/i.test(low)) return { ...r, text: 'It doesn’t show up where shoppers would see it', kind: 'visibility' };
  // Not the variant's fault.
  if (/could not start the private shop|browser for checks/i.test(low)) return { ...r, text: 'Our test browser couldn’t start, so it was never checked', kind: 'setup' };
  if (/offline|no cached answer|cache miss/i.test(low)) return { ...r, text: 'Offline mode had no saved answer for it', kind: 'setup' };
  if (/timed? ?out|timeout/i.test(low)) return { ...r, text: 'The builder ran out of time', kind: 'setup' };
  if (check) return { ...r, text: `It failed the ${CHECK_NAMES[check] || check} check`, kind: check };
  return { ...r, text: src ? 'It failed an automatic check' : 'It could not be built', kind: 'other' };
}

/** Verified, but the design review scored it below the bar: shown with an amber chip, still selectable at go-live. */
export const belowDesignBar = (v) => v?.status === 'verified' && v?.checks?.design?.pass === false;

/** The context plainReason needs for one variant of a run. */
export function reasonCtx(run, vid) {
  const v = run?.variants?.[vid];
  const ph = run?.phases?.[vid];
  const pattern = (run?.patterns?.patterns || []).find((p) => p.id === (ph?.pattern_id || v?.pattern_id));
  return { shopName: run?.shop?.name || '', patternId: pattern?.id || v?.pattern_id || '', variantId: vid, patternType: pattern?.type || '', status: v?.status || '' };
}

/**
 * Why this variant cannot go live, for the go-live panel and the Variants step: the needs-facts note for a blocked idea,
 * else the builder's failure_reason, else the last attempt's error or its first failing check.
 */
export function variantReason(run, vid) {
  const ctx = reasonCtx(run, vid);
  const v = run?.variants?.[vid];
  const ph = run?.phases?.[vid];
  const pattern = (run?.patterns?.patterns || []).find((p) => p.id === ctx.patternId);
  if (ph?.phase === 'blocked' || v?.status === 'blocked_needs_facts') {
    return plainReason(v?.failure_reason || pattern?.facts_note || 'needs facts', { ...ctx, status: 'blocked_needs_facts' });
  }
  if (v?.failure_reason) return plainReason(v.failure_reason, ctx);
  const last = v?.attempts?.at(-1);
  if (last) return attemptReason(last, ctx) || plainReason('', ctx);
  return plainReason('', ctx);
}

const CHECK_ORDER = ['build', 'smoke', 'visibility', 'mobile', 'design'];
/** One attempt's failure in plain words, or null when every check passed. */
export function attemptReason(a, ctx = {}) {
  const bad = CHECK_ORDER.map((k) => [k, a?.checks?.[k]]).find(([, c]) => c && c.pass === false);
  if (a?.error) return plainReason(a.error, { ...ctx, check: bad?.[0] });
  if (bad) return plainReason(bad[1].detail || '', { ...ctx, check: bad[0] });
  return null;
}
