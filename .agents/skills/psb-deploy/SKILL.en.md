---
name: psb-deploy
description: "Pre-deploy readiness checks, deploy-ready ZIP export, Desktop multi-platform sync guidance, live URL probe, and secret-free deployment ledger."
version: 4
---
**What** — prepare, export, preflight-check, live-probe, and record deployments for a published site.
**When** — the user wants a deploy-ready ZIP, Cloudflare Pages / GitHub Pages / Alibaba OSS / Tencent COS readiness check, live URL verification, or deployment history.
**Stop at** — modifying site content (`psb-copy` / `psb-home`), fixing build errors (`psb-fix`), or reading/storing any API tokens, passwords, or secrets.
**Hands to** — `psb-publish` to build formal `dist/<locale>/` outputs first, `psb-audit` for full acceptance, `psb-fix` if checks fail.

# Deploy Prep, Export & Live Verification

## When to Use Me

- "Export a deploy-ready ZIP I can drag into Cloudflare Pages, Netlify, or GitHub Pages."
- "Check if my site fits Cloudflare Pages' 1,000-file and 25 MiB limits."
- "I synced my site in Desktop Studio—probe the live public URL to verify."
- "Show recent deployment records or log this new release."

## How I Work

1. **Verify formal build freshness first**:
   - Ensure `psb verify` and `psb build` / `psb publish` produced fresh `dist/<locale>/` artifacts (hand off to `psb-publish` if missing or stale).
   - Check prior releases via MCP `psb_get_deployments` (reads the secret-free `.studio/deployments.json` ledger).
2. **Pre-deploy local check (read-only, lock-free)**:
   - Run `psb deploy-check --platform generic` (platforms: `generic`, `cloudflare-pages`, `github-pages`, `alibaba-oss`, `tencent-cos`; or MCP `psb_deploy_check`).
   - Verifies single-locale flat vs. multi-locale root gateway `index.html`, `.nojekyll`, single-wildcard `_headers`, `basePath` alignment, and Cloudflare Pages' 1,000-file / 25 MiB limits.
3. **Two safe release paths (zero secrets ever)**:
   - **Deploy-ready ZIP export**: run `psb export --out <zip-path>` (or MCP `psb_build_or_publish` with `mode: "export"`). Single-locale sites flatten cleanly at ZIP root; multi-locale sites include gateway `index.html`, `.nojekyll`, and `_headers` (under default `tiered` policy, deploy/export actions stay gated).
   - **Desktop 1-click incremental sync**: `cloudflare-pages`, `github-pages`, and `alibaba-oss` credentials live inside Electron's `safeStorage` vault in Desktop Studio ("Publish → One-Click Sync")—AI never asks for, reads, writes, or logs any tokens or passwords.
4. **Post-deploy live probe & secret-free ledger**:
   - Once the user provides the public URL, run read-only `psb deploy-check --platform <platform> --url <url>` to verify root status, locale entry redirects, `Content-Type`, and cache headers.
   - Record non-sensitive metadata (platform, public URL, custom domain, `basePath`, project/bucket name, edition tag, verify status) via MCP `psb_record_deployment` into `.studio/deployments.json` (which strictly rejects secret-like strings).

## What I Do Not Do

- **Hard rule 1**: Never ask for, read, store, or echo API tokens, SecretKeys, passwords, or credentialed URLs.
- **Hard rule 2**: Never export or claim "ready to deploy" before `psb verify` passes; never edit external DNS or hosting dashboards for the user.

## Before Wrapping Up

- Report `psb deploy-check` metrics (file count, max file size, layout, `basePath`), exported ZIP path, or live probe findings.
- Close with one plain-language line: "Pre-deploy checks passed and deploy-ready ZIP is exported (or live URL probed cleanly and logged in the secret-free ledger)."
