---
title: 用 Cloudflare Pages 发布四语摄影站
summary: 用 Wrangler 上传完整导出目录，核对四语深链和图片缓存，在同一生产项目更新与回退
status: living
updated: 2026-12-16
sources:
  - docs/specs/build-output.md
  - docs/adr/0105-configurable-locale-switcher-and-deploy-ready-export.md
  - .github/skills/contrib-deploy-guide/SKILL.md
---

# 用 Cloudflare Pages 发布四语摄影站

## 适用赛道与定位（Track & Scope）

纯静态托管（`dist/<locale>/`）。在 Windows、macOS 或 Linux 上发布已导出的作品集。四语站要上传包含所有语言的**共同父目录**。浏览器直接读取静态文件，线上无需 Node.js、反向代理或 Studio 环境变量。密码选片和表单发信不在本流程内。

## 前置准备与预估成本（Prerequisites & Estimated Cost）

- 使用 Cloudflare 账号和免费 Pages 地址即可，演示站预计每月 0 美元。无需购买域名、配置 DNS、开通存储桶或租用服务器。
- 安装 Node.js 24 和 npm。实测使用 Wrangler 4.172.1。准备两个独立的解压目录 `v10/`、`v11/`，保留旧版以便核对。
- [Direct Upload 限制](https://developers.cloudflare.com/pages/get-started/direct-upload/)中，控制台拖拽最多 1,000 个文件，Wrangler 最多 20,000 个，单文件均不超过 25 MiB。两版分别有 1,359 和 1,399 个文件，**直接选 Wrangler**。日后若要切换为 Git 集成，需另建项目。

## 分步实操配置（Step-by-Step Setup）

1. 打开 `v10/`，确认第一层有 `index.html`、`zh-CN/`、`zh-TW/`、`en/`、`ja/`、`_headers` 和 `.nojekyll`。只上传这一层与其内容。不要上传外层练习包、工程或原片。
2. 在两个版本的父目录打开终端。将 `photo-demo` 换成自己的项目名，授权时确认目标账号。以下命令使用同一个生产分支。

   ```sh
   npx wrangler@4.172.1 login --scopes account:read user:read pages:write
   npx wrangler@4.172.1 pages project create photo-demo --production-branch main --force
   npx wrangler@4.172.1 pages deploy ./v10 --project-name photo-demo --branch main
   npx wrangler@4.172.1 pages deployment list --project-name photo-demo
   ```

3. 在 **Workers & Pages → 项目 → Deployments** 记下首个 Production 部署。用无登录窗口打开项目的固定生产地址。中文入口从 `/zh-CN/index.html` 经 `308` 到 `/zh-CN/`，最终 `200`。在「街头夜话」切到日语，刷新后应保留 `/ja/street/`。
4. 更新时执行 `npx wrangler@4.172.1 pages deploy ./v11 --project-name photo-demo --branch main`。刷新**同一个生产地址**，核对《礁岸孤帆》、新作详情及旧作。实测从发起上传到首次看到新图约 20 秒。两版原包都能上线，长缓存需另查下表。
5. 回退时在 Deployments 找到此前成功的生产部署，打开操作菜单，选 **Rollback to this deployment** 并确认。也可调用 [Pages 回退 API](https://developers.cloudflare.com/api/pages/deployments/methods/rollback/)（本次采用）。在生产地址核对新图已消失、旧组照仍可翻页、`zh-CN/site-manifest.json` 的 `assets` 从 37 项回到 36 项。[预览部署不能作为回退目标](https://developers.cloudflare.com/pages/configuration/rollbacks/)。

## 6 项必测验收打勾表（6-Point Verification Checklist）

- [x] 首页、街头、建筑、关于页与作品详情可直达，刷新最终返回 `200`。
- [x] 简中、繁中、英文、日文在同一栏目互切，390 px 宽度下菜单未裁切。
- [ ] 原包的 HTML 返回 `no-cache`，AVIF 和 WebP 可显示，但图片未命中 `immutable`。下述修正已在独立预览验证，原包此项保留未通过。
- [ ] N/A（仅自托管）后台 HTTPS 与管理员登录 Cookie 的持久性。
- [ ] N/A（仅自托管）RAW/HEIC 分片上传与代理请求体限制。
- [ ] N/A（仅自托管）整项目 `.tar.gz` 备份与三步恢复。

## 常见报错与排障（Troubleshooting）

- **建项提示 `Missing entry-point`**。实测该版 CLI 将创建请求转到 Workers。确认目标为 Pages 后，仅在首次 `pages project create` 加 `--force`。已有项目直接部署，勿在更新时重新创建。
- **图片返回 `public, max-age=0, must-revalidate`**。在开发者工具 Network 选实际图片，检查响应头。原包 `/*/assets/*` 有两个星号，[Pages 路径规则](https://developers.cloudflare.com/pages/configuration/headers/)只允许一个。复制导出目录做预览，在 `_headers` 中仅替换图片规则，保留 HTML 规则。

  ```text
  /:locale/assets/*
    Cache-Control: public, max-age=31536000, immutable
  ```

  用 `--branch verify-cache` 部署修正副本，在预览与生产中比较同一张图。预览已返回一年长缓存。只对内容变化就更名的资源启用此规则，确认后再发布到生产。
- **找不到八帧**。栏目灯箱只列三张。从第一张点「查看作品详情」，进入《夜雨街口八帧》后用「下一帧」翻到 `08 / 08`。建筑页拖动分隔线未误开灯箱，但两张竖幅中人物横倒。先核对导出图片的方向，再重新导出。

## 隐私与安全脱敏核对（Sanitization Confirmation）

已用示例项目名，未附账号、个人域名、IP、令牌、登录信息、原始截图或含 GPS 的照片。发布自己的作品前，请检查公开联系信息及导出图片元数据。
