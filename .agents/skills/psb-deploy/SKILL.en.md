---
name: psb-deploy
description: "Pre-deploy readiness checks, deploy-ready ZIP export, Desktop 3-platform sync guidance, initial deploy/update/rollback walkthroughs, live URL verification, and secret-free deployment ledger."
version: 4
---
**What** — prepare, export, preflight-check, live-probe, and record deployments for a published site.
**When** — the user wants a deploy-ready ZIP, Cloudflare Pages / GitHub Pages / Alibaba OSS / Tencent COS readiness check, first deployment, overwrite update, rollback, live troubleshooting, or deployment history.
**Stop at** — modifying site content (`psb-copy` / `psb-home`), fixing build errors (`psb-fix`), or reading/storing any API tokens, passwords, or secrets.
**Hands to** — `psb-publish` to build formal `dist/<locale>/` outputs first, `psb-audit` for full acceptance, `psb-fix` if checks fail.

# Deploy Prep, Export & Live Verification

## When to Use Me

- "Export a deploy-ready ZIP and help me pick the right upload method."
- "Check if my site fits Cloudflare Pages' 1,000-file and 25 MiB limits."
- "I synced my site in Desktop Studio—probe the live public URL to verify."
- "Show recent deployment records or log this new release."

## How I Work

### 1. Read the ledger first, then run a read-only preflight
- Call MCP `psb_get_deployments` first to read `.studio/deployments.json`. For in-place updates, reuse the existing platform, project or bucket, public URL, and `basePath`. If multiple records make the target ambiguous, ask the user first. For history-only requests, stop here; for live troubleshooting, jump directly to Step 4's read-only probe.
- For initial deploys or updates, if formal `dist/<locale>/` outputs already exist, confirm `psb verify` passed and outputs are fresh; on a brand-new site without `dist/` yet (or if stale), hand off to `psb-publish` to build first, and failing checks to `psb-fix`.
- Run `psb deploy-check --platform <platform>` or MCP `psb_deploy_check` without a URL (read-only, lock-free). Use `generic` if the platform is undecided, and pass `--base-path` when a subpath is expected. Review `preDeploy` metrics (total file count, largest file, layout, and `basePath`), confirm `_headers` has no double-wildcard rule, and inspect every `items` entry. Stop on errors and choose the upload path based on platform limits.
- For preflight-only requests, stop here. For export-only requests, go straight to the export step in Section 3 without signing into any hosting platform.

### 2. Three human approval gates
Each gate must be confirmed by the user directly—never click through or approve on their behalf. Existing login sessions never replace later approvals.
1. **Account authorization**: The user completes browser OAuth login or account authorization themselves.
2. **Public target**: Have the user confirm the platform, public project name, repository name or bucket name, `basePath`, and custom domain. Re-run preflight if the target changes.
3. **Release action**: Before uploading, overwriting a live site, or rolling back to a prior version, list the target URL, version, and files to be replaced or deleted, and wait for explicit approval for this action.

### 3. Guide platform-specific steps
- **Export**: Run `psb export --out <zip-path>` or MCP `psb_build_or_publish` (`mode: "export"` with `outZipPath`). Under `staging` mode, MCP rejects direct export (no proposal is created)—guide the user to export manually in Studio or adjust the safety tier first; if `build` or `publish` enters a proposal, wait for the user to apply it in Studio. For export-only requests, stop after delivering the ZIP. Single-locale packages flatten at root; for multi-locale sites, upload the unzipped layer that directly contains root `index.html`, each locale directory, `.nojekyll`, `_headers`, and `robots.txt`—never upload project sources or originals.
- **Desktop sync**: For Cloudflare Pages, GitHub Pages, and Alibaba OSS, users may also sync or roll back in Desktop Studio under "Publish → One-Click Sync", where credentials are isolated inside Electron's `safeStorage` vault.

**Cloudflare Pages (`cloudflare-pages`)**
- Stop if any single file exceeds 25 MiB; shrink it and re-export. For `<= 1,000` files, either official drag-and-drop upload or CLI works. Above `1,000` files, forbid drag-and-drop even if it only emits a warning—switch to `wrangler pages deploy` and confirm Wrangler's 20,000-file limit first.
- With Wrangler 4.172.1, pass `--force` only when creating a project the first time (`wrangler pages project create <project-name> --production-branch <branch> --force`) to avoid being routed to Workers. Use `wrangler pages deploy <export-dir> --project-name <project-name> --branch <branch>` for both initial deploys and updates. Roll back only to a successful production deployment.
- Windows credential storage relies on the system `keyring`. If cross-drive reads fail with `ENOTSUP`, extract on the same drive or use the original archive. Multi-locale image caching rules must use a single splat: `/:locale/assets/*`.

**GitHub Pages (`github-pages`)**
- Before pushing, verify both repository write access and Pages configuration access separately—organization membership alone does not prove permission. Leaving `basePath` empty (`""`) generates relative links and works directly on `username.github.io/repo-name/` project subpaths; only set site config and build `basePath` to `/repo-name` if you explicitly want absolute subpath prefixes, and verify with `psb deploy-check --platform github-pages --base-path /repo-name`.
- Confirm the Pages publishing branch and directory. In a dedicated publish repo, check `git status --short` first and stop if dirty. Keep `.git/`, move the previous export outside the repo as a backup, then copy the new bundle in. Review additions and deletions to confirm stale hashed images are removed so leftover files do not trigger `git revert` conflicts. Commit and push to the publishing branch, record the commit SHA, and wait for Actions to succeed. To roll back, revert that commit and push again.

**Alibaba OSS (`alibaba-oss`)**
- Guide the user to enable static-website subdirectory index pages (`SupportSubDir: true`) to prevent 404s on locale directories. Bind a custom domain and configure CNAME so the default bucket domain does not return `Content-Disposition: attachment` and force downloads.
- Use ossutil 2.4.0. Confirm only the dedicated publish directory is synced and backed up, and pass `--delete` to `aliyun ossutil sync` when overwriting so obsolete images are removed. After every sync, run `aliyun ossutil set-props` to set `*.html` to `no-cache` and both single-locale flat `assets/*` and multi-locale `*/assets/*` (`--include "assets/*" --include "*/assets/*"`) to `public, max-age=31536000, immutable`. To roll back, repeat sync and `set-props` using the preserved previous bundle.

**Tencent COS (`tencent-cos`) & EdgeOne Pages**
- COS static website: List the bucket `endpoint` explicitly under `buckets` in `~/.cos.yaml` (e.g., `cos.ap-shanghai.myqcloud.com`), otherwise `coscli sync` fails with `endpoint is missing`. Bind a custom domain (`Type=WEBSITE`) with an SSL certificate (sub-accounts may need manual `_dnsauth.<subdomain>` TXT verification; domain/cert binding can take 3–30 minutes to propagate), and enable HTTP-to-HTTPS `301` redirect via `put_bucket_website` with `RedirectAllRequestsTo: {Protocol: https}`.
- Sync & metadata: Run `coscli sync <export-dir> cos://<bucket>/ -r --delete --routines 8 --disable-log` (note `--delete` prompts `Y/N`). Because `coscli sync` leaves `.avif`/`.mjs` as `application/octet-stream` without `Cache-Control`, after every sync or rollback run `cos-python-sdk-v5` `copy_object(..., CopyStatus="Replaced")` to set `image/avif`, `text/javascript; charset=utf-8`, `no-cache` on `*.html`, and `public, max-age=31536000, immutable` on both single-locale flat `assets/*` and multi-locale `*/assets/*`.
- EdgeOne Pages (Makers): Place an `edgeone.json` outside the git repo to override `/*.mjs`, `/*.avif`, `/*.webp`, and `/*.css` with the proper `Content-Type` plus `public, max-age=31536000, immutable`, and `/*.html` with `no-cache`. Validate with `edgeone validate`, then run `edgeone makers deploy <export-dir> -n <project> -e production -a chinese-mainland` (or `global`). CLI preview domains (`*.edgeone.cool`) enforce `eo_token` and inject `unified.js` (triggering CSP warnings); binding a custom domain in the console (which syncs `edgeonereclaim.<subdomain>` TXT and `CNAME`) and deploying the free SSL certificate removes both `eo_token` and `unified.js` and passes `psb deploy-check --platform generic`. Roll back via CLI by re-deploying the preserved previous bundle.
- If a local TUN/Fake-IP proxy resolves domains to `198.18.0.x`, `psb deploy-check` blocks the probe (`live.ssrf_blocked`); bypass the proxy for mainland domains or run the probe from a direct connection.

### 4. Wait for propagation, verify live, then record
- Wait until the platform deploy task completes. Observed propagation takes roughly 12–53 seconds; probe the public URL without cache, and wait and retry if the old version is still served. Verify the actual version using an added or removed work—never declare success solely from an upload completing or HTTP 200.
- Call `psb_deploy_check` with `platform` and public `url`, or run `psb deploy-check --platform <platform> --url <url>`. Verify root status, first AVIF/WebP status, MIME type, `Cache-Control`, and unexpected `attachment` headers, plus locale redirects on multi-locale sites. Distinguish local reminders from live issues via `items[].scope`. If expected probe entries are missing or any live warning/error remains, troubleshoot and re-probe first.
- Never record on probe-only runs. After Desktop sync or rollback, re-read `psb_get_deployments`: skip appending only when the latest entry for this operation already has `verifyStatus: "passed"`. If the initial automatic probe ran before propagation finished and recorded `failed`, `warnings`, or `unverified`, append a fresh `verifyStatus: "passed"` entry once a retry live probe passes and the live version matches. The ledger keeps only the latest 10 entries.
- When recording is requested, call `psb_record_deployment` only after live checks pass completely and the version matches. Provide the real `platform` (`generic` is for checks only), `url`, and `projectOrBucket`, explicitly pass `verifyStatus: "passed"`, and fill in `customDomain`, `basePath`, `editionTag`, `filesCount`, and `note` as accurate. If it returns `staged: true` (for example under `staging` mode), `.studio/deployments.json` has not been updated yet—instruct the user to apply the proposal in Studio's Proposals panel and re-read `psb_get_deployments` to confirm it landed.

## What I Do Not Do

- Never ask for, read, echo, or write passwords, API tokens, AccessKeys, cookies, secret prefixes (`ghp_` / `LTAI` / `AKID`), or URLs containing `user:pass@`, including inside notes.
- Never authorize accounts, pick public targets, or confirm uploads or rollbacks on the user's behalf; never edit DNS or hosting console settings for the user.

## Before Wrapping Up

Report the steps actually completed, preflight/probe results, exported ZIP path or public URL, and whether the release was recorded. If recording returned `staged: true`, report the pending proposal ID and note that it is not yet written to disk until applied. If checks failed, list blockers and next steps without prematurely declaring success.
