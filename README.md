[English](README.md) | [简体中文](README.zh-CN.md) | [Public Roadmap](https://github.com/lightstudio-hq/light-studio/issues/84)

<p align="center">
  <img src=".github/assets/banner.png" alt="Light Studio Banner" width="100%" />
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-d4b275?style=flat-square" alt="License: AGPL-3.0" /></a>
  <a href=".node-version"><img src="https://img.shields.io/badge/Node-24%20LTS-3c873a?style=flat-square" alt="Node 24 LTS" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/pnpm-12-f69220?style=flat-square" alt="pnpm 12" /></a>
  <a href="apps/site-runtime/style-families"><img src="https://img.shields.io/badge/Blocks-597%20%C2%B7%20616%20Variants-1f6feb?style=flat-square" alt="Blocks 597 · 616 Variants" /></a>
  <a href="packages/i18n"><img src="https://img.shields.io/badge/i18n-zh--CN%20%7C%20zh--TW%20%7C%20en%20%7C%20ja-6e7681?style=flat-square" alt="i18n zh-CN | zh-TW | en | ja" /></a>
  <a href="https://github.com/lightstudio-hq/light-studio/issues/84"><img src="https://img.shields.io/badge/Roadmap-v0.2--v0.3-1d76db?style=flat-square" alt="Public Roadmap v0.2–v0.3" /></a>
</p>

**Light Studio（光影工坊）** is a **local-first, Git-backed, zero-dependency static photography portfolio builder**—manage photo originals on your own disk, compose editorial galleries visually in Studio or with an AI coding agent via the `psb` CLI, and export pure static websites you can host anywhere.

---

## Why Light Studio

Photographers who want full control over their portfolio usually hit three walls: SaaS builders lock your photos and layout into monthly subscriptions, custom code is hard to maintain as series grow, and AI-generated one-off sites drift without structure or repeatable checks.

Light Studio keeps your content, history, and output on one verifiable pipeline:

- **Local Photo Originals & Camera RAW Support**: Import JPEG, PNG, WebP, TIFF, Apple **HEIC/HEIF** (full pixel decode via `libheif-js`), and **8 camera RAW formats** (`.dng`, `.cr2`, `.cr3`, `.nef`, `.arw`, `.raf`, `.orf`, `.rw2` via fast embedded-preview extraction), deduplicated by SHA-256 content hash.
- **Privacy by Default (EXIF GPS Stripping)**: `exifr` runs with `gps: false` and forces `location: null` during extraction, and derived WebP/AVIF output strips original EXIF metadata by default—GPS coordinates never enter public site artifacts.
- **Zero-External-Network Static Output & Strict CSP**: Exports self-contained per-locale `dist/<locale>/` HTML/CSS/WebP/AVIF bundles with zero remote fonts, zero third-party trackers, and strict `script-src 'self'` CSP (zero `'unsafe-inline'`). Three.js (r170) is bundled offline and emitted **only** on pages with an active 3D block.
- **Non-Destructive Editorial Layout & Custom Blocks**: Switch block variants, 40 site button kits, 32 heading lockups, 5-field site themes, and site-private custom blocks (`blocks/<id>/<version>/` with AST-guarded `script.mjs`) without losing works, copy, or URLs.

> **Your Originals & `.tar.gz` Full-Project Backup**
>
> Original photos stay on your disk under `assets/originals/` (excluded from Git by default and **never** copied into public `dist/` exports). Your formal site history lives in `project.json`, `content/`, `blocks/`, `compositions/`, `migrations/`, `.agents/`, and `.git/`. To migrate a site between Desktop (Windows/macOS) and a self-hosted server or archive everything safely, use full-project `.tar.gz` backup & 3-step chunked restore (`POST /api/backup/archive` and `/api/backup/restore/*`), which bundle `project.json`, `.gitignore`, `.gitattributes`, `AGENTS.md`, `content/`, `assets/originals/`, `blocks/`, `compositions/`, `migrations/`, `.agents/`, and optional `.git/` together.

---

## Current Style Families & Mainline Status

| Style Family | Status | Blocks & Variants | Official Compositions | Notes |
| --- | --- | --- | --- | --- |
| `swiss-editorial` | **Production** | **270 blocks** / **279 variants** (9 expanded `S1`–`S9`) | 6 official compositions | Crisp paper-white editorial grids, rules, and catalog layouts |
| `soft-minimal` | **Production** | **327 blocks** / **337 variants** (10 expanded `M1`–`M10`) | 6 official compositions | Soft rounded gallery cards, generous whitespace, uncropped aspect preservation |
| **Production Total** | **2 official families** | **597 official blocks · 616 variants** | **12 compositions · 5 site recipes + `blank`** | **40** button kits · **32** section heading styles · 4 locales (`zh-CN`, `zh-TW`, `en`, `ja`) |

- **Official style-family scope**: Light Studio focuses exclusively on maintaining its two existing production official families (`swiss-editorial` and `soft-minimal`). We have no plans to add a third official family or expand official block variants; creative customization flows through site-private custom blocks (`blocks/<id>/<version>/`), upcoming portable custom block packages ([`#77`](https://github.com/lightstudio-hq/light-studio/issues/77)), and offline custom fonts ([`#78`](https://github.com/lightstudio-hq/light-studio/issues/78)). See the [Public Roadmap (`#84`)](https://github.com/lightstudio-hq/light-studio/issues/84) for details.
- Official site starter recipes (**5 official recipes + `blank`**): `swiss-editorial-portfolio` (default), `soft-minimal-gallery`, `darkroom-narrative`, `swiss-exhibition-chronicle`, `soft-minimal-monograph`, plus `blank`.
- Legacy `folio-paper`, `folio-gallery`, 9 `v1` static templates, `photography-portfolio`, and `v1 → v2` migration routes were formally retired per [`ADR-0101`](docs/adr/0101-retire-v1-templates-and-folio-families.md) (`D-302`); read-only `v1` project loading remains supported.

---

## Visual Showcase

### 1. Local Visual Workbench (`apps/studio`)

| Three-Pane Page Editor & Variant Inspector | Interactive Darkroom Block Live Preview |
| --- | --- |
| ![English Studio Workbench](.github/assets/studio-workbench-en.png) | ![Studio Live Block Preview Modal](.github/assets/studio-preview-modal-en.png) |
| *Left: searchable official block library (597 total across styles & categories; 515 Home-compatible shown in the Home editor); center: live site canvas; right: variant selector, preview thumbnail, parameters, and bindings.* | *Zero-write interactive block preview modal with dark/light tone and `1200` / `390` viewport toggles (showing `compare-diagonal-wipe` split comparison).* |

### 2. Production Static Exports (`swiss-editorial` & `soft-minimal`)

| Swiss Editorial (`swiss-editorial`) | Soft Minimal (`soft-minimal`) |
| --- | --- |
| ![Swiss Editorial Export](.github/assets/style-swiss-editorial.png) | ![Soft Minimal Export](.github/assets/style-soft-minimal.png) |
| *Paper-white diptych plinth hero, EXIF plate index, and uncropped multi-column editorial catalog—exported completely offline.* | *Soft minimal curtain split hero with numbered chapter rail, uncropped cards, generous whitespace, and native `ja` locale output.* |

---

## Three Ways to Get Started

### Path 1: Desktop App — Windows & macOS (`apps/desktop`)

- **For Photographers (Direct Download — No Node.js or CLI Required)**: Download from **GitHub Releases**:
  - **Windows (`x64`)**: `LightStudio-<version>-x64.exe` (NSIS installer) or `LightStudio-<version>-x64-portable.exe` (portable edition), shipping with bundled MinGit and offline Three.js assets.
  - **macOS (`arm64` Apple Silicon & `x64` Intel)**: `LightStudio-<version>-arm64.dmg` / `.zip` or `LightStudio-<version>-x64.dmg` / `.zip` (unsigned builds; uses system Git/Xcode Command Line Tools and ships with offline Three.js assets).
- **For Developers (Run or Package from Source)**:

```bash
corepack enable
pnpm install
pnpm desktop
# Or build a local Windows/macOS package under apps/desktop/release/:
pnpm package
```

### Path 2: Self-Hosted Single-Admin Web Studio (`PSB_RUNTIME_MODE=server`)

Deploy the exact same headless kernel + Studio UI (`/admin/` + `/api/*`) behind Nginx (`deploy/docker-compose.yml`) or Caddy automatic HTTPS (`deploy/docker-compose.caddy.yml` + `deploy/Caddyfile.example`, [`ADR-0097`](docs/adr/0097-self-hosted-single-admin-mode.md)):

- **Empty-directory cold-start wizard**: Boot pointing at an empty workspace with `PSB_RUNTIME_MODE=server` and `PSB_SETUP_CODE`, set your admin password via the browser wizard, and choose a starter recipe or restore an archive.
- **3-step chunked `.tar.gz` backup & restore**: Export complete `.tar.gz` site archives or restore in 4 MB chunks (1024-based) with streaming verification and automatic derived-image rebuilding.
- **Atomic publishing via `PSB_WEB_ROOT`**: Publishes verified static builds to `PSB_WEB_ROOT/releases/<publishId>/` and atomically swaps `PSB_WEB_ROOT/current`, retaining the latest `K = 3` releases for instant rollback.
- **Protected Remote HTTP MCP (`/api/mcp`)**: In addition to local stdio `psb mcp`, self-hosted server mode supports remote AI clients over HTTP JSON-RPC `/api/mcp` protected by scoped Bearer tokens (`read-only` / `read-write`, expiry, rate limiting, and audit logs per [`ADR-0115`](docs/adr/0115-remote-mcp-security-hardening-and-token-governance.md)).

### Path 3: Source CLI, 30-Second Demo Sandbox & AI Collaboration (`psb` + `.agents/skills/`)

Initialize an empty external folder (never use the tool repository root as a site workspace) or spin up the 30-second sample site sandbox:

```bash
corepack enable
pnpm install

# 30-second demo sandbox (preloads 8 real sample photos into tests/.tmp/demo-site):
pnpm demo:prepare --reset

# Or initialize a new blank v2 site (or pass --site-template swiss-editorial-portfolio):
pnpm psb init --root /absolute/path/to/my-site --name "My Portfolio"
# Optional: import photos at initialization (JPEG/PNG/WebP/TIFF/HEIC/8 RAW):
pnpm psb init --root /absolute/path/to/my-site --name "My Portfolio" --assets /path/to/photos

# Open that site in Web Studio:
pnpm studio --project /absolute/path/to/my-site
```

- `psb init` installs **19 photographer site-building skills** into `<site>/.agents/skills/` (`psb-site` entry rules + 18 task cards, in both `SKILL.md` and `SKILL.en.md`), so AI assistants work through structured `psb` JSON commands and advisory `.lock` sessions.
- Add bespoke sections under `<site>/blocks/<block-id>/<version>/` following [`.agents/skills/psb-custom-block/SKILL.en.md`](.agents/skills/psb-custom-block/SKILL.en.md) with CSS AST scoping and AST-guarded `script.mjs`.

---

## Monorepo Architecture & Package Boundaries

```text
apps/
  desktop/          # Windows & macOS (arm64/x64) Electron shell (local kernel + Studio UI + Windows MinGit)
  studio/           # Web Studio server & React UI (Desktop + PSB_RUNTIME_MODE=server)
  site-runtime/     # Static runtime, offline Three.js r170, and style-families/ (597 official blocks)
packages/           # 13 pure-ESM workspace packages:
  core-schema       # L0: Zod schemas, primitives, 62 diagnostic shapes (zod-only runtime dep)
  ui-tokens         # L0: CSS design tokens & breakpoint constants
  i18n              # L0+: 4-locale dictionaries (zh-CN, zh-TW, en, ja) & BCP-47 fallback
  media             # L1: sharp derivation, libheif-js HEIC decode, 8 RAW extractors, EXIF (gps: false)
  project-io        # L2: v2/v1-readonly project IO, atomic write, .lock, .trash, canonicalJson
  git-service       # L2: Serialized Git commits & repository guards
  templates         # L3: Style-family/block/custom-block loaders, CSS/AST script guards, theme catalog
  checks            # L4: 12 pure-function rules (CHK-01..CHK-12)
  validation        # L5: Snapshot orchestration & tiered check runner
  compose           # L6: Closure computation, binding resolution, 5-scope digests, site manifest
  site-runtime      # L7: SSR block HTML renderer, strict CSP & externalized CSS/JS assembly
  skill-cli         # L8: Headless `psb` CLI (12 top-level commands: 18 core/content + `session` + `deploy-check`/`mcp`/`proto`)
  ui-kit            # L9: Base UI + TanStack studio components (consumes ui-tokens only)
```

Boundary gates run automatically on every `pnpm check`: `packages/*` never import `apps/*`; `site-runtime` never imports `studio`; `ui-kit`/`ui-tokens` never import domain packages; `core-schema` has zero runtime dependencies beyond `zod`.

---

## Documentation Map

| Area | English | Simplified Chinese |
| --- | --- | --- |
| Project Overview | [README.md](README.md) | [README.zh-CN.md](README.zh-CN.md) |
| Contributing Guide | [CONTRIBUTING.md](CONTRIBUTING.md) | [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md) |
| Specs Index (`G-01`–`G-12`) | [docs/specs/README.en.md](docs/specs/README.en.md) | [docs/specs/README.md](docs/specs/README.md) |
| Data Model (`G-01`) | [docs/specs/data-model.en.md](docs/specs/data-model.en.md) | [docs/specs/data-model.md](docs/specs/data-model.md) |
| Project Layout (`G-02`) | [docs/specs/project-layout.en.md](docs/specs/project-layout.en.md) | [docs/specs/project-layout.md](docs/specs/project-layout.md) |
| Build Output & Fingerprints (`G-08`) | [docs/specs/build-output.en.md](docs/specs/build-output.en.md) | [docs/specs/build-output.md](docs/specs/build-output.md) |
| Diagnostic Codes (`G-03`) | [docs/specs/diagnostics.en.md](docs/specs/diagnostics.en.md) | [docs/specs/diagnostics.md](docs/specs/diagnostics.md) |
| Check Rules (`G-04`) | [docs/specs/checks.en.md](docs/specs/checks.en.md) | [docs/specs/checks.md](docs/specs/checks.md) |
| Template & Block Contract (`G-05`) | [docs/specs/template-contract.en.md](docs/specs/template-contract.en.md) | [docs/specs/template-contract.md](docs/specs/template-contract.md) |
| Skill CLI Commands (`G-06`) | [docs/specs/skill-commands.en.md](docs/specs/skill-commands.en.md) | [docs/specs/skill-commands.md](docs/specs/skill-commands.md) |
| Performance Budgets (`G-12`) | [docs/specs/performance.en.md](docs/specs/performance.en.md) | [docs/specs/performance.md](docs/specs/performance.md) |
| Site-Building Skills (19 cards) | [psb-site](.agents/skills/psb-site/SKILL.en.md) · [psb-custom-block](.agents/skills/psb-custom-block/SKILL.en.md) · [psb-audit](.agents/skills/psb-audit/SKILL.en.md) | [psb-site](.agents/skills/psb-site/SKILL.md) · [psb-custom-block](.agents/skills/psb-custom-block/SKILL.md) · [psb-audit](.agents/skills/psb-audit/SKILL.md) |
| Architecture & Package Matrix (`G-07`) | — | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/architecture/packages.md](docs/architecture/packages.md) · [docs/architecture/studio-http.md](docs/architecture/studio-http.md) |
| Toolchain, Testing & Roadmap | — | [docs/dev/toolchain.md](docs/dev/toolchain.md) · [docs/dev/testing.md](docs/dev/testing.md) · [docs/ROADMAP.md](docs/ROADMAP.md) |
| Governance, Security & Conduct | [SECURITY.md](SECURITY.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | [GOVERNANCE.md](GOVERNANCE.md) · [SECURITY.md](SECURITY.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) |

> **Full list of 19 photographer site-building skills** (`.agents/skills/`):
> `psb-site` ([EN](.agents/skills/psb-site/SKILL.en.md) / [中文](.agents/skills/psb-site/SKILL.md)) · `psb-plan` ([EN](.agents/skills/psb-plan/SKILL.en.md) / [中文](.agents/skills/psb-plan/SKILL.md)) · `psb-curate` ([EN](.agents/skills/psb-curate/SKILL.en.md) / [中文](.agents/skills/psb-curate/SKILL.md)) · `psb-new` ([EN](.agents/skills/psb-new/SKILL.en.md) / [中文](.agents/skills/psb-new/SKILL.md)) · `psb-organize` ([EN](.agents/skills/psb-organize/SKILL.en.md) / [中文](.agents/skills/psb-organize/SKILL.md)) · `psb-compose` ([EN](.agents/skills/psb-compose/SKILL.en.md) / [中文](.agents/skills/psb-compose/SKILL.md)) · `psb-copy` ([EN](.agents/skills/psb-copy/SKILL.en.md) / [中文](.agents/skills/psb-copy/SKILL.md)) · `psb-home` ([EN](.agents/skills/psb-home/SKILL.en.md) / [中文](.agents/skills/psb-home/SKILL.md)) · `psb-detail` ([EN](.agents/skills/psb-detail/SKILL.en.md) / [中文](.agents/skills/psb-detail/SKILL.md)) · `psb-mobile` ([EN](.agents/skills/psb-mobile/SKILL.en.md) / [中文](.agents/skills/psb-mobile/SKILL.md)) · `psb-skin` ([EN](.agents/skills/psb-skin/SKILL.en.md) / [中文](.agents/skills/psb-skin/SKILL.md)) · `psb-custom-block` ([EN](.agents/skills/psb-custom-block/SKILL.en.md) / [中文](.agents/skills/psb-custom-block/SKILL.md)) · `psb-prototype` ([EN](.agents/skills/psb-prototype/SKILL.en.md) / [中文](.agents/skills/psb-prototype/SKILL.md)) · `psb-protect` ([EN](.agents/skills/psb-protect/SKILL.en.md) / [中文](.agents/skills/psb-protect/SKILL.md)) · `psb-frame` ([EN](.agents/skills/psb-frame/SKILL.en.md) / [中文](.agents/skills/psb-frame/SKILL.md)) · `psb-audit` ([EN](.agents/skills/psb-audit/SKILL.en.md) / [中文](.agents/skills/psb-audit/SKILL.md)) · `psb-fix` ([EN](.agents/skills/psb-fix/SKILL.en.md) / [中文](.agents/skills/psb-fix/SKILL.md)) · `psb-publish` ([EN](.agents/skills/psb-publish/SKILL.en.md) / [中文](.agents/skills/psb-publish/SKILL.md)) · `psb-deploy` ([EN](.agents/skills/psb-deploy/SKILL.en.md) / [中文](.agents/skills/psb-deploy/SKILL.md))

---

## Contributing, License & Governance

- **License**: **AGPL-3.0** (see [LICENSE](LICENSE) and `D-016`). Any modified version distributed or operated as a network service must remain licensed under AGPL-3.0.
- **Lightweight CLA**: External contributions are subject to the lightweight Contributor License Agreement in [GOVERNANCE.md](GOVERNANCE.md) §3 (confirmed via checkbox in [.github/pull_request_template.md](.github/pull_request_template.md) on your first PR; preserves dual-licensing flexibility without transferring copyright).
- **Workflow & Security**: See [CONTRIBUTING.md](CONTRIBUTING.md) for contributor setup and gates (`pnpm check`, `pnpm docs:check`, `pnpm docs:bilingual:check`), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community standards, and [SECURITY.md](SECURITY.md) for private vulnerability reporting.
