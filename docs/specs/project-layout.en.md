---
title: User Project Layout Contract (English Reference)
summary: On-disk layout of a user photography site project, Git tracking boundaries, .lock, .drafts/, .trash/, exports/, blocks/, and self-hosted runtime files (G-02)
status: frozen
updated: 2026-12-21
sources:
  - docs/specs/project-layout.md
  - docs/adr/0118-asset-trash-and-safe-forward-git-restore.md
  - docs/adr/0119-cli-surface-session-end-tiered-publish-and-spec-reconciliation.md
  - docs/adr/0121-unified-content-trash-restore-and-purge.md
---

# User Project Layout Contract (`G-02` · English Reference)

> English reference mirror of [`project-layout.md`](project-layout.md). When in doubt, the frozen Simplified Chinese specification remains the single source of truth.

## 1. Four Problems This Contract Solves

| # | Problem | Criterion |
| --- | --- | --- |
| A | Whose history is authoritative | Git is the single source of formal history (`C-03`); "tracked in Git" = "formal project data" |
| B | Portability across machines/folders | All internal paths are **relative to the project root** (`M07-R07`) |
| C | Direct readability by user's AI agent | Project files are plain text/Markdown or JSON—zero build step required (`D-015`) |
| D | Crash safety & concurrent edits | `.drafts/`, `.lock`, and migration records have strictly separate semantics |

## 2. Project Root Directory Tree

```text
my-portfolio/                      ← User-chosen folder name (Unicode allowed)
├─ project.json                    ← Single project manifest (§3)
├─ content/
│  ├─ works/<ULID>.md              ← One Markdown file per Work
│  ├─ pages/<ULID>.md              ← One Markdown file per Page
│  ├─ assets.json                  ← Asset[] metadata catalog
│  └─ collections.json             ← Collection[] tree
├─ assets/
│  ├─ originals/<sha256>.<ext>     ← Content-addressed originals (not in Git)
│  └─ public/<sha256>/<w>.{webp,avif} ← Rebuildable derived variants (WebP + AVIF, not in Git)
├─ compositions/<ULID>.json        ← User-saved reusable page compositions (v2, in Git)
├─ blocks/<blockId>/<version>/     ← Optional site-private custom blocks (v2, in Git, ADR-0093)
├─ templates/<templateId>/         ← Optional legacy template overrides (v1 compat)
├─ .drafts/                        ← Unsaved crash-recovery drafts (not in Git)
├─ .trash/                         ← Unified trash: assets/<ULID>/, content/{works,pages,collections}/ + manifest.json (not in Git)
├─ exports/                        ← Exported site ZIPs (not in Git, ADR-0050)
├─ .studio/                        ← Studio session token / self-hosted auth/uploads (not in Git)
├─ .lock                           ← Exclusive project-level advisory lock (not in Git)
├─ .git/                           ← Formal Git repository
└─ .gitignore                      ← Tool-managed
```

| Path | Responsibility | In Git | Written By |
| --- | --- | --- | --- |
| `project.json` | Site settings, navigation, address book, `schemaVersion` | Yes | Tool (atomic replace via temp file + `rename`) |
| `content/works/<ULID>.md` | Work YAML frontmatter + body | Yes | Tool; external editors may edit body |
| `content/pages/<ULID>.md` | Page frontmatter + layout blocks (`layout`) | Yes | Tool |
| `content/assets.json` | `Asset[]` metadata (hash, EXIF summary, shared copy) | Yes | Tool |
| `content/collections.json` | `Collection[]` hierarchy | Yes | Tool |
| `compositions/<ULID>.json` | User-saved block compositions (`slots`, `params`, no raw paths/IDs) | Yes | Tool (`ADR-0061`) |
| `blocks/<blockId>/<version>/` | Site-private blocks (`block.json`, `index.html`, `style.css`, optional `script.mjs`) | Yes | User/AI (validated by `psb check`, `ADR-0093`) |
| `assets/originals/` | Original photos named by `<sha256>.<ext>` | No (default) | Tool on import |
| `assets/public/` | Derived WebP/AVIF variants & thumbnails | No | Tool (fully rebuildable) |
| `.drafts/` | Throttled unsaved editor drafts | No | Tool |
| `.trash/` | Unified trash (`assets/<ULID>/`, `content/{works,pages,collections}/`) + `manifest.json` (`restored`/`restoredAt`); never auto-purged; restore & 2-step single-item purge in Studio UI only | No | Tool (`ADR-0038` / `ADR-0118` / `ADR-0121`) |
| `exports/` | Exported `site-<timestamp>.zip` archives; does not acquire `.lock` | No | Tool (`ADR-0050`) |
| `.studio/` | Runtime session/auth/upload state | No | Studio server |
| `.lock` | Exclusive project lock | No | Tool / Studio |
| `.gitignore` | Ignores derived, draft, lock, and runtime artifacts | Yes | Tool |

## 3. Core Rules by Area

- **`project.json` placement (§3)**: Always at project root alongside `.git/`, never inside `content/`. Does not store work/page bodies. Always written atomically (`write tmp + rename`).
- **`content/` granularity (§4, `G2-01`–`G2-04`)**: Filenames use 26-char uppercase ULIDs (`<ULID>.md`), never titles or slugs, so renaming/re-slugging never breaks links or triggers `git mv`. Case-insensitive uniqueness is enforced for Windows safety; orphan `.md` files or extra subdirectories inside `content/` are disallowed.
- **`assets/` separation (§5)**: `assets/originals/` is irreplaceable and excluded from Git by default (`L-Q02`); `assets/public/` holds regenerable dual-format `WebP + AVIF` variants. Full migration/backup `.tar.gz` archives include `project.json`, `.gitignore`, `.gitattributes`, `AGENTS.md`, `content/`, `assets/originals/`, `blocks/`, `compositions/`, `migrations/`, `.agents/`, and optional `.git/` without relying on Git for binary originals.
- **`.drafts/` (§6, `G2-05`–`G2-09`)**: Crash recovery only (`.drafts/<kind>/<id>.json`), deleted after a successful save, retained on failure. Restoring a draft backs up the current file to `.drafts/recovery/<timestamp>/` first. Retention is configurable (`14` / `30` days / never, default `14`, `D-035`).
- **`.lock` (§7, `G2-10`–`G2-14`, `ADR-0003`)**: One project-wide lock with required `{ pid, host, startedAt, appVersion }` and optional `{ mode?: 'process' | 'session', sessionId?, task? }`. Failure to acquire opens read-only (never steals or auto-deletes stale locks; corrupt `.lock` is treated as locked).
- **`schemaVersion` (§8, `G2-15`–`G2-19`)**: Single top-level `schemaVersion` in `project.json`. Versions newer than the tool supports open strictly read-only and refuse writes (`exitCode: 6`). Note: `v1 → v2` migration channels were retired in `ADR-0101` (`D-302`); `v1` projects remain read-only compatible.

## 4. Windows-First Path Safety & Concurrency (§9–§10)

- **Case-insensitive collision check**: Paths are normalized with `toLowerCase()` to prevent `Foo.md` / `foo.md` collisions on Windows.
- **Windows reserved names**: Reject `CON`, `PRN`, `AUX`, `NUL`, `COM1..9`, `LPT1..9`, trailing dots, and trailing spaces.
- **Long path budget**: `projectRoot.length + maxRelativePath.length <= 240` characters; rejects opening if exceeded with guidance to move to a shorter path.
- **Line endings & encoding**: UTF-8 without BOM, `LF` line endings enforced via `.gitattributes` (`* text=auto eol=lf`) and `git config core.quotepath=false` locally.
- **Cloud-sync folders**: Warn (without blocking) if root sits inside OneDrive / Dropbox / iCloud / Nutstore; unreadable cloud placeholders count as missing files (`media.missing_original`).
- **Single-writer model**: All writes serialize through one lock-holding process and Git serial queue. External `content/*.md` edits reload if no draft exists, or prompt conflict resolution if a draft exists.

## 5. Self-Hosted Runtime Files under `.studio/` (`ADR-0097` / `D-292`)

In `PSB_RUNTIME_MODE=server`, `.studio/` additionally stores non-Git server runtime files (100% compatible with the same user project files used on Desktop):

| Path | Responsibility | In Git | Constraints |
| --- | --- | --- | --- |
| `.studio/auth.json` | Single-admin salt, `scryptSync` hash, HMAC signing key | No | Mode `0600`; created by `/api/auth/setup` or `psb server reset-password` |
| `.studio/sessions.json` | Active/revoked self-hosted login sessions | No | Revoked immediately on logout |
| `.studio/uploads/<uploadId>/` | 3-step resumable chunk upload staging (`meta.json`, `*.part`, `assembled.*`) | No | Cleaned immediately on commit/failure; orphans >24h swept hourly |
