---
title: 分级检查规则
summary: 保存 / 关系 / 源码 / 发布四级检查的规则清单（G-04）；每条规则固定五栏并绑定 code、不变量与失效 scope
status: frozen
updated: 2026-12-21
sources:
  - docs/ARCHITECTURE.md
  - docs/specs/data-model.md
  - docs/specs/build-output.md
  - docs/specs/project-layout.md
  - docs/specs/README.md
  - docs/specs/diagnostics.md
  - docs/adr/0119-cli-surface-session-end-tiered-publish-and-spec-reconciliation.md
---

# 分级检查规则（G-04 · 已冻结）

> **状态：已冻结（2026-10-18，ADR-0002；后续增补与对账见 ADR-0017、ADR-0061、ADR-0069、ADR-0101、ADR-0119）。**
> **上游**：`MODULES.md` M07-R03 / M07-R04 / M07-R05 / M07-R08（分级与结论绑定）、`ARCHITECTURE.md` C-05 / C-08 / C-12 / C-14 与 §11.4、`data-model.md` §7 不变量 I-01～I-12、`build-output.md` §4 指纹与 §5 过期判断、`project-layout.md` §9 路径安全。
> **下游**：`diagnostics.md`（每条规则只能发它表里的 code）、`packages/checks`（每条规则一个纯函数）、`packages/skill-cli`（命令与退出码）。

---

## 1. 检查、规则、结论是三个东西

先说清三个词，后面全部依赖它们：

| 词 | 是什么 | 例子 |
| --- | --- | --- |
| **规则** | 一个纯函数：给定输入快照，返回 0 个或多个 `Diagnostic` | 「组照封面必须在成员里」 |
| **检查（check）** | 一次执行：取输入 → 算指纹 → 跑规则 → 产出结论 | 「`publish` 门禁跑了 11 条规则」 |
| **结论（conclusion）** | 检查的输出 + 它成立所依赖的输入指纹 | `{ checkId, ruleId, verdict, diagnostics, inputs, inputDigest }` |

三条由此推出的性质：

1. **规则不读盘**。输入由执行器一次性读成快照再传进去。规则能读盘的话，同一条规则在两次执行里可能看到不同世界，结论就无法绑定状态（C-08 直接失效）。
2. **结论不是「通过/不通过」，是「在什么状态下什么结论」**（M07-R04）。离开 `inputs` 谈 verdict 没有意义。
3. **一条规则可以出现在多个检查里**（保存时跑一次、发布时再跑一次），但两次产出的结论各自带各自的指纹，互不覆盖。

---

## 2. 分级：保存 / 关系 / 源码 / 发布

四级**不对应四个按钮**，对应的是「哪一组输入变了就要重查」。

| 级别 | 什么时候跑 | 会拦什么 | 典型耗时 | 过期条件（M07-R04「结论必须指定失效条件」） |
| --- | --- | --- | --- | --- |
| **保存** | 每次保存（commit 前置） | 拦**该实体的这次 commit**（C-04） | 单文件、毫秒级 | 受检实体或它直接引用的实体被改 |
| **关系** | 保存时顺带，或用户显式「检查」 | 拦**该次删除 / 该次引用改动** | 十来个文件的读 + 解析 | 任一端实体被改，或引用边本身被改 |
| **源码** | 检测到 `project.json` / `templates/` / 程序版本变化后 | 拦**该次变更的生效**（提示换版式、提示重渲染） | 要先解析模板契约 | 模板目录、`project.json`、`renderContractVersion` 或 `toolVersion` 变化 |
| **发布** | 用户点发布 | 拦**发布**（逐件留档，M07-R08） | 秒级到分钟级 | 自身或前置任一 scope 变化（`build-output.md` §5） |

四条分级规则，直接对齐 M07-R03 / M07-R04：

- **M07-R03（保存不做全量构建）**：保存级检查只覆盖「受影响文字、必填格式、存储、引用、受影响页面可读渲染」五项，**不跑全站构建**。所谓「可读渲染」是把这一页的模块喂给渲染器算出 HTML（M06-R01 只算本页），不是把站打出来。
- **M07-R04（结论绑定受检状态）**：每条结论带输入指纹；源码、配置、模板、程序版本、外部文件任一变化，结论立即过期，**不许把上一轮结论当这一轮结论**。
- **发布是独立的一轮完整检查，不继承预览结论**（M07-R04 后半句；`ARCHITECTURE.md` §11.6「不接受预览结果直接转正」，`build-output.md` §2 同款约束）。预览时跑过、发布时 file 变了，就是过期，必须重跑。
- **范围不明即升级**（M07-R03 末句）：算不出「哪些页受影响」时，**不许猜**，直接升到发布级全量。

### 2.1 为什么不做成「全量检查一次，以后都算数」

因为用户的项目不是只被他一个人改。Finder 里拖进来一张图、外部编辑器重存一次、`git checkout` 切了分支、另一个窗口按了保存——这些都发生在程序不知道的时候（`project-layout.md` §10 列了六种「外部变化」）。任何不被指纹守着的缓存结论都会在这些时刻安静地变成谎言，而这个谎言会一直卖到发布那一刻。

**代价我们现在接受**：每次保存多一次「受影响页」的指纹计算与渲染；每次发布重跑完整检查。这是用 CPU 换掉一整类「明明检查过了却上线了坏东西」的故障。

### 2.2 门禁与 severity 的关系

规则发什么 code、code 是什么 severity，由 `diagnostics.md` 说了算（§2.2 拦截矩阵）。本文件只决定**这条规则属于哪一级**。同一个 `error` 出现在发布级规则里只拦发布、不拦保存，这是刻意的：**让用户能存下去，但不让他把坏东西卖出去**。

---

## 3. 规则（12 条）

五栏固定：**读什么 → 判什么 → 输出哪个 code → 属于哪一级 → 结论过期条件**。code 全部来自 `diagnostics.md` §6；不变量与 Mxx-Rxx 的绑定、以及「不做这条检查用户会遇到什么」见 §4。

**覆盖关系是双向的**：本表 12 条规则及 §11 W16 板块/迁移检查共覆盖 `diagnostics.md` §6 的 62 条总表中的 60 条（其中既有 v1 12 条规则涵盖 48 条：含 `template.*` 17 条；W16 板块与迁移检查另覆盖 12 条）；剩下 2 条（`check.result_stale` / `check.rule_crashed`）由**执行器**在 §7 第 6 步与异常兜底时发出，规则本身发不出也发不出第二遍——这两条恰好是「规则失效」的诊断，让它由规则发出会形成自指。`scripts/check-checks.mjs` 的覆盖断言因此对 `check.*` 段豁免，其余已登记 code 均须有明确发出方。

### 3.1 保存级（5 条）

| 规则 | 读什么 | 判什么 | 输出 code | 分级 | 结论过期条件 |
| --- | --- | --- | --- | --- | --- |
| CHK-01 地址合法性 | 正在保存实体的 `slug`、`locale`、`parentId` + 程序内置保留字表 | `slug` 是否满足 `^[a-z0-9]+(-[a-z0-9]+)*$`（I-02）；是否命中保留字（C-07 / M08-R01，不自动加序号；**首页 `kind: 'home'` 豁免**，它正是占着 `index` 的那一个，D-085）；有父页时是否以 `parentSlug + "/"` 开头（I-07） | `address.invalid_chars` / `address.reserved_word` / `address.parent_prefix_mismatch` | 保存 | 该实体 `slug` / `locale` / `parentId` 变，或父页 `slug` 变，或程序内置保留字表变（后者随 `toolVersion` 走 CHK-10） |
| CHK-02 地址长度 | 正在保存实体的 `slug` | 字素簇计数 > 60（I-02；Q-02 已定按字素，不按码点） | `address.too_long` | 保存 | 该实体 `slug` 变 |
| CHK-03 同语言唯一 | 同 `locale` 下**全部**实体的 `slug`（作品 / 合集 / 页面 / **导航项**） | 是否存在两个及以上实体共用一个 `slug`；跨语言同名不报（I-01 / D-021） | `address.duplicate` | 保存 | 该语言地址池中任一 `slug` 增、删、改 |
| CHK-04 标题长度 | 正在保存实体的标题字段（`Work.title` / `Asset.title` / `Collection.name` / `Page.title`） | 按字素簇计数 > 20（I-03） | `work.title_too_long` | 保存 | 该字段变 |
| CHK-05 单图身份 | 全部 `kind=single` 的 `Work` 的 `assetId` | 同一 `assetId` 被 2 个及以上 single 作品引用（Q-05 已定不合法） | `work.single_asset_conflict` | 保存 | 任一 single 作品的 `assetId` 或 `kind` 变 |

四条实现注记：

- **一条规则发多个 code 是正常的**。CHK-01 的三个 code 共用同一份输入（`slug` / `locale` / `parentId`）与同一个判定时机，拆成三条规则会让同一次保存读三遍同一批文件；CHK-06 的三个 code 同理。**判断该拆还是该合的标准是「输入域是否相同」，不是「文案是否不同」。**
- **CHK-03 的读取面比字面更宽**：`data-model.md` 的 `NavigationItem` 也有 `slug` 与 `pageId`，导航项要和作品/合集/页面**同池判重**。「只扫 `content/pages/`」是最常见的漏读，它会放过「导航项与某作品撞地址」。
- **CHK-05 的判定对象是 `assetId` 的值，不是文件哈希**。两份字节完全相同的文件（L-Q04）算两个素材、两个作品，不报；反过来同一 `assetId` 被复用到两个 single 作品，一定报。
- **CHK-04 用一个 code 覆盖四类实体**，靠 `params.entityKind` 区分（`diagnostics.md` §6.3）。这是刻意的：四类实体共用同一句「名称不得超过 {max} 个显示字符」。

### 3.2 关系级（4 条）

| 规则 | 读什么 | 判什么 | 输出 code | 分级 | 结论过期条件 |
| --- | --- | --- | --- | --- | --- |
| CHK-06 素材在场与字节 | `content/assets.json`（`originalPath` / `sha256` / `width` / `height` / `exif.capturedAt` / `exif.camera`） | 原文件是否存在可读（`project-layout.md` §10：未下载的云占位符也算缺失）；存在时实际字节 sha256 是否等于 `sha256`；两个指纹不同的素材是否尺寸与拍摄参数全等（疑似同图转码） | `media.missing_original` / `media.sha256_mismatch` / `media.duplicate_suspected` | 关系 | 该 `assetId` 的 `originalPath`/`sha256` 变，或磁盘上该文件被增删改（含外部替换，靠 mtime+size 粗筛、失败才升级哈希），或 `alt` 以外的元数据字段变 |
| CHK-07 删除前引用 | `content/` 下所有 `.md` 与 `content/collections.json` | 待删 `assetId` 是否仍被 `Work.assetId`、`members[]`、`sceneNotes` 键引用（I-04）；待删合集是否仍被 `follow` 模块引用（I-11）、是否还有子合集（M05-R01） | `media.delete_blocked_by_reference` / `collection.delete_blocked_by_page` / `collection.has_children` | 关系 | 引用方集合中任一端被改（新增或删除引用都要重查） |
| CHK-08 组照成员完整 | `content/works/*.md` 的 `kind=series` | `members[]` 与 `coverAssetId` 里的每个 `assetId` 是否都在 `assets.json` 存在；`coverAssetId` 非 null 时是否 ∈ `members`（I-06）；`members.length === 1` 时按 I-08 给 warning（曾公开过则由发布级升级并带 `reason: previously-published`，见 ADR-0002） | `work.missing_asset` / `work.cover_not_in_members` / `work.series_single_member` | 关系 | 任一组照的 `members[]`/`coverAssetId` 变，或 `assets.json` 被删条目 |
| CHK-09 页面引用 | `content/pages/*.md` 的模块 `source`、`catalog` 条目、`project.json` 的 `navigation[]` | `follow.collectionId` 是否存在（I-11）；`detail-preset` 是否至多一个（I-09）；`navigation[].pageId` 是否存在（I-10）；目录项 `target.kind='missing'` | `page.module_follow_missing` / `page.detail_preset_multiple` / `page.nav_missing_page` / `page.catalog_target_missing` / `page.nav_missing_translation`（warning） | 关系 | 页面模块、`collections.json`、`navigation[]` 三者任一被改 |

两条实现注记：

- **CHK-06 分两档（ADR-0002 / C-Q04）**：保存级只比 `size` 与 `mtime`，一致就当没变，不一致或缺失才哈希并报；**发布级对「实际进产物的原图」强制全量哈希一次**（数量有限、一次性）。这样「外部工具原地替换但保留 size+mtime」的极端情形在日常保存中可能漏报，但发布前一定被抓到，而日常保存不会因 300 张图变慢。
- **CHK-07 的「删除前置」是关系级唯一的阻塞点**（C-06 引用完整性）。它只在这**一次删除**上拦，不拦保存；用户仍可以存下任何不删东西的改动。

### 3.3 源码级（2 条）

| 规则 | 读什么 | 判什么 | 输出 code | 分级 | 结论过期条件 |
| --- | --- | --- | --- | --- | --- |
| CHK-10 项目文件与模板契约 | `project.json`（`schemaVersion` / `site.locales` / `site.preset`）+ `content/` 里出现过的所有 `locale` 值 + `templates/<preset>/template.json` + `templates/<preset>/styles/*.css` + `packages/ui-tokens` 的变量全集 | `schemaVersion` 是否高于程序支持（G2-19 只读）；是否有块用了未声明的 `locale`；预设目录与 `template.json` 是否存在；再按 `template-contract.md` §11 的 14 条顺序判模板契约（插槽封闭集、accepts 合法、layouts 覆盖五类 kind、令牌存在、样式可读、`!important`、体积预算、颜色字面量、断点白名单） | `project.schema_too_new` / `project.locale_not_declared` / `project.preset_missing` / `template.*`（17 条，见 `diagnostics.md` §6.10） | 源码 | `project.json`、模板目录任一文件、`ui-tokens` 版本、`renderContractVersion`、`toolVersion` 任一变 |
| CHK-11 只能读不能改 | `project.json` 的 `schemaVersion`、项目锁 `.lock` 的持有者与 pid、Git 工作区状态 | 是否处于「版本过高只读」「他人持锁」「只读模式已激活」（C-14）——三段共享同一个「当前写入是否被允许」的事实 | 当前不产生 code（只读状态是模式不是诊断）；被拦时随保存失败返回 `git.lock_conflict` 或 `project.schema_too_new` | 源码 | 锁文件、`schemaVersion`、只读开关任一变 |

**CHK-10 的分级为什么是「源码」而不是「保存」**：它的输入是 `project.json` 与模板目录，不是内容文件。用户（或另一个窗口）换了版式，**内容一行没动，但结论必须重算**——这正是 M07-R04 说的「外部变化即过期」。它的三个 `project.*` code 里有两条是 `error`（拦保存、须先修），一条是 `warning`（`locale_not_declared`，能继续干但那一块永远不会被读）。

**为什么模板的 17 条（初版 15 条 + ADR-0017 增补 2 条）并进 CHK-10，而不是新增 CHK-13（ADR-0001）**：拆成两条会让同一次换版式读两遍同一批文件、产出两份指纹——用户改一行 CSS 会看到两条「已过期」；而它们的输入集合本来就重叠（都含 `templates/` 与 `project.json`）。合成一条后 `verdict` 只有一个，`diagnostics[]` 里逐条列出失败项。代价是 CHK-10 的 code 面从 3 条涨到 20 条（3 条 `project.*` + 17 条 `template.*`），所以它必须按 `template-contract.md` §11 的固定顺序短路：前面的清单/契约不过，就不跑后面的样式预算。

**CHK-11 刻意不产 code**。它是前置门而不是判定规则：产出一个「你不能写」的 code 会让诊断列表在正常只读会话里永久挂一条红，用户学会忽略红色之后，真正的 `error` 就失效了。它的输出是 `Result.ok=false` + `errorKind: 'readonly' | 'locked'`，走的是失败通道（`diagnostics.md` §7）。

### 3.4 发布级（1 条聚合规则）

| 规则 | 读什么 | 判什么 | 输出 code | 分级 | 结论过期条件 |
| --- | --- | --- | --- | --- | --- |
| CHK-12 产物可发布性 | `dist/<locale>/site-manifest.json` + `dist/` 内实际字节 + 行内 `href`/`src` + `sitemap.xml` + 五 scope 重算 | `build-output.md` §11 八项：manifest schema、目录名=locale、`pages[].path` 与 sha256、`assets[].files[]`、链接策略一致、moved/withdrawn 语义、`indexable=false` 不在 sitemap、四 scope 可重算 | `build.stale` / `build.asset_hash_mismatch` / `build.link_policy_mixed` / `build.withdrawn_in_sitemap`（另沿用 CHK-06/07/08/09 的 code） | 发布 | 自身或前置任一 scope 变化（`content` / `project` / `templates` / `renderer` / `assets`）；`renderer` 变时一律判 stale |

**CHK-12 是唯一一条「必须重跑」的规则，理由是它是唯一读产物的规则。** 产物不在 Git 里、不在 scope 里，任何一次重建都会让它整体变旧；把「上次发布检查已通过」记下来复用，等价于「上次的 dist 这次还在」——而用户完全可能只是按了一次 `build`。

**CHK-12 会调 CHK-06/07/08/09 的 code，但这些 code 在发布语境下的含义是「这件不进产物」，不是「这次不许发布」**（M07-R08 逐件留档）。只有 `build.*` 与清单 scope 不符会拦整站发布——后者走清单前置校验，不产 code（`build-output.md` §10：「清单与工作区不一致时拒绝发布」，这是拒绝而不是诊断）。

**八项里只落地五条 code 的原因**：`manifest schema` 与 `目录名=locale` 由 zod 在解析产物时就拒绝（走 `Result.ok=false`，`diagnostics.md` §7），`pages[].path` 与 `assets[].files[]` 共用 `build.asset_hash_mismatch`（同一个判定：清单记录的哈希 ≠ 实际字节），剩下四条各有一句独立文案。这不是漏写，是刻意避免「一个失败原因配四个 code」。

---

## 4. 每条规则的绑定与后果

任务要求每条规则至少绑定一个 I-0x 或 Mxx-Rxx，并说明「不做这条检查用户会遇到什么」。前者是**援引**（判定条件从哪来），后者是**收益**（为什么值得花这次 CPU）。

| 规则 | 绑定的不变量 / 规则 | 不做会怎样（用户遇到什么） |
| --- | --- | --- |
| CHK-01 | I-02、I-07、C-07、M08-R01 | 存下 `My Trip!` 这种地址，发布时目录名非法或跨平台不可复制；存下保留字（`works` / `index` / `assets` 这类固定页面路由），某个地址会与站点自己的路由撞车、两条路径只能留一个；子页地址不挂在父地址下，父页改名后子页静默断链。等发现时已有一批外部链接指向错地址 |
| CHK-02 | I-02 | 超长地址在 Windows 上被 240 字符路径预算挤爆（`project-layout.md` §9），构建中途以「找不到文件」失败，而不是在保存时被一句话拦住 |
| CHK-03 | I-01、D-021、M08-R01 | 两个页面放到同一个 URL，后写的静默覆盖先写的；用户在导航里点进去看到的是别人的内容 |
| CHK-04 | I-03 | 20 字的标题把版式挤破，每换一次版式就要重排一次文案 |
| CHK-05 | I-04（反向）、Q-05 | 同一张照片挂两个单图作品，改一处不改另一处，站上出现两个版本；想删其中一个时被「仍被引用」挡住，却不知道谁在引用 |
| CHK-06 | I-04、C-06、`project-layout.md` §10 | 原图被移到「废纸篓」或云盘没同步下来，构建时才发现缺图；或者原图被外部编辑器重存过，产物里是用户从没确认过的版本；同一张图转码后重复入库，用户两张都要维护、改一张另一张不变 |
| CHK-07 | I-04、I-11、C-06、M05-R01/R03 | 删掉一张仍被组照引用的照片，那个组照页在发布时整页失败；或删掉合集后页面留着一个指向空气的模块 |
| CHK-08 | I-06、I-08、M07-R05 | 封面不在成员里的组照，页面上主图与「共 5 张」的说法自相矛盾；成员缺失时只看到占位而不是「哪一张丢了」；一张「组照」点进去只有一张图，用户以为内容丢了 |
| CHK-09 | I-09、I-10、I-11、M01-R02、M08-R04 | 导航里一个点进去 404 的入口；两个详情预设互相抢模板；删了合集后页面空着却不报错 |
| CHK-10 | G2-19、I-12、M07-R03 升级条件 | 用旧程序打开新项目，静默写回旧格式、把新字段吃掉；或内容写在一个不会被任何产物读取的语言里，以为发布了其实没有 |
| CHK-11 | C-14、§11.4 | 两个窗口同时保存，Git 索引打架、事务日志互相踩；或者审核 AI 在只读会话里悄悄改了用户的文件 |
| CHK-12 | C-08、M07-R04、M07-R08、`build-output.md` §11、§10 | 用户看到「预览没问题」就发布，而 dist 其实是上一次的、或某个 HTML 记录着自己已不存在的哈希；线上出现坏图与死链，且没人知道是哪一件 |

**「绑定」不是装饰**：`scripts/check-checks.mjs` 会断言每条规则至少有一个 `I-0x` 或 `Mxx-Rxx` 引用，且在 `data-model.md` / `MODULES.md` 里确实存在。援引一个不存在的规则比不援引更糟——它让读者以为有依据。

---

## 5. 每条结论的形状

C-08 要求「结论绑定受检状态」，M07-R04 要求「不能用普通保存代替发布验收」。这两个要求落在同一个结构上：

```ts
type Conclusion = {
  checkId: string;        // 一次执行的 id
  ruleId: string;         // CHK-0x
  level: 'save' | 'relation' | 'source' | 'publish';
  verdict: 'pass' | 'fail' | 'stale' | 'unknown';
  diagnostics: Diagnostic[];
  inputs: string[];       // 受检文件（相对项目根），用于「变没变」的粗筛
  inputDigest: string;    // 受检输入的规范化哈希（build-output §4.1 的规范化规则）
  externalInputs: string[]; // project.json / templates/ / toolVersion 等非受检文件的指纹
  checkedAt: string;      // 仅用于展示；判断过期不许用它
};
```

四条约定：

1. **`renderer` 变了，历史结论一律 `stale`**（`build-output.md` §5 原文：渲染器变化后页面级判断失去意义）。没有一个「结论 + 新渲染器」的组合是可信的。
2. **过期只有三种触发**：`inputs` 里某个文件的规范化哈希变了、`externalInputs` 变了、某条前置结论变 `stale`。调用方说「过期了」必须能指出是哪一条，否则是 `check.rule_crashed`，不是 `check.result_stale`。
3. **`checkedAt` 不参与任何判断**。用「两小时前查的还算数」判过期，正是 `build-output.md` §12 反例第一条的同款错误。
4. **`digest` 用规范化后的字节算**（LF 归一、无 BOM、JSON 键排序），不用源文件原始字节——否则只是换了行尾，上百条结论一起变陈旧（`build-output.md` §12 反例第三条）。
5. **stale 与 `fail` 在界面上必须长得不一样（ADR-0002 / C-Q05）**：升级程序后满屏结论会同时过期，过期用中性色 + 「升级后需重查」，失败才用红。两者混在一起，用户会把「需要重查」当成「你的站坏了」。

---

## 6. 只读可跑性

C-14 规定只读模式覆盖所有窗口与写入入口；审核 AI 常常只有读权限。**12 条规则全部可以在只读下完成**，因为它们只做三件事：读文件、解析、判定。没有一条规则会写盘、跑构建或起进程。

| 规则 | 只读可跑 | 依据 |
| --- | --- | --- |
| CHK-01 / 02 / 04 / 05 | 是 | 只需正在编辑的实体与 `assets.json`，纯内存判定 |
| CHK-03 | 是 | 只列同语言的 `slug`（索引可由 `content/` 现算） |
| CHK-06 | 是 | 只 `stat` 原图；**哈希也要读字节但不写**——只读模式本就能读文件 |
| CHK-07 | 是 | 遍历 `content/*.md` 与 `collections.json`，只读 |
| CHK-08 / 09 | 是 | 只读内容文件，无副作用 |
| CHK-10 | 是 | 只读 `project.json` 与 `templates/<preset>/template.json` |
| CHK-11 | 是，但**要区分「只读模式」与「文件系统不可写」** | 前者是程序状态（读一次 `.lock` 与内存标志即可），后者只有在真去写时才知道 |
| CHK-12 | 是 | 只读 `dist/` 与重算五 scope（重算输入是源文件，不写盘） |
| （被禁止的） | 否 | 构建、`git commit`、写 `.preview/`、写事务日志——它们本身就不是检查 |

两条执行细节：

- **只读下必须能「冻结」而不是被拒**（`ARCHITECTURE.md` §14.1 的只读语义）：CHK-01～CHK-12 在用户点「保存」并发现没有写权限时，**先跑完检查并展示结果，再在保存动作上报只读**。反过来先报只读、检查结果空着，等于让审核 AI 只能看见一句话。
- **只读下不写缓存**。结论只活在内存里，进程退出即消失；这是刻意的——只读会话写出的缓存文件会在下次可写会话里变成「不知道谁放的输入」，污染指纹。

---

## 7. 执行顺序与短路

一次检查内部不是「跑完 12 条再看」，而是按依赖短路（M07-R05 前半句：先记现场事实，再执行判定）：

| 序 | 阶段 | 做什么 | 失败时 |
| --- | --- | --- | --- |
| 1 | 读盘 | 把五 scope 需要的文件一次读进快照 | `check.rule_crashed`（`stage: 'read'`） |
| 2 | 解析 | zod 校验，产出实体内存模型 | `Result.ok=false`（schema 错误走失败通道，见 `diagnostics.md` §7） |
| 3 | 门禁 | CHK-10 / CHK-11 的前置判定 | 只读或锁冲突 → 整轮中止，只报这一条 |
| 4 | 关系 | CHK-06/07/08/09 中与本级相关者 | 独立，互不短路 |
| 5 | 保存判定 | CHK-01～CHK-05 | 独立 |
| 6 | 防覆盖自检 | 把第 1 步快照重算一次指纹，若已变则整轮作废转 `check.result_stale` | 放弃结论，重跑一次 |
| 7 | 产物（仅发布） | CHK-12 | 独立 |

**第 6 步是最容易被省掉、也是唯一能救人的一步**：检查跑了三秒，期间用户在 Finder 里换了一张图，于是结论描述的是一个已经不存在的世界。把快照重算一次（只算指纹，不重解析）几乎不花时间，却能整类消灭「检查通过但内容已变」。

**第 7 步的失效条件与 `ARCHITECTURE.md` §11.6 一致**：产物在检查后又被任何东西重建（含用户自己手跑 `build`），结论即失效；发布命令会重新算前置清单并把不一致当成硬拒绝，而不是当成 warning。

---

## 8. 反例清单（这样写就是错的）

| # | 反例 | 为什么错 | 正确做法 |
| --- | --- | --- | --- |
| 1 | 「保存时顺手把全站构建跑一遍，反正能过就发布」 | 直接违反 M07-R03；保存的三秒会变成两分钟，用户会把检查关掉 | 保存只跑 §7 第 3～6 步，发布才跑第 7 步 |
| 2 | 每条结论只存 `pass` / `fail`，不存输入指纹 | C-08 / M07-R04 失效；下一次谁也不知道这个 pass 对谁成立 | 存 `inputs` + `inputDigest` + `externalInputs`（§5） |
| 3 | 用 `checkedAt` 判过期（「十分钟内查过就算数」） | 时间与状态无关；用户完全可以在十分钟内换掉三张图 | 只有指纹变化才判过期 |
| 4 | 只为图片再单独发明一个 `photos` scope，或把 `project.json` 塞进新 scope | scope 集合是 `build-output.md` 的契约（现为五个：`content` / `project` / `templates` / `renderer` / `assets`，第五个由 ADR-0002 追加）；`project.json` 已归 `project` | 严格五 scope；要给新东西建 scope 就走 ADR，不就地加值 |
| 5 | 把检查结果缓存进 `dist/`，下次直接读 | `dist/` 会被整体重建，缓存跟着消失或跟着变旧；而且它不在任何 scope 里 | 缓存只活在进程内存；跨会话由指纹重算 |
| 6 | 规则内部自己 `readFile` | 两次执行看到的输入可能不同，结论无法绑定状态 | 执行器先读快照，规则只剩纯函数 |
| 7 | 找不到文件就报「用户删了」 | M07-R05 明确禁止：文件未找到不等于用户删除 | 报 `media.missing_original`，`reason` 里只写「解析失败 / 不存在 / 不可读」，不推断意图 |
| 8 | CHK-11 产出一个 `error: readonly` 常驻诊断 | 正常只读会话里永久一条红，用户学会忽略红色 | 走失败通道 `Result.ok=false`，不产 code |
| 9 | 范围算不清时「挑几页抽查」 | M07-R03 末句禁止；抽查过的页在用户眼里等于全站验过 | 范围不明 → 升到发布级全量 |
| 10 | 发布直接复用预览结论 | M07-R04 / §11.6 明确禁止，且预览与发布之间文件必然变过 | 发布重跑完整检查（CHK-12 必须重跑） |

---

## 9. 已关闭的待决项（ADR-0002，2026-10-18）

编号 `C-Qxx`（`C` = 本文件，`Q` = 待确认；与硬约束 `C-0x` 编号体系无关，注意别混读）。

| # | 问题 | 结论（ADR-0002，2026-10-18 已拍板） |
| --- | --- | --- |
| C-Q01 | 一图组照曾公开过，发布级怎么升级 | **保存级保持 `warning`，发布级把同一条结论升级为阻塞并在结论里带 `reason: 'previously-published'`，不新增 code**。同一个判定、两个级别的结论：从未公开的一图组照仍可保存、可排除出站 |
| C-Q02 | 原图字节不在 scope 里，产物会误判 fresh | **引入第五个 scope `assets`**（`assets/originals/**` + `assets/public/**`）。`build-output.md` §4.3 已追加该 scope 与算法规格：用 `assets.json` 记录的 `(path, sha256)` + 实际 `(size, mtime)` 做粗筛，不符则重哈希；发布级强制对进产物的原图全量哈希 |
| C-Q03 | 导航项在某语言下缺地址没有 code | **新增 `page.nav_missing_translation`（warning）**，`diagnostics.md` §6.5 已加（第 5 条 `page` code）。warning 不阻塞发布，只在该语言站点上标出「这个入口点不通」 |
| C-Q04 | CHK-06 是否每次哈希原图 | **双档**：保存级只比 `size`+`mtime`（不符才哈希）；发布级对实际进产物的原图强制全量哈希一次。CHK-06 的实现注记已改写 |
| C-Q05 | 升级程序后满屏「结论已过期」 | **保留「一律 stale」**，但 UI 必须区分：过期用中性色 + 「升级后需重查」，失败才用红（§5 约定第 5 条） |
---

## 10. 冻结条件

本文从「草案」转「冻结 v1」需要同时满足：

1. ~~§9 的 C-Q01～C-Q05 全部有结论~~ —— 已于 ADR-0002 全部拍板。
2. 12 条规则在 `packages/checks` 里有一条一函数的实现，且每条都能在**只读模式**下跑出结论（§6）。
3. `scripts/check-checks.mjs` 进 CI，断言三件事：每条规则引用的 code 在 `diagnostics.md` 存在；每条规则至少绑定一个 `I-0x` / `Mxx-Rxx` 且该编号在上游文件存在；每条规则都有非空的「不做会怎样」（§4 表非空）。
4. 至少一条端到端验证：改一张被引用的原图 → 保存被 CHK-06 拦住 / 或发布被 CHK-12 判 stale → 修复后结论由 `stale` 变为 `pass`，且过程中**没有**跑全站构建。
5. 「范围不明即升级」这条分支有测试覆盖——它是唯一一条会改变检查量级的判定，也是最容易被实现成「静默抽查」的一条。

## 11. W16 增补：板块检查覆盖面（ADR-0061）

现有 12 条 v1 规则和分级语义不被删除；W16 在同一检查编排中增加以下覆盖面。S4 的具体诊断 code 已按 `diagnostics.md` §6.11 与 ADR-0069 / D-216 登记后落地；S5/S7 尚未注册的候选仍须另行开 ADR。

| 阶段 | W16 判定面 | 结论 |
| --- | --- | --- |
| 保存级 | `schemaVersion=2`、`layout.mode`、实例字段、精确资源版本、参数 schema、同族约束、无任意 HTML/表达式 | 结构错误拦保存；不自动截断、不静默丢块 |
| 关系级 | 合集/作品/照片/文字/链接绑定存在性、当前作品上下文、删除守卫、实例锚点和组合待绑定槽位 | 断引用拦保存或关系操作；待绑定组合可保存但不可当完成页面发布 |
| 源码级 | block.json 文件闭包、来源/摘要、CSS AST 作用域、字体/本地 URL、脚本静态能力、旧资产隔离 | 不合格资源不进入可选库；旧资源只供 legacy 读取 |
| 发布级 | 最小内容数量、显式中性降级确认、空态/失效态、脚本失败不白屏、同族闭包和产物摘要 | 内容不足按块策略阻断或进入已确认中性态；不复制照片凑数 |
| 迁移级 | v1→v2 前置备份、preimage、版本过高、升级冲突、原子替换结果（注：`v1→v2` 迁移通道已按 ADR-0101 / D-302 退役，保留既有历史迁移审计记录与 v1 只读兼容） | 失败保留原项目和现场，不自动解锁或重放 |

检查输入必须来自同一个 `sourceSnapshot`，预览、检查和正式构建不得各自重新读取项目。旧 v1 项目只读兼容检查仍按旧字段运行；没有明确升级动作时，不把 `modules` 推断成 `blocks[]`。

### 11.1 S4 诊断归属（ADR-0069 / D-216）

| 检查阶段 | 已登记 code | 语义边界 |
| --- | --- | --- |
| 保存级 | `block.incompatible`、`block.params_invalid` | 页面实例与块版本/变体/参数契约不相容时阻止该页面实例保存 |
| 关系级 | `block.binding_missing` | 绑定目标、当前作品上下文或实体链接断裂时阻止关系操作 |
| 发布级 | `block.content_insufficient`、`block.empty`、`block.overflow`、`block.fallback_unconfirmed` | 按 P2-A 区分零结果、固定构图不足、preferred 不足和 overflow；不复制照片凑数，不静默截断 |

`preferred` 不足是非阻塞 warning，不新增 code；`block.empty` 只描述正常零结果空态。所有阶段均使用同一个 source snapshot，
实例级 target 使用 `page`，不新增 `block` target kind。

S4 的检查输入可携带单一解析结果 `blockPages`；按已登记 category 生成 `W16-BLOCK-<stage>` 结论，
不再查找作品或照片，也不重跑绑定解析。现有十二条 v1 规则保留。`--only` 继续只选择既有显式规则，
不暗中追加另一组检查。review-only 的内容检查通过不构成生产资源批准（ADR-0070 / D-218）。
v2 的 CHK-10 使用同一解析结果的 save/source 诊断；显式选择 CHK-10 仍检查资源与实例契约。
