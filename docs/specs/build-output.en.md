---
title: Build Output & Fingerprints (English Reference)
summary: dist/ structure, site-manifest.json fields, 5-scope canonical SHA-256 fingerprints, staleness detection, image derivation, publish-record.json, and PSB_WEB_ROOT (G-08)
status: frozen
updated: 2026-12-08
sources:
  - docs/specs/build-output.md
---

# Build Output & Fingerprints (`G-08` · English Reference)

> English reference mirror of [`build-output.md`](build-output.md). When in doubt, the frozen Simplified Chinese specification remains the single source of truth.

## 1. Architectural Constraints (`C1`–`C8`)

| # | Constraint | Consequence |
| --- | --- | --- |
| C1 | One self-contained output per locale (`D-018`) | `dist/<locale>/` has its own address snapshot, nav, and `site-manifest.json` |
| C2 | Per-locale address namespaces (`D-021`) | Cross-locale links resolve by `pageId`, never by slug inference |
| C3 | Reachable closure only (`M06-R01`) | Unpublished library photos never enter `dist/`; `--exclude` filters before closure calculation |
| C4 | Preview is physically isolated from formal output | Preview writes `dist/.preview/<locale>/`; `publish` always runs a fresh build (never promotes `.preview/`) |
| C5 | Fingerprinted conclusions (`M07-R04`) | `site-manifest.json` stores 5-scope input digests so staleness is verifiable read-only |
| C6 | Withdrawn & moved pages (`M06-R05`) | Both emit static HTML (`noindex`), appear in manifest, and **never** auto-redirect |
| C7 | Pure static export (`D-004`) | Zero server runtime required; no server-side rewrite assumptions |
| C8 | Arbitrary subpath deployment | All internal URLs are relative by default, or prefixed uniformly by `project.site.basePath` (`D-068`) |

## 2. `dist/` Directory Structure

```text
dist/
├─ .preview/<locale>/              # Preview-only build (disposable, never published)
├─ .staging/<locale>-<buildId>/    # Atomic staging directory
├─ .trash/<locale>-<ts>/           # Previous formal build (keeps latest 1 for rollback)
├─ build-index.json                # Local index cache (reconstructible from site-manifest.json)
└─ <locale>/                       # Self-contained deployable static site
   ├─ index.html                   # Homepage
   ├─ <slug>/index.html            # Regular pages, work detail pages, moved-alias, withdrawn
   ├─ assets/
   │  ├─ <sha12>-<w>.webp / .avif  # Content-addressed derived images (originals never enter dist/)
   │  └─ <sha256>.css / .mjs / .js # Scoped block CSS, enhancement scripts, on-demand three.min.js
   ├─ site-manifest.json           # Self-verifying build manifest (§3)
   ├─ publish-record.json          # Formal publish record (formal output only, §6)
   ├─ sitemap.xml                  # Excludes indexable=false pages
   └─ robots.txt
```

## 3. `site-manifest.json` & Per-Artifact Records

Per-locale manifest at `dist/<locale>/site-manifest.json`:

- Top-level fields: `schemaVersion` (`1`), `toolVersion`, `renderContractVersion` (`3 | 4`), `builtAt` (display only—**never** hashed), `buildId` (`ulid`), `locale`, `sourceLocale`, `preset`, `presetDigest`, `site: { name, author, basePath }`, `pages: PageArtifact[]`, `assets: AssetArtifact[]`, `sourceFingerprints: Record<Scope, sha256>`, `inputCounts: { works, assets, pages, collections }`, `warnings?: Record<code, number>`.
- `PageArtifact`: `{ id, kind: 'page' | 'detail' | 'moved-alias' | 'withdrawn', path, address, title, bytes, sha256, inputDigest, inputs: { path, sha256 }[], indexable, hreflang }`.
- `AssetArtifact`: `{ assetId, sha256, width, height, files: { path, w, format, bytes, sha256 }[], usedBy: ulid[] }`.

## 4. `sourceFingerprints` Algorithm (§4)

1. **Normalization**:
   - Line endings normalized to `LF` (`\r\n` / `\r` → `\n`); UTF-8 without BOM.
   - JSON serialized via `canonicalJson` (object keys sorted by UTF-16 code unit order; array order preserved; no whitespace).
   - Markdown hashed after LF normalization without reformatting.
2. **Five Scopes (`Scope`)**:
   - `content`: `content/**/*.md`, `content/*.json` (`assets.json`, `collections.json`).
   - `project`: `project.json`.
   - `templates`: active preset/style-family/custom `blocks/` files & digests (`D-273`, `ADR-0093`).
   - `renderer`: `sha256Hex("v1\n" + renderContractVersion + "\n" + toolVersion + "\n")`.
   - `assets`: union of `assets.json` `(path, sha256)` and on-disk `(size, mtime)` (`ADR-0002`); publish checks re-hash actual included originals.
3. **Digest aggregation**: `scopeDigest(entries)` sorts entries by `path` and hashes `"v1\n" + lines.join("\n") + "\n"`. Per-page `inputDigest` uses the exact same `pageDigest(inputs)` over files actually read while rendering that page.

## 5. Read-Only Staleness & Image Derivation (§5–§9)

- **Freshness states** (`ArtifactFreshness`):
  - `{ state: 'fresh' }`: all 5 scopes match.
  - `{ state: 'stale', scopes: Scope[] }`: one or more scopes changed (`renderer` change invalidates the whole build).
  - `{ state: 'unknown', reason: 'tool-version' | 'schema-version' }`: manifest version or `toolVersion` differs.
- **Image derivation (§7)**:
  - Resize only—never crop; preserve color space (`sRGB`, no filters).
  - Width ladder: fixed widths `480`, `960`, `1440`, `2160` plus `cap = min(origWidth, preset.maxWidth, 2560)` (up to 4 widths, never upscale).
  - Primary formats: `webp` + `avif` (`jpeg` only when `preset.legacyJpeg === true`).
  - Named `<sha256[:12]>-<w>.<ext>` (cache-busted by content hash).
- **`moved-alias` & `withdrawn` (§9)**:
  - `moved-alias`: emitted at `<old-slug>/index.html` when `id`'s previous manifest slug differs from current slug (retains up to 2 recent publishes per `D-034`); links to new slug; **meta refresh / JS redirect forbidden**; `indexable: false`.
  - `withdrawn`: emitted at `<slug>/index.html` for withdrawn pages/works or deleted-page tombstones (`ADR-0038` / `ADR-0041`); shows withdrawn notice with **no** forward link; `indexable: false`.

## 6. Publish Record, `psb verify`, Render Contract v4 & `PSB_WEB_ROOT` (§10–§15)

- **`publish-record.json`**: `{ publishId, buildId, publishedAt, previousPublishId, manifestDigest, blocking: { code, pageId, target, decision, origin: 'user' | 'rule' }[], excluded: { kind, id, code }[] }`.
- **`psb verify` (§11, read-only)**: validates manifest schema, directory name === `locale`, byte/SHA-256 integrity of every `pages[].path` and `assets[].files[]`, consistent link policy (relative vs. `basePath`), `moved-alias`/`withdrawn` rules, `sitemap.xml` exclusion of `indexable=false`, and recomputes all 5 scope digests.
- **Render Contract v4 & strict CSP (`ADR-0096` / `ADR-0099`)**:
  - Externalized hashed `.css` (theme tokens, 40 button kits, 32 heading lockups, seams) and `.mjs` (`scroll-transitions.mjs` emitted only when at least one block uses `scrollTransition !== 'none'`; `three.min.js` emitted only when at least one ready block declares `runtimeAssets: ['three']`; locale-switcher progressive enhancement `.mjs` emitted only when `header-dropdown` is rendered on multi-locale pages per `ADR-0105`).
  - Zero `'unsafe-inline'` scripts or `<style>` tags: `default-src 'none'; img-src 'self'; font-src 'self'; style-src-elem 'self'; script-src 'self'; connect-src 'none'`.
- **Self-hosted `PSB_WEB_ROOT` (`ADR-0097` / `D-292`)**: copies verified formal build to `PSB_WEB_ROOT/releases/.staging-<publishId>/` → renames to `releases/<publishId>/` → atomically swaps `PSB_WEB_ROOT/current` symlink, keeping the latest **`K = 3`** releases (`PSB_KEEP_RELEASES`) for instant `POST /api/publish/rollback`.
- **Deploy-ready ZIP export root layout (`ADR-0105` / `D-306`)**: `<project>/dist/<locale>/` on disk remains unchanged; `psb export` / `POST /api/export` flattens a single-locale site (`formal.locales.length === 1 && project.site.locales.length === 1`) directly to the ZIP root (`index.html`, `assets/`, `.nojekyll`, `_headers`), and for multi-locale exports places `<locale>/` subdirectories plus a zero-script strict-CSP (`style-src-elem 'sha256-...'`) gateway `index.html`, `.nojekyll`, and `_headers` at the ZIP root.
