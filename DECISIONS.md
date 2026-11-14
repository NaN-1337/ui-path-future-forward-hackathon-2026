# Decisions

One line per choice the team did not make: what · why · how to undo.

- 2026-11-13 Stack: Node 22 ESM JavaScript everywhere (no TypeScript, no build step), Express 4, node:sqlite, Ajv · one language, OpenCode/Playwright/Exa/Firecrawl are all JS, nothing to compile so builder checks are fast · swap per directory; contracts are language-neutral JSON Schema.
- 2026-11-13 Variants are folders `shop/variants/<id>/` with HTML snippets injected into fixed slots (contracts/SHOP.md) · the builder (OpenCode) edits one folder only, so a failed build can never break control or another variant · move to code-level flags if a pattern needs it.
- 2026-11-13 Runner is plain code with file state, no LangGraph/UiPath SDK · fewer moving parts in 24h; brief allows it · wrap advance() in a graph later.
- 2026-11-13 Primary metric = add_to_cart (visitors with ≥1 add_to_cart / visitors, Wilson 95% CI) · brief default · change in shop results API.
- 2026-11-13 Lab thresholds promote ≥0.80, drop ≤0.20, else revise (1 round) then ask · brief default, not from research · env LAB_PROMOTE / LAB_DROP.
- 2026-11-13 Chromium system libs unpacked to ~/.local/chromelibs (no sudo on VPS); lib/env.js sets LD_LIBRARY_PATH · no root access · `sudo npx playwright install-deps` then delete the folder.
- 2026-11-13 Ports: shop 3000, console 3100 on the same VPS (uipath-fwd-hack) · one machine per brief · env SHOP_URL / CONSOLE_URL.
- 2026-11-13 Team checkpoints (after skeleton, after first lab pass, before deploy) handled by the lead without stopping: the user asked for no interruptions and authorised deploying on this VPS · results summarised to the team at the end.
- 2026-11-13 Discovery caches the assembled competitor list; bump VERSION in agent/discovery/discover.js or pass refresh to invalidate · reruns are free and replayable · delete .cache/discovery. Reference sites (marketplaces) sit outside the 3–5 competitor cap.
- 2026-11-13 Public access via Cloudflare Tunnel (user service hackathon-tunnel): shop.bdycot.com public, console.bdycot.com behind Cloudflare Access email login; ufw stays closed · no sudo, no open ports, console approvals protected · stop the tunnel service. Shop/console run as user services hackathon-shop/hackathon-console from ~/hackathon (main).
- 2026-11-13 Shop imagery: free Unsplash/Pexels photos, cut out and recoloured to one studio look, in shop/public/images/photos (credits there) · owner chose free stock over paid AI images · restore the SVGs from git history and point catalog.json back at them.
- 2026-11-13 Lucky mode: cross-niche inspiration sites + research.json (studies/benchmarks) feed pattern ranking via origin/novelty/research · the owner asked to learn beyond the niche ("I'm feeling lucky") · brief.options.lucky=false. Cloudflare: routes managed by scripts/sync-tunnel.js from shops/registry.json (API token in ~/.config/cloudflared/api.env, 600).
- 2026-11-13 Builder default model Opus 5.5 (was Haiku 5.5) + design brief (impeccable/hallmark) + design review check (Sonnet 5.5, pass ≥7) · owner found Haiku variants too basic; bake-off: Opus best design, GPT-6.1 Sol ⅓ cost · BUILDER_MODEL / BUILDER_DESIGN_CHECK=off. ~$0.25–0.45 per verified variant.
- 2026-11-13 Offline replay removed from the console UI at the owner's request (no perceived value); the capability stays for tests and as a CLI demo backup: OFFLINE=1 node agent/runner/run.js <id> · undo: re-add the console route/button.
- 2026-11-14 Vercel connections hidden (team not sold yet): CONSOLE_FEATURES=vercel turns them back on; code and tests kept.
- 2026-11-14 Firecrawl capped at FIRECRAWL_CONCURRENCY=3 live scrapes; pages that would wait go straight to the local browser (cache hits never wait) · parallel captures were queueing on the Firecrawl plan and timing out at 30 s each · raise the env.
