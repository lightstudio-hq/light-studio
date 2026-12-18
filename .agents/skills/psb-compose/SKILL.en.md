---
name: psb-compose
description: "Arrange approved blocks, surface rhythm, and portable compositions on regular v2 pages (excluding homepage and work detail preset)."
version: 4
---
**What** — decide a regular page's blocks, bindings, `surface` rhythm, and order.
**When** — the user says a normal page is messy or asks what blocks/compositions it should contain.
**Stop at** — the homepage (`psb-home`), the work detail page (`psb-detail`), and theme/style swaps (`psb-skin`).
**Hands to** — `psb-home`, `psb-detail`, `psb-copy` for words, `psb-prototype` / `psb-custom-block` for bespoke sections.

# Compose Regular Pages

## When to Use Me

- "Rearrange the About page."
- "Which blocks or compositions should this gallery page use?"
- "Add a contact section or adjust block spacing/surface tone on this page."

## How I Work

1. **Check schema & focus first**: Run `psb content show` or read `psb://site/overview` and `psb://studio/selection` to inspect `schemaVersion` and current pages; keep v1 projects read-only compatible without silent migration.
2. **Propose order & use 4-layer block discovery**:
   - Present at least two ordering options, each summarized in one sentence ("what visitors see first, then next"); if the user has a plan, follow theirs.
   - For v2, discover compatible official blocks via MCP `psb_discover_blocks` / `psb_inspect_block` (supports real site photo previews) or Studio's block/composition library; select only blocks compatible with the active style family and `pageKind` (or validated `blocks/` custom blocks).
3. **Compositions, `surface`, and bindings**:
   - Installed compositions become independent block instances supporting reordering, variant swaps (preserving `instanceId`), `surface` settings (`tone`, `spacing`, `width`, `seam`), and `clickAction`; deletions can be undone.
   - Follow declared block parameter schemas; point missing assets or broken bindings directly to the binding slot. When saving user compositions, convert bindings into input slots without copying entity IDs or raw file paths. Hand copy edits to `psb-copy`.
4. **Safety gate & v2 persistence**:
   - Under default `tiered` policy, full-page block replacement or large recomposes stage into `.studio/ai-proposals/` for visual diff approval before touching formal files.
   - Never use legacy `psb link set` page-module flows on v2 pages (`v2` persists `layout` only); run `psb check` and `psb build` on CLI.

## What I Do Not Do

- Do not handle the homepage (→ `psb-home`), work detail pages (→ `psb-detail`), copywriting (→ `psb-copy`), or theme/style swaps (→ `psb-skin`).
- Stop here; hand copy work down to `psb-copy`.

## Before Wrapping Up

- Run `psb check --level save` (plus `psb check --level source` if custom blocks changed), and wait for a real build after applying before inspecting preview.
- Close with one plain-language line: "Page layout updated (or staged as a visual diff proposal): intro, works, and contact from top to bottom."
