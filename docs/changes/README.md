# Changes

One Markdown file per change, newest at the bottom of the folder listing. Agents and people read this
folder to learn what changed, why, and which milestones were reached.

## Rules

- **One file per change**, added in the same commit as the change it describes.
- **Name:** `YYYY-MM-DD-name_of_the_change.md` — the commit's local date, then 2–6 lowercase words in
  snake_case (`2026-10-17-green_default_accent.md`).
- **Continuing a change on the same day?** Update that day's file instead of adding a second one.
- **Skip trivial commits** (typos, formatting, dependency bumps with no behaviour change).
- **Write for a reader who wasn't there:** what a user or developer notices, and why. Not how the code
  works, not a file-by-file list; the diff has that.
- **Short:** the whole file fits on a phone screen. Plain sentences, no marketing words, no emojis.
- **Never include** credentials, tokens, customer or employee data, real names, emails or phone numbers.
- **Milestones** are rare: something new is possible for the first time, a release, or a major
  migration. When a change is one, set its `Milestone` line and add it to the list below.

## Change file format

```markdown
# Green default accent

- **Date:** 2026-10-17
- **Type:** Changed
- **Milestone:** —

## What changed
- The app's default accent is green instead of pink.
- The app icon and favicon use the same green.

## Why
The product moved to a green brand; pink was left over in the defaults.

## Notes
Pink is still available as an explicit accent in Settings.
```

- **Type** is one of: Added, Changed, Fixed, Removed, Security.
- **Milestone** is `—`, or one line saying what it makes possible.
- **What changed:** 1–4 bullets. **Why:** 1–2 sentences. **Notes** is optional: follow-ups, risks,
  how to verify.

## Milestones

<!-- Newest last: - **YYYY-MM-DD** — [Title](YYYY-MM-DD-name_of_the_change.md) — what it makes possible -->
