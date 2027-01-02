---
'@psb/git-service': patch
'@psb/media': patch
'@psb/project-io': patch
'@psb/skill-cli': patch
'@psb/templates': patch
---

Resolve 30 verified code audit findings across packages and apps: harden `.txn/session-write.lock` reclaim mutual exclusion and `withProjectLock` re-check, set `GIT_LITERAL_PATHSPECS=1` and cancel ref'd `initial-commit` wait timers, tighten `.studio/ai-proposals` symlink containment, make `purgeTrashedAsset` atomic, prevent `.psb-digest` and logo-fallback cache poisoning, close AST `script-guard` / CSS `</style>` / SVG SMIL sandbox bypasses, preserve non-ID `aria-*` and non-fragment `href` CSS selectors, attach Cloudflare Pages `_headers` as multipart file parts and check `unsuccessful_keys`, add rollback and in-lock policy checks to `promotePrototype` and `psb_curate_media`, accept multi-header MCP Content-Length frames, isolate Electron main-window IPC navigation away from `/api/*`, close upload/restore cancel TOCTOU races, serialize proposal/asset-trash/timeline writes, harden desktop restore/capture IO and `GET /api/publish/releases`, and resolve Studio UI numeric-param clearing, session re-login onboarding gate, theme sync, image-clear leases, lock-poll races, dual settings keyboard handlers, and `--surface-raised` CSS token fallback.
