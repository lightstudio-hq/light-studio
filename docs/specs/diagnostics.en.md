---
title: Diagnostic Codes Table (English Reference)
summary: Authoritative 62 diagnostic codes across 12 segments, severity semantics, params contracts, target/evidence rules, and automated verification (G-03)
status: frozen
updated: 2026-12-21
sources:
  - docs/specs/diagnostics.md
  - docs/adr/0119-cli-surface-session-end-tiered-publish-and-spec-reconciliation.md
---

# Diagnostic Codes Table (`G-03` · English Reference)

> English reference mirror of [`diagnostics.md`](diagnostics.md). When in doubt, the frozen Simplified Chinese specification remains the single source of truth.

## 1. Core Boundaries

1. **One `code` has exactly one `severity`**: `severity` expresses how severe a condition is, not where it blocks.
2. **Blocking level belongs to `checks.md` (`G-04`)**: an `error` in a `publish`-level rule blocks publishing, not saving.
3. **Zero user-facing prose in rule layers (`C-12`)**: rules emit `{ code, severity, params, target, evidence? }` only; localized strings live exclusively in `packages/i18n/messages/<locale>/diagnostics.json`.

## 2. Severity & Blocking Matrix

| Severity | Meaning | Written to `site-manifest.warnings` | Save | Relation | Source | Publish |
| --- | --- | --- | --- | --- | --- | --- |
| `error` | Invariant/integrity violation | Yes | Blocks that entity's commit (keeps `.drafts/`) | Blocks that delete/link edit | Blocks source activation | Excludes item (`M07-R08`) |
| `warning` | Allowed with known gap | Yes | Allowed | Allowed | Allowed | Allowed |
| `info` | Benign advisory | No | Allowed | Allowed | Allowed | Allowed |

- **Only one condition blocks whole-site publish**: `sourceFingerprints` mismatch between `site-manifest.json` and the workspace (`precondition`, `build-output.en.md` §6). All other publish-level item failures exclude/log per item.
- **Read-only mode (`C-14`)**: `error` items never downgrade to `warning`; they surface with `wouldBlock: true` so users know unlocking will still block until fixed.

## 3. Code Naming, `params`, `target` & `evidence`

- **Syntax**: `<segment>.<snake_case_name>`, lowercase ASCII only.
- **12 Segments (62 registered codes)**: `address` (5), `media` (4), `work` (6), `collection` (3), `page` (5), `project` (3), `build` (4), `git` (1), `check` (2), `template` (17), `block` (11), `migration` (1).
- **`params`**: machine values only (`string | number | boolean | string[]`—never user titles or prose fragments); ICU placeholders in `packages/i18n` must match `params` keys 1:1.
- **`target`**: `{ kind, id }` where `kind ∈ { project, asset, work, collection, page, module (<pageId>#<moduleIndex>), address (<locale>:<slug>), artifact, repo ('git'), check }`.
- **`evidence?`**: `{ path, range? }` relative to project root; never fabricated.

## 4. Registered Diagnostic Codes (62 Total)

### 4.1 `address` (5)
| Code | Severity | Condition | Params | Level |
| --- | --- | --- | --- | --- |
| `address.invalid_chars` | `error` | Slug fails `^[a-z0-9]+(-[a-z0-9]+)*$` | `locale`, `entityId`, `slug`, `char` | Save |
| `address.too_long` | `error` | `graphemeCount(slug) > 60` (`I-02`) | `slug`, `length`, `max` | Save |
| `address.duplicate` | `error` | Duplicate slug in same `locale` (`I-01`) | `locale`, `slug`, `count`, `ids` | Save |
| `address.reserved_word` | `error` | Hits 12 built-in reserved slugs (`C-07`, `D-Q05`) | `slug`, `reserved` | Save |
| `address.parent_prefix_mismatch` | `error` | Child slug lacks `parentSlug + "/"` prefix (`I-07`) | `locale`, `pageId`, `slug`, `parentSlug` | Save |

### 4.2 `media` (4)
| Code | Severity | Condition | Params | Level |
| --- | --- | --- | --- | --- |
| `media.missing_original` | `error` | `Asset.originalPath` missing or unreadable (including cloud placeholders) | `assetId`, `path`, `reason` | Relation |
| `media.sha256_mismatch` | `error` | Original file bytes SHA-256 differs from `Asset.sha256` | `assetId`, `expected`, `actual` | Relation |
| `media.duplicate_suspected` | `info` | Distinct hashes with identical `width`, `height`, `capturedAt`, `camera` | `assetId`, `candidateId`, `width`, `height` | Save |
| `media.delete_blocked_by_reference` | `error` | Asset still referenced by `Work.assetId`, `members[]`, or `sceneNotes` (`I-04`) | `assetId`, `count`, `ids` | Relation |

### 4.3 `work` (6)
| Code | Severity | Condition | Params | Level |
| --- | --- | --- | --- | --- |
| `work.title_too_long` | `error` | Title/name `graphemeCount > 20` (`work`/`asset`/`collection`/`page`) | `entityKind`, `entityId`, `length`, `max` | Save |
| `work.single_asset_conflict` | `error` | Same `assetId` used by ≥2 `kind='single'` works (`Q-05`) | `assetId`, `count`, `workIds` | Save |
| `work.series_single_member` | `warning` | `SeriesWork.members.length === 1` (upgrades to blocking on publish if previously published, `C-Q01`) | `workId`, `memberCount` | Relation |
| `work.cover_not_in_members` | `error` | Non-null `coverAssetId` absent from `members` (`I-06`) | `workId`, `coverAssetId` | Save |
| `work.missing_asset` | `error` | Work references nonexistent `assetId` | `workId`, `assetId`, `field` | Relation |
| `work.missing` | `error` | Page module or collection references nonexistent `workId` (`D-077`) | `workId`, `field` | Relation |

### 4.4 `collection` (3)
| Code | Severity | Condition | Params | Level |
| --- | --- | --- | --- | --- |
| `collection.delete_blocked_by_page` | `error` | Collection still targeted by `follow` module (`I-11`) | `collectionId`, `count`, `ids` | Relation |
| `collection.has_children` | `error` | Parent collection still has child collections on delete | `collectionId`, `count`, `ids` | Relation |
| `collection.cycle` | `error` | Parent-child cycle detected in `collections.json` (`D-077`) | `collectionId`, `count`, `ids` | Relation |

### 4.5 `page` (5)
| Code | Severity | Condition | Params | Level |
| --- | --- | --- | --- | --- |
| `page.detail_preset_multiple` | `error` | More than one `kind='detail-preset'` page (`I-09`) | `count`, `ids` | Save |
| `page.module_follow_missing` | `error` | `follow.collectionId` missing in `collections.json` (`I-11`) | `pageId`, `moduleIndex`, `collectionId` | Relation |
| `page.catalog_target_missing` | `warning` | Catalog entry has `target.kind='missing'` | `pageId`, `moduleIndex`, `entryIndex`, `entryTitle` | Publish |
| `page.nav_missing_page` | `error` | `navigation[].pageId` missing (`I-10`) | `navIndex`, `pageId` | Save |
| `page.nav_missing_translation` | `warning` | Nav item lacks slug in a declared locale (`ADR-0002`) | `navIndex`, `locale`, `pageId` | Relation |

### 4.6 `project` (3), `build` (4), `git` (1), `check` (2)
- `project`: `project.schema_too_new` (`error`, `found`/`supported`), `project.locale_not_declared` (`warning`, `locale`/`declared`/`path`), `project.preset_missing` (`error`, `preset`/`path`).
- `build`: `build.stale` (`warning`, `scopes`/`manifestPath`), `build.asset_hash_mismatch` (`error`, `path`/`expected`/`actual`), `build.link_policy_mixed` (`error`, `path`/`count`/`kind`), `build.withdrawn_in_sitemap` (`error`, `pageId`/`slug`/`reason`).
- `git`: `git.lock_conflict` (`error`, `lockPath`/`pid`/`holder`).
- `check`: `check.result_stale` (`warning`, `checkId`/`ruleId`/`scopes`), `check.rule_crashed` (`error`, `ruleId`/`stage`/`errorKind`).

### 4.7 `template` (17)
`template.missing_manifest`, `template.invalid_json`, `template.duplicate_id`, `template.contract_mismatch`, `template.slot_unknown`, `template.slot_duplicate`, `template.module_not_accepted`, `template.missing_layout`, `template.token_unknown`, `template.style_missing`, `template.important_override` (`warning`), `template.style_budget` (`warning`), `template.color_literal` (`warning`), `template.breakpoint_unknown`, `template.renderer_timeout`, `template.renderer_escape`, `template.renderer_invalid`.

### 4.8 `block` (11 · `ADR-0062` / `ADR-0067` / `ADR-0069`) & `migration` (1 · `ADR-0079`)
- `block` (source/save/relation/publish):
  - Source: `block.invalid_manifest` (`error`, `blockId`/`field`/`reason`), `block.resource_invalid` (`error`, `blockId`/`resource`/`reason`), `block.version_unsupported` (`error`, `blockId`/`found`/`supported`), `block.adaptation_unsupported` (`error`, `blockId`/`resource`/`reason`).
  - Save: `block.incompatible` (`error`, `blockId`/`reason`), `block.params_invalid` (`error`, `blockId`/`field`/`reason`).
  - Relation: `block.binding_missing` (`error`, `blockId`/`inputName`/`entityId`/`kind`).
  - Publish: `block.content_insufficient` (`error`, `blockId`/`inputName`/`actual`/`min`), `block.empty` (`warning`, `blockId`/`inputName`/`mode`), `block.overflow` (`error`, `blockId`/`inputName`/`actual`/`max`), `block.fallback_unconfirmed` (`error`, `blockId`/`inputName`/`reason`).
- `migration`: `migration.edit_conflict` (`error`, `migrationId`/`actualSha256`, registered in `ADR-0079` / `D-229`).

## 5. Excluded Failure Channels (§7) & Registration Gate (§12)

- Zod schema failures, OS/Git environment errors (`env`), and unhandled program bugs (`internal`) do **not** occupy diagnostic codes; they flow through `Result.ok = false` + `errorKind`.
- New `block.*` or `migration.*` codes require an accepted ADR before emission; custom block validation (`ADR-0093`) and Render Contract v4 (`ADR-0096` / `ADR-0099`) reuse existing registered `block.*` codes with structured `reason` values so the 62-code set remains unchanged.
