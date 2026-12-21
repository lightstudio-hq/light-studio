---
title: 规格索引
summary: 准备物 G-01～G-12 的索引、依赖顺序、字段归属与已关闭的待确认项
status: living
updated: 2026-12-21
sources:
  - docs/ARCHITECTURE.md
  - docs/specs/data-model.md
  - docs/specs/project-layout.md
  - docs/specs/build-output.md
  - docs/specs/diagnostics.md
  - docs/specs/checks.md
  - docs/specs/template-contract.md
---

# 规格索引

## 1. 读法

**首发使用方式**：按 [ADR-0082 / D-233](../adr/0082-w16-first-release-entry-and-compat-retirement.md)。安装版直接创建独立站点；源码是工具，不是站点；两个入口只生成一种现行项目。站点 Skill 随站点目录，命令实现由工具提供。产品锁与历史仍以对应冻结契约为准。

**W16 首发读法**：项目的唯一现行架构和「新建直接写 v2」依 [ADR-0081 / D-232](../adr/0081-w16-first-release-single-project-format.md)。它仅取代冻结规格中仍以 v1 为新建默认以及「旧版兼容期限未定就阻断发布」的约定，详见 ADR；旧数据保护、项目锁、素材准入与其他冻结字段仍按各自规格。工程进度只见 [路线图](../ROADMAP.md)。

三件事按顺序：先看本文第 3 节的依赖图，确认你要改的东西有没有下游；再看第 4 节确认**这件事归谁定义**；最后才打开那份文件。

**改之前先问一句：这件事是不是已经在别处定义过了？** 本仓已经出现过两次「两份文档都自称权威」（`content/features/` 的存废、`site-manifest.json` 放根还是放语言目录），两次都是靠事后对账才发现的。

## 2. 状态

| 编号 | 文件 | 状态 | 行数 | 冻结与否 |
| --- | --- | --- | --- | --- |
| G-01 | [data-model.md](data-model.md) | **冻结** | 575 | 已冻结（2026-10-18；后续增补见 ADR-0061 / 0093 / 0095 / 0098 / 0102 / 0104 / 0117） |
| G-02 | [project-layout.md](project-layout.md) | **冻结** | 300 | 已冻结（2026-10-18；后续增补与对账见 ADR-0061 / 0093 / 0097 / 0119） |
| G-08 | [build-output.md](build-output.md) | **冻结** | 441 | 已冻结（2026-10-18；后续增补见 ADR-0061 / 0096 / 0097） |
| G-03 | [diagnostics.md](diagnostics.md) | **冻结** | 414 | 12 段 / 62 个 code；已冻结（2026-10-18，ADR-0002；后续增补与对账由 ADR-0017 / 0062 / 0067 / 0069 / 0079 / 0093 / 0096 / 0119 登记） |
| G-04 | [checks.md](checks.md) | **冻结** | 298 | 12 条规则 + W16 板块/迁移覆盖；已冻结（2026-10-18，ADR-0002；对账见 ADR-0119） |
| G-05 | [template-contract.md](template-contract.md) | **冻结** | 527 | 10 条待确认全部关闭；已冻结（2026-10-18，ADR-0002；§16–§17 为 W16/v4 增补，退役说明见 ADR-0101 / 0119） |
| G-06 | [skill-commands.md](skill-commands.md) | **冻结** | 521 | 12 个顶级命令（18 创作与导出 + `session` 组 + `deploy-check`/`mcp`/`proto`）；S-Q 7 条已关闭（ADR-0003 / 0005 / 0037 / 0119） |
| G-07 | [`docs/architecture/packages.md`](../architecture/packages.md) | **冻结** | 578 | 13 包；P-Q 7 条已关闭（ADR-0004） |
| G-09 | [`docs/dev/testing.md`](../dev/testing.md) | **冻结** | 365 | 分层 / 三样本 / 10 条 e2e；TS-Q 10 条已关闭 |
| G-10 | [`docs/dev/toolchain.md`](../dev/toolchain.md) | **冻结** | 313 | 工具链版本与依赖白名单已冻结（Round 14；D-028 定 TS 6.0.3） |
| G-11 | [`CONTRIBUTING.md`](../../CONTRIBUTING.md) 等 | `living` | — | 已写（2026-10-18，Round 13；随治理记录演进） |
| G-12 | [performance.md](performance.md) | **冻结** | 116 | 四个预算（导入 90s / 派生 2s / 内存 1GB / 首屏 1.5s）+ 测量口径；已冻结（2026-10-18，ADR-0014）。测量脚本 `pnpm perf:measure` 与首条基线见 `docs/records/2026-10-18-perf-baseline.md`（ADR-0020） |

**十一项冻结准备物的含义**：12 项里已有 11 项冻结——G-01～G-09、G-10（工具链，Round 14）与 G-12（性能预算，Round 18）；只有 G-11（治理）是 `living`。正文与附录里的「待确认」已全部有结论，之后任何改动都要开 ADR（见 `docs/adr/`）。G-06 / G-07 / G-09 三份后补规格的 24 条待确认项也已全部裁决并写进正文，同日转为 `frozen`。

## 3. 依赖图

箭头方向 = 「上游一改，下游就得跟着改」。

```
G-01 数据模型
 ├─→ G-02 目录契约          实体决定文件怎么落
 │    └─→ G-08 产物契约     目录决定产物从哪读
 ├─→ G-05 模板契约          模块类型来自 M05
 └─→ G-04 检查规则          不变量 I-01～I-12 就是规则的判定依据

G-03 诊断 code 表 ←→ G-04 检查规则    规则只能引 code，不许自己写句子
G-02 + G-03 → G-06 Skill 命令         命令的退出码要能对上 code
G-01 + G-08 → G-12 性能预算           什么算「一次完整构建」
G-07 包接口 ← G-01/G-02/G-08          签名是这三份的投影，不是独立设计
G-06 + G-07 → G-09 测试策略          契约的交叉点就是契约测试与 e2e 的出处
```

**由此得出一条排期结论**：G-01 不冻结，G-02 改了也白改；G-02 不冻结，G-08 的路径逻辑要重写。这也是 §14 把它们全放在批 1 的原因。

## 4. 字段归属（唯一权威）

| 这件事 | 只看这份 | 其他文件里应该是 |
| --- | --- | --- |
| 实体有哪些、字段叫什么、什么算合法 | `data-model.md` | 只写「字段见 data-model §x」，不抄字段表 |
| `project.json` 里放什么、文件叫什么、放哪个目录 | `project-layout.md` | 不重述目录树以外的字段 |
| `dist/` 内部结构、manifest 字段、指纹怎么算 | `build-output.md` | 不重复定义指纹 |
| 决策编号（D-0xx）、硬约束（C-0x）、轮次 | `docs/ARCHITECTURE.md` | 只用编号引用，不改写理由 |
| 诊断 code 与 severity | `diagnostics.md`（G-03） | 规则里只引 code |
| 什么级别跑什么检查、拦不拦、何时过期 | `checks.md`（G-04） | 只写「按 G-04 R-16 阻塞」，不重述语义 |
| 模板能声明什么、不能做什么 | `template-contract.md`（G-05） | 不重述插槽封闭集与兼容性三条 |
| 命令叫什么、参数与退出码 | `skill-commands.md`（G-06） | 只说「按 G-06 命令表」，不自造参数 |
| 哪个包导出什么、谁依赖谁 | `docs/architecture/packages.md`（G-07） | 只引用包名与入口，不重抄导出清单 |
| 哪一层测什么、样本长什么样 | `docs/dev/testing.md`（G-09） | 只写「见 G-09 分层」，不自造样本 |
| 导入 / 派生 / 内存 / 首屏的性能上限与测量口径 | `performance.md`（G-12） | 只引用编号与上限，不另立数字、不自己放宽 |

**重述即分叉**：同一个字段在两处各写一遍，早晚会一处改一处不改。这是本仓已经踩过的坑。

## 5. 待确认项的分流

十份规格共 **68 条**待确认，**全部关闭**：首批三份 24 条见 §5.1–5.3；G-03/G-04/G-05 的 20 条见 §5.4–5.5；G-06/G-07/G-09 的 24 条见 §5.6。G-12（性能预算）没有「待确认」项——四个数字由站长直接拍板（`ADR-0014`）。

### 5.1 已关闭（被 ARCHITECTURE 决策接管）

| 编号 | 结论 | 依据 |
| --- | --- | --- |
| L-Q01 | `content/features/` 首版不建 | §7.2 已回改 |
| L-Q02 | `assets/originals/` 不进 Git | D-031 |
| B-Q01 | 页面落盘 `<slug>/index.html` | D-030 |
| B-Q09 | `build-index.json` 不入 Git | D-029 |

### 5.2 采纳草案建议（技术默认，无需产品点头）

| 编号 | 采纳值 | 理由 |
| --- | --- | --- |
| Q-02 | 字符计数按**字素簇** | 用户感知的「字数」与存储长度不是一回事；单点封装，换口径只改一处 |
| Q-03 | 文字栏**按 key 判重、按 label 展示** | label 可改名，key 不可 |
| Q-04 | `sceneNotes` 键用 **assetId** | 组内序号会在成员移出后错位 |
| Q-05 | 同一照片**不允许**出现两个 single Work | 唯一约束交给校验器，不给「看起来都能用」的模糊地带 |
| Q-06 | 合集排序**只用同级 order** | 跨层权重会让移动操作产生大批重排 |
| L-Q03 | 原件不允许符号链接到项目外 | 搬迁必缺件；Win 上还要开发者模式 |
| L-Q04 | 同图不同扩展名按字节算两份 | 指纹是字节级；UI 提示「疑似同图转码」 |
| L-Q06 | 陈旧锁不设自动阈值 | 只显示时间与 pid，让人判断 |
| L-Q07 | 产物默认双格式 `webp + avif`（历史初版仅 `webp`；现行按 `build-output.md` §7 与 `ADR-0119` 对账），原件保原格式 | 浏览器兼容性与压缩率由产物层解决 |
| L-Q08 | 允许网络盘但强警告 | Git 的 `index.lock` 在 SMB 上不可靠 |
| B-Q04 | 首版**输出** `sitemap.xml` / `robots.txt` | 撤下页要能 `noindex`，没这两个文件这条保证不成立 |
| B-Q06 | 首版就输出 `hreflang` | D-018 已有多产物，交叉引用靠 id，成本极低 |
| B-Q07 | `toolVersion` = semver + `+g<sha>` | 本地未发布构建没有 semver |
| B-Q08 | 预览每次全量重建 | 增量预览会让「预览与发布同构」出现裂缝 |

### 5.3 产品拍板（2026-10-18 已全部关闭）

| 编号 | 结论 | 决策 |
| --- | --- | --- |
| Q-01 | 正文多语言结构留、首版只填源语言 | D-032 |
| B-Q02 | 图片 4 档，`maxWidth` = 2560 | D-033 |
| B-Q03 | 默认不生成 `legacyJpeg` | D-033 |
| B-Q05 | 旧地址页保留最近 2 次发布 | D-034 |
| L-Q05 | 草稿保留做成设置项（14 / 30 / 不自动清理，默认 14 天） | D-035 |

**结论**：前一批三份草案的 24 条待确认**全部有归属**。它们的下一步是把结论回写进正文后打冻结标记，冻结之后要改就得开 ADR。

### 5.4 新增三份（G-03 / G-04 / G-05）的 20 条

13 条按建议值定（正文已写定、ADR-0001 记录其中影响架构的四条）；另 7 条站长拍板，见 §5.5 与 ADR-0002。**20 条全部关闭。**

| 编号 | 是什么 | 建议值 | 状态 |
| --- | --- | --- | --- |
| T-Q01 | 首版是否允许模板带 `renderer.mjs` | **允许，但进沙箱**（能力白名单 / 5s 超时 / 逃逸检测） | ADR-0002 已定 |
| T-Q02 | 用户模板与内置同名时覆盖还是并存 | 覆盖（用户优先） | 已定 |
| T-Q03 | 模板可带自定义字体（≤2MB、woff2、≤3 个） | 可以 | 已定 |
| T-Q04 | 允许令牌白名单外的私有变量吗 | 允许 `--tpl-` 前缀，不得用作颜色 | 已定 |
| T-Q05 | 换版式不兼容时是否提供「降级为纯文本」 | **不提供**，拒绝并列出受影响页面 | ADR-0002 已定 |
| T-Q06 | 公开站断点白名单取哪些值 | 480 / 767 / 1120 / 1600 | 已定 |
| T-Q07 | 是否允许每页覆盖版式（`Page.layoutId`） | 首版不做 | 已定 |
| T-Q08 | 是否需要 `site.templateOptions` | 首版不做 | 已定 |
| T-Q09 | 「未映射模块」是否硬阻塞发布 | **硬阻塞**（宁可发布失败，不带残缺上线） | ADR-0002 已定 |
| T-Q10 | `templates` 指纹范围 | `template.json` + `styles/*` + 字体 | 已定 |
| C-Q01 | 一图组照曾公开过时，发布级如何升级 | 保存级 warning；发布级升级为阻塞 + `reason: 'previously-published'` | ADR-0002 已定 |
| C-Q02 | 原图字节不在四 scope 内，怎么补 | **新增第五个 scope `assets`** | ADR-0002 已定 |
| C-Q03 | 导航项在某语言下没有地址，要不要 code | 新增 `page.nav_missing_translation`（warning） | ADR-0002 已定 |
| C-Q04 | CHK-06 是否每次哈希原图 | 保存级粗筛、发布级对进产物的原图全量哈希 | ADR-0002 已定 |
| C-Q05 | 升级程序后满屏「结论已过期」的观感 | 保留一律 stale，但 UI 区分「过期」与「失败」 | ADR-0002 已定 |
| D-Q01 | severity 第三级拼 `warning` 还是 `warn` | `warning`（ADR-0001） | 已定 |
| D-Q02 | code 的段要不要大写 | 全小写 | 已定 |
| D-Q03 | `params` 是否允许 `string[]` | 允许（ADR-0001） | 已定 |
| D-Q04 | `work.title_too_long` 一个 code 覆盖四类实体还是拆四个 | 一个 code + `entityKind` | 已定 |
| D-Q05 | 地址保留字清单写死还是可配 | v1 写死 12 个，增补开 ADR | 已定 |

### 5.5 拍板记录（2026-10-18 全部关闭）

站长按 T-Q01 → C-Q02 → C-Q01 → C-Q03 → C-Q04 → C-Q05 → T-Q05 的顺序逐条拍板，结论见 [ADR-0002](../adr/0002-release-blocking-scope-assets-and-template-sandbox.md)。

三份文件已据此从 `status: living` 转 `frozen`，正文里的「待确认」小节改为「已关闭的待决项」。此后再改任何一条，必须开新 ADR，不能就地改。

### 5.6 后补三份（G-06 / G-07 / G-09）的 24 条

| 组 | 数量 | 结论要点 | 落点 |
| --- | --- | --- | --- |
| S-Q（命令） | 7 | `.lock` 允许三个可选字段；资产导入并入 `init --assets`；命令面 = 5 业务 + `session` 组、「只做三个命令」按阶段 1 读；`--no-commit` 默认关闭；`check` 不取锁；`session end` 不加 `--confirm`；`verify` 是别名不参与目录比对 | `skill-commands.md` §10、ADR-0003、ADR-0005 |
| P-Q（包） | 7 | 13 包；`site-runtime` / `templates` 按 `packages/*` 收窄；`checks` = 无 I/O 判定器、`validation` = 带 I/O 编排；`sha256File` 归 `media`；`address` 并入 `core-schema`；`ui-kit` 只吃自有 `DiagnosisView`；命令面以 G-06 为准 | `packages.md` §9、ADR-0004 |
| TS-Q（测试） | 10 | 夹具进 Git；坏样本一项目一故障；首版不做像素回归；只读用注入 `EPERM`；PR 冒烟在 Windows runner；`pnpm check` ≤180s 暂不拆；`T-Q` 全改 `TS-Q`；沙箱三件进首版必测；夜间红灯次日处理；契约副本从 md 解析生成 | `testing.md` §13 |

**三组里有两条改变了架构，不只是在答疑**：`.lock` 的 `mode` 字段（ADR-0003）让 Studio 能区分「AI 正在改」与「上次崩溃」；`i18n` 恢复为第 13 包（ADR-0004）修掉了「六份冻结规格引用一个不存在的包」这个洞。其余 22 条是把默认值写成结论。
### 5.7 W16 增补状态（2026-10-31，ADR-0061）

`ADR-0061` 已授权八份冻结规格追加 W16 增补节；原 v1 正文仍是旧项目的兼容读取权威，W16 的 v2/v3 语义只看各文件新增的 `W16 增补` 小节，不在本索引复制字段表。

| 主题 | 唯一权威 | W16 落点 |
| --- | --- | --- |
| `StyleFamily`、`BlockDefinition`、`BlockInstance`、`PageComposition`、v1/v2 兼容读 | `data-model.md` | §11 |
| `compositions/`、`migrations/`、legacy `templates/` 与锁/事务边界 | `project-layout.md` | §15 |
| v3 板块资源、变体、参数、CSS/字体/脚本准入 | `template-contract.md` | §16 |
| 诊断形状与新 code 注册闸门 | `diagnostics.md` | §12 |
| 保存/关系/源码/发布/迁移检查时机 | `checks.md` | §11 |
| 产物 v2 的 family/block 依赖闭包与按页资源 | `build-output.md` | §15 |
| CLI/Skill 与 Studio 共用页面/组合数据面 | `skill-commands.md` | §12 |
| 101 板块、字体、脚本和按页资源的测量维度 | `performance.md` | §8 |

S0 不新增业务 code、运行时依赖、命令入口或实现状态；任何实现前置 code、依赖和阈值仍须按 ADR 与对应冻结文件的注册门禁落地。W16 的字段归属不改变第 4 节，包边界仍以 `docs/architecture/packages.md` 为准。

## 6. 决策记录

跨文件的决策写在 `docs/adr/`，按编号追加、只可 supersede 不可改写：

| 编号 | 标题 | 影响面 |
| --- | --- | --- |
| [ADR-0001](../adr/0001-diagnostic-code-set-and-template-segment.md) | 诊断 code 集合与 `template` 段 | code 30 → 45、段 9 → 10、CHK-10 吸收模板检查、§11.5 类型修订 |
| [ADR-0002](../adr/0002-release-blocking-scope-assets-and-template-sandbox.md) | 冻结前七条拍板：发布阻塞语义、第五个 scope、模板脚本沙箱 | code 45 → 46、scope 4 → 5、CHK-06 双档哈希、CHK-12 五 scope、三份规格转 frozen |
| [ADR-0003](../adr/0003-lock-record-optional-fields.md) | `.lock` 追加三个可选字段（`mode` / `sessionId` / `task`） | 解锁界面有了判据；向后兼容旧锁 |
| [ADR-0004](../adr/0004-restore-i18n-package.md) | 恢复 `i18n` 包，包数定为 13 | §7 仓库树重写、D-040、`packages.md` §1 |
| [ADR-0005](../adr/0005-command-surface-and-asset-import.md) | 命令面 = 5 条业务命令 + `session`；资产导入归 `psb init --assets` | G-06 命令表、退出码表、D-041 |
| [ADR-0006](../adr/0006-template-text-vs-i18n-package.md) | 模板文案与 `i18n` 包的关系：澄清声明式文案键、不新增依赖边 | `template-contract.md` §9 括注；`packages.md` §3 边数不变 |
| [ADR-0007](../adr/0007-frozen-docs-stage-gate-status.md) | 冻结件上的阶段性验收允许「状态槽」 | `toolchain.md` §14 的验收打勾方式；D-043 |
| [ADR-0008](../adr/0008-project-io-capability-injection.md) | `project-io` 的外部能力改为注入（`scopeDigest` / `withProjectLock` 多传实参） | D-044；`packages.md` §5.2 两处签名 |
| [ADR-0009](../adr/0009-stage-1-integration-decisions.md) | 六工作树汇流的 14 条裁定 | D-045～D-058；`build-output.md` §7、`packages.md` §3 与 §5.10、`template-contract.md` §9、`diagnostics.md` §4.2 五处正文 |
| [ADR-0010](../adr/0010-reserved-address-home-and-lock.md) | 地址保留字以契约为唯一来源、落点收进 `core-schema`、不许自定义 | D-059；新增 `core-schema/src/address-reserved.ts`；删 `CheckInput.reservedAddresses` |
| [ADR-0011](../adr/0011-dev-time-source-resolution.md) | 开发期解析只用 `@psb/source` 一条条件（tsc / vitest / eslint / 门禁五处接线） | D-060；13 包 `exports`、根 `tsconfig.json`、`vitest.config.ts`、`tsconfig.lint.json`、`.dependency-cruiser.js` |
| [ADR-0012](../adr/0012-frozen-body-sync-p1.md) | 冻结正文与已拍决定对齐八处（`Result` 移出 G1、`checkAddressFormat` 改 `boolean`、`LockInfo` 改 re-export、`Conclusion` 不再重述等） | D-061；`packages.md` §2 与 §5.1/§5.2、`testing.md` §3.3、`checks.md` §4、`ARCHITECTURE.md` §11.5 |
| [ADR-0013](../adr/0013-postcss-in-whitelist.md) | 模板 CSS 静态扫描需要 `postcss@8.5.30`：补进内核依赖白名单（只 `templates`、只 parse） | D-062；`toolchain.md` §4.2；`templates` 的 `dependencies` |
| [ADR-0014](../adr/0014-performance-budget-freeze.md) | 冻结 G-12 性能预算：导入 50 张 ≤90s、单图派生 ≤2s、内存峰值 ≤1GB、预览首屏 ≤1.5s | D-063；新增 `performance.md`；`template-contract.md` §11-12 的「性能预算」终于有落点 |
| [ADR-0015](../adr/0015-templates-contract-closure.md) | P2 `templates` 收口：内置预设根由 app 装配注入、`templates` 直接依赖 zod@4.6.7、warning 级发现不走 `Result` 走 `scanStyles` | D-064～D-066；`packages.md` §5.5 与 §10 的 P-Q01、`toolchain.md` §4.2 |
| [ADR-0016](../adr/0016-render-chain-contract-closure.md) | P3 渲染链收口：五类指纹、`basePath` 字段化、撤下/旧地址来源、十一个共享形状归 `core-schema`、两包依赖边、`site-runtime` 的 React 例外、两阶段构建 | D-067～D-073；`build-output.md` §2/§3/§4/§5/§8/§9、`data-model.md` §6、`template-contract.md` §9、`packages.md` §3/§5.8/§5.9、`toolchain.md` §4.2、`.dependency-cruiser.js` |
| [ADR-0017](../adr/0017-render-chain-integration.md) | P3 汇流 24 条裁定：`compose` 不接模板束、`SlotAssignment` 归 `site-runtime`、四个新诊断 code、沙箱定 `node:vm`、目录计数、导航投影、`toolVersion` 注入、文案条数由契约表推导 | D-074～D-083；`diagnostics.md` §6、`template-contract.md` §8/§12、`packages.md` §5.8/§5.9、`build-output.md` §9、`data-model.md` §6.3 |
| [ADR-0018](../adr/0018-renderer-data-surface.md) | 渲染器数据面定为 ComposedPage 全量 JSON（深拷贝、只读，字段随 ComposedPage 走） | D-084；`template-contract.md` §12、`packages.md` §5.9 |
| [ADR-0019](../adr/0019-skill-cli-integration.md) | P4 汇流 24 条裁定：首页豁免 CHK-01、`skill-cli` 零第三方依赖、公开面自有类型、结论装配归 `skill-cli`、规则时机进 `checks`、`inputs` 口径、产物事实由读盘层注入、`force-unlock` 回显、frontmatter 归 `project-io` + `yaml`、`assetFiles` 阶段 1 不接、未声明语言走诊断、`bin` 排阶段 2、`build-index.json` 字段、`locked` 载荷可空、产物派生图路径规范化 | D-085～D-099；`skill-commands.md` §3.4 / §4.2 / §4.3 / §6、`packages.md` §5.2 / §5.6 / §5.7 / §5.9 / §5.12、`checks.md` §4、`build-output.md` §2、`toolchain.md` §4.2 |
| [ADR-0020](../adr/0020-stage-1-closeout-fixtures-and-perf.md) | 阶段 1 收尾轮：`typical` 源语言记 `zh-CN`、`broken/*` 六个样本（`sha-mismatch` 因无哈希通道 `it.skip`、`readonly-acl` 留人工）、G-12 测量脚本 `pnpm perf:measure` 与首条基线（B-03 137.3MB，B-01/B-02/B-04 记 `not-measurable`）、三样本验收入口 `pnpm fixtures:verify`、夹具直接进 Git | D-100；`testing.md` §4.1 / §4.2 / §4.6、`performance.md` §3；新增 `docs/records/2026-10-18-perf-baseline.md` |
| [ADR-0021](../adr/0021-studio-wave-one-integration.md) | 阶段 2 第一波汇流：`apps/studio` 依赖四内核包、`/api/state` 加 `works`/`pages` 只读列表、dev 反代归 Vite 并补 `x-psb-token`、SSE 用请求头、ConfirmDialog 开态 SSR 为空不修、诊断跳转回退、测试助手不进导出、新增 `.studio/`、`revision` 只在内存、构建进度三帧 | D-101～D-110；`project-layout.md` §2、`studio-http.md` §1/§3、`init` 的 `.gitignore`、`apps/studio` 的依赖与 `vite.config.mjs` |
| [ADR-0022](../adr/0022-studio-wave-two-integration.md) | 阶段 2 第二波汇流：作品详情/保存结果以契约为准（`{ id, frontmatter, body }`，成功回执不带 `path`）、`.tsx` 测试纳入门禁、Studio 允许依赖 `@psb/media`、`--project` 按 `INIT_CWD` 解析并做启动预检、坏文件容错与 `.avif` 与 zh 文案三处延期 | D-113～D-119；`studio-http.md` §1/§3、`vitest.config.ts`、根与 `apps/studio` 的 `tsconfig.json`、`apps/studio` 依赖 |endererData()（P4 实施） |
