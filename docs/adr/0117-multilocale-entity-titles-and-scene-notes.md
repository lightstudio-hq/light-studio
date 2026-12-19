---
title: ADR-0117 向后兼容多语言实体标题与组照场景说明
summary: 在保留既有必填单字符串主值字段的前提下，为 Asset、Work、Collection、Page、PageV2 增加可选 titleLocalized / nameLocalized 与 SeriesWork.sceneNotesLocalized，提供 BCP-47 同源回退与主值兜底解析函数 resolveEntityTitle，并接入 compose 全链路读路径与同步修订冻结规格 data-model.md / data-model.en.md。
status: accepted
updated: 2026-12-19
sources:
  - docs/specs/data-model.md
  - docs/specs/data-model.en.md
  - docs/ARCHITECTURE.md
---

# ADR-0117：向后兼容多语言实体标题与组照场景说明（D-318）

- 状态：accepted
- 日期：2026-12-19
- 决策编号：D-318

## 背景

在多语言站点（`zh-CN`、`zh-TW`、`en`、`ja`）中，现有数据模型已对长文本字段（`Asset.text`、`Work.text`、`Page.intro`、`site.footer`、`Asset.locationName`）使用 `Localized<string>`，但实体标题/名称与组照单帧补充说明仍是单一必填字符串：

- `Asset.title`
- `Work.title`（含 `SingleWork` 与 `SeriesWork`）
- `SeriesWork.sceneNotes`（`Record<ULID, string>`）
- `Collection.name`
- `Page.title` 与 `PageV2.title`

直接把这些既有字段改为 `Localized<string>` 会破坏全部既有用户站点、`v1` 只读项目与历史夹具。因此需要一套**零迁移、100% 向后兼容**的可选多语言扩展契约。

## 决策

### 一、可选多语言扩展字段（保留全部既有主值字段不动）

1. `AssetSchema`：新增可选 `titleLocalized: zLocalized(z.string().max(200)).optional()`，缺失或未命中目标语言时回退 `title`。
2. `WorkBaseSchema`：新增可选 `titleLocalized: zLocalized(z.string()).optional()`，缺失或未命中目标语言时回退 `title`。
3. `SeriesWorkSchema`：新增可选 `sceneNotesLocalized: z.record(zId, zLocalized(z.string())).optional()`，按 `assetId` 索引；缺失或未命中目标语言时回退 `sceneNotes[assetId]`。
4. `CollectionSchema`：新增可选 `nameLocalized: zLocalized(z.string()).optional()`，缺失或未命中目标语言时回退 `name`。
5. `PageSchema` 与 `PageV2Schema`：新增可选 `titleLocalized: zLocalized(z.string()).optional()`，缺失或未命中目标语言时回退 `title`。

所有新增字段均为可选；既有 `v1`/`v2` 项目文件与夹具无需迁移即可通过校验并保持既有读出语义。

### 二、单点解析语义 `resolveEntityTitle`

1. `@psb/i18n` 新增并导出 `resolveEntityTitle(primary, localized, locale, sourceLocale?)`，复用 `pickLocalizedText` 的 BCP-47 精确键 → 同源语言标签（如 `en` ↔ `en-US`、`ja` ↔ `ja-JP`、`zh-TW` ↔ `zh-Hant*`/`zh-HK`/`zh-MO`、`zh-CN` ↔ `zh-Hans*`/`zh`）→ `sourceLocale` 回退链。
2. 强制关闭首条可用值回退（`fallbackToFirst: false`）并跳过空串/纯空白条目（`allowEmpty: false`），避免目标语言和源语言均未命中时误显示其他语种文本；未命中时一律回退必填主值 `primary`。

### 三、`packages/compose` 读路径接线

1. 在 `packages/compose/src/block-inputs.ts` 提供同口径 `resolveEntityTitle`（避免在 `packages/compose/package.json` 额外新增 `@psb/i18n` 依赖声明及锁文件变动，保持既有依赖图不变）。
2. 在以下读路径统一接线：
   - `block-inputs.ts`：`image()` 的 `alt`、`workView()` 的 `title` 与 `sceneNotes`、`entityField()` 对 `page/work/asset` 的 `title` 字段投影；`acknowledgementContentSnapshot()` 仅在字段存在时纳入 `titleLocalized` / `sceneNotesLocalized`（保证未填写多语言映射的老站点依赖摘要字节完全不变）。
   - `resolve-blocks.ts`：`content/pages/<id>/layout` 依赖与导航回退标题。
   - `block-manifest.ts`：`createBlockPageView` 的页面/作品标题与导航回退标签。
   - `compose-site.ts`：`composeBlockPages` 详情页与 legacy 投影、`toComposedImage` 的 `alt`、`projectLocalizedWork` 对 `title`/`sceneNotes` 的投影、`composeSite` 的页面/作品标题及 `resolveDeletedWorkTarget`。

### 四、冻结规格同步授权

本 ADR 正式授权同步更新 `docs/specs/data-model.md`（新增 §15）与配对镜像 `docs/specs/data-model.en.md`（新增 §12），不修改任何既有不变量（`I-01`～`I-12`）或诊断码。

## 影响与权衡

- **收益**：既保持全部历史站点、测试夹具和 `v1` 只读项目 100% 向后兼容，又为 R2-B 的多语言标题/名称/单帧说明编辑器及构建期多语种输出提供统一契约底座。
- **残余注意**：`Collection.nameLocalized` 目前在 `compose` 中无直接展示投影，后续由 R2-B 的合集编辑器与工作台界面按需消费 `resolveEntityTitle`；`packages/compose` 当前通过本地同口径 `resolveEntityTitle` 避免改动锁文件，后续若统一依赖图可收敛为直接依赖 `@psb/i18n`。
