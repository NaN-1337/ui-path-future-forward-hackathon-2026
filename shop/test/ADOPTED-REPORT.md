# Adopted shop builtins

Implemented in the shared checkout, editing only shop/. No installs, commits, git mutations, or deployed-port use.

Files:
- shop/variants.js: per-request builtin/adopted discovery; adoption metadata validation; skip/warn on incomplete folders; timestamp ordering; CSS scope removal; adopted ids excluded from variant registry; shared popup filtering.
- shop/server.js: one builtin/variant snapshot per page request, adopted ids in healthz.
- shop/views.js: Poteca builtin slots and CSS/JS, preserving empty-builtin output.
- shop/pack-views.js: reuse shared popup filtering.
- shop/test/adopted.js: isolated browser regression test for Poteca and a fixture pack.
- shop/test/ADOPTED-REPORT.md: this report.

Assumptions and limits:
- Runner owns copying/removing adopted folders and approvals; this change only consumes them.
- Adopted folders retain their original id and pattern_id, add a nonempty pattern_type and parseable adopted_from.at. Invalid/disabled copies do not count as adopted and therefore do not suppress the original arm.
- Pack builtins precede adopted builtins, sorted by timestamp ascending, then id for ties. If a pack builtin and adopted folder share an id, the adopted copy replaces it at the adopted position.
- ADOPTED_DIR overrides both layouts; otherwise the engine resolves pack/runtime/adopted or shop/data/adopted. Browser adoption tests use the override so they cannot modify permanent baseline data.
- CSS rewriting handles the documented html[data-variant="id"] prefix, plus single quotes, unquoted ids and whitespace. It does not transform arbitrary JavaScript that explicitly inspects the selected arm.
- Tests use ports 4493, 4495, 4496, and 4500–4509 and stop their servers in finally blocks. No LLM/network scraping calls were needed.
- No live deployment was changed or verified. The fake end-to-end test verifies runner integration using stubs; it chooses control, so winner-copy behavior itself remains runner-owned and outside this test.

## Commands and output

Before editing, with absent shop/builtins and shop/data/adopted:

```text
$ node shop/test/poteca-check.js --baseline
(node:187130) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
PASS product → cart → checkout; visitor c5344dc5-1aad-4ab3-94b4-0a2e3391f4d4 assigned v-sample-banner; results add_to_cart ≥ 1
PASS 40 fresh contexts split: {"v-sample-banner":26,"control":14}
PASS forced previews: visible sample + filled facts; no assignment cookies or live events, including add-to-cart
PASS dashboard table and QR render
PASS 8 control screenshots (1366px desktop / 390px mobile), no horizontal overflow
Saved 8 Poteca baseline screenshots
```

After editing (all commands exited 0):

```text
$ node shop/test/adopted.js
PASS Poteca port=4495: hot adoption/revert, fresh/control/other arms, computed CSS + JS, timestamp order, adopted-arm exclusion + cookie fallback, health, half-copy warnings
PASS pack port=4496: hot adoption/revert, fresh/control/other arms, computed CSS + JS, timestamp order, adopted-arm exclusion + cookie fallback, health, half-copy warnings

$ node shop/test/poteca-check.js
(node:190111) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
PASS product → cart → checkout; visitor b5776361-08c6-4ef2-8028-6c41de0be136 assigned control; results add_to_cart ≥ 1
PASS 40 fresh contexts split: {"v-sample-banner":21,"control":19}
PASS forced previews: visible sample + filled facts; no assignment cookies or live events, including add-to-cart
PASS dashboard table and QR render
PASS 8 control screenshots (1366px desktop / 390px mobile), no horizontal overflow
PASS 8/8 Poteca before/after PNGs byte-identical (therefore pixel-identical)

$ node shop/test/packs.js
PASS pack defaults port=4500: runtime/db/experiment creation, default variants discovery, live cookies, 3/5-error kill switch, paused/invalid experiment fallback
PASS pack-demo layout=dense port=4501: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS pack-demo layout=classic port=4502: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS pack-demo layout=editorial port=4503: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS pack-demo layout=boutique port=4504: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS bunatati layout=dense port=4505: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS casa-lemn layout=editorial port=4506: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS lumina layout=boutique port=4507: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS pasi-mici layout=boutique port=4508: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS volt layout=dense port=4509: control + variant, builtins, facts, cart/checkout, live events, dashboard, 8 screenshots, no overflow/external requests
PASS nested/absent facts, escaped placeholders; absolute/relative SHOP_PACK; ab_popups=off server-side skip with variant unaffected

$ node scripts/fake-e2e.js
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
build     verified             v-p1-banner Free shipping threshold bar passed its build, shopping, visibility and phone checks.
build     retry_build          v-p2-benefits Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p2-benefits Benefit icons under price passed its build, shopping, visibility and phone checks.
lab       promote              v-p1-banner Shoppers preferred this variant, so we recommend including it in the live test.
lab       revise               v-p2-benefits The result is unclear, so we will improve this variant using shopper feedback.
revise    revise               v-p2-benefits We will revise Benefit icons under price using shoppers' objections before testing it again.
build     build                v-p2-benefits Building Benefit icons under price so shoppers can compare it with your current shop.
build     build                v-p4-offer-framing Building Distance to free shipping in cart so shoppers can compare it with your current shop.
build     retry_build          v-p2-benefits Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p2-benefits Benefit icons under price passed its build, shopping, visibility and phone checks.
build     retry_build          v-p4-offer-framing Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p4-offer-framing Distance to free shipping in cart passed its build, shopping, visibility and phone checks.
lab       promote              v-p2-benefits Shoppers preferred this variant, so we recommend including it in the live test.
lab       revise               v-p4-offer-framing The result is unclear, so we will improve this variant using shopper feedback.
revise    revise               v-p4-offer-framing We will revise Distance to free shipping in cart using shoppers' objections before testing it again.
build     build                v-p4-offer-framing Building Distance to free shipping in cart so shoppers can compare it with your current shop.
build     retry_build          v-p4-offer-framing Build attempt 1 failed a check, so the builder tried again with that failure as feedback.
build     verified             v-p4-offer-framing Distance to free shipping in cart passed its build, shopping, visibility and phone checks.
lab       promote              v-p4-offer-framing Shoppers preferred this variant, so we recommend including it in the live test.
approval  wait_approval         Lab testing is complete; approve the variants and traffic split to go live.
golive    live                  Your approved traffic split is active for 4 arms.
approval  wait_approval         The live test is running; choose a winner when you are ready.
winner    winner                You chose control as the winner, so the live test has ended.
done      done                  Your experiment is complete.
FAKE E2E OK: fake-mwfksfft (34 log entries) in /tmp/fake-e2e-XIuqBm
```

Syntax and whitespace checks:

```text
$ node --check shop/variants.js
$ node --check shop/views.js
$ git diff --check -- shop
(no output)
```
