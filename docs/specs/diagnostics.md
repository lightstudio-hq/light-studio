---
title: 诊断 code 表
summary: 诊断 code、severity、参数名与目标的唯一权威表（G-03）；规则只输出 code + params，任何面向用户的句子都在 packages/i18n
status: frozen
updated: 2026-12-21
sources:
  - docs/ARCHITECTURE.md
  - docs/specs/data-model.md
  - docs/specs/build-output.md
  - docs/specs/project-layout.md
  - docs/specs/README.md
  - docs/specs/checks.md
  - docs/adr/0119-cli-surface-session-end-tiered-publish-and-spec-reconciliation.md
---

# 诊断 code 表（G-03 · 已冻结）

> **状态：已冻结（2026-10-18，ADR-0002；后续增补与对账由 ADR-0017、ADR-0062、ADR-0067、ADR-0069、ADR-0079、ADR-0093、ADR-0096、ADR-0119 登记）。** 任何新增、删改或语义变更必须先开 ADR（`docs/adr/`），不得就地改。
> **上游**：`ARCHITECTURE.md` §6.2（C-12 展开）与 §11.5（Diagnostic 形状）、`data-model.md` §7 不变量 I-01～I-12、`build-output.md` §5 过期判断与 §11 verify 八项、`project-layout.md` §9 路径安全与 §10 外部变化。
> **下游**：`checks.md`（G-04，规则只能引本表的 code）、`packages/i18n`（每个 code 一份文案）、`packages/skill-cli`（退出码要能对上 code）。
>
> 本文只定义**诊断的身份（code）、严重度、参数名与目标**。判定条件属于 G-04（`checks.md`）；面向用户的句子属于 `packages/i18n`，本文一个都不写（C-12）。

---

## 1. 读法与边界

三句话：

1. **一个 code 只有一个 severity**。severity 描述「这件事有多严重」，不描述「在哪拦」。
2. **在哪拦由规则所属分级决定**（保存 / 关系 / 源码 / 发布，见 `checks.md` §2）。同一个 `error` 出现在「发布」级规则里，只拦发布，不拦保存。
3. **本文是 code 与 severity 的权威，`checks.md` 是门禁归属的权威**（`README.md` §4 已把这两件事分给两份文件）。两处对同一 code 的 severity 说法不一致时，以本文为准，并视为 `checks.md` 的缺陷。

**一个 code 可以被多条规则引用**（例：`work.missing_asset` 同时被「组照成员完整」与「删除前置」两条规则发出），但 severity 与 params 的字段名不许因此变化——参数是契约，不是建议。

---

## 2. severity 三级与拦截语义

### 2.1 三级定义

| 级别 | 含义 | 是否拦 | 写进 `site-manifest.warnings` | 典型用法 |
| --- | --- | --- | --- | --- |
| `error` | 这条不成立，用户要做的那件事在事实上做不到（数据不自洽、引用断了、产物对不上） | 拦它所属的那道门 | 是 | 地址重复、封面不在成员里、产物哈希不符 |
| `warning` | 能做完，但有已知代价或已知缺口；用户需要知道，而不是被挡住 | 不拦 | 是 | 一图组照、目录项无目标、产物已过期 |
| `info` | 合法且无害，只是值得让人知道 | 不拦 | 否 | 疑似同图转码 |

**info 只保留 1 条，是刻意的。** 一旦 info 的数量超过 warning，用户会开始整列忽略诊断，warning 随之一并失效——这是现有工具里最常见的失败模式，比漏报更难救。

### 2.2 拦的是「哪个写入单元」，不是整个项目

| severity | 保存 | 关系 | 源码 | 发布 |
| --- | --- | --- | --- | --- |
| `error` | 拦**该实体**的保存 | 拦**该删除 / 该引用改动** | 拦**该源码变更**的合入 | 拦**该件**进产物（M07-R08 逐件留档） |
| `warning` | 不拦 | 不拦 | 不拦 | 不拦 |
| `info` | 不拦 | 不拦 | 不拦 | 不拦 |

三条容易写错的推论，先钉死：

- **「保存」级 error 拦的是 commit，不是落盘。** C-03 规定保存 = 一次 commit；C-04 规定顺序是 保存 → 分级检查 → 所需 Git 记录 → 可用版本。所以 error 时内容留在 `.drafts/`（D-035 的防丢层），`content/` 不写、不产生 commit、旧可用结果保留（M07-R01）。
- **保存通过 ≠ 可以发布。** 发布级判据与保存级不同（M07-R04 要求发布做独立完整检查），不要拿上一轮保存结论当发布结论。
- **整站拒绝发布只有一种情形**：`publish` 时清单 `sourceFingerprints` 与工作区不一致（`build-output.md` §10 的发布前置）。其余都是逐件排除。

### 2.3 只读模式下的呈现（C-14）

只读时不能写，也就没有「拦」这个动作。error 一律降级为**「会造成阻塞」的标记 + 修复入口**，并在结论里保留 `wouldBlock: true`；**不许**因为「反正不能写」就把 error 显示成 warning，否则用户解锁后会以为已经通过。

---

## 3. code 命名

### 3.1 语法

```text
<seg>.<name>
   seg  ∈ 12 个固定段之一，全小写 ASCII
   name ∈ [a-z][a-z0-9_]*，snake_case，描述「哪条判定不成立」而不是「要显示什么」
```

**为什么全小写**：任务书正文写的是「大写段」，但给出的两个样例 `address.too_long`、`media.missing_original` 都是小写。本文按样例执行——段名会进文件路径（`packages/i18n/messages/<locale>/diagnostics.json` 的键）、CLI 参数与日志，混入大写会让大小写不敏感的 Windows 路径与 `core.quotepath` 多一类分支。（这条差异已记入 §10 D-Q02。）

### 3.2 段清单（12 个；合计 62 条，按 ADR-0001 / ADR-0017 / ADR-0062 / ADR-0067 / ADR-0069 / ADR-0079 逐次登记）

| 段 | 管什么 | 本表条数 | 谁最容易发它 |
| --- | --- | --- | --- |
| `address` | 地址池：词法、长度、唯一性、保留字、父子联动 | 5 | 保存级校验器 |
| `media` | 素材：原件在场、字节指纹、疑似重复、删除前置 | 4 | 关系级检查 |
| `work` | 作品：标题长度、单图身份、组照成员与封面、引用失效 | 6 | 保存级校验器 + 关系/发布级检查 |
| `collection` | 合集：删除前置（页面引用、子合集）、父子成环 | 3 | 关系级检查 |
| `page` | 页面：模块取材、导航（含缺翻译）、详情预设、目录目标 | 5 | 关系级检查 + 发布级检查 |
| `project` | 项目文件：`schemaVersion`、语言声明、模板预设 | 3 | 保存级校验器 + 源码级门禁 |
| `build` | 产物：过期、哈希、链接策略、撤下页 | 4 | 发布级检查 |
| `git` | 仓库：锁与串行队列 | 1 | 保存级前置 |
| `check` | 检查自身：结论过期、规则执行失败 | 2 | 规则执行器 |
| `template` | 模板加载与换版式兼容性（G-05） | 17 | 源码级检查 |
| `block` | 板块清单、资源、适配、参数、绑定与发布容量（v3/v4） | 11 | 源码/保存/关系/发布级检查 |
| `migration` | 历史迁移恢复时的第三方编辑冲突预检 | 1 | 保存级检查 |

**为什么 `git` 只有 1 条**：其余 git 失败（非零退出、hook 拒绝、身份未配置、磁盘满）是**环境错误**，没有稳定的判定条件，也没有能写进表的修复入口。把它们编进表会让这张表退化成 stderr 镜像——真正的 code 会被噪声淹没。它们走 `Result.ok=false` 的失败通道（§11.5），`params` 里带 `exitCode` 与 `stderrTail`，但不占 code（见 §7）。

**已执行的缺口（ADR-0001，2026-10-18）**：模板加载与换版式兼容性有 15 种明确失败（缺 `template.json`、`contractVersion` 不符、插槽名未知…）。G-05 定稿后确认这些失败必须能与「内容错了」区分，否则外部 agent 拿到 code 也无法归因。已按本节的预设路径新增第 10 段 `template`（见 §6.10），**只新增、不改动既有 30 条 code 的任何语义**；`project.preset_missing` 保留，它只覆盖「预设目录不存在 / 缺 `template.json`」这一种，其余模板失败由 `template.*` 承担。

---

## 4. `params` 约定

### 4.1 类型只有两种

按 §11.5 的定义，`params: Record<string, string | number>`。所以：

| 想传的东西 | 写法 | 不许的写法 |
| --- | --- | --- |
| 单个 id / slug / 路径 | `slug: string` | — |
| 计数 | `length: number`、`count: number` | 把长度算好塞进文案 |
| 一组 id | `ids: string[]`（已排序）+ `count: number` | 拼成逗号串再让文案去切分 |
| 布尔 | `flag: boolean` | `flag: number`（`0` / `1`，会逼文案写三元） |
| 枚举 | `kind: string`，取值在本文写明 | 传对象 |

> **ADR-0001（2026-10-18）放宽了两处**：`params` 允许 `string[]` 与 `boolean`，因为 M07-R05 要求「列出全部位置」，用逗号串表达会让每种语言的文案各自处理分隔符。`ARCHITECTURE.md` §11.5 的类型定义已同步。

`params` 里的字符串**永远是机器值**（id、slug、路径、哈希前缀），**永远不是文案片段**。用户起的标题不进 params：它可能很长、可能含任意字符，位置由 `target` + `evidence` 表达。

### 4.2 每条 code 的参数名是契约

- 文案里的 ICU 占位符集合必须**等于**该 code 的 params 键集合（§8 的脚本会断言这一点）。
- 想加参数 = 改契约 = 开 ADR；不许「实现时顺手多塞一个」。
- 参数名用 lowerCamelCase（`assetId` / `manifestPath` / `basePath` / `workId` / `manifestVersion`…），**以 §6 的 code 表为准**；code 的 `name` 段仍用 `snake_case`（与 §4 开头那段命名规则一致）。集合型参数用「排序后逗号串」再加一个同名 `…Count` 数值参数，不塞数组——`params` 的取值域保持 `string | number`（D-046）。

---

## 5. `target` 与 `evidence` 约定

`target: { kind: string; id: string }`（§11.5）。`kind` 决定界面点它跳到哪个编辑器；`id` 是该实体的稳定标识。

| `kind` | `id` 取什么 | 备注 |
| --- | --- | --- |
| `project` | `"project.json"`（相对项目根的路径） | 项目级没有实体 id，用路径 |
| `asset` | `Asset.id`（ULID） | — |
| `work` | `Work.id` | — |
| `collection` | `Collection.id` | — |
| `page` | `Page.id` | — |
| `module` | `<pageId>#<moduleIndex>` | **模块在 `data-model` 里没有 id**，只能用复合键 |
| `address` | `<locale>:<slug>` | 地址不是实体，是（语言, slug）二元组 |
| `artifact` | 产物根内的相对路径 | — |
| `repo` | `"git"` | 只有一个仓库 |
| `check` | `<ruleId>` 或 `<checkId>` | 检查自身也是可指向的对象 |

**模块没有 id 是一个已知脆弱点**：`moduleIndex` 在插入/删除模块后会漂移，旧结论里的 `module` target 会指错位置。本文仍用索引（`data-model` 已冻结，给 `Module` 加 `id` 要开 ADR），但要求 `evidence` 同时带文件与行范围，界面以 `evidence` 优先定位、`target` 只用于选中实体。

`evidence?: { path, range? }` 是每条结果的**可选**携带字段，不占本表的一列：它由执行器按实际读取位置填，`path` 用**相对项目根**的路径（绝对路径不可移植、不能进 issue），规则**不得虚构** evidence——编一个「大概在这几行」的行号，会让「跳到出错位置」整个失去信任。

---

## 6. code 表（62 条）

列说明：`触发条件` 一列写的是**谓词**，不是文案。任何形如「地址 \"{slug}\" 超过 60 字符」的写法都是违规（见 §9 反例 1）。文案在 `packages/i18n/messages/<locale>/diagnostics.json`，按 code 查表 + ICU 插值。

### 6.1 `address`（5）

| code | severity | 触发条件 | params（字段名: 类型） | target | 归类 |
| --- | --- | --- | --- | --- | --- |
| `address.invalid_chars` | error | `slug` 不匹配 `^[a-z0-9]+(-[a-z0-9]+)*$`（含大写、下划线、空格、非 ASCII、首尾连字符、连续连字符、含 `/` 或域名点号） | `locale: string`, `entityId: string`, `slug: string`, `char: string` | `address` / `<locale>:<slug>` | 保存 |
| `address.too_long` | error | `graphemeCount(slug) > 60`（I-02；Q-02 已定字素簇计数，不按码点） | `slug: string`, `length: number`, `max: number` | `address` / `<locale>:<slug>` | 保存 |
| `address.duplicate` | error | 同一 `locale` 下两个及以上实体映射到同一 `slug`（I-01；跨语言同名合法，不报） | `locale: string`, `slug: string`, `count: number`, `ids: string` | `address` / `<locale>:<slug>` | 保存 |
| `address.reserved_word` | error | `slug` 命中保留字表（C-07：不自动加序号，直接拦） | `slug: string`, `reserved: string` | `address` / `<locale>:<slug>` | 保存 |
| `address.parent_prefix_mismatch` | error | 页面 `parentId` 非 null 且同语言父地址存在，但 `slug` 不以 `parentSlug + "/"` 开头（I-07；父页无该语言地址时跳过，不报） | `locale: string`, `pageId: string`, `slug: string`, `parentSlug: string` | `page` / `<pageId>` | 保存 |

### 6.2 `media`（4）

| code | severity | 触发条件 | params（字段名: 类型） | target | 归类 |
| --- | --- | --- | --- | --- | --- |
| `media.missing_original` | error | `Asset.originalPath` 解析后的绝对路径不存在或不可读（云客户端占位符也算缺失，`project-layout.md` §10） | `assetId: string`, `path: string`, `reason: string` | `asset` / `<assetId>` | 关系 |
| `media.sha256_mismatch` | error | `assets/originals/` 实际字节的 sha256 ≠ `Asset.sha256`（文件被换过、拷贝不完整、外部工具改写） | `assetId: string`, `expected: string`, `actual: string` | `asset` / `<assetId>` | 关系 |
| `media.duplicate_suspected` | info | 两个 `Asset` 指纹不同，但 `width`、`height`、`exif.capturedAt`、`exif.camera` 全等——疑似同图转码（L-Q04 已定：不同扩展名按字节算两份，所以只提示、不改判） | `assetId: string`, `candidateId: string`, `width: number`, `height: number` | `asset` / `<assetId>` | 保存 |
| `media.delete_blocked_by_reference` | error | 删除素材时它仍被 `Work.assetId`、`Work.members[]` 或 `sceneNotes` 键引用（I-04 / C-06） | `assetId: string`, `count: number`, `ids: string` | `asset` / `<assetId>` | 关系 |

### 6.3 `work`（6）

| code | severity | 触发条件 | params（字段名: 类型） | target | 归类 |
| --- | --- | --- | --- | --- | --- |
| `work.title_too_long` | error | 受检实体的标题/名称 `graphemeCount > 20`（I-03；覆盖 `work` / `asset` / `collection` / `page` 四类，靠 `entityKind` 区分） | `entityKind: string`, `entityId: string`, `length: number`, `max: number` | 受检实体本身 | 保存 |
| `work.single_asset_conflict` | error | 同一 `assetId` 被两个及以上 `kind=single` 的 `Work` 引用（Q-05 已定不合法） | `assetId: string`, `count: number`, `workIds: string` | `asset` / `<assetId>` | 保存 |
| `work.series_single_member` | warning | `SeriesWork.members.length === 1`（I-08：可保存、可排除出站；「曾公开则暂停本次发布」是发布级对同一条结论的升级，见 `checks.md` C-Q01） | `workId: string`, `memberCount: number` | `work` / `<workId>` | 关系 |
| `work.cover_not_in_members` | error | `coverAssetId` 非 null 且不在 `members` 内（I-06） | `workId: string`, `coverAssetId: string` | `work` / `<workId>` | 保存 |
| `work.missing_asset` | error | `work.assetId`、`members[]` 或 `sceneNotes` 的键指向 `assets.json` 里不存在的 `assetId` | `workId: string`, `assetId: string`, `field: string` | `work` / `<workId>` | 关系 |
| `work.missing` | error | 页面模块或合集引用的 `workId` 在 `content/works/` 里不存在（引用已失效）；`field` 说明引用位置（ADR-0017 / D-077） | `workId: string`, `field: string` | `work` / `<workId>` | 关系 |

### 6.4 `collection`（3）

| code | severity | 触发条件 | params（字段名: 类型） | target | 归类 |
| --- | --- | --- | --- | --- | --- |
| `collection.delete_blocked_by_page` | error | 删除合集时仍有 `Module.source.mode='follow'` 的 `collectionId` 指向它（I-11 / M05-R03） | `collectionId: string`, `count: number`, `ids: string` | `collection` / `<collectionId>` | 关系 |
| `collection.has_children` | error | 删除父合集时其子合集 `parentId` 仍指向它、未被安置（M05-R01 异常分支） | `collectionId: string`, `count: number`, `ids: string` | `collection` / `<collectionId>` | 关系 |
| `collection.cycle` | error | 合集父子链出现环（`parentId` 沿链回到自身，I-11 的阻断分支）；`ids` 是环上全部 id（ADR-0017 / D-077） | `collectionId: string`, `count: number`, `ids: string` | `collection` / `<collectionId>` | 关系 |

### 6.5 `page`（5）

| code | severity | 触发条件 | params（字段名: 类型） | target | 归类 |
| --- | --- | --- | --- | --- | --- |
| `page.detail_preset_multiple` | error | `kind='detail-preset'` 的 `Page` 数量 > 1（I-09 / M01-R02） | `count: number`, `ids: string` | `page` / 首个违规页 id | 保存 |
| `page.module_follow_missing` | error | `Module.source.collectionId` 在 `collections.json` 里不存在（I-11） | `pageId: string`, `moduleIndex: number`, `collectionId: string` | `module` / `<pageId>#<moduleIndex>` | 关系 |
| `page.catalog_target_missing` | warning | 目录项 `target.kind='missing'`（`data-model.md` §6.3 已定：可保存，发布需处理） | `pageId: string`, `moduleIndex: number`, `entryIndex: number`, `entryTitle: string` | `module` / `<pageId>#<moduleIndex>` | 发布 |
| `page.nav_missing_page` | error | `navigation[].pageId` 在 `content/pages/` 里不存在或该页已删（I-10 / M08-R04：拦保存，不自动清理） | `navIndex: number`, `pageId: string` | `project` / `project.json` | 保存 |
| `page.nav_missing_translation` | warning | 导航项在某个已声明语言下没有地址（`NavigationItem.slug[locale]` 缺失）；该语言站点会出现一个点不通的入口（ADR-0002） | `navIndex: number`, `locale: string`, `pageId: string` | `project` / `project.json` | 关系 |

### 6.6 `project`（3）

| code | severity | 触发条件 | params（字段名: 类型） | target | 归类 |
| --- | --- | --- | --- | --- | --- |
| `project.schema_too_new` | error | `project.json.schemaVersion` > 本程序支持的最高版本（G2-19：只读打开、拒绝写入） | `found: number`, `supported: number` | `project` / `project.json` | 保存 |
| `project.locale_not_declared` | warning | 内容文件或地址池出现 `site.locales` 未声明的语言（该块不会被任何产物读取） | `locale: string`, `declared: string`, `path: string` | `project` / `project.json` | 保存 |
| `project.preset_missing` | error | `site.preset` 在 `templates/` 下找不到目录，或该目录缺 `template.json` | `preset: string`, `path: string` | `project` / `project.json` | 源码 |

### 6.7 `build`（4）

| code | severity | 触发条件 | params（字段名: 类型） | target | 归类 |
| --- | --- | --- | --- | --- | --- |
| `build.stale` | warning | 重算 `content` / `project` / `templates` / `renderer` / `assets` 五 scope 与清单不等（`build-output.md` §5）；`renderer` 变时一律按产物级 stale | `scopes: string`, `manifestPath: string` | `artifact` / `dist/<locale>/site-manifest.json` | 发布 |
| `build.asset_hash_mismatch` | error | 产物内文件（html 或派生图）实际 sha256 ≠ 清单记录（`build-output.md` §11 第 3、4 项） | `path: string`, `expected: string`, `actual: string` | `artifact` / 该文件路径 | 发布 |
| `build.link_policy_mixed` | error | 同一产物内 `href`/`src` 同时存在相对路径与 `basePath` 绝对路径两种策略（`build-output.md` §8 禁止混用） | `path: string`, `count: number`, `kind: string` | `artifact` / `dist/<locale>` | 发布 |
| `build.withdrawn_in_sitemap` | error | `indexable=false` 的页面出现在 `sitemap.xml`，或 `moved-alias` 页含 meta refresh / JS 跳转（`build-output.md` §9 与 §11 第 5～7 项） | `pageId: string`, `slug: string`, `reason: string` | `artifact` / `sitemap.xml` | 发布 |

### 6.8 `git`（1）

| code | severity | 触发条件 | params（字段名: 类型） | target | 归类 |
| --- | --- | --- | --- | --- | --- |
| `git.lock_conflict` | error | 项目 `.lock` 被另一存活 pid 持有，或 `.git/index.lock` 存在，或已有第二个实例在跑（C-14 / §11.4：git 串行队列，不靠重试掩盖） | `lockPath: string`, `pid: number`, `holder: string` | `repo` / `git` | 保存 |

### 6.9 `check`（2）

| code | severity | 触发条件 | params（字段名: 类型） | target | 归类 |
| --- | --- | --- | --- | --- | --- |
| `check.result_stale` | warning | 某条既有结论的输入指纹与当前工作区不一致（C-08 / M07-R04：结论绑定受检状态，外部变化即过期） | `checkId: string`, `ruleId: string`, `scopes: string` | `check` / `<checkId>` | 关系 |
| `check.rule_crashed` | error | 规则执行中抛异常，或输入无法解析（M07-R05：无法判断原因就写「待分析」，不伪造结论） | `ruleId: string`, `stage: string`, `errorKind: string` | `check` / `<ruleId>` | 关系 |

---

### 6.10 `template`（17）

| code | severity | 触发条件 | params（字段名: 类型） | target | 归类 |
| --- | --- | --- | --- | --- | --- |
| `template.missing_manifest` | error | 模板目录里没有 `template.json` | `templateId: string`, `path: string` | `artifact` / 目录相对路径 | 源码 |
| `template.invalid_json` | error | `template.json` 不是合法 JSON | `path: string`, `line: number`, `reason: string` | `artifact` / 路径 | 源码 |
| `template.duplicate_id` | error | `templateId` 与目录名不一致，或同 id 出现两个模板 | `templateId: string`, `directoryName: string` | `artifact` / 路径 | 源码 |
| `template.contract_mismatch` | error | `contractVersion` 与运行时支持版本不等 | `templateId: string`, `found: number`, `supported: number` | `artifact` / 路径 | 源码 |
| `template.slot_unknown` | error | 插槽名不在封闭集内，或 layout 引用了未声明的插槽 | `templateId: string`, `slot: string`, `location: string` | `artifact` / 路径 | 源码 |
| `template.slot_duplicate` | error | 同一 layout 里同一个插槽出现两次（`location='layout'`；重复不是「未知」，单独成条，ADR-0017 / D-076） | `templateId: string`, `slot: string`, `location: string` | `artifact` / 路径 | 源码 |
| `template.module_not_accepted` | error | 模块类型不被该插槽接受（含换版式时的不兼容） | `templateId: string`, `slot: string`, `moduleType: string`, `pageId: string` | `page` / `<pageId>#<moduleIndex>` | 源码 |
| `template.missing_layout` | error | `layouts` 未覆盖 **五类** 页面 kind 之一（`data-model.md` §6.2） | `templateId: string`, `pageKind: string` | `artifact` / 路径；`page` / `<pageId>`（已知命中页时，ADR-0017 / D-083） | 源码 |
| `template.token_unknown` | error | `tokens.allowed` 里出现 ui-tokens 不存在的变量 | `templateId: string`, `token: string` | `artifact` / 路径 | 源码 |
| `template.style_missing` | error | `styles[]` 里的文件不存在或不可读 | `templateId: string`, `path: string` | `artifact` / 路径 | 源码 |
| `template.important_override` | warning | CSS 里用 `!important` 覆盖布局属性 | `templateId: string`, `selector: string`, `property: string` | `artifact` / 路径 | 源码 |
| `template.style_budget` | warning | 编译后的样式体积超过 200KB 预算（G-12） | `templateId: string`, `bytes: number`, `budget: number` | `artifact` / 路径 | 源码 |
| `template.color_literal` | warning | 样式里出现颜色字面量（`#`、`rgb()`、`hsl()`、命名色），应当只消费令牌 | `templateId: string`, `path: string`, `line: number`, `literal: string` | `artifact` / 路径 | 源码 |
| `template.breakpoint_unknown` | error | `@media` 断点不在公开站白名单（480 / 767 / 1120 / 1600）内 | `templateId: string`, `path: string`, `breakpoint: string` | `artifact` / 路径 | 源码 |
| `template.renderer_timeout` | error | `renderer.mjs` 执行超时（5s）——受控沙箱，超时 5s（ADR-0002 起首版即启用） | `templateId: string`, `ms: number`, `scope: string` | `artifact` / 路径 | 源码 |
| `template.renderer_escape` | error | `renderer.mjs` 尝试访问未授权能力（能力白名单见 `template-contract.md` §12） | `templateId: string`, `capability: string` | `artifact` / 路径 | 源码 |
| `template.renderer_invalid` | error | `renderer.mjs` 可解析但结果不合契约；`reason` ∈ `syntax` / `render.missing` / `render.return` / `script.result` / `data.not-serializable`（ADR-0017 / D-076） | `templateId: string`, `reason: string` | `artifact` / 路径 | 源码 |

**为什么第 7 条写「五类」而不是「六种」**：`data-model.md` §6.2 的 `Page.kind` 只有 `home` / `about` / `gallery` / `detail-preset` / `custom` 五个值；早期 G-05 草稿把版式层的 alias 当成了数据层枚举，已按 ADR-0001 统一以数据模型为准。

### 6.11 `block`（11；ADR-0062 / D-207、ADR-0067 / D-213、ADR-0069 / D-216）

板块资源契约 v3 的 source 级诊断；由 `packages/templates` 的族/块/组合资源加载器发出。`target` 一律为 `artifact` / 族根相对路径；族级清单结构错误复用 `block.invalid_manifest`，`blockId` 参数携带族 id、`reason` 以 `family-` 前缀区分。

| code | severity | 触发条件 | params（字段名: 类型） | target | 归类 |
| --- | --- | --- | --- | --- | --- |
| `block.invalid_manifest` | error | 清单声明非法：清单文件缺失/不是合法 JSON/严格 schema 违例；`id` 与目录名不一致、`version` 与版本目录或引用不一致；`styleFamilyId`/`familyVersion` 与族清单不符；块 digest 与族登记摘要不符（含内容被篡改但 digest 值原样保留时的自洽性复核）；`pageKinds`/`variants`/`inputs` 重复声明、同一块内声明文件大小写冲突、内容约束引用未声明输入、参数默认值不符合自身约束；清单未按准入登记（`reason` ∈ `family-json-missing` / `family-json-parse` / `block-json-missing` / `block-json-parse` / `composition-json-missing` / `composition-json-parse` / `schema` / `digest-mismatch` / `id-mismatch` / `version-mismatch` / `family-mismatch` / `family-version-mismatch` / `variant-missing` / `variant-ambiguous` / `duplicate` / `case-collision` / `unknown-input` / `default-mismatch` / `not-registered` / `unregistered-directory` / `unregistered-file` / `entry-unregistered`） | `blockId: string`, `field: string`, `reason: string` | `artifact` / 族根相对路径 | 源码 |
| `block.resource_invalid` | error | 资源文件不可用：声明路径非法（绝对路径/盘符/UNC/`..`/空路径段/Windows 保留字符与设备名）；文件缺失或不是普通文件；bytes 或 SHA-256 与声明不符；文本解码失败；块声明的字体 id 在族级字体清单中不存在；realpath 解析后越出族根（symlink/junction 逃逸）；来源实现的意外读写故障（`reason` ∈ `invalid-path` / `missing` / `not-file` / `sha256` / `bytes` / `encoding` / `font-missing` / `escape` / `io`） | `blockId: string`, `resource: string`, `reason: string` | `artifact` / 族根相对路径 | 源码 |
| `block.version_unsupported` | error | 资源清单 `manifestVersion` ≠ 1 或 `renderContractVersion` ∉ `{3, 4}`（ADR-0096 起双版本准入 `3` 或 `4`；族与块同一判定；组合沿用清单 schema 的 `schemaVersion`，不在本 code 内） | `blockId: string`, `found: number`, `supported: number` | `artifact` / 族根相对路径 | 源码 |
| `block.adaptation_unsupported` | error | CSS/HTML AST 适配无法证明保留原语义或无法安全隔离实例时拒收（`reason` ∈ `css-parse` / `selector-parse` / `selector-global` / `at-rule-unsupported` / `namespace-collision` / `html-reference`）；不表示字体许可结论 | `blockId: string`, `resource: string`, `reason: string` | `artifact` / 族根相对路径 | 源码 |
| `block.incompatible` | error | 页面实例的块版本、变体或风格族约束与当前页面/项目不兼容 | `blockId: string`, `reason: string` | `page` / 页面 id | 保存 |
| `block.params_invalid` | error | 实例 `params` 不符合块声明的参数 schema | `blockId: string`, `field: string`, `reason: string` | `page` / 页面 id | 保存 |
| `block.binding_missing` | error | 输入绑定的目标不存在、当前作品上下文缺失或链接目标断裂 | `blockId: string`, `inputName: string`, `entityId: string`, `kind: string` | `page` / 页面 id | 关系 |
| `block.content_insufficient` | error | 固定构图实际结果低于 `min`，且没有有效的中性不足确认 | `blockId: string`, `inputName: string`, `actual: number`, `min: number` | `page` / 页面 id | 发布 |
| `block.empty` | warning | 输入解析为零结果并使用正常中性空态 | `blockId: string`, `inputName: string`, `mode: string` | `page` / 页面 id | 发布 |
| `block.overflow` | error | 实际结果超过构图允许的最大数量，且不能安全纳入该构图 | `blockId: string`, `inputName: string`, `actual: number`, `max: number` | `page` / 页面 id | 发布 |
| `block.fallback_unconfirmed` | error | 中性不足意图的确认摘要缺失、过期或与当前输入不匹配 | `blockId: string`, `inputName: string`, `reason: string` | `page` / 页面 id | 发布 |

### 6.12 `migration`（1；ADR-0079 / D-229）

迁移保存级诊断：显式恢复在覆盖前对事务清单全量预检时，发现既非迁移前（preimage）也非迁移后（next）内容的第三种编辑，整体阻断并列出全部冲突文件（恢复零写入、现场保留）。由 Studio 迁移恢复入口发出；冲突文件集合另经信封 `value` 结构化承载。

| code | severity | 触发条件 | params（字段名: 类型） | target | 归类 |
| --- | --- | --- | --- | --- | --- |
| `migration.edit_conflict` | error | 恢复覆盖前的事务清单全量预检发现第三种编辑：文件当前内容指纹既不等于该文件记录的迁移前指纹也不等于迁移后指纹（文件不存在时 `actualSha256` 记 `missing`） | `migrationId: string`, `actualSha256: string` | `project` / 冲突文件相对路径（页面文件为 `page` / 页面 id） | 保存 |

---

## 7. 明确不进本表的三类失败

| 类别 | 为什么不做成 code | 走哪条通道 |
| --- | --- | --- |
| zod schema 级错误（枚举越界、必填缺失、类型不符） | 由 `packages/core-schema` 静态产出，判定条件随 schema 演化；编进表会让表与 schema 双写 | `Result.ok=false`，`params` 带 `path` 与 `expected` |
| 环境错误（git 非零退出、磁盘满、权限拒绝、端口占用、模板加载失败） | 没有稳定判定条件与修复入口；进了表会让真 code 被噪声淹没 | `Result.ok=false` + `errorKind`，进日志不进诊断表 |
| 程序 bug（assert 失败、未捕获异常） | 不是「用户操作不合法」，§11.5 明确异常只表示 bug | 直接抛，由进程级 handler 兜底 |

---

## 8. 验收：怎么用脚本证明本文件的 code 都被实现

G-03 的验收标准之一是「每个 code 在文案目录里必须存在」（`ARCHITECTURE.md` §14.3 第 2 条）。做法是一个脚本 + 四组断言，进 `docs:check`，CI 里一条命令：

```bash
node scripts/check-diagnostics.mjs
```

### 8.1 四组断言

| # | 断言 | 比对的两个集合 | 不通过的典型原因 |
| --- | --- | --- | --- |
| 1 | 表 ⊆ 实现 | 本文 §6 解析出的 code ↔ `packages/core-schema/src/diagnostics.ts` 的 `DIAGNOSTIC_CODES` 与 `packages/checks/src/codes.generated.ts` | 表里写了，没人实现 |
| 2 | 实现 ⊆ 表 | `codes.generated.ts` 里的 code 字面量 ↔ 本文 §6 | 实现里偷偷加了 code，文档没跟上 |
| 3 | 每个 code 在**每个** locale 都有文案 | `packages/i18n/messages/*/diagnostics.json` 的键 | 加了 zh 忘加 en |
| 4 | 文案的 ICU 占位符集合 = 该 code 的 params 键集合 | 文案 `{slug}` / `{length, number}` 的 name ↔ 表 §6 的 params 列 | 改了参数名没改文案（最容易漏掉的一类） |

### 8.2 脚本骨架（可执行）

```js
// scripts/check-diagnostics.mjs —— 只读，不写任何文件
import { readFile, readdir } from 'node:fs/promises';
import { parse } from '@formatjs/icu-messageformat-parser';

const SEG = '(address|media|work|collection|page|project|build|git|check)';
// 第 1 步：从本文表格行里抽 code + severity + params 键
const md = await readFile('docs/specs/diagnostics.md', 'utf8');
const table = new Map();
for (const line of md.split('\n')) {
  const m = new RegExp(`^\\|\\s*\`${SEG}\\.[a-z0-9_]+\`\\s*\\|\\s*(error|warning|info)\\s*\\|`).exec(line);
  if (!m) continue;
  const code = line.split('`')[1];
  const paramKeys = [...line.matchAll(/([a-z][a-z0-9_]*):\s*(?:string|number)/g)].map(x => x[1]);
  table.set(code, { severity: m[2], paramKeys: new Set(paramKeys) });
}
// 第 2 步：实现侧（只扫生成物，不扫全仓，避免注释与测试夹具误判）
const src = await readFile('packages/checks/src/codes.generated.ts', 'utf8');
const implemented = new Set([...src.matchAll(new RegExp(`'${SEG}\\.[a-z0-9_]+'`, 'g'))].map(x => x.slice(1, -1)));
const problems = [];
for (const c of table.keys()) if (!implemented.has(c)) problems.push(`not-implemented ${c}`);
for (const c of implemented) if (!table.has(c)) problems.push(`undocumented ${c}`);
// 第 3、4 步：文案侧（每个 locale 一份）
const locales = await readdir('packages/i18n/messages');
for (const locale of locales) {
  const msg = JSON.parse(await readFile(`packages/i18n/messages/${locale}/diagnostics.json`, 'utf8'));
  for (const [code, spec] of table) {
    if (!(code in msg)) { problems.push(`missing-message ${locale} ${code}`); continue; }
    const ph = new Set();
    for (const el of parse(msg[code])) if (el.type === 1) ph.add(String(el.value)); // 1 = argument
    const diff = [...spec.paramKeys].filter(k => !ph.has(k)).concat([...ph].filter(k => !spec.paramKeys.has(k)));
    if (diff.length) problems.push(`param-drift ${locale} ${code} ${diff.join(',')}`);
  }
  for (const code of Object.keys(msg)) if (!table.has(code)) problems.push(`extra-message ${locale} ${code}`);
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`diagnostics ok: ${table.size} codes x ${locales.length} locales`);
```

**为什么扫生成物而不是扫全仓**：`emit('...')` 一旦出现在多个文件里，正则会把注释、测试夹具、旧版兼容分支一并算进来，断言 2 就没有确定含义。约定「唯一 code 字面量清单由脚本生成」，扫描对象只剩一个文件。「表里有、代码里还没用到」按 §8.1 判为失败而不是警告——先声明后用会让「声明」变成免责声明。

### 8.3 还要一条反向检查

§8.1 只保证「表里的都被实现了」。另一条同样重要的：**`checks.md` 的每条规则引用的 code 必须在本表存在**——否则规则会引用一个没人实现的 code，而两份文件各自都「看起来完整」。这条断言在 `scripts/check-checks.mjs` 里，与本文共用同一套解析器。

---

## 9. 反例清单（这样写就是错的）

| # | 反例 | 为什么错 | 正确做法 |
| --- | --- | --- | --- |
| 1 | 规则里写 `message = \`地址 "${slug}" 超过 60 字符\`` | 直接违反 C-12；换语言要重写规则；同 code 无法聚合同类问题 | 只发 `{ code: 'address.too_long', severity: 'error', params: { slug, length, max }, target }` |
| 2 | 把用户标题塞进 `params` | 标题可能 2000 字符、含任意字符；文案变得不可控，且内容会泄进日志与 issue | 用 `target` 指向实体，界面自己读标题 |
| 3 | `params: { ids: ['a','b'] }` | §11.5 的类型只允许 `string \| number` | `ids: 'a,b'`（已排序）+ `count: 2` |
| 4 | 同一个 code 在保存规则里是 error、在发布规则里是 warning | code 的 severity 是全局常量；两处不一致时用户看到的行为不可预测 | 一个 code 一个 severity；要区分轻重就分两个 code |
| 5 | 随意新增未登记的新段（如 `slug.duplicate`） | 段清单是契约，散装段会让文案目录长成垃圾场 | 复用既有 12 段之一；确实需要新段就先开 ADR |
| 6 | 用 `warning` 兜住本该是 `error` 的断链，理由「先让用户能存下去」 | 存下去之后产物必然带着坏链接上线，故障从「保存被挡」变成「网站坏了」 | 该断的断；要放行就显式给「已确认排除」的留档（M07-R08），不是降级 severity |
| 7 | 规则虚构 `evidence.range`（「大概在这几行」） | 跳转会跳到错位置，用户点两次就不再信这个功能 | 读不到精确位置就不填；`evidence` 是可选的 |
| 8 | 把 git 非零退出、磁盘满也编成 code | 表退化成 stderr 镜像，真 code 被淹没 | 走 `Result.ok=false` 的失败通道（§7） |
| 9 | 只读模式下把 error 显示成 warning | 用户解锁后会以为检查已通过 | 保留 error + `wouldBlock: true`（§2.3） |
| 10 | 文案里硬编码「60」而不用 `{max}` | 上限一改，文案与代码就不一致，且每种语言要各改一遍 | 上限进 params，文案只写占位符 |

---

## 10. 已关闭的待决项（ADR-0001 / ADR-0002，2026-10-18）

编号用 `D-Qxx`（`D` = 本文，`Q` = 待确认；与硬约束 `C-0x` 无关）。五条全部有结论，正文已按结论写定。

| # | 问题 | 结论 | 落点 |
| --- | --- | --- | --- |
| D-Q01 | severity 第三级拼 `warning` 还是 `warn` | **`warning`** | `ARCHITECTURE.md` §11.5 的示例已改为 `'warning'`（ADR-0001） |
| D-Q02 | code 的段要不要大写 | **全小写** | §6 全部 code 已按小写写定 |
| D-Q03 | `Diagnostic.params` 是否允许 `string[]` | **允许 `string[]` 与 `boolean`** | ADR-0001 修订 §11.5 类型 |
| D-Q04 | `work.title_too_long` 一个 code 还是拆四个 | **保留一个 + `entityKind`** | §6.3 已注明段名与实体不完全对应 |
| D-Q05 | 保留字清单写死还是可配 | **v1 写死 12 个，增补开 ADR** | 清单写进 `packages/core-schema/src/address-reserved.ts` |
---

## 11. 冻结条件

本文从「草案」转「冻结 v1」需要同时满足：

1. ~~§10 的 D-Q01～D-Q05 全部有结论~~ —— 已于 ADR-0001 / ADR-0002 全部拍板。
2. §6 的 62 条 code 在 `packages/core-schema` 里有一份 `DIAGNOSTIC_CODES` 常量，且 `tsc` 能证明 `emit()` 的参数类型是它的子集（类型层挡住「实现里偷偷加 code」；50→53 由 ADR-0062 / D-207、53→54 由 ADR-0067 / D-213、54→61 由 ADR-0069 / D-216、61→62 由 ADR-0079 / D-229 登记）。
3. §8 的两条脚本（`check-diagnostics.mjs` + `check-checks.mjs`）进 CI，且故意删一条文案时构建**确实**变红（验证门禁本身有效）。
4. `zh` 与 `en` 两份文案目录同时存在并通过 §8.1 第 4 条断言——否则「换语言要重写规则」这个坑只是被推迟。
5. 至少有一条诊断在真实故障下走通全链路：规则发出 → 界面按 code 渲染 → 点击 `target`/`evidence` 跳到出错位置。

## 12. W16 增补：板块诊断注册闸门（ADR-0061、ADR-0067）

W16 初期（2026-10-31）只正式化架构，未把候选 code 注册进当时的 50 条表；此后已按历次 ADR 逐条注册并扩充至当前 62 条（见文末状态记录）。未来如需新增任何未登记的 `block.*`、`migration.*` 或其他新 code，仍必须先开 ADR 逐条补齐 code、severity、params、文案键、target 和实现镜像。

所有 W16 诊断继续遵守既有机器形状：`{ code, severity, params, target }`。`target` 沿用现有 page/project/template 等种类，`instanceId`、`input`、`blockId`、字段名、资源摘要和原因放入 `params`；不新增未经授权的 `target.kind: 'block'`，规则层不拼中文句子。

候选判定的归属先固定为：结构/schema/参数错误在保存级，绑定和实体关系在关系级，资源/来源/CSS/脚本准入在源码级，内容不足、空态和发布闭包在发布级，迁移冲突在迁移保存级。具体 code 和拦截矩阵以实现 ADR 为准；旧 v1 模板、模块和 `preset` 读取继续使用原 code 语义。

2026-11-04 状态：资源契约的三条 `block.*` 按 ADR-0062 / D-207 登记；适配器拒收诊断 `block.adaptation_unsupported` 按 ADR-0067 / D-213 登记；S4 内容解析、数量策略与 fallback 诊断按 ADR-0069 / D-216 登记，均列于 §6.11 并进入实现镜像。2026-11-16：`migration.edit_conflict` 按 ADR-0079 / D-229 登记为 §6.12 并进入实现镜像（core-schema CODE_TABLE、i18n 文案、Studio 迁移恢复入口）；`page.migration_*` 其余迁移候选仍未注册，实现前仍须逐条另开 ADR。2026-11-30（阶段 2，ADR-0093 / D-280、D-281）：站点私有自定义板块校验与 `script.mjs` 静态安全检查复用既有 `block.invalid_manifest`、`block.resource_invalid` 与 `block.version_unsupported` 诊断码及既有 `{ blockId, field/resource, reason }` 参数形状表达结构化 `reason`（如 `official-name-conflict`、`fonts-not-allowed`、`remote-import`、`remote-font`、`remote-url`、`forbidden-html-tag`、`forbidden-html-attr`、`unsafe-html-url`、`script-*`），维持 62 条诊断码集合不变。
