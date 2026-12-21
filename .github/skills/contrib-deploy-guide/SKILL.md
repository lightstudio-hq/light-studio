---
name: contrib-deploy-guide
description: Author verified cloud static-hosting or self-hosted server deployment guides for Light Studio under docs/dev/deployment/<platform-slug>.md with mandatory acceptance checklist and privacy/secret sanitization.
---

# Authoring Cloud & Self-Hosted Deployment Guides (`contrib-deploy-guide`)

## 1. Output Path & Target Platforms

Write each verified deployment guide to:

```text
docs/dev/deployment/<platform-slug>.md
```

Examples of supported platforms:
- **Static hosting track (`dist/<locale>/`)**: `cloudflare-pages`, `github-pages`, `tencent-cos-edgeone`, `alibaba-oss`, `huawei-obs`, `baidu-bos`.
- **Self-hosted server track (`PSB_RUNTIME_MODE=server`)**: `tencent-lighthouse-docker`, `alibaba-ecs-docker`, `huawei-hecs-docker`, `caddy-docker-vps`, `nginx-docker-vps`.

Every file MUST include standard repository YAML frontmatter (`title`, `summary`, `status: living`, `updated: YYYY-MM-DD`, `sources`).

## 2. Fixed 6-Section Document Structure

Keep every deployment guide concise, reproducible, and structured with these exact 6 sections:

1. **适用赛道与定位（Track & Scope）**: State clearly whether the guide targets **Pure Static Hosting (`dist/<locale>/`)** or **Self-Hosted Web Studio (`PSB_RUNTIME_MODE=server`)**, and note target OS/runtime assumptions.
2. **前置准备与预估成本（Prerequisites & Estimated Cost）**: Domain, DNS, object-storage bucket or VPS specs, minimum memory/disk, and realistic cost range (or free tier limits).
3. **分步实操配置（Step-by-Step Setup）**: Reproducible commands, environment variables (`PSB_ADMIN_ORIGIN`, `PSB_WEB_ROOT`, `PSB_SETUP_CODE`, etc.), and reverse-proxy / bucket rules (`deploy/docker-compose.yml` or `deploy/docker-compose.caddy.yml`).
4. **6 项必测验收打勾表（6-Point Verification Checklist）**:
   - [ ] Homepage and sub-route direct refresh / deep links do not return `404`
   - [ ] All 4 site locales switch cleanly without broken relative assets
   - [ ] High-resolution WebP/AVIF derived images load with expected cache headers (`immutable` on `/assets/*`, `no-cache` on HTML)
   - [ ] Self-hosted only: HTTPS works end-to-end and admin login cookie (`HttpOnly`, `SameSite=Lax`, `Secure`) persists across reload
   - [ ] Self-hosted only: Chunked upload of large RAW/HEIC files (`4 MB` chunks, total up to `100 MB`, 1024-based) succeeds without hitting `client_max_body_size` / proxy body limits
   - [ ] Self-hosted only: Full-project `.tar.gz` backup download and 3-step restore round-trip succeeds
5. **常见报错与排障（Troubleshooting）**: Real error codes/symptoms observed during testing (`403 Origin`, `413 Request Entity Too Large`, SSE buffering, `404` on `/zh/about/`) and exact fixes.
6. **隐私与安全脱敏核对（Sanitization Confirmation）**: Confirm the guide contains zero real secrets or personal identifiers.

## 3. Mandatory Privacy & Secret Sanitization Checklist

Before committing any guide or screenshots, verify **ALL** of the following are absent from prose, code blocks, config snippets, and images:

- Real public IP addresses (use `203.0.113.10` / `198.51.100.x` RFC 5737 documentation IPs)
- Real personal or ICP-filed domains (use `photos.example.com`)
- Cloud `AccessKey` / `SecretKey` / API tokens / SSH private keys
- Real `PSB_SETUP_CODE`, admin passwords, `PSB_INIT_PASSWORD_HASH`, or session cookies
- Unsanitized personal photos containing EXIF GPS coordinates or private portrait metadata

## 4. Mandatory Verification Commands

After adding or updating a guide, refresh the documentation index and run the gates:

```bash
node scripts/check-agent-docs.mjs --write-index
pnpm docs:check
pnpm format:check
```
