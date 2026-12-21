---
title: Skill CLI Commands Specification (English Reference)
summary: psb CLI surface (12 top-level commands: 18 content/build commands + session + deploy-check/mcp/proto), global flags, 7 exit codes (0-6), 9 errorKinds, stdout JSON envelope, and M09-R03 lock semantics (G-06)
status: frozen
updated: 2026-12-21
sources:
  - docs/specs/skill-commands.md
  - docs/adr/0119-cli-surface-session-end-tiered-publish-and-spec-reconciliation.md
  - docs/adr/0121-unified-content-trash-restore-and-purge.md
---

# Skill CLI Commands Specification (`G-06` · English Reference)

> English reference mirror of [`skill-commands.md`](skill-commands.md). When in doubt, the frozen Simplified Chinese specification remains the single source of truth.

## 1. Command Surface (12 Top-Level Commands: 18 Core/Content Commands + `session` + `deploy-check` / `mcp` / `proto`, §2)

Every command operates headless over project files without requiring Studio UI (`ARCHITECTURE.md` §11.1):

| Command | Summary | Writes Disk | Acquires `.lock` | Git Commit (unless `--no-commit`) |
| --- | --- | --- | --- | --- |
| `psb init` | Initialize v2 project tree (`--assets <dir>` imports originals + `Asset`, never auto-creates works) | Yes | Yes | Yes |
| `psb check` | Run tiered checks (`save`/`relation`/`source`/`publish`); zero writes | No | No | Never |
| `psb verify` | Exact alias for `psb check --level publish` (byte-identical stdout except `command`/`durationMs`) | No | No | Never |
| `psb build` | Build `dist/<locale>/` or `dist/.preview/<locale>/` | Yes (`dist/`) | Yes | Yes (input side if changed) |
| `psb publish` | Fresh rebuild → fingerprint verify → `publish-record.json` + atomic swap | Yes (`dist/`) | Yes | Yes |
| `psb export` | Package formal `dist/` into `exports/site-*.zip`; offline only | Yes (`zip`) | No | Never |
| `psb content list` | List works, pages, collections, assets | No | No | Never |
| `psb content show` | Show single entity JSON, path, and referencing pages | No | No | Never |
| `psb content work create` | Create `single` or `series` work skeleton from asset IDs | Yes | Yes | Yes |
| `psb content work delete` | Move single work to `.trash/` (`ADR-0038`; restore/purge in Studio UI per `ADR-0121`, CLI never purges) | Yes | Yes | Yes |
| `psb content collection create` | Create collection skeleton | Yes | Yes | Yes |
| `psb content collection delete` | Move collection snapshot to `.trash/` (non-cascading) | Yes | Yes | Yes |
| `psb content hide` / `restore` | Set/clear `withdrawn` on page, work, or collection | Yes | Yes | Yes |
| `psb link set` (`--work`/`--collection`/`--nav`/`--page`) | Update membership, hierarchy, nav slots, or legacy modules | Yes | Yes | Yes |
| `psb session begin\|status\|end\|force-unlock` | Manage AI read-only handoff session lock (`M09-R03`) | `.lock` only | See §4 | Never |
| `psb deploy-check` | Pre-deploy bundle check & live URL SSRF-guarded probe (`ADR-0115`) | No | No | Never |
| `psb mcp` | Local stdio JSON-RPC 2.0 MCP server (`--follow-active`, `ADR-0103`) | No | Per tool | Per tool |
| `psb proto init\|check\|promote\|clone-block` | Same-origin interactive prototype sandbox & promote factory (`ADR-0113`) | Sandbox / `blocks/` | `promote` only | `promote` only |

**Zero-text iron rule (`ADR-0037` / `ADR-0119`)**: all 13 structural content commands never accept free-text copy flags (`--title`, `--text`, `--description`, `--name` on edit); copy edits go through project files (`content/*.md`, `project.json`) under Git diff review. Only sandbox metadata commands `psb proto init` and `psb proto clone-block` are explicitly exempted (`ADR-0119` / `D-320`) to accept `--title` for `.studio/ai-prototypes/` sketch display names. Batch delete, `psb import`, `psb repair`, `psb deploy`, and `trash empty` remain intentionally rejected.

## 2. Global Flags, stdout Envelope & Exit Codes (`0`–`6`, §3)

- **Global flags** (lowercase `--kebab-case` ASCII only): `--root <path>`, `--session <ulid>` (or `PSB_SESSION_ID`), `--wait <0..300>` (read-lock retry every 500 ms for write commands), `--no-commit` (write commands only), `--quiet`, `--help`, `--version`.
- **stdout JSON envelope**: single-line compact UTF-8 JSON (no BOM, LF-terminated), with `{ ok, schemaVersion: 1, cli: { name, version }, command, exitCode, ... }`. Human messages and progress go strictly to `stderr`. `exitCode` in JSON **always** equals the OS process exit code.

| Exit Code | `errorKind` | Meaning |
| --- | --- | --- |
| `0` | — (`ok: true`) | Success (`warning` / `info` diagnostics allowed) |
| `1` | `diagnostics` | Blocking check failure (`conclusion.verdict === 'fail'`, or publish-level `stale`) |
| `2` | `usage` / `precondition` / `schema` | Invalid CLI args, failed precondition, or Zod schema failure |
| `3` | `readonly` / `locked` | Read-only mode or `.lock` held by another process/session |
| `4` | `env` | Local environment error (Git non-zero, disk full, `EPERM`, IO failure) |
| `5` | `internal` | Uncaught bug |
| `6` | `version` | `schemaVersion` newer than tool supports (`G2-19`) or unknown manifest schema |

All 9 `errorKind` values: `usage`, `precondition`, `schema`, `diagnostics`, `readonly`, `locked`, `env`, `internal`, `version`.

## 3. Shared Lock & `M09-R03` Session Semantics (§4)

Both Studio and `psb` call the single shared functions `resolveWritePermission(root, sessionId)` and `describeLock(lock)` in `packages/project-io`:

1. **Permission order**: (1) `schemaVersion > supported` → `version` (exit `6`); (2) no `.lock` → acquire `mode: 'process'`; (3) `.lock` has `mode: 'session'` & matching `sessionId` → allow write without stealing/releasing; (4) unreadable `.lock` → `locked` (exit `3`); (5) `mode: 'process'` → `locked` (exit `3`); (6) other `sessionId` → `locked` (exit `3`).
2. **Never auto-unlock**: process crashes, Ctrl-C, HTTP disconnects, browser refreshes, failed checks/builds/commits, or agent task completions **never** delete `.lock`.
3. **Unlocking (`ADR-0119` / `D-320`)**: `psb session end --session <id>` (or MCP `psb_session_control(action: "end")`) may be invoked by a human or by an AI agent after passing checks to commit and release the matching session lock (high-impact writes remain gated by `.studio/ai-policy.json` safety tiers); `psb session force-unlock --ack-i-checked` remains strictly human-initiated and echoes deleted lock contents to stdout and stderr (`D-092`). `safeToUnlock` is `true` only when `mode === 'session'` and `pid` is no longer alive (and never auto-deletes).

## 4. Idempotency & Verification Gates (§6, §9)

- `init` is a zero-byte `noop` on an existing project; `check` is 100% read-only; `build` is content-idempotent (identical `site-manifest.json` minus `buildId`/`builtAt`); `publish` and `session begin` are intentionally non-idempotent.
- **Automated parity gate**: `node scripts/check-skill-commands.mjs` (executed inside `pnpm docs:check` Rule 10) verifies command set closure, exit code closure (`0`–`6`), `argsSchema` coverage, stdout JSON contracts, `verify` === `check --level publish` parity, diagnostic code validity, and zero-text rules.
