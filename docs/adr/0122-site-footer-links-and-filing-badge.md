---
title: ADR-0122 站点页脚附加链接与可选离线公安备案徽标契约
summary: 为 ProjectV2.site 新增完全可选、向后兼容的 footerLinks 字段（最多 12 条，复用 SafeExternalUrlSchema 与多语言标签映射），并支持可选内置离线警徽 SVG（police-badge），全链贯通核心模型、编译摘要、公开站中性页脚渲染、Studio 持久化/预览/四语设置界面及 AI 提案通道，保持零外网与严格 CSP。
status: accepted
date: 2026-12-24
updated: 2026-12-24
deciders:
  - Owner
sources:
  - docs/ARCHITECTURE.md
  - docs/specs/data-model.md
  - docs/specs/data-model.en.md
  - docs/adr/0093-personal-site-blocks-and-project-custom-blocks.md
  - docs/adr/0105-configurable-locale-switcher-and-deploy-ready-export.md
  - docs/architecture/studio-http.md
---

# ADR-0122：站点页脚附加链接与可选离线公安备案徽标契约（D-324）

- 状态：accepted
- 日期：2026-12-24
- 决策编号：D-324

## 背景

1. 既有 `ProjectV2.site.footer` 仅支持纯文本多语言版权说明（`Localized<string>`），导出时经 HTML 转义渲染为 `<p class="psb-footer-copy">`，无法承载可点击链接。
2. 个人摄影师与开源项目官网普遍需要在页脚放置可点击外链（例如隐私政策、使用条款、开源仓库、联系邮箱）；其中中国大陆域名上线还须在页脚展示可点击的 **ICP 备案号**（链接至工信部查询页 `https://beian.miit.gov.cn/`）与带警徽图标的 **公安联网备案号**（链接至公安部备案查询页 `https://beian.mps.gov.cn/#/query/webSearch?code=...`）。
3. 导出静态站坚持 **100% 离线零外部网络请求** 与严格 CSP（`default-src 'none'; img-src 'self'; style-src-elem 'self'; script-src 'self'`），不能直接加载外部警徽图片地址，也不应为单一地区在数据模型顶层硬编码专属字段。

## 决策（`D-324`）

### 1. 数据模型扩展（同步 `docs/specs/data-model.md` §16 与 `data-model.en.md` §13）

在保持既有 `v1` 只读模型、全部既有 `v2` 字段与不变量 `I-01`～`I-12` 不变的前提下，`SiteV2Schema` 新增完全可选、向后兼容字段 `footerLinks`：

```ts
export const FOOTER_LINK_ICONS = ['none', 'police-badge'] as const;
export const FooterLinkIconSchema = z.enum(FOOTER_LINK_ICONS);

export const FooterLinkItemSchema = z
  .object({
    label: zLocalized(z.string().max(160)).refine(
      (value) => Object.values(value).some((entry) => entry.trim().length > 0),
      { message: 'footer-link-label-required' },
    ),
    url: SafeExternalUrlSchema,
    icon: FooterLinkIconSchema.optional(),
  })
  .strict();

// SiteV2Schema.footerLinks?: z.array(FooterLinkItemSchema).max(12).optional()
```

约束说明：

- **通用定位**：不设 `icpNumber` / `mpsNumber` 等地区硬编码字段；通过通用 `footerLinks[]` + 可选 `icon: 'none' | 'police-badge'` 同时服务全球摄影师与中国大陆备案展示，工作台界面提供快捷备案填入模板。
- **安全外链校验**：`url` 直接复用 `ADR-0093 / D-277` 的 `SafeExternalUrlSchema`（仅放行 `https://`、`http://`、`mailto:`、`tel:`，拒绝 `javascript:`、`data:`、`vbscript:`、空白/控制字符与超长串），不挂接站内 `addresses` 地址表，不新增冻结诊断码。
- **多语言回退**：`label` 与 `site.footer` 一致，按目标语言查表并回退 `sourceLocale`；解析后仍为空白的条目在渲染层静默跳过。
- **容量上限**：单个站点最多配置 `12` 条页脚附加链接，每语言标签上限 `160` 字符。

### 2. 编译依赖与零漂移不变量（`@psb/compose`）

- `BlockPageView` 扩展可选只读字段 `footerLinks?: readonly ResolvedFooterLinkItem[]`（`{ label: string; url: string; icon: FooterLinkIcon }`）。
- `createBlockPageView` 在存在已解析的非空 `footerLinks` 时填充该字段；为空时省略。
- `resolve-blocks.ts` 仅当当前语言解析后的 `footerLinks` 非空时写入 `dependencies.add('project', 'project/footerLinks', resolvedFooterLinks)`。由此保证：未配置 `footerLinks` 的既有站点 `inputDigest`、`inputScopes` 与导出 HTML 逐字节不变（597 官方块摘要零漂移），配置/修改/清空时精确失效重算。

### 3. 公开站中性页脚渲染与离线警徽（`@psb/site-runtime`）

- 当 `resolvedLinks.length === 0` 时，`renderNeutralChrome` 输出与现行完全一致的 DOM（保留 `.psb-neutral-footer:empty { display: none }` 行为）。
- 当 `resolvedLinks.length > 0` 时，在 `<footer class="psb-neutral-footer">` 内以 `.psb-footer-main` 组合可选 `.psb-footer-copy` 与语义化列表 `<ul class="psb-footer-links">`，与右侧 `.psb-locale-footer` 协调排布，并在 `<= 640px` 移动端自然换行、零横向溢出。
- 链接属性：`http://` 与 `https://` 统一附加 `target="_blank" rel="noopener noreferrer"`；`mailto:` 与 `tel:` 不加 `target="_blank"`。所有 `url` 与 `label` 均经 `escapeBlockText` 转义。
- `icon === 'police-badge'` 时内联渲染静态 `<svg class="psb-footer-badge" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24">` 盾牌五角星警徽图案，遵循 `currentColor` 自动适配浅色/深色全站配色，零外网请求、零 `data:` 图片 URI、零内联 `style=""` 属性、零额外脚本，完全满足既有严格 CSP。
- 若站点私有自定义块声明 `capabilities.provides: ['site-footer']`，维持 `ADR-0061` 既有 `footerSuppressed` 语义由自定义块接管（当前 597 官方块均未声明）。

### 4. Studio 持久化、预览、AI 提案与界面契约

- `POST /api/save`（`kind === 'project'`，v2 项目锁内）支持保存与清洗 `site.footerLinks`（清理各语言空白值、空数组归一化删除该键、经 `ProjectV2Schema` 校验非法链接/超限并按既有 schema 错误返回；v1 项目维持只读拒写）。
- 同步打通 `SitePreviewSource.siteInfo.footerLinks`、`assembler.ts` 与 `block-preview.ts`（含 `update-copy-i18n` 提案预览叠加），并在 `psb_update_copy_and_i18n`（`targetKind === 'project'`）与 `proposal-engine.ts` 支持 AI 通过提案箱建议配置 `footerLinks`。
- 工作台主编辑入口位于 `#/settings`「页脚与版权文案」下方，提供增删改、排序、多语言联动、安全链接即时校验、警徽开关与紧凑型「填入 ICP 备案 / 填入公安联网备案」快捷模板；页面编辑器左侧与白板页脚弹窗展示已配置条数与跳转 `#/settings` 入口，并确保仅修改 `site.footer` 纯文本时完整保留 `site.footerLinks` 不被覆盖清空。
- 零新增顶层 CLI 命令（`docs/specs/skill-commands.md` 12 条命令不变）。
