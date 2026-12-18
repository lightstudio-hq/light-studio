---
title: ADR-0112 意图工具矩阵与四层渐进板块发现
summary: 建立 L0–L2 四层渐进式板块发现链路与 14 域 MCP 工具矩阵映射，并补齐自定义板块脚本与作用域样式的行号级诊断能力。
status: accepted
updated: 2026-12-18
sources:
  - docs/ARCHITECTURE.md
---

# ADR-0112 意图工具矩阵与四层渐进板块发现

## 1. 背景与问题

官方风格族已扩展至 597 个以上高质量板块，若每次请求都将全部 `block.json` 与 `paramsSchema` 注入智能体上下文，会造成大量 token 浪费并降低选型准确率；同时，AI 编辑自定义板块脚本或样式时，若只返回笼统的失败原因而缺少精确行号与列号，修复会退化为盲猜。

## 2. 决策

1. **构建期静态索引（`catalog-index.generated.json`）**：通过 `scripts/gen-block-catalog-index.mjs` 扫描已准入官方风格族（`apps/site-runtime/style-families/*`），生成含分类统计、适用页面类型、建议照片数量区间、画幅倾向、密度与气质标签的静态索引 `packages/templates/src/catalog-index.generated.json`。运行时通过 ESM `import ... with { type: 'json' }` 静态导入（兼容 Node 24 与 `esbuild` 单文件打包），严禁硬编码仓库路径。
2. **四层渐进式板块发现（L0–L2）**：
   - **L0 只读资源**：`psb://catalog/taxonomy` 返回紧凑品类树与核心族概览（`< 300` tokens）；`psb://site/theme-tokens` 提供纯只读 `--psb-*` 主题令牌快照（`theme-tokens-snapshot.ts`）；`psb://site/taste-profile` 提供 `.studio/TASTE.md` 站风偏好；`psb://studio/selection` 实时读取 `.studio/ai-focus.json`（超过 2 小时标记 `stale: true`）。
   - **L1 意图检索**：`psb_discover_blocks` 按页面类型、品类、风格族、照片数量、画幅倾向与关键词排序，仅返回前 5–8 张轻量候选卡与 `resource_link`。
   - **L2 精确契约与双底色视觉预览**：`psb_inspect_block` 返回完整变体 `paramsSchema`、输入槽、内容约束，并附带 640px 深/浅底色 WebP 缩略图 `ImageContent`。
3. **行号与列号精确诊断**：
   - `packages/templates/src/script-guard.ts` 保留既有 `ScriptGuardViolation` 形状（`reason`、`detail`、`line`、`column`）。
   - `packages/templates/src/scope-css.ts` 保持既有 `block.adaptation_unsupported` 诊断 `params` 键集（`blockId`、`resource`、`reason`）不变，新增独立结构化诊断函数 `inspectCssScope` 与 `ScopeCssDiagnostic` 类型，为 `@import`、`@font-face`、`position: fixed` 与 CSS 语法解析错误暴露精确 1-based `line` 与 `column`。
   - `psb_custom_block_studio`（Wave 1 只读列表、读取与静态审计）组合 `validateCustomBlockScript` 与 `inspectCssScope`，返回可定位到源码行列号的审计结果。

## 3. 后果与约束

- 保留既有 `psb_search_blocks_catalog` 与已有 3 个 MCP Resource，确保既有调用方与测试向后兼容。
- `@psb/templates` 严格保持 L3 分层边界（只依赖 `@psb/core-schema` 与 `@psb/ui-tokens`），`theme-tokens-snapshot.ts` 不跨层导入上层包。
