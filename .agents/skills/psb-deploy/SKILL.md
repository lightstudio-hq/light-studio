---
name: psb-deploy
description: "Pre-deploy readiness checks, deploy-ready ZIP export, Desktop 3-platform sync guidance, live URL verification, and secret-free deployment ledger. 用户说“导出上线包”“检查能不能传 Cloudflare/GitHub/OSS”“首次上线”“覆盖更新”“回退版本”“线上排障”“看发版记录”时用。"
version: 4
---
**What** — prepare, export, preflight-check, live-probe, and record deployments for a published site.
**When** — the user wants a deploy-ready ZIP, Cloudflare Pages / GitHub Pages / Alibaba OSS / Tencent COS readiness check, live URL verification, or deployment history.
**Stop at** — modifying site content (`psb-copy` / `psb-home`), fixing build errors (`psb-fix`), or reading/storing any API tokens, passwords, or secrets.
**Hands to** — `psb-publish` to build formal `dist/<locale>/` outputs first, `psb-audit` for full acceptance, `psb-fix` if checks fail.

# 部署导出与上线巡检

## 什么时候用我
- 「把成品导出为 ZIP，帮我选合适的上传方式。」
- 「帮我检查一下这个站符合 Cloudflare Pages 的 1,000 文件和 25 MiB 限制吗？」
- 「我刚在桌面端一键同步上线了，帮我巡检一下公网网址是否正常。」
- 「查一下之前发版到了哪里、记录这次上线的版本。」
- "Export a deploy-ready ZIP for Cloudflare Pages or GitHub Pages."
- "Check my live deployed URL and record the deployment."

## 我怎么干

### 1. 先读档案，再做只读体检
- 先调 MCP `psb_get_deployments` 读取 `.studio/deployments.json`。原地更新沿用原平台、项目或桶、正式网址和 `basePath`。多条记录无法确定目标时先问用户。只查历史到此为止，线上排障直接做第 4 步的只读巡检。
- 首发或更新时若已有正式产物 `dist/<locale>/`，先确认 `psb verify` 通过且产物最新；首次尚未构建或产物过期时先交给 `psb-publish` 本地构建发布，检查报错交给 `psb-fix`。
- 运行 `psb deploy-check --platform <平台>` 或 MCP `psb_deploy_check`，不传网址，不写盘、不取锁。平台未定时用 `generic`，有预期子路径时加 `--base-path`。核对 `preDeploy` 中的文件总数、最大文件、布局和路径，检查 `_headers` 是否有重复星号。逐项看 `items`，有错误先停，按平台限制选择通道。
- 仅体检到此为止。仅导出时直接执行第 3 步的导出操作，无需登录托管平台。

### 2. 三道人工确认
以下每一关都由用户本人确认，AI 不代点，未确认就停。已有登录态也不能代替后续确认。
1. **账号授权**：用户在浏览器完成 OAuth 登录或账号授权。
2. **公开目标**：请用户核对平台、公开项目名、仓库名或桶名、子路径 `basePath` 和自定义域名。目标有变就重新体检。
3. **上线动作**：正式上传、覆盖更新或回退历史版本前，列出目标网址、版本和会被替换或删除的文件，等用户明确同意本次操作。

### 3. 按平台引导用户操作
- **导出**：`psb export --out <zip路径>` 或 MCP `psb_build_or_publish`（`mode: "export"`，提供 `outZipPath`）。全部暂存（`staging`）模式下 MCP 会直接拒绝导出（不会生成提案），此时请引导用户在工作台手动导出或先调整安全档位；`build` / `publish` 进入提案时则等用户在工作台采纳。只要求导出时交付 ZIP 即停。单语言平铺，多语言上传解压后直接包含根 `index.html`、各语言目录、`.nojekyll`、`_headers` 和 `robots.txt` 的那一层，别上传工程或原片。
- **桌面同步**：Cloudflare Pages、GitHub Pages、阿里云 OSS 也可由用户在「发布 → 一键同步上线」同步或回退，凭据由 Electron 主进程的 `safeStorage` 管理。

**Cloudflare Pages（`cloudflare-pages`）**
- 单文件超过 25 MiB 先停，缩小后重新导出。文件总数 ≤ 1,000 可选官方网页拖拽或命令行。超过 1,000 个文件即使只报 warning 也禁止网页拖拽，改用 `wrangler pages deploy`，先核对 Wrangler 的 20,000 文件上限。
- Wrangler 4.172.1 仅首次建项用 `wrangler pages project create <项目名> --production-branch <生产分支> --force`，避免误入 Workers。首发和更新均用 `wrangler pages deploy <导出目录> --project-name <项目名> --branch <生产分支>`。回退只选成功的生产部署。
- Windows 凭据保存依赖系统 `keyring`。跨盘读取报 `ENOTSUP` 时改在同盘解压或使用原包。多语言图片缓存规则用单星号 `/:locale/assets/*`。

**GitHub Pages（`github-pages`）**
- 推送前分别核实目标仓库写入权与 Pages 配置权，组织成员身份不能证明有权限。默认 `basePath` 留空（`""`）会生成相对链接，部署到 `username.github.io/repo-name/` 子路径仓库也能正常跳转与加载图片；仅当明确希望产出 `/repo-name/...` 绝对路径前缀时，才将站点配置与构建 `basePath` 对齐 `/repo-name`，并用 `psb deploy-check --platform github-pages --base-path /repo-name` 核对。
- 确认 Pages 发布分支和目录。专用发布仓库先查 `git status --short`，有改动就停。保留 `.git/`，将旧导出移到仓外备份，再复制新包内容。核对增删清单，确保旧指纹图片已删除，避免叠加残留引发 `git revert` 冲突。提交并推送到发布分支，记录提交号，等 Actions 成功。回退时撤销对应提交再推送。

**阿里云 OSS（`alibaba-oss`）**
- 引导用户开启静态网站子目录首页（`SupportSubDir: true`），避免语言目录 404。绑定自定义域名并配置 CNAME，避免默认桶域名返回 `Content-Disposition: attachment` 导致下载。
- 使用 ossutil 2.4.0。确认仅同步专用发布目录且已备份，覆盖时用 `aliyun ossutil sync` 加 `--delete` 清理废弃图片。每次同步后用 `aliyun ossutil set-props` 分别设置 `*.html` 为 `no-cache`、单语言平铺 `assets/*` 与多语言 `*/assets/*`（`--include "assets/*" --include "*/assets/*"`）为 `public, max-age=31536000, immutable`。回退时用保留的旧包重复同步和缓存设置。

**腾讯云 COS（`tencent-cos`）与 EdgeOne Pages**
- COS 静态网站：在 `~/.cos.yaml` 的 `buckets` 下显式填写 `endpoint`（如 `cos.ap-shanghai.myqcloud.com`），否则 `coscli sync` 报 `endpoint is missing`。绑定自有域名（`Type=WEBSITE`）并挂载免费 SSL 证书（子账号申请证书需手动添加 `_dnsauth.<子域>` TXT 校验，域名与证书绑定存在 3–30 分钟生效延迟），通过 `put_bucket_website` 的 `RedirectAllRequestsTo: {Protocol: https}` 开启 HTTP→HTTPS `301`。
- 同步与响应头：用 `coscli sync <导出目录> cos://<桶名>/ -r --delete --routines 8 --disable-log`（注意 `--delete` 会交互确认 `Y/N`）。因 `coscli sync` 默认把 `.avif`/`.mjs` 标成 `application/octet-stream` 且不写 `Cache-Control`，每次同步/回退后用 `cos-python-sdk-v5` 的 `copy_object(..., CopyStatus="Replaced")` 修正 `.avif`（`image/avif`）、`.mjs`（`text/javascript; charset=utf-8`）并将 `*.html` 设为 `no-cache`、单语言平铺 `assets/*` 与多语言 `*/assets/*` 设为 `public, max-age=31536000, immutable`。
- EdgeOne Pages（Makers）：在仓库外临时目录放置 `edgeone.json`（覆盖 `/*.mjs`、`/*.avif`、`/*.webp`、`/*.css` 的正确 `Content-Type` 与 `public, max-age=31536000, immutable`，以及 `/*.html` 的 `no-cache`），经 `edgeone validate` 通过后执行 `edgeone makers deploy <导出目录> -n <项目名> -e production -a chinese-mainland`（或 `global`）。CLI 临时域名（`*.edgeone.cool`）带 `eo_token` 且会注入 `unified.js` 触发 CSP 提示；在控制台绑定自有域名（自动写入 `edgeonereclaim.<子域>` TXT 与 `CNAME`）并部署免费 SSL 证书后即可无口令 HTTPS 直连、彻底消除 `unified.js` 注入并通过 `psb deploy-check --platform generic` 巡检。CLI 回退通过重推保留的旧包完成。
- 若本机开启全局/TUN Fake-IP 代理（解析出 `198.18.0.x`），`psb deploy-check` 会安全拦截（`live.ssrf_blocked`），请对中国大陆域名设为直连或在无代理网络复检。

### 4. 等公网生效，再验收记档
- 先确认平台部署任务完成。实测刷新约需 12–53 秒，按正式网址无缓存复检，仍是旧版就等待后重试。用本次新增或撤下的作品确认版本，不凭上传成功或 HTTP 200 宣告上线。
- 调 `psb_deploy_check` 传入 `platform` 和正式 `url`，或运行 `psb deploy-check --platform <平台> --url <正式网址>`。检查根入口、首张 AVIF/WebP 的状态码、MIME、`Cache-Control` 及异常 `attachment`，多语言站还要检查语言跳转入口。按 `items[].scope` 区分本地提醒与公网问题。应有的探测项缺失或公网有告警、错误时先排障再复检。
- 单纯巡检不记档。桌面同步或回退后重读 `psb_get_deployments`：仅当本次操作对应的最新记录已是 `verifyStatus: "passed"` 时跳过重复追加；若桌面端首次自动探测因刷新未完成而记下了 `failed` / `warnings` / `unverified`，请在复检全部通过且版本吻合后重新追加一条 `verifyStatus: "passed"` 的记录。档案只保留最近 10 条。
- 需要记档时，公网检查全部通过且版本吻合后，才调 `psb_record_deployment` 追加无密钥记录。填入实际 `platform`（`generic` 仅用于体检）、`url`、`projectOrBucket`，明确传 `verifyStatus: "passed"`，按实补充 `customDomain`、`basePath`、`editionTag`、`filesCount`、`note`。若返回 `staged: true`（如 `staging` 模式），说明尚未写入 `.studio/deployments.json`，请引导用户在工作台「提案箱」采纳该提案，再重读 `psb_get_deployments` 确认已落盘。

## 我不干什么
- 不索要、读取、转述或写入账号密码、API Token、AccessKey、Cookie、`ghp_` / `LTAI` / `AKID` 等密钥或带 `user:pass@` 的 URL，备注也不例外。
- 不替用户授权、决定公开目标、确认上传或回退，不替用户修改 DNS 或控制台配置。

## 收工前
报告实际完成的步骤、体检结果、ZIP 路径或正式网址、是否记档。若记档返回 `staged: true`，报告待采纳提案编号并提醒采纳前尚未落盘。未通过时说明阻塞项和下一步，不提前宣告成功。
