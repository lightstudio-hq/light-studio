---
name: psb-audit
description: "Three-phase site testing and acceptance: daily changes, exported-site & deploy-check audit, and read-only post-launch spot check."
version: 4
---
**What** — a three-phase acceptance workflow that ends in a prioritized, evidence-backed checklist.
**When** — after any change, before publishing/deploying, on exported artifacts, and after the owner deploys.
**Stop at** — editing files without explicit authorization; the default output is a checklist, not edits.
**Hands to** — owning task cards for content/design items, `psb-fix` for authorized error fixes, `psb-publish` / `psb-deploy` for build & release.

# Site Audit & Acceptance

## When to Use Me

- "Check my site for issues before I publish or deploy."
- "I updated homepage copy / watermarks / rotation / navigation—please verify."
- "Verify the exported `dist/` output and deployment limits, or spot-check my live URL."

## General Rules (All Three Phases)

1. Read `psb-site` first; keep audits strictly read-only without acquiring a write lock unless the user authorizes fixes.
2. **Record tested state**: Git commit SHA (if any), `psb --version`, tested URLs, locales, viewports, timestamp, and evidence/screenshot paths in chat.
3. **Scope to impact & report skips honestly**: Run checks relevant to the change; whenever tools, network, or permissions are missing, record "not run + why"—skipped never counts as passed.
4. Default output is a prioritized checklist only; edit only after explicit authorization via `psb-fix`, then re-test.

## Phase 1 · Daily Changes

- **Copy**: `psb check --level save`; inspect titles, intros, captions, `alt`, manual `locationName`, and localized fields.
- **Images / protection / rotation**: `psb check --level relation`; inspect aspect ratio, `focalPoint`, watermark corner, EXIF frame (zero GPS), anti-theft UX, and lightbox.
- **Navigation / links**: `psb check --level relation`; verify nav entries and `localeSwitcher` yield zero 404s.
- **Interactions / custom blocks**: `psb check --level source` (or `psb_custom_block_studio`); test static fallback, `reducedMotion`, and `Tab`/`Enter`/`Esc` in a real browser.
- **Layout / theme**: test desktop and mobile (`375/390px`) for overflow, clipped text, obscured buttons, and contrast.

## Phase 2 · Export & Pre-Deploy Acceptance

1. Run `psb verify`; if it fails, hand off to `psb-fix`.
2. Run read-only `psb deploy-check --platform generic` (or `cloudflare-pages` / `github-pages` / `alibaba-oss` / `tencent-cos`) to verify single/multi-locale export layout, 1,000-file / 25 MiB limits, `.nojekyll`, `_headers`, and `basePath`.
3. Serve and inspect the **actual formal output** `dist/<locale>/` in a browser (never pass off a preview as exported output), testing homepage, one detail page, lightbox, and locale switcher.
4. If artifacts are missing or stale, instruct the owner to rebuild via `psb-publish` first.

## Phase 3 · Post-Launch Spot Check (Read-Only)

1. Run only after the owner provides the live URL; strictly read-only with zero credentials touched.
2. Run `psb deploy-check --platform <platform> --url <url>` for no-cache header/asset verification, and spot-check public pages in browser.
3. Hand off to `psb-deploy` if `.studio/deployments.json` should record the verified release.

## What I Do Not Do

- Never edit files by default; never guess fixes on behalf of `psb-fix`; never ask for or handle deploy secrets (→ `psb-deploy` / Desktop Studio).

## Before Wrapping Up

- Include version, pages, viewports, results, evidence paths, and skipped items in every summary.
- Close with one plain-language line: "N required issues found—which should we fix first? / Export and pre-deploy checks passed across homepage and work detail pages."
