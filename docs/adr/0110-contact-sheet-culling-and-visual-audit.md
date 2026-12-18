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
