// Runs OpenCode headless in an isolated scratch directory and collects what it wrote.
// The agent can edit files only (no shell, no web, no paths outside the scratch dir);
// the caller takes only scratch/variant/* afterwards, so nothing else it does can leak.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const OPENCODE_BIN = process.env.OPENCODE_BIN || path.join(os.homedir(), '.local/bin/opencode');
// Default chosen by measurement (agent/builder/test/design-compare.js, 2026-11-13): Opus 5.5 passed the design
// review first time on 2/3 patterns and fixed the third in one retry (6 -> 8); GPT-6.1-sol was 3x cheaper but its
// retry regressed (6 -> 5 -> 7); Gemini-4-hydrogen was slowest and most expensive. Haiku output scored 4-5/10.
export const BUILDER_MODEL = process.env.BUILDER_MODEL || 'anthropic/claude-opus-5.5';

const CONFIG = {
  $schema: 'https://opencode.ai/config.json',
  autoupdate: false,
  share: 'disabled',
  permission: { edit: 'allow', read: 'allow', glob: 'allow', grep: 'allow', list: 'allow', bash: 'deny', webfetch: 'deny', websearch: 'deny', external_directory: 'deny', task: 'deny', todowrite: 'allow' },
};
export function writeOpencodeConfig(scratch) {
  const f = path.join(scratch, 'opencode.json');
  fs.writeFileSync(f, JSON.stringify(CONFIG, null, 2));
  return f;
}

/**
 * runOpencode({ scratch, prompt, model, attach, timeoutMs }) -> { ok, cost_usd, tokens, steps, tools, text, error, events }
 * Only PATH/HOME/OPENROUTER_API_KEY reach the child; other secrets stay in this process.
 */
export async function runOpencode(args) {
  // OpenCode 1.19.5 sometimes fails with "Unexpected server error" before the first model step;
  // that is infrastructure, not the variant, so retry it instead of burning a build attempt.
  let r;
  for (let i = 0; i < 3; i++) {
    r = await runOnce(args);
    if (r.ok || r.steps > 0 || r.tools.length || /timed out/.test(r.error || '')) return r;
    await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
  }
  return r;
}
function runOnce({ scratch, prompt, model = BUILDER_MODEL, attach = [], timeoutMs = Number(process.env.BUILDER_TIMEOUT_MS || 600_000) }) {
  const cfg = writeOpencodeConfig(scratch);
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, LANG: process.env.LANG || 'C.UTF-8',
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    OPENCODE_CONFIG: cfg, OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_DISABLE_LSP_DOWNLOAD: '1',
  };
  // attach: files (relative to scratch) sent with the message, e.g. control-page screenshots as images.
  const args = ['run', '--pure', '--format', 'json', '--dir', scratch, '-m', `openrouter/${model}`, prompt, ...attach.flatMap((f) => ['-f', f])];
  return new Promise((resolve) => {
    const child = spawn(OPENCODE_BIN, args, { cwd: scratch, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => { child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 3000); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: `opencode could not start: ${e.message}`, cost_usd: 0, tokens: 0, steps: 0, tools: [], text: '', events: [] }); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const r = summarize(out, scratch);
      r.ok = code === 0 && !r.error;
      if (signal) r.error = `opencode timed out after ${Math.round(timeoutMs / 1000)}s`;
      else if (code !== 0 && !r.error) r.error = `opencode exited with code ${code}: ${err.trim().split('\n').slice(-3).join(' ').slice(0, 300)}`;
      resolve(r);
    });
  });
}

/** Parse --format json events into a compact record (no reasoning blobs, paths relative to scratch). */
export function summarize(stdout, scratch) {
  const r = { cost_usd: 0, tokens: 0, steps: 0, tools: [], text: '', error: null, events: [] };
  const relp = (p) => (typeof p === 'string' ? path.relative(scratch, p) || '.' : undefined);
  for (const line of stdout.split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    const part = e.part || {};
    if (e.type === 'step_finish') { r.steps++; r.cost_usd += Number(part.cost || 0); r.tokens += Number(part.tokens?.total || 0); r.events.push({ type: 'step', cost: part.cost, tokens: part.tokens?.total }); }
    else if (e.type === 'tool_use') {
      const st = part.state || {};
      const t = { tool: part.tool, status: st.status, file: relp(st.input?.filePath || st.input?.path), error: st.status === 'error' ? String(st.error || st.output || '').slice(0, 200) : undefined };
      r.tools.push(t); r.events.push({ type: 'tool', ...t });
    } else if (e.type === 'text') { r.text = String(part.text || ''); r.events.push({ type: 'text', text: r.text.slice(0, 1000) }); }
    else if (e.type === 'error') { r.error = `opencode error: ${JSON.stringify(e.error || part).slice(0, 300)}`; r.events.push({ type: 'error', error: r.error }); }
  }
  r.cost_usd = Math.round(r.cost_usd * 1e6) / 1e6;
  return r;
}
