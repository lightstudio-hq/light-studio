---
name: psb-curate
description: "Pick, rate, flag, losslessly rotate, set focal points, group, order, and choose cover photos without touching originals."
version: 4
---
**What** — curate photos: contact-sheet review, ratings/pick flags, lossless rotation, focal points, grouping, ordering, and covers.
**When** — too many photos, needing culling, grouping, sequence, rotation/focal-point tweaks, or covers.
**Stop at** — creating works or collections (`psb-new`), writing copy (`psb-copy`), or modifying `assets/originals/`.
**Hands to** — `psb-new` (create works/collections), `psb-copy` (text), `psb-compose` / `psb-home` (layout).

# Curate, Cull & Sequence Photos

## When to Use Me

- "Pick 30 out of 200 travel photos and group them into a series."
- "Review the contact sheet and mark picks/ratings."
- "Rotate this scanned film photo 90° and shift the focal point onto the subject's eyes."
- "How should I order this series and pick the cover?"

## How I Work

1. **Inspect & filter library**:
   - On CLI, inspect `psb content list` for existing works, collections, and pages (check `content/assets.json` for asset IDs); via MCP, use `psb_query_library` to view `#01`–`#16` contact sheets (rendered strictly from `assets/public/` derived images) and filter by orientation, star `rating` (`0–5`), or `pickFlag` (`picked` / `rejected` / `unflagged`). To import a folder or rescan EXIF, use `psb_import_and_rescan` (originals remain protected).
2. **Cull & non-destructive adjustments**:
   - Keep one of duplicates, pick the strongest frame among similar shots, keep standalone singles separate. Studio lightbox supports `1–5`/`0` and `P`/`X`/`U`; MCP `psb_curate_media` updates `rating`, `pickFlag`, lossless clockwise `rotation` (`0 | 90 | 180 | 270`), and normalized `focalPoint` (`0..1`) while refreshing `ambientColors`.
   - **Red line**: `assets/originals/` bytes remain 100% read-only; rotation and focal points affect metadata and derived images only.
3. **Group & sequence with rhythm**:
   - Group by theme, shoot, or location (12–20 photos per series by default unless the user prefers otherwise). Ask which image visitors should see first, sequence around it, and select the strongest cover.
   - Keep working names concise (≤ 8 chars/words recommended); never invent locations or camera facts.
4. **Deliver plan or save metadata**: Present selection plans in chat (filename / badge / group / order / cover); if saving culling/rotation/focal-point metadata, run within the session lock and verify.

## What I Do Not Do

- Do not create work/collection entities (→ `psb-new`), write body copy (→ `psb-copy`), or compose pages (→ `psb-compose`).
- Never alter, overwrite, or retouch `assets/originals/`.

## Before Wrapping Up

- If metadata changed, run `psb check --level save`; if planning only, deliver the clean selection list with cover marks.
- Close with one plain-language line: "Picked 32 photos across 3 groups with covers marked; rotation and focal points updated on derived outputs only."
