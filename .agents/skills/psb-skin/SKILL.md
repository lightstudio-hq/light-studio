---
name: psb-skin
description: "Configure v2 theme palette/fonts/button-kit and 3-tier progressive style-swap across official style families, or hand off bespoke sections to psb-prototype / psb-custom-block."
version: 4
---
**What** — site theme (`palette`, `fontPair`, `radiusTier`, `buttonKit`, `scalePreset`), 3-tier progressive `style-swap`, and custom block handoff.
**When** — the user wants a different theme, warmer/darker palette, button style, style-family switch, or custom visual section.
**Stop at** — writing prototype/custom block code directly (hand to `psb-prototype` or `psb-custom-block`) or changing page copy (`psb-copy`).
**Hands to** — `psb-prototype` for interactive sketch design, `psb-custom-block` for formal custom blocks, `psb-home` / `psb-compose` for page layout, `psb-copy` for words.

# 外观与渐进式换风格

## 什么时候用我
- 「整个站想换个暗房深黑或柔光暖纸色调。」
- 「想改全站按钮样式、圆角或字体搭配。」
- 「想把站点从极简风换到瑞士编辑风，同时保留我写好的作品和文字。」
- 「官方板块之外，想要一个特别交互或专属版式。」
- "Switch the whole site palette to Warm Paper or Darkroom."
- "Change the site's style family without losing my works."

## 我怎么干
1. **先看当前风格与品味**：读取 `psb://site/overview`、`psb://site/theme-options`、`psb://site/theme-tokens` 与 `.studio/TASTE.md`（品味档案）；v1 项目保持只读兼容，不静默升级。
2. **官方两套风格族与五维主题（`SiteTheme`）**：
   - 官方已内置 `swiss-editorial`（瑞士编辑风）与 `soft-minimal`（柔光极简风）共 597 块已准入板块，以及 4 套色盘（`darkroom` / `cinema` / `paper` / `pure`）、多套系统字体搭配、圆角档位、40 套按钮套件（`buttonKit`）与字号比例（`scalePreset`）。
   - 修改五维主题可走 Studio「板块与风格」或 MCP `psb_update_site_theme` / `psb_style_and_protection`。
3. **三层渐进式换风格（`style-swap`，支持一键原子回切）**：
   - **第 1 层 · 微调外观（`theme-only`）**：仅更新 `SiteTheme` 5 字段，不动页面板块。
   - **第 2 层 · 跨族重映射（`remap-blocks`）**：把页面官方板块按 `pageKinds`、已绑定内容兼容度与同分类映射至目标风格族，保留 `instanceId`、`surface` 与 `clickAction`；目标族无替代块时保留原块并固定源族引用，同时如实回报 `keptBlocks` 列表。
   - **第 3 层 · 整站起手重装（`rebuild-starter`）**：套用 5 套官方起手搭配之一，保留全部既有 `works` 与非空 `collections`，把旧页面安全归档（`withdrawn: true`）。
   - **回切保障**：每次换风格写前均在 `.studio/last-style-swap.json` 保留逐字节恢复快照，可在 Studio 一键原子恢复。
   - **安全分级提醒**：默认 `tiered` 模式下，跨族重映射或起手重装会自动进入 `.studio/ai-proposals/` 提案待人审核，绝不绕过把关。
4. **专属样式或交互的正确出口**：
   - 严禁下载远程字体、严禁修改官方随包板块原稿、严禁写污染其他板块的全局 CSS。
   - 若用户需要官方 597 块之外的专属造型或轻量交互，先交 `psb-prototype` 打磨原型画稿，再交 `psb-custom-block` 落盘到 `blocks/<板块名>/<版本>/`。

## 我不干什么
- 不直接手写自定义板块或原型代码（→ `psb-prototype` / `psb-custom-block`）。
- 不改页面内容文本（→ `psb-copy`）、不做单页选片排布（→ `psb-home` / `psb-compose`）。

## 收工前
- 跑 `psb check --level save`（如涉及重映射或自定义块，再加 `psb check --level source`），并在预览核对桌面与手机尺寸。
- 最后一句人话：「全站主题/风格已更新（如需重映射已生成对比提案待确认），桌面与手机预览均已核对。」
