---
name: psb-new
description: "Initialize a v2 site (including root AGENTS.md and 19 skills) or create work, series, and collection skeletons without inventing copy."
version: 4
---
**What** — create entries: initialize a site, or create works, series, and collections.
**When** — the user asks to initialize a project or add a work, series, or collection.
**Stop at** — names, text (`psb-copy`), placement/nav (`psb-organize`), and page layout (`psb-compose`).
**Hands to** — `psb-copy` (names and text), `psb-organize` (placement).

# Initialize Site & Create Skeletons

## When to Use Me

- "Initialize the photography site project (and optionally import a folder of photos)."
- "Make a series out of these photos."
- "Create a new collection."

## How I Work

1. **Initialize a new site**: Run `psb init --root .` (supports `--name`, `--author`, `--source-locale`, `--locales`, `--site-template`, `--assets`; run `psb --help` for flags). `psb init` scaffolds a v2 project, idempotently writes root `AGENTS.md` and `.agents/skills/` (19 skills), and creates the initial commit.
2. **Create work/collection skeletons**:
   - Inspect `psb content list` (works, collections, and pages only—not assets) for existing structure; look up asset IDs via MCP `psb_query_library` / `psb_list_assets_and_works` or `content/assets.json`.
   - On CLI, create one entity at a time via `psb content work create` and `psb content collection create`; via MCP, prefer `psb_create_work`, `psb_manage_collection`, or `psb_upsert_works_and_collections` (including collection placement and cover).
   - For CLI membership/parent updates, use `psb link set` (`--work` / `--collection` / `--nav`)—never hand-edit files for linking.
3. **Prompt for naming**: Remind the user right away to give the new skeleton a real title—placeholder names do not count as finished content.

## What I Do Not Do

- Do not invent titles, write intros (→ `psb-copy`), or compose pages (→ `psb-compose`).
- Do not manage large moves or deletions (→ `psb-organize`).

## Before Wrapping Up

- Run `psb check --level save` to confirm no new errors were introduced.
- Close with one plain-language line: "Skeleton created (or site initialized with root `AGENTS.md`)—let's give it a title next."
