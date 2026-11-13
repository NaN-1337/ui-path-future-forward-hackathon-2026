# Contracts

Owned by the lead (orchestrator). Workstreams propose changes in their report; they never edit this folder.

Every stage reads and writes files under `runs/<run_id>/`. Validate with `lib/contracts.js` (`validate(name, obj)` / `writeJson(runDir, rel, obj)`).

| File (under runs/<run_id>/) | Schema | Writer | Readers |
| --- | --- | --- | --- |
| brief.json | brief.schema.json | console | discovery, runner |
| competitors.json | competitors.schema.json | discovery | patterns, console |
| captures/<site>/<page>.png + .json | capture.schema.json | discovery | patterns |
| patterns.json (+ patterns/evidence/*.png) | patterns.schema.json | patterns | builder, console |
| variants/<variant_id>.json (+ variants/shots/*.png) | variant.schema.json | builder | lab, runner, console |
| lab/<variant_id>.json, lab/aa.json (+ lab/votes/*.jsonl) | lab-result.schema.json | lab | runner, console |
| approvals.json | approvals.schema.json | console / scripts/approve.js | runner |
| log.jsonl | log-entry.schema.json | runner (lib/log.js) | console |

Shop-side: `shop/data/experiment.json` (experiment.schema.json), written by runner after go-live approval.
Our own shop is captured as site id `self` under `captures/self/`.

See SHOP.md for the two shop interfaces and the variant folder format.

## Stage module interface

Each stage exports `async function run(runDir, opts)` from `agent/<stage>/index.js` and has a CLI `node agent/<stage>/cli.js <run_id> [...]`.
`opts` always includes `{ offline: boolean, log(entry) }` where `log` appends to log.jsonl through the runner.
Stages never prompt the user and never write approvals.json.

| Stage | Entry | Extra opts |
| --- | --- | --- |
| discovery.discover | `discover(runDir, opts)` → competitors.json | |
| discovery.capture | `capture(runDir, opts)` → captures/ for approved sites + self | |
| patterns | `run(runDir, opts)` → patterns.json | |
| builder | `build(runDir, { patternId, variantId, revision, feedback, ...opts })` → variants/<id>.json | |
| lab | `score(runDir, { variantId, revision, kind: 'ab' }, opts)`; `aa(runDir, opts)` → lab/*.json | |
