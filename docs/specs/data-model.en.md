---
title: Data Model (English Reference)
summary: Entities, fields, 12 invariants (I-01 to I-12), v2 block/composition model, Stage 4 bindings/theme, 13 supported image MIMEs, and nondestructive rotation/focalPoint/ambientColors/defaultLightbox (G-01)
status: frozen
updated: 2026-12-24
sources:
  - docs/specs/data-model.md
  - docs/adr/0117-multilocale-entity-titles-and-scene-notes.md
  - docs/adr/0122-site-footer-links-and-filing-badge.md
---

# Data Model (`G-01` · English Reference)

> English reference mirror of [`data-model.md`](data-model.md). When in doubt, the frozen Simplified Chinese specification remains the single source of truth.

**Status**: `data-model.md` was frozen on `2026-10-18` (with versioned supplements authorized via `ADR-0061`, `ADR-0093`, `ADR-0095`, `ADR-0098`, `ADR-0102`, `ADR-0104`, `ADR-0117`, `ADR-0122`). Any modification requires an accepted ADR under `docs/adr/`.

## 1. Modeling Principles

| # | Principle | Rationale |
| --- | --- | --- |
| P-1 | **Identity is decoupled from titles**: every entity uses an opaque `ulid` (`id`); titles/names are mutable display fields | Changing a title must never break existing URLs (`M08-R01`); `id` is the stable anchor |
| P-2 | **Content is separate from relationships**: shared photo text lives on `Asset`; which series/collections/pages include a photo is relational | Prevents text divergence when one photo appears in multiple series (`M03-R06`) |
| P-3 | **Addresses form per-locale namespaces**: `{ [locale]: { [entityId]: slug } }` (`D-021`) | Uniqueness holds within each locale; identical slugs across different locales are valid |
| P-4 | **No derived data in the model**: thumbnails, search indices, and `dist/` outputs are rebuilt by commands | Prevents stale cached artifacts from becoming a competing source of truth |
| P-5 | **Single-photo work identity is a relation, not a boolean**: a photo has single-work identity iff a `Work(kind='single')` references it | Avoids dual truth between an `Asset` flag and `Work` records (`M03-R03`) |

## 2. Entity Overview

| Entity | Storage Path | Role | Created By |
| --- | --- | --- | --- |
| `Project` | `project.json` | Site settings: name, author, locales, preset/styleFamily, theme, navigation, params toggle, addresses | `init` |
| `Asset` | `content/assets.json` | Original photo record: SHA-256, dimensions, EXIF summary, shared title/text, `locationName`, params | Import |
| `Work` | `content/works/<id>.md` | Artwork: `single` (one photo) or `series` (ordered photo group) | Import / series editor |
| `Collection` | `content/collections.json` | Hierarchical collection tree referencing `Work` IDs | User |
| `Page` | `content/pages/<id>.md` | Public page: `kind`, `title`, `intro`, `modules` (v1) or `layout` (v2), `parentId` | Page management |
| `Module` | Embedded in v1 `Page` | Legacy presentation unit (`catalog` / `section` / `gallery`) | Legacy page editor |
| `AddressBook` | `project.json` (`addresses`) | Per-locale `entityId → slug` map | Validator on save |

Relationship overview (arrows indicate references, not containment):

```text
Project ──addresses──▶ AddressBook ──(locale, entityId)──▶ slug
   │
   └─navigation─▶ NavEntry ──▶ Page

Asset ◀──assetId──── Work(kind=single)
Asset ◀──members[]── Work(kind=series)
Work  ◀──workIds──── Collection ──parentId──▶ Collection
Page  ──modules[]──▶ Module ──(follow)──▶ Collection
                            └─(fixed)───▶ Work[]
```

## 3. Primitive Types (`packages/core-schema/src/primitives.ts`)

- `zId`: 26-character Crockford Base32 ULID (`/^[0-9A-HJKMNP-TV-Z]{26}$/`), time-ordered so lexicographic filename order matches creation order.
- `zLocale`: BCP-47 subset (`/^[a-z]{2}(-[A-Z]{2})?$/`), restricted to declared `project.site.locales` (see `packages/i18n` for `zh-CN`, `zh-TW`, `en`, `ja` normalization).
- `zSha256`: 64-character lowercase hex digest (`/^[0-9a-f]{64}$/`).
- `zDisplayText(max)`: validated via `graphemeCount(s) <= max` using `Intl.Segmenter('zh', { granularity: 'grapheme' })` (never `.length`, so emoji and combining marks count accurately).
- `zLocalized<T>`: `Partial<Record<string, T>>`; missing locales fall back to `project.site.sourceLocale` for text, **never** for `addresses` (a missing locale address means that page is unpublished in that locale, `D-021`).

## 4. `Asset` (Photo Record)

```ts
export const zAsset = z.object({
  id: zId,
  sha256: zSha256,                  // Content-addressed deduplication key (M02-R05)
  bytes: z.number().int().positive(),
  mime: z.enum([/* 5 base + 8 camera RAW = 13 entries; see §13 */]),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  originalPath: z.string(),         // Relative to project root; never enters dist/
  importedAt: z.string().datetime(),
  title: z.string().max(200),       // Display graphemes <= 20 (I-03)
  text: zLocalized(z.string()),     // Shared photo caption/body
  locationName: zLocalized(z.string()).optional(), // Stage 4 readable location (ADR-0095)
  exif: zExifSummary.nullable(),
  params: z.array(zParamItem),      // Editable camera/manual parameters (M08-R05)
});
```

- `zExifSummary`: `{ capturedAt, camera, lens, focalLength, aperture, shutter, iso, location: { lat, lon } | null, readOk }`.
  - **GPS privacy rule**: `exifr` runs with `gps: false` and forces `location: null` so GPS coordinates never enter `ParamItem[]` or public rendered output (`ADR-0094`, `ADR-0098`). When `readOk === false`, UI shows "Unknown" rather than blank/fabricated values.
- `zParamItem`: `{ key, label, value, source: 'exif' | 'manual' }` (key is stable for switches/sorting; label is user-editable).
- No `groups: []` field on `Asset`; series membership is queried inversely from `Work(kind='series').members`.

## 5. `Work` (Artwork)

Discriminated union on `kind`:

- Common fields (`zWorkBase`): `id`, `kind` (`'single' | 'series'`), `title` (≤20 graphemes), `text: Localized<string>` (separate from `Asset.text`), `customFields: { key, label, value }[]`, `createdAt`, `withdrawn: boolean` (`default(false)`, `ADR-0041` / `D-179`).
- `zSingleWork` (`kind: 'single'`): `assetId: zId`.
- `zSeriesWork` (`kind: 'series'`): `members: zId[]` (`.min(1)`), `coverAssetId: zId | null` (`null` follows `members[0]`), `sceneNotes: Record<zId, string>` (keyed by `assetId` so reordering never scrambles notes).
- **Single-member series rule (`I-08`)**: `members.length === 1` is schema-valid and savable, generates a relation warning, can be excluded, and blocks publishing if previously published (`C-Q01`).
- **`withdrawn: true`**: keeps file and slug, removes work from site feeds/navigation, and emits a `kind: 'withdrawn'` notice page at its detail slug (`build-output.en.md` §9).

## 6. `Collection` / `Page` / `Module` / `Project`

### 6.1 `Collection`
`{ id, parentId: zId | null, name (<=20 graphemes), order: int, workIds: zId[], withdrawn: boolean }`.
- Collections have **no** `path` or `slug` (`M05-R01`); URLs belong only to pages and works.
- `withdrawn: true` excludes members from `follow` expansion without cascading to child collections (`D-131`).

### 6.2 `Page`
`{ id, kind: 'home' | 'about' | 'gallery' | 'detail-preset' | 'custom', parentId: zId | null, title, intro: Localized<string>, modules (v1) / layout (v2), inNavigation: boolean, order: int, withdrawn: boolean }`.
- `detail-preset`: layout preset for all work detail pages (at most one per site, `I-09`).
- `kind: 'home'`: at most one site entry page (`ADR-0086` / `D-241`), holding `index` in each declared locale, protected against deletion (`home-protected`). **Homepage takeover** (`POST /api/content/page/:id/set-home`, `D-242`) atomically swaps `kind` between target (`about`/`gallery`/`custom` → `home`) and old home (`home` → `custom`) and rebinds `index` ↔ `index-2*` without losing content or altering navigation.

### 6.3 v1 `Module`
Discriminated union on `type`:
- `catalog`: `{ entries: { title, intro, imageAssetId, target: { kind: 'page', pageId } | { kind: 'section', index } | { kind: 'missing' }, showCount }[] }`
- `section`: `{ title, intro, source: GallerySource }`
- `gallery`: `{ title, source: GallerySource }`
- `GallerySource`: `{ mode: 'follow', collectionId, includeDescendants }` | `{ mode: 'fixed', workIds }` (switching `follow` → `fixed` snapshots current members).

### 6.4 `Project` (`project.json`)
- Contains `schemaVersion` (`1` legacy read-only, `2` current), `site` (`name`, `author`, `sourceLocale`, `locales`, `preset` or `styleFamily` + optional `theme`, `favicon`, `footer`, `basePath`), `settings: { params: { enabled } }`, `navigation: { pageId, label, order }[]`, and `addresses: Record<Locale, Record<Id, Slug>>`.
- `basePath` (`ADR-0016` / `D-068`): empty string `""` or `/segment` starting with `/` and not ending with `/`, using URL-safe `[a-z0-9-/]`.

## 7. Cross-Field Invariants (`I-01`–`I-12`)

Enforced by validators (`packages/checks`), not Zod alone:

| # | Invariant | Source | Violation Behavior |
| --- | --- | --- | --- |
| I-01 | Slugs unique within a locale; cross-locale duplicates allowed | `D-021` / `M08-R01` | Block save; do not auto-suffix |
| I-02 | Slugs match `^[a-z0-9]+(-[a-z0-9]+)*$`, `<= 60` graphemes, no `/` or domain | `M08-R01` | Block save with rewrite hint |
| I-03 | Entity `title` / `name` `<= 20` graphemes (`Intl.Segmenter`) | `M03-R01` / `M04-R01` | Block save; do not truncate |
| I-04 | Any `Asset` referenced by a work, collection, or page cannot be deleted | Reference integrity | Block delete and list all references |
| I-05 | One photo may belong to multiple series with independent `members` order | `M04-R02` | Validate per series |
| I-06 | Non-null `coverAssetId` must exist in `members` | `M04-R02` | Block save |
| I-07 | Child page slug must start with `parentSlug + "/"` in the same locale | `M08-R02` | Prompt linked child slug update |
| I-08 | Series with `members.length === 1`: savable & excludable; blocks publish if previously published | `M04-R05` | Block publish without silent fallback |
| I-09 | At most one `Page` with `kind='detail-preset'` | `M01-R02` | Block save |
| I-10 | Every `navigation[].pageId` must exist and not be deleted | `M08-R04` | Block save; do not auto-prune |
| I-11 | Every `follow.collectionId` must exist; re-home references before deleting collection | `M05-R03` | Block delete and list referencing pages |
| I-12 | When `params.enabled === false`, renderer must emit zero empty parameter containers | `M08-R05` | Render snapshot assertion |

## 8. Closed Open Questions (`Q-01`–`Q-06`)

- `Q-01` (`D-032`): `Localized<string>` structure retained across `Asset.text`, `Work.text`, `Page.intro`, `footer`.
- `Q-02`: Display character length uses grapheme clusters (`countCharacters()`).
- `Q-03`: Custom fields deduplicate by `key`, display by `label`.
- `Q-04`: `sceneNotes` keys use `assetId`.
- `Q-05`: One `Asset` cannot be referenced by two `kind='single'` works.
- `Q-06`: Collection ordering uses sibling `order` only.

## 9. W16 & Stage 4 Model Extensions (`§11`–`§12`)

### 9.1 v2 Block Page Model (`ADR-0061`)
- `ProjectV2.site.styleFamily = { id, version, digest } | null` (for blank or multi-recipe sites, blocks may carry per-instance `family`, `D-273`).
- `PageV2.layout`: `{ mode: 'blocks', blocks: BlockInstance[], chrome: { navigation: 'auto' | 'neutral', footer: 'auto' | 'neutral' }, originComposition?: { id, version, digest } }`.
- `BlockInstance` union (`source`):
  - `'design'`: official style-family block (`family`, `blockId`, `blockVersion`, `variantId`, `params`, `bindings`, `fallbacks?`, plus Stage 4 `surface?`, `clickAction?`, `blockLink?`).
  - `'project'` (`ADR-0093` / `D-280`): site-private block under `blocks/<blockId>/<version>/` (no `family` field; same `params`/`bindings`/`fallbacks`/`surface`/`clickAction`/`blockLink`).
  - `'system'`: legacy neutral wrapper (`legacyPayload`).
- `v1` projects (`schemaVersion: 1`) remain **read-only compatible**; `v1 → v2` migration channels were retired per [`ADR-0101`](../adr/0101-retire-v1-templates-and-folio-families.md).
- **Safe external links (`ADR-0093` / `D-277`)**: `links` bindings accept `{ type: 'external', url }` validated by `isSafeExternalUrl` (`https://`, `http://`, `mailto:`, `tel:` only; rejects whitespace/control chars and `javascript:`, `vbscript:`, `data:`, `file:`, `blob:`).

### 9.2 Stage 4 Site Theme, Bindings & Surfaces (`ADR-0095`, `ADR-0096`, `ADR-0099`)
- `SiteV2.theme` (strict 5-field object):
  - `palette`: `'darkroom' | 'cinema' | 'paper' | 'pure'`
  - `fontPair`: `'sans-modern' | 'serif-editorial' | 'mono-catalog'`
  - `radiusTier`: `'sharp' | 'soft' | 'round'`
  - `buttonKit`: 40 controlled IDs (`SITE_BUTTON_KIT_IDS`, expanded from 8 to 40 in `ADR-0099`)
  - `scalePreset`: `'compact' | 'standard' | 'display'`
- `PageLayout.pageHeading`: `'auto' | 'show' | 'hide'`.
- `Binding` extensions: `sortBy` (`'collection' | 'captured-desc' | 'captured-asc' | 'title-asc'`), `limit`, `expand` (`'cover' | 'members'`), `itemOverrides` (`Record<zId, { title?, text?, locationName? }>`—never mutates `Asset`/`Work`), `text.format` (`'plain' | 'rich'`), `LinkEntry.role` (`'primary' | 'secondary' | 'link'`).
- `BlockInstance.surface`: `{ tone?, spacing?, width?, seam? (7 modes), scrollTransition? (14 presets) }`, plus `clickAction` (`'lightbox' | 'work-detail' | 'link' | 'none'`) and `blockLink`.
- `SiteManifestV2.renderContractVersion`: `3 | 4`.

## 10. Camera RAW Lightweight Import & 13 Supported MIMEs (`ADR-0098`)

`AssetSchema.mime` covers 5 standard formats (`image/jpeg`, `image/png`, `image/webp`, `image/tiff`, `image/heic` decoded via `libheif-js`) plus 8 camera RAW formats (original bytes archived in `assets/originals/`, highest-resolution embedded JPEG preview extracted for fast derivation, `location: null`):

| Format | `Asset.mime` | Extension | Strategy |
| --- | --- | --- | --- |
| Adobe DNG | `image/x-adobe-dng` | `.dng` | Archive original; extract max-res embedded JPEG + EXIF (`location: null`) |
| Canon CR2 | `image/x-canon-cr2` | `.cr2` | Same as above |
| Canon CR3 | `image/x-canon-cr3` | `.cr3` | Archive original; extract `PRVW`/`moov` preview + `CMT1`/`CMT2` EXIF (skip `CMT4` GPS) |
| Nikon NEF | `image/x-nikon-nef` | `.nef` | Archive original; extract max-res embedded JPEG + EXIF (`location: null`) |
| Sony ARW | `image/x-sony-arw` | `.arw` | Same as above |
| Fujifilm RAF | `image/x-fuji-raf` | `.raf` | Same as above |
| Olympus ORF | `image/x-olympus-orf` | `.orf` | Same as above (`IIRO`/`IIRS`/`MMOR` headers) |
| Panasonic RW2 | `image/x-panasonic-rw2` | `.rw2` | Same as above (`IIU\0` header + `0x002E` preview) |

`image/avif` and `image/gif` remain explicitly unsupported as input originals.

## 11. Culling, Media Protection, Nondestructive Rotation, Focal Point, Ambient Colors & Default Lightbox (`ADR-0102`, `ADR-0104`)

All fields below are strictly optional so existing `v1` and `v2` projects load with zero migration:

- **`Asset` optional fields**:
  - `rating?: 0 | 1 | 2 | 3 | 4 | 5` (`ADR-0102`, defaults to `0`).
  - `pickFlag?: 'unflagged' | 'picked' | 'rejected'` (`ADR-0102`, defaults to `'unflagged'`).
  - `rotation?: 0 | 90 | 180 | 270` (`ADR-0104`, clockwise lossless rotation, defaults to `0`). Originals under `assets/originals/` remain 100% read-only; stored `Asset.width` / `Asset.height` keep the unrotated EXIF-oriented dimensions while `effectiveAssetDimensions(asset)` swaps width and height for `90` / `270`.
  - `focalPoint?: { x: number; y: number }` (`ADR-0104`, `.strict()`, normalized `0..1`, defaults to `{ x: 0.5, y: 0.5 }`; `normalizeFocalPoint` clamps out-of-range coordinates to at most 4 decimal places, and `isDefaultFocalPoint` checks for `{ x: 0.5, y: 0.5 }`).
  - `ambientColors?: { top: string; bottom: string }` (`ADR-0104`, `.strict()`, 6-digit hex `#rrggbb` normalized to lowercase, representing softened average colors of the upper and lower halves after EXIF orientation + `rotation`).
- **`Project.settings` optional fields**:
  - `mediaProtection?: { watermark?, exifFrame?, antiTheft? }` (`ADR-0102`, all disabled by default; `exifFrame` strictly excludes GPS coordinates).
  - `defaultLightbox?: boolean` (`ADR-0104`, defaults to `false`; enables site-wide lightbox zoom by default on blocks without an explicit `clickAction` override).
  - `localeSwitcher?: 'header-dropdown' | 'header-inline' | 'footer' | 'hidden'` (`ADR-0105` / `D-306`, defaults to `'header-dropdown'` via `resolveLocaleSwitcherMode`; controls neutral-chrome visitor language switcher placement and auto-hides when `<= 1` effective locale or set to `'hidden'`).

## 12. Backward-Compatible Multi-Locale Entity Titles & Scene Notes (`ADR-0117`)

Authorized by [`ADR-0117`](../adr/0117-multilocale-entity-titles-and-scene-notes.md) (`D-318`), all existing required primary string fields (`title`, `name`, `sceneNotes`) and invariants `I-01`–`I-12` remain intact while adding strictly optional localized maps:

| Entity | Optional Field | Schema / Constraint | Fallback Semantics |
| --- | --- | --- | --- |
| `Asset` | `titleLocalized` | `Localized<string>` (each value `<= 200` chars) | Resolved via `resolveEntityTitle`; falls back to `Asset.title` |
| `Work` (`single` / `series`) | `titleLocalized` | `Localized<string>` | Resolved via `resolveEntityTitle`; falls back to `Work.title` |
| `SeriesWork` | `sceneNotesLocalized` | `Record<zId, Localized<string>>` (keyed by `assetId`) | Resolved via `resolveEntityTitle`; falls back to `SeriesWork.sceneNotes[assetId]` |
| `Collection` | `nameLocalized` | `Localized<string>` | Resolved via `resolveEntityTitle`; falls back to `Collection.name` |
| `Page` / `PageV2` | `titleLocalized` | `Localized<string>` | Resolved via `resolveEntityTitle`; falls back to `Page.title` / `PageV2.title` |

`resolveEntityTitle(primary, localized, locale, sourceLocale?)` resolves by exact BCP-47 tag → cognate BCP-47 tag → `sourceLocale`, skipping blank/whitespace-only entries and disabling `fallbackToFirst`, returning `primary` when no non-empty match is found.

## 13. Site Footer Additional Links & Optional Offline Filing Badge (`ADR-0122`)

Authorized by [`ADR-0122`](../adr/0122-site-footer-links-and-filing-badge.md) (`D-324`), `ProjectV2Schema.site` adds a strictly optional `footerLinks` array (up to `12` entries) while preserving full backward compatibility for existing `v1`/`v2` projects and invariants `I-01`–`I-12`:

- Each entry is `.strict()` with `{ label: Localized<string>, url: SafeExternalUrl, icon?: 'none' | 'police-badge' }`:
  - `label`: localized display map (each locale value `<= 160` chars, at least one non-blank translation; falls back to `sourceLocale` at compose time).
  - `url`: validated by `SafeExternalUrlSchema` (`ADR-0093` / `D-277`, allowing only `https://`, `http://`, `mailto:`, `tel:`; never coupled to `addresses`).
  - `icon`: optional leading emblem defaulting to `'none'`; `'police-badge'` renders a self-contained offline inline `<svg>` shield badge with zero external network requests and zero CSP relaxation.
- When `footerLinks` is omitted or empty, rendered HTML and build cache digests (`inputDigest` / `inputScopes`) remain byte-for-byte unchanged. Rendered `http(s)://` links automatically include `target="_blank" rel="noopener noreferrer"`.
