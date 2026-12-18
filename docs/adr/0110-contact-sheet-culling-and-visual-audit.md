---
title: ADR-0110 联系表选片与视觉自审通道
summary: 约定在内存中基于派生 WebP 合成带编号的联系表图（Contact Sheet），严格隔离原片与 GPS 坐标，并支持 MCP 图片内容返回与批量选片操作。
status: accepted
updated: 2026-12-18
sources:
  - docs/ARCHITECTURE.md
---

# ADR-0110 联系表选片与视觉自审通道

## 1. 背景与问题

编码智能体在帮摄影师挑片、组照与排版时，如果逐张传输原始大图或高分辨率派生图，既会迅速撑爆上下文窗口，也会带来原片暴露与 GPS 隐私泄露风险；而仅靠文本文件名与 EXIF 参数又无法判断画面构图、明暗基调与系列连贯性。

## 2. 决策

1. **只读派生图隐私边界**：联系表合成器（`packages/media/src/contact-sheet.ts`）只允许读取站点 `assets/public/<sha256>/<width>.webp` 派生文件，**严禁读取或触碰 `assets/originals/`**，也严禁在任何输出中携带 EXIF GPS 经纬度。
2. **纯内存合成 12–16 格联系表**：在内存中用 `sharp` 把 12–16 张派生 WebP 缩略图拼成单张网格联系表，并在每格左上角叠加 `#01`–`#16` SVG 序号角标，直接输出内存 WebP Base64（零临时文件落盘），同时返回每格的 `lumaAvg`、`toneTag`（`low-key` / `mid-tone` / `high-key`）与 `aspect`。
3. **MCP 选片工具与图片返回**：
   - `psb_query_library`：按画幅、星级、旗标、相机/镜头、拍摄时间等量化条件筛选，分页返回去除了 GPS 的结构化清单与联系表 `ImageContent`。
   - `psb_curate_media`：在项目写锁保护下批量更新 `rating`、`pickFlag`、`rotation`、`focalPoint`、`title`、`locationName` 与 `text`，仅在需要时重绘 `assets/public/` 派生图，原片 100% 只读。
   - `psb_import_and_rescan`：支持目录导入与 EXIF 补扫（强制剥离 GPS、`location: null`），对既有 `assets/originals/` 保持写保护。
4. **站风偏好持久化（`.studio/TASTE.md`）**：由 `@psb/project-io` 的 `taste-profile.ts` 管理 `.studio/TASTE.md`（严格 `<= 4096` 字节），并提供零 LLM 调用的确定性启发式草稿生成器 `buildHeuristicTasteProfile`，同时通过 `GET /api/ai/taste` 与 `POST /api/ai/taste` 暴露给 Studio。

## 3. 后果与约束

- 联系表生成不产生任何磁盘临时文件，可安全在只读工具与桌面打包内核（`esbuild` + `sharp`）中执行。
- 尚未生成 `assets/public/` 派生图的老照片在联系表中以可用派生图为准；导入工具会同步补齐基础派生档以保障开箱即用。
- `.studio/TASTE.md` 属于本机工作台偏好，体积受限于 4 KB，避免膨胀成为无界提示词堆砌。

## 4. 双轨视觉截图与页面自审（Wave 2 / Track 2A）

为在保持桌面安装包免额外浏览器体积、同时支撑无桌面纯 CLI / 自托管服务器场景的前提下完成真实渲染截图与布局/对比度审计，本 ADR 补充双轨视觉采图与审计规范：

1. **双轨 `VisualCaptureProvider` 解析顺序（`packages/skill-cli/src/visual-audit/capture.ts`）**：
   - 严格遵循 `packages/.dependency-cruiser.js` 的 F1 分层约束（`@psb/skill-cli` 永不导入 `apps/*`）：
     1. 优先使用 `deps.visualCaptureProvider` 运行时注入回调；
     2. 其次读取 `PSB_DESKTOP_CAPTURE_URL` 与 `PSB_DESKTOP_CAPTURE_TOKEN`（仅放行 `127.0.0.1` 环回地址）；
     3. 再次读取用户指针目录中的 `desktop-capture.json`（校验 `version === 1`、`127.0.0.1` 环回 URL 与 `isPidAlive(pid)`），支撑外部 `psb mcp --follow-active` 自动复用运行中的桌面壳离屏服务；
     4. 否则探测本机已安装的 Microsoft Edge / Google Chrome / Chromium（含 `PSB_HEADLESS_BROWSER` 与标准平台路径，或非静态字面量加载的可选 Playwright 运行时），通过 CDP `--headless=new --remote-debugging-port=0` 与内存静态服务完成采集，并阻断所有非环回外网请求；
     5. 若以上均不可用，优雅降级返回 `{ available: false, backend: 'unavailable', viewports: [], reason: 'no-capture-backend' }` 与清晰指引。
2. **Electron 离屏截图桥接（`apps/desktop/src/offscreen-capture.ts`）**：
   - 桌面主进程监听 `127.0.0.1:0` 临时环回端口与随机十六进制令牌 `PSB_DESKTOP_CAPTURE_TOKEN`，在 `POST /capture` 校验 `timingSafeEqual` 后，创建隔离内存 partition 的隐藏离屏 `BrowserWindow`（`offscreen: true`、`sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`），并通过 `webRequest.onBeforeRequest` 仅放行 `data:`、`blob:`、`about:blank` 与 `127.0.0.1` 环回流量，采集完成后在 `finally` 中无条件销毁窗口。
   - 启动时于用户指针目录以 `0600` 权限原子写入 `desktop-capture.json`，并向 Studio 子进程注入 `PSB_DESKTOP_CAPTURE_URL` / `PSB_DESKTOP_CAPTURE_TOKEN`；在 `before-quit` 阶段核对 `pid === process.pid` 后清理该指针文件。
3. **双视口审计指标与 `psb_preview_and_audit`（`metrics.ts` / `mcp/tools/blocks.ts`）**：
   - 默认以桌面 `1200×800`（DPR 1）与手机 `390×844`（DPR 2）双视口采集，并支持 `640px` 缩略图规格 `buildThumbViewportSpec(tone)`；
   - 确定性评估横向溢出（`visual.horizontal_overflow`）、坏图（`visual.broken_image`）、空白/纯色帧（`visual.blank_frame`）、空高度板块（`visual.empty_section`）、控制台与页面异常（`visual.console_error`）、隐藏文字与 WCAG AA 对比度告警（`visual.low_contrast`），同时汇总四语翻译缺口（`localeGaps`）；
   - `psb_preview_and_audit` 支持 `page` / `block` / `prototype` / `html` 四类目标，在 `serverMode === true` 下严格阻断 `root` 覆盖并对路径脱敏；全程纯内存运行，严禁向用户站点目录写入临时截图文件。
