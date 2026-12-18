---
name: psb-skin
description: "Configure v2 theme options and 3-tier progressive style-swap across official style families, or hand off bespoke sections to psb-prototype and psb-custom-block."
version: 4
---
**What** — site theme (`palette`, `fontPair`, `radiusTier`, `buttonKit`, `scalePreset`), 3-tier progressive `style-swap`, and custom block handoff.
**When** — the user wants a different theme, warmer/darker palette, button style, style-family switch, or custom visual section.
**Stop at** — writing prototype/custom block code directly (hand to `psb-prototype` or `psb-custom-block`) or changing page copy (`psb-copy`).
**Hands to** — `psb-prototype` for interactive sketch design, `psb-custom-block` for formal custom blocks, `psb-home` / `psb-compose` for page layout, `psb-copy` for words.

# Style Family, Theme & Progressive Style Swap

## When to Use Me

- "Switch the whole site palette to Warm Paper or Darkroom."
- "Change the site's button kit, radius tier, or typography scale."
- "Switch style family from Soft Minimal to Swiss Editorial without losing my works."
- "We need a bespoke visual section or interaction beyond the official blocks."

## How I Work

1. **Inspect active style & taste first**: Read `psb://site/overview`, `psb://site/theme-options`, `psb://site/theme-tokens`, and `.studio/TASTE.md`; keep v1 projects read-only compatible without silent upgrades.
2. **Official style families & 5-field `SiteTheme`**:
   - Two approved official style families (`swiss-editorial` and `soft-minimal`, 597 blocks total) plus 4 palettes (`darkroom`, `cinema`, `paper`, `pure`), system font pairs, radius tiers, 40 orthogonal `buttonKit` styles, and `scalePreset`.
   - Adjust theme fields in Studio "Blocks & Style" or via MCP `psb_update_site_theme` / `psb_style_and_protection`.
3. **3-Tier Progressive `style-swap` (with atomic snapshot restore)**:
   - **Tier 1 · `theme-only`**: update the 5 `SiteTheme` fields without altering page blocks.
   - **Tier 2 · `remap-blocks`**: deterministically remap official blocks to the target family by matching `pageKinds`, non-empty content bindings, and category affinity while preserving `instanceId`, `surface`, and `clickAction`; any block with no compatible equivalent is kept pinned to its source family and reported honestly in `keptBlocks`.
   - **Tier 3 · `rebuild-starter`**: apply one of the 5 official starter templates while keeping all existing `works` and non-empty `collections` intact and safely archiving old pages (`withdrawn: true`).
   - **Restore guarantee**: every swap captures `.studio/last-style-swap.json` for one-click atomic restore in Studio.
   - **Safety tier note**: under default `tiered` policy, cross-family `remap-blocks` and `rebuild-starter` stage into `.studio/ai-proposals/` for visual diff approval before touching formal files.
4. **Handoff for bespoke visuals/interactions**:
   - Never download remote fonts, modify official bundled originals, or inject unscoped global CSS.
   - When official 597 blocks cannot satisfy a bespoke design or interaction, hand off to `psb-prototype` first to design the sketch, then `psb-custom-block` to finalize under `blocks/<id>/<version>/`.

## What I Do Not Do

- Never author prototype or custom block files directly (→ `psb-prototype` / `psb-custom-block`).
- Do not edit page copy (→ `psb-copy`) or curate single-page content (→ `psb-home` / `psb-compose`).

## Before Wrapping Up

- Run `psb check --level save` (plus `psb check --level source` if blocks changed), and verify desktop and mobile widths in preview.
- Close with one plain-language line: "Site theme/style updated (or staged as a visual diff proposal for review); desktop and mobile previews verified."
