# Dev mode: the whole product on your laptop, no keys

For working on the console and shop UI. No `.env`, no OpenRouter/Exa/Firecrawl, no Cloudflare, no GitHub access needed.

```bash
git clone <repo> && cd <repo>
npm install
npx playwright install chromium     # screenshots (shop thumbnails, the "self" capture of stub runs)
npm run dev                         # add  -- --traffic  for synthetic visitors
# open http://localhost:4100
```

`Ctrl+C` stops everything. Code edits show up on reload (console, shop engine and packs are the real files; restart only for server-side changes).

## What you get

| | |
|---|---|
| Console | http://localhost:4100 |
| Shops | the six from `shops/registry.json` on 4000 (Poteca), 4001 Lumina, 4002 Volt, 4003 Casa Lemn, 4004 Bunătăți, 4005 Pași Mici |
| Runs already there | `prod-e2e-202611132215` and `int-1` (finished, Poteca), `lumina-j35q` (waiting to go live, Lumina), `patterns-lucky-history` (lucky mode, waiting at patterns, Poteca) |
| History book | `dev/ledgers/*.jsonl`, shown on the History page and used by the stub patterns |
| New runs | work end to end: pick a shop, start, approve 4 times, watch the live cards, pick a winner |

Other ports: `npm run dev -- --console-port 4200 --shop-port-base 4210`. Ports 3000-3005 and 3100 are the deployed system's; dev mode refuses them.

## Real and stubbed

- **Real:** the console, the six shop engines, the runner (`agent/runner`), the approval gates and the run log, the live split and results, history, winner adoption, the Shops page thumbnails (Chromium), "self" screenshots of your running dev shop.
- **Stubbed (no keys):** competitor discovery, page capture of competitors, pattern extraction, the builder and the lab. They come from `scripts/dev/stages/` and replay real finished runs (`dev/runs/`): competitor screenshots, ranked ideas with evidence crops, lab shots and votes. A stub variant is a small yellow strip in the right slot of the real shop, so `?variant=<id>` previews and live arms work. Scores are fixed per idea (p1 promote, p2 and p4 revise then promote, p3 drop), so every outcome path is clickable.
- **Faked:** the Vercel connection (any token of 8+ characters works, projects are made up). Nothing is pushed to GitHub (`PUBLISH_VARIANTS=0`). Competitor texts and the lucky-mode research are old real data, not fresh.
- The console QR/links use local URLs. Nothing leaves your machine.

## Live cards

Runs start from a shop: open **Shops** (http://localhost:4100/shops), pick a shop, set its run settings and press **Start a run now**, or turn on **Automatic runs**. In dev mode the scheduler is on (stub stages cost nothing), so a schedule really starts runs at its time; shop profiles, settings, schedules and thresholds are kept in `.dev-runtime/app/state/shops/` (`SHOPS_STATE_DIR`). The deployed console keeps them in `state/shops/` (gitignored). `SCHEDULER=off` turns the scheduler off; tests use `SCHEDULER=manual` and drive it with a fake clock (`POST /api/scheduler/tick {"now": "..."}`).

Live numbers come from real visits to the dev shops. Open the shop (e.g. http://localhost:4001) while a test is live, or run `npm run dev -- --traffic`: ~2 synthetic shoppers a second with a fixed, different add-to-cart rate per arm (in `scripts/dev/traffic.js`).

## Reset and keep

Every start copies `dev/` fresh into `.dev-runtime/` (gitignored) so you always begin from the same state. `npm run dev -- --keep` keeps the data of the last session. To reset by hand: stop, `rm -rf .dev-runtime`. Logs: `.dev-runtime/logs/`. Nothing in `runs/`, `history/`, `state/`, `shop/data` or `.cache/` of the repo is read or written.

How it works: `.dev-runtime/app` is a symlinked mirror of the repo; the data folders in it are real. Every dev process runs with `NODE_OPTIONS=--preserve-symlinks`, so its repo root *is* that mirror, and every default path (runs, history, shop DB and experiment, variants, adopted winners) lands in `.dev-runtime`. A real `.env` is never visible there. `scripts/dev/` and `dev/` are the only things dev mode adds.

## Check that it works

`npm run dev -- --check` starts everything, checks every `/healthz`, opens the Shops page and a seeded run in a browser (`scripts/dev/shots/`), creates a new run through the console API, drives it to done and stops. Exit code 0 means OK (about 50 s).

## Switching to real keys later

Copy `.env.example` to `.env` and fill `OPENROUTER_API_KEY`, `EXA_API_KEY`, `FIRECRAWL_API_KEY`, then `npm start` (shop on 3000, console on 3100, real stages, real `runs/`). Dev mode ignores `.env` on purpose. To change the fixtures: `node scripts/dev/build-fixtures.js` (needs the real runs on the deployed machine; see the header of that file).
