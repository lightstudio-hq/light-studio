---
title: 数据模型
summary: 摄影建站工具的实体、字段、不变量与 open questions（G-01）
status: frozen
frozen: 2026-10-18
updated: 2026-12-24
sources:
  - E:\project\code\lnsylight-planning\docs\plans\2026-10-07-摄影建站工具PRD初稿.md
  - E:\project\code\lnsylight-planning\docs\product\photography-site-builder\MODULES.md
  - docs/specs/project-layout.md
  - docs/specs/build-output.md
  - docs/adr/0095-stage4-data-model-and-bindings.md
  - docs/adr/0098-heic-and-raw-lightweight-import.md
  - docs/adr/0102-photo-culling-and-image-protection.md
  - docs/adr/0104-nondestructive-media-adjustments-dual-format-and-lightbox.md
  - docs/adr/0117-multilocale-entity-titles-and-scene-notes.md
  - docs/adr/0122-site-footer-links-and-filing-badge.md
---

> **已冻结 2026-10-18**。上级决策见 `docs/ARCHITECTURE.md` 的 D-001～D-035；本文件已无待确认项。冻结后任何改动必须开 ADR（`docs/adr/`），不得就地改。

# 数据模型（G-01 · v1.0 已冻结）

> **状态：已冻结 2026-10-18**（v1.0）。上级决策见 `docs/ARCHITECTURE.md` D-001～D-035；本文件已无待确认项。冻结后任何改动必须开 ADR。
> **上游**：PRD v0.32 §2–§4、`MODULES.md` 的 M02–M08 规则索引、`ARCHITECTURE.md` D-015 / D-021
> **下游**：`project-layout.md`（G-02，目录落位）、`build-output.md`（G-08，产物与指纹）、`packages/core-schema`
>
> 本文只定义**数据的形状与不变量**，不定义界面动作、不定义检查规则（规则见 G-04）。凡 PRD 未明确的地方，一律写进 §8「待确认」，不在这里替产品决定。

---

## 1. 建模原则

| # | 原则 | 为什么 |
| --- | --- | --- |
| P-1 | **身份不随标题变**：一切实体用不透明 id（`ulid`），标题/名称只是可改字段 | M08-R01「改标题不自动改已有地址」要求地址与标题解耦，id 是解耦的锚点 |
| P-2 | **内容与关系分离**：照片的共用正文属于照片；「它出现在哪些组/合集/页面」是关系，不写进照片 | M03-R06「共用文字影响所有引用」——正文若跟着关系走，一图多组就会分叉成多份 |
| P-3 | **地址是独立命名空间，按语言分开**：`{ locale: { entityId: slug } }` | D-021。唯一性只在同语言内成立，跨语言允许同名 |
| P-4 | **不存派生数据**：缩略图、索引、构建产物都不进数据模型，靠命令重建 | 派生数据一旦入库就会与源不一致，而它没有「谁是对的」判据 |
| P-5 | **单图身份是关系，不是标志位**：某照片"有单图身份" ⟺ 存在一个 `kind=single` 的作品引用它 | 避免「照片上有个 boolean」与「作品表里也有条记录」两处真相（M03-R03 要求逐张操作时全局同步） |

---

## 2. 实体总览

| 实体 | 存在哪 | 一句话 | 由谁创建 |
| --- | --- | --- | --- |
| `Project` | `project.json` | 站点级设置：名称、作者、语言、预设、导航、参数开关 | 初始化 |
| `Asset` | `content/assets.json` | 一张原始照片：指纹、尺寸、EXIF 摘要、共用标题与正文 | 导入 |
| `Work` | `content/works/<id>.md` | 一件作品：`single`（一图）或 `series`（组照） | 导入确认 / 组照编辑 |
| `Collection` | `content/collections.json` | 合集树：可嵌套、成员是作品引用 | 用户手工 |
| `Page` | `content/pages/<id>.md` | 一个公开页面：标题、介绍、模块列表、父页 | 页面管理 |
| `Module` | 内嵌在 `Page` | 页面里的展示单元：目录 / 章节 / 展列 | 页面编辑 |
| `AddressBook` | `project.json` 的 `addresses` | 每个语言下的 id → slug 映射 | 保存时由校验器写入 |

关系图（箭头 = 引用，不是包含）：

```text
Project ──addresses──▶ AddressBook ──(locale, entityId)──▶ slug
   │
   └─navigation─▶ NavEntry ──▶ Page

Asset ◀──assetId──── Work(kind=single)
Asset ◀──members[]── Work(kind=series)
Work  ◀──workIds──── Collection ──parentId──▶ Collection
Page  ──modules[]──▶ Module ──(follow)──▶ Collection
                            └─(fixed)───▶ Work[]
```

---

## 3. 基础类型

```ts
// packages/core-schema/src/primitives.ts
import { z } from 'zod';

/** ULID：26 字符、时间有序、可排序。不用 uuid v4，因为文件名排序即创建顺序很实用。 */
export const zId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, 'ulid');

/** 语言标签，BCP-47 子集。首版只允许在 project.locales 里出现过的值。 */
export const zLocale = z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/);

/** 素材指纹：原始字节的 sha256，小写十六进制。 */
export const zSha256 = z.string().regex(/^[0-9a-f]{64}$/);

/** 显示字符计数用字素簇，不用 .length（emoji 与组合字符会算错）。 */
export const zDisplayText = (max: number) =>
  z.string().refine((s) => graphemeCount(s) <= max, `不得超过 ${max} 个显示字符`);

/**
 * 按语言存的一份内容。缺某语言时渲染层回退到 project.site.sourceLocale，
 * 但**地址不继承**——没有该语言地址 = 该语言未发布此页（D-021）。
 */
export const zLocalized = <T extends z.ZodTypeAny>(inner: T) =>
  z.record(zLocale, inner);

export type Localized<T> = Partial<Record<string, T>>;
```

**不变量**：`graphemeCount` 用 `Intl.Segmenter('zh', { granularity: 'grapheme' })`。PRD 写明「具体显示字符计数正式样例尚待设计」，所以计数函数放在 `packages/core-schema` 单点，将来改口径只改一处。

---

## 4. Asset（照片）

```ts
export const zAsset = z.object({
  id: zId,
  sha256: zSha256,              // 身份：按内容指纹判重（M02-R05，CHG-021）
  bytes: z.number().int().positive(),
  mime: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/tiff', 'image/heic']),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  originalPath: z.string(),     // 相对项目根的原始文件位置；不进 dist
  importedAt: z.string().datetime(),
  title: z.string().max(200),   // 显示字符 ≤20，见 §7 I-03
  text: zLocalized(z.string()), // 共用正文，可空；按语言存，缺语言回退 sourceLocale
  exif: zExifSummary.nullable(),
  params: z.array(zParamItem),  // 可读参数的可改/可删/可补条目（M08-R05）
});

export const zExifSummary = z.object({
  capturedAt: z.string().datetime().nullable(),
  camera: z.string().nullable(),
  lens: z.string().nullable(),
  focalLength: z.string().nullable(),
  aperture: z.string().nullable(),
  shutter: z.string().nullable(),
  iso: z.number().int().nullable(),
  location: z.object({ lat: z.number(), lon: z.number() }).nullable(), // 不出表
  readOk: z.boolean(),          // false = 读取失败，UI 必须显示「未知」而不是空白（M08-R05）
});

export const zParamItem = z.object({
  key: z.string(),              // 稳定键，用于站点级开关与排序
  label: z.string(),            // 展示名，用户可改
  value: z.string(),
  source: z.enum(['exif', 'manual']), // 区分「读出来的」与「用户填的」，读取失败时不许伪造（M08-R05）
});
```

**字段取舍说明**

- `originalPath` 存相对路径而非绝对路径：项目搬目录后仍然有效（M07-R07 的搬迁要求）。
- 指纹只记 sha256，不记「文件名」或「导入批次」：M02-R05 明确不按文件名识别重复。
- `location` 位置坐标留在数据里但**允许不出表**（M08-R05「位置坐标不出表」），出表与否由渲染层决定，不在数据层删。
- 没有 `groups: []` 字段：组照归属是 `Work(kind=series).members` 的反向查询，见 P-2。

---

## 5. Work（作品）

作品只有两种形态，共用一张表；**组照不是「照片列表」而是作品**，这是 M04-R01「整组与照片共用正文分开」的直接后果。

```ts
export const zWorkBase = z.object({
  id: zId,
  kind: z.enum(['single', 'series']),
  title: z.string(),            // 显示字符 ≤20（M03-R01 / M04-R01）
  text: zLocalized(z.string()), // 作品级正文，可空；与 Asset.text 是两份，互不覆盖
  customFields: z.array(zCustomField), // M03-R05 自定义文字栏，各件值独立
  createdAt: z.string().datetime(),
  withdrawn: z.boolean().default(false), // 撤下：文件与地址保留、站点不出现（ADR-0041 / D-179）
});

export const zSingleWork = zWorkBase.extend({
  kind: z.literal('single'),
  assetId: zId,                 // 恰好一张
});

export const zSeriesWork = zWorkBase.extend({
  kind: z.literal('series'),
  members: z.array(zId).min(1), // Asset id，有序；同图可多组（M04-R02）
  coverAssetId: zId.nullable(), // null = 用首张
  sceneNotes: z.record(zId, z.string()), // 组内语境补充，按 assetId；不改共用正文（M03-R04）
});

export const zWork = z.discriminatedUnion('kind', [zSingleWork, zSeriesWork]);

export const zCustomField = z.object({
  key: z.string(),              // 复用已有栏时按 key 命中，不按 label（M03-R05「同名」待确认）
  label: z.string(),
  value: z.string(),
});
```

**关键判断**

1. **单图没有 `members`，组照没有 `assetId`**：用判别联合而不是可选字段，让「组照只有一张图」这种状态在类型层就不存在。M04-R05 的一图组照是**运行时规则**（`members.length === 1` 时排除出站并暂停发布），不是另一个 schema。
2. **`text` 出现两处（Asset 与 Work）是刻意的**：照片的共用正文跟着照片走，组照的正文跟着组照走；M04-R01 要求两者分开。任何「把组正文写进成员照片」的实现都会在移出成员时丢字。
3. **`sceneNotes` 用 `Record<assetId, string>`**：它只在组内语境成立，离开这个组就该消失，所以不写进 Asset。
4. **`coverAssetId` 允许 null**：M04-R02 默认首张；用 null 表示「跟随首张」，这样重排成员时封面自动跟着动，而不是记住一个已失效的 id。
5. **`withdrawn` 镜像 `Page.withdrawn`**（ADR-0041 / D-179）：撤下 = 站点不出现、文件保留、地址保留；详情地址的产物落 `kind: 'withdrawn'` 说明页（`build-output.md` §9），取材展开按静默过滤处理（同 D-162 排除口径，不产诊断）。取回 = 置回 `false`。

---

## 6. Collection / Page / Module / Project

### 6.1 Collection（合集）

```ts
export const zCollection = z.object({
  id: zId,
  parentId: zId.nullable(),     // 树形；null = 根
  name: z.string(),             // 显示字符 ≤20
  order: z.number().int(),      // 同级排序
  workIds: z.array(zId),        // 成员是引用，不复制（M05-R01）
  withdrawn: z.boolean().default(false), // 撤下：成员不进 follow 展开（ADR-0041 / D-179）；合集无地址，无产物形态
});
```

- 合集**没有** `path` / `slug` 字段：M05-R01 明确「与文件夹/路径/导航分离」，地址只属于页面与作品。
- `withdrawn: true` 表示合集**撤下**（ADR-0041 / D-179）：`follow` 展开不再取其成员，目录计数同口径排除；子合集不受牵连（D-131 不级联），各自独立。合集无地址，撤下不产生任何产物形态。
- 删除父合集前必须先把子合集安置（M05-R01 的异常），这是校验规则（G-04），不是 schema 约束。

### 6.2 Page

```ts
export const zPage = z.object({
  id: zId,
  kind: z.enum(['home', 'about', 'gallery', 'detail-preset', 'custom']),
  parentId: zId.nullable(),     // 子页地址带父前缀（M08-R02）
  title: z.string(),
  intro: zLocalized(z.string()),// 可空（M05-R05）
  modules: z.array(zModule),
  inNavigation: z.boolean(),    // 自建页默认 false（M05-R02「不自动入导航」）
  order: z.number().int(),
  withdrawn: z.boolean().default(false), // 撤下：保留地址但不公开（ADR-0016 / D-069）
});
```

- `detail-preset` 表示「作品详情页的版式预设」，**不是**逐张照片建页（M01-R02 明确照片详情不是逐张手建）。
- `withdrawn: true` 表示页面**撤下**：地址仍在地址池里、产物仍生成一个 `kind: 'withdrawn'` 的说明页，但不进导航、不进 sitemap；恢复公开只需置回 `false`（ADR-0016 / D-069）。「撤下」与「该语言未发布此页」是两件事——后者是地址池里没有该 id 的条目。
- 页面不自带 `address` 字段：地址在 `Project.addresses` 里，按语言分开（P-3）。这样「某语言没有这个页面的地址」= 该语言未发布此页。
- `kind: 'home'` 是**站点入口角色**（至多一个，ADR-0086 / D-241）：产品路径保证——`psb init` 写一张默认首页骨架（`kind='home'`、每个声明语言持 `index` 地址、空内容、不入导航）、建页白名单不含 home、页面接任首页经 kind 互换交接；直接改文件造多张 home 仍是检查链盲区（不新增诊断 code，如实记录）。首页只是入口角色，不要求内容或视觉独特；删除保护（home-protected）与保留字豁免（D-085）都按这个判据工作。
- **页面接任首页**（ADR-0086 / D-242）= 一次显式操作里两张页面文件的 `kind` 互换（目标 `about/gallery/custom → home`、原首页 `home → custom`）+ 入口语言地址换绑（新首页持 `index`、原首页让位 `index-2` 系空闲地址）；标题/简介/正文/排序/父子关系与导航一概不动，原首页回普通页不丢内容；写入口唯一（Studio `POST /api/content/page/:id/set-home`），`detail-preset` 与合集不可接任。

### 6.3 Module（页面里的展示单元）

```ts
export const zModule = z.discriminatedUnion('type', [
  z.object({ type: z.literal('catalog'), entries: z.array(zCatalogEntry) }),
  z.object({ type: z.literal('section'),  title: z.string(), intro: zLocalized(z.string()), source: zGallerySource }),
  z.object({ type: z.literal('gallery'),  title: z.string(), source: zGallerySource }),
]);

export const zGallerySource = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('follow'), collectionId: zId, includeDescendants: z.boolean() }), // 默认 true（M05-R03）
  z.object({ mode: z.literal('fixed'),  workIds: z.array(zId) }),                              // 固定成员与排序（M05-R04）
]);

export const zCatalogEntry = z.object({
  title: z.string(),
  intro: z.string(),            // 可空短简介
  imageAssetId: zId.nullable(), // 代表图可含组照子图（M05-R06）
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('page'), pageId: zId }),
    z.object({ kind: z.literal('section'), index: z.number().int() }), // 本页章节
    z.object({ kind: z.literal('missing') }),                          // 无目标：可保存，发布需处理
  ]),
  showCount: z.boolean(),       // 默认 false（M05-R05）
});
```

- **模块只有三类**（目录 / 章节 / 展列），对应 M05-R03–R07 的三种取材方式；不设「自由 HTML 模块」，那会让源码级定制与内容模型混在一起（M09 要求源码变更走 Skill 与声明）。
- `follow` 与 `fixed` 是判别联合而非 `mode` 字段 + 可选数组：M05-R04 要求「跟随切固定保留当前展示结果」，实现时先解析出当前作品列表再落成 `fixed`，数据结构上不保留"半固定"状态。

### 6.4 Project（`project.json`）

```ts
export const zProject = z.object({
  schemaVersion: z.literal(1),
  site: z.object({
    name: z.string(),
    author: z.string(),
    sourceLocale: zLocale,        // 作者原文语言；缺语言的内容回退到它
    locales: z.array(zLocale).min(1),
    preset: z.string(),           // 模板预设名，引用 templates/ 下的目录名
    favicon: z.string().nullable(),
    footer: zLocalized(z.string()),
    basePath: zBasePath,          // 部署子路径，缺省 ""（ADR-0016 / D-068）
  }),
  settings: z.object({
    params: z.object({ enabled: z.boolean() }), // 站点级整体开关（M08-R05）
  }),
  navigation: z.array(z.object({
    pageId: zId,
    label: zLocalized(z.string()),
    order: z.number().int(),
  })),
  addresses: z.record(zLocale, z.record(zId, z.string())), // P-3
});
```

`addresses` 的形状是 `{ [locale]: { [entityId]: slug } }`：一层语言、一层实体 id。**不是**平铺的 slug 池，也不是 `{ [slug]: entityId }`——后者在「同名不同语言」时无法表达（D-021 允许同名）。撤下页面的条目**保留**，不因为 `withdrawn: true` 被删（ADR-0016 / D-069）。

`basePath` 的约束（`zBasePath`，ADR-0016 / D-068）：空串，或以 `/` 开头、不以 `/` 结尾，只含路径安全字符（小写字母、数字、连字符，与 I-02 同集，另允许 `/` 分隔）；不合法按 schema 诊断拒绝，**不新增诊断 code**。它是站点的部署属性，不是某次构建的参数。

---

## 7. 不变量（必须由校验器保证，不是 schema 保证）

跨字段、跨文件的约束 zod 表达不了，单独列成可测条目。每条都要有对应测试与诊断 code（G-03 编号）。

| # | 不变量 | 来源规则 | 违反时的行为 |
| --- | --- | --- | --- |
| I-01 | 同一语言内地址唯一；不同语言允许同名 | D-021 / M08-R01 | 拦保存，不自动加序号 |
| I-02 | 地址只用小写字母、数字、连字符；≤60 字符；不含域名与斜杠 | M08-R01 | 拦保存并给改写提示 |
| I-03 | 标题/名称的显示字符 ≤20（字素计数） | M03-R01 / M04-R01 | 拦保存，不自动截断 |
| I-04 | 被任何组照、合集、页面引用的 Asset 不可删除 | 早期规则（素材仍被引用不可删） | 拦删除，列全部引用位置 |
| I-05 | 一张照片可进多个组照，但每组各自的 `members` 顺序独立 | M04-R02 | 保存时按组校验，不做全局排序 |
| I-06 | `coverAssetId` 若存在，必须在 `members` 里 | M04-R02 | 拦保存 |
| I-07 | 子页地址必须以父页地址 + `/` 开头（同语言） | M08-R02 | 父页改地址时在「同表」列出联动子页并要求确认 |
| I-08 | 组照 `members` 长度为 1 时：可保存、可排除出站；若曾公开则暂停本次发布 | M04-R05 | 发布检查阻塞，不静默沿用旧图 |
| I-09 | `Page.kind=detail-preset` 至多一个 | M01-R02 | 拦保存 |
| I-10 | `navigation[].pageId` 必须存在且页面未被删除 | M08-R04 | 拦保存，不自动清理 |
| I-11 | `Module.follow.collectionId` 必须存在；删除合集前先安置引用 | M05-R03 | 拦删除并列出引用页面 |
| I-12 | `params.enabled=false` 时渲染层不得输出空参数容器 | M08-R05 | 渲染快照断言（不是保存拦截） |

---

## 8. 已关闭的待决项（2026-10-18 冻结）

| # | 问题 | 影响范围 | 结论 |
| --- | --- | --- | --- |
| Q-01 | 内容正文是否要支持「多语言各写一份」？ | Asset.text / Work.text / Page.intro / footer | **已定（D-032）**：结构留 `Localized<string>`，首版只填 `sourceLocale` |
| Q-02 | 显示字符计数用字素簇还是码点？ | I-03 | **已定（技术默认）**：字素簇（用户感知一致），单点封装在 `countCharacters()`，将来换口径只改一处 |
| Q-03 | 自定义文字栏的「同名」判定按 label 还是 key？ | M03-R05 | **已定（技术默认）**：按 key 判重，UI 按 label 展示 |
| Q-04 | `sceneNotes` 的键是 assetId 还是「组内序号」？ | M03-R04 | **已定（技术默认）**：assetId（成员移出后自然失效，序号会错位） |
| Q-05 | 一张照片的「单图身份」被两个 single Work 引用合法吗？ | I-04 附近 | **已定**：不合法，校验器给唯一约束错误 |
| Q-06 | 合集是否需要「排序权重」跨层？现在只同级 order | M05-R01 | **已定**：同级 order 够用；跨层排序会让移动操作产生大批重排 |

---

## 9. 与 PRD 模块的映射（抽查用）

| PRD 规则 | 落在哪个字段 / 哪条不变量 |
| --- | --- |
| M02-R05 不按文件名判重 | `Asset.sha256` 唯一 |
| M03-R03 单图身份全局同步 | P-5（关系而非标志位） |
| M03-R04 场景补充不替换正文 | `SeriesWork.sceneNotes` |
| M04-R01 整组与照片正文分开 | `Work.text` 与 `Asset.text` 并存 |
| M04-R02 同图多组、封面 | `members` + `coverAssetId` |
| M05-R01 合集成员引用而非复制 | `Collection.workIds` |
| M05-R03 默认跟随含下级 | `zGallerySource.follow.includeDescendants` |
| M05-R06 目录目标可为页面或本页章节 | `zCatalogEntry.target` 判别联合 |
| M08-R01 地址 60 字符 / 共用名字池 | `Project.addresses` + I-01 / I-02 |
| M08-R05 参数可开关、不伪造 | `params` + `zExifSummary.readOk` |
| M07-R07 搬迁后仍可用 | 一切路径相对项目根 |

---

## 10. 冻结条件

本文从「草案」转「冻结 v1」需要同时满足：

1. §8 的 Q-01～Q-06 全部有结论（或明确标注「首版不做，结构保留」）。
2. §7 的 12 条不变量每条都在 `packages/core-schema/tests/invariants.test.ts` 有对应测试。
3. `zProject` 能完整描述 G-02 定义的目录结构与 G-08 定义的产物指纹。
4. 至少一个真实样本项目通过全部校验（`fixtures/normal`）。

## 11. W16 增补：板块页面模型（ADR-0061）

本节由 `ADR-0061` 授权，作为 v1 冻结模型之上的版本化增补。v1 的字段和读取语义仍然有效；新模型不通过改名或静默删除旧字段来伪装兼容。

### 11.1 版本与实体

- `Project.schemaVersion=1`：只读兼容。读取后保留 `site.preset`、`Page.modules`、`Page.layoutId` 与旧 `template.pageLayouts` 的原始语义，不在打开项目时写回。
- `Project.schemaVersion=2`：新项目和用户确认升级后的项目使用 `site.styleFamily` 与 `Page.layout.blocks[]`；保存只写 v2，不再写入新的模糊 `template` 字段。
- `StyleFamily` 是板块资源的拥有者和兼容边界；`BlockDefinition` 是一个可独立使用的板块定义；`BlockVariant` 是定义内的精确变体；`BlockInstance` 是页面中的有序实例；`PageComposition` 是可复制配方，不是页面的运行时父对象。

```text
ProjectV2.site.styleFamily = { id, version, digest } | null
PageV2.layout = {
  mode: 'blocks',
  blocks: BlockInstance[],
  chrome: { navigation: 'auto' | 'neutral', footer: 'auto' | 'neutral' },
  originComposition?: { id, version, digest }
}
DesignBlockInstance = {
  source: 'design', instanceId, blockId, blockVersion, variantId,
  params, bindings, fallbacks?
}
SystemBlockInstance = {
  source: 'system', instanceId, blockId, blockVersion, variantId,
  params: {}, bindings: {}, legacyPayload
}
```

`blocks` 数组位置是唯一顺序，不另存 `order`。实例替换变体或调整顺序不改变 `instanceId`；复制才生成新实例 id。绑定只允许内容实体、受控字段、文本或链接引用，不允许 HTML、原图路径、本机绝对路径、CSS 选择器或任意表达式。

### 11.2 组合与内容引用

`PageComposition` 保存 `id`、精确 `version`、`styleFamilyId`、本地化名称、预览引用、适用 `pageKinds`、有序 `entries` 与类型化 `bindingSlots`。官方组合属于宿主资源，用户保存的组合属于项目 `compositions/`，安装时深拷贝为页面实例；页面之后不继承组合的修改或删除。`originComposition` 只用于溯源和差异提示。

合集、作品、照片、文字和链接均以引用进入 `bindings`。解析器负责排序、后代展开、组照封面/成员策略和当前作品上下文；页面写入不复制照片，也不把 HTML 塞进 `Page`。

### 11.3 兼容读取与升级

1. 读取器按 `schemaVersion` 分派：v1 走既有 `modules`/`preset`/`layoutId` 读取器，v2 走 `blocks` 读取器，高于当前版本拒绝写入并返回现有版本过高错误。
2. 旧 `modules` 不自动变成设计板块；旧内容在 v2 兼容预览中映射为 `system.legacy-module`，旧正文映射为 `system.legacy-body`，均使用中性骨架，不加载旧视觉 CSS。
3. 旧整页片段只在历史兼容读取器中识别。`pageLayouts`/`layoutId` 不进入 v3 板块资源注册表，也不覆盖 `blocks[]`。
4. 升级必须由用户确认，在同一 `.lock` 内写入备份、临时副本和迁移记录，校验通过后原子替换；失败或中断保留现场，原项目字节不变。打开项目、预览项目和检查项目不得隐式升级。
5. v1 项目维持只读：打开、预览和检查不得写回或隐式升级；升级到 v2 必须由用户显式确认，并沿用本节的备份、同锁事务与恢复语义（ADR-0078 / D-227）。
6. 在兼容窗口和退场条件明确前，不得移除旧版读取入口或必要的历史本地资源，也不得把未升级 v1 的发布、默认写入或旧资产删除实现为默认行为。兼容窗口时长与退场条件尚未裁决，不得自行推定；该未决项作为发布阻断项记录，后续以新 ADR 关闭。

W16 的跨字段规则（同族、精确资源版本、实例顺序、绑定存在性、变体参数和迁移状态）属于后续检查实现的输入；不得在业务代码中新增未登记诊断 code 或改变现有 code 含义。

### 整站搭配的资源引用（D-273 / D-274）

新建空白站和整站搭配时可写 `site.styleFamily: null`。设计板块可带 `family: { id, version, digest }` 精确引用自身资源。省略时从 `site.styleFamily` 读取默认引用。整站搭配在建站时装配普通页面、合集与导航，之后按原有实体保存和修改。

### 安全外部链接与站点身份编辑（ADR-0093 / D-277、D-279）

`links` 绑定的 `target` 除站内 `page`、`work`、`block-anchor` 外，新增 `{ type: 'external', url }`。`url` 必须通过单点校验 `isSafeExternalUrl`：大小写不敏感解析协议，仅允许 `https://`、`http://`、`mailto:`、`tel:`，拒绝空串、空白/控制字符注入以及 `javascript:`、`vbscript:`、`data:`、`file:`、`blob:` 等任何其他前缀；外部链接不写入站内实体引用或 `addresses` 地址表。

`ProjectV2.site` 的 `name`（非空字符串）、`author` 与 `basePath` 均可通过设置保存修改；`sourceLocale`、`locales`、`styleFamily`、`favicon`、`footer` 在设置保存路径保持只读保护。

### 站点私有自定义板块实例（ADR-0093 / D-280）

`BlockInstance` 除 `source: 'design'` 与 `source: 'system'` 外，新增站点私有自定义板块分支：

```text
ProjectBlockInstance = {
  source: 'project', instanceId, blockId, blockVersion, variantId,
  params, bindings, fallbacks?
}
```

`source: 'project'` 实例从当前站点根目录 `blocks/<blockId>/<version>/` 读取定义，不绑定官方 `styleFamily`（`family` 字段不存在），复用同一套参数校验、内容绑定与 `fallbacks` 语义。

---

## 12. 阶段四增补：内容绑定、全站外观与页面衔接（ADR-0095）

本节由 [ADR-0095](../adr/0095-stage4-data-model-and-bindings.md) 授权，在保持既有一切 v1/v2 字段与 §7 不变量 `I-01`～`I-12` 不变的前提下，为双风格板块、全站主题和跨板块交互增加**全部可选、向后兼容**的扩展字段。

### 12.1 `Asset.locationName`（可读拍摄地点文本）

- `AssetSchema` 增加可选 `locationName?: Localized<string>`，用于作者录入人类可读地点名称（如 `"Tokyo · Shibuya"`）。
- `ExifSummary.location`（GPS 经纬度）继续严格遵守 §4「位置坐标不出表」规则，在 `ComposedImage` 与公开渲染产物中强制为 `null`；只有 `Asset.locationName` 与局部覆写可进入公开图注。

### 12.2 `SiteV2.theme`（全站五字段受控主题）

`ProjectV2Schema.site` 增加可选 `theme?: SiteTheme`（严格 `.strict()` 五字段，均可选；`headerPreset` 归板块级参数/变体，不进全站 `theme`）：

| 字段 | 受控枚举值 |
| --- | --- |
| `palette` | `'darkroom' \| 'cinema' \| 'paper' \| 'pure'` |
| `fontPair` | `'sans-modern' \| 'serif-editorial' \| 'mono-catalog'` |
| `radiusTier` | `'sharp' \| 'soft' \| 'round'` |
| `buttonKit` | `'minimal-rail' \| 'serif-underline' \| 'editorial-pill' \| 'orb-arrow' \| 'curtain-fill' \| 'gallery-tag' \| 'monolith-slab' \| 'signal-dot-link'` |
| `scalePreset` | `'compact' \| 'standard' \| 'display'` |

### 12.3 `PageLayout.pageHeading`（系统页头显隐控制）

- `PageLayoutSchema` 增加可选 `pageHeading?: 'auto' | 'show' | 'hide'`（缺省视为 `'auto'`）。
- `'withdrawn'` 与 `'moved-alias'` 状态页永远不渲染系统 `.psb-page-heading`，不受该字段影响。

### 12.4 `Binding` 扩展与 `LinkEntry.role`

`BindingSchema` 全部新增字段均可选，保持既有 v2 绑定 100% 兼容：

| 分支 | 新增可选字段 | 语义约束 |
| --- | --- | --- |
| `collection` | `sortBy?: 'collection' \| 'captured-desc' \| 'captured-asc' \| 'title-asc'`、`limit?: number`（正整数）、`expand?: 'cover' \| 'members'`、`itemOverrides?: Record<zId, BindingItemOverride>` | 先排除 `withdrawn` 与 `--exclude` 作品并排序，再截取 `limit`；`captured-*` 取封面 `exif.capturedAt` 回退 `work.createdAt`（无日期排后）并以 `work.id` 稳定破平；`title-asc` 按目标语言 `localeCompare` 并以 `work.id` 破平 |
| `works` | `expand?: 'cover' \| 'members'`、`limit?: number`（正整数）、`itemOverrides?: Record<zId, BindingItemOverride>` | 支持整组照按封面或摊开成员进入板块，`expand` 缺省继承合同默认 `'cover'` |
| `assets` | `limit?: number`（正整数）、`itemOverrides?: Record<zId, BindingItemOverride>` | 按数组顺序截取前 `limit` 张 |
| `text` | `format?: 'plain' \| 'rich'` | `'rich'` 仅对允许富文本的叙事槽位启用裁剪轻富文本（见 `template-contract.md` §17） |
| `links` 条目 | `role?: 'primary' \| 'secondary' \| 'link'` | 表达主按钮 / 次按钮 / 文字链接语义角色 |

`BindingItemOverride` 严格定义 `{ title?: Localized<string>, text?: Localized<string>, locationName?: Localized<string> }`，按 `assetId`（或 `workId`）仅覆写当前板块实例展示结果，**绝不回写 `Asset` 或 `Work` 原档案**。

### 12.5 `BlockInstance.surface`、`clickAction` 与 `blockLink`

`DesignBlockInstanceSchema` 与 `ProjectBlockInstanceSchema`（`SystemBlockInstanceSchema` 不变）增加以下可选字段：

```ts
surface?: {
  tone?: 'follow' | 'base' | 'alt' | 'darkroom' | 'paper';
  spacing?: 'follow' | 'compact' | 'standard' | 'generous';
  width?: 'follow' | 'standard' | 'wide' | 'full';
  seam?: 'follow' | 'whitespace' | 'hairline' | 'tone-shift' | 'soft-arc' | 'slant-cut' | 'paper-mist';
  scrollTransition?:
    | 'none'
    | 'stack-cover' | 'curtain-reveal' | 'soft-glow' | 'micro-parallax'
    | 'iris-open' | 'diagonal-blade' | 'louver-blinds' | 'split-doors'
    | 'focus-dissolve' | 'horizon-wash' | 'concentric-ripple' | 'prism-diamond' | 'film-advance';
};
clickAction?: 'lightbox' | 'work-detail' | 'link' | 'none';
blockLink?: LinkTarget;
```

### 12.6 `SiteManifestV2.renderContractVersion`

`SiteManifestV2Schema.renderContractVersion` 放宽为 `3 | 4`，支持 Render Contract v3 既有站点与 Render Contract v4 新版块并存构建。

---

## 13. 相机 RAW 轻量导入与 MIME 扩展（ADR-0098）

本节由 [ADR-0098](../adr/0098-heic-and-raw-lightweight-import.md)（`D-294`～`D-296`）授权，在不破坏 §4 原有五项基础图片 MIME 的前提下，将 `AssetSchema.mime` 封闭枚举由 5 项扩展至 13 项，纳入 8 种主流相机 RAW 格式以支持「原片字节留档 + 内嵌高清预览快速派生」的轻量导入：

| 格式 | `Asset.mime` | 扩展名 | 轻量快解策略 |
| --- | --- | --- | --- |
| Adobe DNG | `image/x-adobe-dng` | `.dng` | 原件留档，提取最高分辨率内嵌 JPEG 预览 + EXIF（`location: null`） |
| Canon CR2 | `image/x-canon-cr2` | `.cr2` | 同上 |
| Canon CR3 | `image/x-canon-cr3` | `.cr3` | 原件留档，提取 `PRVW`/`moov` 预览帧 + `CMT1`/`CMT2` EXIF（跳过 `CMT4` GPS） |
| Nikon NEF | `image/x-nikon-nef` | `.nef` | 原件留档，提取最高分辨率内嵌 JPEG 预览 + EXIF（`location: null`） |
| Sony ARW | `image/x-sony-arw` | `.arw` | 同上 |
| Fujifilm RAF | `image/x-fuji-raf` | `.raf` | 同上 |
| Olympus ORF | `image/x-olympus-orf` | `.orf` | 同上（支持 `IIRO`/`IIRS`/`MMOR` 头部） |
| Panasonic RW2 | `image/x-panasonic-rw2` | `.rw2` | 同上（支持 `IIU\0` 头部与 `0x002E` 预览） |

说明：`image/heic`（`.heic`/`.heif`）仍在 §4 既有枚举之内，由 `libheif-js` 执行完整像素解码；`image/avif` 与 `image/gif` 等非相机原片格式继续维持不支持边界。

---

## 14. 看片保护、无损 90° 旋转、构图焦点、双色氛围底与默认灯箱扩展（ADR-0102 / ADR-0104）

本节由 [ADR-0102](../adr/0102-photo-culling-and-image-protection.md)（`D-303`）与 [ADR-0104](../adr/0104-nondestructive-media-adjustments-dual-format-and-lightbox.md)（`D-305`）授权，在不破坏既有 `v1`/`v2` 项目兼容性的前提下，为 `Asset` 与 `Project.settings` 增加以下**全部可选**的字段与纯辅助计算契约：

### 14.1 `Asset` 可选扩展字段

```ts
export const AssetRotationSchema = z.union([
  z.literal(0),
  z.literal(90),
  z.literal(180),
  z.literal(270),
]);
export const AssetFocalPointSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
  })
  .strict();
export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const AssetAmbientColorsSchema = z
  .object({
    top: HexColorSchema,
    bottom: HexColorSchema,
  })
  .strict();
```

| 字段 | 类型 / 约束 | 缺省等效值与语义 |
| --- | --- | --- |
| `rating` | `0 \| 1 \| 2 \| 3 \| 4 \| 5`（可选，ADR-0102） | 缺省等效 `0`（未定级） |
| `pickFlag` | `'unflagged' \| 'picked' \| 'rejected'`（可选，ADR-0102） | 缺省等效 `'unflagged'` |
| `rotation` | `0 \| 90 \| 180 \| 270`（可选，ADR-0104） | 顺时针无损旋转角度，缺省等效 `0`；`assets/originals/` 原片 100% 只读不改，`Asset.width` / `Asset.height` 仍存原片自身 EXIF 旋正后的原始宽高，有效展示宽高由 `effectiveAssetDimensions(asset)` 计算（`90`/`270` 时宽高互换） |
| `focalPoint` | `{ x: 0..1, y: 0..1 }`（可选，`.strict()`，ADR-0104） | 归一化构图焦点坐标，缺省等效 `{ x: 0.5, y: 0.5 }`；由 `normalizeFocalPoint` 收敛越界值并保留最多 4 位小数，`isDefaultFocalPoint` 判定是否处于默认中心 |
| `ambientColors` | `{ top: '#rrggbb', bottom: '#rrggbb' }`（可选，`.strict()`，ADR-0104） | 图像按 EXIF `Orientation` + `rotation` 旋正后上半区与下半区的柔和平均色（6 位十六进制色值，规范化为小写 `#rrggbb`），供灯箱与画框渐变氛围底使用 |

### 14.2 `Project.settings` 可选扩展字段

- `mediaProtection?: MediaProtectionSettings`（ADR-0102）：包含可选 `watermark`（边角文字/PNG 徽标水印）、`exifFrame`（非 GPS 相机参数画廊底框，严格屏蔽经纬度）与 `antiTheft`（外置 `script-src 'self'` 访客防右键/禁拖拽保护），缺省全部关闭。
- `defaultLightbox?: boolean`（ADR-0104）：站点级公开站全屏灯箱默认开关，缺省等效 `false`。当板块实例显式声明 `clickAction` 时按实例优先；未显式声明时若 `defaultLightbox === true` 则默认开启点击放大灯箱。
- `localeSwitcher?: 'header-dropdown' | 'header-inline' | 'footer' | 'hidden'`（ADR-0105 / D-306）：公开站中性壳层语言切换器显示模式，缺省等效 `'header-dropdown'`（经 `resolveLocaleSwitcherMode` 解析）。当站点只有单语言（去重有效语言 `<= 1`）或设为 `'hidden'` 时运行时自动隐去切换器且不输出增强脚本。

---

## 15. 向后兼容多语言标题与组照场景说明扩展（ADR-0117）

本节由 [ADR-0117](../adr/0117-multilocale-entity-titles-and-scene-notes.md)（`D-318`）授权，在**完整保留**既有必填主值字段（`title`、`name`、`sceneNotes`）且零破坏既有 `v1`/`v2` 项目及 §7 不变量 `I-01`～`I-12` 的前提下，增加以下**全部可选**的多语言映射字段：

| 实体 | 新增可选字段 | 类型 / 约束 | 回退语义 |
| --- | --- | --- | --- |
| `Asset` | `titleLocalized` | `Localized<string>`（每语言值 `<= 200` 字符，可选） | 按 `resolveEntityTitle` 解析，未命中或为空白时回退 `Asset.title` |
| `Work`（`single` / `series`） | `titleLocalized` | `Localized<string>`（可选） | 按 `resolveEntityTitle` 解析，未命中或为空白时回退 `Work.title` |
| `SeriesWork` | `sceneNotesLocalized` | `Record<zId, Localized<string>>`（按 `assetId` 索引，可选） | 按 `resolveEntityTitle` 解析，未命中或为空白时回退 `SeriesWork.sceneNotes[assetId]` |
| `Collection` | `nameLocalized` | `Localized<string>`（可选） | 按 `resolveEntityTitle` 解析，未命中或为空白时回退 `Collection.name` |
| `Page` / `PageV2` | `titleLocalized` | `Localized<string>`（可选） | 按 `resolveEntityTitle` 解析，未命中或为空白时回退 `Page.title` / `PageV2.title` |

说明：`resolveEntityTitle(primary, localized, locale, sourceLocale?)` 按 BCP-47 精确键 → 同源语言标签 → `sourceLocale` 查找首个非空白字符串；仍未命中时一律回退主值 `primary`（不做首条可用值回退）。

---

## 16. 站点页脚附加链接与可选离线警徽（ADR-0122）

本节由 [ADR-0122](../adr/0122-site-footer-links-and-filing-badge.md)（`D-324`）授权，在不破坏既有 `v1`/`v2` 项目兼容性与 §7 不变量 `I-01`～`I-12` 的前提下，为 `ProjectV2Schema.site` 增加可选字段 `footerLinks`：

```ts
export const FooterLinkIconSchema = z.enum(['none', 'police-badge']);

export const FooterLinkItemSchema = z
  .object({
    label: zLocalized(z.string().max(160)), // 至少含一条非空白译文
    url: SafeExternalUrlSchema,             // 复用 D-277 安全外链校验（https/http/mailto/tel）
    icon: FooterLinkIconSchema.optional(),  // 缺省等效 'none'；'police-badge' 渲染内联离线警徽 SVG
  })
  .strict();

// ProjectV2Schema.site.footerLinks?: z.array(FooterLinkItemSchema).max(12).optional()
```

- **向后兼容**：`footerLinks` 缺省或为空数组时，静态站渲染 HTML 与页面构建缓存摘要（`inputDigest` / `inputScopes`）保持逐字节不变。
- **多语言与安全边界**：`label` 按目标语言查找并回退 `sourceLocale`；`url` 不写入站内 `addresses` 地址表，渲染时 `http(s)://` 自动携带 `target="_blank" rel="noopener noreferrer"`，警徽图标以内联静态 `<svg>` 输出，保持离线零外网与严格 CSP。
