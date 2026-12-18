---
name: psb-audit
description: "Three-phase site testing and acceptance: daily changes, exported-site & deploy-check audit, and read-only post-launch spot check. 用户说“看看我的站有什么问题”“发布前验收”“检查导出包”“上线后复查”时用。"
version: 4
---
**What** — a three-phase acceptance workflow that ends in a prioritized, evidence-backed checklist.
**When** — after any change, before publishing/deploying, on exported artifacts, and after the owner deploys.
**Stop at** — editing files without explicit authorization; the default output is a checklist, not edits.
**Hands to** — owning task cards for content/design items, `psb-fix` for authorized error fixes, `psb-publish` / `psb-deploy` for build & release.

# 体检与验收

## 什么时候用我
- 「帮我看看这个站有什么明显问题。」「发布之前还差什么？」
- 「我改了首页文字／水印／旋转／导航，帮我验一遍。」
- 「检查导出的成品网站和部署限制，别只看预览。」「上线后帮我抽查看看。」
- "Check my site before I publish or deploy." / "Spot-check the live site."

## 总规矩（三段共用）
1. 先读 `psb-site` 总规矩；若只做验收，全程保持只读，不取写入锁。
2. **记录所测版本**：项目 Git 提交号（有就记）、`psb --version` 输出、所测页面地址、语言、设备视口、执行时间与结果；证据放对话里，注明路径与截图位置。
3. **按改动选测，不偷换跳过**：只跑与本次影响相关的项；环境、工具、权限或网络缺什么就写清楚「没跑 + 为什么」，跳过绝不算通过。
4. 默认只出清单；用户明确授权「修」时才开启会话锁并交 `psb-fix` 修复，改完重测。

## 第一段 · 日常改动（改完当下）
按本次影响选面：
- **改了文字**：`psb check --level save`；逐页看标题、简介、图注、`alt`、地点名与多语言切换是否空或错字。
- **改了图片/保护/旋正**：`psb check --level relation`；抽查原比例、`focalPoint` 构图、水印角位、EXIF 底框（绝无 GPS）、防右键效果与灯箱。
- **改了导航/页面关系**：`psb check --level relation`；点一遍导航与语言切换器，确认无 404。
- **改了页面交互或自定义板块**：`psb check --level source`（或 `psb_custom_block_studio`）；在真实浏览器核对静态退化、`reducedMotion` 与 `Tab`/`Enter`/`Esc`。
- **改了界面/排版/风格**：桌面与手机（375/390px）同时实测；查横向溢出、字裁切、按钮遮挡与主题对比度。

## 第二段 · 导出与上线前验收（发布前）
1. 跑发布级检查 `psb verify`；不过先交 `psb-fix`。
2. 跑只读上线前体检 `psb deploy-check --platform generic`（或指定 `cloudflare-pages` / `github-pages` / `alibaba-oss` / `tencent-cos`），核对单/多语言导出布局、1,000 文件 / 25 MiB 限制、`.nojekyll`、`_headers` 与 `basePath`。
3. 用本地静态服务器打开**实际成品** `dist/<locale>/`（不拿预览冒充成品），抽测首页、一个作品详情页、灯箱、语言切换器与受影响页面。
4. 若正式产物缺失或提示过期，要求先走 `psb-publish` 重新构建。

## 第三段 · 上线后复查（只读）
1. 站长给出公开网址后才执行；全程**只读**，不改线上、不碰凭证。
2. 跑 `psb deploy-check --platform <平台> --url <网址>` 做无缓存公网巡检，并用浏览器实测首页、详情页、语言入口与图片加载。
3. 核对 `.studio/deployments.json` 是否需要记录（交 `psb-deploy` 记无密钥档案）。

## 我不干什么
- 不默认改文件；不代替 `psb-fix` 猜修；不索要或接触部署密钥（线上同步与发版归 `psb-deploy` / 站长桌面端）。

## 收工前
- 每段结论均附：版本、页面、视口、结果、证据路径及未执行项清单。
- 最后一句人话：「N 条必须改，先修哪条？／导出成品与上线前体检已过，首页和详情页均正常。」
