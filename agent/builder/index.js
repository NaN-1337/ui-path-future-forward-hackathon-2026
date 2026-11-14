// Builder stage: one pattern -> one flagged variant folder that passes build, smoke, visibility, mobile and
// design, or a failure record. Each attempt's failing check output (including the design reviewer's
// concrete fixes and screenshots of the previous render) is fed into the next attempt's prompt.
//
// Isolation: OpenCode runs in a scratch dir under os.tmpdir(); checks run against a private shop
// (own port, variants dir, DB, experiment file); only after all five checks pass is the candidate
// folder copied into <SHOP_VARIANTS_DIR or shop/variants>/<variantId>/. Control and other variants
// are never written.
import '../../lib/env.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJson, writeJson, now } from '../../lib/contracts.js';
import { ROOT, SHOP_URL } from '../../lib/env.js';
import { cached, isOffline, OfflineMiss } from '../../lib/cache.js';
import { runBuildCheck, readFolder, listOddEntries, competitorTokens } from './check-build.js';
import { smoke, visibility, mobile, launchBrowser, pagePaths } from './check-browser.js';
import { startShop } from './shop-server.js';
import { runOpencode, BUILDER_MODEL } from './opencode.js';
import { buildPrompt, failureText } from './prompt.js';
import { prepareDesignContext, designBrief, designReview, DESIGN_ENABLED, DESIGN_MODEL } from './design.js';
// Retries after a failed check run on BUILDER_ESCALATE_MODEL when set; otherwise on the same (top) model with the
// failure output and the design reviewer's fixes, which measured better than switching to the runner-up.
export const ESCALATE_MODEL = process.env.BUILDER_ESCALATE_MODEL || null;

export const MAX_ATTEMPTS = Number(process.env.BUILDER_MAX_ATTEMPTS || 3);
export const CACHE_VERSION = 'builder-v1';
export const CORE_CHECKS = ['build', 'smoke', 'visibility', 'mobile'];
export const CHECK_KEYS = [...CORE_CHECKS, 'design'];
export const targetVariantsDir = () => path.resolve(process.env.SHOP_VARIANTS_DIR || path.join(ROOT, 'shop/variants'));
const FIXED_VID = '00000000-0000-4000-8000-000000000000';

const writeFolder = (dir, files) => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), c);
};
const fmtCost = (c) => `$${Number(c || 0).toFixed(4)}`;
const round6 = (x) => Math.round(Number(x || 0) * 1e6) / 1e6;

/** Test hook: deliberately break an attempt's output so the retry path is exercised for real. */
function sabotage(files, kind) {
  const f = { ...files };
  let vj; try { vj = JSON.parse(f['variant.json']); } catch { return { files: f, note: 'test hook skipped (variant.json unreadable)' }; }
  if (kind === 'overlay') {
    const js = vj.js || 'script.js';
    vj.js = js;
    f[js] = `${f[js] || ''}\n;(function(){var o=document.createElement('div');o.className='bx-overlay';o.style.cssText='position:fixed;inset:0;z-index:2147483647;background:transparent';document.body.appendChild(o);})();\n`;
    f['variant.json'] = JSON.stringify(vj, null, 2);
    return { files: f, note: 'TEST HOOK: injected an invisible full-page overlay into this attempt (forced smoke failure)' };
  }
  if (kind === 'mobile-overflow') {
    // Phone-only breakage: desktop (1280px) is untouched, so build/smoke/visibility still pass.
    const css = vj.css || 'style.css';
    vj.css = css;
    f[css] = `${f[css] || ''}\n@media (max-width: 600px) { html[data-variant="${vj.id}"] [data-pattern="${vj.pattern_id}"] { min-width: 640px; white-space: nowrap; } }\n`;
    f['variant.json'] = JSON.stringify(vj, null, 2);
    return { files: f, note: 'TEST HOOK: added a phone-only CSS rule (min-width:640px; nowrap on the pattern) to this attempt (forced mobile failure)' };
  }
  return { files: f, note: `unknown test hook ${kind}` };
}

/** Atomic-ish install: stage next to the target, then swap. Only <target>/<variantId>/ is touched. */
function install(variantId, files) {
  const target = targetVariantsDir();
  fs.mkdirSync(target, { recursive: true });
  const dest = path.join(target, variantId);
  const stage = path.join(target, `.${variantId}.staging-${process.pid}`);
  const old = path.join(target, `.${variantId}.old-${process.pid}`);
  writeFolder(stage, files);
  if (fs.existsSync(dest)) fs.renameSync(dest, old);
  fs.renameSync(stage, dest);
  fs.rmSync(old, { recursive: true, force: true });
  return dest;
}

/** Control HTML of a page, stripped of per-request bits, as a styling reference for the agent. */
async function controlPageHtml(origin, page) {
  const r = await fetch(`${origin}${pagePaths()[page]}?variant=control`, { headers: { cookie: `ab_vid=${FIXED_VID}` } });
  const html = await r.text();
  const body = html.match(/<body[^>]*>[\s\S]*<\/body>/i)?.[0] || html;
  return body.replace(/<script[\s\S]*?<\/script>/gi, '').split(origin).join('').slice(0, 30000);
}

/**
 * build(runDir, { patternId, variantId, revision, feedback }, opts) -> variants/<variantId>.json contents
 * opts: { offline, log, maxAttempts, model, testHooks: { breakAttempt: n, kind: 'overlay' | 'mobile-overflow' } }
 */
export async function build(runDir, { patternId, variantId, revision = 0, feedback = [], ...rest } = {}, opts = {}) {
  opts = { ...rest, ...opts };
  const offline = isOffline(opts);
  const model = opts.model || BUILDER_MODEL;
  const maxAttempts = opts.maxAttempts || MAX_ATTEMPTS;
  const hook = opts.testHooks || (process.env.BUILDER_TEST_BREAK ? { breakAttempt: Number(process.env.BUILDER_TEST_BREAK), kind: process.env.BUILDER_TEST_BREAK_KIND || 'overlay' } : null);
  const rel = `variants/${variantId}.json`;
  const patternsDoc = readJson(runDir, 'patterns.json');
  const pattern = patternsDoc.patterns.find((p) => p.id === patternId);
  if (!pattern) throw new Error(`unknown pattern ${patternId}`);
  const facts = JSON.parse(fs.readFileSync(process.env.FACTS_FILE || path.join(ROOT, 'shop/data/facts.json'), 'utf8'));
  const base = { variant_id: variantId, pattern_id: patternId, flag: variantId, revision, revise_feedback: feedback, preview_url: null };
  const nullChecks = () => ({ build: null, smoke: null, visibility: null, mobile: null, ...(DESIGN_ENABLED && { design: null }) });
  const totalCost = (atts) => round6(atts.reduce((sum, a) => sum + Number(a.cost_usd || 0), 0));
  const save = (o) => writeJson(runDir, rel, { ...base, ...o, cost_usd: totalCost(o.attempts || []), updated_at: now() });

  if (pattern.needs_facts) {
    return save({ status: 'blocked_needs_facts', attempts: [], checks: nullChecks(), failure_reason: `Not built: ${pattern.facts_note || 'it needs facts the shop cannot back'} (only facts in the shop's facts.json may be stated).` });
  }

  const attempts = [];
  save({ status: 'building', attempts, checks: nullChecks(), failure_reason: null });

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), `builder-${variantId}-`));
  const work = path.join(scratch, 'work'); // OpenCode's whole world: variant/ + context/
  const candDir = path.join(work, 'variant');
  const servedDir = path.join(scratch, 'served'); // what the private shop serves; outside OpenCode's dir
  const ctxDir = path.join(work, 'context');
  fs.mkdirSync(servedDir, { recursive: true });
  fs.mkdirSync(ctxDir, { recursive: true });
  const existing = path.join(targetVariantsDir(), variantId);
  let files = revision > 0 && fs.existsSync(existing) ? readFolder(existing) : {};
  const hasBase = Object.keys(files).length > 0;
  const competitors = competitorTokens(patternsDoc);
  let shop = null, browser = null, final = null, dctx = null;
  let previousFailure = null, previousShots = false;
  let vertical = 'outdoor and running gear';
  if (process.env.SHOP_PACK) { try { vertical = JSON.parse(fs.readFileSync(path.resolve(ROOT, process.env.SHOP_PACK, 'shop.json'), 'utf8')).vertical || vertical; } catch {} }
  try {
    try {
      shop = await startShop({ variantsDir: servedDir, workDir: scratch });
      fs.writeFileSync(path.join(ctxDir, 'page.html'), await controlPageHtml(shop.url, pattern.page));
      browser = await launchBrowser();
      // The shop's real design language: served stylesheet + theme tokens, slot positions, control screenshots.
      dctx = await prepareDesignContext({ browser, origin: shop.url, page: pattern.page, ctxDir });
    } catch (e) {
      final = { status: 'failed', failure_reason: `Could not start the private shop/browser for checks: ${e.message.slice(0, 300)}` };
    }
    for (let n = 1; !final && n <= maxAttempts; n++) {
      const started_at = now();
      const checks = nullChecks();
      const design = designBrief({ pattern, ctx: dctx, attempt: n, previousShots });
      const prompt = buildPrompt({ variantId, pattern, facts, attempt: n, revision, feedback, previousFailure, hasBase, design, vertical, previousShots });
      const attach = ['context/control-desktop.png', 'context/control-mobile.png', ...(previousShots ? ['context/previous-closeup.png', 'context/previous-mobile.png'] : [])];
      // Escalation: after a failed check, retry with the failure fed back (on BUILDER_ESCALATE_MODEL if set; the timeline shows attempts[].model).
      const attemptModel = n > 1 && previousFailure ? ESCALATE_MODEL || model : model;
      const key = { v: CACHE_VERSION, model: attemptModel, prompt, base: files };
      // Trace for the console/judges: the exact task the coding agent got (failure output included).
      const promptRel = `variants/logs/${variantId}-r${revision}-a${n}.prompt.md`;
      fs.mkdirSync(path.join(runDir, 'variants/logs'), { recursive: true });
      fs.writeFileSync(path.join(runDir, promptRel), prompt);
      let gen, fresh = false, spent = 0;
      try {
        gen = await cached('builder', key, async () => {
          fresh = true;
          writeFolder(candDir, files);
          const r = await runOpencode({ scratch: work, prompt, model: attemptModel, attach });
          spent = Number(r.cost_usd || 0);
          const out = readFolder(candDir);
          if (!r.ok && !Object.keys(out).length) throw new Error(r.error || 'opencode produced no files');
          return { files: out, odd: listOddEntries(candDir), model: attemptModel, cost_usd: r.cost_usd, tokens: r.tokens, steps: r.steps, tools: r.tools, text: r.text, error: r.error };
        }, { offline });
      } catch (e) {
        const msg = e instanceof OfflineMiss ? `offline and no cached build for this input (${e.message})` : `coding agent failed: ${e.message}`;
        attempts.push({ n, started_at, checks, error: msg, agent_log: `opencode openrouter/${attemptModel}: ${msg}\nprompt: ${promptRel}`, cost_usd: round6(spent), model: attemptModel });
        save({ status: 'building', attempts, checks, failure_reason: null });
        if (e instanceof OfflineMiss) { final = { status: 'failed', failure_reason: msg }; break; }
        previousFailure = failureText(checks, msg);
        continue;
      }
      let produced = gen.files;
      let hookNote = '';
      if (hook && hook.breakAttempt === n) ({ files: produced, note: hookNote } = sabotage(produced, hook.kind || 'overlay'));
      writeFolder(candDir, produced);
      files = produced; // the next attempt starts from this attempt's output

      const b = runBuildCheck({ files: produced, oddEntries: gen.odd || [], variantId, pattern, facts, competitorNames: competitors });
      checks.build = { pass: b.pass, detail: b.detail };
      if (b.pass) {
        writeFolder(path.join(servedDir, variantId), produced);
        checks.smoke = await smoke({ browser, origin: shop.url, variantId }).catch((e) => ({ pass: false, detail: `smoke check crashed: ${e.message.split('\n')[0]}` }));
        const shotRel = `variants/shots/${variantId}-r${revision}-a${n}-${pattern.page}.png`;
        const v = await visibility({ browser, origin: shop.url, variantId, pattern, shotAbs: path.join(runDir, shotRel) }).catch((e) => ({ pass: false, detail: `visibility check crashed: ${e.message.split('\n')[0]}` }));
        checks.visibility = { pass: v.pass, detail: v.detail, ...(fs.existsSync(path.join(runDir, shotRel)) && { artifact: shotRel }) };
        const mShotRel = `variants/shots/${variantId}-r${revision}-a${n}-${pattern.page}-mobile.png`;
        const m = await mobile({ browser, origin: shop.url, variantId, pattern, shotAbs: path.join(runDir, mShotRel) }).catch((e) => ({ pass: false, detail: `mobile check crashed: ${e.message.split('\n')[0]}` }));
        checks.mobile = { pass: m.pass, detail: m.detail, ...(fs.existsSync(path.join(runDir, mShotRel)) && { artifact: mShotRel }) };
      }
      // Fifth check: design review (lint + vision model), only once the variant works, so money is spent on
      // reviewing working variants. Its fixes and the rendered screenshots feed the next attempt.
      let review = null;
      previousShots = false;
      if (DESIGN_ENABLED && CORE_CHECKS.every((k) => checks[k]?.pass)) {
        const prefixRel = `variants/shots/${variantId}-r${revision}-a${n}-${pattern.page}-design`;
        try {
          review = await designReview({ browser, origin: shop.url, variantId, pattern, files: produced, ctx: dctx, outPrefix: path.join(runDir, prefixRel), offline });
          checks.design = { pass: review.pass, detail: review.detail, artifact: `${prefixRel}-closeup.png` };
          for (const k of ['desktop', 'closeup', 'mobile']) fs.copyFileSync(review.shots[k], path.join(ctxDir, `previous-${k}.png`));
          previousShots = true;
        } catch (e) {
          const why = e instanceof OfflineMiss ? `offline and no cached design review for this variant (${e.message})` : `design review could not run: ${e.message.split('\n')[0].slice(0, 300)}`;
          checks.design = { pass: false, detail: why };
        }
      }
      const ok = CORE_CHECKS.every((k) => checks[k]?.pass) && (!DESIGN_ENABLED || checks.design?.pass);
      const failed = CHECK_KEYS.filter((k) => checks[k] && !checks[k].pass);
      const wrote = (gen.tools || []).filter((t) => ['write', 'edit', 'patch', 'multiedit'].includes(t.tool) && t.file).map((t) => t.file.replace(/^variant\//, ''));
      const agent_log = [
        `opencode openrouter/${gen.model} · ${fresh ? 'fresh run' : 'replayed from cache'} · ${gen.steps} steps · ${gen.tokens} tokens · ${fmtCost(gen.cost_usd)}${fresh ? '' : ' (original cost; $0 now)'}`,
        review ? `design review ${review.model || DESIGN_MODEL} · score ${review.score}/10${review.lint.length ? ` · ${review.lint.length} lint finding(s)` : ''} · ${fmtCost(review.cost_usd)}` : '',
        `edits: ${[...new Set(wrote)].join(', ') || 'none'} · files: ${Object.keys(produced).sort().join(', ')}`,
        gen.text ? `agent said: ${gen.text.replace(/\s+/g, ' ').slice(0, 300)}` : '',
        gen.error ? `agent error: ${gen.error}` : '',
        hookNote,
        `prompt: ${promptRel}`,
      ].filter(Boolean).join('\n');
      // cost_usd is what this generation cost when it ran (a cache replay costs $0 now; see agent_log).
      const attempt = { n, started_at, checks, agent_log, cost_usd: round6(Number(gen.cost_usd || 0) + Number(review?.cost_usd || 0)), model: gen.model || attemptModel };
      if (!ok) attempt.error = failed.length ? `${failed.join(' + ')} check failed: ${checks[failed[0]].detail.split('\n')[0].replace(/^- /, '').slice(0, 200)}` : 'checks did not run';
      attempts.push(attempt);
      if (ok) {
        install(variantId, produced);
        final = { status: 'verified', failure_reason: null, preview_url: `${(process.env.PUBLIC_SHOP_URL || SHOP_URL).replace(/\/+$/, '')}${pagePaths()[pattern.page] || '/'}?variant=${variantId}`, screenshots: { [pattern.page]: checks.visibility.artifact, ...(checks.mobile.artifact && { [`${pattern.page}-mobile`]: checks.mobile.artifact }), ...(checks.design?.artifact && { [`${pattern.page}-design`]: checks.design.artifact }) } };
        break;
      }
      save({ status: 'building', attempts, checks, failure_reason: null });
      previousFailure = failureText(checks);
      if (!previousShots) for (const k of ['desktop', 'closeup', 'mobile']) fs.rmSync(path.join(ctxDir, `previous-${k}.png`), { force: true });
    }
    if (!final) {
      const last = attempts.at(-1);
      final = { status: 'failed', failure_reason: `Still failing after ${attempts.length} attempt(s): ${last?.error || 'unknown error'}` };
    }
  } finally {
    await browser?.close().catch(() => {});
    await shop?.stop().catch(() => {});
    if (!process.env.BUILDER_KEEP_SCRATCH) fs.rmSync(scratch, { recursive: true, force: true });
  }
  const lastChecks = attempts.at(-1)?.checks || nullChecks();
  return save({ attempts, checks: lastChecks, ...final });
}

/** Total OpenRouter spend recorded in a variant's attempts (fresh runs and replays alike). */
export function buildCost(variant) {
  if (typeof variant.cost_usd === 'number') return variant.cost_usd;
  // Records written before cost_usd existed: parse the agent log.
  return (variant.attempts || []).reduce((s, a) => s + (typeof a.cost_usd === 'number' ? a.cost_usd : Number((a.agent_log || '').match(/\$([0-9.]+)/)?.[1] || 0)), 0);
}
