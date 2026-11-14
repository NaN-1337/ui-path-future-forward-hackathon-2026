# Pending Explain copy for the lab (from the lab honest-scoring round)
Merge into console/public/js/explain.js TOPICS during the Explain pass: replace `aa`, `personas`, `verdict`; add `labconfidence`, `labflags` (lab.js already references them). Full code was in the lab agent's report; key points:
- aa: "Fairness check · identical pages (A/A)" — a calibration test, not a variant result; confidence near 0.50 = no built-in lean; a warning here is about the panel and applies to every variant.
- personas: tiles are THIS variant's shoppers; click for reason, two ratings and which AI model answered; panel file lab/personas/pool.json.
- verdict: big number = effect in points out of 10; promote needs confidence ≥0.80, effect ≥+0.5, more picks than your shop, ≥25% picking it; drop at ≤0.20 or −0.5 with more picks for your shop; else revise then your call; both pages ≤2.5/10 → neither relevant → ask; synthetic shoppers predict direction ~7 in 10, the live test decides.
- labconfidence: how sure the lab is shoppers as a whole prefer the variant (0.5 = no idea); votes grouped by AI model family; NOT the chance to win the live test; high ≥0.90, medium 0.80–0.90.
- labflags: built for another shop; neither page relevant; few usable votes; families disagree; most saw no difference; small difference.
Also update the other views that still print "P …" (approvals.js, stages.js, history.js, feed.js, how.js, run-state.js) to "+x/10 · confidence y".
