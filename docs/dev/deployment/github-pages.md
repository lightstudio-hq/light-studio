---
title: 用 GitHub Pages 发布四语摄影站
summary: 从公开仓库根目录发布四语导出包，在项目子路径核对资源与深链，用 Git 提交更新和回退
status: living
updated: 2026-12-16
sources:
  - docs/specs/build-output.md
  - docs/adr/0105-configurable-locale-switcher-and-deploy-ready-export.md
  - .github/skills/contrib-deploy-guide/SKILL.md
---

# 用 GitHub Pages 发布四语摄影站

## 适用赛道与定位（Track & Scope）

纯静态托管（`dist/<locale>/`）。适合在 Windows、macOS 或 Linux 上用 Git 管理公开作品集。这里用普通项目仓库，网址带 `/photo-demo/` 子路径。四语包已使用相对路径，无需改写站内链接。线上无需 Node.js、反向代理或 Studio 环境变量，不提供密码选片或表单发信。

## 前置准备与预估成本（Prerequisites & Estimated Cost）

- GitHub Free 的公开仓库可用 Pages，演示站预计每月 0 美元。使用默认 HTTPS 地址，无需另购域名、配置 DNS、存储桶或服务器。
- 按 [GitHub Pages 限制](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)，发布站点上限为 1 GB，每月带宽软限制为 100 GB。分支发布每小时构建软限制为 10 次。大批改图宜合成一次提交。
- 安装 Git 和 GitHub CLI。确认 `gh auth status` 显示目标账号，首次使用可执行 `gh auth login`。准备解压好的 `v10/` 与 `v11/`，与发布仓库分开放置。

## 分步实操配置（Step-by-Step Setup）

1. 在 GitHub 新建空白 **Public** 仓库 `photo-demo`，不要初始化 README。在父目录运行 `gh repo clone OWNER/photo-demo`，将 `OWNER` 换成仓库所有者。也可直接执行 `gh repo create photo-demo --public --clone`。
2. 将 `v10/` **里面的内容**复制到 `photo-demo/`。根目录要直接看见 `index.html`、`.nojekyll`、`_headers` 和 `zh-CN/`、`zh-TW/`、`en/`、`ja/`。保留 `.git/`，只放准备公开的导出文件。

   ```sh
   cd photo-demo
   git add -A
   git ls-files --error-unmatch .nojekyll index.html zh-CN/index.html zh-TW/index.html en/index.html ja/index.html
   git diff --cached --stat
   git commit -m "Publish gallery v1.0"
   git branch -M main
   git push -u origin main
   ```

3. 进入仓库 **Settings → Pages → Build and deployment**，在 Source 选 **Deploy from a branch**，选择 **main** 和 **/ (root)**，保存。等 Actions 部署成功再点 **Visit site**。也可在首次启用时从仓库目录执行本次使用的等效命令，二选一即可。

   ```sh
   gh api --method POST 'repos/{owner}/{repo}/pages' -f 'source[branch]=main' -f 'source[path]=/'
   gh api 'repos/{owner}/{repo}/pages' --jq '.html_url'
   ```

4. 在未登录窗口打开返回的网址。确认入口落在 `/photo-demo/zh-CN/index.html`。在「街头夜话」切换日语，网址应保留 `/photo-demo/ja/street/` 前缀。刷新作品详情，检查 Network 的图片请求同样带仓库名。
5. 更新前确认 `git status --short` 为空。在这个**专用发布仓库**中，将旧版导出内容移到仓外备份，保留 `.git/`。复制 `v11/` 的全部内容，重复步骤 2 的文件检查，确认旧指纹文件的删除也在变更中。

   ```sh
   git add -A
   git diff --cached --stat
   git commit -m "Publish gallery v1.1"
   git rev-parse HEAD
   git push origin main
   ```

   记下更新提交号。实测从提交到同一公网首页出现《礁岸孤帆》约 53 秒。核对新旧作品详情，37 幅作品各抽一份衍生图均与清单哈希相符。
6. 回退时先确认工作区干净。用 `git revert --no-edit UPDATE_SHA` 撤销单次更新，把 `UPDATE_SHA` 换成步骤 5 的提交号，再执行 `git push origin main`。构建成功后确认首页不再有新图、`zh-CN/site-manifest.json` 的 `assets` 恢复到 36 项，旧组照仍可打开。此方法保留两次发布历史。

## 6 项必测验收打勾表（6-Point Verification Checklist）

- [x] 项目首页、栏目、关于页和作品详情直接刷新返回 `200`。
- [x] 简中、繁中、英文、日文互切都保留项目子路径，390 px 宽度下菜单未裁切。
- [x] AVIF、WebP 正常显示，实测图片和 HTML 均为 `max-age=600`。按平台默认值验收，未获得自定义的 `immutable` 和 `no-cache`。
- [ ] N/A（仅自托管）后台 HTTPS 与管理员登录 Cookie 的持久性。
- [ ] N/A（仅自托管）RAW/HEIC 分片上传与代理请求体限制。
- [ ] N/A（仅自托管）整项目 `.tar.gz` 备份与三步恢复。

## 常见报错与排障（Troubleshooting）

- **刚启用时返回 `404`**。本次约 31 秒后首次返回 `200`。先核对 [发布来源](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) 和 Actions 状态。若部署成功仍找不到页面，确认访问的是含项目名的网址，入口没有多套一层目录，且 `.nojekyll` 已被 Git 跟踪。
- **回退报 `untracked working tree files would be overwritten`**。整包叠加后可能留有旧资源。用 `git status --short` 找出冲突文件，核对备份后移到仓外，再重试回退。不要直接清空未跟踪文件。
- **更新后仍见旧图**。`_headers` 不控制本站响应。对照最新部署的提交号，在 Network 禁用浏览器缓存后刷新固定网址，再核对资源名与返回头。
- **栏目灯箱只见三张，找不到八帧**。从街头首张灯箱点「查看作品详情」，进入《夜雨街口八帧》后用「下一帧 →」翻到 `08 / 08`。建筑页滑杆拖动不会误开灯箱，示例站修订后全部作品均正常正立显示。

## 隐私与安全脱敏核对（Sanitization Confirmation）

已用占位账号和示例仓库名，未附个人域名、IP、凭据、原始截图或含 GPS 的照片。公开仓库的历史也可见，首次推送前就要核对暂存区，排除工程、原片、过程记录和私密联系信息。
