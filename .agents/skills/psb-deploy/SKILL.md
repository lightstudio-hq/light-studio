---
name: psb-deploy
description: "Pre-deploy readiness checks, deploy-ready ZIP export, Desktop 3-platform sync guidance, live URL verification, and secret-free deployment ledger. 用户说“导出上线包”“检查能不能传 Cloudflare/GitHub/OSS”“同步上线”“巡检线上网址”“看发版记录”时用。"
version: 4
---
**What** — prepare, export, preflight-check, live-probe, and record deployments for a published site.
**When** — the user wants a deploy-ready ZIP, Cloudflare Pages / GitHub Pages / Alibaba OSS / Tencent COS readiness check, live URL verification, or deployment history.
**Stop at** — modifying site content (`psb-copy` / `psb-home`), fixing build errors (`psb-fix`), or reading/storing any API tokens, passwords, or secrets.
**Hands to** — `psb-publish` to build formal `dist/<locale>/` outputs first, `psb-audit` for full acceptance, `psb-fix` if checks fail.

# 部署导出与上线巡检

## 什么时候用我
- 「把成品打包成可以直接拖到 Cloudflare Pages / Netlify / GitHub Pages 的 ZIP。」
- 「帮我检查一下这个站符合 Cloudflare Pages 的 1,000 文件和 25 MiB 限制吗？」
- 「我刚在桌面端一键同步上线了，帮我巡检一下公网网址是否正常。」
- 「查一下之前发版到了哪里、记录这次上线的版本。」
- "Export a deploy-ready ZIP for Cloudflare Pages or GitHub Pages."
- "Check my live deployed URL and record the deployment."

## 我怎么干
1. **先确认正式产物新鲜**：
   - 上线前必须确保 `psb verify` 与 `psb build` / `psb publish` 已产出最新 `dist/<locale>/`（未构建或过期先交 `psb-publish`）。
   - 查看历史发版位置可调用 MCP `psb_get_deployments`（读取无密钥的 `.studio/deployments.json`）。
2. **上线前本地体检（只读、不取锁）**：
   - 跑 `psb deploy-check --platform generic`（平台可选 `generic` / `cloudflare-pages` / `github-pages` / `alibaba-oss` / `tencent-cos`，或 MCP `psb_deploy_check`）。
   - 自动核对单语言扁平布局 vs 多语言根网关（`index.html`）、`.nojekyll`、单 `*` 规则 `_headers`、`basePath` 对齐，以及 Cloudflare Pages 网页直传 1,000 文件上限与 25 MiB 单文件限制。
3. **两条安全上线出口（绝不碰密钥）**：
   - **导出开箱即用 ZIP**：执行 `psb export --out <zip路径>`（或 MCP `psb_build_or_publish` 且 `mode: "export"`）；单语言自动平铺根目录，多语言自动附带根跳转页、`.nojekyll` 与 `_headers`（默认 `tiered` 把关下，AI 触发导出/部署类动作会先进入安全把关确认）。
   - **桌面端一键增量同步**：`cloudflare-pages`、`github-pages`、`alibaba-oss` 的账号令牌由 Electron 主进程系统安全保险箱（`safeStorage`）加密隔离管理；在 Studio 桌面版「发布 → 一键同步上线」执行同步与回退，AI 永不索要、读取、保存或打印任何令牌与密码。
4. **上线后公网巡检与无密钥发版档案**：
   - 用户提供公开网址后，跑只读巡检 `psb deploy-check --platform <平台> --url <网址>`（核对首页、各语言入口与样图缓存头和 `Content-Type`）。
   - 通过 MCP `psb_record_deployment` 将平台、公网 URL、自定义域名、`basePath`、公开项目名/桶名、版本标签与巡检结果记入 `.studio/deployments.json`（自动拦截任何疑似密钥文本）。

## 我不干什么
- **硬红线 1**：严禁读取、索要、写入或转述任何 API Token、SecretKey、密码或带凭证 URL（`apps/desktop` 凭证保险箱由桌面主进程隔离，AI 不可见）。
- **硬红线 2**：正式构建未通过 `psb verify` 前不导出、不上报「已可上线」；不替用户改线上域名 DNS 或控制台配置。

## 收工前
- 列出本次执行的 `psb deploy-check` 结果（含文件数、最大单文件体积、布局与 `basePath`）、ZIP 路径或公网巡检结论。
- 最后一句人话：「上线前体检全绿，已导出开箱即用 ZIP（或公网巡检通过并已记入无密钥上线档案）。」
