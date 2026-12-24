---
title: 用腾讯云轻量应用服务器（Docker + 宿主机 Nginx）自托管在线后台
summary: 在 2C 4GB Ubuntu 24.04 腾讯云轻量服务器上使用内网镜像构建、单容器绑定 127.0.0.1:4318 与宿主机 Nginx 并存部署的完整步骤与 6 项验收记录
status: living
updated: 2026-12-23
sources:
  - deploy/README.md
  - deploy/Dockerfile
  - deploy/docker-compose.yml
  - deploy/nginx.conf
  - .github/skills/contrib-deploy-guide/SKILL.md
---

# 用腾讯云轻量应用服务器（Docker + 宿主机 Nginx）自托管在线后台

## 适用赛道与定位（Track & Scope）

自托管单人在线后台（`PSB_RUNTIME_MODE=server`）。适用于**服务器已跑有其他业务、宿主机已占用 `80`/`443` 端口**的场景：Light Studio 容器仅监听 `127.0.0.1:4318`，由宿主机既有的 `nginx 1.24.0`（Ubuntu 24.04 LTS）新增一条独立站点配置文件提供同域 `/` 公开站 + `/admin/` 管理后台 + `/api/` 接口反代，实现与既有业务零干扰共存。

## 前置准备与预估成本（Prerequisites & Estimated Cost）

- **服务器规格（本轮实测）**：腾讯云轻量应用服务器（中国内地地域，Ubuntu 24.04 LTS `x86_64`），`2C 4GB RAM + 2GB Swap`，`60 GB SSD`（剩余约 `31 GB`），已安装 Docker（实测 `29.1.3`）、Docker Compose（实测 `2.40.3`）与 Nginx（实测 `1.24.0`），云防火墙放行 `22`/`80`/`443`。
- **域名与证书**：已完成 ICP 备案的子域名 `photos.example.com` 的 `A` 记录指向服务器公网 IP（示例：`203.0.113.10`），免费 SSL 证书全链与私钥已放置于 `/etc/nginx/ssl/photos.example.com/{fullchain,privkey}.pem`（私钥权限 `0600`）。
- **低内存安全基线**：同机共存时建议配置 `PSB_MEDIA_CONCURRENCY=1` 与容器内存上限 `mem_limit: 900m`，并在构建镜像时限制内存以免挤压既有服务。
- **预估成本**：轻量服务器 `2C 4GB` 按活动或包年约几十元/月起；如已有存量服务器按本指南并存部署，边际新增费用为 0 元。

## 分步实操配置（Step-by-Step Setup）

1. **上传源码并使用腾讯云内网镜像构建**：
   - 将仓库干净源码（排除 `node_modules/` 与 `.git/`）解压到 `/opt/light-studio-test/src`；
   - 复制 [deploy/Dockerfile](../../../deploy/Dockerfile) 为 `/opt/light-studio-test/Dockerfile.tencent`，将两阶段 `FROM node:24-slim` 替换为腾讯云内网镜像 `FROM mirror.ccs.tencentyun.com/library/node:24-slim`，并在 `apt-get` 前切换为 `mirrors.tencentyun.com`、`pnpm` 切换为 `https://registry.npmmirror.com`；
   - 若服务器未安装 Docker `buildx` 插件，使用 `DOCKER_BUILDKIT=0` 并附带内存护栏构建（实测耗时 `215 秒`，成品镜像 `656 MB` / 压缩 `183 MB`）：

   ```sh
   sudo DOCKER_BUILDKIT=0 docker build \
     --memory=1400m --memory-swap=1800m \
     -f /opt/light-studio-test/Dockerfile.tencent \
     -t light-studio:local \
     /opt/light-studio-test/src
   ```

2. **创建宿主机公开站目录与 `.env`**：

   ```sh
   sudo mkdir -p /srv/psb/web
   sudo chown 1000:1000 /srv/psb/web
   sudo chmod 755 /srv/psb /srv/psb/web
   ```

   创建 `/opt/light-studio-test/.env`（权限设为 `0600`）：

   ```dotenv
   PSB_ADMIN_ORIGIN=https://photos.example.com
   PSB_UI_BASE=/admin/
   PSB_SETUP_CODE=<YOUR_STRONG_ONE_TIME_SETUP_CODE>
   PSB_KEEP_RELEASES=3
   PSB_MAX_UPLOAD_FILE_BYTES=104857600
   PSB_MEDIA_CONCURRENCY=1
   PSB_TRUSTED_PROXIES=loopback
   ```

3. **编写仅监听本机回环的单容器 Compose**：

   保存 `/opt/light-studio-test/docker-compose.yml`（不启动额外 Nginx 容器，`psb_web` 命名卷直接绑定 `/srv/psb/web` 供宿主机 Nginx 只读读取 `current` 软链接）：

   ```yaml
   services:
     light-studio:
       image: light-studio:local
       container_name: light-studio
       restart: unless-stopped
       mem_limit: 900m
       security_opt:
         - no-new-privileges:true
       logging:
         driver: json-file
         options:
           max-size: "10m"
           max-file: "3"
       environment:
         PSB_RUNTIME_MODE: "server"
         PSB_AUTH_MODE: "server-session"
         PSB_STUDIO_HOST: "0.0.0.0"
         PSB_STUDIO_PORT: "4318"
         PSB_PROJECT_ROOT: "/srv/psb/project"
         PSB_WEB_ROOT: "/srv/psb/web"
         PSB_ADMIN_ORIGIN: "${PSB_ADMIN_ORIGIN}"
         PSB_UI_BASE: "${PSB_UI_BASE:-/admin/}"
         PSB_UI_DIR: "/app/ui"
         PSB_KEEP_RELEASES: "${PSB_KEEP_RELEASES:-3}"
         PSB_MAX_UPLOAD_FILE_BYTES: "${PSB_MAX_UPLOAD_FILE_BYTES:-104857600}"
         PSB_MEDIA_CONCURRENCY: "${PSB_MEDIA_CONCURRENCY:-1}"
         PSB_TRUSTED_PROXIES: "${PSB_TRUSTED_PROXIES:-loopback}"
         PSB_SETUP_CODE: "${PSB_SETUP_CODE}"
       volumes:
         - psb_project:/srv/psb/project
         - psb_web:/srv/psb/web
       ports:
         - "127.0.0.1:4318:4318"
       healthcheck:
         test:
           [
             "CMD",
             "node",
             "-e",
             "fetch('http://127.0.0.1:4318/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))",
           ]
         interval: 15s
         timeout: 5s
         retries: 5

   volumes:
     psb_project:
     psb_web:
       driver: local
       driver_opts:
         type: none
         o: bind
         device: /srv/psb/web
   ```

   启动容器并确认本机健康探针：

   ```sh
   sudo docker compose -f /opt/light-studio-test/docker-compose.yml --env-file /opt/light-studio-test/.env up -d
   curl -s http://127.0.0.1:4318/api/health
   ```

4. **新增独立宿主机 Nginx 站点配置（适配 Ubuntu 24.04 Nginx `1.24.0`）**：

   新建 `/etc/nginx/sites-available/light-studio`（绝不修改既有其他站点配置或全局 `nginx.conf` / `mime.types`）：

   ```nginx
   limit_req_zone $binary_remote_addr zone=psb_login:10m rate=10r/m;
   limit_req_zone $binary_remote_addr zone=psb_mcp:10m rate=60r/m;

   server {
       listen 80;
       listen [::]:80;
       server_name photos.example.com;

       location /.well-known/acme-challenge/ {
           root /var/www/certbot;
       }

       location / {
           return 301 https://$host$request_uri;
       }
   }

   server {
       listen 443 ssl http2;
       listen [::]:443 ssl http2;
       server_name photos.example.com;

       ssl_certificate     /etc/nginx/ssl/photos.example.com/fullchain.pem;
       ssl_certificate_key /etc/nginx/ssl/photos.example.com/privkey.pem;
       ssl_protocols TLSv1.2 TLSv1.3;

       limit_req_status 429;

       add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
       add_header X-Content-Type-Options "nosniff" always;
       add_header Referrer-Policy "strict-origin-when-cross-origin" always;
       add_header X-Frame-Options "SAMEORIGIN" always;

       root /srv/psb/web/current;
       index index.html;

       # Ubuntu 24.04 默认 mime.types 缺少 .mjs，必须单独声明
       location ~* "^/(?:[a-z]{2}(?:-[A-Z]{2})?/)?assets/.*\.mjs$" {
           types { text/javascript mjs; }
           default_type text/javascript;
           add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
           add_header X-Content-Type-Options "nosniff" always;
           add_header Referrer-Policy "strict-origin-when-cross-origin" always;
           add_header X-Frame-Options "SAMEORIGIN" always;
           add_header Cache-Control "public, max-age=31536000, immutable";
           try_files $uri =404;
       }

       location ~* "^/(?:[a-z]{2}(?:-[A-Z]{2})?/)?assets/.*\.(webp|avif|jpg|jpeg|png|css|js|woff2)$" {
           add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
           add_header X-Content-Type-Options "nosniff" always;
           add_header Referrer-Policy "strict-origin-when-cross-origin" always;
           add_header X-Frame-Options "SAMEORIGIN" always;
           add_header Cache-Control "public, max-age=31536000, immutable";
           try_files $uri =404;
       }

       location / {
           add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
           add_header X-Content-Type-Options "nosniff" always;
           add_header Referrer-Policy "strict-origin-when-cross-origin" always;
           add_header X-Frame-Options "SAMEORIGIN" always;
           add_header Cache-Control "no-cache";
           try_files $uri $uri/ $uri/index.html =404;
       }

       location = /admin {
           return 301 /admin/;
       }

       location ^~ /admin/ {
           proxy_pass http://127.0.0.1:4318;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_set_header X-Forwarded-Host $host;
       }

       location = /api/auth/login {
           limit_req zone=psb_login burst=5 nodelay;
           client_max_body_size 1m;
           proxy_pass http://127.0.0.1:4318;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_set_header X-Forwarded-Host $host;
       }

       location = /api/auth/setup {
           limit_req zone=psb_login burst=5 nodelay;
           client_max_body_size 1m;
           proxy_pass http://127.0.0.1:4318;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_set_header X-Forwarded-Host $host;
       }

       location ^~ /api/mcp {
           limit_req zone=psb_mcp burst=20 nodelay;
           client_max_body_size 16m;
           proxy_request_buffering off;
           proxy_pass http://127.0.0.1:4318;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_set_header X-Forwarded-Host $host;
       }

       location = /api/backup/archive {
           client_max_body_size 1m;
           proxy_pass http://127.0.0.1:4318;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_set_header X-Forwarded-Host $host;
           proxy_buffering off;
           proxy_cache off;
           proxy_read_timeout 600s;
       }

       location ~ "^/api/(?:upload|backup/restore)/[^/]+/commit$" {
           client_max_body_size 1m;
           proxy_pass http://127.0.0.1:4318;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_set_header X-Forwarded-Host $host;
           proxy_read_timeout 600s;
       }

       location ^~ /api/ {
           client_max_body_size 16m;
           proxy_request_buffering off;
           proxy_pass http://127.0.0.1:4318;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_set_header X-Forwarded-Host $host;
       }

       location = /api/events {
           proxy_pass http://127.0.0.1:4318;
           proxy_http_version 1.1;
           proxy_set_header Connection "";
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_set_header X-Forwarded-Host $host;
           proxy_buffering off;
           proxy_cache off;
           proxy_read_timeout 3600s;
       }
   }
   ```

   启用站点并先做语法测试再热重载：

   ```sh
   sudo ln -sf /etc/nginx/sites-available/light-studio /etc/nginx/sites-enabled/light-studio
   sudo nginx -t && sudo systemctl reload nginx
   ```

5. **首次初始化与日常发布**：打开 `https://photos.example.com/admin/`，使用 `PSB_SETUP_CODE` 设定站长密码并选择起步搭配建站（或通过 3 步上传既有 `.tar.gz` 备份包冷启动恢复）。初始化完成后 `/api/auth/setup` 永久关闭。

## 6 项必测验收打勾表（6-Point Verification Checklist）

- [x] **首页与子路由直达刷新不报 `404`**：公开站 `/`、`/street/`、`/zh-TW/street/`、`/en/street/`、`/ja/street/` 直接打开及 `F5` 刷新均返回 `200`；`psb deploy-check --platform generic --url https://photos.example.com/` 在本机直连通过（0 errors / 0 warnings）。
- [x] **四语互切无资源断链**：`zh-CN`（主语言挂在根路径）、`zh-TW`、`en`、`ja` 在 `1440 px` 与 `390 px` 视口全部 `200`、无横向溢出、零裂图、零浏览器报错与零 CSP 拦截。
- [x] **WebP/AVIF 缓存与安全头正确**：HTML 返回 `Cache-Control: no-cache`；`.avif`（`image/avif`）、`.webp`（`image/webp`）与 `.mjs`（`text/javascript`）均返回单一 `Cache-Control: public, max-age=31536000, immutable`；全部四项安全头（`HSTS`、`nosniff`、`Referrer-Policy`、`SAMEORIGIN`）均生效。
- [x] **HTTPS 端到端与登录 Cookie 刷新持久**：未登录访问 `/api/state` 返回 `401`；`/admin/` 设密后 `/api/auth/setup` 永久关闭；登录 Cookie 含 `HttpOnly`、`SameSite=Lax`、`Secure`，刷新后台页面后登录态保留；`/api/events` SSE 事件流无缓冲立即推送首包。
- [x] **大文件分片上传无 `413`**：生成 `12.09 MiB` 合法高分辨率 PNG，按 `4 MiB × 4` 分片经 `PUT /api/upload/:id/chunk/:index` 上传并合并入库成功，全程无 `413 Request Entity Too Large`。
- [x] **双版发布原子回退与整站 `.tar.gz` 备份 3 步恢复往返**：修改站点名称并发布新版后公开站即时更新，调用 `POST /api/publish/rollback` 原子切换 `current` 软链接瞬间恢复旧版；调用 `POST /api/backup/archive` 下载完整 `.tar.gz`（约 `12.6 MiB`，校验含 `project.json`、`content/`、`assets/originals/` 且不含 `.studio/`），经 `init → chunk → commit` 3 步恢复后站点名称完整复原，且当前登录会话与管理员密码保持有效。

## 常见报错与排障（Troubleshooting）

- **`docker build` 报 `BuildKit is enabled but the buildx component is missing`**：部分预装 Docker 的 Ubuntu 镜像未附带 `buildx` 插件。命令前加 `DOCKER_BUILDKIT=0` 改用经典构建器即可顺利完成。
- **`nginx -t` 报 `pcre2_compile() failed: missing closing parenthesis`**：正则 `location` 里只要包含花括号量词（如 `[a-z]{2}`、`(?:upload|backup/restore)`），**必须用双引号把整条正则包起来**，否则 Nginx 会把 `{` 误当配置块起始符。
- **Nginx `1.24.0` 报 `unknown directive "http2"`**：`http2 on;` 是 Nginx `1.25.1+` 才支持的语法；Ubuntu 24.04 自带的 `1.24.0` 请改用 `listen 443 ssl http2;`。
- **`.mjs` 被返回 `application/octet-stream`**：Ubuntu 24.04 默认 `/etc/nginx/mime.types` 缺少 `mjs` 映射。在本站配置内单独为 `assets/.*\.mjs$` 块添加 `types { text/javascript mjs; } default_type text/javascript;`，避免修改全局 `mime.types` 影响同机其他业务。
- **重复出现两条 `Cache-Control` 响应头**：如果在同一个 `location` 中同时写了 `expires 365d;` 与 `add_header Cache-Control "public, max-age=31536000, immutable";`，Nginx 会下发两条 `Cache-Control`。删掉 `expires 365d;` 仅保留 `add_header` 即可。
- **脚本直调 `PUT /api/.../chunk/:index` 被拦截（`csrf-sec-fetch-site`）**：自托管写接口启用了四重 CSRF 守卫，浏览器会自动携带 `Sec-Fetch-Site: same-origin`；如用自动化脚本验收，需在请求头显式带上 `Origin` 与 `Sec-Fetch-Site: same-origin`。
- **手工打包的 `.tar.gz` 备份在恢复时报错 `invalid-archive-entry`**：打包站点根目录时务必显式排除 `.txn/`、`.git/`（或使用后台 `POST /api/backup/archive` 官方导出的归档），不要用通配 `./` 把运行态锁/事务目录打进包内。
- **同机共存时的内存与回滚检查**：`sudo docker ps` 可核对 `light-studio` 仅绑定 `127.0.0.1:4318`，且未动宿主机既有 `80`/`443` 其他服务进程；`limit_req_status 429;` 建议放进 `server {}` 块内以免影响全局。

## 隐私与安全脱敏核对（Sanitization Confirmation）

本文档所有域名、IP、凭据、初始化校验码与路径名均已脱敏（统一使用 `photos.example.com`、`203.0.113.10` 与 `<YOUR_STRONG_ONE_TIME_SETUP_CODE>` 占位），不含任何真实密钥、临时密码、服务器公网 IP、实例编号、证书编号、个人域名或同机既有私有业务名称。
