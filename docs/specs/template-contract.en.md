---
title: Template & Block Resource Contract (English Reference)
summary: Closed slots, design tokens, CSS/image/link prohibitions (TC-01..TC-08), non-destructive swap checks, renderer.mjs sandbox, and Render Contract v3/v4 (G-05)
status: frozen
updated: 2026-12-21
sources:
  - docs/specs/template-contract.md
  - docs/adr/0119-cli-surface-session-end-tiered-publish-and-spec-reconciliation.md
---

# Template & Block Resource Contract (`G-05` · English Reference)

> English reference mirror of [`template-contract.md`](template-contract.md). When in doubt, the frozen Simplified Chinese specification remains the single source of truth.

## 1. Core Principle & Legacy Template Contract (§1–§5)

- **Templates/blocks are rejectable**: an invalid template or block fails loudly and stops loading rather than rendering half a page.
- Legacy v1 templates live as zero-build directories (`template.json`, `styles/`, optional `assets/`, optional `renderer.mjs`). User `templates/<id>/` overrides built-in templates by whole directory (`T-Q02`).
- **5 `Page.kind` coverage**: `layouts` must cover all 5 values (`home`, `about`, `gallery`, `detail-preset`, `custom`).
- **3 content modules**: `catalog`, `section`, `gallery`—templates control presentation only and may **never** filter, reorder, or split series works (`M05-R03`, `M05-R08`).

## 2. Closed Slot Set & Module Order (§6)

10 closed slots (`slots[].name`): `site.header`, `site.nav`, `page.hero`, `page.body`, `page.aside`, `page.footer`, `detail.meta` (`I-12`: emit zero containers when `params.enabled=false`), `detail.gallery`, `list.item`, `list.empty` (must not fabricate fake cards).
- `Page.modules` (v1) / `Page.layout.blocks` (v2) array order is authoritative—templates/blocks never reorder modules, because `catalog.entries[].target` (`kind: 'section'`) indexes sections by position.
- **No entity ULIDs in `template.json`**; **no slot/layout names in content files**.

## 3. Tokens, Breakpoints & Prohibitions `TC-01`–`TC-08` (§7–§9)

- **Design tokens**: sourced solely from `packages/ui-tokens`; custom template variables must use `--tpl-` prefix and never encode colors (`T-Q04`).
- **Allowed `@media` breakpoints**: `480`, `767`, `1120`, `1600` (`T-Q06`).
- **8 Prohibitions**:
  - `TC-01`: No hardcoded colors (`#hex`, `rgb()`, `hsl()`, named colors) in legacy templates.
  - `TC-02`: Do not redefine/override global design tokens.
  - `TC-03`: No `filter`, `backdrop-filter`, blend modes, or color overlays over photographs (`C-11`).
  - `TC-04`: Never use `object-fit: cover` to crop gallery/detail primary works (aspect-ratio preserved).
  - `TC-05`: No remote `@import`, `url(http...)`, or remote `@font-face` (`C-01` zero-network offline guarantee).
  - `TC-06`: No bare tag selectors or `nth-child`/`+`/`~` targeting `data-slot` hooks.
  - `TC-07`: No arbitrary `<script>`, inline `on*` handlers, or unguarded `.js`.
  - `TC-08`: No `!important` overrides on layout properties (`position`, `display`, `width`, `height`, warning).
- **Images & Links**: templates never hand-craft `<img>` `srcset` widths, never reference `assets/originals/`, never expose unreferenced library photos, and never build raw URLs (`/about` or `/${locale}/...`—always use runtime `resolveHref`).

## 4. Non-Destructive Swap (`M05-R08`) & Load Validation (§10–§11)

- Pre-swap checks: (1) `contractVersion` match (`template.contract_mismatch`), (2) `layouts` cover all used `Page.kind` (`template.missing_layout`), (3) `accepts` covers all used module types (`template.module_not_accepted`)—refuse swap with affected pages rather than silently dropping content (`T-Q05`).
- Loading executes 14 ordered checks (`template.*` codes) with short-circuit on `error`: style budget `<= 200 KB` (`template.style_budget`), bundled `.woff2` fonts `<= 2 MB` (`T-Q03`), and `renderer.mjs` runs inside a synchronous `node:vm` sandbox with a `5s` timeout (`template.renderer_timeout`), read-only serialized `ComposedPage` input (`D-084`), and zero `fs`/`net`/`process`/`require` access (`template.renderer_escape`).

## 5. Block Resource Contract v3 & v4 (`§16`–`§17`)

Authorized by `ADR-0061`, `ADR-0062`, `ADR-0067`, `ADR-0069`, `ADR-0070`, `ADR-0072`, `ADR-0093`, `ADR-0096`, `ADR-0099`, and `ADR-0100`:

### 5.1 Style Family Directory & Canonical Digest (`§16.1`–`§16.4`)
```text
style-families/<familyId>/
  family.json
  fonts/
  previews/
  compositions/
  blocks/<blockId>/<version>/
    block.json
    index.html
    style.css
    script.mjs?
```
- `computeManifestDigest`: canonical JSON (keys sorted by UTF-16 code unit, array order preserved, no whitespace) excluding `digest` itself, hashed with SHA-256 hex. Loaders verify both file bytes/SHA-256 and self-consistency of family/block digests.
- **Quarantine boundary (`ADR-0078` / `D-228`)**: unapproved families (`provenance.status === 'quarantined'`, e.g. `black-gold` placeholder) stay out of production registries and `psb init`. Currently approved production style families: `swiss-editorial` (270 blocks) and `soft-minimal` (327 blocks).

### 5.2 Site-Private Custom Blocks & Script Guard (`ADR-0093` / `D-280`–`D-281`)
- Optional `<site-root>/blocks/<blockId>/<version>/`: must not collide case-insensitively with official block IDs (`official-name-conflict`), must set `fonts: []`, strips dangerous HTML tags/attrs/URLs, AST-scopes CSS via `scopeCss`, and validates optional `script.mjs` (`<= 32 KB`, UTF-8 ESM exporting only `init(...)`, zero `import`/network/`eval`/storage/dangerous DOM/computed-global bypasses, `'project-guarded'` admission).

### 5.3 Render Contract v4, Official Scripts, Three.js & Multi-Variant Metadata (`§17`, `ADR-0096` / `ADR-0099` / `ADR-0100`)
- **Dual-version loading**: `FamilyManifestSchema`, `BlockManifestSchema`, and `ProjectBlockManifestSchema` accept `renderContractVersion: 3 | 4`.
- **4-tier caption assembly**: `itemOverrides` > series `sceneNotes` > `Work` title/text > `Asset` text/`locationName`/EXIF (never falls back to `originalPath` filename; `' · '` separator collapses empty segments).
- **Rich text allowlist**: only when `richText: true` or `{{richtext.<name>}}`; `parse5` strips everything outside `<p>`, `<br>`, `<strong>`, `<em>`, `<a href>` (safe URLs only, zero `on*`/`style`/`class`/`id`).
- **Theme & chrome**: 40 `SITE_BUTTON_KIT_IDS`, 32 `HEADING_PRESET_IDS`, 7 section `seam` modes, 14 `scrollTransition` presets (loaded via external CSSOM-driven `scroll-transitions.mjs` with `prefers-reduced-motion` support), and strict zero-`'unsafe-inline'` CSP (`script-src 'self'`).
- **Official `host-reviewed` scripts & on-demand Three.js (`ADR-0099`)**: only blocks from host-injected `productionStyleFamilyRoots` with `provenance.status === 'approved'` and verified SHA-256 receive `'host-reviewed'` script admission; `runtimeAssets: ['three']` emits `three.min.js` **only** on pages containing a ready 3D block (0 bytes elsewhere).
- **Multi-variant metadata & catalog deduplication (`ADR-0100`)**: `VariantSchema` supports optional `description` and `preview` (`thumbnail`, `thumbnailDark`, `thumbnailLight`, `sourceViewport`); `loadProductionFamilyCatalog` validates every referenced `variantId` while deduplicating library cards by `${blockId}@${version}`.
