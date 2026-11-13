# Runner implementation handoff

All edits are under `agent/runner/`. No git mutation, install, paid stage call, deployed server, or real experiment-file write was performed. Tests use temp run directories and experiment files. Stub/offline stages skip network polling unless a test injects fetch.

## Files changed

- `index.js`: file-driven resume; capture checkpoints; stable decision keys; blocked-site handling; needs-facts guard; two workers; revision feedback and retry timeline; A/A warnings; approval enforcement; go-live overrides/splits and experiment validation; results polling and pause timeline.
- `run.js`: watch polling every two seconds, lock across the watch lifecycle, exit codes, signal cleanup.
- `lock.js`: exclusive lock publication with complete JSON, live/stale PID detection and release.
- `test/index.js`, `test/runner.test.js`: documented directory test invocation and twelve behavioral tests.
- `test/fakes/{discovery,patterns,builder,lab}.js`: isolated configurable stages, interrupted-build and partial-lab simulation.
- `test/manual-kill.js`: reproducible actual SIGKILL exercise, validator invocation and final timeline.
- `test-output.txt`, `fake-e2e-output.txt`, `kill-test-output.txt`, this report: verification evidence.

## Behavior and integration assumptions

State lives in contract artifacts plus `runner/capture.json`, `runner/live.json` and stable `data.event_key` log keys. These runner-private checkpoint files are written through `writeJson`; no shared schema applies. Logs reconcile completed output files before progressing, including a lab result persisted just before a crash. Invalid partial lab output is removed before the stage is called again, since stages may read the prior result. A building variant is rebuilt at its persisted revision with persisted feedback. Builder owns its bounded internal retry loop; runner reports individual failed attempts from the returned attempts array. Failed terminal builds stay terminal.

An unavailable site means none of its four capture files has status `ok`. Partial sites with at least one usable page count; reference sites do not count toward the minimum two competitors. Blocked/failed sites are logged and `usableSiteIds` is supplied to patterns as an optional opts field. The real patterns stage must ignore failed/missing captures (and can use that field); its integration was not tested because it is under parallel development and can spend credits.

If fewer than two competitors remain, runner returns `waiting: competitors` using the existing first approval gate. The console/user edits competitors.json to replace unavailable sites, then writes a fresh competitors approval (new timestamp and intended items). Runner sees the changed approved list and recaptures it. It never writes approvals.json or silently approves replacements. No fifth approval or schema change is needed. Do this before patterns are generated; changing upstream inputs after downstream approvals is not an automatic invalidation/rebuild feature.

Go-live interpretation: explicit `golive.items` is the user's authoritative selection, including a deliberate selection against a lab recommendation. `overrides.promote` adds an arm and `overrides.drop` removes it. Every non-control arm must still be selected at the patterns gate, not need facts, and have a verified build. A supplied split cannot reintroduce excluded/unapproved arms; weights must be finite, nonnegative and have positive total. Arbitrary positive weight totals are allowed, matching shop weighted assignment. `control` is allowed in the split. Winner must be exactly one experiment arm, and its approval must be true.

Live results are polled at most every 30 seconds with a 1.5 second timeout; timestamps and arm ordering do not generate updates. Transient shop failures do not stop the runner. Paused arm/experiment snapshots produce kill-switch timeline entries. Winner approval ends the experiment. No production API/network behavior was verified; fetch was injected for results tests.

CLI exit codes: 0 waiting/done; 1 error/rejected; 2 invalid usage; 130 SIGINT; 143 SIGTERM. SIGTERM releases the lock and exits; SIGKILL leaves it for stale-PID recovery. Locking assumes a local filesystem supporting atomic hard links, same-host PIDs and no PID reuse during recovery. SIGTERM cleanup of subprocesses spawned internally by real stage implementations remains those implementations' responsibility. Power-loss durability and torn log writes were not tested.

## Proposed shared changes / open questions

No JSON schema changes are required. Please document runner-private checkpoints, `data.event_key`, `data.low_confidence`, and the revised-competitors workflow in the shared README/console UX. Please confirm the authoritative-items interpretation of go-live selection; it preserves current `scripts/fake-e2e.js` behavior. If explicit overrides should instead be mandatory for every dropped/asked arm, the CLI/console and fake e2e need to supply those overrides together.

No change to `scripts/fake-e2e.js` is necessary. Suggested future coverage: use STAGES_DIR fakes to exercise a dropped arm overridden to promote, blocked-site replacement, and crash recovery. Real modules, real shop telemetry, multi-process stale-lock contention under adversarial scheduling, and real browser behavior remain integration work for the lead.

## Commands and output

Initial test development found and fixed a Node 22 directory-entry issue, an invalid fake's use of schema-validating writeJson to simulate torn data, and recovery when the lab stub read an incomplete prior result. Final outputs follow verbatim.

### `node --test agent/runner/test/`

```text
TAP version 13
# Subtest: four gates, revise promotes, drops, no duplicate decisions
ok 1 - four gates, revise promotes, drops, no duplicate decisions
  ---
  duration_ms: 75.785378
  type: 'test'
  ...
# Subtest: crash mid-build and mid-lab recover from files
ok 2 - crash mid-build and mid-lab recover from files
  ---
  duration_ms: 9.475151
  type: 'test'
  ...
# Subtest: blocked sites skipped with two remaining; insufficient sites need fresh list approval
ok 3 - blocked sites skipped with two remaining; insufficient sites need fresh list approval
  ---
  duration_ms: 10.528383
  type: 'test'
  ...
# Subtest: revise exhausts budget and asks; biased AA marks decisions low confidence
ok 4 - revise exhausts budget and asks; biased AA marks decisions low confidence
  ---
  duration_ms: 5.145058
  type: 'test'
  ...
# Subtest: needs_facts is flagged without invoking builder
ok 5 - needs_facts is flagged without invoking builder
  ---
  duration_ms: 4.41447
  type: 'test'
  ...
# Subtest: all rejected approvals stop and remain deduplicated, including winner
ok 6 - all rejected approvals stop and remain deduplicated, including winner
  ---
  duration_ms: 18.059726
  type: 'test'
  ...
# Subtest: go-live honors overrides and split, rejects unapproved split arms
ok 7 - go-live honors overrides and split, rejects unapproved split arms
  ---
  duration_ms: 9.349362
  type: 'test'
  ...
# Subtest: live polling throttles, ignores timestamps, tolerates outages and logs pauses
ok 8 - live polling throttles, ignores timestamps, tolerates outages and logs pauses
  ---
  duration_ms: 7.997852
  type: 'test'
  ...
# Subtest: lock rejects a live owner and reclaims a stale pid
ok 9 - lock rejects a live owner and reclaims a stale pid
  ---
  duration_ms: 1.363968
  type: 'test'
  ...
# Subtest: build concurrency is bounded at two
ok 10 - build concurrency is bounded at two
  ---
  duration_ms: 97.516928
  type: 'test'
  ...
# Subtest: watch polls new approvals and SIGTERM releases its lock
ok 11 - watch polls new approvals and SIGTERM releases its lock
  ---
  duration_ms: 2317.668756
  type: 'test'
  ...
# Subtest: result persisted before crash is logged before a resumed revision
ok 12 - result persisted before crash is logged before a resumed revision
  ---
  duration_ms: 14.576703
  type: 'test'
  ...
1..12
# tests 12
# suites 0
# pass 12
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 2820.82212
```

### `node scripts/fake-e2e.js`

```text
61/61 valid
start     start                 Run started for http://localhost:3000.
discovery proposed_competitors  Found 3 candidate shops for you to review.
approval  wait_approval         Waiting for you to approve the competitor list.
capture   captured              We can compare 3 competitor shops and skip 0 unavailable sites.
patterns  ranked_gaps           Ranked 4 possible improvements for your shop.
approval  wait_approval         Waiting for you to choose the patterns to build.
lab       aa_check              The identical-page test is near an even split, as expected.
build     build                v-p1-banner Building Free shipping threshold bar so shoppers can compare it with your current shop.
build     build                v-p2-benefits Building Benefit icons under price so shoppers can compare it with your current shop.
build     retry_build          v-p1-banner Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p1-banner Free shipping threshold bar passed its build, shopping and visibility checks.
build     retry_build          v-p2-benefits Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p2-benefits Benefit icons under price passed its build, shopping and visibility checks.
lab       promote              v-p1-banner Shoppers preferred this variant, so we recommend including it in the live test.
lab       revise               v-p2-benefits The result is unclear, so we will improve this variant using shopper feedback.
revise    revise               v-p2-benefits We will revise Benefit icons under price using shoppers' objections before testing it again.
build     build                v-p2-benefits Building Benefit icons under price so shoppers can compare it with your current shop.
build     build                v-p4-offer-framing Building Distance to free shipping in cart so shoppers can compare it with your current shop.
build     retry_build          v-p2-benefits Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p2-benefits Benefit icons under price passed its build, shopping and visibility checks.
build     retry_build          v-p4-offer-framing Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p4-offer-framing Distance to free shipping in cart passed its build, shopping and visibility checks.
lab       promote              v-p2-benefits Shoppers preferred this variant, so we recommend including it in the live test.
lab       revise               v-p4-offer-framing The result is unclear, so we will improve this variant using shopper feedback.
revise    revise               v-p4-offer-framing We will revise Distance to free shipping in cart using shoppers' objections before testing it again.
build     build                v-p4-offer-framing Building Distance to free shipping in cart so shoppers can compare it with your current shop.
build     retry_build          v-p4-offer-framing Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p4-offer-framing Distance to free shipping in cart passed its build, shopping and visibility checks.
lab       promote              v-p4-offer-framing Shoppers preferred this variant, so we recommend including it in the live test.
approval  wait_approval         Lab testing is complete; approve the variants and traffic split to go live.
golive    live                  Your approved traffic split is active for 4 arms.
approval  wait_approval         The live test is running; choose a winner when you are ready.
winner    winner                You chose control as the winner, so the live test has ended.
done      done                  Your experiment is complete.
FAKE E2E OK: fake-mwfer46w (34 log entries) in /tmp/fake-e2e-aVLHoj
```

### `node agent/runner/test/manual-kill.js`

This spawns the runner with `--watch`, sends actual SIGKILL while a slowed fake has written `status: building`, waits for process death, restarts it, applies test-user approvals, then invokes `RUNS_DIR=<temp>/runs node scripts/validate-run.js kill-demo`. It validates uniqueness of all decision keys, a repeated completed-run restart, the ended experiment, and lock release.

```text
Killed runner with SIGKILL while variant status=building.
{"state":"waiting","waiting":"golive"}
{"state":"waiting","waiting":"winner"}
{"state":"done"}
52/52 valid
No duplicate decisions after restart; experiment ended; lock released.
start     start                                   Run started for http://127.0.0.1:4999.
discovery proposed_competitors                    Found 3 candidate shops for you to review.
approval  wait_approval                           Waiting for you to approve the competitor list.
capture   captured                                We can compare 3 competitor shops and skip 0 unavailable sites.
patterns  ranked_gaps                             Ranked 4 possible improvements for your shop.
approval  wait_approval                           Waiting for you to choose the patterns to build.
lab       aa_check                                The identical-page test is near an even split, as expected.
build     build                v-p1-banner        Building Free shipping threshold bar so shoppers can compare it with your current shop.
build     build                v-p2-benefits      Building Benefit icons under price so shoppers can compare it with your current shop.
build     resume_build         v-p1-banner        The previous build was interrupted, so we are rebuilding it safely.
build     resume_build         v-p2-benefits      The previous build was interrupted, so we are rebuilding it safely.
build     retry_build          v-p1-banner        Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p1-banner        Free shipping threshold bar passed its build, shopping and visibility checks.
build     retry_build          v-p2-benefits      Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p2-benefits      Benefit icons under price passed its build, shopping and visibility checks.
lab       promote              v-p1-banner        Shoppers preferred this variant, so we recommend including it in the live test.
lab       revise               v-p2-benefits      The result is unclear, so we will improve this variant using shopper feedback.
revise    revise               v-p2-benefits      We will revise Benefit icons under price using shoppers' objections before testing it again.
build     build                v-p2-benefits      Building Benefit icons under price so shoppers can compare it with your current shop.
build     retry_build          v-p2-benefits      Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p2-benefits      Benefit icons under price passed its build, shopping and visibility checks.
lab       promote              v-p2-benefits      Shoppers preferred this variant, so we recommend including it in the live test.
approval  wait_approval                           Lab testing is complete; approve the variants and traffic split to go live.
golive    live                                    Your approved traffic split is active for 3 arms.
approval  wait_approval                           The live test is running; choose a winner when you are ready.
winner    winner                                  You chose control as the winner, so the live test has ended.
done      done                                    Your experiment is complete.
KILL TEST OK: /tmp/runner-kill-OCQVsO
```
