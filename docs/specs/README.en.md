---
title: Specifications Index (English Reference)
summary: Index of preparations G-01 to G-12, dependency order, field ownership, and closed open questions
status: living
updated: 2026-12-21
sources:
  - docs/specs/README.md
  - docs/adr/0119-cli-surface-session-end-tiered-publish-and-spec-reconciliation.md
---

# Specifications Index (English Reference)

> English reference mirror of [`README.md`](README.md). When in doubt, the Simplified Chinese specification index remains the single source of truth.

## 1. How to Read

- **First-release entry points** follow `ADR-0082` / `D-233`: the packaged desktop/self-hosted app creates standalone sites directly; this repository is the tool source, not a site workspace; both entry points produce the same current v2 project format. Site skills live inside each site directory while command implementations live in the tool.
- **Single current format**: new sites write `schemaVersion: 2` directly (`ADR-0081` / `D-232`). Legacy `v1` reading remains read-only compatible; `folio-*` style families, 9 `v1` templates, and `v1 → v2` migration channels were retired per [`ADR-0101`](../adr/0101-retire-v1-templates-and-folio-families.md) (`D-302`).
- Read in order: (1) check the dependency graph in §3 to see downstream impact; (2) check §4 **Field Ownership** to confirm where a fact is authoritatively defined; (3) open the owning specification.
- Project progress lives solely in [`docs/ROADMAP.md`](../ROADMAP.md).

## 2. Specification Inventory (`G-01`–`G-12`)

| ID | File | English Mirror | Status | Scope Summary |
| --- | --- | --- | --- | --- |
| G-01 | [`data-model.md`](data-model.md) | [`data-model.en.md`](data-model.en.md) | **frozen** | Entities, fields, 12 invariants (`I-01`–`I-12`), v2 block model, Stage 4 bindings/theme, HEIC & 8 RAW MIMEs |
| G-02 | [`project-layout.md`](project-layout.md) | [`project-layout.en.md`](project-layout.en.md) | **frozen** | User project directory layout, Git tracking boundaries, `.lock`, `.drafts/`, `.trash/`, `exports/`, `blocks/`, `.studio/` |
| G-08 | [`build-output.md`](build-output.md) | [`build-output.en.md`](build-output.en.md) | **frozen** | `dist/` structure, `site-manifest.json`, 5-scope canonical SHA-256 fingerprints, staleness, derived images, `publish-record.json`, `PSB_WEB_ROOT` |
| G-03 | [`diagnostics.md`](diagnostics.md) | [`diagnostics.en.md`](diagnostics.en.md) | **frozen** | 62 diagnostic codes across 12 segments (`address`..`migration`), severity, `params`, `target`, `evidence` |
| G-04 | [`checks.md`](checks.md) | [`checks.en.md`](checks.en.md) | **frozen** | 4 check levels (`save`/`relation`/`source`/`publish`), 12 rules (`CHK-01`–`CHK-12`), `Conclusion` shape, read-only execution |
| G-05 | [`template-contract.md`](template-contract.md) | [`template-contract.en.md`](template-contract.en.md) | **frozen** | 10 closed slots, tokens, CSS/image/link rules, swap compatibility, `renderer.mjs` sandbox, Render Contract v3/v4, official & custom blocks |
| G-06 | [`skill-commands.md`](skill-commands.md) | [`skill-commands.en.md`](skill-commands.en.md) | **frozen** | `psb` CLI command surface (12 top-level commands: 18 core/content commands + `session` + `deploy-check`/`mcp`/`proto`), 7 exit codes (`0`–`6`), 9 `errorKind`s, stdout JSON envelope, lock semantics |
| G-07 | [`docs/architecture/packages.md`](../architecture/packages.md) | — | **frozen** | 13 workspace packages, layer dependency matrix, forbidden edges (`F1`–`F9`) |
| G-09 | [`docs/dev/testing.md`](../dev/testing.md) | — | **frozen** | Test tiers, `typical` / `broken` / `minimal` fixtures, E2E & visual baseline policy |
| G-10 | [`docs/dev/toolchain.md`](../dev/toolchain.md) | — | **frozen** (versions) | Pinned Node 24.11.1, pnpm 12.14.0, TypeScript 6.0.3, dependency admission rules |
| G-11 | [`CONTRIBUTING.md`](../../CONTRIBUTING.md) | — | **living** | Governance, CLA, PR/commit workflow |
| G-12 | [`performance.md`](performance.md) | [`performance.en.md`](performance.en.md) | **frozen** | 4 measurable budgets (`B-01` ≤90s, `B-02` ≤2s, `B-03` ≤1GB, `B-04` ≤1.5s), benchmark machine & 110% threshold |

## 3. Dependency Graph

Arrow direction means "when upstream changes, downstream must follow":

```text
G-01 Data Model
 ├─→ G-02 Project Layout      (entities determine file placement)
 │    └─→ G-08 Build Output   (layout determines artifact inputs)
 ├─→ G-05 Template Contract   (module/block types derive from G-01)
 └─→ G-04 Check Rules         (invariants I-01..I-12 drive rule predicates)

G-03 Diagnostic Codes ←→ G-04 Check Rules    (rules emit registered codes only)
G-02 + G-03 → G-06 Skill Commands            (exit codes map cleanly to Result/diagnostics)
G-01 + G-08 → G-12 Performance Budgets       (defines what a full build/import covers)
G-07 Package Interfaces ← G-01 / G-02 / G-08 (signatures project from the three core specs)
G-06 + G-07 → G-09 Testing Strategy          (contract cross-points define contract & E2E tests)
```

## 4. Field Ownership (Single Source of Truth)

| Topic | Authoritative File | Rule for Other Documents |
| --- | --- | --- |
| Entities, fields, validity invariants | `data-model.md` | Cite `data-model §x`; never copy field tables |
| `project.json` placement, filenames, directories | `project-layout.md` | Do not redefine directory-tree fields elsewhere |
| `dist/` layout, manifest fields, fingerprint rules | `build-output.md` | Do not redefine hashing/canonicalization elsewhere |
| Decision IDs (`D-0xx`), hard constraints (`C-0x`) | [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md) | Cite by ID only |
| Diagnostic `code` & `severity` | `diagnostics.md` (G-03) | Rules reference `code` only |
| Check levels, blocking semantics, staleness | `checks.md` (G-04) | Cite rule IDs (`CHK-xx`) without restating semantics |
| Template/block capabilities, slots, swap rules | `template-contract.md` (G-05) | Do not restate closed slots or compatibility rules |
| CLI command names, flags, exit codes | `skill-commands.md` (G-06) | Reference G-06; never invent flags |
| Package exports & dependency edges | [`docs/architecture/packages.md`](../architecture/packages.md) (G-07) | Cite package entrypoints only |
| Test tiers & fixture definitions | [`docs/dev/testing.md`](../dev/testing.md) (G-09) | Reference G-09 tiers |
| Performance caps & measurement protocol | `performance.md` (G-12) | Reference `B-01`..`B-04` without altering caps |

## 5. Closed Open Questions & W16/Stage-4 Supplements

- All 68 original draft open questions (`Q-01`–`Q-06`, `L-Q01`–`L-Q08`, `B-Q01`–`B-Q09`, `T-Q01`–`T-Q10`, `C-Q01`–`C-Q05`, `D-Q01`–`D-Q05`, `S-Q01`–`S-Q07`, `P-Q01`–`P-Q07`, `TS-Q01`–`TS-Q10`) were closed and frozen into their respective specifications (`ADR-0001`–`ADR-0005`, `ADR-0014`).
- `ADR-0061` added versioned **W16 supplements** across the frozen specs covering `StyleFamily`, `BlockDefinition`, `BlockInstance`, `PageComposition`, `blocks/`, `Render Contract v3/v4` (`ADR-0096`, `ADR-0099`, `ADR-0100`), HEIC/RAW import (`ADR-0098`), and self-hosted single-admin mode (`ADR-0097`), while preserving `status: frozen` discipline (any change requires an accepted ADR + `D-NNN` entry in `docs/ARCHITECTURE.md`).
