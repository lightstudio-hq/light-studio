---
name: psb-copy
description: "Write or edit site copy across works, pages, collections, nav labels, manual locationName, and multilingual fields matching TASTE.md voice."
version: 4
---
**What** — every word that appears on the site, across all configured locales.
**When** — the user wants a title, intro, caption, alt text, `locationName`, collection name, nav label, or multilingual copy updated.
**Stop at** — structure (`psb-organize`), block composition (`psb-compose`), theme/style (`psb-skin`), or inventing facts/GPS locations.
**Hands to** — `psb-home`/`psb-compose` when words need a new block, `psb-frame` for footer/nav placement.

# Edit Site Copy & Multilingual Text

## When to Use Me

- "Shorten this title."
- "Write an intro for this series and add photo captions / scene notes."
- "Fill in the location name or translate copy into English / Japanese."

## How I Work

1. **Check voice & locales first**: Read `.studio/TASTE.md` (if present, follow its voice preference such as restraint/narrative/minimal) and inspect `psb://site/overview` for configured `locales`.
2. **Edit text fields only**:
   - Update localized titles, intros, captions, `alt`, manual `locationName`, series `sceneNote`, block `titleOverride`/`textOverride`, and nav labels without touching structural or layout fields.
   - With MCP, prefer `psb_update_copy_and_i18n`.
3. **Facts & privacy red line**:
   - Never fabricate facts: keep photographer, location, camera settings, and dates factual; ask if unknown.
   - **Never** read or derive locations from EXIF GPS coordinates; use author-confirmed `locationName` only.
4. **Verify**: Run `psb check --level save` (read-only, lock-free) and read the updated copy back to the user.

## What I Do Not Do

- Do not alter structure (→ `psb-new` / `psb-organize`), arrange blocks (→ `psb-compose`), or adjust theme colors (→ `psb-skin`).
- Nav membership belongs to `psb-organize`; nav placement and `localeSwitcher` belong to `psb-frame`; I edit the words only.

## Before Wrapping Up

- Run `psb check --level save` and present the updated sentences to the user.
- Close with one plain-language line: "Updated the title and multilingual copy; save-level checks passed."
