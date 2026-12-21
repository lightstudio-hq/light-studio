# AGENTS.md

This file is the single authoritative entry point for coding agents (Codex, Claude Code, Cursor, Copilot, etc.) working in this repository.

## 1. Project Overview

**Light Studio** (`light-studio`): a local-first photography portfolio builder and site manager supporting a Windows & macOS (arm64/x64) Electron desktop app (`apps/desktop`), a self-hosted single-admin web Studio (`apps/studio`), a CLI & built-in MCP server (`packages/skill-cli`), and a static site runtime (`apps/site-runtime`) exporting zero-network-dependency static sites across 597 official blocks (`swiss-editorial` and `soft-minimal`) and 4 locales (`zh-CN`, `zh-TW`, `en`, `ja`).

Three core product facts:

1. **Project files and Git are the only formal history.** Drafts only prevent data loss; check reports are not versions.
2. **No cloud accounts, cloud storage, or hosted multi-tenant deployment.** Everything runs locally or on the user's own single-admin server (`PSB_RUNTIME_MODE=server`): local stdio `psb mcp` integrates AI assistants on the local machine without cloud API keys, while self-hosted server mode optionally exposes a Bearer-token-protected remote HTTP JSON-RPC `/api/mcp` endpoint with rate limiting and audit logging (`ADR-0115`).
3. **Target users are photographers and photography enthusiasts**, not enterprise CMS operators.

Current repository status: **Phase 4 core capabilities are merged on `main`** (597 official blocks with interactive scripts and dark/light thumbnails, `HEIC`/8 camera `RAW` import, photo culling and lossless watermark/EXIF-frame/anti-theft protection, built-in `psb mcp` server and Studio AI assistant hub, bilingual open-source docs). For exact current progress and next milestones, always read `docs/ROADMAP.md` §2 — do not maintain progress tables elsewhere.

## 2. First-Time Reading Order (Do Not Scan the Whole Repo)

1. `docs/ROADMAP.md` → §2 ("现在在哪") and §4 (next steps and acceptance criteria).
2. `docs/specs/README.md` → §3 dependency graph and §4 field ownership (verify who owns a field before changing it).
3. Only when needed, open the relevant section of `docs/ARCHITECTURE.md` (§2 decision table, §11 runtime model, §14 readiness checklist). Do not read it end-to-end.

Trust levels of docs: `status: frozen` in `docs/specs/*.md` frontmatter means frozen (changing it requires an ADR first); `status: draft` is work in progress; docs without `status` or with `status: living` (`docs/ARCHITECTURE.md`, `docs/ROADMAP.md`) are living docs.

## 3. Hard Red Lines (Violation Requires Rework)

1. **Never edit frozen specs in place.** To change one: add a sequential ADR under `docs/adr/`, record a `D-NNN` entry in `docs/ARCHITECTURE.md` §2, then update the spec.
2. **Single source of truth per concern**: entities/fields → `docs/specs/data-model.md`; project layout → `docs/specs/project-layout.md`; build outputs → `docs/specs/build-output.md`; diagnostic codes → `docs/specs/diagnostics.md`; check timing → `docs/specs/checks.md`; template/block contracts → `docs/specs/template-contract.md`; CLI commands → `docs/specs/skill-commands.md`; progress → `docs/ROADMAP.md`. Never duplicate specs across files.
3. **Rule layers emit structured diagnostics `{ code, severity, params, target }` only** — never hardcoded user-facing sentences (`docs/ARCHITECTURE.md` §6).
4. **Do not adopt an all-in-one UI component library as the foundation** (`D-007`: Base UI headless primitives + TanStack data utilities + custom appearance in `packages/ui-kit` and `packages/ui-tokens`).
5. **Enforce package boundaries**: `packages/*` must never import `apps/*`; `site-runtime` must never import `studio`; `ui-tokens` and `ui-kit` must never import business/domain packages; `core-schema` has zero runtime dependencies other than `zod` (`D-209`).
6. **Never use symlinks for multi-tool rule adapters.** Keep thin pointer files (`CLAUDE.md`, `.cursor/rules/entry.mdc`, `.github/copilot-instructions.md`). On Windows without Developer Mode, git symlinks check out as 0-byte text files.
7. **Do not use coordination locks across development worktrees.** Isolate parallel sessions by separate `git worktree` directories, branches, and explicit write scopes — never create, renew, or delete product `.lock` files across dev sessions. (This rule does not alter product-level project locks in `packages/project-io`, `packages/skill-cli`, or user sites.)
8. **Keep `typescript` pinned at `6.0.3`** (`D-028`: `typescript-eslint@8` peer requires `<6.1.0`).
9. **New commits and PR titles use English Conventional Commits** (`<type>[(scope)]: <English summary>`, body with What / Verification / Risk — see `docs/contributing/commits.md`). Never rewrite historical Chinese commits, and keep deep internal `docs/` design records in Simplified Chinese as-is.

## 4. Common Task Routing

| Task | Read First |
| --- | --- |
| Entities, fields, invariants (I-01–I-12) | `docs/specs/data-model.md` |
| User project layout, files, versions | `docs/specs/project-layout.md` |
| Built site output, manifests, digests, staleness | `docs/specs/build-output.md` |
| Diagnostic codes (add/update rules) | `docs/specs/diagnostics.md` |
| Check triggers, blocking rules, read-only checks | `docs/specs/checks.md` |
| Block contracts, slots, themes, variants | `docs/specs/template-contract.md` |
| CLI command surface, exit codes, MCP bridge | `docs/specs/skill-commands.md` |
| Package boundaries and public exports | `docs/architecture/packages.md` |
| Studio HTTP endpoints and error envelopes | `docs/architecture/studio-http.md` |
| Testing layers and visual/E2E gates | `docs/dev/testing.md` |
| Dependencies, Node `24.11.1`, `pnpm 12.14.0`, env | `docs/dev/toolchain.md` |
| Why decisions were made (`D-001` onward) | `docs/ARCHITECTURE.md` §2 |
| Performance budgets (`G-12`, `pnpm perf:measure`) | `docs/specs/performance.md` & `docs/records/2026-10-18-perf-baseline.md` |
| Parallel worktree handoffs & workflow | `docs/dev/parallel-worktrees.md` |
| UI design tokens, typography, visual system | `DESIGN.md` & `docs/records/2026-12-06-design-reference-vault-index.md` |
| Git commits, PR format, review checklist | `docs/contributing/commits.md` & `docs/contributing/review.md` |

## 5. External Read-Only Reference Materials (Optional in Clean Clones)

If present alongside the repository root (read-only; skip if absent in open-source clones, and never modify):

- Concise PRD: `<parent-dir>/lnsylight-planning/docs/product/photography-site-builder/PRD.md`
- Module specs M01–M09: `<parent-dir>/lnsylight-planning/docs/product/photography-site-builder/MODULES.md`
- Traceability & open history: `TRACEABILITY.md`, `HISTORY-AND-OPEN-QUESTIONS.md` in the same folder
- Clickable visual/interaction prototypes (not product code): `<parent-dir>/lnsylight-planning/prototypes/photography-site-builder`
- Design reference vault: `<parent-dir>/_local/psb-design-vault/` (`00-INDEX.md`)

**Rule**: If specs conflict with planning materials, specs win; if specs omit a product detail covered there, follow the planning doc and record an update via ADR.

## 6. Commands

All supported repository commands live here (`test:e2e`, `test:visual`, and `test:desktop` are outside `pnpm check`):

```bash
pnpm check            # Mandatory gate: skills + commands + tsc + eslint + deps + format + unit tests
pnpm docs:check       # Documentation integrity gate (10 rules)
pnpm docs:bilingual:check  # Bilingual doc pair completeness check
pnpm test             # Vitest unit/contract tests only
pnpm test:e2e         # Playwright browser E2E suite (requires chromium)
pnpm test:visual      # Visual screenshot regression tests (Windows)
pnpm test:desktop     # Electron desktop shell E2E tests (Windows)
pnpm studio           # Start local Studio server (--project <dir>, --port <n>)
pnpm desktop          # Launch Electron desktop shell
pnpm psb              # Run skill-cli from source (e.g., pnpm psb init --root <dir>)
pnpm package          # Build Electron installer packages (apps/desktop/release)
pnpm --filter @psb/studio dev  # Vite dev UI server (port 4317, proxies /api)
pnpm fixtures:verify  # Verify typical/broken sample fixtures
pnpm perf:measure     # Run G-12 performance budget measurements
```

Do not duplicate full command lists across other docs.

## 7. Sync After Making Changes

1. Update `docs/ROADMAP.md` §2 and §4 when project progress or next tasks change.
2. Append a round summary to `docs/ARCHITECTURE.md` §13 when architecture/design changes.
3. Update the affected spec or add an ADR, then run `node scripts/check-agent-docs.mjs --write-index` to refresh `docs/README.md`.

Do not maintain parallel progress trackers inside the repository.

## 8. Working in Parallel `git worktree` Sessions

When splitting work across parallel worktrees: edit only your assigned directories, never touch `main` or `stash@{0}`, and **before finishing a round**, write and commit `docs/records/YYYY-MM-DD-<id>-工作树手记.md` summarizing blockers, verification results, and integration notes. Full workflow rules are in `docs/dev/parallel-worktrees.md`.

## 9. End-User Site Skills (`.agents/skills/`) vs. Contributor Skills (`.github/skills/`)

- `.agents/skills/` is **product output**, not coding rules for this repository: 19 markdown skills (`psb-site` router + 18 task cards, plus `.en.md` pairs) bundled by `@psb/skill-cli` into end-user photography site folders during `psb init`.
  - Checksums live in `.agents/_shared/version.json`; whenever any file under `.agents/skills/` changes, run `pnpm skills:gen` and verify with `pnpm skills:check`.
  - Changing `.agents/skills/` is a product-behavior change: follow `docs/specs/skill-commands.md` and related ADRs (`0032`–`0035`).
- `.github/skills/` holds **contributor workflow skills** (`contrib-create-pr`, `contrib-block-author`, `contrib-block-polish`, `contrib-draft-adr`, `contrib-deploy-guide`, `contrib-showcase-site`) for contributors developing inside this repository.
