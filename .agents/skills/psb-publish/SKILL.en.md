---
name: psb-publish
description: "Run publish-level verification, build and formally publish local dist/<locale>/ outputs, and verify key pages without modifying content."
version: 4
---
**What** — run `psb verify`, build, and formally publish `dist/<locale>/` outputs on disk.
**When** — the user says publish, build formal output, or check that formal `dist/` artifacts didn't break.
**Stop at** — content changes (other cards first), deploy ZIP / live platform sync (`psb-deploy`), or hosting credentials.
**Hands to** — `psb-fix` if `psb verify` fails, `psb-deploy` for ZIP export / deploy-check / live sync, `psb-audit` for full acceptance.

# Build & Formally Publish

## When to Use Me

- "Run publish verification and build formal outputs."
- "Publish the formal build locally."
- "Check that nothing broke after publishing."

## How I Work

1. **Build & publish**:
   - On a fresh site without `dist/<locale>/` yet, run `psb build` followed by `psb publish` first (run `psb --help` for flags); if outputs already exist, you may run `psb verify` beforehand and hand off failures to `psb-fix`.
   - Via MCP, call `psb_build_or_publish` (`mode: "build"` / `"publish"`).
   - Incremental fingerprints reuse unchanged derived assets; new works, protection changes, or rotations automatically regenerate affected `AVIF + WebP` outputs.
2. **Publish-level verification**: After formal outputs are generated, run `psb verify` (equivalent to `psb check --level publish`) to confirm publish-level checks pass; hand off errors to `psb-fix`.
3. **Post-publish local check**: Spot-check formal `dist/<locale>/` homepage, one work detail page, mobile width, and image loading.
4. **Hand off deployment**: Once formal outputs are ready, hand off to `psb-deploy` for deploy-ready ZIP export, `psb deploy-check`, Desktop sync guidance, or live URL verification.

## What I Do Not Do

- Do not edit content (→ `psb-copy` / `psb-home`) or fix errors (→ `psb-fix`).
- Do not manage ZIP export, live URL probes, or deployment ledgers directly (→ `psb-deploy`), and never touch hosting credentials.

## Before Wrapping Up

- Only report "published" after post-publish checks pass; offer `psb-deploy` if the user is ready to export or deploy online.
- Close with one plain-language line: "Published formal `dist/` outputs cleanly; homepage and work detail pages both verified—ready for `psb-deploy` when going live."
