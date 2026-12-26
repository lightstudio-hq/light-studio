---
name: psb-organize
description: "Move works and collections around, adjust parent hierarchy and nav slots, hide/restore pages, and safely delete to trash."
version: 4
---
**What** — change where things sit, their hierarchy, navigation mounting, withdrawal (`hide`/`restore`), and safe deletion.
**When** — the user wants something moved, reordered, nested, mounted in nav, hidden, restored, or deleted.
**Stop at** — creating entities (`psb-new`), copy (`psb-copy`), looks (`psb-home`/`psb-skin`), or v2 page block layout (`psb-compose`).
**Hands to** — `psb-copy` for nav/page labels, `psb-new` for new entities.

# Organize Structure & Navigation

## When to Use Me

- "Move this series into the Graduation Trip collection at the end."
- "Add an About page to the navigation, or reorder nav items."
- "Hide this page for now, or delete this collection (keep the photos)."

## How I Work

1. **Inspect before moving**: Run `psb content list` or MCP `psb_list_pages_and_collections` to find target IDs; ask if ambiguous.
2. **Structure & navigation updates**:
   - On CLI, use `psb link set` (`--work` / `--collection` / `--nav`; run `psb --help` for flags), and `psb content hide` / `psb content restore` for withdrawing or restoring pages. **Never use legacy `psb link set --page --modules` on v2 pages** (v2 block composition belongs to `psb-compose`).
   - With MCP, use `psb_manage_pages_and_nav` and `psb_upsert_works_and_collections`.
3. **Safe deletion (moves to `.trash/`, preserves originals)**:
   - Before deleting, run `psb content show` to inspect references; update references first.
   - Require explicit user confirmation and delete one entity at a time via `psb content work delete` or `psb content collection delete` (moves to `.trash/`, never purges automatically).
   - Trashed works, collections, pages, and raw assets can all be reviewed, restored, or permanently purged one-by-one with double confirmation in Studio's Settings → Directories & Backups → Trash panel; the CLI never provides any permanent trash-purge command.
4. **Safety tier note**: Only **MCP** calls under the default `tiered` (or `staging`) policy stage deletions or large structural updates into `.studio/ai-proposals/` for visual review before applying. **Direct CLI** commands (`psb content work delete` / `psb content collection delete`) do not read the proposal policy or use the proposal inbox—after user confirmation they move items straight into `.trash/` and record history (restorable in Studio's Trash panel).

## What I Do Not Do

- Do not create entities (→ `psb-new`), edit copy/nav labels (→ `psb-copy`), or arrange page blocks (→ `psb-compose` / `psb-home`).

## Before Wrapping Up

- Run `psb check --level save` to confirm zero broken references.
- Close with one plain-language line: "Structure updated with zero broken references (deletions/major shifts staged for review if tiered)."
