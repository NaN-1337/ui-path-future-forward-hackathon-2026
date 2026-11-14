# Console: rules for coding agents

Before you change anything in `public/` (CSS, views, components), read `DESIGN.md` and follow it:

- You own only your page's `public/css/pages/<page>.css` and `public/js/views/<page>.js`.
- Tokens, base, shell and components belong to the design system: propose changes, never make them.
- Use `dropdown()` instead of `<select>` and use only the three loading tools.
- Check with `node console/test/style-guard.mjs` that only your own screens changed.

The repository rules in `../CLAUDE.md` still apply.
