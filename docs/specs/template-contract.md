---
title: 模板契约
summary: 模板的身份、目录、插槽、令牌、图片与链接规则，以及换版式不丢内容的兼容性校验（G-05）
status: frozen
updated: 2026-12-21
sources:
  - docs/ARCHITECTURE.md
  - docs/specs/data-model.md
  - docs/specs/project-layout.md
  - docs/specs/build-output.md
  - docs/specs/diagnostics.md
  - docs/specs/README.md
  - ../../lnsylight-planning/prototypes/photography-site-builder/src/styles/tokens.css
  - docs/adr/0096-render-contract-v4-and-site-chrome.md
---

# 模板契约（G-05）

## 1. 这份文件管什么

规定「一个模板必须提供什么、运行时会保证什么、模板绝对不能做什么」。

不等同于「模板长什么样」——视觉设计是模板作者的创作自由，本文只规定**契约面**：目录形态、插槽名、模块接受度、令牌白名单、图片与链接的生成方式、换版式的兼容性判定。

**第一条原则：模板是可以被拒绝加载的**。一个不合契约的模板必须报错并停止渲染，不能"尽力渲染"——尽力渲染的后果是用户以为网站好了，实际上缺了半页。

条款编号 `TC-xx` 为本文件自有编号（`I-0x` 已由 `data-model.md` §7 用到 I-12，本文件不占用），G-04 接管检查实现时可原样引用。

## 2. 身份与版本

| 字段 | 含义 | 约束 |
| --- | --- | --- |
| `templateId` | 模板标识，全局唯一 | 小写字母+连字符，≤40；同 id 只能有一个版本在用 |
| `version` | 模板自身版本 | semver；供用户回滚与模板作者发版 |
| `contractVersion` | 模板遵守的本契约版本 | **整数**，必须等于运行时支持的版本；不等即拒绝加载 |
| `minRuntime` | 最低运行时版本（可选） | semver；运行时不满足则提示升级程序，不是报模板错 |

`contractVersion` 与 `templateId` 分开的理由：本契约改动（比如新增一个插槽）是**产品级**变更，模板作者改自己的 CSS 是**模板级**变更，两者不能共用版本号。

## 3. 模板是什么：一个目录，不是一条配置

### 3.1 目录形态

模板是用户项目里的一个目录，**不是 npm 包**（`ARCHITECTURE.md` §7 / D-024）。`project.json` 里的 `site.preset` 只是一条**引用**（`data-model.md` §6.4：字符串 = `templates/` 下的目录名），配置本身不是模板。

```text
templates/
└── editorial-black/            # = templateId
    ├── template.json           # 必需，唯一入口
    ├── styles/
    │   ├── base.css            # 结构样式（作者负责）
    │   └── theme.css           # 主题与令牌消费
    ├── assets/                 # 可选，字体/纹理
    │   └── fraunces.woff2
    └── renderer.mjs            # 可选，受控渲染脚本（见 §12，ADR-0002 起首版即开放）
```

**为什么必须免编译**：项目文件要被用户的编码 agent 直接读写（M09）、要能被 Git 记录、要能在没有网络与 npm 的机器上打开（C-01、C-03）。JSON + CSS + ESM 是 Node 与浏览器都能直接吃下的三种格式；一旦要求 TSX 或 Tailwind，就必须引入构建步骤，`git clone` 之后不能直接跑——这条会直接击穿「项目文件自持」。

**为什么用 JSON 声明而不是 TS**：`template.json` 是数据，不是程序。JSON 的好处是「读得懂就能改」——用户的 agent 改一个值为 3 列不需要理解类型系统，改完也不会因为缺一个 import 而编译失败；同时声明只描述结构，不能表达条件与循环，从**形态上**排除了「模板里写业务逻辑」这条滑坡。

### 3.2 预设清单（≥5 套，D-017）

程序自带五套，内置在 `apps/site-runtime/templates/` 下；中文名是占位（P-05 首版前再定正式命名，D-019）。

| templateId | 中文名 | 气质 | 展列策略 | 侧重模块 | 主用页面 |
| --- | --- | --- | --- | --- | --- |
| `editorial-black` | 编辑黑金 | 默认；低装饰、硬边、衬线标题 | 固定三列，等宽 | 目录 + 展列 | 全部五类 |
| `full-frame` | 满幅 | 单列贴边，图大于字 | 一图一行，通栏 | 章节 | home / gallery / about |
| `contact-sheet` | 印样 | 密排小图 + 序号，弱标题 | 每行 4–5 张小图 | 目录 + 展列 | gallery / detail-preset / custom |
| `salon-masonry` | 沙龙错落 | 保原比例、竖向错落 | 瀑布，不裁切 | 展列 | gallery / home / custom |
| `folio` | 分册 | 一屏一章，靠章节切页 | 每章一屏，图随章走 | 章节 + 目录 | home / about / detail-preset |

「主用页面」列是观感侧重，**不是可缺项**：`layouts` 必须覆盖全部五类 `Page.kind`（见 §4），表中没列的页面用该套最接近的排布。五套都必须能过 §11 的 14 条检查，否则不叫预设、叫半成品。

### 3.3 用户覆盖内置

用户项目里的 `templates/` 与内置同名时**用户优先**（整目录覆盖，不合并、不继承）。理由：部分合并会让「作者改的那一半」和「程序升级后的另一半」拼成一个没人测过的模板；整目录覆盖下，用户改过的模板就是冻结的，程序升级只影响没被覆盖的预设。加载检查里标注「内置模板 X 被本地覆盖」（T-Q02）。

## 4. `template.json`

```jsonc
{
  "templateId": "editorial-black",
  "version": "1.0.0",
  "contractVersion": 1,
  "minRuntime": "0.1.0",
  "name": { "zh-CN": "编辑黑金", "en-US": "Editorial Black" },   // 界面显示名，可翻译
  "slots": [
    { "name": "site.header",  "accepts": [], "required": true },
    { "name": "page.body",    "accepts": ["catalog", "section", "gallery"], "required": true },
    { "name": "page.footer",  "accepts": [], "required": false }
  ],
  "layouts": {
    "home":          ["site.header", "page.body", "page.footer"],
    "about":         ["site.header", "page.body", "page.footer"],
    "gallery":       ["site.header", "page.body", "page.footer"],
    "custom":        ["site.header", "page.body", "page.footer"],
    "detail-preset": ["site.header", "page.body"]
  },
  "tokens": {
    "allowed": ["--gold", "--serif", "--radius", "--canvas", "--ink"],
    "defaults": { "--radius": "0px" }
  },
  "styles": ["styles/base.css", "styles/theme.css"]
}
```

**`layouts` 覆盖五类 `Page.kind`**（`data-model.md` §6.2：`home` / `about` / `gallery` / `detail-preset` / `custom`），缺任一项 → 加载失败。理由：缺一种就等于「这类页面渲染不出来」；若允许缺省，用户发布时才发现某个子页是空白。

不同 kind 允许复用同一个 layout 名（上例 `about` / `gallery` / `custom` 都是「页头 + 正文 + 页脚」）——复用的是排布，不是内容。版式层**不新增** `Page.kind` 之外的页面种类：`data-model.md` 是枚举的权威，多出来的 alias 只会让「哪类页面用哪套布局」变成两套真相。

## 5. 模块契约

模板不定义模块字段，只声明**它接受的模块类型**。三类模块的字段归 `data-model.md` §6.3，模板不得增删：

| 模块 | 模板能做 | 模板不能做 |
| --- | --- | --- |
| `catalog`（目录入口） | 排成宫格/列表/文字索引，决定代表图尺寸与悬停 | 改条目的目标、加隐藏条目、把 `missing` 目标渲染成可点链接、把 `section` 目标的下标记错 |
| `section`（章节） | 决定标题层级、导语位置、图片排列 | 改章节的取材方式（`follow` / `fixed`）、改 `includeDescendants` |
| `gallery`（展列） | 决定列数、间距、比例、悬停 | 过滤掉合集里该展示的作品、改变默认跟随规则（M05-R03 默认跟随且含下级）、把组照拆成单图 |

**一句话**：模板决定「怎么摆」，内容决定「摆什么」。任何让模板能过滤、排序、隐藏内容的开关都不予接受——那会变成"第二套内容模型"，且换版式保留承诺（M05-R08）立刻失效。

**不得拆组照**（M05-R03）：`fixed` 里的一件组照是一个条目，不是 N 张单图；帧只在详情页出现。模板也不得把 `Work.members` 摊平成并列作品。

展列模块的 `follow.collectionId` 存在性由数据层保证（I-11，删合集前先安置引用）；模板**不得**把失效引用降级渲染成「空展列」——那正是静默丢内容的一种，应显式报错。

## 6. 插槽与顺序

### 6.1 插槽封闭集

`slots[].name` 只能取以下 10 个之一，新增要升 `contractVersion`：

| 插槽 | 位置 | 接受模块 |
| --- | --- | --- |
| `site.header` | 全站页头（站名、站内导航） | — |
| `site.nav` | 导航区（可从 header 分离出来） | — |
| `page.hero` | 页面顶部大区 | — |
| `page.body` | 页面的模块容器 | `catalog` / `section` / `gallery` |
| `page.aside` | 侧栏 | `catalog` |
| `page.footer` | 页脚 | — |
| `detail.meta` | 作品详情页的拍摄参数区（M08-R05 的开关点） | — |
| `detail.gallery` | 作品详情页的图片区 | — |
| `list.item` | 列表内的单条（作品卡） | — |
| `list.empty` | 列表为空时的占位 | — |

插槽是**封闭集而不是自由字符串**：自由插槽听起来灵活，实际会让「换模板保留内容」变成不可能——没人能保证两个模板的 `foo-block` 语义一致。

两个插槽带明确的渲染断言：`detail.meta` 是 I-12 的落点（`params.enabled=false` 时**不得**输出空参数容器，M08-R05），`list.empty` 是空列表的唯一占位（不得用假卡片凑数）。

### 6.2 顺序的唯一权威是 `Page.modules` 数组

模块按 `data-model.md` §6.2 的数组顺序入场，作者显式排序（M05-R07）。模板**不得重排、不得复制、不得丢弃**模块。

硬理由一条就够：目录条目的 `target.kind="section"` 用**下标**指向本页章节（`data-model.md` §6.3 `{ kind: 'section', index }`）。一旦模板可以重排模块，换版式就会让「去向」指到另一个章节，而且这种错在数据层完全看不出来——它只在用户点进去时暴露。

### 6.3 「版式引用」与「内容引用」怎么分开

| 引用 | 谁持有 | 长什么样 | 换模板时 | 谁解析 |
| --- | --- | --- | --- | --- |
| 版式引用 | 模板 | `slots` / `layouts` / `tokens` / `styles` | 整体替换 | `apps/site-runtime` |
| 内容引用 | 内容层 | `Page.modules[].source`（`collectionId` / `workIds`）、`catalog.entries[].target`（`pageId` / 章节 `index`） | **逐字不变** | `packages/compose` |
| 连接 | 结构 | `module.type` → `slot.accepts` | 可能变（这就是换版式） | 运行时 |

两条可静态检查的判据：`template.json` 里**不得出现任何实体 id**（26 位 ULID）——模板若认识某件作品，版式就绑定了内容；内容文件里**不得出现插槽名或 layout 名**——内容若认识插槽，换版式就得改内容。

## 7. 令牌消费

### 7.1 令牌清单从 `tokens.css` 派生

`tokens.css`（原型 40 行，黑金）是唯一来源，落地为 `packages/ui-tokens/src/tokens.css`。模板侧只**消费**，不定义、不覆盖。

| 类别 | 源变量 | 允许用途 | 约束 |
| --- | --- | --- | --- |
| 底面 | `--canvas` `--surface` `--raised` `--hover` `--media` | 页面底、卡片、悬停态、图片底板 | `--media` 只作图片未加载时的底板 |
| 线 | `--line` `--surface-edge` `--help-surface` | 描边、分隔、提示面 | 不得覆盖在照片上 |
| 文字 | `--ink` `--muted` `--subtle` | 主文字、次文字、辅注 | 对比度 ≥ 4.5:1 |
| 强调 | `--gold` `--gold-dim` | 链接、焦点、强调线 | 不作大面积底色 |
| 语义 | `--success` `--warning` `--danger` `--info` | 状态提示 | 公开站几乎不用 |
| 字体族 | `--serif` `--sans` `--mono` | 标题 serif、工具文字 sans（C-11） | 不得引入外部字体 |
| 字号 | `--text-xs/sm/base/lg/title` | 12/13/14/18/24 | 不得写裸 px 字号 |
| 间距 | `--space-1`…`--space-7` | 4/8/12/16/24/32/48 | 不得写裸 px 间距 |
| 圆角 | `--radius` `--radius-lg` | 当前均为 `0`（黑金硬边） | 非 0 圆角需先改令牌 |
| 尺寸 | `--public-max` | 内容最大宽 1280 | `--sidebar` 归工作台，公开站不用 |
| 焦点 | `--focus` | 只作 `:focus-visible` 环 | 不得改写成别的阴影 |

**映射规则**：源变量名直接落进 `tokens.allowed`（不重命名、不加减前缀）——重命名会让「CSS 里写的是什么」与「tokens.css 里有什么」需要一张对照表，而对照表永远会过期。CSS 变量连字符与语义关键字 `--` 一致，`var(--gold)` 本身就是意图说明。

### 7.2 断点是例外：CSS 变量不能进 `@media`

`@media` 的条件不接受 `var()`，断点无法令牌化，只能以**白名单字面量**约束。`tokens.css` 当前没有断点；原型 `app.css` 的 1120 / 899 / 767 / 900+600 / 1600 是**工作台**外观，公开站断点尚未裁定（T-Q06）。

首版建议白名单：`480` `767` `1120` `1600`。检查方式很简单：每个 `@media (…)` 里的数字必须落在集合内。理由与 §7.1 同构——改断点要改所有模板，说明它确实是全局决策，不该藏在单个模板的 CSS 里。

注意别和 C-13 混用：C-13 的 900 / 600 是**工作台外壳**的回退判据（固定外壳 → 自然滚动），不是公开站断点，因此不进白名单。

### 7.3 模板不允许做的事

| 条款 | 禁止 | 为什么 |
| --- | --- | --- |
| TC-01 | 写死颜色（hex / `rgb()` / `hsl()` / 颜色关键字） | 令牌是换肤与对比度校验的唯一入口 |
| TC-02 | 定义或覆盖设计令牌（`tokens.allowed` 与 ui-tokens 中的变量） | 模板互相污染，「谁的令牌算数」没有判据。模板私有变量只能用 `--tpl-` 前缀（T-Q04） |
| TC-03 | 对照片加 `filter` / `backdrop-filter` / 混合模式，或用色块蒙住照片 | C-11：照片保留原色，不被主题染色 |
| TC-04 | 对展列/详情主图用 `object-fit: cover` 造成裁切 | 只缩放不裁切（`build-output.md` §7、M06-R02 保原比例） |
| TC-05 | `@import` 远程地址、`url(http…)`、`@font-face` 指向网络 | C-01 离线可用；防追踪像素 |
| TC-06 | 写标签选择器，或用 `nth-child`/`+`/`~` 定位 `data-slot` 钩子 | 钩子是运行时的契约面，结构一变外观静默坏掉 |
| TC-07 | 引入 `.js` / 内联事件属性 / `<script>` | 用户项目里不执行代码（见 §12） |
| TC-08 | 用 `!important` 覆盖布局属性（`position` / `display` / `width` / `height`） | 换模板时用户自定义样式会串味（warning 级） |

## 8. 图片

模板**不产出 `<img>`，也不拼图片路径**。它只是通过展列/章节/目录条目拿到运行时给的 `asset.artifacts[]`，每项带 `{ path, width }`。

| 项 | 规则 | 依据 |
| --- | --- | --- |
| `srcset` | 由 `AssetArtifact.files[]` 的 `w` 列表生成，`sizes` 由预设给出 | `build-output.md` §7「不得在模板里手写档位」 |
| 档位数量 | 4 档、`maxWidth=2560`、默认不生成 `legacyJpeg`；模板不得改 | D-033 |
| 原图 | 模板不得引用 `assets/originals/…` 或 `originalPath` | 原图永不进 `dist/` |
| 闭包外 | 模板不得要求渲染「全部素材」或「随机推荐」 | C-09 / M06-R01：闭包外一个字节都不出 |
| CLS | `width`/`height` 由运行时从资产元数据填，模板不写死像素高 | 无图时版式不跳 |
| 比例 | 由模板 CSS 的容器比例表达，不得靠裁切凑比例 | C-11、TC-04 |

可扫描的禁止项：出现 `assets/`、`srcset=`、`?w=`、sha 片段、`.avif`/`.webp` 字面量即视为模板自行拼路径。

## 9. 链接与多语言

模板**不得自己拼 URL**。它拿到的每个页面、每个资产都带运行时算好的路径：

| 场景 | 允许 | 禁止 |
| --- | --- | --- |
| 页面链接 | `page.path`（运行时按 basePath 策略算好的相对路径） | `"/" + page.slug + "/"`、`/${locale}/${slug}` |
| 子路径部署 | 相对路径，`basePath` 由 `project.site.basePath` 经 `resolveHref` 统一加（ADR-0016 / D-068） | 以 `/` 或 `../` 开头的硬写路径 |
| 跨语言链接 | `page.locales[]` 里的 `path` | 自己按语言拼、假设中英地址同形 |
| 语言标记 | 由运行时写 `lang` / `hreflang` | 模板写 `<html lang="zh">` 或 `hreflang` |
| 文案 | 只用 `packages/i18n` 的预置键（由 `compose` / `site-runtime` 解析，`packages/templates` 不直接依赖 `i18n`，见 ADR-0006） | 模板自带 message 字典（C-12 会漏翻） |
| 地址长度 | 取自地址池，上限 60 字符（C-07） | 模板在链接里做截断或 slugify |

这条不是洁癖：`build-output.md` §8 规定 basePath 策略由构建参数决定，模板一旦自己拼，部署到子路径就整站 404；D-018 / D-021 又让「语言」由产物目录决定，模板若感知语言，就会在第二种语言下写出第一种语言的地址。校验方式很直接——渲染产物里扫所有 `href`/`src`，与清单比对（`build.link_policy_mixed`；原文点的 `build.href_strategy_mismatch` 在诊断 code 表里不存在，D-046 说明为何复用前者而不新造 code）。

## 10. 换版式不丢内容（M05-R08）

### 10.1 切换前必须过的三条

| 步骤 | 检查 | 不通过的表现 | code |
| --- | --- | --- | --- |
| 1 | 新模板 `contractVersion` 是否被支持 | 拒绝切换 | `template.contract_mismatch` |
| 2 | 新模板 `layouts` 是否覆盖本站实际用到的全部页面 kind | 拒绝并列出缺的 kind | `template.missing_layout` |
| 3 | 新模板的 `accepts` 是否覆盖本站实际用到的全部模块类型 | 拒绝并列出受影响的页面与模块 | `template.module_not_accepted` |

**第 3 条是这套契约里最重要的一条**：假设甲模板接受 `gallery`，用户用了三个展列模块，切到不接受 `gallery` 的乙模板——正确的行为是**拒绝切换并告诉用户哪三个页面会失去内容**，而不是静默丢掉那三个模块。丢内容的「成功切换」是最坏的失败。

### 10.2 哪些字段保留、哪些允许丢失

| 类别 | 内容 | 结论 |
| --- | --- | --- |
| 必须保留（逐字） | `Page.title` / `intro`、`modules[]` 数组顺序、`catalog.entries[]` 全部字段（含 `target` 与章节 `index`）、`section` 自有/引用标题、`follow`/`fixed` 与 `includeDescendants` | 不保留即 bug |
| 必须保留（结构） | `Page.parentId` / `inNavigation` / `order` / `kind`、`Project.navigation[]` | 版式不参与导航 |
| 允许重算 | 插槽分配、生效的 `tokens.defaults`、CSS 生效规则、图片档位选择 | 由新模板重新决定 |
| 允许丢失 | 仅「视觉临时态」：预览缩放、折叠展开、滚动位置 | 不进任何文件 |
| 不允许丢失 | 任何已写入 `content/` 或 `project.json` 的字段 | 见 §10.1 |

首版**没有** `Page.layoutId`、**没有** `site.templateOptions`：版式是整站级的（`site.preset` 一个字符串），模板参数不可实例化。这样「换版式」在数据层没有可丢的东西——M05-R08 由结构保证，而不是靠交互承诺（替代方案见 T-Q07、T-Q08）。

### 10.3 新模板不认某个模块时

1. 模块**不删除、不改数据**；运行时用内置兜底版式（`packages/compose` 的最小渲染）输出它。
2. 必须显式标注：预览顶部横幅「本页有 N 个模块未被当前版式映射」，产物内对应块带 `data-unmapped="true"`，诊断报 `template.module_not_accepted` 并给出 `pageId` + `moduleType`。
3. **不得静默替换**成别的模块，也不得渲染成「和别处一样」——那会让人误以为换版式无损。
4. 是否阻塞发布：建议**允许发布但留档**（写进 `publish-record.json` 的 `blocking[]`），因为数据完整、只是视觉未映射；是否改硬阻塞见 T-Q09。

## 11. 加载时校验

加载 `template.json` 时按顺序执行，遇 error 即停：

| # | 检查 | code | 级别 |
| --- | --- | --- | --- |
| 1 | 目录内存在 `template.json` 且是合法 JSON | `template.missing_manifest` / `template.invalid_json` | error |
| 2 | `templateId` 与目录名一致且格式合法 | `template.duplicate_id` | error |
| 3 | `contractVersion` 等于运行时支持版本 | `template.contract_mismatch` | error |
| 4 | `slots` 名在封闭集内、无重复 | `template.slot_unknown` | error |
| 5 | `accepts` 只含三类模块 | `template.module_not_accepted` | error |
| 6 | `layouts` 覆盖五类页面 kind | `template.missing_layout` | error |
| 7 | `layouts` 引用的插槽都已声明 | `template.slot_unknown` | error |
| 8 | 每个 `required` 插槽至少被一种 layout 用到 | `template.slot_unknown` | warning |
| 9 | `tokens.allowed` 全部存在于 ui-tokens | `template.token_unknown` | error |
| 10 | `styles` 里的文件都存在且能被读 | `template.style_missing` | error |
| 11 | CSS 里无 `!important` 覆盖布局（TC-08） | `template.important_override` | warning |
| 12 | 样式体积 ≤ 200KB（性能预算，`assets/` 除外） | `template.style_budget` | warning |
| 13 | CSS 无颜色字面量；字号/间距不用裸 px（TC-01、§7.1） | `template.color_literal`（warning）+ `template.style_missing`（裸 px 归入样式预算注记，不单独产 code） | warning |
| 14 | `@media` 断点落在白名单内（§7.2） | `template.breakpoint_unknown` | error |

> 已知偏差：`diagnostics.md` 对第 6 条（`template.missing_layout`）的描述写作「六种页面 kind」，是早期把版式层 alias 当成了数据层枚举；以 `data-model.md` §6.2 的**五个值**为准，**已处理**：`diagnostics.md` §6.10 已按 ADR-0001 统一为「五类」；第 13、14 条已分配 `template.color_literal`（warning）与 `template.breakpoint_unknown`（error），段内共 15 条。

### 11.1 安装一个坏模板会发生什么

1. **加载阶段拒绝**：模板不出现在可选列表（或标「不可用」并给出 code + 文件位置），`project.json` 的 `site.preset` **不被改写**，不写盘、不 commit（C-04 顺序：保存 → 检查 → Git → 可用）。
2. **项目已引用、模板后被外部改坏**：打开项目即报错并定位到文件；预览与构建**拒绝产出该页**，其余页面照常；已生效的旧产物不改、不删（C-10：预览 ≠ 已生效）。
3. **绝不发生**：静默退回默认模板并当作正常产物；删除任何内容；**部分加载**（只注入能解析的那部分样式，比完全不加载更危险——颜色会错一半）。
4. **恢复路径**：诊断里给「切回上一个可用模板」的一次性动作；该动作不改内容（§10.2）。

## 12. 受控渲染脚本（`renderer.mjs`）

**首版允许，但必须跑在受控沙箱里**（T-Q01 由 ADR-0002 拍板改为允许）。代价是这四个问题必须在首版就答完：「它能读什么、能写什么、超时怎么办、能不能联网」——下面四条就是这四个问题的答案，不是「以后再补」。

开放时的约束（ADR-0002：首版即开放，因此这四条是首版实现范围，不是「以后再说」；机制在 ADR-0017 / D-077 定为 `node:vm`）：

1. 在独立 `vm` 上下文里**同步**执行，超时 5s 即 `template.renderer_timeout`。`node:vm` 不是安全边界，它只防「模板写错/死循环拖死构建」；真隔离（权限模型、子进程）留给未来的 `worker_threads` 或 `--experimental-permission`，换实现时这四条不变。
2. 不传 `fs`、`net`、`child_process`，也不暴露 `require` / `process` / `import()`，只传只读的数据对象；数据先做可序列化校验，不可序列化即 `template.renderer_invalid`（`reason='data.not-serializable'`）。**数据面 = `ComposedPage` 的完整 JSON 快照**（ADR-0018 / D-084）：模板只读、深拷贝、字段随 `ComposedPage` 走，新增字段不升版本，删字段或改语义要升 `contractVersion`。
3. 输出必须是**字符串 SVG/HTML 片段**，由运行时插进插槽；不得返回可执行脚本。`render` 缺失、抛错或返回非字符串一律 `template.renderer_invalid`（`reason` 见 `diagnostics.md` §6）。
4. 违反即 `template.renderer_escape`，并禁用该模板直到作者修复。

## 13. 反例

| 反例 | 为什么会出事 |
| --- | --- |
| 模板里写 `href="/about"` | 部署到子路径或换语言立刻 404 |
| 模板「只显示前 6 张」 | 变成第二套内容模型，换版式必丢内容 |
| 模板按视觉需要重排 `modules` | 目录条目的章节 `index` 指错，数据层看不出来 |
| 缺省 layout 时回退到 `page` | 用户发布后才发现子页排版错乱 |
| `!important` 改结构尺寸 | 换模板时用户自定义样式会串味 |
| 在模板 CSS 里写 `#ddc28e`，或在 `:root` 覆盖 `--gold` | 换肤与对比度校验失效；覆盖令牌还会让模板之间互相污染（TC-01/TC-02） |
| 模板自带「阅读更多」等中文文案 | 多语言下漏翻（C-12） |
| 模板带一个 `webpack.config.js` / `postcss.config.js` | 立刻引入构建步骤，项目不再自持 |
| 允许模板 `import 'fs'` | 模板变成任意代码执行入口，安全边界消失 |
| 把用户调过的模板参数写进 `project.json` | 换版式即丢设置，且没有迁移器 |

## 14. 已关闭的待决项（2026-10-18 全部拍板）

| 编号 | 问题 | 我的建议 | 影响 |
| --- | --- | --- | --- |
| T-Q01 | 首版是否允许 `renderer.mjs`？ | **允许（ADR-0002 拍板）**：受控沙箱，能力白名单见 §12；超时 5s；五套内置预设仍全部纯声明式，模板作者可选 | 首版工作量与安全面 |
| T-Q02 | 用户自定义模板与内置同名时覆盖还是并存？ | 覆盖（用户优先），并在检查结果里标「内置模板 X 被本地覆盖」 | 升级行为 |
| T-Q03 | 模板是否可带自定义字体文件？ | 可以，但总体积 ≤2MB，且必须是 woff2（许可与体积都可控） | 首屏与体积 |
| T-Q04 | 模板可否声明自己的私有变量？ | 可以，但必须 `--tpl-` 前缀、只在自身样式表内生效、不写进 `tokens.allowed`（那里只放设计令牌）；且不得用作颜色，颜色只能来自令牌 | 扩展性 vs 污染 |
| T-Q05 | 换模板遇到 `accepts` 不兼容时，是否提供「降级为纯文本」选项？ | 不提供：拒绝 + 列受影响页面，让用户先调整模块 | 换版式承诺 |
| T-Q06 | 公开站断点白名单取哪些值？ | `480 / 767 / 1120 / 1600`，并让 ui-tokens 导出同名常量给 TS 侧复用 | §7.2 与所有模板 CSS |
| T-Q07 | 是否允许**每页**覆盖版式（需 `Page.layoutId`）？ | 首版不做；整站级 `site.preset` 已覆盖 M05-R08 语义，改 schema 要 ADR | 数据模型是否改动 |
| T-Q08 | 是否需要 `site.templateOptions`（按项目调模板参数）？ | 首版不做；真要做必须带 `schemaVersion` 迁移器 | 换版式是否丢设置 |
| T-Q09 | 「未映射模块」是否硬阻塞发布？ | **硬阻塞**（ADR-0002 拍板）：宁可发布失败，不可带残缺上线；受影响页面与模块逐条列出 | 发布体验 vs 视觉残缺上线 |
| T-Q10 | `templates` 指纹范围（哪些文件进 `presetDigest`）？ | 白名单 `.json/.css/.svg/.woff2` + `template.json.styles[]` 列全；忽略点开头文件与 `node_modules` | 过期判断抖动 |

## 15. 冻结条件

1. 10 个插槽与 5 类页面 kind 的对应关系写全，五套预设逐套能过 §11 的 14 条。
2. `template.json` 的每个字段都有类型、必填性与缺省行为。
3. 14 条加载校验每条都有 code（第 13/14 条已分配 `template.color_literal` / `template.breakpoint_unknown`），且 code 与 `diagnostics.md` §6.10 一致。
4. 换版式三条兼容性检查有明确的拒绝语义与用户提示内容，§10.2 的「必须保留」逐条有测试。
5. 冻结日期写上；此后 `contractVersion` 只在新增插槽/字段时 +1。

## 16. W16 增补：板块资源契约 v3（ADR-0061）

v1/v2 整站模板契约继续只服务旧项目兼容读取；W16 新板块使用独立的资源契约 v3。`template` 不再作为新 JSON 的泛称：风格族用 `StyleFamily`，板块用 `BlockDefinition`，变体用 `BlockVariant`，页面实例用 `BlockInstance`，组合用 `PageComposition`。

### 16.1 资源登记

生产资源按以下形状组织，原始导出档案与适配产物分开保存：

```text
style-families/<familyId>/
  family.json
  fonts/
  previews/
  compositions/
  blocks/<blockId>/<version>/
    block.json
    index.html
    style.css
    script.mjs?
```

每个 `block.json` 至少声明：`id`、`version`、`styleFamily`、显示名、本地化文案、缩略图/预览、`pageKinds`、`category`、`variants`、输入及绑定类型、参数 schema、最少/偏好/最大内容数量、裁切策略、HTML/CSS/脚本文件、字体和其它本地资源、来源摘要、适配器版本与资源摘要。变体只有在原始导出稿确实存在并经确认时才登记，不能猜测合并。

### 16.2 校验与隔离

加载校验必须是确定性的：schema 类型、精确 semver、族引用、文件存在性和摘要、预览/字体/本地资源闭包、允许页面用途、参数默认值与约束、内容输入及数量规则逐项检查。HTML 只允许契约支持的标记和命名输入；不允许任意 HTML 编辑器、远程 `@import`、远程字体、内联事件、`eval`、`new Function` 或用户脚本注入。

CSS 必须在构建期通过 AST 收窄到实例 root，覆盖 `html/body/:root/*`、Tailwind preflight 与工具类、`@keyframes`、`@property`、字体规则、`@import`、ID/ARIA 引用及 viewport 相关规则；无法证明等价的资源拒绝登记，不以删除规则或运行时 `overflow:hidden` 掩盖。脚本只做渐进增强，静态 HTML 已完整时脚本失败不得清空板块。

### 16.3 族、组合与旧模板边界

族私有变量、字体和间距只在板块 root/族资源闭包内生效；不增加独立全局 skin 层，不让一个板块覆盖中性导航、页脚或其它板块。页面可混排的实例必须属于同一 `styleFamily`，跨族只能在未来显式映射或拒绝，不能自动换色。

组合是可复制数据，不是新的渲染协议。安装组合后页面只依赖实例和资源版本；删除或修改组合不会隐式改动已安装页面。旧整页 `pageLayouts` 不得注册为 v3 block，旧 `list/load/swap` 入口只保留 legacy 标记。

在来源、许可和资产审核完成前，生产族不发布官方组合名单：`family.json` 的 `compositions` 保持为空，`provenance.status` 保持 `quarantined`，不得把导出块或组合登记为 approved 或生产可安装，也不得用推测的来源/许可结论填充审核结果（ADR-0078 / D-228）。旧 `list/load/swap` 等 legacy 读取入口的保留与退场不得早于 `data-model.md` §11.3 第 5～6 条的兼容窗口结论（ADR-0078 / D-227）。

W16 的新诊断 code、i18n 文案和发布级检查须在后续实现 ADR 中成套登记；S0 不新增可发出的 code，也不得复用旧 `template.*` code 偷换语义。

### 16.4 清单摘要算法（ADR-0062 / D-208）

族与板块清单的 `digest` = 对「排除 `digest` 字段后的对象」做规范化 JSON 序列化（对象键按 UTF-16 码元序升序、数组保序、无空白与换行，规则与 `build-output.md` §4.1 同源）后取 SHA-256 十六进制。没有 `digest` 字段的资源对象（如组合文件）整体参与序列化。实现单点在 `packages/templates` 的 `computeManifestDigest`；族清单 `blocks[]`/`compositions[]` 的 `digest` 必须等于对应资源的这一值，加载器逐项复核（含自洽性复核：内容被篡改但 digest 值原样保留时，按现内容重算识破），同名同版本不同摘要拒载。

### 16.5 S4 内容要求与宿主投影（ADR-0069 / D-217、ADR-0070 / D-218）

数量要求仅归变体 `contentRequirements[inputName]`：可选非负整数 `minItems`、`preferredItems`、`maxItems`，
已声明的值按此顺序单调不降；缺省值不推断，不恢复 `inputs[].cardinality`。零结果、低于 min、preferred 不足和 overflow
分开表达。中性不足必须同时具备 `insufficient='neutral-insufficient'` 和当前输入确认摘要；短缺不复制、不随机抽选、不截断。

宿主可把已加载 BlockBundle 通过 `blockResourceView` 投影为 compose 的只读输入。参数检查仍复用 templates 的
唯一实现；quarantined 来源保持 review-only，即使调用者错误请求生产也不在该投影升级。资源文件、字体与 adapter
按 templates scope 记录到实际使用页面。该接口不提供设计锚点映射，不改写原始档案或适配产物，也不代表生产准入。

### 16.6 S4 审查态内容声明（ADR-0071 / D-219）

独立 `@psb/templates/block-review` 入口复用 §16.1 的 inputs/contentRequirements，校验声明关联的原始、草稿、
适配字节和证据后生成 BlockResourceView。固定索引与循环内容标记保持原样，只提供字符串 UTF-16 偏移映射；
详情 current-work.members 的数量按实际图片计。静态装饰文案不推断为绑定。声明与证据漂移失败关闭。
该入口强制 review-only，不被生产 loader/registry 或根 barrel 引用，不改变 S3 文件、拒收状态与生产准入。


### 16.7 S5 SSR 与增强边界（ADR-0072 / D-221）

SSR 消费 S4 已核验的 items 有限标记和已解析内容；标记语法抽为共享工具，原始束复用 S3 AST 实例化，不另写正则作用域系统。
普通文本和 legacy 正文保持转义可读边界，不引入自由 HTML 或任意表达式。auto 的系统导航/页脚只由唯一有效 capabilities 替代；neutral 拒绝替代冲突。

渐进增强协议 init({root,inputs,params,signal,reducedMotion}) 返回可选清理函数；模块按内容摘要加载、实例防重复挂载、移除/换页 abort。
初始化/异步拒绝/清理错误逐实例捕获并保留静态内容；DOM 作用域不是安全沙箱。仅宿主代码审核并锁定摘要的本地 ESM 可接入；不提供用户脚本注入入口。
本阶段 12 份原脚本继续排除；合成 test-only 模块只验证机制。字体/来源许可/人工视觉缺口和生产准入保持独立。

### 整站搭配与内容标记（D-274 / D-275）

整站搭配使用独立 ID 和视觉分类。一种分类可有多套搭配。配方引用确切资源，创建普通、可编辑的站点实体。历史初代四个原创板块曾登记于 `folio-paper` 与 `folio-gallery`（**已按 ADR-0101 / D-302 正式退役**，现行生产风格族为 `apps/site-runtime/style-families/swiss-editorial` 与 `soft-minimal`）。

`{{text.名称}}` 输出经过转义的文本绑定，亦可通过 `{{text.名称.字段}}` 读取详情上下文的文本字段。`{{link.名称}}` 输出链接绑定的首个站内目标。`{{item.href}}` 输出作品项的详情链接。链接由渲染器根据产物位置转换，缺地址的作品项显示文字和图像。

### 个人站基础板块与多条链接/分段标记（ADR-0093 / D-277、D-278）

1. （历史记录；`folio-paper` 已按 ADR-0101 / D-302 正式退役）初代曾在 `folio-paper` 新增 `folio-author`、`folio-pricing`、`folio-contact` 3 个原创静态随包板块，全部使用系统自带字体与站内照片，无外网依赖，开放给 `pageKinds: ["home", "about", "custom"]`；现行同类个人站基础板块已归入 `swiss-editorial` 与 `soft-minimal`。
2. `prepareBlockMarkup` 支持以下扩展标记与安全规则：
   - 多条链接循环：`{{#links.<名称>}}...{{/links.<名称>}}`，块内使用 `{{link.href}}` 与 `{{link.label}}`（均经 HTML 转义；空列表渲染为空串；未闭合或嵌套畸形按 `block.resource_invalid` 失败关闭）。
   - 分段文本：`{{paragraphs.<名称>}}` 按空行分段输出 `<p>...</p>`，段内单换行转 `<br />` 且逐段转义；`{{text.<名称>}}` 先归一 `\r\n`/`\r` 为 `\n` 再转义，配合 CSS `white-space: pre-wrap` 保留换行。
   - 空容器省略：带 `data-psb-omit-empty` 属性的元素在子内容解析后若无有效文字与 `img`/`a` 元素则整块移除，保留时剥离该属性。
   - 外部链接安全属性：`http://` 与 `https://` 链接在输出 HTML 中自动补齐 `target="_blank"`（未显式指定时）与 `rel="noopener noreferrer"`（合并去重）；`mailto:` 与 `tel:` 保持原样；任何不满足 `isSafeExternalUrl` 的非锚点带协议链接一概拒绝渲染。

### 站点私有自定义板块与轻量脚本围栏（ADR-0093 / D-280、D-281）

1. **站点目录与防重名**：站点根目录可选 `blocks/<blockId>/<version>/` 存放私有自定义板块（`block.json`、`index.html`、`style.css`、可选 `script.mjs`），加载器校验目录/文件真实路径不逃逸 `blocks/` 且不发生大小写碰撞，并严格禁止与任何官方随包板块重名（不区分大小写，冲突报 `block.invalid_manifest` / `official-name-conflict`）。
2. **HTML 与 CSS 隔离**：加载期即拦截 `<script>`/`<style>`/`<iframe>`/`<object>`/`<embed>`/`<base>`/`<link>`/`<meta>`/`<form>`、`on*` 内联事件与不安全 URL；CSS 禁止 `@import`、`@font-face`（自定义板块禁止自带/加载远程字体，仅使用系统字体）与外网 `url(...)`，并经 `scopeCss` AST 收窄至当前实例容器。
3. **轻量脚本 `script.mjs` 静态检查与运行时隔离**：
   - 使用 TypeScript AST 静态扫描器检查 UTF-8 合法性、32 KB 字节上限、语法正确性及单文件标准 ESM 导出 `init({ root, inputs, params, signal, reducedMotion })` 函数（禁止 `import`、`export ... from`、动态 `import()`、`import.meta`、`require`）；
   - 严格拦截联网 API（`fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource`、`sendBeacon` 等）、动态执行（`eval`、`Function`、字符串参数定时器、原型链逃逸）、存储读写（`cookie`、`localStorage`、`sessionStorage`、`indexedDB` 等）、高危 DOM/跨页操作（`innerHTML`、`outerHTML`、`insertAdjacentHTML`、`document.write`/`writeln`、`window.open`、全局 `location`、危险标签/属性动态构造）及下标/解构/别名绕过；
   - 运行时初始化、异步拒绝或清理抛错时，由 `createEnhancementController` 自动中断监听、恢复完整静态 SSR DOM 并显示中性状态提示，保持严格 Content-Security-Policy 不放宽。

---

## 17. 阶段四增补：板块资源契约 v4（ADR-0096）

本节由 [ADR-0096](../adr/0096-render-contract-v4-and-site-chrome.md)（`D-289`～`D-291`）授权，扩展 §16 板块资源契约至 **Render Contract v4**（`BLOCK_RESOURCE_RENDER_CONTRACT_VERSION = 4`），同时**向后兼容加载 v3 与 v4 清单**（`3 | 4`），确保历史 v3 夹具与已退役初代风格族样本继续零修改通过。

### 17.1 清单结构、UI 元数据与三类内容门槛

1. **双版本准入**：`FamilyManifestSchema`、`BlockManifestSchema` 与 `ProjectBlockManifestSchema` 均接受 `renderContractVersion: 3 | 4`。
2. **`ParamsNodeSchema` UI 元数据**：全部参数节点可选携带中文工作台 UI 元数据：`title?: Localized<string>`、`description?: Localized<string>`、`uiGroup?: BlockSlug`、`widget?: 'toggle' | 'select' | 'segmented' | 'slider' | 'number' | 'text' | 'palette' | 'header-preset'`、`step?: number (>0)`、`unit?: string`。
3. **`InputSchema.richText`**：`InputSchema` 与 `ProjectInputSchema` 增加可选 `richText?: boolean`（缺省为纯文本）。
4. **`ContentRequirementsSchema` 三类容量与前置门槛**：
   - `capacityMode?: 'fixed' | 'flexible' | 'stream'`（固定结构位 / 弹性展陈 / 流式长画廊）
   - `recommendedRange?: [number, number]`（校验 `recommendedRange[0] <= recommendedRange[1]`）
   - `allowUserLimit?: boolean`
   - `preferredAspect?: 'any' | 'landscape' | 'portrait' | 'square' | 'wide'`
   - `requiresExifDate?: boolean`
   - `requiresPairedCompare?: boolean`
5. **`VariantSchema` 头部与默认交互**：增加可选 `header?: { suppressesPageHeading?: boolean, hasHeadingSlot?: boolean, defaultPreset?: HeadingPresetId }` 与 `defaultClickAction?: BlockClickAction`，并经 `blockResourceView` / `projectBlockResourceView` 投影至 `BlockResourceView`。`BlockBundle` 携带来自所属风格族清单的可选 `familyTokens`。

### 17.2 标记语法、裁剪轻富文本与四级图注装配

1. **拓展标记**：
   - `parseBlockContentMarkers` 支持 `item` 字段：`image`、`alt`、`counter`、`title`、`index`、`href`、`caption`、`text`、`sceneNote`、`locationName`、`exifLine`、`width`、`height`。
   - 单链接与循环支持 `{{link.<name>}}`、`{{link.<name>.href}}`、`{{link.<name>.label}}`、`{{link.<name>.role}}`，循环体内支持 `{{link.href}}`、`{{link.label}}`、`{{link.role}}`。
   - 长文富文本支持 `{{richtext.<name>}}`（或声明 `richText: true` / `binding.format === 'rich'` 的槽位）。
2. **裁剪轻富文本白名单**：
   - 普通标题、眉标、图注保持严格纯文本转义。
   - 仅当输入声明 `richText: true`、`binding.format === 'rich'` 或模板使用 `{{richtext.<name>}}` 时，经 `parse5` 清洗生成轻量 HTML：仅放行 `<p>`、`<br>`、`<strong>`、`<em>`、`<a href>`（`<b>`/`<i>` 归一，`script`/`style`/`iframe`/`object`/`embed` 连同内部文本全部移除，其余标签解包保留安全纯文本）。
   - `<a href>` 必须通过 `isSafeExternalUrl` 或站内安全相对/锚点路径（`/...` 或 `#...`，禁止 `//` 与控制字符）校验；`http(s)` 外链自动补全 `target="_blank" rel="noopener noreferrer"`；剥离一切 `on*`、`style`、`class`、`id` 属性。
3. **四级随图文字装配与分隔符折叠**：
   - 优先级：**① 板块局部 `itemOverrides`（`titleOverride`/`textOverride`/`locationNameOverride`）> ② 组照 `sceneNotes` > ③ 所属作品 `title`/`text` > ④ 照片 `text`/`locationName`/`exif`**。
   - **禁止文件名兜底**：绝不将 `originalPath` 文件名输出为图注或 `alt`。
   - **分隔符 `·` 折叠**：拼接 `caption` 与 `exifLine` 时先剔除空串再以 `' · '` 拼接，缺字段不留悬空或连续分隔符；全空返回 `''`，配合 `data-psb-omit-empty` 零高度折叠。

### 17.3 主题令牌、8 套按钮家族与 32 套章头锁

1. **CSS 变量层叠**：`buildThemeTokensCss(theme, familyTokens)` 先校验并输出 `StyleFamily.tokens.defaults` 安全自定义属性，再叠加 `:root` 下 `SiteV2.theme` 五维令牌（4 配色 `darkroom`/`cinema`/`paper`/`pure`、3 字体配对 `sans-modern`/`serif-editorial`/`mono-catalog`、3 圆角系数 `sharp`/`soft`/`round`、3 字阶 `compact`/`standard`/`display`），在 `<body>` 标记 `data-button-kit` 与 `data-psb-light`。
2. **8 套正交按钮家族**：`minimal-rail`、`serif-underline`、`editorial-pill`、`orb-arrow`、`curtain-fill`、`gallery-tag`、`monolith-slab`、`signal-dot-link`，统一覆盖 `.psb-btn`、`.psb-jump-cta`、`.eb-link-pill`、`.psb-dock-btn`、`.psb-mini-btn` 与 `.psb-lb-btn`。
3. **32 套章头（零减量）**：保留 29 套 `lockup-*` 并补齐 3 套轻量样式（`light-subtitle-clean`、`light-section-tag`、`light-micro-footnote`），按 `minimal`（6）、`editorial`（11）、`poster`（12）、`catalog`（3）分组登记，`renderHeadingLockupHtml` 在五槽全空时返回 `''` 折叠。

### 17.4 整区点击 `clickAction`、页头抑制与通用滚动转场

1. **整区点击与嵌套交互禁令**：
   - 板块根 `<section>` 输出 `data-click-action="<effectiveClickAction>"`；当整区/整卡可点时（`clickAction === 'link'` 伴随有效 `blockLink.href`，或全区交互覆盖层），若板块内部包含任何 `<a>`、`<button>` 或 `[role="button"]`，构建期（模板加载用 `'block.resource_invalid'`；渲染期用 `'block.incompatible'`，均带 `reason: 'nested-interactive'`）直接失败拒绝，维持 62 条冻结诊断码不变。
2. **系统页头智能抑制**：
   - `'withdrawn'` 与 `'moved-alias'` 永不输出 `.psb-page-heading`。
   - `'page'` / `'detail'` 按 `page.pageHeading ?? 'auto'` 判定：`'auto'` 在首块正常就绪且声明 `header.suppressesPageHeading === true`（或配了 `headerPreset` 且 `headerTitle` 非空）时自动抑制 `.psb-page-heading`。
3. **静态接缝与三段式滚动转场**：
   - `<section>` 按 `surface` 输出 `data-tone`、`data-spacing`、`data-width`、`data-seam`（7 模式）与 `data-scroll-transition`（`none` + 4 款轻量 + 9 款重型电影级共 14 预设）。
   - 运行时脚本作为外置 `.mjs`（仅页面实际启用非 `'none'` 转场时输出）执行「底部停靠 → `0→1` CSSOM 遮罩揭幕 → `100%` 卸妆归零（移除全部临时裁剪/滤镜/变换/粘性）」三段式流程，并强制全局 `overflow-x: clip`、`100dvh`、`@media (prefers-reduced-motion: reduce)` 归零延迟直切静态、移动端压浅弧高及重遮罩轻量化保底，全程保持零 `'unsafe-inline'` 严格 CSP。

### 17.5 增补：官方脚本通道、按需运行时厂商资源与双色缩略图（ADR-0099 / D-297～D-299）

本小节由 [ADR-0099](../adr/0099-official-block-scripts-and-workbench-preview.md)（`D-297`～`D-299`）授权，保持对既有 v3 与 v4 清单及 62 条冻结诊断码完全向下兼容：

1. **按需运行时厂商声明 `VariantSchema.runtimeAssets`**：
   - `VariantSchema`（及 `ProjectVariantSchema`）新增可选字段 `runtimeAssets?: ('three')[]`；元素必须属于受控枚举集合且不得重复（重复项由 Schema 与 `validateBlockManifestStructure` 拒绝）。
   - `BlockResourceView` 新增可选字段 `runtimeAssets?: readonly ('three')[]`，由 `blockResourceView()` 与 `projectBlockResourceView()` 原样透传。
2. **双色缩略图声明 `BlockManifestSchema.preview`**：
   - `BlockManifestSchema.preview`（及 `ProjectBlockManifestSchema.preview`）新增可选字段 `thumbnailDark?: string` 与 `thumbnailLight?: string`，保留原有 `thumbnail?: string` 与 `sourceViewport?: string` 向下兼容。
   - 推荐相对块版本目录放置 `thumb-dark.webp` 与 `thumb-light.webp`（宽 480px），供 Studio 工作台卡片按当前深浅主题按需读取。
3. **官方受审脚本通道（`host-reviewed`）**：
   - 仅当官方板块通过宿主注入的 `productionStyleFamilyRoots` 加载、所属族与块 `provenance.status` 均为 `'approved'`、且变体声明的 `files.script` 通过字节与 SHA-256 校验时，宿主加载器为其装配 `enhancement: { source, sha256, admission: 'host-reviewed', motion: Boolean(variant.layoutBehavior?.viewportEffects) }`；不对官方受审脚本套用站点私有块的 `project-guarded` AST 检查器。
   - 位于项目根 `templates/style-families/` 且未经 `productionStyleFamilyRoots` 管控的目录不得自动获得 `host-reviewed` 准入。
   - 运行时仍由 `createEnhancementController` 管理，严格遵守 `script-src 'self'`（零 `'unsafe-inline'`），官方脚本一律通过 CSSOM 或属性驱动样式，抛错时自动恢复完整静态 SSR DOM。
4. **按需离线 Three.js 注入**：
   - 离线厂商文件由宿主经 `runtimeVendorRoots` / `runtimeVendors` 注入（仓库默认存放于 `apps/site-runtime/runtime-vendors/three/three.min.js` 及 `LICENSE.txt`），`packages/*` 绝不直接 import `apps/*`。
   - `renderBlockPage` 检查页面内所有 `state === 'ready'` 板块：若存在任一块声明 `runtimeAssets` 含 `'three'`，则在同页输出唯一一份 `assets/<sha256>.js`，并在 `<script type="module" src="...boot.mjs">` **之前** 输出 `<script defer src="..."></script>`；若页面无此类就绪板块，则输出 **0 字节** 厂商脚本且不追加任何 `<script>` 标签。
   - 厂商字节缺失或 SHA-256 不匹配时：`production` 模式按既有 `block.incompatible`（`reason: 'resource-missing'`）失败关闭，`review` 模式仅对该块降级为中性失效态。
5. **全站按钮套件扩展**：`SITE_BUTTON_KIT_IDS` 由 8 套扩展至 40 套，统一覆盖深浅双主题与交互焦点反馈。

### 17.6 增补：多变体说明、逐变体缩略图元数据与目录去重（ADR-0100 / D-301）

本小节由 [ADR-0100](../adr/0100-block-variant-metadata-and-preview.md)（`D-301`）授权，保持对既有单变体清单及 62 条冻结诊断码完全向下兼容：

1. **变体级说明与预览元数据（`VariantSchema` / `ProjectVariantSchema`）**：
   - 变体对象新增可选 `description?: Localized`（`zNonEmptyLocalized.optional()`）与可选 `preview?: BlockPreview`（`{ thumbnail?, thumbnailDark?, thumbnailLight?, sourceViewport? }.strict().optional()`），不改变 `@psb/templates` 既有对外值导出快照。
2. **预览路径安全与大小写碰撞校验**：
   - `validateBlockManifestStructure` 将 `manifest.preview`、全部 `variants[].preview` 与 `variants[].files` 中的相对路径统一纳入大小写碰撞检查（违规报 `field: 'preview'`、`reason: 'case-collision'`），同时允许变体间或与根级 `files` 在字节与 SHA-256 一致时复用同一相对路径。
   - `validatePreviewResources` 对 `manifest.preview` 与全部 `variants[].preview` 的缩略图路径执行相对路径校验（`invalid-path`），并对磁盘已存在文件核验普通文件与路径边界（`not-file` / `escape`）。
3. **生产目录逐变体校验与按块去重（`loadProductionFamilyCatalog`）**：
   - 先按 `${blockId}@${version}@${variantId}` 对官方组合引用的每个变体及参数模型逐一加载校验，再按 `${blockId}@${version}` 对目录列表 `blocks[]` 去重，确保同一板块多变体只在板块库呈现一张卡片并通过变体选择器切换。
