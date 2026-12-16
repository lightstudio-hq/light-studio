---
title: ADR-0105 可配置四态语言切换器与开箱即部署静态导出包
summary: 冻结站点级四态语言切换器（header-dropdown / header-inline / footer / hidden）、零内联脚本外置渐进增强与单/多语言开箱即部署 ZIP 导出根布局，并校准 hosting-exits 托管路径指南。
status: accepted
updated: 2026-12-14
sources:
  - docs/ARCHITECTURE.md
  - docs/specs/data-model.md
  - docs/specs/build-output.md
  - docs/architecture/studio-http.md
  - docs/dev/hosting-exits.md
---

# ADR-0105：可配置四态语言切换器与开箱即部署静态导出包（D-306）

- 状态：accepted
- 日期：2026-12-14
- 决策编号：D-306

## 背景

1. **多语言公开站缺少独立访客切换入口**：此前 `@psb/site-runtime` 的中性壳层只输出页眉导航与页脚版权，未提供站点级语言切换控件；仅靠模板或浏览器地址栏难以在已发布的多种语言间直观跳转，且必须严守全站 Render Contract v4（零内联 `<script>`、严格 `script-src 'self'`）与明暗主题（`paper`/`pure` 与 `darkroom`/`ink`）适配。
2. **ZIP 导出包在主流静态托管需要额外手工拆包或配路由**：此前 `psb export` / `POST /api/export` 将站点一律打包为 `<locale>/...` 嵌套结构且缺少根目录文件。单语言站传到 Cloudflare Pages / Netlify / GitHub Pages 时，根目录没有 `index.html`；多语言站访问 `/` 也缺默认语言引导页，同时缺少 `.nojekyll` 与静态资源缓存 `_headers`；此外 `export-references.ts` 在开启 `basePath` 时对跨语言链接存在误报风险。
3. **`docs/dev/hosting-exits.md` 对子路径的描述过时**：站内默认构建在 `site.basePath === ''` 时产出相对链接，在 GitHub Pages 子路径（`/<repo>/`）下本身即可正常解析，而旧文档警告「不设 `basePath` 就会 404」，且仍按旧 ZIP 嵌套结构说明拖拽部署步骤。

## 决策

### 一、Schema 与 Compose（`packages/core-schema` / `packages/compose`）

1. 在 `packages/core-schema/src/project.ts` 新增并从 `packages/core-schema/src/index.ts` 导出：
   - `LocaleSwitcherModeSchema = z.enum(['header-dropdown', 'header-inline', 'footer', 'hidden'])`
   - `LocaleSwitcherMode` 类型与常量 `DEFAULT_LOCALE_SWITCHER_MODE = 'header-dropdown'`
   - `resolveLocaleSwitcherMode(settings)`，缺省回退 `'header-dropdown'`
   - `SettingsSchema` 新增可选字段 `localeSwitcher: LocaleSwitcherModeSchema.optional()`（向后兼容历史 v1/v2 `project.json`）。
2. `BlockPageView`（`packages/compose/src/block-manifest.ts`）扩展可选 `locales` 与 `localeSwitcher`，由 `createBlockPageView` 注入 `project.site.locales` 与 `resolveLocaleSwitcherMode(project.settings)`；`packages/compose/src/resolve-blocks.ts` 将 `locales` 与（已声明时的）`localeSwitcher` 纳入 `project/site` 依赖快照以参与构建指纹追踪。

### 二、i18n 与 Site Runtime（`packages/i18n` / `packages/site-runtime`）

1. `packages/i18n/src/messages/{zh-CN,zh-TW,en,ja}/ui.json` 全四语补齐 `"ui.block.languageSwitcher"`（`语言切换` / `語言切換` / `Language switcher` / `言語切替`）。
2. `packages/site-runtime/src/neutral-chrome.ts` 按 `effectiveLocales`（去重后的 `page.locales ?? page.hreflang.map(e => e.locale)`）与 `mode = page.localeSwitcher ?? 'header-dropdown'` 渲染切换器：
   - **自动隐藏**：当 `effectiveLocales.length <= 1` 或 `mode === 'hidden'` 时，不输出任何切换器 HTML 与脚本。
   - **目标地址计算**：基于 `page.hreflang` 与 `resolveHref`（`hreflangBasePath ?? basePath`）生成各语言链接；当前语言标记 `.is-active` 与 `aria-current="page"`。
   - **三种可见模式**：`header-dropdown`（`<details class="psb-locale-menu">` 地球图标 + 紧凑语种码 + 下拉弹出列表）、`header-inline`（页眉内平铺胶囊）与 `footer`（页脚内平铺胶囊）；样式使用 `--psb-bg` / `--psb-surface` / `--psb-ink` / `--psb-line` 变量与 390px 移动端防溢出布局。
   - **零内联脚本渐进增强**：`renderNeutralChrome` 返回 `{ before, after, needsLocaleSwitcherScript }`；仅当实际渲染了 `header-dropdown` 时，`renderBlockPage`（`packages/site-runtime/src/blocks.ts`）通过 `outputFile('script', LOCALE_SWITCHER_SCRIPT_SOURCE, 'mjs', sha256Hex)` 输出外置哈希脚本，处理点击外部与按 `Escape` 收起并回焦 `<summary>`，保持 `script-src 'self'`。
   - 保持 597 个官方样式块零改动与摘要零漂移。

### 三、Studio 服务端与设置页（`apps/studio`）

1. `apps/studio/src/server/state.ts`：`GET /api/state` 在 `project.settings` 投影 `localeSwitcher`（经 `resolveLocaleSwitcherMode` 默认 `'header-dropdown'`）；`POST /api/save`（`kind === 'project'`）接受 `settings.localeSwitcher` 及顶层便捷键 `localeSwitcher`（传 `null`/`undefined` 删除），并通过 `ProjectV2Schema.safeParse` 校验。
2. `apps/studio/src/ui/`（`types.ts`、`mapping.ts`、`StudioApp.tsx`、`SettingsPage.tsx`）：在 v2 站点的「站点 → 导航」分区渲染四语四选一控件（`data-psb="settings-locale-switcher"` 与各选项按钮），接入脏改计数、放弃、保存、保护重应用、状态同步与只读态禁用；历史 v1 站点隐藏该控件。

### 四、开箱即部署静态 ZIP 导出与引用检查（`packages/skill-cli`）

1. **磁盘构建产物 `dist/<locale>/` 不变量保持不变**，只调整打包进 ZIP 的根布局（`packages/skill-cli/src/commands/export.ts` 与 `packages/skill-cli/src/export-scaffold.ts`）：
   - **单语言扁平布局**（`formal.locales.length === 1 && project.site.locales.length === 1`）：将唯一的 `dist/<locale>/` 内容直接平铺到 ZIP 根目录（`index.html`、`assets/`、`site-manifest.json` 等位于根层），并补写 `.nojekyll`（空文件）与 Cloudflare Pages `_headers`（HTML `no-cache`，`/assets/*` `immutable`）。
   - **多语言根入口布局**（多语言站或配置了多语言但当前只构建了部分正式语言）：按 `project.site.locales` 顺序打包 `<locale>/` 子目录，在 ZIP 根目录写入：
     - `index.html`（`buildMultiLocaleGatewayHtml`：`<meta http-equiv="refresh" content="0; url=./<defaultLocale>/index.html">` 自动跳向默认语言，其中 `defaultLocale` 优先取 `sourceLocale` 若在已构建正式语言中，否则取第一门已构建正式语言；页面采用零 `<script>`、精确计算 `<style>` SHA-256 的严格 `style-src-elem 'sha256-...'` CSP，无 `'unsafe-inline'`，并展示可点击的多语言画廊入口）；
     - `.nojekyll`；
     - `_headers`（为 `/:locale/assets/*` 配置长效缓存；2026-12-16 勘误：原 `/*/assets/*` 含两个 `*` 会被 Cloudflare Pages 忽略，实测改为单 `*` 占位写法后正常返回一年 `immutable`）。
   - 上述三个辅助文件均采用「若用户正式产物已存在同名文件则不覆写」策略。
2. `packages/skill-cli/src/export-references.ts`：当 `basePath` 非空且链接以 `${basePath}/` 开头时，剥离前缀后同时允许匹配同语言目录或跨语言根相对目标，消除多语言开启 `basePath` 时的跨语种引用误报。

### 五、文档与托管指南校准

同步更新 `docs/specs/data-model.md`（及 `.en.md`）、`docs/specs/build-output.md`（及 `.en.md`）、`docs/architecture/studio-http.md` 与 `docs/dev/hosting-exits.md`，明确相对链接默认兼容 GitHub Pages 子路径、开箱即部署 ZIP 根布局以及各托管平台直接拖拽/上传的验收路径。

## 影响与权衡

- **向后兼容**：`SettingsSchema.localeSwitcher` 为可选字段；旧项目零配置自动获得 `'header-dropdown'`，且单语言站点在运行时自动隐藏切换器，不影响既有单语页面 DOM。
- **不破坏构建链**：`dist/<locale>/` 仍保持既有格式与清单结构，`publish` 与 `PSB_WEB_ROOT` 原子目录挂载逻辑无需改动；ZIP 层额外脚手架不触及项目源文件或 Git 历史。
- **已验证替代**：无。所有新增测试与全仓库门禁（含 597 官方块摘要校验、CSP/脚本合规、前后端与 ZIP 打包测试）均在 `feat/e1-locale-switcher-export-ready` 分支实测通过。
