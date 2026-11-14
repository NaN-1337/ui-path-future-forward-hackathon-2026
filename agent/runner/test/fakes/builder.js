import { build as stubBuild } from '../../../stubs/builder.js';
import { readJson, writeJson, now } from '../../../../lib/contracts.js';
export async function build(dir, args, opts) {
  const config = readJson(dir, 'test-config.json', {});
  const metrics = readJson(dir, 'runner/test-builds.json', { active: 0, max: 0 });
  metrics.active++; metrics.max = Math.max(metrics.max, metrics.active); writeJson(dir, 'runner/test-builds.json', metrics);
  const checks = { build: null, smoke: null, visibility: null };
  writeJson(dir, `variants/${args.variantId}.json`, { variant_id: args.variantId, pattern_id: args.patternId, flag: args.variantId, status: 'building', revision: args.revision, revise_feedback: args.feedback, attempts: [], checks, failure_reason: null, preview_url: null, updated_at: now() });
  if (config.crashBuild) throw new Error('simulated mid-build crash');
  if (config.slowBuild) await new Promise((resolve) => setTimeout(resolve, config.slowBuild));
  if (config.failRevise && args.revision > 0) {
    const end0 = readJson(dir, 'runner/test-builds.json'); end0.active--; writeJson(dir, 'runner/test-builds.json', end0);
    return writeJson(dir, `variants/${args.variantId}.json`, { variant_id: args.variantId, pattern_id: args.patternId, flag: args.variantId, status: 'failed', revision: args.revision, revise_feedback: args.feedback, attempts: [], checks, failure_reason: 'simulated: revise round could not be built', preview_url: null, updated_at: now() });
  }
  const result = await stubBuild(dir, args, opts);
  const end = readJson(dir, 'runner/test-builds.json'); end.active--; writeJson(dir, 'runner/test-builds.json', end);
  return result;
}
