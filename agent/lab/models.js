// Mixed persona panel: personas are spread across model families round-robin by persona index, so every first-N subset is mixed.
// PERSONA_MODELS (comma-separated) or opts.models override the list; opts.model / PERSONA_MODEL give a single-model panel
// (backward compatible with the model comparison tests).
// A model whose answers are mostly invalid JSON is dropped for the run: its personas are re-asked by the surviving models and the
// drop is recorded in lab/votes/<file>.panel.json and in result.models[] (personas 0, invalid n).
import fs from 'node:fs';
import path from 'node:path';

/** Chosen from test/panel-smoke.js (see README "Model panel"): seven families, all vision + strict JSON schema, cheap. */
export const DEFAULT_PANEL = [
  'openai/gpt-6-luna',
  'anthropic/claude-haiku-5.5',
  'google/gemini-3.1-flash-lite',
  'z-ai/glm-5.3-flash',
  'qwen/qwen3-vl-30b-a3b-instruct',
  'mistralai/mistral-small-2603',
  'meta-llama/llama-4-scout', // swapped from llama-4-maverick (most contrarian voter, loopiest browser)
];

/** Drop when at least 2 answers and at least half of a model's personas ended invalid (after the retry). */
export const MAX_INVALID_SHARE = Number(process.env.LAB_MODEL_MAX_INVALID ?? 0.5);
export const shouldDrop = ({ invalid, total }) => invalid >= 2 && total > 0 && invalid / total >= MAX_INVALID_SHARE;

export function configuredPanel(opts = {}) {
  if (opts.model) return [opts.model];
  if (opts.models?.length) return [...opts.models];
  const env = (process.env.PERSONA_MODELS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (env.length) return env;
  if (process.env.PERSONA_MODEL) return [process.env.PERSONA_MODEL];
  return [...DEFAULT_PANEL];
}

/** Round-robin by persona index (position in the fixed pool). */
export const modelForIndex = (panel, i) => panel[i % panel.length];

/** Models dropped by earlier scorings in this run (lab/votes/*.panel.json), except the file being (re)written now. */
export function droppedInRun(runDir, exceptFile) {
  const dir = path.join(runDir, 'lab/votes');
  if (!fs.existsSync(dir)) return [];
  const out = new Set();
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.panel.json') && f !== exceptFile)) {
    try { for (const d of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).dropped ?? []) out.add(d.model); } catch {}
  }
  return [...out];
}

/**
 * The panel this scoring starts with: its own saved record when it is rescored (so a replay asks exactly the same models),
 * otherwise the configured panel minus models already dropped in this run.
 */
export function readPanelRecord(runDir, panelFile) {
  const f = path.join(runDir, 'lab/votes', panelFile);
  try { return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; } catch { return null; }
}
export function startingPanel(runDir, panelFile, opts) {
  const j = readPanelRecord(runDir, panelFile);
  if (Array.isArray(j?.panel_in) && j.panel_in.length) return j.panel_in;
  const configured = configuredPanel(opts);
  const dropped = new Set(droppedInRun(runDir, panelFile));
  const left = configured.filter((m) => !dropped.has(m));
  return left.length ? left : configured;
}
