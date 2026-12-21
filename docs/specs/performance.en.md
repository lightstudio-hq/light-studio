---
title: Performance Budgets (English Reference)
summary: G-12 measurable budgets for 50-image import (<=90s), single-image derivation (<=2s), peak RSS memory (<=1GB), and preview first paint (<=1.5s)
status: frozen
updated: 2026-10-31
sources:
  - docs/specs/performance.md
---

# Performance Budgets (`G-12` · English Reference)

> English reference mirror of [`performance.md`](performance.md). When in doubt, the frozen Simplified Chinese specification remains the single source of truth.

## 1. Scope

This contract governs four user-facing latency and resource caps: **importing 50 photos, deriving variants for one photo, peak RSS memory during import/build, and preview time-to-interactive**. All four numbers are hard upper bounds, not aspirational targets.

## 2. Budget Table (`B-01`–`B-04`)

| ID | Operation | Cap | Start | Stop | Measurement Conditions |
| --- | --- | --- | --- | --- | --- |
| **B-01** | Import 50 photos | **≤ 90s** | User confirms import | All 50 assets appear in library with thumbnails ready | 50 × 24MP JPEGs (~8 MB each), cold start, empty project, original copy + SHA-256 + metadata + 480w thumbnail (**excludes** full variant derivation) |
| **B-02** | Single-image derivation | **≤ 2s** (per photo) | Derivation starts for that photo | All derived widths written (`480 / 960 / 1440` + cap, `≤ 4` widths, `D-045`) | Same 24MP JPEG with `assets/public/` cleared; excludes queue wait |
| **B-03** | Peak memory (RSS) | **≤ 1GB** | Operation starts | Operation ends | Max across `B-01` and full `typical` fixture build; sampled per §3.3 |
| **B-04** | Preview first paint | **≤ 1.5s** | User clicks Preview | First screen interactive (DOM ready + above-the-fold images decoded) | `typical` fixture (5 works / 30 photos), variants ready, app running (warm), writes `dist/.preview/` |

- `B-01` (thumbnail-only import) and `B-02` (background/on-demand full derivation) are intentionally decoupled so importing 50 photos does not wait 100s.
- `B-03` reserves half of an 8 GB reference machine for the OS, browser, and user editors.

## 3. Measurement Protocol

### 3.1 Reference Machine
- **OS**: Windows 11 (Linux/macOS logged for reference only, not gating)
- **CPU / RAM / Disk**: 4 physical cores (≤ 8 threads) / 8 GB RAM / SATA or NVMe SSD (no HDD/SMB)
- **Runtime**: Node matching `.node-version` (`24.11.1`)
- **Power & noise**: Balanced+ power plan (plugged in), real-time AV scan excluded, no competing builds/video

### 3.2 Timing & Memory Sampling
- Measure with `performance.now()` (never `Date.now()`), taking the **median of 3 runs** without pre-warming cold-start scenarios (`B-01`, `B-04`).
- Exclude interactive user confirmation waits and lock contention (`M09-R03`).
- Sample `process.memoryUsage().rss` every 50 ms (plus Electron main + renderer RSS via `app.getAppMetrics()`).
- **Leak check**: importing 3 consecutive batches of 50 images must not raise end-of-batch RSS by > 100 MB between batch 1 and batch 3.

### 3.3 Where Measurements Run
- Performance tests are **excluded from `pnpm check`** to avoid noisy CI failures across varying runners.
- Run manually via `pnpm perf:measure` (`scripts/measure-performance.mjs` → `tests/perf/measure.test.ts`), recording hardware & results under `docs/records/`.

## 4. Inherited Auxiliary Budgets

| Item | Cap | Authoritative Source |
| --- | --- | --- |
| Template compiled CSS size | `<= 200 KB` (excluding `assets/`) | [`template-contract.en.md`](template-contract.en.md) (`template.style_budget`, warning) |
| Bundled template font total | `<= 2 MB`, `.woff2` only | [`template-contract.en.md`](template-contract.en.md) (`T-Q03`) |
| Unit test suite budget | `<= 2s` per file, `<= 60s` total | [`docs/dev/testing.md`](../dev/testing.md) §3.1 |

## 5. Exceeding Budgets & Enforcement

1. **Threshold**: `> 110%` of cap blocks release (must fix or file ADR); `105%–110%` records a warning in `docs/records/`.
2. **Profile before optimizing**: break down copy / SHA-256 / decode / resize / encode / write before proposing changes.
3. **Never relax numbers to pass**: changing `90s` to `120s` requires an accepted ADR explaining why the original budget was invalid.
4. **Never average away tail latency**: a 1.7s average can hide slow HEIC/RAW tails; per-item and batch caps apply independently.

## 6. W16 Block Resource Measurement Dimensions (`ADR-0061`)

Without relaxing `B-01`–`B-04` or `<= 2 MB` woff2 limits, W16 tracks per-page CSS/JS/font byte closures, request counts, font load wait, block count, asset deduplication hit rate, enhancement init time, build RSS, and SSR fallback availability separately from total library size (never conflate total library CSS size with single-page payload).
