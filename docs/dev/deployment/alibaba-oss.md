---
title: 用阿里云 OSS 发布四语摄影站
summary: 用 aliyun 与 ossutil 2.4 上传四语导出目录、关闭阻止公共访问、绑定自定义域名并配置静态网站与长缓存
status: living
updated: 2026-12-16
sources:
  - docs/specs/build-output.md
  - docs/adr/0105-configurable-locale-switcher-and-deploy-ready-export.md
  - .github/skills/contrib-deploy-guide/SKILL.md
---

# 用阿里云 OSS 发布四语摄影站

## 适用赛道与定位（Track & Scope）

纯静态托管（`dist/<locale>/`）。在 Windows、macOS 或 Linux 上把四语导出目录发布到阿里云对象存储（OSS）。阿里云 OSS 默认自带域名会对网页文件强制返回 `Content-Disposition: attachment`（浏览器会下载文件而非显示网页），因此**必须绑定自定义域名**并开启静态网站「子目录首页」；选**中国香港 / 新加坡**等境外地域免 ICP 备案，选**中国内地**地域则要求绑定域名已完成备案。密码选片和表单发信不在本流程内。

## 前置准备与预估成本（Prerequisites & Estimated Cost）

- 准备已实名认证的阿里云账号（或仅含目标 Bucket 与解析权限的 RAM 子账号）、自己的域名（示例：`photos.example.com`），以及安装好阿里云 CLI 与新版 `ossutil 2.x`（实测 `aliyun 3.5.0`、`ossutil 2.4.0`），并完成 `aliyun configure` 登录配置。
- 准备两个独立解压目录 `v10/`、`v11/`，第一层需直接包含 `index.html`、`zh-CN/`、`zh-TW/`、`en/`、`ja/`。
- 按量计费估算：约为每 GB 存储 0.12 元/月起、公网下行流量约 0.50 元/GB 起（境外或高峰期略有差异）；一套约 64 MiB 四语站实测演示几轮仅花费数分钱至数毛钱人民币。

## 分步实操配置（Step-by-Step Setup）

1. 将下面命令中的 `example-photo-bucket`、`cn-hongkong` 与 `photos.example.com` 换成你自己的存储桶名、地域和子域名。先建桶、关闭「阻止公共访问」保护、开放匿名公共读，并写入开启子目录首页（`SupportSubDir: true`、`Type: "0"`）的静态网站配置：

   ```sh
   aliyun ossutil mb oss://example-photo-bucket --region cn-hongkong
   aliyun ossutil api delete-bucket-public-access-block --bucket example-photo-bucket --region cn-hongkong
   aliyun ossutil api put-bucket-acl --bucket example-photo-bucket --acl public-read --region cn-hongkong
   ```

   保存 `website.json`：

   ```json
   {
     "IndexDocument": {
       "Suffix": "index.html",
       "SupportSubDir": true,
       "Type": "0"
     }
   }
   ```

   执行 `aliyun ossutil api put-bucket-website --bucket example-photo-bucket --region cn-hongkong --website-configuration file://website.json`。

2. 绑定自定义域名并做所有权校验：先保存 `cname.json`（`{"Cname":{"Domain":"photos.example.com"}}`），调用接口拿到 `Token` 后在云解析（DNS）添加一条 `_dnsauth.<子域>` 的 `TXT` 记录，确认绑通后再把域名 `CNAME` 指向桶公网域名（如 `example-photo-bucket.oss-cn-hongkong.aliyuncs.com`）：

   ```sh
   aliyun ossutil api create-cname-token --bucket example-photo-bucket --region cn-hongkong --cname-configuration file://cname.json
   aliyun alidns AddDomainRecord --DomainName example.com --RR _dnsauth.photos --Type TXT --Value "<返回Token>"
   aliyun ossutil api put-cname --bucket example-photo-bucket --region cn-hongkong --cname-configuration file://cname.json
   aliyun alidns AddDomainRecord --DomainName example.com --RR photos --Type CNAME --Value example-photo-bucket.oss-cn-hongkong.aliyuncs.com
   ```

3. 全量同步 `v1.0` 并按文件类型刷好缓存头（OSS 不会读取包内 Cloudflare 专用的 `_headers` 文件，需要用 `set-props` 写入元数据；`ossutil 2.4.0` 会自动识别 `.html`、`.mjs`、`.avif`、`.webp` 的标准 `Content-Type`）：

   ```sh
   aliyun ossutil sync ./v10 oss://example-photo-bucket/ --region cn-hongkong -j 8 --delete --force
   aliyun ossutil set-props oss://example-photo-bucket/ -r --region cn-hongkong -j 10 --include "*.html" --cache-control "no-cache" --metadata-directive update --force
   aliyun ossutil set-props oss://example-photo-bucket/ -r --region cn-hongkong -j 10 --include "assets/*" --include "*/assets/*" --cache-control "public, max-age=31536000, immutable" --metadata-directive update --force
   ```

4. 在未登录浏览器访问 `http://photos.example.com/`（如需 `HTTPS` 小绿锁，请在 OSS 控制台「域名管理」或阿里云 CDN 挂载免费单域名 SSL 证书）。实测入口自动跳往 `/zh-CN/index.html`，`zh-CN/street/` 等深层页面直接刷新返回 `200`，右上角语言菜单在 `390 px` 窄屏与深层栏目切换正常，全部 36 幅作品 AVIF/WebP 与《夜雨街口八帧》`08 / 08` 及建筑对比均正常。
5. 二次覆盖更新 `v1.1` 时，直接同步 `v11/` 并加 `--delete` 清理废弃哈希文件、再补跑一遍两条 `set-props`；若要退回 `v1.0`，重新对着本地保留的 `v10/` 执行同样三条 `sync --delete` + `set-props` 命令即可。实测两版切换期间 37 幅 / 36 幅清单与图片全量一致。

## 6 项必测验收打勾表（6-Point Verification Checklist）

- [x] 首页、街头、建筑、关于页与作品详情通过自定义域名直接刷新返回 `200`。
- [x] 简中、繁中、英文、日文在同一栏目互切与 `390 px` 窄屏下拉菜单均不迷路、不裁切。
- [x] AVIF（`image/avif`）、WebP（`image/webp`）与 ES 模块（`text/javascript`）正常加载；经 `set-props` 后实测 HTML 返回 `no-cache`，单语言平铺 `assets/*` 与多语言 `/:locale/assets/*` 均返回 `public, max-age=31536000, immutable`。
- [ ] N/A（仅自托管）后台 HTTPS 与管理员登录 Cookie 的持久性（静态公开站可选在控制台挂载 SSL 证书实现 HTTPS）。
- [ ] N/A（仅自托管）RAW/HEIC 分片上传与代理请求体限制。
- [ ] N/A（仅自托管）整项目 `.tar.gz` 备份与三步恢复。

## 常见报错与排障（Troubleshooting）

- **用默认桶地址打开网页变成下载 `index.html`**：`*.oss-cn-*.aliyuncs.com` 默认下发 `Content-Disposition: attachment` 为平台安全策略，按步骤 2 绑定自己的域名访问即可恢复 `inline` 正常渲染。
- **执行 `put-bucket-acl public-read` 被拒绝（403）**：新建 Bucket 默认启用了「阻止公共访问」，需先执行 `delete-bucket-public-access-block`（或在控制台权限设置里关闭「阻止公共访问」）。
- **首页正常但 `/zh-CN/street/` 子目录刷新返回 `404` / `NoSuchKey`**：漏开子目录首页配置，确认 `put-bucket-website` 里包含 `"SupportSubDir": true` 与 `"Type": "0"`。
- **单独调用 `ossutil` 报凭据为空，或同步跨区上传超时**：新版 `ossutil 2.4.0` 单独运行默认不读取 `~/.aliyun/config.json`，直接通过 `aliyun ossutil ...` 即可自动复用登录态；传上千个小文件跨地域建议加 `-j 8` 并适度放宽超时，删除桶前记得同时清掉可能残留的未完成分片（`-m`）并先调用 `delete-cname` 解绑自定义域名。
- **RAM 子账号无法自动买/挂免费证书（CAS 返回 `API.Forbidden`）**：若需生产开启 `HTTPS`，由主账号在 OSS「域名管理 → 证书托管」或 CDN 控制台点击一次挂载免费证书即可。

## 隐私与安全脱敏核对（Sanitization Confirmation）

已全程使用占位桶名 `example-photo-bucket` 与示例域名 `photos.example.com`，未包含真实阿里云 `AccountId`、RAM 用户名、真实域名、AccessKey 凭据、原始截图或含 EXIF GPS 坐标的照片。
