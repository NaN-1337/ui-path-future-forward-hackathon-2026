// Re-score saved lab results with the v3 verdict (verdict.js) from their saved votes: no LLM calls, no browser, no network.
//   node agent/lab/rescore.js <run_id | run dir> [...more] [--write] [--json]
// Prints old (probability, decision) vs new (confidence, effect, combined, decision, flags) per result. --write updates
// lab/*.json in place (schema-validated by writeJson); `probability`, top_reasons, browse, models and costs are kept as they are.
import '../../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson } from '../../lib/contracts.js';
import { runDir as runDirOf } from '../../lib/paths.js';
import { getShop } from '../../lib/shops.js';
import { poolShop } from './pools.js';
import { assess, thresholdsOf, RULES } from './verdict.js';

const readLines = (f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const shopName = (id) => { try { return getShop(id)?.name ?? id; } catch { return id; } };

/**
 * The shopper panel these votes came from: the votes' own panel record (lab/votes/<file>.panel.json → persona_pool).
 * Votes recorded before per-shop pools (no record, or a record without persona_pool) used the fixed Poteca pool
 * (agent/lab/personas.json), whatever the shop. A later lab/personas/pool.json does not count: it was not what these shoppers were.
 */
export function panelOf(runDir, votesFile) {
  const rec = readJson(runDir, votesFile.replace(/\.jsonl$/, '.panel.json'), null);
  return rec?.persona_pool?.shop_id ? { shop_id: rec.persona_pool.shop_id, legacy: false } : { shop_id: 'poteca', legacy: true };
}

/** One lab result (or history entry) → the same result with the v3 fields recomputed from its votes file. null if no votes file. */
export function rescoreResult(runDir, r, brief) {
  const votesFile = r.votes_file || `lab/votes/${r.kind === 'aa' ? 'aa' : r.variant_id}-r${r.revision ?? 0}.jsonl`;
  const abs = path.join(runDir, votesFile);
  if (!fs.existsSync(abs)) return null;
  const votes = readLines(abs);
  const panel = panelOf(runDir, votesFile);
  const expected = (() => { try { return poolShop(brief); } catch { return null; } })();
  const pool = { shop_id: panel.shop_id, shop_name: shopName(panel.shop_id), expected_shop_id: expected?.id ?? panel.shop_id, expected_shop_name: expected?.name };
  const fallbackModel = r.model && !String(r.model).startsWith('panel:') ? r.model : null;
  const v3 = assess({ kind: r.kind, votes, total: votes.length, browse: r.browse ?? null, fallbackModel, pool });
  const out = {
    ...r, votes_file: votesFile, decision: v3.decision, thresholds: { ...(r.thresholds ?? {}), ...thresholdsOf(RULES) }, combined_probability: v3.combined_probability,
    confidence: v3.confidence, effect_points: v3.effect_points, ...(v3.mean_ratings && { mean_ratings: v3.mean_ratings }), decision_reasons: v3.decision_reasons, flags: v3.flags,
  };
  if (r.kind === 'aa') out.aa_ok = Math.abs(v3.combined_probability - 0.5) <= 0.15 && Math.abs(v3.confidence - 0.5) <= 0.15;
  return { result: out, detail: { ...v3.detail, panel, votes_file: votesFile } };
}

/** All lab results of a run → [{ file, old, new, detail }] (history entries rescored too when their votes exist). */
export function rescoreRun(runDir) {
  const brief = readJson(runDir, 'brief.json');
  const labDir = path.join(runDir, 'lab');
  const files = fs.readdirSync(labDir).filter((f) => f.endsWith('.json')).sort((a, b) => (a === 'aa.json' ? -1 : b === 'aa.json' ? 1 : a.localeCompare(b)));
  const rows = [];
  for (const f of files) {
    const old = readJson(runDir, `lab/${f}`);
    const re = rescoreResult(runDir, old, brief);
    if (!re) { rows.push({ file: `lab/${f}`, old, new: null, detail: null }); continue; }
    if (Array.isArray(old.history)) re.result.history = old.history.map((h) => rescoreResult(runDir, { kind: old.kind, variant_id: old.variant_id, model: old.model, ...h }, brief)?.result ?? h);
    rows.push({ file: `lab/${f}`, old, new: re.result, detail: re.detail });
  }
  return { brief, rows };
}

const fmt = (x, d = 3) => (x === null || x === undefined ? '—' : Number(x).toFixed(d));
const sign = (x) => (x === null || x === undefined ? '—' : `${x > 0 ? '+' : ''}${Number(x).toFixed(2)}`);
export function table(runId, rows) {
  const lines = [`run ${runId}`];
  lines.push(`  ${'result'.padEnd(22)} ${'picks v/c/n'.padEnd(11)} ${"ratings c→v".padEnd(11)} | OLD ${'P'.padEnd(6)} ${'decision'.padEnd(8)} | NEW ${'conf'.padEnd(6)} ${'effect'.padEnd(6)} ${'decision'.padEnd(8)} flags`);
  for (const { file, old, new: n, detail } of rows) {
    const name = path.basename(file, '.json');
    if (!n) { lines.push(`  ${name.padEnd(22)} (no votes file: not rescored)`); continue; }
    const p = detail.picks;
    const mr = n.mean_ratings ? `${n.mean_ratings.control.toFixed(2)}→${n.mean_ratings.variant.toFixed(2)}` : "—";
    lines.push(`  ${name.padEnd(22)} ${`${p.variant}/${p.control}/${p.neither}`.padEnd(11)} ${mr.padEnd(11)} | OLD ${fmt(old.probability).padEnd(6)} ${String(old.decision).padEnd(8)} | NEW ${fmt(n.confidence).padEnd(6)} ${sign(n.effect_points).padEnd(6)} ${n.decision.padEnd(8)} ${n.flags.join(', ') || '—'}`);
  }
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const ids = args.filter((a) => !a.startsWith('--'));
  if (!ids.length) { console.error('usage: node agent/lab/rescore.js <run_id | run dir> [...] [--write] [--json]'); process.exit(2); }
  const all = {};
  for (const id of ids) {
    const dir = fs.existsSync(path.join(id, 'brief.json')) ? path.resolve(id) : runDirOf(id);
    const { rows } = rescoreRun(dir);
    all[path.basename(dir)] = rows.map((r) => ({ file: r.file, old: r.old && { probability: r.old.probability, decision: r.old.decision }, new: r.new && { confidence: r.new.confidence, effect_points: r.new.effect_points, mean_ratings: r.new.mean_ratings, combined_probability: r.new.combined_probability, decision: r.new.decision, flags: r.new.flags, decision_reasons: r.new.decision_reasons }, detail: r.detail && { tau: r.detail.tau, families: r.detail.families.length, panel: r.detail.panel } }));
    if (!args.includes('--json')) {
      console.log(table(path.basename(dir), rows));
      for (const r of rows.filter((x) => x.new)) console.log(`    ${path.basename(r.file, '.json')}: ${r.new.decision_reasons.join(' ')}`);
    }
    if (args.includes('--write')) for (const r of rows.filter((x) => x.new)) writeJson(dir, r.file, r.new);
    if (args.includes('--write') && !args.includes('--json')) console.log(`  wrote ${rows.filter((x) => x.new).length} result(s) in ${dir}`);
  }
  if (args.includes('--json')) console.log(JSON.stringify(all, null, 2));
}
