---
name: psb-home
description: "Curate the homepage: opening image, featured works, compositions, and block order without changing other pages, theme colors, or final wording."
version: 4
---
**What** — what a first-time visitor sees on the homepage.
**When** — the homepage is messy, needs a new opener, or needs a different selection.
**Stop at** — other pages (`psb-compose`), detail views (`psb-detail`), theme/palette (`psb-skin`), final wording (`psb-copy`).
**Hands to** — `psb-copy` for words, `psb-skin` for theme/style-swap, `psb-curate` if cover photos need picking first.

# Curate Homepage

## When to Use Me

- "The homepage is too busy—rearrange it."
- "Use this photo as the opener."
- "Only show these three collections on the homepage."

## How I Work

1. **Inspect homepage & context first**: Check current homepage (`psb content show` or MCP `psb_list_pages_and_collections`), `psb://studio/selection`, and `.studio/TASTE.md`.
2. **Clarify the opening impression**: Should the opener feature a single hero shot or a series? What should visitors remember first? If crop framing needs adjustment, set `focalPoint` via `psb-curate`.
3. **Propose order before editing**: Present a homepage block sequence sized to the content, explaining each block in one sentence; apply after approval.
4. **v2 homepage composition rules**:
   - Select official blocks or compositions from the active style family (preview with MCP `psb_discover_blocks` / `psb_inspect_block` using real site photos), binding opening works via declared parameters, input slots, `surface`, and `clickAction` (`lightbox` / `work-detail`); never modify bundled block originals or global CSS.
   - Under default `tiered` policy, full homepage recomposition stages as a visual diff proposal in `.studio/ai-proposals/` for human `Apply` / `Discard` review. Keep v1 projects read-only compatible.
5. **Build & verify**: Wait for a real build after applying before checking desktop and mobile widths in preview; CLI uses `psb check` and `psb build`.

## What I Do Not Do

- Do not handle other pages (→ `psb-compose`), detail pages (→ `psb-detail`), site-wide theme/style-swap (→ `psb-skin`), or final copy (→ `psb-copy`).
- Stop here; hand wording to `psb-copy`.

## Before Wrapping Up

- Run `psb check --level save`.
- Close with one plain-language line: "Homepage now opens with the hero image followed by three featured series, verified on desktop and mobile."
