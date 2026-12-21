---
title: Tiered Check Rules (English Reference)
summary: Four check levels (save/relation/source/publish), 12 rules (CHK-01 to CHK-12), Conclusion shape, read-only execution, and W16 block coverage (G-04)
status: frozen
updated: 2026-12-21
sources:
  - docs/specs/checks.md
  - docs/adr/0119-cli-surface-session-end-tiered-publish-and-spec-reconciliation.md
---

# Tiered Check Rules (`G-04` · English Reference)

> English reference mirror of [`checks.md`](checks.md). When in doubt, the frozen Simplified Chinese specification remains the single source of truth.

## 1. Check, Rule, and Conclusion

- **Rule**: a pure function taking an immutable input snapshot and returning `Diagnostic[]`—rules **never** read disk directly.
- **Check**: one execution pass: read snapshot → compute digests → run rules → emit conclusions.
- **Conclusion**: `{ checkId, ruleId, level, verdict: 'pass' | 'fail' | 'stale' | 'unknown', diagnostics, inputs, inputDigest, externalInputs, checkedAt }` (`checkedAt` is display-only and never used for freshness).

## 2. Four Check Levels

| Level | When It Runs | What It Blocks | Typical Latency | Invalidation Condition (`M07-R04`) |
| --- | --- | --- | --- | --- |
| `save` | Every save (pre-commit) | Blocks that entity's commit (`C-04`) | Single file, ms | Checked entity or direct target changed |
| `relation` | On save or explicit check | Blocks that delete or link edit | Dozens of files | Either endpoint or edge changed |
| `source` | After `project.json` / `templates/` / `blocks/` / tool version change | Blocks source activation | Parses contracts | Template/block dir, `project.json`, `renderContractVersion`, or `toolVersion` changed |
| `publish` | On publish / `psb verify` | Blocks publish (per-item log, `M07-R08`) | Seconds to minutes | Any of the 5 scopes changed (`build-output.en.md` §5) |

- Save checks never run a full-site build (`M07-R03`); if impacted page scope cannot be determined, escalate to full publish-level check.
- `publish` always runs a fresh full check—it never reuses preview conclusions (`M07-R04`).

## 3. Twelve Core Rules (`CHK-01`–`CHK-12`)

| Rule | Level | Inputs Read | Emitted Codes | Invariants / PRD |
| --- | --- | --- | --- | --- |
| `CHK-01` | `save` | Saved entity `slug`, `locale`, `parentId`, reserved words (`home` exempt from `index` reserve, `D-085`) | `address.invalid_chars`, `address.reserved_word`, `address.parent_prefix_mismatch` | `I-02`, `I-07`, `C-07` |
| `CHK-02` | `save` | Saved entity `slug` | `address.too_long` | `I-02` |
| `CHK-03` | `save` | All entity & navigation slugs in same `locale` | `address.duplicate` | `I-01`, `D-021` |
| `CHK-04` | `save` | `Work.title`, `Asset.title`, `Collection.name`, `Page.title` | `work.title_too_long` | `I-03` |
| `CHK-05` | `save` | All `kind='single'` `Work.assetId` | `work.single_asset_conflict` | `Q-05` |
| `CHK-06` | `relation` | `assets.json` + on-disk originals (`size`+`mtime` on save; full SHA-256 on publish, `C-Q04`) | `media.missing_original`, `media.sha256_mismatch`, `media.duplicate_suspected` | `I-04`, `C-06` |
| `CHK-07` | `relation` | `content/**/*.md`, `collections.json` | `media.delete_blocked_by_reference`, `collection.delete_blocked_by_page`, `collection.has_children` | `I-04`, `I-11` |
| `CHK-08` | `relation` | `content/works/*.md` (`kind='series'`) | `work.missing_asset`, `work.cover_not_in_members`, `work.series_single_member` | `I-06`, `I-08` |
| `CHK-09` | `relation` | `content/pages/*.md`, `collections.json`, `project.json` (`navigation`) | `page.module_follow_missing`, `page.detail_preset_multiple`, `page.nav_missing_page`, `page.catalog_target_missing`, `page.nav_missing_translation` | `I-09`, `I-10`, `I-11` |
| `CHK-10` | `source` | `project.json`, template/block contracts, `ui-tokens` | `project.*` (3) + `template.*` (17) | `G2-19`, `I-12` |
| `CHK-11` | `source` | `schemaVersion`, `.lock`, Git state | No code; returns `Result.ok=false` (`readonly` / `locked`) | `C-14` |
| `CHK-12` | `publish` | `dist/<locale>/site-manifest.json`, output bytes, `sitemap.xml`, 5 scopes | `build.*` (4) + reuses `CHK-06..09` | `C-08`, `M07-R04`, `M07-R08` |

## 4. Read-Only Executability & Execution Pipeline (§6–§7)

- **All 12 rules execute 100% read-only**: zero writes to disk, zero builds, zero `.lock` acquisition, zero on-disk check cache (in-memory only).
- **Short-circuit execution order**:
  1. Read 5-scope snapshot (`check.rule_crashed` on IO error)
  2. Zod parse (`errorKind: 'schema'`)
  3. Gate (`CHK-10` / `CHK-11` readonly/lock check)
  4. Relation rules (`CHK-06`–`CHK-09`)
  5. Save rules (`CHK-01`–`CHK-05`)
  6. **Post-check anti-race fingerprint verification**: re-hash snapshot inputs; if changed mid-check, discard conclusions as `check.result_stale`
  7. Artifact verification (`CHK-12`, publish level only)

## 5. W16 Block & Stage-4 Coverage (`§11`, `ADR-0061` / `ADR-0069`)

- **Save**: `schemaVersion=2`, `layout.mode`, block versions/variants, `params` schema, same-family constraints (`block.incompatible`, `block.params_invalid`).
- **Relation**: collection/work/asset/text/link target existence, detail context (`block.binding_missing`).
- **Source**: `block.json` file closure, SHA-256 digests, CSS AST scoping, `blocks/` custom block HTML/CSS/AST-guarded `script.mjs` (`ADR-0093`), official `host-reviewed` scripts (`ADR-0099`).
- **Publish**: `contentRequirements` min/preferred/max validation and neutral fallback acknowledgement (`block.content_insufficient`, `block.empty`, `block.overflow`, `block.fallback_unconfirmed`).
- All stages share a single `sourceSnapshot`; `instance` targets map to `page` (no new `block` target kind).
