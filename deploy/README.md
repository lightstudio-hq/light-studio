# 个人自托管单人后台部署指南（Docker Compose + Nginx / Caddy / Coolify / Dokploy）

本目录提供 **Light Studio（光影工坊）** 个人自托管单人服务器后台版的一键部署配置（对应 [ADR-0097](../docs/adr/0097-self-hosted-single-admin-mode.md)、[ADR-0116](../docs/adr/0116-production-docker-kernel-and-macos-git-probe.md) 与 [HTTP 契约](../docs/architecture/studio-http.md) §6），出厂默认采用已锁定的 **`111`** 配置：

1. **同域独立路径 `/admin/`**：公开摄影站 `/` 由 Nginx/Caddy 直接只读托管，后台与接口通过 `/admin/` 与 `/api/` 转发到 Studio 容器；
2. **首次网页引导设密**：首次启动通过 `/api/auth/setup` 校验一次性 `PSB_SETUP_CODE` 设置站长密码；
3. **保留最近 3 版 + 单图 100 MB 上限（按 1024 进制计算）+ 开箱即用**：发布自动经 `staging -> verify -> atomic symlink swap` 更新 `PSB_WEB_ROOT/current`，支持瞬间切回上一版；挂载空数据卷也可直接启动，随后在 `/admin/` 网页选搭配建站或上传 `.tar.gz` 备份包恢复迁移。

## 文件清单

- `Dockerfile`：两阶段生产构建（`builder` 编译 Studio 前端与单文件内核 `dist-server/server.mjs` 并仅提取运行时 `sharp`；`runtime` 基于干净 `node:24-slim`，仅装 `git ca-certificates`，以非 root `USER node` 启动 `/app/server/server.mjs`，不含 devDependencies 与 Vite 启动器）；
- `../.dockerignore`：将宿主 `node_modules/`、桌面端与 Studio 构建产物、示例、本地测试/文档/审阅目录排除出镜像构建上下文；
- `docker-compose.yml`：编排 `light-studio` 与 `nginx:1.27-alpine`，均开启 `no-new-privileges:true` 与 `json-file` 日志轮转（单文件 `10m`、最多 `3` 份）；
- `docker-compose.caddy.yml`：使用 `caddy:2-alpine` 自动签发 HTTPS 证书的 Compose 方案，同样开启权限收敛与日志轮转；
- `nginx.conf`：HTTPS 终结、四项安全响应头（`HSTS`/`nosniff`/`Referrer-Policy`/`SAMEORIGIN`）、`/api/auth/login` 与 `/api/mcp` 边缘限流、`^~ /admin/`、关闭请求缓冲的 `^~ /api/`（`16m` 单分片上限）与关闭响应缓冲的 `= /api/events`；
- `Caddyfile.example`：Caddy 2 配置模板，包含安全响应头与 `/api/auth/login`、`/api/mcp*` 分路保护（`rate_limit` 需用 `xcaddy` 集成 `mholt/caddy-ratelimit` 后取消注释；标准 `caddy:2-alpine` 仍由应用内置登录锁定与限流保护）；
- `coolify-compose.yml`：Coolify 单容器部署模板（由平台代理托管 80/443）；
- `dokploy-compose.yml`：Dokploy 单容器部署模板（由平台内置 Traefik 托管 80/443）；
- `backup-cron.sh`：定时调用 `POST /api/backup/archive` 拉取整站 `.tar.gz` 备份并按保留份数自动轮转（强制检查凭据文件 `0600` 权限，零硬编码密钥）；
- `.env.example`：自托管环境变量模板（含 `PSB_MEDIA_CONCURRENCY=1`）。

## 快速启动

1. 复制环境变量并修改域名与初始化码：

```bash
cp deploy/.env.example deploy/.env
```

2. 替换 [nginx.conf](nginx.conf) 中的 `photos.example.com` 域名，并将 TLS 证书放到 `deploy/certs/`（或改用 [Caddyfile.example](Caddyfile.example)）。

3. 项目数据卷留空或放入既有项目均可（空目录会由网页向导自动建站或支持上传 `.tar.gz` 恢复），直接启动服务：

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

4. 浏览器打开 `https://<你的域名>/admin/`，输入 `PSB_SETUP_CODE` 与站长密码（若项目目录为空，可同一屏选择官方搭配直接建站，或仅先设密再从 `.tar.gz` 备份包恢复；密码初始化成功后 `/api/auth/setup` 永久关闭）。

## 低内存主机（1–2 GB RAM）建议

处理高分辨率 RAW/HEIC 与批量图片派生时，建议同时启用以下两项以防内存峰值触发 OOM：

1. 在 `.env` 中保持 `PSB_MEDIA_CONCURRENCY=1`（合法整数范围 `[1, 8]`，非法值或留空会回退至按核数自动计算）。
2. 若宿主机内存为 `2 GB` 及以下，建议配置 `2 GB` Swap：

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## Coolify / Dokploy 部署说明

- [coolify-compose.yml](coolify-compose.yml) 与 [dokploy-compose.yml](dokploy-compose.yml) 仅暴露容器内部端口 `4318`，不会与平台自带反向代理争夺宿主机 `80`/`443`。
- 请在平台控制台将 `PSB_ADMIN_ORIGIN` 设为完整的 `https://` 域名，并确认 `/api/events` 未开启响应缓冲。
- 公开摄影站静态产物位于命名卷 `psb_web` 的 `/srv/psb/web/current`；如需对外直接托管 `/`，请在该卷上挂载一个只读静态 Web 服务（如 Nginx/Caddy）。

## 定时自动备份（`backup-cron.sh`）

1. 在服务器创建仅属主可读（`chmod 600`）的站长密码文件（或已登录的 `psb_session` Cookie 文件）：

```bash
install -m 600 /dev/null /etc/psb-backup.password
printf '%s\n' '<你的站长密码>' > /etc/psb-backup.password
```

2. 添加 `crontab -e`（示例：每天 UTC 03:00 拉取备份并保留最近 7 份）：

```cron
0 3 * * * PSB_BACKUP_URL=https://photos.example.com PSB_BACKUP_PASSWORD_FILE=/etc/psb-backup.password PSB_BACKUP_DIR=/var/backups/psb PSB_BACKUP_KEEP=7 /bin/sh /path/to/repo/deploy/backup-cron.sh >> /var/log/psb-backup.log 2>&1
```

脚本会校验凭据文件权限（拒绝同组/其他人可读）、校验 `.tar.gz` 完整性（`gzip -t`），结束后自动退出临时登录会话并按数量清理超额旧归档。

## SSH 密码管理（初始化与重置）

密码管理脚本位于 [server-password.mjs](../apps/studio/scripts/server-password.mjs)（仅用 Node 原生 `scryptSync`）：

- **部署前初始化密码**：

```bash
node apps/studio/scripts/server-password.mjs init-password --project /srv/psb/project
```

- **忘记密码时重置（会同时轮换签名密钥并吊销所有既有登录会话）**：

```bash
docker compose -f deploy/docker-compose.yml exec light-studio \
  node apps/studio/scripts/server-password.mjs reset-password --project /srv/psb/project
```

- **生成用于 `PSB_INIT_PASSWORD_HASH` 的哈希串**：

```bash
node apps/studio/scripts/server-password.mjs hash-password
```

> 写入 `deploy/.env` 时请用单引号包裹整串（`'scrypt$...'`），或直接在 Compose YAML 里把每个 `$` 写成 `$$`，防止变量插值吞掉哈希分隔符。

## 日常运维：回退、备份与在线恢复

- **健康检查**：`GET /api/health` 返回 `{ version, appVersion, startedAt, runtimeMode, projectInitialized, locked, memoryRssBytes }`，不含宿主路径、密码或锁持有者细节。
- **瞬间切回上一版本**：在发布面板或调用 `POST /api/publish/rollback`（可选传 `{ "targetPublishId": "..." }`），在最近保留的 `PSB_KEEP_RELEASES`（默认 3）版间原子切换 `current` 软链接，无需重建。
- **完整项目备份导出**：在后台「设置」页点击下载备份，或调用 `POST /api/backup/archive` 流式下载 `psb-project-backup-<stamp>.tar.gz`（含 `project.json`、`content/`、`assets/originals/`、`blocks/`、`compositions/`、`migrations/`、`.agents/`、`.gitignore`、`.gitattributes`、`AGENTS.md` 及可选 `.git/`，不含 `.studio/`、`.lock`、`dist/`、`exports/`），可随时迁回桌面版（Windows / macOS）或新服务器。
- **从 `.tar.gz` 在线恢复/迁移**：既可在空服务器登录引导页上传备份包冷启动恢复，也可在「设置」页勾选覆盖确认后经 3 步 4 MB 分片（按 1024 进制计算）接口（`/api/backup/restore/*`）安全恢复；过程自动跳过并保护 `.studio/`（登录密码与当前会话不受影响）、校验合法 v2 结构并阻止路径穿越，若归档不含 `.git/` 还会自动重建初始提交并在后台补全预览派生图。
- **旧版 Compose 服务名升级提示**：Compose 编排中的主服务名已由历史代号 `psb-studio` 统一为 `light-studio`，配套 `nginx.conf` / `Caddyfile.example` 上游同步改为 `light-studio:4318`，命名卷 `psb_project` 与 `psb_web` 保持不变以保护既有数据。若从更早的本地开发部署升级，请同步更新本地反向代理配置并执行 `docker compose up -d --remove-orphans`。
