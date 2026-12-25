---
title: 用腾讯云 COS 与 EdgeOne Pages 发布四语摄影站
summary: 在腾讯云 COS（静态网站）与 EdgeOne Pages（Makers 免费版）部署四语导出包的完整命令、缓存与 MIME 修复、HTTPS 配置与排障
status: living
updated: 2026-12-23
sources:
  - docs/specs/build-output.md
  - docs/adr/0105-configurable-locale-switcher-and-deploy-ready-export.md
  - .github/skills/contrib-deploy-guide/SKILL.md
---

# 用腾讯云 COS 与 EdgeOne Pages 发布四语摄影站

## 适用赛道与定位（Track & Scope）

纯静态托管（`dist/<locale>/`）。本指南同时覆盖腾讯云两条静态托管路线，均在 Windows 11（PowerShell 7 / Node.js `24.11.1` / `pnpm 12.14.0`）完成真机实测：

- **路线 1B：腾讯云对象存储（COS）静态网站**：适合已拥有完成 ICP 备案域名（中国内地地域）或免备案境外地域、希望完全掌控存储桶、响应头与 HTTP→HTTPS 跳转的用户。
- **路线 1A：腾讯云 EdgeOne Pages（Makers 免费版）**：适合零服务器运维、希望一键通过 CLI 推送导出包并自动全球/国内边缘分发的用户。

密码选片和表单发信等服务端交互不在纯静态赛道内。

## 前置准备与预估成本（Prerequisites & Estimated Cost）

- **通用准备**：已完成实名认证的腾讯云账号、自有域名（示例：`photos.example.com`，若使用中国内地 COS 桶或中国大陆加速节点须完成 ICP 备案）、本地独立解压目录 `v10/` 与 `v11/`（第一层直接包含 `index.html`、`zh-CN/`、`zh-TW/`、`en/`、`ja/`、`_headers`、`.nojekyll`、`robots.txt`）。
- **工具安装**：
  - `tccli`（实测 `3.1.174.1`，含 `tencentcloud-sdk-python` 与 `cos-python-sdk-v5`）：`pip install --upgrade tccli`；
  - `coscli`（实测 `v1.0.9`）：从 [tencentyun/coscli Releases](https://github.com/tencentyun/coscli/releases/tag/v1.0.9) 下载匹配系统架构的二进制，重命名为 `coscli`（Windows 为 `coscli.exe`）加入 `PATH`；
  - `edgeone`（实测 `1.7.12`）：`npm install -g edgeone`。
- **凭据配置（仅写入用户主目录，严禁提交到任何仓库）**：
  - `~/.tccli/default.credential`：填入仅含目标存储桶、DNSPod 解析等最小权限的子账号密钥；执行 `tccli configure set region ap-shanghai && tccli configure set output json` 并用 `tccli sts GetCallerIdentity` 验证；
  - `~/.cos.yaml`：**必须显式列出目标桶的 `endpoint`**，否则 `coscli sync` 会直接报错 `endpoint is missing`：

    ```yaml
    cos:
      base:
        secretid: <YOUR_SECRET_ID>
        secretkey: <YOUR_SECRET_KEY>
        sessiontoken: ""
        protocol: https
      buckets:
        - name: example-bucket-1250000000
          alias: example-bucket-1250000000
          region: ap-shanghai
          endpoint: cos.ap-shanghai.myqcloud.com
    ```

  - EdgeOne 中国站登录：执行 `edgeone login --site china`（或 CI 令牌方式）并用 `edgeone whoami`、`edgeone workspace ls` 确认工作空间为 `Active`。
- **预估成本**：
  - COS 标准存储约 0.118 元/GB/月、公网下行流量约 0.50 元/GB 起；一套 8.4–9.6 MiB 的四语摄影站（约 296–328 个文件）多轮实测仅消耗数分钱。
  - EdgeOne Pages（Makers）Free 套餐免费额度内 0 元起步（受免费版配额与加速区域策略约束）。

## 分步实操配置（Step-by-Step Setup）

### 路线 1B：腾讯云 COS 静态网站

1. **开启静态网站与 HTTP→HTTPS 强制跳转**：
   - 将存储桶设为公有读（`public-read`），在「静态网站」中设置默认首页 `IndexDocument=index.html`；
   - 绑定自定义源站域名 `photos.example.com`（`Type=WEBSITE`），在 DNSPod 添加 `CNAME` 指向 `example-bucket-1250000000.cos-website.ap-shanghai.myqcloud.com` 并挂载免费 SSL 证书；
   - 用 `cos-python-sdk-v5` 为静态网站开启全站 HTTP→HTTPS `301` 跳转（实测 `http://photos.example.com/` 立即返回 `301 Moved Permanently` 到 `https://photos.example.com/`）：

   ```python
   client.put_bucket_website(
       Bucket="example-bucket-1250000000",
       WebsiteConfiguration={
           "IndexDocument": {"Suffix": "index.html"},
           "RedirectAllRequestsTo": {"Protocol": "https"},
       },
   )
   ```

2. **全量同步 `v1.0`**：

   ```sh
   coscli sync ./v10 cos://example-bucket-1250000000/ -r --delete --routines 8 --disable-log
   ```

   注意：`--delete` 在终端会交互询问 `sync:delete above objects(Y or N)?`，脚本自动化需先确认删除清单再输入 `Y`。

3. **批量修正 MIME 类型与缓存响应头**：
   - 实测 `coscli sync` 刚上传完时，`.avif` 和 `.mjs` 默认 `Content-Type` 会变成 `application/octet-stream`，且所有文件均无 `Cache-Control`（COS 不读取包内 `_headers`）。
   - 用 `cos-python-sdk-v5` 对桶内对象执行一次 `copy_object(..., CopyStatus='Replaced')`（**注意该 SDK 参数名是 `CopyStatus='Replaced'`，不是 `MetadataDirective`**），统一修正 MIME 并拆分缓存策略：`*.html` 设为 `no-cache`，单语言平铺 `assets/*` 与多语言 `*/assets/*`（判定 `key.startswith("assets/") or "/assets/" in key`）均设为 `public, max-age=31536000, immutable`：

   ```python
   MIME_MAP = {
       ".html": "text/html; charset=utf-8",
       ".css": "text/css; charset=utf-8",
       ".js": "text/javascript; charset=utf-8",
       ".mjs": "text/javascript; charset=utf-8",
       ".json": "application/json; charset=utf-8",
       ".xml": "application/xml; charset=utf-8",
       ".txt": "text/plain; charset=utf-8",
       ".webp": "image/webp",
       ".avif": "image/avif",
   }
   client.copy_object(
       Bucket="example-bucket-1250000000",
       Key=key,
       CopySource={
           "Bucket": "example-bucket-1250000000",
           "Key": key,
           "Region": "ap-shanghai",
       },
       CopyStatus="Replaced",
       ContentType=desired_ct,
       CacheControl=desired_cc,
   )
   ```

4. **线上体检与验证**：在未开启 Fake-IP 代理的网络环境下执行：

   ```sh
   pnpm psb deploy-check --platform tencent-cos --url https://photos.example.com/
   ```

   实测返回 `status: "passed"`（0 errors / 0 warnings），`/`、`/zh-CN/index.html` 返回 `text/html; charset=utf-8` + `no-cache`，`.avif` 返回 `image/avif` + `immutable`，`.webp` 返回 `image/webp` + `immutable`，`.mjs` 返回 `text/javascript; charset=utf-8` + `immutable`，均无 `Content-Disposition: attachment`。

5. **覆盖更新 `v1.1` 与回退 `v1.0`**：每次更新或回退均对目标解压目录重复步骤 2（`--delete` 清理废弃指纹文件）和步骤 3（刷新新增或覆盖对象的 MIME 与 `Cache-Control`）。实测更新至 `v1.1` 后新增作品页立即可访问（`200`），再同步回 `v1.0` 后该页面立即返回 `404` 且首页标记恢复为基线版本。

### 路线 1A：腾讯云 EdgeOne Pages（Makers 免费版）

1. **在仓库外临时目录放置 `edgeone.json`（修复 `.avif`/`.webp`/`.mjs`/`.css` MIME 与缓存头）**：
   - 实测 EdgeOne Makers 绑定自有域名并走源站回源时，默认会对 `.avif` 和 `.mjs` 返回 `Content-Type: application/octet-stream`，且静态资源缓存头缺少 `immutable`（仅 `max-age=31536000`）。在发布目录放置覆盖 5 类扩展名的 `edgeone.json` 可一次性修好：

   ```json
   {
     "headers": [
       {
         "source": "/*.mjs",
         "headers": [
           { "key": "Content-Type", "value": "text/javascript; charset=utf-8" },
           { "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }
         ]
       },
       {
         "source": "/*.avif",
         "headers": [
           { "key": "Content-Type", "value": "image/avif" },
           { "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }
         ]
       },
       {
         "source": "/*.webp",
         "headers": [
           { "key": "Content-Type", "value": "image/webp" },
           { "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }
         ]
       },
       {
         "source": "/*.css",
         "headers": [
           { "key": "Content-Type", "value": "text/css; charset=utf-8" },
           { "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }
         ]
       },
       {
         "source": "/*.html",
         "headers": [{ "key": "Cache-Control", "value": "no-cache" }]
       }
     ]
   }
   ```

   执行 `edgeone validate` 确认输出 `none error in configuration file`。

2. **执行部署（支持 `chinese-mainland` 与 `global` 区域）**：
   - **切勿在项目源码仓库根目录执行 `edgeone login` 或 `edgeone deploy`**（CLI 会自动改写当前目录的 `.gitignore`），务必在导出目录或独立临时目录执行：

   ```sh
   edgeone makers deploy ./v10 -n my-photo-site -e production -a chinese-mainland --json
   ```

   如需境外免备案分发，可将 `-a chinese-mainland` 改为 `-a global`。实测 296–328 个文件单次上传并完成边缘部署耗时约 `36–39` 秒。

3. **绑定自定义域名、申请免费证书与回退方式**：
   - `edgeone` CLI `1.7.12` 与受限子账号暂不提供自定义域名绑定或原生历史回退命令。CLI 输出的临时预览域名（`*.zh-cn.edgeone.cool` 或 `*.edgeone.run`）强制附带 `?eo_token=...`（3 小时有效）。
   - 正式上线时在腾讯云控制台「EdgeOne Pages → 目标项目 → 域名管理」添加 `photos.example.com`，若域名托管于 DNSPod，控制台会自动同步归属校验 TXT（`edgeonereclaim.<子域>`）与 `CNAME` 解析记录。
   - **开启 HTTPS 与强制跳转**：在同一页面申请免费 SSL 证书（TrustAsia DV）并等待状态变为「已部署」。生效后实测 `http://photos.example.com/` 自动 `302` 跳转 `https://photos.example.com/`，无需 `eo_token`，且**彻底消除了临时域名自动注入 `unified.js` 脚本的问题**。
   - **公网体检与更新回退**：在直连网络执行：

     ```sh
     pnpm psb deploy-check --platform generic --url https://photos.example.com/
     ```

     实测返回 `status: "passed"`（0 errors / 0 warnings），双视口（`1440 px` / `390 px`）无缓存检查零报错、零裂图、零 CSP 拦截。更新时重跑 `edgeone makers deploy ./v11 ...`（实测推送约 `38` 秒，边缘约 `10` 秒生效）；CLI 回退只需重推保留的旧包 `edgeone makers deploy ./v10 ...`（实测推送约 `37` 秒，边缘约 `25` 秒生效）。

## 6 项必测验收打勾表（6-Point Verification Checklist）

- [x] **首页与深层路由直达刷新不报 `404`**：COS 与 EdgeOne 均已实测根路径自动进入 `/zh-CN/index.html`，`/zh-CN/street/`、`/zh-CN/about-contact/` 与作品详情页直接打开及 `F5` 刷新均返回 `200`。
- [x] **四语互切无资源断链**：`zh-CN`、`zh-TW`、`en`、`ja` 在 `1440 px` 桌面与 `390 px` 窄屏均正常切换且无横向溢出、零裂图。
- [x] **AVIF/WebP 派生图与缓存头正确**：COS（经 SDK 刷头后）与 EdgeOne（经 `edgeone.json` 配置后）均实测 HTML `no-cache`、`assets/*` `public, max-age=31536000, immutable`、`.avif` 为 `image/avif`、`.webp` 为 `image/webp`、`.mjs` 为 `text/javascript; charset=utf-8`，无 `Content-Disposition: attachment`。
- [ ] N/A（仅自托管）后台 HTTPS 与管理员登录 Cookie（`HttpOnly`、`SameSite=Lax`、`Secure`）刷新持久。
- [ ] N/A（仅自托管）RAW/HEIC 分片上传（`4 MB` 分片、上限 `100 MB`）无代理请求体限制。
- [ ] N/A（仅自托管）整项目 `.tar.gz` 备份下载与 3 步分片恢复往返。

> 注：COS 静态网站（`psb deploy-check --platform tencent-cos`）与 EdgeOne Pages 自有域名（`psb deploy-check --platform generic`）双路线均已从中国大陆公网直连验证通过（0 errors / 0 warnings），无缓存 `1440 px` / `390 px` 双视口浏览器检查均为零报错、零裂图、零 CSP 拦截。

## 常见报错与排障（Troubleshooting）

- **`coscli sync` 报错 `endpoint is missing`**：`~/.cos.yaml` 中 `buckets` 为空列表时 `coscli v1.0.9` 无法推断地域域名。在 `buckets` 下补齐 `name`、`alias`、`region`、`endpoint: cos.<region>.myqcloud.com`。
- **`cos-python-sdk-v5` 调用 `copy_object` 报 `No Parameter Named MetadataDirective`**：该 SDK 使用 `CopyStatus="Replaced"` 而非 `MetadataDirective`。
- **COS 上传后 `.avif` / `.mjs` 被当成二进制下载或浏览器拒载模块**：`coscli sync` 默认把两者上传为 `application/octet-stream`。同步后用脚本按扩展名批量重写 `Content-Type`（`image/avif`、`text/javascript; charset=utf-8`）和 `Cache-Control`。
- **COS 仅用默认桶域名弹出下载框 / 子账号申请 SSL 卡住 / 绑定域名未即时生效**：COS 默认桶域名同样会强制附件下载，必须绑定自定义域名（`Type=WEBSITE`）；子账号申请免费 SSL 证书时需手动在 DNSPod 添加 `_dnsauth.<子域>` 的 `TXT` 记录完成所有权验证；COS 绑定自定义域名与证书通常存在 **3–30 分钟**生效延迟，属正常现象。
- **EdgeOne 绑定自有域名后 `.avif` / `.mjs` 类型不对或缺少 `immutable`**：走 COS 源站回源时，边缘节点默认将 `.avif` 与 `.mjs` 标为 `application/octet-stream` 且响应头只带 `max-age=31536000` 不带 `immutable`。务必在发布包内放入上文完整的 5 规则 `edgeone.json` 并先跑 `edgeone validate`。
- **EdgeOne 刚配好 CNAME 时访问 HTTPS 提示证书域名不匹配（`SEC_E_WRONG_PRINCIPAL`）**：免费 SSL 证书尚未签发或尚未在控制台部署完成前，边缘节点 `443` 端口会临时返回腾讯云默认泛域名证书（`CN = *.cdn.myqcloud.com`）。请在控制台「域名管理」确认申请免费证书并待状态变为「已部署」后再做 HTTPS 验收。
- **EdgeOne 临时预览域名报 CSP 拦截 `unified.js`**：EdgeOne Makers 会向临时预览域名（`*.edgeone.cool`）的 HTML 自动注入平台统计/校验脚本 `https://cdnstatic.tencentcs.com/edgeone/pages/assets/unified.js`，会被 Light Studio 严格的默认 CSP（`default-src 'none'; script-src 'self'`）拦截并在控制台打印报错（不影响本站自身脚本和照片渲染）。实测绑定正式自有域名后该脚本彻底消失，控制台零报错。
- **本机运行 `psb deploy-check` 报 `live.ssrf_blocked`（指向 `198.18.0.x`）或访问中国大陆节点被拒**：本机开启全局代理 / TUN Fake-IP 模式时，域名会被解析为保留测试段 `198.18.0.0/15`，触发 CLI 内置的内网防探测保护；同时海外代理出口可能被中国大陆边缘节点返回 `401` 或拦截。请将自己的域名设为代理直连，或在真实中国大陆公网直连环境下执行 `deploy-check`。
- **EdgeOne CLI 意外改动仓库 `.gitignore`**：`edgeone login` 会在当前工作目录自动追加 `.env`、`.edgeone/*`、`.tef_dist/*` 到 `.gitignore`。切记在仓库外临时目录执行 EdgeOne 命令。

## 隐私与安全脱敏核对（Sanitization Confirmation）

本文档所有域名、存储桶名、区域示例与命令行参数均已使用占位符（`photos.example.com`、`example-bucket-1250000000`），不含任何真实 `SecretId`、`SecretKey`、EdgeOne 令牌、工作空间 ID、项目 ID、证书编号、个人域名、公网 IP、账号 ID 或含 GPS 的真实照片信息。
