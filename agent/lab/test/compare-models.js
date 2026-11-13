// node agent/lab/test/compare-models.js [model ...]   (default: the three candidates)
// Runs the static lab-check scenarios (A/A, broken-vs-clean both ways, 20 personas) once per model and prints a table.
// Paid calls happen once per model; reruns are cached (latency then reads ~0, so the saved table keeps the first fresh latency).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const models = process.argv.slice(2).length ? process.argv.slice(2) : ['anthropic/claude-haiku-5.5', 'openai/gpt-6-luna', 'z-ai/glm-5.3-flash'];
const OUT = path.join(HERE, 'model-comparison.json');
const saved = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
for (const m of models) {
  let r;
  try {
    r = JSON.parse(execFileSync(process.execPath, [path.join(HERE, 'lab-check.js'), '--model', m, '--no-shop', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim().split('\n').at(-1));
  } catch (e) {
    const line = String(e.stdout || '').trim().split('\n').at(-1);
    try { r = JSON.parse(line); } catch { console.log(`${m}: failed: ${e.message.slice(0, 300)}`); continue; }
  }
  const rs = Object.values(r.results);
  const votes = rs.reduce((a, x) => a + x.persona_count + x.invalid_votes, 0);
  const valid = rs.reduce((a, x) => a + x.persona_count, 0);
  const attempts = rs.reduce((a, x) => a + x._stats.attempts, 0);
  const lats = rs.map((x) => x._stats.avg_latency_ms).filter((x) => x > 50);
  const prev = saved[m];
  saved[m] = {
    valid: `${valid}/${votes}`, first_try_valid: `${votes - (attempts - votes)}/${votes}`,
    aa: r.results['A/A (clean vs clean)'].probability,
    broken_vs_clean: r.results['A/B broken variant vs clean control'].probability,
    clean_vs_broken: r.results['A/B clean variant vs broken control'].probability,
    popup: r.results['A/B instant newsletter popup vs clean control (info)']?.probability ?? null,
    popup_picks: r.results['A/B instant newsletter popup vs clean control (info)']?.picks ?? null,
    aa_picks: r.results['A/A (clean vs clean)'].picks,
    avg_call_ms: lats.length ? Math.round(lats.reduce((a, b) => a + b, 0) / lats.length) : prev?.avg_call_ms ?? null,
    cost_usd: Math.round(rs.reduce((a, x) => a + x.cost_usd, 0) * 1e4) / 1e4,
    checks_passed: `${r.checks.filter((c) => c.ok).length}/${r.checks.length}`,
  };
}
fs.writeFileSync(OUT, JSON.stringify(saved, null, 2) + '\n');
console.log('| model | valid JSON | first try | A/A P | broken vs clean P | clean vs broken P | popup P (picks v/c/n) | avg call | cost (80 votes + summaries) | checks |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const [m, s] of Object.entries(saved)) console.log(`| ${m} | ${s.valid} | ${s.first_try_valid} | ${s.aa} | ${s.broken_vs_clean} | ${s.clean_vs_broken} | ${s.popup} (${s.popup_picks ? `${s.popup_picks.variant}/${s.popup_picks.control}/${s.popup_picks.neither}` : '-'}) | ${s.avg_call_ms ?? '?'} ms | $${s.cost_usd} | ${s.checks_passed} |`);
