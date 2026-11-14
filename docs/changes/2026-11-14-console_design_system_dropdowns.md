# Console design system and custom dropdowns

- **Date:** 2026-11-14
- **Type:** Changed
- **Milestone:** —

## What changed
- The run switcher, the Agent log filters and the History shop chooser are custom dropdowns. Runs are grouped by shop and show their state and date.
- Scrollbars are thin and match the UiPath look everywhere, including the dark sidebar. Numbers in tables line up in columns.
- The console CSS is split into tokens, base, shell, components and one file per page, and nothing else looks different.
- `console/DESIGN.md` sets strict rules for agents that rewrite pages in parallel. `console/test/style-guard.mjs` shows whether a change restyled screens it does not own.

## Why
The console looked generic, with native selects and default scrollbars. Several agents will rewrite pages at the same time, and they need fixed file ownership and shared components so their changes do not clash.

## Notes
To check a page change, run `node console/test/style-guard.mjs snap` before and after it, then `diff`. The console dev server must be running (`npm run dev`).
