---
title: ADR-0116 生产 Docker 精简内核、健康检查、多架构 CI 与 macOS Git 探测修复
summary: 引入单文件服务端打包脚本 build-server-bundle.mjs 与两阶段非 root Docker 镜像，补充多架构 CI 推前冒烟测试、反代加固、Paas 模板、定时备份脚本、扩展无敏感信息 /api/health、PSB_MEDIA_CONCURRENCY 并发环境变量、macOS /usr/bin/git 占位陷阱修复与默认只读更新清单地址。
status: accepted
updated: 2026-12-19
sources:
  - docs/ARCHITECTURE.md
  - docs/architecture/studio-http.md
  - docs/adr/0060-check-update-manual-prompt.md
  - docs/adr/0097-self-hosted-single-admin-mode.md
---

# ADR-0116：生产 Docker 精简内核、健康检查、多架构 CI 与 macOS Git 探测修复（D-317）

- 状态：accepted
- 日期：2026-12-19
- 决策编号：D-317

## 背景

1. **Docker 镜像臃肿且仍依赖 Vite 启动器**：旧版 `deploy/Dockerfile` 采用单阶段构建，将全部 `devDependencies`（含 `electron`、`@playwright/test`、`typescript`、`eslint`、`vitest`、`vite`）以及源码/工具链直接打入生产镜像，并以 root 用户通过 `apps/studio/scripts/serve.mjs`（Vite SSR 加载器）启动服务，既放大镜像体积与攻击面，也缺少 `linux/arm64` 构建与推前健康检查冒烟验证。
2. **反代与低内存自托管运维缺口**：`deploy/nginx.conf` 与 `deploy/Caddyfile.example` 缺少基础安全响应头与登录/MCP 边缘限流；`docker-compose` 缺少 `no-new-privileges:true` 与日志轮转；缺少 Coolify/Dokploy 单容器模板、无硬编码密钥的定时备份脚本，以及在 1–2 GB RAM 主机上收敛 `sharp` 派生并发的环境变量入口。
3. **`GET /api/health` 诊断信息过少**：原有载荷仅有 `{ version, appVersion, startedAt }`，监控探针与容器编排无法只读判断运行模式、站点是否初始化、项目是否持锁及进程 RSS 内存。
4. **macOS 干净系统 `/usr/bin/git` 占位弹窗陷阱与空更新地址**：在未安装 Xcode Command Line Tools 的干净 macOS 上，`/usr/bin/git` 始终以 `xcrun` 占位存根形式存在；旧版 `resolveDesktopGit` 只判断 `existsSync('/usr/bin/git')`，会误报 `available: true` 并在调用时触发系统弹窗。同时 `apps/desktop/src/update.ts` 缺少默认只读 GitHub Releases 清单地址。

## 决策

### 一、单文件生产服务端打包与两阶段非 root Docker 镜像

1. 新增 `apps/studio/scripts/build-server-bundle.mjs`（参考 `apps/desktop/scripts/build-kernel.mjs`）并在 `apps/studio/package.json` 增加 `"build:server"`：使用 `esbuild` 将 `apps/studio/scripts/kernel-entry.mjs` 打包为 `apps/studio/dist-server/server.mjs`（`sharp` 与 `@img/*` 保持 external，支持 `--stage-sharp` 按当前平台/架构复制 pnpm 已锁定的最小 `sharp` 运行时依赖并禁止包含开发依赖），同步复制 `preview-samples/images/` 与最小 `package.json`，并断言产物不含仓库绝对路径、不含 Vite 引用、保留 external `sharp` 导入。
2. 重写 `deploy/Dockerfile` 为两阶段构建：
   - `builder`（`node:24-slim`）：设置 `ELECTRON_SKIP_BINARY_DOWNLOAD=1`，执行 `pnpm install --frozen-lockfile`、`pnpm --filter @psb/studio build` 与 `node apps/studio/scripts/build-server-bundle.mjs --stage-sharp`；
   - `runtime`（`node:24-slim`）：仅安装 `git ca-certificates`，配置系统级 Git 身份与 `safe.directory /srv/psb/project`、`commit.gpgsign false`，创建归属 `node:node` 的 `/srv/psb/project` 与 `/srv/psb/web`，仅复制 `/app/package.json`、`/app/server/{server.mjs,images,node_modules}`、`/app/ui`、`/app/style-families`、`/app/runtime-vendors` 与 `/app/.agents`，显式设置 `PSB_UI_DIR=/app/ui`、`PSB_PRODUCTION_STYLE_FAMILIES=/app/style-families`、`PSB_RUNTIME_VENDORS=/app/runtime-vendors`，切换 `USER node`，直接执行 `CMD ["node", "/app/server/server.mjs"]`。
3. 收紧 `.dockerignore`，排除 `.git`、`**/node_modules`、桌面与 Studio 构建产物（含 `dist-server`）、历史审阅/草稿目录、`examples`、`tests`、`docs`、`_local` 与临时文件。

### 二、多架构 Docker CI 与推前冒烟验证

更新 `.github/workflows/docker-publish.yml`：接入 `docker/setup-qemu-action@v3`，在推送 GHCR 前先构建并运行 `linux/amd64` 镜像，轮询 `GET http://127.0.0.1:4318/api/health` 确认 HTTP 200 且 `ok: true`、`runtimeMode: "server"`、`memoryRssBytes > 0` 后清理容器；冒烟通过再以 `platforms: linux/amd64,linux/arm64` 推送多架构镜像。

### 三、反代加固、PaaS 模板与定时备份

1. `deploy/nginx.conf`：添加 `Strict-Transport-Security`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`、`X-Frame-Options: SAMEORIGIN`（同步写入含 `add_header` 的子 `location` 块以防覆盖），新增 `limit_req_zone` / `429` 边缘限流（`= /api/auth/login` 与 `^~ /api/mcp`），保留 `/api/events` SSE 禁缓冲与 `/api/` `16m` 上传上限。
2. `deploy/Caddyfile.example`：添加站点级四项安全响应头与 `-Server`，拆分 `/api/auth/login` 与 `/api/mcp*` 路由并给出 `caddy-ratelimit` 注释示例（保障官方 `caddy:2-alpine` 开箱可启动，同时仍由应用内置限流与登录锁定保护）。
3. `deploy/docker-compose.yml` 与 `deploy/docker-compose.caddy.yml`：同步 `PSB_UI_DIR: '/app/ui'`、`PSB_MEDIA_CONCURRENCY: '${PSB_MEDIA_CONCURRENCY:-1}'`，为所有服务补充 `security_opt: [no-new-privileges:true]` 与 `json-file` 日志轮转（`max-size: 10m`、`max-file: 3`）。
4. 新增 `deploy/coolify-compose.yml`、`deploy/dokploy-compose.yml` 与 `deploy/backup-cron.sh`（不硬编码密钥、强校验凭据文件属主权限 `0600`/`0400`、校验 `gzip -t` 并按 `PSB_BACKUP_KEEP` 轮转旧归档）；更新 `deploy/.env.example` 与 `deploy/README.md`，补充 2 GB Swap 与低内存调优指引。

### 四、扩展 `/api/health` 与 `PSB_MEDIA_CONCURRENCY`

1. 新增 `apps/studio/src/server/health.ts` 并接入 `GET /api/health`：在保留 `{ version, appVersion, startedAt }` 基础上新增 `{ runtimeMode, projectInitialized, locked, memoryRssBytes }`；只读调用 `readLockInfo` 判定加锁状态（损坏/不可读按 G2-14 视为 `locked: true`），绝不泄露宿主路径、令牌、密钥或锁持有者细节。
2. 更新 `packages/media/src/pool.ts` 的 `defaultConcurrency()`：优先解析环境变量 `PSB_MEDIA_CONCURRENCY`（严格整数文本并钳位至 `[1, 8]`；未设置或非法文本安全回退 `Math.min(4, Math.max(1, availableParallelism() - 1))`）。

### 五、macOS 干净系统 Git 探测修复与默认只读更新清单地址

1. `apps/desktop/src/create-project.ts` 的 `resolveDesktopGit` 新增可选注入探针 `DesktopGitProbe`（`exists`、`hasXcodeClt`）：打包态 `darwin` 优先探测 `/opt/homebrew/bin/git` 与 `/usr/local/bin/git`；仅在命中 `/usr/bin/git` 时只读执行 `xcode-select -p`（退出 0 才返回 `available: true`），三处均不存在时返回 `{ command: 'git', available: false }`，避免误触发系统 Command Line Tools 安装弹窗。
2. `apps/desktop/src/update.ts` 导出 `DEFAULT_UPDATE_MANIFEST_URL = 'https://github.com/lightstudio-hq/light-studio/releases/latest/download/update-manifest.json'`：当传入 `undefined` 或空白字符串时自动使用默认只读清单地址；自定义合法 URL 仍覆盖默认值，非法非空输入仍以 `bad-input` 短路。严格遵循 ADR-0060 只读手动检查红线，不自动下载或安装。

## 影响与权衡

- **收益**：生产镜像不再包含开发依赖与 Vite，支持 `amd64`/`arm64` 双架构与非 root 运行；低内存 VPS 与反代安全性显著提升；干净 macOS 不再被 `/usr/bin/git` 存根弹窗打断；桌面端开箱具备默认只读更新检查地址。
- **残余注意**：`apps/studio/dist-server/` 尚未写入根 `.gitignore` / `.prettierignore` / `eslint.config.mjs`（超出本轮 R1-B 工作树允许范围），合流后应补充忽略项以防本地执行 `build:server` 后触发格式或 lint 报错；`docker-publish.yml` 的 `linux/arm64` 构建与 `backup-cron.sh` 实机 crontab 需在具备 Docker/Linux 环境的 CI 或主机中复核。
