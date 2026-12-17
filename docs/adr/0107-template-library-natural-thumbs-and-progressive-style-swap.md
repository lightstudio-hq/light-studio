---
title: ADR-0107 模板库自然比例缩略图、统一实时预览通道与三层渐进式换风格后端底座
summary: 升级官方板块缩略图为 640px 自然比例 WebP 并于 /api/blocks 透出 thumbSizes（零修改 block.json 与三级摘要），新增实时样片/站点切换预览及组合/整站模板预览路由，并提供三层渐进式样式切换与一键原子回切快照接口。
status: accepted
updated: 2026-12-16
sources:
  - docs/ARCHITECTURE.md
  - docs/specs/data-model.md
  - docs/specs/template-contract.md
  - docs/architecture/studio-http.md
---

# ADR-0107：模板库自然比例缩略图、统一实时预览通道与三层渐进式换风格后端底座（D-308）

- 状态：accepted
- 日期：2026-12-16
- 决策编号：D-308

## 背景

1. **固定 480×300 缩略图存在裁切与留白失真**：此前 `scripts/capture-block-thumbs.mjs` 在 `1280×800` 固定裁剪并用 `paddingTop` 将较矮板块人工居中，导致瀑布流卡片比例失真、无法反映板块真实纵横比；且 `GET /api/blocks` 未返回真实缩略图尺寸，前端无法在不闪烁/不硬编码高度的情况下精确预留版面。
2. **模板浏览与整站换装缺少统一实时预览及渐进式切换能力**：Studio 先前仅支持单块固定样片预览（`/api/blocks/preview/...`），尚不支持「用我自己的照片预览」切换（`?source=sample|site`）、多块组合配方实时预览、整站起手模板首页实时预览以及 `/api/site-templates` 目录检索；同时 `POST /api/save`（`kind: 'project'`）出于保护约束将 `site.styleFamily` 设为只读，缺少面向摄影师的安全可控「微调外观 / 跨族智能重映射 / 整站起手重装」三层渐进换风格通道与可撤销快照。

## 决策

### 一、640px 自然比例缩略图截取与运行时尺寸头读取

1. **`scripts/capture-block-thumbs.mjs` 升级**：
   - 将 `THUMB_WIDTH` 升至 `640`，保持 `VIEWPORT = { width: 1280, height: 800 }`（避免 `100vh` 巨幕首屏被异常拉长），移除 `< 420px` 的 `main.style.paddingTop` 居中注入。
   - 字体与图片就绪并等待双帧稳定后，测量 `section[data-block-instance]` 自然高度（回退 `#psb-main` / `documentElement.scrollHeight`），钳位至 `[120, 2200]`，执行 `page.screenshot({ type: 'png', fullPage: true, clip: { x: 0, y: 0, width: 1280, height: captureHeight } })` 并用 `sharp` 等比缩放为宽 `640px` WebP。
   - **摘要零漂移不变量**：`block.json` 的 `preview` 字段形状与取值（`thumbnail`、`thumbnailDark`、`thumbnailLight`、`sourceViewport: 'desktop-1280'`）保持不变；仅当 `preview` 值确实变化时才回写 `block.json`，确保 597 个官方板块与 616 个变体全量重截后所有 `block.json`、`family.json` 及 `site-templates.ts` 三级摘要保持零变更。
2. **运行时 WebP 尺寸头读取与 `/api/blocks` 增强**：
   - `apps/studio/src/server/block-thumb.ts` 导出 `parseWebpDimensions`（支持 `VP8 `、`VP8L`、`VP8X` 前 30 字节）及 `readBlockThumbDimensions`（复用同款 `validateRelativePath`、`.webp` 扩展名、`realpath` 与 `isWithinRoot` 安全边界守卫，仅打开读取前 30 字节并按 `(resolvedPath, mtimeMs, size)` 内存缓存）。
   - `apps/studio/src/server/catalog.ts` 在 `readProductionCatalog` 与 `withProjectBlocks` 中为存在缩略图的板块按变体附加可选兄弟字段 `thumbSizes?: Record<string, { dark?: { width, height }; light?: { width, height } }>`，并在 `apps/studio/src/ui/data/types.ts` 与 `block-editor-model.ts` 补齐只读类型投影。

### 二、统一实时预览通道与整站起手模板目录接口

1. **统一收口 `/api/blocks/preview*` 路径前缀**：
   - 保持全部 iframe HTML 预览路由位于 `/api/blocks/preview*` 下，直接复用 Electron 桌面壳 `shouldAttachPreviewToken` 对 `x-psb-token` 的自动注入与同源严格 CSP（`script-src 'self'`、零 `'unsafe-inline'`）及内存 LRU 子资源通道 `/api/blocks/preview-asset/:hash`。
2. **`source=sample|site` 真实站点叠加层（`apps/studio/src/server/preview-samples/site-source.ts`）**：
   - 纯只读、零 `.lock`、零写盘读取当前已打开 v2 项目的作品、合集与 `assets/public/<sha>/<w>.webp`（优先 `960`，次选 `480`，再回退 `readAssetImage` 原件通道），按 `assets/<sha12>-<w>.<ext>` 注入预览介质映射；若未打开项目、项目为 v1 或缺少可用作品/照片，自动优雅回退内置样片包，且缺口槽位由样片包补齐以免空框。
   - `GET /api/blocks/preview/:familyId/:blockId/:version` 新增可选 `?source=sample|site`（默认 `'sample'`，非法值返回 `400 usage`）。
3. **新增组合配方、整站起手预览与整站目录只读路由**：
   - `GET /api/blocks/preview-composition/:familyId/:compositionId`（`?tone=dark|light&locale=...&buttonKit=...&source=sample|site`）：加载官方获准组合或当前项目用户组合，实例化多块 `PageV2` 并经 `renderBlockPage({ purpose: 'review', runtimeVendors })` 渲染。
   - `GET /api/blocks/preview-starter/:templateId`（`?tone=dark|light&locale=...&source=sample|site`）：基于 `assembleSiteTemplate` 实例化 5 套官方起手搭配首页（省略 `tone` 时保留配方自带配色，显式传入时调整明暗色板），自动填充空 `works` / `collection` / `assets` 槽位。
   - `GET /api/site-templates`：无需打开项目即可只读返回 5 套官方起手模板的 `id`、`category`、`name`、`description`、`styleFamilyId`、`defaultTheme`、`pageCount` 与每页 `{ kind, title, blockIds }` 摘要。

### 三、三层渐进式换风格与单点原子恢复快照

1. **保持 `POST /api/save` 只读守卫不变**：`POST /api/save`（`kind: 'project'`）继续拒绝直接修改 `site.styleFamily`，维持既有写入边界。
2. **三层渐进切换 `POST /api/site/style-swap`**（均在 `withWriteLock(..., { purpose: 'block-project' })` 与严格 v2 门控内执行；写前生成 `.studio/last-style-swap.json` 记录 `snapshotId`、原始 `project.json`、`content/collections.json` 与 `content/pages/*.md` 逐字节内容，绝不复制照片文件）：
   - `mode: 'theme-only'`：校验并浅合并 `SiteThemeSchema` 5 字段写回 `project.json`。
   - `mode: 'remap-blocks'`：校验目标风格族已获准；逐页将 `source === 'design'` 板块按「`pageKinds` 匹配 + 已绑定非空用户内容全部可接纳 + 同细类优先 > 同大类（`hero`/`opening`、`gallery`/`waterfall`/`pure-photo`、`editorial-text`/`editorial-utility`/`editorial-layout`/`titles` 等）> 兼容块」规则确定性重映射至目标族并保留 `instanceId`、`surface`、`clickAction`、`blockLink` 与兼容 `params`（清除过期 `fallbacks`）；若目标族无兼容替代块，保留原块并显式固定 `family` 引用且在返回载荷 `keptBlocks[]` 中如实报告原因，全部页面通过 `PageV2Schema` 与 `validateBlockPageDraft` 后原子落盘。
   - `mode: 'rebuild-starter'`：仅接受 5 套官方起手搭配 ID（拒绝 `'blank'`），用 `assembleSiteTemplate` 生成新骨架；保留全部既有 `works` 与非空 `collections.json`（仅在站点原本 0 个合集时采纳起手初始合集）并智能绑定至新画廊/作品槽位；将全部旧页面安全归档（`withdrawn: true`、`inNavigation: false`、将旧 `home` 与 `detail-preset` 转为 `custom` 以满足首页唯一与 `I-09` 唯一性，并在所有语言下按父子拓扑顺序为碰撞或保留字地址生成符合 `I-01` / `I-02` / `I-07` 的 `-archive` 后缀）。
3. **快照查询与恢复**：
   - `GET /api/site/style-swap/snapshot`：只读返回 `{ available: false }` 或 `{ available: true, snapshotId, createdAt, mode, fromFamilyId, toFamilyId, starterTemplateId }`。
   - `POST /api/site/style-swap/restore`：强制校验 `{ confirm: true }`，在 v2 写锁内删除切换后新增页面、逐字节恢复全部页面与 `collections.json` / `project.json` 并移除 `.studio/last-style-swap.json`。

## 影响与权衡

- **零摘要漂移与向后兼容**：重截全部 597 块（616 变体、1,232 张 WebP）不修改 `block.json` 与三级校验码；`thumbSizes` 置于 `block.json` 之外，作为 `/api/blocks` 响应的可选兄弟字段，不影响既有 `BlockManifest` 契约与测试桩。
- **可逆且低成本的换装保障**：`.studio/last-style-swap.json` 仅保存几 KB 文本快照（已由 `.gitignore` 忽略），支持跨层切换后一键无损回退，且 `site.styleFamily` 原写锁保护面保持完整。
