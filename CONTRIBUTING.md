[English](CONTRIBUTING.md) | [简体中文](CONTRIBUTING.zh-CN.md)

# Contributing to Light Studio

Welcome! Light Studio welcomes contributors of all backgrounds. This guide explains how to set up your environment, follow repository boundaries, verify changes, and submit pull requests. For agent coding rules and the authoritative command table, see [AGENTS.md](AGENTS.md). For project progress, see [docs/ROADMAP.md](docs/ROADMAP.md). For low-barrier contribution tracks beyond core packages, see [docs/contributing/ways-to-contribute.md](docs/contributing/ways-to-contribute.md).

## 1. Scope & Single Source of Truth

Each fact lives in one place; other documents link to it instead of duplicating it:

- **Engineering rules & full command table**: [AGENTS.md](AGENTS.md) (§3 red lines, §6 commands)
- **Contribution tracks & issue claiming**: [docs/contributing/ways-to-contribute.md](docs/contributing/ways-to-contribute.md)
- **Specs & field ownership**: [docs/specs/README.md](docs/specs/README.md)
- **Architecture decisions (`D-NNN`)**: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §2 & `docs/adr/`
- **Code style, commit format & review guide**: [docs/contributing/style.md](docs/contributing/style.md), [docs/contributing/commits.md](docs/contributing/commits.md), [docs/contributing/review.md](docs/contributing/review.md)
- **Toolchain, testing & release process**: [docs/dev/toolchain.md](docs/dev/toolchain.md), [docs/dev/testing.md](docs/dev/testing.md), [docs/dev/release.md](docs/dev/release.md)
- **Governance & CLA**: [GOVERNANCE.md](GOVERNANCE.md), [docs/contributing/cla.md](docs/contributing/cla.md), [docs/contributing/cla-signees.md](docs/contributing/cla-signees.md)

## 2. Development Environment

| Item | Version / Requirement | Source |
| --- | --- | --- |
| Runtime | Node.js 24 LTS (`>=24.11.0 <25`, `.node-version` pinned to `24.11.1`) | `package.json`, `.node-version`, [docs/dev/toolchain.md](docs/dev/toolchain.md) §2 |
| Package Manager | pnpm 12 (`pnpm@12.14.0`, managed via `corepack enable`) | `package.json`, `pnpm-workspace.yaml` |
| TypeScript | `6.0.3` (locked per `D-028`: `typescript-eslint@8` peer `<6.1.0`) | `package.json`, [docs/dev/toolchain.md](docs/dev/toolchain.md) §4.1 |
| Lint & Format | ESLint 10 + Prettier 3 | `eslint.config.mjs`, `prettier.config.mjs` |
| Testing | Vitest + Playwright | [docs/dev/testing.md](docs/dev/testing.md) |

Setup:

```bash
corepack enable
pnpm install
pnpm check
```

Let Corepack select `pnpm@12.14.0` from `packageManager`, and use nvm/fnm to match `.node-version` (`24.11.1`). Do not disable `engine-strict`.

## 3. Monorepo Architecture & Boundaries

This repository is a `pnpm` workspace monorepo:

- `packages/*` (13 packages): `checks`, `compose`, `core-schema`, `git-service`, `i18n`, `media`, `project-io`, `site-runtime`, `skill-cli`, `templates`, `ui-kit`, `ui-tokens`, `validation`. See [docs/architecture/packages.md](docs/architecture/packages.md) for package exports and dependency layers.
- `apps/*` (3 apps):
  - `apps/desktop`: Windows & macOS (`arm64` / `x64`) Electron desktop shell wrapping the headless kernel and Web Studio UI.
  - `apps/studio`: Local Web Studio and self-hosted single-admin Web Studio (`PSB_RUNTIME_MODE=server`, see [ADR-0097](docs/adr/0097-self-hosted-single-admin-mode.md)).
  - `apps/site-runtime`: Static site runtime, built-in templates, offline runtime vendors, and official style families.
- **Dual-end rendering, blocks & locales**:
  - **597 official blocks** across **2 production style families** under `apps/site-runtime/style-families/`: `swiss-editorial` (270 blocks) and `soft-minimal` (327 blocks), plus support for project-local custom blocks (`blocks/`) in user sites.
  - **4 supported locales**: `zh-CN`, `zh-TW`, `en`, `ja`.
- **Package boundary rules** (enforced automatically by `pnpm check` via `deps:check` and package `exports`):
  - `packages/*` must never import `apps/*`.
  - `site-runtime` must never import `studio`.
  - `ui-*` (`ui-tokens`, `ui-kit`) must never import business/domain packages.
  - `core-schema` has zero runtime dependencies other than `zod` (`D-209`).
  - Rule layers emit structured `{ code, severity, params, target }` diagnostics only—never hardcoded user-facing sentences ([AGENTS.md](AGENTS.md) §3).

## 4. Core Commands & Verification Gates

Keep [AGENTS.md](AGENTS.md) §6 as the authoritative full command reference. The essential gates for contributors are:

- **`pnpm check`** — Mandatory pre-PR gate (runs skills check, command docs check, `tsc` typecheck, ESLint, `deps:check` package boundaries, Prettier check, and Vitest unit/contract tests).
- **`pnpm demo:prepare`** — Initializes a 30-second sandbox site under `tests/.tmp/demo-site` preloaded with 8 real sample photos so you can launch `pnpm studio --project tests/.tmp/demo-site` immediately.
- **`pnpm repo:set-owner`** — Helper script (`scripts/set-repo-owner.mjs`) for forks or repository owners to replace `@OWNER` / `OWNER/REPO` placeholders in one pass (`--owner <owner> --repo <repo> [--dry-run]`).
- **`node scripts/refresh-block-digests.mjs --family all --check`** — Required whenever official blocks or style-family manifests/assets are touched.
- **`node scripts/capture-block-thumbs.mjs`** — Captures dark/light WebP block thumbnails and refreshes block digests when official block visuals change.
- **`pnpm docs:check`** — Independent documentation gate (validates relative links, `docs/` closed directory layout, sequential ADR/spec numbering, `docs/README.md` sync, zero symlinks, and `AGENTS.md` script/version consistency).
- **`pnpm changeset`** — Required when modifying `packages/*` APIs, behavior, or outputs (`fixed` versioning group keeps all 13 packages on a single shared version).

## 5. Branch, Commit, PR & ADR Workflow

### Branch & Merge Model

- `main` is the single protected trunk. Direct pushes to `main` are prohibited—all changes go through Pull Requests.
- PRs are integrated via **squash merge** only (one PR = one revertible commit on `main`), and branches are deleted after merge.
- Name branches as `<type>/<topic>` using lowercase kebab-case (for example, `feat/address-pool-naming` or `fix/import-dedupe-on-copy`).
- Allowed contributor branch prefixes: `feat/`, `fix/`, `docs/`, `refactor/`, `test/`, `chore/`, `ci/`, `build/`, `perf/` (`release/*` and `hotfix/*` are reserved for the Owner per [GOVERNANCE.md](GOVERNANCE.md) §6 and [docs/dev/release.md](docs/dev/release.md)).

### PR Title & Commit Format

Because PRs are squash-merged, the PR title becomes the final commit subject on `main`. Follow [docs/contributing/commits.md](docs/contributing/commits.md):

- **Subject format (English)**: `<type>[(scope)]: <concise English summary>` in imperative mood (valid types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `ci`, `build`, `perf`, `revert`; no trailing `.` or `。`). Starting `2026-12-13`, all new commits and PR titles use English while historical Chinese commits remain untouched.
- **Commit body (English)**: Use three bullet points covering `What`, `Verification`, and `Risk`.
- **PR description**: Complete all sections in [.github/pull_request_template.md](.github/pull_request_template.md) (`Summary`, `Before & After`, `Why & Scope`, `Validation & Screenshots`, `Release Note`, and `Checklist`). English is preferred; Simplified Chinese context notes are also welcome in the PR body for bilingual review.

### Repository Language Convention

- **English by default**: `README.md`, `CONTRIBUTING.md`, `AGENTS.md` (plus its thin pointers), and all new commit / PR titles.
- **Bilingual pairs (`en` + `zh-CN`)**: Public entry points (`README`, `CONTRIBUTING`, `CODE_OF_CONDUCT`, `SECURITY`, PR/Issue templates), end-user site skills (`.agents/skills/`), and `docs/specs/` contracts.
- **Simplified Chinese preserved**: Deep internal architecture archives (`docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `docs/adr/`, `docs/records/`).

### Changesets

All 13 packages under `packages/*` belong to a `fixed` changesets group (sharing one version number). If your PR changes public behavior, types, or outputs in `packages/*`, run `pnpm changeset` and commit the generated `.changeset/*.md` file in the same branch. Pure documentation, test-only, or CI-only changes do not need a changeset. Never hand-edit package `version` fields or `CHANGELOG.md`.

### Modifying Frozen Specs (ADR Required)

The repository has **11 frozen specifications**: the 8 `status: frozen` specs in `docs/specs/` (`data-model.md`, `project-layout.md`, `build-output.md`, `diagnostics.md`, `checks.md`, `template-contract.md`, `skill-commands.md`, `performance.md`), plus [docs/architecture/packages.md](docs/architecture/packages.md), [docs/dev/testing.md](docs/dev/testing.md), and [docs/dev/toolchain.md](docs/dev/toolchain.md) (full index in [docs/specs/README.md](docs/specs/README.md) §2).

Before modifying any frozen spec:

1. Draft a sequential ADR at `docs/adr/NNNN-title.md` following [GOVERNANCE.md](GOVERNANCE.md) §5.1 (context, decision, rejected alternatives & trade-offs, downstream impact). Never rewrite accepted ADRs; supersede them with a new ADR.
2. Append a corresponding `D-NNN` decision entry in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §2.
3. Run `node scripts/check-agent-docs.mjs --write-index` to update [docs/README.md](docs/README.md) and verify with `pnpm docs:check`.
4. Link the ADR in your PR description.

## 6. Documentation Layout

Documentation is organized by purpose under `docs/` (a closed directory set checked by `pnpm docs:check`):

- `docs/specs/`: Authoritative contracts (`data-model`, `project-layout`, `build-output`, `diagnostics`, `checks`, `template-contract`, `skill-commands`, `performance`).
- `docs/adr/`: Architecture Decision Records (`NNNN-*.md`).
- `docs/records/`: Append-only factual records, benchmarks, and governance change logs.
- `docs/architecture/`: Package boundaries, HTTP contracts, and system architecture.
- `docs/dev/`: Environment, toolchain, testing, and release procedures.
- `docs/contributing/`: Detailed guides ([ways-to-contribute.md](docs/contributing/ways-to-contribute.md), [style.md](docs/contributing/style.md), [commits.md](docs/contributing/commits.md), [review.md](docs/contributing/review.md), [cla.md](docs/contributing/cla.md), [cla-signees.md](docs/contributing/cla-signees.md)).
- [docs/ROADMAP.md](docs/ROADMAP.md): Single source of truth for project progress.
- [docs/README.md](docs/README.md): Auto-generated documentation index (do not edit manually).

## 7. AI-Assisted Collaboration

- [AGENTS.md](AGENTS.md) is the **sole authority** for repository rules. Thin adapters ([CLAUDE.md](CLAUDE.md), `.cursor/rules/entry.mdc`, and [.github/copilot-instructions.md](.github/copilot-instructions.md)) forward directly to it as real files (never use symlinks, which check out as 0 bytes on Windows without Developer Mode).
- Contributor workflow skills live under `.github/skills/` (`contrib-create-pr`, `contrib-block-author`, `contrib-block-polish`, `contrib-draft-adr`, `contrib-deploy-guide`, `contrib-showcase-site`) to help you and your coding assistant prepare PRs, author/polish official blocks, draft ADRs, write deployment guides, and submit showcase sites.
- Note that `.agents/skills/` is **product output** bundled into end-user photography site projects by `psb init`—do not treat it as contributor coding rules for this repository.
- Contributors are free to use whichever editors or AI coding tools work best for them. All contributions are evaluated on code quality, contract compliance, and passing verification gates.

## 8. Expectations for First-Time PRs & Review

- Keep each PR focused on one change; avoid reformatting or renaming unrelated files.
- Never introduce new dependencies without discussing bundle impact, maintenance status, and alternatives in the PR description.
- Never commit build artifacts (`dist/`), `node_modules/`, `.tmp` files, or local state files.
- Review priorities and self-check items are documented in [docs/contributing/review.md](docs/contributing/review.md). Initial review feedback is typically provided within 3 business days (target, not an SLA).

## 9. License & CLA

This project is licensed under **AGPL-3.0** (see [LICENSE](LICENSE) and `D-016`). External contributions are licensed under AGPL-3.0 and subject to our lightweight Contributor License Agreement (CLA `v1.0`, see [docs/contributing/cla.md](docs/contributing/cla.md) and [GOVERNANCE.md](GOVERNANCE.md) §3):

- First-time contributors confirm agreement using the lightweight CLA checkbox in [.github/pull_request_template.md](.github/pull_request_template.md) (no CLA bot is required at the current stage).
- Upon merge, the Owner records the confirmation in [docs/contributing/cla-signees.md](docs/contributing/cla-signees.md).

## 10. Pre-Submit Checklist

```bash
pnpm check
pnpm docs:check   # when docs changed
pnpm docs:bilingual:check   # when bilingual docs changed
node scripts/refresh-block-digests.mjs --family all --check   # when official blocks changed
git status
git diff
```
