# 摄影建站工具 · 项目架构设计（Living Doc）

> 状态：准备中（未建仓）｜ 最后更新：2026-12-19 ｜ 已记录轮次：Round 0–117 ｜ 下一步见 [`docs/ROADMAP.md`](ROADMAP.md)（进度权威）
>
> **维护规则**：本文件记设计与决策，**不记进度**（进度在 `docs/ROADMAP.md`）。每轮讨论在第 13 节追加一节记录；已拍板决策只可新增，或新增一行标注「取代 D-0xx」，**不改写历史行**。
>每轮讨论在第 13 节追加一节记录；已拍板决策只可新增，或新增一行标注「取代 D-0xx」，**不改写历史行**。
>
> **权威边界**：产品范围、功能规则、异常与验收以 PRD v0.32 及其模块规格为准；本文件只记工程决策与架构约定，不复制产品规则。两者冲突时以 PRD 为准，并回写本文件。
>
> **后续拆分**：本文件进入正式实现阶段后拆为 `docs/architecture/*` 多篇，本文件转为该目录索引。

## 0. 本文件怎么用

| 你要做的事 | 改哪一节 |
| --- | --- |
| 新增一个已经拍板的决定 | 第 2 节追加一行 `D-0xx` |
| 推翻一个已定决策 | **不删旧行**，新增一行并写「取代 D-0xx」，在第 13 节记一轮 |
| 记录本轮讨论了什么 | 第 13 节追加 `Round N` |
| 把待定项定了 | 从第 9 节移入第 2 节 |
| 查建仓前还差什么 | 第 14 节「准备清单 G-01～G-12」 |
| **查现在做到哪、下一步做什么** | **docs/ROADMAP.md（进度唯一权威，不在本文件维护）** |
| 查某个做法是哪来的、为什么没抄 | 第 12 节「同行参考台账」 |
| 定义代码怎么跑起来（进程/并发/失败） | 第 11 节 |

## 1. 项目与来源

**一句话**：给已经有照片的学生摄影师与摄影爱好者，在 Windows 本地完成「初始化 → 整理照片 → 配置页面 → 保存与检查 → 交给访客网站」的工具；用户自己的编码智能体通过配套 Skill 在项目目录里做源码级定制。

**四件套**（源自 PRD §2）：模板运行时（渲染访客网站）、本地 Studio（编辑与检查）、配套 Skill（把意图映射到命令与验证）、项目文件与历史（Git 是唯一正式历史）。

**三仓关系**：

| 仓库 | 角色 | 与本项目的关系 |
| --- | --- | --- |
| `E:\project\code\lnsylight` | 真实校园摄影站（master，端口 3000） | 经验来源与首个真实用户；**不是本产品的运行时** |
| `E:\project\code\lnsylight-planning` | 规格、原型、证据的规划仓 | 上游事实源；规格后续迁入本仓 `docs/specs/`（D-008 待定） |
| `E:\project\code\photography-site-builder` | 本产品 | 全新单仓 monorepo |

**权威资料路径**（均在规划仓内，迁移后更新）：

| 资料 | 路径 |
| --- | --- |
| PRD v0.32（权威主 PRD） | `lnsylight-planning\docs\plans\2026-10-07-摄影建站工具PRD初稿.md` |
| 模块详细规格 | `lnsylight-planning\docs\product\photography-site-builder\MODULES.md` |
| 需求追溯 | `lnsylight-planning\docs\product\photography-site-builder\TRACEABILITY.md` |
| 历史与待确认项 | `lnsylight-planning\docs\product\photography-site-builder\HISTORY-AND-OPEN-QUESTIONS.md` |
| v05 可点击原型 | `lnsylight-planning\prototypes\photography-site-builder\` |
| 竞品分析（3 份） | `lnsylight-planning\docs\competitor-analysis\` |

## 2. 已拍板决策

| 编号 | 决策 | 状态 | 理由 | 可否回退 |
| --- | --- | --- | --- | --- |
| D-001 | 仓库路径 `E:\project\code\photography-site-builder` | 已定 2026-10-18 | 与 `lnsylight` / `lnsylight-desktop` / `lnsylight-mobile` / `lnsylight-planning` 平级；纯 ASCII 无空格；与 33 个竞品克隆（`Photography website product\competitor-clones`，路径含空格）隔离 | 低（改路径成本仅一次性） |
| D-002 | 单仓 monorepo + pnpm workspace + 包边界门禁 | 已定 2026-10-18 | 内容 schema、地址规则、校验规则、设计令牌必须被 Studio / 运行时 / Skill **同时**消费；拆仓最典型故障是 schema 漂移，且故障发生在用户机器上最难救。PRD 的三向分层是**进程与职责边界，不是仓库边界** | 中（拆仓需要重排发布） |
| D-003 | 先做「无头内核 + localhost Web UI」，桌面壳最后包（Electron 优先） | 已定 2026-10-18 | 现有 `npm run studio`（:4317）与 v05 原型都已是这个形态，界面语言已验证；壳是唯一「后补不欠债」的一层。反过来先锁壳，会让 sharp（原生模块）、Git、子进程、安装包签名四件事同时压上来 | 低（壳是外层） |
| D-004 | 模板运行时用 Next.js App Router + static export | 已定 2026-10-18 | 团队已有 Next 16 经验；图片优化与 SSG 现成；内核纯函数化后框架可换 | 中（换框架需重写渲染适配器） |
| D-005 | **必须支持 i18n**（多语言），且是架构级约束而非 UI 层补丁 | 已定 2026-10-18 | 用户明确要求。影响面覆盖诊断文案、运行时公开站、文档与社区协作，详见第 6 节 | 不回退 |
| D-006 | 不采用 Arco Design 作为任何一层的基座 | 已定 2026-10-18 | 功能停更（大版本 2.67.0-beta.0 停在 2025-04-14，之后仅补丁）；React 19 兼容逐个 issue 补（Modal 生产环境打不开、Select 异常、`element.ref` 告警），`peerDependencies` 仍写 `react>=16` 且无官方支持声明 | 不回退 |
| D-007 | 组件库采用「行为基元 + 数据件 + 自研外观」三层分工，**不引入通用组件库作为基座** | **已定 2026-10-18（用户拍板 P-01=A）** | 见第 5 节完整评分与反例检查；扣分项已按 5.10 复核 | 中（见 5.7 触发条件） |
| D-008 | 规划仓的规格一次性迁入本仓 `docs/specs/` 并宣布唯一权威，`lnsylight-planning` 降为归档仓 | **已定 2026-10-18（用户拍板 P-03=A）** | 不迁则长期维护两份会打架的规格；用户确认「搬到产品仓，以后只维护那一份」。搬迁后须在规划仓写明「规格已移出」并停止更新 | 中（一次性搬迁窗口） |
| D-009 | 外观层最终定案前**执行同页 A/B**（Base UI 三层 vs AntD 6 封装层），用真实摩擦定案 | **已定 2026-10-18（用户拍板 P-06=A）** | 加权分已证明不可用于定案（3.50 / 3.65 / 3.50 差异小于误差）；验收清单见 5.10.6，成本 2–3 天 | 低（只做一页，不建第二套骨架） |
| D-010 | 帧排序采用「按钮 + 键盘」优先，拖拽只作增强 | **已定 2026-10-18（用户拍板 Q2=A）** | dnd-kit 经典线停在 2024-12-05、新线版本分裂且仅 3 名 contributor；工作台里「精确移到某帧」靠按钮+键盘反而更准，且天然可访问 | 低（后续可加拖拽增强） |
| D-011 | Mantine 保留为「批量维护 / 审计看板」**单路由受控例外**，不默认引入 | **已定 2026-10-18（用户拍板 Q3=A）** | 与 D-007 不冲突：例外须单路由、按需 import、不建全局主题；若与黑金令牌冲突则直接放弃，不做折中 | 低 |
| D-012 | Studio 用 **Vite + React**，自带轻量 Node 服务；不与运行时共用 Next | **已定 2026-10-18（用户拍板 P-02=A）** | 壳内只需 `http://127.0.0.1`；文件 IO / sharp / git 走同进程 API。若用 Next，打包进 Electron 要跑 Next 服务，而静态导出又拿不到服务端能力，与本地读写冲突 | 中（后续不再讨论框架） |
| D-013 | `compose` + `site-runtime` 是**库**，两个 app 只是壳；预览与出站复用同一套渲染代码 | **已定 2026-10-18（用户拍板预览架构=A）** | 结构上消灭「预览一套、出站另一套」的漂移，这是 PRD「真实预览必须区别于已生效结果」的前提 | 中 |
| D-014 | `packages/` 保持**按职责细分**（数量由 D-040 定为 **13 包**） | **已定 2026-10-18（用户拍板）** | 用户选择细分而非合并：隔离优先，接受 pnpm 编排成本。由此**包边界门禁必须自动化**，否则包一多就会退化成一个目录 | 中（需要 CI 门禁兜底） |
| D-015 | 用户项目目录 = `project.json` + `content/*.md` + `assets/` + `.drafts/` + `.git` | **已定 2026-10-18（用户拍板）** | 作品与正文仍是人类可读 markdown（Git 可 diff），`project.json` 只存「不是作品但必须存在」的三类信息：schema 版本、站点设置、地址池。见 7.2 | 中（格式升级时要能迁移） |
| D-016 | 仓库协议 **AGPL-3.0**，外部贡献者需签 CLA | **已定 2026-10-18（用户拍板）** | 用户诉求解为「防止别人拿代码闭源改一改去卖钱」。AGPL 允许自由使用与修改，但分发或提供网络服务时必须同样开源，著作权始终归作者。CLA 保留后续商业双许可的可能。代价：部分商业用户不会采用 | 低（但必须在接收第一份外部 PR 之前就位） |
| D-017 | 首版范围 = 骨架 + 垂直切片**两者都做**，按混合顺序推进 | **已定 2026-10-18（用户拍板 P-07）** | 用户原话「这两个选项直接全部包括」。落地顺序：**阶段 A** 先跑通一条端到端链路（导入一张照片 → 作品 → 预览 → 本地发布）并定型契约；**阶段 B** 再按六个工作台补齐骨架屏幕。A 的产物直接成为 B 的模板，避免「骨架先铺满、契约后返工」 | 高（覆盖面等于原型全部 41 屏） |
| D-018 | 多语言采用**每语言一份独立站点产物** | **已定 2026-10-18（用户拍板 P-04=B）** | 隔离最彻底：每份产物自带地址池快照与导航，语言之间不共享 URL 状态。代价：构建 ×N、站点设置需声明语言覆盖、必须产 `hreflang` 交叉引用；「地址池主数据」与「产物内快照」必须分清，否则改地址要改多处。衍生待决项见 P-08 | 中 |
| D-019 | 首版前不定正式产品名，包名统一用**占位作用域** | **已定 2026-10-18（用户拍板 P-05=B）** | 占位作用域只写死在一处常量（`@psb-placeholder/*`），改名时改一处 + 一次全仓替换；禁止让占位名进入用户可见文档与安装包名 | 低 |
| D-020 | 用 **changesets** 管理 13 包版本号与 CHANGELOG | **已定 2026-10-18（用户拍板）** | 13 包手写版本必然错；changesets 与 PR 流程天然吻合，社区贡献者按模板加一条 changeset 即可 | 低 |
| D-021 | 多语言**地址池按语言独立取名**，允许不同语言出现同名字段 | **已定 2026-10-18（用户拍板 P-08=A）** | 与 D-018 自洽：各语言产物自带地址池快照，新增语言不必补齐所有页面地址。实现含义：地址唯一性只在**同一语言内**校验；`hreflang` 交叉引用靠页面 id 而不是靠同名地址；切换语言的映射表由 compose 生成，不许手写。风险：跨语言同名会让用户误以为"同一个地址"，UI 需在语言切换处显式提示不同步 | 中 |
| D-022 | 文档入口 = **单一 `AGENTS.md` + 三个 ≤5 行薄适配**（CLAUDE / Cursor / Copilot）；**禁止用符号链接做适配** | **已定 2026-10-18** | 见 8.1–8.3。反例实证：Cherry Studio 的 `AGENTS.md` 是 symlink→`CLAUDE.md`（git mode 120000），在未开 Developer Mode 的 Windows 上 checkout 为 0 字节，规则静默失效。Windows 优先的项目只能用真实文件重复三行 | 低 |
| D-023 | 文档三层（`specs/` 现行 · `adr/` 判断 · `records/` 事实）+ 七条 `docs:check` 门禁进 CI | **已定 2026-10-18** | 见 8.4–8.6。不做双语配对、不做每 PR 强制 ADR——两条都是把成本压在小团队身上的仪式，最后没人写 | 中 |
| D-024 | workspace 按**「能否发布 / 是否宿主」**划分：`apps/` 不发布、`packages/` 受控入口；示例项目独立为 `examples/`（不等于 `fixtures/`）；`templates/` 是**数据不是包** | **已定 2026-10-18** | 5 个邻近开源项目（payload / keystatic / sanity / tina / directus）实证 5/5 都按“能否发 npm”划分，但目录名各叫各的（`app/` `dev/` `dev-projects/` `examples/`）——**吸收分类规则，不吸收命名**。模板一旦做成 npm 包，用户自定义模板就要 `npm install`，直接击穿“项目文件自持”的产品前提。包数超过 15 时按 `packages/<scope>/` 分组（见 P-10） | 低 |
| D-025 | 修订 D-022 / D-023 的落地细节：薄适配**用转发而非复制**（Claude 一行 `@AGENTS.md`，Cursor/Copilot 各 3 行）；`docs/ai/` **默认不建**，先 AGENTS.md + `.agents/skills/`；`docs:check` 扩到 **8 条**并用 CI `paths:` 限定触发 | **已定 2026-10-18（同日修订，取代前两条的计数与写法）** | 依据 6 个开源项目横评（next.js / supabase / calcom / biome / TanStack Query / shadcn）：无一做到 `docs/ai/*` 分层，主流是「单入口 + skills 3–5 个」；supabase 4 个 `CLAUDE.md` 均只有一行 `@AGENTS.md`；calcom 的 47 条规则索引已漂移（1 断链 + 2 未索引）证明手守索引不可行 | 低 |
| D-026 | 发版 = changesets + **fixed**（全包同号，一个版本号走天下） | **已定 2026-10-18（用户拍板 P-09=A）** | 产品是整体交付：用户拿到的是「摄影建站工具 0.x」，不是「core-schema 0.3 + studio 1.2」。independent 只在包被外部单独消费时才有价值，而全部包现在都只服务本产品。反例：directus 的 api 40 / app 18 / sdk 27 / cli 12，代价是每次升级要写四份说明。同类先例：payload 也是 fixed（root/ui/next 全 4.0.0-beta.2） | 低 |
| D-027 | 包目录**平铺** `packages/<name>`，并写死升级触发线：**超过 15 个包**或**出现第二个消费方**才按域分组 | **已定 2026-10-18（用户拍板 P-10=A）** | 12 个包平铺时一眼能读全；提前分组会多两层空目录且每次找文件多跳一次。keystatic 把 `design-system/` 放顶层是包多之后的解法，不是起点。触发线写死是为了避免「感觉有点多」这种模糊判断 | 低 |
| D-028 | 工具链 = **ESLint 10 + typescript-eslint 8（type-aware）+ Prettier 3**；TypeScript **锁 6.0.x**，不跟 7.0 | **已定 2026-10-18（用户拍板 P-11=B）** | 实测（2026-10-18，npm registry）：`typescript-eslint@8.71.2` 的 peer 是 `typescript >=4.8.4 <6.1.0`，而 `typescript` 的 latest 已是 **7.0.2**（原生 Go 编译器线），且 typescript-eslint 没有 9.x（只有 `8.71.3-alpha.10` canary）——**TS 7 + type-aware lint 目前没有官方支持**。所以锁 `typescript@6.0.3`（6.x 是 JS 实现线的收官版本），升级触发条件写成「typescript-eslint 发布 9.x 且 peer 声明支持 7」才动。其余版本：eslint 10.13.0（peer 已含 `^10.0.0`，无冲突）、prettier 3.9.10、eslint-config-prettier 10.1.8、eslint-plugin-react-hooks 7.1.1、eslint-plugin-react-refresh 0.5.7、dependency-cruiser 18.6.0（包边界门禁）、lint-staged 17.6.0 + husky 9.1.7、vitest 5.0.5。**不装** `@stylistic/eslint-plugin`：格式全交给 Prettier，两套格式化器必然互相覆盖 | 中（TS 7 升级要等上游） |
| D-029 | 产物清单**每语言一份**：`dist/<locale>/site-manifest.json` 自包含；根下只放 `dist/build-index.json` 做本机索引（不进 Git、不参与部署） | **已定 2026-10-18（评审 G-08 时采纳，取代 §11.6 早期措辞）** | D-018 要求任一语言可单独上传，清单若放根目录，单传一个语言就丢了自证；`build-index.json` 保持「本机有哪几个产物」的全局视图。早期 §11.6 写的「根下 site-manifest.json」是单语言假设的残留 | 低 |
| D-030 | 页面落盘形态 = **`<slug>/index.html`**（目录式），不是 `<slug>.html` | **已定 2026-10-18** | 无扩展名 URL 更稳，部署到任意静态托管都不需要 rewrite；清单 `pages[].path` 抽象掉差异，模板不得自己拼路径。代价：清空目录时要连带删空目录，`git status` 会多一层 | 低 |
| D-031 | `assets/originals/` **默认不进 Git**；搬迁靠导出器打包（M07-R07），缩小导出必须列出受影响记录 | **已定 2026-10-18（L-Q02）** | 「Git 是唯一正式历史」指**内容与配置**的历史，不是二进制资产的分发渠道：一张 24MP 原图 5–15MB，40 张组照就几百 MB，进 Git 会让每次改图产生无意义的历史膨胀，且克隆/备份成本失控。代价：克隆到新机器时原件必须另外带，缺件会进「缺件」状态 | 中 |
| D-032 | 正文的**「每语言各写一份」结构先留着**（`Localized<string>`），首版只填 `sourceLocale`，界面不出现语言切换 | **已定 2026-10-18（用户拍板 Q-01=A）** | 结构留着，将来真加语言不用改 schema、也不用扫全部 `works/pages` 文件；首版不填就不产生翻译负担。反例是改成纯 `string` 再迁移，那要扫全部内容文件并为每条记录写迁移逻辑——省下的一层包装不值得 | 低 |
| D-033 | 图片派生 = **4 档（≤2560）+ 默认不生成 `legacyJpeg`** | **已定 2026-10-18（用户拍板 B-Q02/B-Q03=A）** | 4 档覆盖手机到 2K 屏；legacy JPEG 会让产物体积约 ×1.5，而受众是有照片的学生摄影师、设备偏新（M01 受众），兼容收益低于带宽代价。预设可覆盖，不写死 | 低 |
| D-034 | 改过地址的**旧跳转页保留最近 2 次发布**，更早的由用户显式清理 | **已定 2026-10-18（用户拍板 B-Q05=A）** | 两次足以接住外链与搜索引擎缓存，产物不无限膨胀。注意这条与「撤下页」不是一回事：撤下要 `noindex` 而不是靠删除 | 低 |
| D-035 | `.drafts/` 保留期**做成设置项**：14 天 / 30 天 / 不自动清理，默认 14 天 | **已定 2026-10-18（用户自定义回应）** | 三个值对应三种真实场景：日常（14）、长稿期（30）、「我就是要留到我自己删」（不自动清理，启动时提示占用）。做成设置而不是写死，是因为删草稿是不可逆动作，不该由工具替用户决定节奏 | 低 |
| D-036 | 模板**允许携带 `renderer.mjs`**，但必须跑在受控沙箱里（能力白名单 / 5s 超时 / 逃逸检测）；五套内置预设仍全部纯声明式 | **已定 2026-10-18（用户拍板 T-Q01，ADR-0002）** | 模板作者不必为了一个轮播图去改产品源码；代价是本 ADR 里唯一显著增加工作量的决定——白名单、超时、逃逸检测三件都要有测试。默认路径（纯声明式）不受影响，所以不做模板的人也付不到这个成本 | 中 |
| D-037 | 构建指纹从 **4 个 scope 变 5 个**：新增 `assets`（`assets/originals/**` + `assets/public/**`），比较时用 `assets.json` 的 `(path, sha256)` + 实际 `(size, mtime)`，不符才重哈希；发布级对进产物的原图强制一次全量哈希 | **已定 2026-10-18（用户拍板 C-Q02，ADR-0002）** | 原图被外部工具原地换掉、路径与大小都不变时，四 scope 会判 `fresh` 而派生图早已过时——这是冻结文件之间的真实缺口。不逐字节重算全部原图（几十 GB）是性能约束，所以粗筛 + 发布前一次性全量 | 中 |
| D-038 | **发布阻塞变严**：未映射模块硬阻塞发布（不再「允许发布 + 留档」）；一图组照「曾经公开过」时由 warning 升级为发布级阻塞并带 `reason: previously-published`，**不新增 code** | **已定 2026-10-18（用户拍板 T-Q09 / C-Q01，ADR-0002）** | 「带残缺上线」把可修的保存期问题变成线上故障；而同一个判定给两个级别，比造第二个 code 更能保住「一个 code 一个 severity」。代价：Studio 发布前必须把「哪些页面被挡住、挡在哪」列全，否则用户只觉得按钮坏了 | 中 |
| D-039 | `.lock` 在四个必填字段（`pid` / `host` / `startedAt` / `appVersion`）之外，**允许三个可选字段** `mode`（`process`/`session`）/ `sessionId` / `task`，缺省视为 `process` | **已定 2026-10-18（用户拍板 S-Q01，ADR-0003）** | Studio 必须区分「AI 正在改」与「上次崩溃留下的锁」：只有前者该等、后者该解。不给这个语义，用户就只能看到「上次会话异常结束」，然后在 AI 仍在写的时候手动解锁——那是双写。可选字段保证旧版本写的锁仍能读 | 低 |
| D-040 | 包数由 **12 改为 13**，清单以 `docs/architecture/packages.md` §1 为唯一权威 | **已定 2026-10-18（用户拍板 P-Q02，ADR-0004）** | 13 不是「加一个」，是三处偏差一起收口：`address` 并入 `core-schema`（地址池是 schema 级约束 + 纯函数，不是领域服务）、`ui-primitives`+`ui-workbench` 合并为 `ui-kit`（同一套令牌与基元，拆开会出现两套按钮）、`checks` 从 `validation` 拆出（判定器零 I/O 才能单测）、`templates` 与 `site-runtime` 收窄为包（壳留在 `apps/`）。`i18n` 是既有包，只是没被列进那张 12 行表 | 中 |
| D-041 | 「`skill-cli` 只做三个命令」读作**阶段 1 的落地范围**，不是命令面上限；命令面 = 5 条业务命令（`init` / `check` / `build` / `publish` / `verify`）+ `session` 组 | **已定 2026-10-18（用户拍板 S-Q02/S-Q03，ADR-0005）** | 阶段 1 先做 `init` / `check` / `build` 是排期，不是产品边界；M09-R03 的只读锁与 `build-output.md` §10/§11 的发布撤回必须有 `session` 与 `publish` 才能落地。资产导入走 `init --assets <dir>`（只入 `Asset` 不建 `Work`），因为阶段 1 验收句写了「导入 3 张图」——不给入口，那句验收无法执行 | 低 |
| D-042 | **分支与合并模型**：`main` 单一主干、禁直接 push；贡献者走 PR + **squash** 合并（保 `main` 线性），站长与 AI 会话本地也走「分支 → 验证 → 合并」，不再用规划仓的 `--no-ff` 保留合并节点；`release/*` 与 `hotfix/*` 仅 Owner 可建；分支名 `<类型>/<主题>`，类型六种（`feat` / `fix` / `docs` / `refactor` / `test` / `chore`），`release` / `hotfix` 属发布流程见 `docs/dev/release.md`。**并行工作树例外（2026-10-18 补）**：本地多树汇流保留 `merge:` 提交 | **已定 2026-10-18（G-11 收口；同日补并行树例外）** | 保留合并节点在单人 + AI 会话的仓库里只增加读图成本，而 squash 让 `main` 的每个提交都等于一次「可回退的完整改动」；本条与规划仓（`cinematic-zen`，`--no-ff`）的**有意分歧**原只针对「单人 + AI 会话」：2026-10-18 起本仓也做本地多树并行，那时合并节点本身就是分工档案（哪几个树、什么顺序、冲突怎么解），squash 成一条会把这份档案抹掉，所以本地汇流保留 `merge:` 提交。对外 PR 与单树分支仍走 squash | 中 |
| D-043 | **冻结件上的阶段性验收允许「状态槽」**：清单标题下可追加带日期的验收状态行，正文一律不动；只增不改、必须带证据指针（`docs/records/`），新增冻结件要各自开 ADR、不类推 | **已定 2026-10-18（用户拍板开 ADR，ADR-0007）** | `toolchain.md` §14 写着「建仓后逐条打勾」而它自己是 `status: frozen`——按字面打勾就是改正文，按红线不改则接手的人永远看到六条待办。开一个极窄的口（一个槽位、只增不改）比「为一次验收解冻整份文件」或「只在记录里留痕」都小；代价是冻结件从「逐字节不变」变成「正文不变、状态槽只增」，审计时要多看一眼 diff 改的是哪一块 | 低 |
| D-044 | **`project-io` 的外部能力改为注入**：`scopeDigest(entries, sha256Hex)` 把哈希原语由调用方传入，`withProjectLock(root, context, fn)` 把 `appVersion` 与三个可选会话字段由调用方传入；拼接口径、锁记录形状、锁语义一律不变 | **已定 2026-10-18（用户拍板，ADR-0008）** | 冻结的 `build-output.md` §4.3 让 `scopeDigest` 自己调 `sha256Hex`，而同套契约又要求 `project-io` 里 `createHash`/`sha256File` 出现次数为 0（T8）、不得 import `media` 或自实现哈希（F9）——三条不能同时成立，且 packages.md §5.2 的注释「摘要由调用方算好传入」与函数体本来就自相矛盾。`withProjectLock` 同理：它拿不到 `appVersion`，而 G5 禁止包内读进程参数与自身 `package.json`。注入是唯一能同时保住「拼接口径唯一」「哈希实现唯一」「包边界干净」的解法；代价是 `compose` 与 apps 各多传一个实参 | 低 |
| D-045 | 派生图档位 = **固定档 + 封顶档阶梯**：`cap = min(origWidth, preset.maxWidth, 2560)`，取固定档中所有 `< cap` 的档再以 `cap` 收尾，去重升序、永不放大，每图最多 4 档 | **已定 2026-10-18（ADR-0009）** | 冻结正文只说「固定档外加原尺寸档」没给组合规则，1440 宽的图在两份实现里会产出 `[480,960,1440]` 与 `[480,960,1500]` 两种文件名，内容寻址的跨项目复用随之失效；封顶档保住「大图不被 2160 截断」，4 档上限直接等于正文已有数字 | 中 |
| D-046 | **诊断参数名以 `diagnostics.md` §6 的 code 表为准（lowerCamelCase）**；集合型参数改为「排序后逗号串 + `…Count`」；模板硬拼地址复用 `build.link_policy_mixed`，不新造 code | **已定 2026-10-18（ADR-0009）** | §7 的 `snake_case` 与 §6 里 46 条 `assetId` / `manifestPath` 自相矛盾，而 §6 是用户可见面；参数一旦铺成 snake_case，改回要动 46 条 ICU 文案。`params` 保持 `string \| number` 就不必引可辨识联合 | 中 |
| D-047 | `tokens.css` 的覆盖范围以 `template-contract.md` §7.1 的 **11 类 36 个**为准，`packages.md` §5.10 原文「12 类」改正 | **已定 2026-10-18（ADR-0009）** | 变量清单的唯一出处是 §7.1；两处数字不一致时照「12 类」实现，测试要么断言一个不存在的变量、要么放过一个漏掉的 | 低 |
| D-048 | `i18n` 文案放 `src/messages/<locale>/<namespace>.json`（构建后进 `dist/messages/`）；`t()` 缺键返回 key 本身，不打印、不抛错，缺口由 `missingKeys()` 暴露、CI 用「两语言键集合相等」把关 | **已定 2026-10-18（ADR-0009）** | 库代码里 `console.*` 会污染 `skill-cli` 的 stdout JSON 契约；缺键静默回落中文会让漏翻变成线上中英混排，做成可查询集合则既不打断渲染又能被 CI 一次抓完 | 低 |
| D-049 | 跨包引用**只走包名 + `exports` 白名单**，禁止相对路径跨包；同包内部允许相对导入 | **已定 2026-10-18（ADR-0009）** | `exports` 白名单是第二层门禁，相对路径绕开它；跨包相对导入还会把别的包 `src` 拉进同一 program，`rootDir` 与声明输出随之错位 | 中 |
| D-050 | `core-schema` **只管形状**：I-01 / I-02 / I-08 这类需要跨字段或跨实体的不变量归 `checks`，不进 `core-schema` | **已定 2026-10-18（ADR-0009）** | L0 包若开始判断「作品有没有页面」，就得读另一个实体，零依赖与零 I/O 两条性质同时破掉；判定器本来就在 `checks` | 低 |
| D-051 | **失败模型两层**：有诊断 code 的失败返回 `Result<T, Diagnostic[]>`，无 code 的抛类型化异常并由 `skill-cli` 映射退出码；`core-schema` 不提供 `Result`；`template.slot_required_unused` 与 `repo.*` 在拿到 code 前不实现 | **已定 2026-10-18（ADR-0009）** | 「全都 `Result`」会强迫 L0 规定所有包的失败容器、绑死改形状的自由；「全都抛」则让诊断失去 code 与 severity。缺 code 的判定先不做，比自造 code 更守 §11 | 中 |
| D-052 | **跨包共享形状只能来自 `@psb/core-schema`**；现有五处同构副本（`MediaProfile` / `IndexEntry` / `LockInfo` / `Diagnostic` / `ResolvedConfig`）在阶段 2 第一批回填后删除，过渡期文件头标「临时副本」 | **已定 2026-10-18（ADR-0009）** | 副本的代价不是今天多一份文件，而是「改字段要记得改五处」，且错误只在运行时炸、症状离原因很远。回填同批加一份只给 eslint 用的 `tsconfig.lint.json`（`customConditions: ["@psb/source"]`），`tsc -p tsconfig.json` 与 `vitest` 仍解析 `dist`，不把别的包 `src` 拉进主 program……（**2026-10-18 修订**：这半句由 `ADR-0011` / D-060 推翻——`tsc` 与 `vitest` 也读源码，`dist` 只服务发布与产物；原因见 D-060 行） | 高 |
| D-053 | 门禁的两处盲区写进 `packages.md` §3：F8 只识别「type-only 边指向未声明的内部包」，读不到 `as unknown as`；解析失败时 `dependencyTypes` 记 `unknown`，方向规则失效、由「内部包必须声明依赖」兜底 | **已定 2026-10-18（ADR-0009）** | 把 F8 当成「能抓 `as unknown as`」的规则，会让下一个人放弃真正的防线；写明「门禁覆盖边、不覆盖写法」才不会误用 | 低 |
| D-054 | 地址保留字暂定 12 词（`index` / `about` / `works` / `work` / `collections` / `collection` / `contact` / `journal` / `posts` / `home` / `page` / `assets`），集合放 `core-schema` 的常量导出，加词不改签名；完整清单与可否自定义留 `data-model` 下次修订 | **已定 2026-10-18（ADR-0009）** | 没有集合就无法判「地址未被占用」，而产品级完整清单要用户拍板；常量导出让口径只有一个落点 | 低 |
| D-055 | `git-service` 的 `F-GIT-01`～`F-GIT-04` **迁到夹具层** `tests/fixtures/git-service/`，单元层只留纯函数与内存 IO；`testing.md` §3.1 的「无网络、无真实 Git、≤2s」不动 | **已定 2026-10-18（ADR-0009）** | 真实临时仓在单元层天然超预算（现 6.7s / 3s）；搬用例是「分层」该有的修法，放宽时间预算则会连带放过真正的慢测试 | 低 |
| D-056 | `CheckInput` 允许「冻结必填字段 + 可选扩展字段」：`prevManifest` / `indexEntries` / `linkTargets` 在阶段 2 走 ADR 修订为正式字段，**在此之前调用方不得依赖** | **已定 2026-10-18（ADR-0009）** | 冻结签名不足以表达 CHK-06 / CHK-10 / CHK-12 所需输入；先扩展但不承诺，能继续推进又不制造第二份契约 | 中 |
| D-057 | `NavigationItem.slug` 在阶段 2 修订为**可选覆盖**（仅「地址由导航项决定」的场景使用）；当前实现按「模板不能覆盖地址段」处理 | **已定 2026-10-18（ADR-0009）** | `TemplateNavigationItem` 无 `slug`、数据模型有，两边对不上；地址归属是用户可感知的，不能由模板偷偷改 | 低 |
| D-058 | 文档日期统一写实际日期，历史文件不回改；`ARCHITECTURE` §13 的轮次编号取现有最大号 +1（本轮 **Round 16**），不按工作树拆号 | **已定 2026-10-18（ADR-0009）** | 六树并行期间文档出现 `2026-10-17` / `2026-10-18` 混写；轮次按工作树拆会让「这一轮改了什么」变成六份互不引用的清单 | 低 |
| D-059 | 地址保留字**以契约为唯一来源**：12 词就是 D-054 那 12 个路由词，冻结在 `core-schema/src/address-reserved.ts`；删掉 `CheckInput.reservedAddresses` 覆盖口子；加词开 ADR（沿用 D-Q05） | **已定 2026-10-18（ADR-0010）** | 核实发现清单根本不在契约点名的 `address-reserved.ts`（该文件从未创建），而是写在 `checks` 里且是另一组系统目录词，还留着「调用方整份替换」的口子；站长拍板「只由契约定义，不给用户自定义」 | 低 |
| D-060 | **开发期解析只用 `@psb/source` 一条条件**：13 个包 `exports["."]` 加该条件、根 `tsconfig.json` 加 `customConditions`、`vitest` 加同名 `resolve.conditions`、`eslint` 的 `projectService` 指向 `tsconfig.lint.json`、`dependency-cruiser` 的 `conditionNames` 把它排第一（ADR-0011 §6 补记）；`dist` 只服务发布与产物，禁 `paths` 别名 | **已定 2026-10-18（ADR-0011）** | `ADR-0009` §3.8 的「`tsc` 与 `vitest` 仍解析 `dist`」在阶段 1 不成立——全仓没有一个 `dist`，也没有一条跨包 import，P1 第一步回填就会撞 `TS2307`；退化成「只有 `apps/*` 读源码」救不了 P1，因为回填本身就要按包名引用。门禁自己的解析器另算一处，缺它 `deps:check` 会误报「未声明依赖」 | 中 |
| D-061 | **冻结正文对齐已拍的 D**：八处逐条订正——G1 去掉 `Result`、§5.1 删 `Result` 行/`DIAGNOSTIC_CODES` 改 `DiagnosticCodeSpec[]`/`checkAddressFormat` 返回 `boolean`/补 `LockInfo`、§5.2 `LockInfo` 改 re-export、`testing.md` §3.3 补夹具层目录、`checks.md` §4 CHK-01 举例改路由词、`Conclusion` 两处不再重述字段 | **已定 2026-10-18（ADR-0012）** | P1 落地后冻结正文与实现/已拍决定有八处不一致，其中 3 处是旧的「五形状都归 L0」在扩散（`Result`、`Conclusion` 字段各写一遍）；订正正文而不是让代码迁就旧签名，才能保住 D-051 / D-052 / D-055 / D-059 的结论 | 低 |
| D-062 | **`postcss@8.5.30` 进内核运行时依赖白名单**，只允许 `templates` 用它做 CSS 静态扫描（parse、不装插件）；其它包要用第三方解析器必须另开 ADR | **已定 2026-10-18（ADR-0013）** | `packages.md` §5.5 已经把 postcss 写成 templates 的依赖，而 `toolchain.md` §4.2 的白名单没有它——两条冻结契约对不上，templates 树第一步就会停在「不加白名单外依赖」；正则扫 CSS 又被 §5.5 明确否掉 | 低 |
| D-063 | **冻结 G-12 性能预算**：导入 50 张 ≤90s、单图派生 ≤2s、内存峰值 ≤1GB、预览首屏 ≤1.5s；超上限 110% 阻塞、105%–110% 记 warning；预算不在 `pnpm check` 里测，基线机与实测值只进 `docs/records/` | **已定 2026-10-18（ADR-0014，站长直接拍板四个数字）** | `template-contract.md` §11-12 已经在引用「性能预算」而那份文件不存在（被引用的空指针）；且「B-01 只含缩略图档、B-02 才是完整派生」这条切分不写清，90s 与 2s×50 会自相矛盾 | 低 |
| D-064 | **内置预设的根与归属**：预设数据在 `apps/site-runtime/templates/`（`template-contract.md` §3.2 已定），`resolveTemplate` 公开面加**可选** `builtinTemplatesDir?: string`，由 `apps/site-runtime` 装配时传入；包内不硬编码 app 目录布局，不传即只查用户目录 | **已定 2026-10-18（ADR-0015）** | `packages.md` §5.5 的签名只有 `userTemplatesDir`，照它实现，「用户无同名目录时回退内置」这条 §3.3 的路径没有输入；从 `@psb/site-runtime` 拿常量违反 L3↛L7，读环境变量/`cwd` 违反 G5 且库不该知道 app 布局 | 低 |
| D-065 | **`templates` 可直接依赖 `zod@4.6.7`**（与 `core-schema` 同一精确版本）；`toolchain.md` §4.2 的 zod owner 改为「`core-schema`、`templates`」，`packages.md` §5.5 依赖行补上 | **已定 2026-10-18（ADR-0015）** | §5.5 要求公开面导出 `TemplateManifestSchema: z.ZodType<...>`，不依赖 zod 写不出；从 `core-schema` 转出 `z` 会把 L0 公开面绑到第三方版本，改宽冻结签名偏离更大 | 低 |
| D-066 | **warning 不走 `Result`**：`loadTemplate` 成功时不返回 warning、失败时把已收集的 warning 随 `diagnostics` 一并给出；成功路径的复算入口是 `scanStyles(bundle)`；`Result` 维持 D-051 的两态 | **已定 2026-10-18（ADR-0015）** | §11 第 8、11～13 条是 warning 级，而 `Result` 成功侧没有字段能装；给失败侧加 `warnings` 是 D-051 级改动（两份同形别名 + §5.1 签名），远超 P2 边界 | 低 |
| D-067 | **P3 冻结正文十处订正**：`build-output.md` 的 `Scope` 补 `assets`（五值）、落盘统一 `<slug>/index.html`、删 `moved/` `withdrawn/` 子目录、`PageArtifact.id` 分 kind、`address` 补 detail 来源、`inputCounts`/`warnings` 计数口径、`renderer` 摘要公式、`unknown` 触发条件、§9 产物位置；`ARCHITECTURE` §11.6 同步「五类」 | **已定 2026-10-18（ADR-0016）** | 契约正文与 ADR-0002（五 scope）/D-030（目录式落盘）已经不一致，P3 实现时每条都要猜一遍；订正正文而不是让代码迁就旧表述，才能保住「一处权威」 | 低 |
| D-068 | **`basePath` 字段化**：`Project.site.basePath: zBasePath`（空串或 `/` 开头、不以 `/` 结尾、路径安全字符，缺省 `''`），manifest、`RenderContext` 与 `resolveHref` 都取该字段；不是构建参数 | **已定 2026-10-18（ADR-0016）** | `build-output.md` 与 `template-contract.md` 都引用「构建参数」，而 `data-model.md` 没有这个字段——同一件事三份契约各说各话 | 低 |
| D-069 | **撤下与旧地址**：`Page.withdrawn: z.boolean().default(false)`，撤下保留地址、产物是 `kind: 'withdrawn'` 说明页；`moved-alias` 的旧 slug 来自**上一次** `dist/<locale>/site-manifest.json` 同 id 的 `address`，首次构建不生成也不报错，D-034 的「保留 2 次发布」靠结转上一版条目 | **已定 2026-10-18（ADR-0016）** | 原文既说「旧地址页指向新地址」又说「address 来自当前地址池」，而产物要落在旧 slug；撤下时 `addresses` 若被删则地址无处可取——两条都会让 P3 实现自相矛盾 | 中 |
| D-070 | **十一个共享形状归 `core-schema`**（`SiteManifest` / `PageArtifact` / `AssetArtifact` / `ComposedSite` / `ComposedPage` / `ComposedNavEntry` / `RenderedPage` / `ComposeInput` / `SourceFingerprintScope` / `ArtifactFreshness` 等 + 三个 schema）；`compose` / `site-runtime` 只转发，`compose` 因此不再依赖 zod；`SlotAssignment` 例外，归 `site-runtime`（D-075） | **已定 2026-10-18（ADR-0016）** | 两包共用的产物形状全仓只有签名引用、没有字段定义，谁先写都会把另一包钉死；归 L0 与 D-051/D-052 的「形状归 L0、逻辑归包」一致 | 中 |
| D-071 | **依赖边**：`compose` 可用 `media`（只取 `readImageMeta` / `planVariants`）与 `i18n`；`site-runtime` 可用 `i18n`（旧地址页/撤下页固定文案与 lang 回退）；`packages/i18n` 的 `ui.json` 补 4 个键；P3 实现只保留这两条为**允许边**，`compose` 的 `package.json` 实际只依赖 `core-schema` + `project-io`（D-083） | **已定 2026-10-18（ADR-0016）** | ADR-0004 已把这两包列进 i18n 消费方，但 §3 分层表与 `dependency-cruiser` 没同步；`compose` 要出 `AssetArtifact` 又必须拿到尺寸/派生计划，不引 `media` 只能重写解码 | 低 |
| D-072 | **`site-runtime` 是内核包 React 禁令的唯一例外**：只许 `react` + `react-dom/server` 的 `renderToStaticMarkup`（版本沿用 `react`/`react-dom` 19.3.1、`@types/*` 19.3.0），禁用 `react-dom/client` / `next` | **已定 2026-10-18（ADR-0016）** | 渲染内核要按插槽把模块渲成 html，不引 React 就得自造一套组件树与转义；`ui-kit` 已经在用 React，版本口径现成 | 中 |
| D-073 | **构建期两阶段**：`composeSite()` 产出带 manifest **骨架**的 `ComposedSite` → `site-runtime` 渲 html（`RenderContext.manifestDigest` 对骨架算）→ `compose.finalizeManifest()` 回填 `pages[].bytes` / `sha256` / `builtAt` / `warnings` 成最终 manifest；`publish-record.json` 的 `manifestDigest` 对最终 manifest 算 | **已定 2026-10-18（ADR-0016）** | `bytes`/`sha256` 渲染完才知道，而 manifest schema 归 `compose`、落盘归 `skill-cli`——不写清回填责任与 digest 口径，两个包会各自序列化一份 | 中 |
| D-074 | **`compose` 不接触模板束**：`ComposeInput` 去掉 `template` 与泛型 `TTemplate`；「模板是否接受某模块」「`contractVersion` 是否兼容」由编排层 `loadTemplate` + `checkSwapCompatibility` 校验，`compose` 只遍历 `Page.modules` 并产 `ComposedSite` | **已定 2026-10-18（ADR-0017）** | P3 实现把 `template` 塞进 `ComposeInput` 才能在 `follow` 展开时判断 `accepts`，但这就让纯函数包依赖 L3 的形状与加载结果——编排层本来就要加载模板（`RenderContext` 要 `templateId`/`manifestDigest`），校验放那里只多一行 | 低 |
| D-075 | **`SlotAssignment` 归 `site-runtime`**：`SlotName` 是 `templates`（L3）的类型，`core-schema`（L0）不得依赖 L3，故该形状不能放 L0；`site-runtime` 在 L6，可同时依赖 `templates` 与 `core-schema` | **已定 2026-10-18（ADR-0017）** | D-070 列它时只看了「两包共用」，漏了「字段类型来自 L3」——放 L0 会让零依赖包反向依赖模板契约，`deps:check` 也会红 | 低 |
| D-076 | **诊断补四个 code（46→50）**：`work.missing`（作品不存在，取代借用的 `work.missing_asset`）、`collection.cycle`（合集引用成环，取代借用的 `collection.has_children`）、`template.slot_duplicate`（layout 内同名插槽出现两次）、`template.renderer_invalid`（`renderer.mjs` 结果不合契约，`reason` 五值）；`template.missing_layout` 的 `targets` 放宽为 `artifact` / `page`（已知命中页时指向 `page`） | **已定 2026-10-18（ADR-0017）** | 借码会让 CLI 文案与用户动作错位（「图片缺失」提示却该修作品）；重复插槽与未知插槽是两种修法；沙箱的「语法错/缺 render/返回非串」也不该都报 `renderer_escape`（那是越权）。四个 code 都在既有段内，不新增第 10 段 | 低 |
| D-077 | **渲染脚本沙箱定为 `node:vm`**：独立上下文、同步执行、5s 超时、不暴露 `require`/`process`/`fs`/`net`；明确它**不是安全边界**，只防模板写错与死循环；`template-contract.md` §12 的 `worker_threads` 改为「未来实现选项」，四条约束不变 | **已定 2026-10-18（ADR-0017）** | 首版每次渲染起一个 worker 的代价（启动 + 序列化）与收益（真并行）不匹配；模板是用户自己项目里的代码，威胁模型不是「不可信第三方」而是「作者写错」。换实现不破坏契约 | 中 |
| D-078 | **`ComposedCatalogEntry.count`**：目录条目带 `count: number \| null`；目标页首个非 `catalog` 模块是 `follow` 时取所解析合集 `workIds.length`，否则 `null`（不是 0）；`site-runtime` 只在 `showCount` 且非 `null` 时渲染 `<span class="tpl-count">N</span>` | **已定 2026-10-18（ADR-0017）** | 目录条目的「N 件」不能由渲染层自己数（它只拿到条目），也不能让模板读 `workIds`（越权）；`null` 与 0 必须区分——0 是「空合集」，`null` 是「没开计数」 | 低 |
| D-079 | **`AssetArtifact.usedBy` 用产物 id**：正页/旧地址页/撤下页填 `PageArtifact.id`（即 `Page.id`），作品详情页填 `Work.id`（detail 页的 `PageArtifact.id` 就是作品 id）；同一页多次引用只计一次、按 id 排序 | **已定 2026-10-18（ADR-0017）** | 实现里 `Page.id` 与 `Work.id` 混在一个数组，`build-output.md` 原文又写「作品 id」——不写清会让人以为正页不该出现，或去猜哪个 id 是页 | 低 |
| D-080 | **导航由 `compose` 投影**：新增 `ComposedNavEntry { pageId, label, order, path }` 与 `ComposedSite.navigation`；`compose` 从 `Project.navigation` 取条目、只保留 `kind='page'` 且有地址的页、按 `order` 排序；`site-runtime` 直接消费，不重排、不筛选、不补文案 | **已定 2026-10-18（ADR-0017）** | 导航顺序是内容语义，不是渲染细节；两处各排一次必然在「删页/换语言」时不一致 | 低 |
| D-081 | **`computeFreshness` 收 `input.toolVersion`**：签名改为 `(manifest, current, { toolVersion })`，包内不再读 `package.json`；工具版本由 CLI/编排层注入 | **已定 2026-10-18（ADR-0017）** | 纯函数不读盘才能单测与跨包复用；`package.json` 在打包后位置会变，读它等于把部署形态钉进内核 | 低 |
| D-082 | **文案完整性由契约表驱动**：新增 4 个 code 的 zh-CN / en 文案各一条（占位符与 `params` 严格一致）；i18n 测试的条数断言不写死数字，由 `DIAGNOSTIC_CONTRACTS.length` / `UI_MESSAGE_KEYS.length` 推导 | **已定 2026-10-18（ADR-0017）** | 写死「46→50」会让每次加 code 都改两处测试，且改错时测试仍绿（两边一起错）；从单一表推导才能一次改对 | 低 |
| D-083 | **四处正文订正**：`testing.md` §4.2 样本项目作品文件名 `<slug>.md` → `<ULID>.md`；`packages.md` §5.8 `compose` 依赖收窄为 `core-schema` + `project-io`（D-071 的 `media`/`i18n` 是允许边、本轮未用）；`build-output.md` §3.2 `usedBy` 措辞按 D-079；`template-contract.md` §12 条数笔误（「七条」实为四条）与沙箱机制按 D-077 | **已定 2026-10-18（ADR-0017）** | 都是「正文与已实现行为不一致」，不是新决定；不订正会让下一轮读者按错的文件名/依赖表/沙箱机制开工 | 低 |
| D-084 | **渲染器数据面 = `ComposedPage` 全量 JSON 快照**：`render(data)` 的 `data` 就是 `ComposedPage` 的完整 JSON（深拷贝、只读、无函数/宿主引用），不再维护第二套「渲染视图」；字段随 `ComposedPage` 走，新增不升版本、删改字段要升 `contractVersion` | **已定 2026-10-18（ADR-0018，站长拍板）** | 受限摘要只给 `modules[].type`，模板渲染不了文字与图片；另立一套视图必然与 `data-model.md` / `build-output.md` 漂移（ADR-0017 的教训） | 中 |
| D-085 | **首页（`kind: 'home'`）豁免 CHK-01 的保留字判定**：12 个路由词是占位，首页正是占着 `index` 的那一个；否则默认项目第一次检查就必然报错 | **已定 2026-10-18（ADR-0019）** | 规则一上线就教用户关掉它；豁免按页面 `kind` 判，不加新字段 | 低 |
| D-086 | **`skill-cli` 零第三方运行时依赖**：参数解析、ULID、信封序列化自写，不引 `commander` / `ulid` | **已定 2026-10-18（ADR-0019）** | 第三方的错误消息与退出码对不上 `skill-commands.md` §3，包一层等于重写解析器 | 低 |
| D-087 | **公开面用本包自有类型**：`KernelDeps` / `Program` / `CommandSpec` / `OptionSpec` / `CommandOutcome`，参数校验手写、不引 zod | **已定 2026-10-18（ADR-0019）** | 这些形状不进磁盘，zod 的职责是「磁盘格式」；混用会模糊 `core-schema` 的边界（D-051 同一取向） | 低 |
| D-088 | **检查结论装配归 `skill-cli`**（`runChecks`），`validation` 只保留纯函数 | **已定 2026-10-18（ADR-0019）** | `inputs` / `inputDigest` 要「本次实际读到的文件集」，只有读盘层知道；塞进纯包会让它获得 I/O 义务 | 中 |
| D-089 | **规则所属检查时机进 `checks` 的 `RuleDescriptor.level`**（`save` / `relation` / `source` / `publish`），调用方不再另存映射表 | **已定 2026-10-18（ADR-0019）** | 规则与时机两处维护必然漂移；四值枚举与 `DiagnosticCategory` 直接对应 | 低 |
| D-090 | **`inputs` / `inputDigest` 由读盘层算**：`runChecks` 接收 `{ path, sha256 }[]`，结论里 `inputs` 只放排序后的路径 | **已定 2026-10-18（ADR-0019）** | 摘要字节口径（文本 LF 归一 / JSON `canonicalJson`）归读盘层，规则层不重复实现 | 低 |
| D-091 | **产物级事实由读盘层注入**（`artifactMissing` → CHK-12 `build.stale`），规则仍不读盘；**一条命令一把锁**，落盘前只做只读复查 | **已定 2026-10-18（ADR-0019）** | 规则自己 `stat dist` 会破 `checks.md` §8 第 6 条；命令内二次取锁会把「可重入」变成竞态 | 中 |
| D-092 | **`force-unlock` 原文回显口径**：信封 `value.contents` 是唯一副本，同一份原文原样写进 stderr；`--reason` 只进 stderr 人读行 | **已定 2026-10-18（ADR-0019）** | §4.3 要求「stdout 与 stderr 都回显」与 §3.2「stdout 恒为一个 JSON」必须合并成一条可执行口径 | 低 |
| D-093 | **Markdown frontmatter 归 `project-io`，用 `yaml@2.9.1`**：新增 `readFrontMatter` / `readFrontMatterBody` / `writeFrontMatter`，`skill-cli` 与夹具都调它，`tests/fixtures/minimal` 改 YAML | **已定 2026-10-18（ADR-0019）** | `project-layout.md` §4 写的是 YAML，树只认 JSON 等于让用户手写的内容读不进来；手写 YAML 子集被 `toolchain.md` §4.2 否掉 | 中 |
| D-094 | **`assetFiles` 阶段 1 未接**：构建与检查里 `AssetArtifact.files` 为空，`asset_missing`（CHK-06）不触发；随 `media` 接入在阶段 2 补（**已落地 2026-10-19：导入时生成派生图、构建读盘装配，见 D-126 / ADR-0025**） | **已定 2026-10-18（ADR-0019）；已落地（ADR-0025）** | 不造假字节绕过；把缺口写进 ADR 比让「永远通过」的检查静默通过更危险 | 中 |
| D-095 | **`--locale` 未声明走诊断（退出码 1）**，不是用法错误（2） | **已定 2026-10-18（ADR-0019）** | 语言代码合法、只是项目没声明，属项目状态问题；与 `project.locale_not_declared` 的归属一致 | 低 |
| D-096 | **`bin` 与 `check-skill-commands.mjs` 排阶段 2**：阶段 1 不构建 `dist`（`@psb/source` 直连 `src`），`bin` 暂不可执行 | **已定 2026-10-18（ADR-0019）** | 阶段 1 的验收是 `pnpm check`，不是 npm 包可安装性；提前做会把打包口径压进内核 | 低 |
| D-097 | **`build-index.json` 字段取最小集**：`{ schemaVersion, buildId, builtAt, formal, preview }`，每语言记 `buildId/dir/pages/warnings/manifestDigest/builtAt` | **已定 2026-10-18（ADR-0019）** | 契约只钉用途没钉字段；它是缓存不是真相，真相在 `site-manifest.json` | 低 |
| D-098 | **`locked` 载荷允许 `lock: null` 并新增 `lockReadable`**：`.lock` 不可解析时 `lock: null`、`lockReadable: false`，退出码仍为 3，不伪造 pid/host | **已定 2026-10-18（ADR-0019）** | §4.2 第 4 步（退出码 3）与 §3.4（载荷=原始快照）在「读不出来」时互斥；假快照会让 Studio 显示成事实 | 中 |
| D-099 | **产物派生图路径规范化**：清单与 HTML 用 `assets/<sha12>-<w>.<ext>`，构建按 `assetId + w` 回查项目源文件，图片 URL 走 `resolveHref` | **已定 2026-10-18（ADR-0019）** | `build-output.md` §3.2 是内容寻址短名，项目里是 `assets/public/<sha>/<w>.webp`；不映射会让清单与实物对不上、子目录页面去 `<slug>/assets/` 找图 | 中 |
| D-100 | **阶段 1 收尾轮**：① `typical` 的源语言按实现记为 `zh-CN`（订正 `testing.md` 两处 `zh-Hans`）；② `broken/*` 落地六个一项目一故障的样本，`sha-mismatch` 因检查输入还没有哈希通道而 `it.skip`，`readonly-acl` 维持人工验证；③ G-12 测量脚本落地为 `pnpm perf:measure`（`scripts/measure-performance.mjs` + `tests/perf/measure.test.ts`，不进 `pnpm check`），首条基线 `docs/records/2026-10-18-perf-baseline.md`；④ 三样本验收入口 `pnpm fixtures:verify`；⑤ 夹具直接进 Git，不写生成脚本（订正 `testing.md` §4.1 / §4.6） | **已定 2026-10-18（ADR-0020）** | 语言标签与夹具断言都只有一处权威，`zh-Hans` 与 `zh-CN` 并存会让 `E2E-09` 永远对不上；夹具的稳定性由验收用例兜住（sha256 / code 集合），生成器反而把内容维护两份；B-01 / B-02 / B-04 现在没有被测实现，记 `not-measurable` 而不是「通过」 | 低 |
| D-101 | **`apps/studio` 允许依赖四个内核包**：`project-io` / `checks` / `skill-cli` / `core-schema` 按 `workspace:*` 声明、导入走裸包名；`packages/*` 仍不得 import `apps/*`，studio 不 import `site-runtime`（F1–F9 不放宽） | **已定 2026-10-18（ADR-0021）** | Studio 服务要在进程内复用内核，走 CLI 子进程会把错误模型拆成两套；裸包名 + `@psb/source` 条件（D-060）让 dev 期无需构建 | 低 |
| D-102 | **`/api/state` 增加 `works` / `pages` 只读摘要列表**（`badge` 恒 `'idle'`，不缓存、不写盘，不把模块/素材/合集塞进 state） | **已定 2026-10-18（ADR-0021）** | 界面第一波需要列表，但每类内容已有 `/api/content/:kind`；state 只做「一眼看清项目」的投影 | 低 |
| D-103 | **dev 期 `/api` 反代归 Vite**：`vite.config.mjs` 读 `.studio/session.json`，代理并替请求补 `x-psb-token`；界面令牌来自 `sessionStorage['psb.studio.token']`；`/api/health` 不回传 token | **已定 2026-10-18（ADR-0021）** | 预览 iframe 必须同源才能带自定义头访问 `/api/preview`；令牌不进 URL 才不进日志与截图 | 中 |
| D-104 | **SSE 用 `x-psb-token` 请求头**（客户端 `fetch` 读流 + 自管重连），不改查询参数 | **已定 2026-10-18（ADR-0021）** | `EventSource` 不能带自定义头，但查询参数会把令牌写进访问日志；两者相较取头 | 中 |
| D-105 | **`ConfirmDialog` 开态 SSR 为空不修**：Base UI 的 `Dialog.Popup` 强制 Portal，`renderToStaticMarkup` 会丢内容；真实交互交给 e2e | **已定 2026-10-18（ADR-0021）** | 为 SSR 加测试专用分支会偏离 Base UI 行为，且阶段 2 的验收靠 e2e 而非静态快照 | 低 |
| D-106 | **`DiagnosisList` 跳转回退 `evidencePath ?? targetLabel`**，映射在界面层做，不改 `packages.md` §5.11 签名 | **已定 2026-10-18（ADR-0021）** | 诊断的目标可能是页面/作品/模块，`evidencePath` 只对文件类目标有意义 | 低 |
| D-107 | **ui-kit 的 `src/test-ssr.ts` 不进包导出**：公开面仍是 15 个组件 + `toStudioCssTokens` | **已定 2026-10-18（ADR-0021）** | 测试助手一旦进公开面就会被消费方当成 API 依赖，之后不敢改 | 低 |
| D-108 | **项目目录新增 `.studio/`**（界面会话：端口与一次性令牌，运行态、不进 Git），`project-layout.md` §2 与 `init` 的 `GITIGNORE_TEXT` 同步加一行 | **已定 2026-10-18（ADR-0021）** | 会话文件写在项目里才能让服务与界面互相发现；不进 Git 与 `.lock` / `.drafts/` 同理 | 低 |
| D-109 | **`revision` 只在服务内存单调，不落盘**：只回答「保存之后有没有人又写过」，重启归零 | **已定 2026-10-18（ADR-0021）** | 它是运行态不是版本；落盘会让「版本」出现第二个权威（M07-R02） | 低 |
| D-110 | **构建进度第一波只发三帧**（`queued` / `precheck` / `write`），不接 `compose` 的逐语言钩子 | **已定 2026-10-18（ADR-0021）** | 进度条只需要「在动」；逐语言进度会逼 `compose` 为界面开回调口子，留给 S4 | 低 |
| D-111 | **Studio 启动入口落为 `pnpm studio --project <dir> [--port n]`**：`apps/studio/scripts/serve.mjs` 用 Vite `ssrLoadModule` 加载 `src/server/main.ts`（Node 类型剥离不重写 `.js` 说明符；复用 `@psb/source` 条件，不引 tsx/ts-node）；界面仍单开 `pnpm --filter @psb/studio dev` | **已定 2026-10-18（ADR-0021 补记）** | 一条命令能起服务才算「本机应用」；tsx 会把 dev 解析再引一套，和 D-060 冲突 | 低 |
| D-112 | **启动成功必须真的取到预览 HTML**：`open → build(allowPartial) → GET /api/preview/:locale/` 返回含 `<title>` 的页面，S4 才算收口；health/state 必须带 `x-psb-token`（裸请求 401 是预期） | **已定 2026-10-18（ADR-0021 补记）** | 预览是阶段 2 的存在理由；只看路由 200 会把空 iframe 当成功 | 中 |
| D-113 | **作品详情与保存结果以冻结契约为准**：`GET /api/content/work/:id` 回 `{ id, frontmatter, body }`（不套 `content`、成功回执不带 `path`），`not-found` 的 reason 带作品 id；树内自创形状在汇流时改掉 | **已定 2026-10-18（ADR-0022）** | 提示词是任务说明不是契约；同一载荷两种形状会在第三棵树再分叉 | 中 |
| D-114 | **`.tsx` 测试纳入门禁**：`vitest.config.ts` include 加 `tests/**/*.test.tsx`，根与 `apps/studio` 的 tsconfig include 同步；组件测试用 `@testing-library/react`（devDependency），`jsx`/DOM lib 不再改 | **已定 2026-10-18（ADR-0022）** | 组件测试要真渲染才能断言交互；不进 include 就等于没门禁 | 低 |
| D-115 | **Studio 允许依赖 `@psb/media`**（`workspace:*`，裸包名），用于导入队列判定图片/视频与体积；`site-runtime` 仍在禁列（F2 不放宽） | **已定 2026-10-18（ADR-0022）** | 类型判定归 `media`，复制一份判定会让 mime 白名单出现第二处权威 | 低 |
| D-116 | **`pnpm studio` 的相对 `--project` 按 `INIT_CWD` 解析，启动前校验项目根**：`serve.mjs` 以调用者目录为基准，`startStudio` 先 `isProjectRoot`，缺 `project.json` 报错退出 2，不建 `.studio/`、不监听 | **已定 2026-10-18（ADR-0022）** | `pnpm --filter` 把 cwd 换成 `apps/studio`；在错位置留下会话文件会把下一次排查带偏 | 中 |
| D-117 | **坏内容文件不让项目总览整体失败，本轮不修**：单个作品 frontmatter 不合法时 state 仍 `internal`（编辑页可打开修正）；改读层与诊断出口单列后续片 | **已定 2026-10-18（ADR-0022）** | 容错要动 `project-io` 读层与诊断出口，塞进汇流会把两棵树的收口拖成半成品 | 中 |
| D-118 | **`.avif` 暂不支持**：导入白名单以 `Asset.mime` 枚举为准，`.avif` 不进；视频只记 `kind: 'video'`，封面/时长留后续片 | **已定 2026-10-18（ADR-0022）** | 数据模型没有 avif 就不能假装支持；先加枚举会把迁移一起拖进来 | 低 |
| D-119 | **新增界面文案先只用 zh**：导入/编辑页不新造第二套文案机制，locale 切换暂不覆盖；i18n 轮统一抽表补双语，规则诊断仍只发 code | **已定 2026-10-18（ADR-0022）** | 两棵树按提示词各写中文，硬抽双语会让本轮收口变文案工程；`§6` 的 code 查表不受影响 | 低 |
| D-120 | **容错读盘单独一条通道**：`skill-cli` 新增 `loadLayersTolerant`（坏条目跳过并记 `SchemaIssue`，不返回失败），`loadLayers` 成为严格薄包装；`check` / `build` / CLI 全走严格版 | **已定 2026-10-18（ADR-0023）** | 容错是界面读路径的策略，塞进 `loadLayers` 会让 `check` 静默漏检 | 中 |
| D-121 | **`/api/state` 新增 `problems: { path, expected }[]`**：坏文件不进 `works` / `pages` 列表、不计入 `counts`；`POST /api/open` 载荷不变 | **已定 2026-10-18（ADR-0023）** | 列表条数与计数必须对齐（`studio-http.md` §3）；`expected` 是提示短句，不构成第二份诊断文案 | 中 |
| D-122 | **坏文件仍可由 `GET /api/content/work/:id` 打开修补**：字段级坏可开、界面标题回退空串；YAML 级不可解析仍按 `schema` 拒 | **已定 2026-10-18（ADR-0023）** | 内容路由本就不按 `WorkSchema` 校验；能修才算「坏了不丢」 | 低 |
| D-123 | **界面文案一份目录、两张同构表，语言在挂载前定一次**：`messages.ts` 出 `zhCNMessages` / `enMessages`，`messages` 是按当前语言的 Proxy；`?lang=en` 或 `site.locales` 在 `bootstrap` 定值 | **已定 2026-10-18（ADR-0024）** | 组件不感知语言，避免每个组件各读一次环境；Proxy 让漏键立即暴露 | 低 |
| D-124 | **缺键回退 zh-CN，dev 下告警；两表键集由单测咬住** | **已定 2026-10-18（ADR-0024）** | 键集漂移是双语表最常见的腐化方式，靠类型与单测一起挡 | 低 |
| D-125 | **作品编辑页保留自己的双表；`errorKindLabels` 跟随当前语言** | **已定 2026-10-18（ADR-0024）** | 编辑页文案面独立、体量大，硬并进全局表会让一处改动牵动全站 | 低 |
| D-126 | **派生图在导入时生成、落 `assets/public/<sha256>/`，不写进 `assets.json`**：`apply` 复制原件后当场渲染派生图，构建侧 `loadAssetFiles` 读盘装配 `assets[].files`（D-094 的读盘口径落地），`AssetSchema` 零改动 | **已定 2026-10-19（ADR-0025）** | 目录可重建（`project-layout.md` §5），派生失败不脏输入侧；旁路元数据只会多一处会过期的真相 | 低 |
| D-127 | **派生失败按 `env/io-error` 上报，HTTP 层回 200 + `errorKind: env`；已落地原件保留**：`renderVariants` 抛错整批失败，`assets.json` 只在全部成功后整份重写；半成派生文件留在可重建的 `assets/public/` | **已定 2026-10-19（ADR-0025）** | 业务失败统一 200（`studio-http.md` §3）；内容寻址原件重名幂等，不回滚也不脏 | 中 |
| D-128 | **S5 接线依赖 D-099 的同一路径口径**：清单 `files[].path` 仍是产物路径 `assets/<sha12>-<w>.<format>`、与 HTML 引用同源；项目内路径只在 `loadAssetFiles` ↔ `copyAssets` 之间出现，`copyAssets` 按 assetId+宽度+格式回查源 | **已定 2026-10-19（ADR-0025）** | 两个目录的映射只在 `artifactPathOf` 一处发生；曾按「清单暴露项目内路径」出断言，与冻结契约冲突后修断言、不改产品口径 | 低 |
| D-129 | **素材库只读**：列表走 `/api/state` 的 `assets` 投影，详情与 usage 走 `GET /api/content/asset/:id`；不改 `assets.json`、不建作品，写盘面留给导入与组照链路。素材标题落 `Asset.title`（原件按内容寻址改名后唯一可溯源字段） | **已定 2026-10-19（ADR-0026）** | 素材库回答「图在哪、被谁用」，读路径独立成页才不会和导入队列、作品编辑互相牵动 | 低 |
| D-130 | **组照成员顺序 = `members` 数组顺序**：勾选顺序即成员顺序，上移/下移只做相邻交换，保存按顶层字段整条替换；移出封面成员时 `coverAssetId` 归 `null`（跟随首张），界面不发 cover ∉ members 的补丁 | **已定 2026-10-19（ADR-0026）** | 顺序语义只留数组下标一处权威；「跟随首张」给无封面组照一个不需要额外字段的默认 | 低 |
| D-131 | **合集删除不级联**：只删 `collections.json` 一条，`workIds` 与页面引用不动；有子合集给 `precondition / has-children` 并回 `children`；换父的越界只做界面拦截（服务端校验见 D-136） | **已定 2026-10-19（ADR-0026）** | 本地单用户工具里级联删除是高破坏低收益；失效引用由 `work.missing` / `collection.*` 检查兜住 | 低 |
| D-132 | **页面编辑只动 `title` / `intro` / `inNavigation` / `withdrawn` 四键**：`intro` 整对象替换但保留读盘时的其它语言键，撤下只改 `withdrawn` 不删文件；正文 `body` 特权当时不开放（D-136 放开） | **已定 2026-10-19（ADR-0026）** | 契约没允许的字段不碰；正文是否开放是要改冻结契约的独立决定 | 低 |
| D-133 | **`CollectionSummary` 增 `workIds`**：先按 `studio-http.md` §5「先改本文再实现」补契约一行，再实现树页成员展示；`docs/specs/*.md` 冻结集未动 | **已定 2026-10-19（ADR-0026）** | 按契约文档自身流程补形状，不在界面私造第二种；本 ADR 即该增补的追认记录 | 低 |
| D-134 | **删除失败信封的 `paths` / `children` 放顶层，`skill-cli` 的 `Failure` 类型不扩**：服务端用本地 `BlockedDeleteFailure` 扩展，界面以 `ApiFailure.paths` / `children` 镜像 | **已定 2026-10-19（ADR-0026）** | 契约已明文要求回这两个字段；跨包类型统一待真有第三方消费方时再议 | 低 |
| D-135 | **界面组件测试沿用纯视图 `renderToStaticMarkup`，不引入 DOM 测试渲染器**：`@testing-library/react` 与 jsdom 都不在依赖白名单；数据链路在 mock `StudioClient` 上断，输入/点击交互归 e2e（D-112） | **已定 2026-10-19（ADR-0026）** | 测试基建是依赖白名单内的事，缺了就按既有惯例补覆盖，不破例加依赖 | 低 |
| D-136 | **Wave 4 八项拍板落地**：① page 补丁开放 `body` 键（与 work 同款特权）；② collection 换父加服务端校验（`invalid-parent` / `parent-cycle`）；③ 新增 `GET /api/library` 聚合路由（素材带 usage、组照带 memberCount，`?kind=` / `?q=` 服务端过滤）；④ `PageSummary` 增 `intro` 投影；precondition `reason` 八 token 词表固化进 ADR-0026 §3 | **已定 2026-10-19（ADR-0026 §3 拍板）** | 四项都动契约或既有行为面，用一条编号记「拍板 → 落地」；先改契约再实现，避免漂移 | 中 |
| D-137 | **publish 与 build 共用同一条流水线**：`build.ts` 的 compose → render → staging → 落盘抽到 `commands/build-shared.ts`，publish 不走 `.preview/`、staging 恒 rename 到 `dist/<locale>/`；`publish-record.json` 经 `writeLocale` 的 `extraFiles` 与产物同一次 rename 落地；两步 rename 加有界重试（EPERM/EBUSY/EACCES，50ms×5），`.trash` 同名先让路 | **已定 2026-10-19（ADR-0027）** | 发布语义复用构建的全部物理过程，分叉实现等于第二份权威；同毫秒两次发布时 trash 同名是确定性 EPERM，实测第三次发布必挂 | 中 |
| D-138 | **清单核对 = 锁内重读工作区的四类文件型指纹**：内容/项目/模板/素材四个 scope 用 `scopeDigest` 重算，与刚构建的 manifest 逐一比对，漂移即 `precondition` / `manifest-mismatch` / 退出 2；`renderer` 无文件列表不核对 | **已定 2026-10-19（ADR-0027）** | 核对点放在写盘前最后一刻，才能「脚下变了就整批不写」；renderer 是纯函数，拉进核对只会把恒等式写成检查 | 低 |
| D-139 | **`--exclude` 本轮只逐件留档，不摘除产物**：做存在性校验、`blocking[].decision: 'exclude'`、进 `excluded[]`；被排除实体仍渲染进产物，`code` 留空串不私编 | **已定 2026-10-19（ADR-0027）** | §5.4 的字面要求是留档；摘除要 compose 开排除通道并影响引用闭包与 C3 口径，是独立的一步 | 中 |
| D-140 | **Studio 发布面同进程调 `runPublish(noCommit: true)`**：任务槽单并发（发布中再发 `precondition` / `publish-in-progress`，构建中发 `locked`），发布不发 `preview.ready`；发布路由不收参数（body 可省略） | **已定 2026-10-19（ADR-0027）** | 服务层不实现业务规则；发布不动 `.preview/`，发 `preview.ready` 会让界面白刷 iframe；任务书写的 `allowPartial` 在冻结契约里没有对应物 | 中 |
| D-141 | **模板换版判定归 `templates` 包**：`POST /api/template` 调 `checkSwapCompatibility`（经 skill-cli 转口），`used` 由页面 kind + 模块类型汇总；锁内重读、`ProjectSchema` 校验、原子写 `site.preset` 单字段；换成自己是幂等 no-op；不自动构建 | **已定 2026-10-19（ADR-0027）** | 三条兼容规则只有一份实现，Studio 只做加载/汇总/变信封；不自动构建与 C-10「保存 ≠ 检查 ≠ 上线」同源 | 低 |
| D-142 | **页面模块编排只动数组顺序与成员**：上移/下移/删除（删除过 `ConfirmDialog`），实现持 frontmatter 原对象引用，保存补丁发 `modules` 整数组；不做模块字段编辑、不做新增、不动 gallery 取材选择器 | **已定 2026-10-19（ADR-0027）** | 范围裁剪是任务书原话；原对象引用让「不改内部字段」成为结构保证而非纪律约定 | 低 |
| D-143 | **e2e 定为 10 条、单 worker 顺序共享同一夹具**：状态累积（发布 → 换版 → 改页面 → 导入）是有意设计，计数类断言排在前；端口 4319/4320；顺手修「建组照后 state 未刷新落错编辑器」 | **已定 2026-10-19（ADR-0027）** | Playwright 单文件本就顺序执行，把顺序写进契约比假装用例独立更诚实；共享夹具省去 10 次准备成本 | 低 |
| D-144 | **阶段 3 的壳落在 `apps/desktop`（`@psb/desktop`，不发布）**：只做 Electron 主进程、preload、窗口与生命周期，不 import 任何 `packages/*`；`electron@44.9.0` 为该 app 的 devDependency，根脚本 `pnpm desktop` 转发 | **已定 2026-10-19（ADR-0028）** | 壳越薄，内核与 Studio 的测试越快；Electron 隔离在不发布的 app 里，包边界不加例外 | 低 |
| D-145 | **壳以子进程拉起「API + 界面」两棵树，端口由内核/系统选**：API 用 `process.execPath` + `ELECTRON_RUN_AS_NODE=1` 只传 `--project`；界面用 `ComSpec` 包 `pnpm --filter @psb/studio dev` 并注入 `PSB_STUDIO_UI_PORT`；先 API 后界面；轮询 `.studio/session.json` 且 `pid` 匹配才认；15s 超时；退出杀两棵进程树；单实例锁（执行记录见 ADR-0028 §4.2） | **已定 2026-10-19（ADR-0028）** | 服务端已有 `startStudio` 与完整契约，壳再实现一遍就是第二份权威；子进程隔离让服务崩溃不等于应用崩溃；界面必须晚于 API 起，否则 Vite 反代读到旧端口 | 中 |
| D-146 | **项目根用原生目录选择器 + 最近项目**：`dialog.showOpenDialog` → 校验 `project.json`（服务端再验一次为准）→ 起服务；最近 5 个存 `userData/recent-projects.json`，命令行 `--project` 优先 | **已定 2026-10-19（ADR-0028）** | 普通用户入口只有壳，必须把「这不是项目」在起服务之前说清楚（D-116 上移一层） | 低 |
| D-147 | **令牌经 preload 同步交接**：主进程 `psb:session:sync` 回 `{root,port,token}`，preload `sendSync` 取一次；`bootstrap` 在建界面前写 `sessionStorage`；令牌不进 URL/日志 | **已定 2026-10-19（ADR-0028）** | 一次同步 IPC 换「界面挂载前令牌就位」，避免首屏 401 竞态；浏览器与 e2e 路径不变 | 低 |
| D-148 | **拖拽与 reveal 只转交绝对路径**：`webUtils.getPathForFile`；拖入文件夹 → 项目根则打开、否则作导入目录交给 `/api/import/scan`；`shell.showItemInFolder` 限项目根内 | **已定 2026-10-19（ADR-0028）** | 浏览器拿不到路径，这正是壳的价值；读图/解码/复制仍归 `media` / `project-io` | 低 |
| D-149 | **IPC 固定具名通道，禁止通用透传**：`getSession`（`psb:session:sync`）、`pickProject`、`openProject`、`revealInFolder`、`getPathForFile`、`importPaths` 六个；不暴露 `ipcMain`（执行记录见 ADR-0028 §4.4） | **已定 2026-10-19（ADR-0028）** | 通用 `invoke` 等于把主进程能力全量开放；具名通道够 v0 且可逐个审阅；拖拽链多出的两个都由 preload 白名单收口 | 低 |
| D-150 | **窗口安全基线**：`contextIsolation`/`sandbox` 开、`nodeIntegration` 关、开窗一律 deny、`will-navigate` 只允同源 | **已定 2026-10-19（ADR-0028）** | 页面渲染本地项目内容，不能当可信页面；偏离默认必须有单独理由 | 中 |
| D-151 | **v0 不打包、不签名、不自动更新、无托盘/多窗口**：交付是 `pnpm desktop` 与 `apps/desktop` 目录 | **已定 2026-10-19（ADR-0028）** | 分发成本不是产品能力；IPC 与生命周期还可能变，先打包会让签名与更新一起返工 | 低 |
| D-152 | **壳的测试边界**：纯函数进 `tests/unit/studio/desktop/*`（23 条，不起 Electron）；`_electron` e2e 不进 `pnpm test:e2e`（Windows 二进制 + CI 无显示会造假红）；`pnpm --filter @psb/desktop smoke` 只带三重隔离手工/本机跑并记日志 | **已定 2026-10-19（ADR-0028）** | 门禁要能在任何机器上稳定跑；Electron 进程级验证等壳稳定后单开 `test:desktop` | 低 |
| D-153 | **生产界面由内核同源提供**：`startStudio` 增可选 `--ui-dir`，有值时非 `/api/*` 的 GET/HEAD 走静态文件并回退 `index.html`；URL 解码后拒 `.`/`..`/盘符/反斜杠，`realpath` 复核必须落在 `uiDir` 内 | **已定 2026-10-20（ADR-0029）** | 安装包不能带 Vite；另起静态服务器会多一个端口与一套跨源令牌处理 | 低 |
| D-154 | **生产内核打单文件**：esbuild（`@psb/source` 条件、external `sharp`/`@img/*`、ESM `createRequire` 垫片）产出 `apps/desktop/dist/kernel/server.mjs`；入口在 `apps/studio/scripts/kernel-entry.mjs`；sharp 等原生件复制到 `kernel/node_modules` 并随 `extraResources` 分发 | **已定 2026-10-20（ADR-0029）** | 安装包不能带 TS 源码与 Vite；入口放 desktop 会触发跨 workspace 相对 import 门禁 | 中 |
| D-155 | **electron-builder 26.15.3 打 Windows 包**：只进根 `devDependencies`，桌面 `dependencies` 保持空；`asar + extraResources`（kernel / ui / templates）；目标 NSIS + portable x64；图标由零依赖脚本生成 | **已定 2026-10-20（ADR-0029）** | 手写 asar/NSIS 出错面更大；内核与原生件放 asar 外避免 `ERR_DLOPEN_FAILED` | 中 |
| D-156 | **启动按 `app.isPackaged` 分支**：生产只起内核（`resources/kernel/server.mjs` + `--ui-dir`）并加载其地址，不再 spawn pnpm；壳负责开窗前 `/api/open`；预览 iframe 的 `x-psb-token` 只对 `/api/preview/*` 注入；`REPO_ROOT` 只服务开发路径 | **已定 2026-10-20（ADR-0029）** | 分支点收在「怎么起服务」一处，窗口与 IPC 不复制 | 中 |
| D-157 | **本轮不签名、不自动更新**：产物为 `NotSigned`，SmartScreen 拦截是可接受交付；打包冒烟 `smoke:packaged` 独立于 `pnpm check`，以装出来的 exe 为准 | **已定 2026-10-20（ADR-0029）** | 签名与更新是分发成本；Electron 进 `check` 会在无显示环境假红 | 中 |
| D-158 | **壳的 Electron e2e 独立成套**：`tests/e2e/desktop-shell.spec.ts` + `playwright.desktop.config.ts` + `pnpm test:desktop`，覆盖起窗/项目/真实拖拽/reveal/单实例/托盘通知；不并入 `test:e2e` 默认集、不进 `pnpm check`。**本轮不接入 CI**；`docs/dev/testing.md`（冻结）TS-Q05 的目标仍是 PR 冒烟在 Windows runner 跑，接入 CI 需另开 ADR 改该契约，本轮不擅自改 | **已定 2026-10-20（Wave 8 / S2）** | Windows 二进制与无显示环境会让 Linux CI 假红；壳交互只能在真实 Electron 里验证，独立入口既跑得到又不拖累默认门禁；CI 接入方式留待 ADR | 低 |
| D-159 | **托盘与关窗收口**：托盘可用时 close 只 hide，真正退出只经托盘「退出」/`before-quit`；第二实例唤回窗口；SSE `task.done` 成功且窗口不可见时发系统通知、点击聚焦；托盘/通知失败降级为日志，不阻断主流程 | **已定 2026-10-20（Wave 8 / S3）** | 最小可用且不新增依赖；失败时退回「关窗即退出」，避免窗口藏进无法唤回的状态 | 中 |
| D-160 | **安装器验收口径**：NSIS per-user 静默安装/卸载以最终产物实测为准；安装目录、开始菜单/桌面快捷方式与 HKCU 卸载键必须清干净；用户数据与项目目录不删（本片不开删除选项）；宿主锁住旧输出时构建到 `release/pkg-<n>`，`smoke:packaged` 用 `PSB_SMOKE_DIR` 指向实际产物 | **已定 2026-10-20（Wave 8 / S1、S5）** | 安装器副作用只能实测；用户项目是正式历史，卸载不能替用户删；宿主文件锁是工具链问题，但产物仍必须可验证 | 中 |
| D-161 | **签名与自动更新仍不实现**：最终产物 `NotSigned`；`ADR-0030` 保持 draft，不引 `electron-updater`；证书类型/预算/主体/私钥载体/发布渠道/版本策略未拍板前不改变构建链 | **已定 2026-10-20（Wave 8 / S4、S5）** | 签名与更新是分发成本与供应链入口；输入未定时实现会把版本号、证书与更新通道一起返工 | 中 |
| D-162 | **`--exclude` 在 compose 引用闭包之前真正摘除**：`ComposeInput` 增可选 `exclude.pageIds/workIds`，被排除页不进 HTML / manifest / 导航 / 地址，被排除作品从 `follow`/`fixed`/目录计数中过滤、只属于它的素材不进 dist；`fixed` 里的被排除作品静默过滤；首页排除走 `usage`/2，未排除页的 catalog 指向被排除页走 `precondition`/2 并复用 `page.catalog_target_missing`；`publish-record.json` 七字段形状不变 | **已定 2026-10-20（ADR-0031 / Wave 9 / S1）** | 排除必须先于闭包，否则「先删实体」会把用户决定误报成内容缺件；悬空目录目标是可见死链，静默保留比拒绝发布更难发现 | 中 |
| D-163 | **项目模板清单与复制内置分离**：`templates/<id>/` 为可选目录（进 Git，`init` 不建）；`listTemplates` 合并内置与项目模板、同 id 项目优先、无效目录跳过；`GET /api/templates` 列出全部有效项目模板，新增 `POST /api/templates/duplicate` 只从内置复制，取 `.lock`、临时目录 + `loadTemplate` 校验 + 原子 rename，目标已存在于项目则拒绝，允许同名覆盖内置并回 `shadowsBuiltin` | **已定 2026-10-20（ADR-0031 / Wave 9 / S2）** | 模板是随项目搬迁的数据；复制只留「内置 → 项目」一条可验证路径，避免任意文件系统导入成为安全口子 | 中 |
| D-164 | **页面模块字段编辑只改已有模块**：`section` 改 title / 本地化 intro / source，`gallery` 改 title / source（无 intro，以 `data-model.md` §6.3 为准），`catalog` 条目可增删移动并改 title / intro / imageAssetId / target / showCount；section 目标序号只列本页 section 的模块下标，编排换位 / 删除按位置重映射，指向被删章节的失效值禁用保存并提示重选；保存把完整 `modules` 作为 page 顶层字段走既有 `POST /api/save`，失败照旧回 `schema` + `issues[]` 且不写盘 | **已定 2026-10-20（ADR-0031 / Wave 9 / S3、S5）** | 模块字段编辑复用页面保存通道，另开模块补丁协议会出现第二份权威；本页章节序号是编辑器上下文，磁盘只表达整数 | 中 |
| D-165 | **Wave 9 边界与验证**：不新增诊断 code / e2e 条目、不碰桌面壳与签名更新；树内三门禁——`pnpm check` S1 1182 + S2 1197 + S3 1219 通过（各 +1 跳过）、`docs:check` 8 条、`test:e2e` 10 passed（9.9s，4319/4320）；分支 6 提交已 `--no-ff` 汇入 `main`（`e89e59a`），主会话再补 `ea4730d`；汇流后复验 `pnpm check` 1223 通过 + 1 跳过、`test:e2e` 10 passed（10.3s） | **已定 2026-10-20（ADR-0031 / Wave 9 / S5 汇流）** | 阶段 2 深度缺口到此收口；汇流复验与合并由主会话按 Round 34 口径执行 | 低 |
| D-166 | **构建完成通知走协议激活唤回**：Windows 通知中心里 Electron `Notification` 的 `click` 不触发（electron#49002，维护者确认自 Electron 15 起如此），toast 改用自定义 `toastXml`——`launch="psb-studio://build-done"` + `activationType="protocol"`，点击经 shell 转成第二次启动，由既有单实例锁转发回运行中的壳（`handleSecondInstance` → `showMainWindow`）；协议由壳启动时 `setAsDefaultProtocolClient('psb-studio')` 注册，`PSB_DESKTOP_USER_DATA` 隔离（测试/冒烟）模式跳过注册避免自动化写 HKCU；macOS 与 Windows 弹出期点击仍走 `click` 回调，两条路径收敛到同一前台动作 | **已定 2026-10-20（Round 37）** | 构建耗时长，用户实际点到的几乎都是通知中心条目；应用层 click 事件在通知中心不可靠，唤回必须落在 shell 激活层 | 中 |
| D-167 | **Skill 命令面 5 → 15**：5 业务 + 8 结构写 + 2 读，零文本参数；三条判据（语义 / 来源 / 存档）；文字仍走改文件 + `psb check --level save`；`psb content edit` 与 `psb module` 的拒绝中，骨架面与编排面改由结构命令承担 | **已定 2026-10-20（ADR-0032）** | 结构写要过不变量校验（成员、封面、父子环、导航槽），手改 JSON 会坏；文字没有结构化输入，命令化只会变成第二编辑器 | 高 |
| D-168 | **`psb init` 默认写 `.agents/` 16 份说明书与 `AGENTS.md` 转发行**（`--no-skill` 关闭），`.agents/` 进 Git；二次 init 除 `.agents/` 外零字节变化，`.agents/` 内按 sha256 摘要决定是否更新；另写用户级五家与 `~/.agents` 兜底 | **已定 2026-10-20（ADR-0033）** | 目标用户不会自己配 skill 目录；说明书跟项目走才能换机可用；改过的文件是用户资产，升级不能覆盖 | 中 |
| D-169 | **`session end` 在删锁前兜底提交一笔**（无变更不提交），提交失败保留锁并报错；end 仍只由人执行，Agent 被明令禁止 | **已定 2026-10-20（ADR-0034）** | 项目文件与 Git 是唯一正式历史，忘了保存等于没发生；提交失败时装成功会让人继续在不确定状态上改 | 中 |
| D-170 | **模板是可改的项目文件**：改外观直接改 `templates/<id>/`，不碰 ui-tokens；`init` 不写 `templates/`，任何命令都不覆盖已存在模板；说明书与模板升级只覆盖与出厂摘要一致的文件，改过的保留并提示 | **已定 2026-10-20（ADR-0035）** | template-contract §3.3 本就有「用户优先、整目录覆盖」，缺的是 AI 改哪里与升级不覆盖的明文 | 中 |
| D-172 | **Skill 命令面 5 → 18**：既有 5 条业务命令语义不改 + 13 条新命令——`content list` / `content show`（2 读）、`content work create\|delete`、`content collection create\|delete`、`link set --work\|--collection\|--nav\|--page`（8 结构写）、`content hide` / `content restore`（撤下/取回）、`export`（打包，不联网、不产生「已上线」）；铁律 = 参数零文本（无 `--title/--text/--description/--name`，会印在站上的字只能改文件）；参数错 errorKind + 退出码 2、引用断链用既有码 + 退出码 1；逐条参数 / 信封 / 退出码以 ADR-0037 §2.3 为唯一权威，实现轮并入 `skill-commands.md` §5 | **已定 2026-10-20（ADR-0037）** | 承 D-167；撤下 / 取回 / 打包定名后命令面封口；导航槽冲突因冻结退出码表无对应 code，按 `precondition` + `nav-slot-occupied` 落退出码 2（任务书原写 1，待站长复核） | 中 |
| D-173 | **删除语义与回收区**：项目根 `.trash/`（原相对路径结构 + 顶层 `manifest.json`；collection 以单实体快照落盘）；不进 Git（`init` 写 `.gitignore`，存量项目幂等补行）、CLI 永不自动清理、永久清空只在界面由人点；删除提交标题带被删标题（程序从文件读出，不是参数）；旧链接落点：作品 / 合集回原归属（组照 / 父合集）、页面保留「此页已撤下」说明页，回收区缺失退化为无去向说明页；界面必须写明「回收区仅在本机项目文件夹完整时有效」 | **已定 2026-10-20（ADR-0038）** | 「删错了还能救」是第一优先；回收区跟本机文件夹走（不进 Git）是接受的代价，界面明说即可 | 中 |
| D-174 | **交卷清单由提交时对着真实改动算**：`session end` 兜底提交的正文由程序对 `git diff --name-status HEAD` + 未跟踪新文件分类计算（实体级 + 名称读自文件），subject `psb session end: <n> 项改动`；不新增任何让 AI 自报清单的参数；无改动不提交、提交失败保留锁 | **已定 2026-10-20（ADR-0039）** | 清单由系统算不由 AI 报，交卷才可信（承 D-169 / ADR-0034） | 低 |
| D-175 | **ADR-0032 的 15 条口径被 ADR-0037 承接**：D-167 的条数与「待定增量」由 18 条定名版取代；ADR-0032 的三条判据（语义 / 来源 / 存档）、拒绝处置与落地纪律继续有效 | **已定 2026-10-20（ADR-0037 §1）** | 一个口径一个权威，承接关系必须可追溯 | 低 |
| D-176 | **页面撤下保留说明页**：`withdrawn: true` 的页面地址保留、产物保留 `kind:'withdrawn'` 说明页（build-output §9 既有机制，无去向按钮），与 ADR-0038 的删除语义对齐——撤下（文件在、`content restore` 翻回）与删除（进回收区、人工取回）是两条路 | **已定 2026-10-20（ADR-0038 §2.6 / ADR-0026 追记）** | D-132 的撤下口径不变；删除的可恢复性不靠撤下机制承担 | 低 |
| D-177 | **说明书版本清单路径唯一**：出厂摘要唯一真源为 `.agents/_shared/version.json`，仓库（`skills:gen` 产出）与用户项目（`init` 落盘）同一口径；夜间批次 2 按施工令多写的 `.agents/skills/_shared/version.json` 删除，`gen-skills.mjs` / `skills:check` / `init` 全部对齐唯一路径；`link set --nav` 槽位冲突退出码经站长拍板维持 2（ADR-0037 §2.4 口径不变） | **已定 2026-10-21（ADR-0040）** | 同一件事只有一处权威；两份逐字节一致的清单在首次重算时必然分叉，升级比对读哪份会成悬案 | 低 |
| D-178 | **撤下落点页**：删除页面（实体进项目根 `.trash/`）的保留地址与撤下作品的详情地址，在构建产物中都落 `kind: 'withdrawn'` 的「此页已撤下」说明页——`withdrawn` 产物不再以「实体存在于 `content/`」为前提（`build-output.md` §9 授权修订，ADR-0041 §2.1）；落点数据来自 `.trash/manifest.json`（编排层读出传入 compose），回收区缺失/损坏按 ADR-0038 §2.4 退化：不生成、不报错 | **已定 2026-10-21（ADR-0041）** | C7 静态导出无服务器可配 410，地址保留却不落点就是 404；删除作品/合集的「回原归属」落点仍待产品定夺（ADR-0041 §4） | 低 |
| D-179 | **作品/合集撤下字段**：`Work` 与 `Collection` 各增 `withdrawn: boolean`（schema `.default(false)`，镜像 `Page.withdrawn`）——站点不出现、文件保留、地址保留；撤下作品详情地址落 D-178 的说明页，取材展开静默过滤（同 D-162 排除口径，不产诊断），撤下合集的 `follow` 不再展开其成员、子合集不受牵连（`data-model.md` §5 / §6.1 授权修订，ADR-0041 §2.2） | **已定 2026-10-21（ADR-0041）** | ADR-0037 ⑪「同款语义」需要持久落点；12 条不变量不触碰，既有项目零迁移；CLI `content hide/restore` 的作品/合集分支接线待后续批 | 低 |
| D-180 | **Studio 删除接回收区**：界面删除端点（`/api/content/work/:id/delete`、`/api/content/collection/:id/delete`）改调 `project-io` 的回收区写路径（`moveWorkToTrash` / `moveCollectionToTrash`），与 CLI 同一条写路径、不另造第二份删除语义；成功载荷带回 `trashPath` 与 `detached` 牵连清单，被拦复用既有 precondition 形状（`paths` / `children`，不新增诊断 code）；合集新增「被页面 `follow` 引用即拒绝」拦截（ADR-0037 §2.3 ⑥）；锁语义不变（一次删除一把 `.lock`）；界面删除确认文案写明「回收区仅在本机项目文件夹完整时有效」（ADR-0038 §2.5 硬要求，ADR-0041 §2.3） | **已定 2026-10-21（ADR-0041 §2.3，实现批次 C）** | 三条删除入口（CLI、界面、文件管理器）里界面曾是唯一硬删，误删即真丢；`studio-http.md` §3 的成功载荷以「`{ id }` 加机器字段」扩充、页面删除路由仍不存在（写路径 `movePageToTrash` 已就绪，开路由须先改 studio-http.md §5 规则） | 低 |
| D-181 | **project-layout.md 的 .trash/ 目录定义补授**：提交 `d71a725` 给冻结契约 `docs/specs/project-layout.md` 落盘的两行 `.trash/` 定义（§2 目录树行、职责表行）由 ADR-0042 正式补授——站长施工令 §3 批次 3 明文要求「docs/specs/project-layout.md 补 .trash/ 目录定义」，视为站长授权，本文补录 ADR 形式；此后该文件以含 `.trash/` 的版本为准，ADR-0038 §3-1 的「后续授权点」全部收口（`build-output.md` §9 半边已由 ADR-0041 §2.1 / D-178 补授）（ADR-0042 §2.1） | **已定 2026-10-21（ADR-0042）** | 冻结契约「改动必过 ADR」的授权链要自洽：修订有站长层面的明文依据、已验收落盘，缺的只是 ADR 这一环；无代码影响，`project-layout.md` 无需进一步修订 | 低 |
| D-182 | **Studio 页面删除路由（契约先行）**：`studio-http.md` §3 增 `POST /api/content/page/:id/delete`（按该文 §5 规则先改本文再写实现，ADR-0043 作授权载体）——删除 = 把 `content/pages/<id>.md` 移入项目根 `.trash/`，走 `project-io` 的 `movePageToTrash`，与 CLI 及既有两条 delete 同一写路径；指向该页的导航条目同步移除（I-10），牵连清单（导航槽位、子页）记入 `detached`，`project.addresses` 保留（ADR-0038 §2.4）；没有「被引用先拒绝」前置（catalog 失效目标交既有检查在下次 `check` 报告）；成功载荷 `{ id, trashPath, detached }`，失败复用既有 precondition 信封形状（业务失败 HTTP 200 + `errorKind`），零新增诊断 code；界面补删除入口与两段式确认文案，写明「回收区仅在本机项目文件夹完整时有效」（ADR-0038 §2.5）；实现归本轮后续批（本轮开工） | **已定 2026-10-21（ADR-0043，站长第二批拍板）** | Studio 曾无页面删除端点与入口（D-180 只覆盖作品/合集两条），`movePageToTrash` 与产物落点（D-178）已就位，缺的只是路由与入口这一层；对齐后三条删除入口（CLI、界面、文件管理器）语义一致 | 低 |
| D-183 | **首页禁止删除与删除载荷契约收编**：①`studio-http.md` §3 第 44/47 行（work / collection 两条 delete）成功载荷从 `{ id }` 收编为 `{ id, trashPath, detached }`，与 D-180 已落地实现一致（纯契约对齐，实现与既有测试零改动，ADR-0043 §2.4「本授权不含」挂账就此关闭）；②首页（`kind: 'home'`）禁止删除——路由层拒绝（`POST /api/content/page/:id/delete` 目标页为 `kind: 'home'` 给 `precondition` / `home-protected`，复用既有 precondition 信封形状与 kebab 风格 reason 命名，新 token `home-protected` 由 ADR-0044 登记、词表回填归后续批，零新增诊断 code）+ 界面拦截（首页行不提供删除入口（隐藏或置灰）并保留兜底拦截）；ADR-0043 §4 未决就此关闭（ADR-0044 §2.2） | **已定 2026-10-21（ADR-0044，站长第三批拍板）** | 首页是站点入口，误删让全站导航失去落点，靠回收区人工取回兜底不合算；双层拦截里路由层是权威、界面层是引导，代价一行级别；契约描述落后于实现即制造分叉（红线 2） | 低 |
| D-184 | **checks.md 状态句勘误补授**：提交 `d0cefec` 给冻结契约 `docs/specs/checks.md` 落盘的第 17 行状态句勘误（「自称草案、未冻结」句换为「本文结论已冻结；文中『草案』字样为历史遗留，以 frontmatter status 为准」，规则结论一字未动）由 ADR-0045 正式补授——站长施工令批次 1 明文要求勘误三处「自称草案」，视为站长授权，本文补录 ADR 形式；对照：`skill-commands.md:22` 同句勘误在 ADR-0037 对该文件正文的修订授权范围内、`testing.md:320` 同句勘误经核为 frozen 文档（frontmatter `status: frozen`，非活文档）上的同型缺口，不在本条拍板点名范围、留待站长另行补授（ADR-0045 §2.1 / §4） | **已定 2026-10-21（ADR-0045，站长第四批拍板）** | 冻结契约「改动必过 ADR」的授权链要自洽：勘误有站长施工令的明文依据、已验收落盘，缺的只是 ADR 这一环（ADR-0042 同型先例）；无代码影响，`checks.md` 无需进一步修订；此后冻结文档改动一律先 ADR 后改 | 低 |
| D-185 | **testing.md 状态句勘误补授**：提交 `d0cefec` 给冻结契约 `docs/dev/testing.md` 落盘的第 320 行状态句勘误（「本文从 `draft` 转 `frozen` 需同时满足：」换为「本文结论已冻结；文中『草案』字样为历史遗留，以 frontmatter status 为准。下列转冻结条件保留为达成记录：」，测试分层与结论一字未动）由 ADR-0046 正式补授——该文件 frontmatter 第 4 行 `status: frozen`、勘误落盘时误认活文档而未开 ADR，ADR-0045 §2.1 对照 3 与 §4 已如实登记未决；站长 2026-10-21 拍板「授权链彻底闭环」，本文补录 ADR 形式并承接该未决项。至此冻结文档改动逐文件有 ADR 背书：`skill-commands.md` ← ADR-0037、`data-model.md` 与 `build-output.md` ← ADR-0041、`project-layout.md` ← ADR-0042、`checks.md` ← ADR-0045、`testing.md` ← ADR-0046（ADR-0046 §2.1） | **已定 2026-10-21（ADR-0046）** | 同 D-181 / D-184：授权在站长层一直存在（施工令批次 1 逐一列名三处勘误），缺的只是 ADR 形式这一环；无代码影响，`testing.md` 无需进一步修订；复核口径——日后凡改冻结文档，先开 ADR 再动笔 | 低 |
| D-186 | **Studio 视觉回归层（B1 前置 P1）**：冻结的 `testing.md` TS-Q03 从「首版不做像素比对」改为「Studio 工作台自 B1 起引入独立视觉回归层」——Playwright `toHaveScreenshot`、`playwright.visual.config.ts`（`testDir: tests/visual`）、根命令 `pnpm test:visual`、API/UI 端口 4321/4322、只在 Windows 生成与比对基线、`maxDiffPixelRatio: 0.002`、夹具复制 `typical` 到 `tests/.tmp/visual-studio` 且遮罩预览 iframe；不进 `pnpm check`，CI 在 S0 新增 `windows-latest` 独立 `visual` job 并先非阻塞跑通（连续三次 `main` 全绿后再议阻塞）；基线是验收资产、不能替代语义断言。同步修订 `testing.md` §2 原则 4 / 新增 §4.7 / §13 TS-Q03 与 frontmatter `updated`（ADR-0047 §2.2） | **已定 2026-10-21（ADR-0047，站长 B1 前置拍板）** | B1 的验收对象从内核数据正确变为工作台界面长期可维护，7 个切片 × 3 种宽度 × 多状态靠人工比图不可复核；独立层与独立命令把像素漂移隔离在 `pnpm check` 的 180s 预算之外，也不把「看起来对」写进 e2e | 低 |
| D-187 | **`prevManifest` 接线使 `moved-alias` 旧地址页生效（G-9 修复）**：`skill-cli` 构建链（`build` / `build --preview` / `publish` 共用的 `planLocale`）新增可选参数 `prevLocaleDir`，构建前读上一版该语言产物 `dist/<locale>/site-manifest.json`（preview 读 `dist/.preview/<locale>/`，publish 读正式目录）传给 `composeSite` 的 `prevManifest`，使 build-output.md §9 / ADR-0016 D-069 承诺的「改地址后旧 slug 落 `moved-alias` 页」在构建链上成立；文件缺失 / JSON 损坏 / 形状不对一律退化不传、不生成、不报错（清单是缓存不是真相，与 `readIndex` / `readTrashManifest` 同口径）。**契约语义零改动**（`build-output.md` §9 等冻结文档一字不动），compose / core-schema / site-runtime 源码零改动，零新增依赖与诊断 code；测试补 `tests/unit/skill-cli/build.test.ts` 四条（别名落盘 / 无清单退化 / 坏清单退化 / preview 不从正式清单结转）（ADR-0048 §2） | **已定 2026-10-24（ADR-0048，站长拍板，B2 工作树 R1 修复片）** | 契约本就如此（M06-R05 旧地址不跳转、改地址不丢旧链），缺口纯粹是唯一调用方漏传实参、`?.` 静默吞掉使分支成死代码（B2 S4/S5 三轮实测复现：改地址重建后旧地址 404、manifest 零 `moved-alias`）；候选里改冻结契约推翻已拍板产品行为、compose 内读盘破坏「compose 纯函数不读盘」边界，均否；调用方接线与回收区清单注入完全同构，一处读盘 + 传参风险最小，并授权越过 B2 任务书 §1.4「`skill-cli` 任何改动」不动条（独立拍板的例外，非模板工作夹带） | 低 |
| D-188 | **测试端口段按工作树错开**：冻结的 `testing.md` §4.7 端口条款由「固定 4321/4322」增补为分层规则——主检出（含 CI 克隆与任何非链接克隆）保持 e2e 4319/4320、视觉 4321/4322、预设台账 4326-4333 原值不变；链接工作树（`git worktree`）三组端口由 `tests/ports.ts`（新增单一真相）确定性派生进保留段 4520-4559：12 口一块共 3 块，块 = 4520 + 12 × 本树在 `git worktree list` 链接树路径（小写正斜杠）字典序中的名次，块内 e2e API/UI = +0/+1、视觉 API/UI = +2/+3、预设台账 = +4…+11；第 4 棵链接树、预设超 8 套或名次缺失在配置加载即报错，`PSB_TEST_PORT_BASE=<段基址>` 可覆盖；`reuseExistingServer: false` 与 `apps/studio` vite `strictPort: true` 口径均不动。不相交论证：基准段 4317-4333（本机已知占用全集）与保留段零交集、名次唯一块互斥、派生段与未升级旧树的 43xx 固定口也不相交；已知边界（运行中增删树致名次漂移）按快速失败 + 覆盖处置（ADR-0049 §2.2–§2.4） | **已定 2026-10-26（ADR-0049，站长拍板，B2 工作树 G2 基建片）** | 本机 main / studio-visual-A / templates-b2 三检出共用同一对测试端口，`reuseExistingServer: false` + vite `strictPort` 使任两会话门禁重叠即快速失败——M7 首轮、M6 复验两轮实跑在案（`docs/records/2026-10-25-cimaise-工作树手记.md:111-113`、M6 记录 §7），「错峰重跑」已两次留主会话拍板、不可持续；主检出保留原值使 CI 与「回归原点」零变化 | 低 |
| D-189 | **Studio「导出 zip」按钮**：新增 `POST /api/export`（body `{}`，不接受任何参数；同步直回 `{ out, files, bytes }`，不建任务流），服务端调 skill-cli 公开面新增的 `runExport`（与 `runBuild`/`runPublish` 同构），与 `psb export` 共用同一 zip 生成——两条出口逐字节同源；落 `<project>/exports/site-<时间戳>.zip`（重名加序号永不覆盖），不取 `.lock`（zip 是产物不是项目内容文件），`project-layout.md` §2 目录表增 `exports/` 行（幂等补 `.gitignore`，与 `.trash/` 同型）；UI 挂预览页发布面板次级按钮 + 「在文件夹中显示」（`revealInFolder` 壳桥）；失败复用信封纪律（`dist-missing` / `env`）。冻结契约改动仅 `studio-http.md` §3 一行与 `project-layout.md` §2 一行（ADR-0050 授权）（ADR-0050 §2） | **已定 2026-10-26（ADR-0050，主会话按方案手记落定，站长可否决重开）** | 缺口盘点出口矩阵第 1 条：zip 是最普适保底出口，CLI 已实走但界面拿不到；同步直回因产物秒级无进度语义，落盘优于浏览器下载流（桌面壳 `revealInFolder` 可见性 + 保住「业务失败 HTTP 200」信封纪律）；复用 `runExport` 零搬家零新包，抽共享包无第二消费方 | 低 |
| D-190 | **`skill-commands.md` §2.1 落地阶段列勘误**：13 条内容与结构命令（2 读 + 8 结构写 + 2 撤下/取回 + 1 打包）的「待实现（ADR-0037）」改「阶段 2」——Round 40～43 已实现、Round 44 汇流 `main`，状态列脱节 5 天；结论零改动，语义 / 写盘 / 取锁列与 ADR-0037 参数权威逐字不动（ADR-0051 §2） | **已定 2026-10-26（ADR-0051，主会话补授，循 ADR-0045 勘误先例）** | 外部工作树实现、主会话事后汇流的模式下，冻结文档状态句需要一次显式勘误追认已落地；与 ADR-0042 / ADR-0045 同型 | 低 |
| D-191 | **M04-R05「曾公开一图组照」发布级升级按 D-038 既有设计实现，不新增 code**：skill-cli 发布级检查链读上一版 `publish-record.json` 注入已公开作品 id 集（记录缺失/损坏不注入不报错，ADR-0048 `readPrevManifest` 同构）；validation 的 `assembleReport` 在 publish 级对 `work.series_single_member` 且 workId 命中的结论改记 `blocking[]`（`reason: 'previously-published'` 单值 union，`BlockingItem` 新增可选字段；readOnly 走 `wouldBlock`）；作品不进本次产物、其余照常（逐件阻塞留档 M07-R08），整站中止口径不动。**冻结契约零改动**——checks.md C-Q01「不新增 code」原文即权威，码表 / emit / params 全不动（ADR-0052 §2） | **已定 2026-10-26（ADR-0052，主会话纠正停工手记 §5「新 code」路线后落定）** | 产品语义 ADR-0002 C-Q01 早已拍板且明写「不新增 code」；手记从 emit 入口论证死路，漏了 D-038 把升级语义放在 validation 装配层的原设计——升级不发生在规则发射层，码表 severity（三级词表，无 blocking 值）与 params 键集全不用动；新增 code 还要为不存在的 `publish` 段扩段清单，方向反了 | 低 |
| D-192 | **只读链呈现发布级升级**：`psb check --level publish` / `psb verify` 的成功值增可选字段 `wouldBlock[]`（元素 `{ code, target, reason }`，仅发布级、仅命中时出现且非空，其余情况整键省略），注入复用发布链同一份「曾公开」投影（`readPrevPublishedWorkIds`），不另写第二套读盘。三条约束：① 只增字段（`skill-commands.md` §3.2 第 6 条），既有键名与语义一字不动；② 不复制诊断——每项 `(code, target)` 必在 `conclusions[].diagnostics` 中、不带 `params` / 文案（§3.2 第 5 条）；③ **不改退出码**——升级条目是 warning 级，退出码仍只由 `verdict` 决定（阻塞发生在发布动作，只读命令只陈述「将会被挡」）。§5.2 的「读」增 `dist/<locale>/publish-record.json`（缺失 / 损坏不注入不报错，ADR-0048 同构）；`checks.md` §5 的 `Conclusion` 形状、`packages/checks`、诊断码表全部零改动（ADR-0053 §2） | **已定 2026-10-27（ADR-0053，主会话执行站长对收口批手记 §2.1 的拍板选项 2「只读链必须可观测」）** | ADR-0052 §2.2-1 点名四条链，收口批只接了发布链：升级条目是 warning 级，`check` 的四个出口（diagnostics / counts / conclusions / exitCode）都表达不出「发布时会被逐件挡下」，注入即死代码。手记引的「`checks.md` §5.2」并不存在（§5 是 `Conclusion` 形状），值形状权威在 `skill-commands.md` §5.2 + §3.2，而 §3.2 第 6 条本就允许增字段——真正要裁决的是「不撞第 5 条的形状」与「§5.2 多一项读盘」，故仍需 ADR。字段名取 `wouldBlock` 与 validation 既有的 `blocked` / `wouldBlock` 一对齐，并与 `publish-record.json` 的 `blocking[]`（已发生留档）区分时态 | 低 |
| D-193 | **`publish-record.json` 的 `blocking[]` 增 `origin` 字段**：词表 `'user' | 'rule'`，显式区分用户 `--exclude` 与规则升级导致的逐件排除；既有四键（`code` / `pageId` / `target` / `decision`）名字、类型、语义一字不动，**`decision` 词表不扩**（升级条目仍写 `'exclude'`，处置归 `decision`、来源归 `origin`）；`excluded[]` 不加 `origin`（它是事实清单，「谁决定的」归 `blocking[]`，两处都写就是同一事实两处存放）；旧记录缺该键按 `code === '' ? 'user' : 'rule'` 推断，读取方共用这一个推断函数；`readPrevPublishedWorkIds` 的补集口径不变（ADR-0054 §2） | **已定 2026-10-27（ADR-0054，站长拍板「显式区分」；主会话查证 `build-output.md` §10 已把 `decision` 钉为「用户选择（排除 / 修复后重发）」后回报两种形状，站长二次拍板选独立字段、不扩 `decision` 值）** | 拍板原本建议的 `decision: 'previously-published'` 会把「规则原因」混装进定义为「用户选择」的字段（是语义改写，不只是加值），且原因在 `code` 里已有一份（§3.2 第 5 条反对同一事实两处存放）；`revalidate`（修复后重发）尚未实现，接上时「原因 × 处置」需要两个维度同时表达，双字段天然可组合。不维持现状（手记 §2.3 推荐）是因为「`code` 空串 = 用户排除」这条隐含规则会散落到每个消费方，任何一处忘了就显示错 | 低 |
| D-194 | **显式 `--level publish` 展开为完整检查**：`psb check --level publish` / `psb verify` 的规则集为 save+relation+source+publish 四级，`value.level` 报告展开后的级别集（此前仅 CHK-12 一条）。ADR-0053 的五条决定与三条约束全部不变；`packages/checks` 的 `RULE_LEVELS`、诊断码表、`Conclusion` 形状零改动，展开只发生在 `skill-cli` 的 `resolveLevels`。退出码契约不变（仍只由 `verdict` 决定）；`--only` 仍赢过级别选择；未给 `--level` 的缺省三级不变（ADR-0055 §2） | **已定 2026-10-27（ADR-0055，主会话勘误 ADR-0053 §2.2「`--level` 不动」对既有行为的假设；站长同日拍板「接受，补 ADR 后汇流」）** | ADR-0053 §2.2-3 要求 `wouldBlock` 每项 `(code, target)` 必在 `conclusions[].diagnostics` 里，而依据的 `work.series_single_member` 由关系级 CHK-08 发出——窄口径下该约束与 §3-3 验收互斥，`wouldBlock` 永远为空。`checks.md` §2「发布是独立的一轮完整检查」与 Studio `check('publish')` 既有的四级传参都支持宽口径；§3.4「发布级 1 条聚合规则」是「该级**新增**只有 CHK-12」，不是「只跑 CHK-12」 | 低 |
| D-195 | **页面生命周期四条路由与删除的子页守卫**：`POST /api/content/page`（创建：四类 kind、地址只写源语言、`order` 缺省同级最大 +1、`inNavigation: true` 同锁追加导航条目并回写、拒绝面 = home / title 字素 / `checkAddressFormat`+`RESERVED_ADDRESSES` 复用 / `duplicate-address` / `invalid-parent` / I-07 前缀 / `detail-preset-exists`）、`POST /api/content/page/:id/duplicate`（深拷贝、`withdrawn: false`、`inNavigation: false`、不复制导航、地址逐语言 `-2`/`-3` 自增且超 60 字素拒绝、不改用户文字；原页 home → `invalid-state`、原页 `detail-preset` → `detail-preset-exists`）、`/structure`（12-B S7，改父级致子页 I-07 前缀不合法 → `invalid-state` + 顶层 `children[]`）、`/address`（12-B S7，只改 `project.addresses[locale][id]`，向上 / 向下 I-07 同款校验）四条路由契约一次立全；页面删除增「有子页拒绝」（`has-children` + 顶层 `children[]`），`detached` 的子页分量自此恒空（字段保留兼容）。全部写盘走 `.lock` + 既有 `project-io` 原语，零新增诊断 code；reason token `duplicate-address` / `detail-preset-exists` 先入 ADR-0026 §3 词表再实现，`home-protected` 一并回填（ADR-0056 §2） | **已定 2026-10-27（ADR-0056，站长开工令；授权范围 = Wave 12 任务书 §3）** | 页面搭建是产品主功能（用户 80% 时间），创建 / 复制 / 结构 / 地址没有路由则向导与页面树无处落地；地址与结构牵动 `project.json` 整表，前端拼对象走通用补丁会并发互踩，专用路由锁内收口；删父页让子页 I-07 前缀悬空是破坏性操作，「父先删光子」+ `children` 回显（与合集删除同款）比检查链事后报友好。契约含 12-B 两条是因为地址 / 父页校验必须与创建同源，分两次立契约会留漂移口子 | 低 |
| D-196 | **`/api/state` 投影扩展**：`PageSummary.parentId`（PageSchema 值原样投影）；`WorkSummary.coverAssetId: string \| null`（派生：单图 = `assetId`、组照 = `coverAssetId ?? members[0] ?? null`，沿用字段名）；`PageSummary.inNavigation` 改为按 `Project.navigation` 派生（`navigation.some(e => e.pageId === page.id)`），`Page.inNavigation` 字段保留但不再是权威。导航唯一编辑写入口仍是 `POST /api/save` 的 project 补丁（整表替换），S2 在该分支同锁加 `nav-slot-occupied` 槽位校验与受影响页面 `inNavigation` 回写；页面补丁的 `inNavigation` 键服务端继续接受（S2 起 Studio 不再发送）。`data-model.md` / schema 零改动（ADR-0057 §2） | **已定 2026-10-27（ADR-0057，站长开工令；授权范围 = Wave 12 任务书 §3；任务书 §8.2 的 `coverAssetId` 命名复核项由主会话定为「沿用」）** | 页面树与「有子页」回显拿不到 `parentId`、取材器无封面只能显示文字行是主功能第一步的硬缺口；`inNavigation` 双份是当前真实缺陷——勾选框只写 frontmatter，构建与检查早已以 `Project.navigation` 为准，用户勾了不生效。封面口径（单图唯一素材 / 组照显式封面→首张兜底）在 D-130 已定，投影收进服务端一处防界面各写漂移 | 低 |
| D-197 | **页面 `body` 在 Studio 界面退场，服务器特权保留**：界面不再读写页面 `body`（搭建器改版切片移除正文编辑区、`buildPagePatch` 删 `body` 键），`studio-http.md` §3 的 save `body` 特权一字不改、服务端零行为改动；已存正文不删不改，`GET /api/content/page/:id` 照常读出；作品编辑器的 `body` 读写不动（ADR-0058 §2） | **已定 2026-10-27（ADR-0058，站长开工令；授权范围 = Wave 12 任务书 §3）** | compose / site-runtime 从不渲染页面 body，编辑区留着是误导——写了、保存成功、产物里什么都没有，比没有功能更糟。修成可渲染要动冻结 data-model 与九套模板（任务书 §1.4 排除）；退场 + 特权保留让决定可逆，且 CLI / Skill 场景的页面正文写入不受影响 | 低 |
| D-198 | **保存后预览策略**：保存成功且 `.preview` 过期（`stale`）→ 自动触发一次 `POST /api/build`，进度走既有 SSE、`buildId` 变化刷新 iframe；预览只反映构建产物，不做编辑态实时预览（未保存挂横幅）；构建失败不回滚保存；连续保存合并为「一次在途构建 + 一次补构」。无契约改动（`/api/build`、SSE、预览路由全部复用既有），S5 实现（ADR-0059 §2） | **已定 2026-10-27（ADR-0059，站长开工令；授权范围 = Wave 12 任务书 §3）** | 「每次保存后看到这一页」是搭建器核心循环最后一环（产品句 3），多一次手动构建就多一次打断；边界钉在「保存成功 + 已过期」兼顾本地构建成本与 §1.4 排除实时预览的裁定。失败不回滚是因为保存（数据落盘）与构建（产物生成）是两件事，回滚已落盘保存反而丢数据；合并上限防快速连续保存堆积重复构建 | 低 |
| D-199 | **板块—页面—风格族三层模型**：`StyleFamily` 是风格族；`BlockDefinition` / `BlockVariant` 是来源于站长导出稿的板块模板与变体；`BlockInstance` 是页面内有序实例；`PageComposition` 只是可复制的页面组合配方；`Page.kind` 仍是用途标签，不再决定 DOM 形状。代码与 JSON 禁止新增含义不清的 `template` 字段；旧 `template` / `preset` 只留在兼容读命名空间（ADR-0061 §2） | **已定 2026-10-31（ADR-0061）** | 消除「模板」同时指整站风格和原子板块的歧义；让 101 个导出屏直接成为原子板块，组合只是安装辅助而不是第四层渲染协议 | 中 |
| D-200 | **页面持久化有序板块实例**：新模型的 `Page.layout.mode='blocks'`，`blocks[]` 数组顺序即渲染顺序；实例锁定 `blockId`、`blockVersion`、`variantId`，携带受控 `params` 与类型化 `bindings`。组合安装复制实例，之后独立编辑；族令牌私有化，不增加独立全局 skin 层；用户组合进入项目 Git（ADR-0061 §2） | **已定 2026-10-31（ADR-0061）** | 解决页面删、排、换变体与内容绑定的持久化问题，且不把旧 `modules` 静默吞进新 `blocks` | 中 |
| D-201 | **兼容读与写版本分离**：旧项目 v1 继续只读打开与兼容预览；新模型写入 Project v2 / Page v2；新板块资源使用渲染契约 v3。打开不自动迁移，迁移必须备份、临时副本校验、同锁原子替换，失败恢复原目录；程序遇到更高版本只读拒写（ADR-0061 §2） | **已定 2026-10-31（ADR-0061）** | 兼容旧项目不等于把旧数据重写成新形状，避免一半 v1、一半 v2 与用户无法恢复 | 高 |
| D-202 | **板块资源与渲染隔离**：按普通 DOM 顺序 SSR；板块 CSS 在构建期用 AST 收窄作用域，覆盖 `html/body/:root/*`、Tailwind 全局类、关键帧、ID、字体、`@import` 与 viewport 等污染；字体自托管并按实际字符集/字重子集化；脚本仅作渐进增强，失败不能抹掉 SSR（ADR-0061 §2） | **已定 2026-10-31（ADR-0061）** | 既保持导出稿视觉，又避免 101 份 Tailwind 产物互相污染；隔离不冒充恶意脚本沙箱，无法证明资源安全或视觉保真就不准入 | 高 |
| D-203 | **内容解析与短缺降级**：`compose` 统一解析板块输入与依赖闭包；不复制照片凑固定格，不静默截断 overflow；自然流按源稿声明结束，固定构图缺图只有定义声明并经用户确认的中性不足态可发布；正常零结果使用中性空态；失效引用局部失败、不白屏、不覆盖上一份正式产物（ADR-0061 §2） | **已定 2026-10-31（ADR-0061）** | 让「内容不够」与「引用坏了」成为可追溯状态，保护照片闭包和既有静态站 | 高 |
| D-204 | **中性系统骨架**：导航、页脚、空态、失效态、项目页使用黑白灰中性版本；`chrome.navigation/footer='auto'` 只有显式声明并完整提供该系统能力的板块可替代骨架，装饰性页头/页脚不算；默认不注入旧模板装饰（ADR-0061 §2） | **已定 2026-10-31（ADR-0061）** | 使板块可自由组合而不承担每个板块都提供站级系统能力的隐性前提 | 中 |
| D-205 | **Studio 单一搭建器与风格边界**：组合安装和自由搭建共用同一 `blocks[]` 编辑器；保存后沿用 D-198 触发真实构建预览；原「模板换版」改为板块/风格入口。将来换族不做自动跨族转换，必须显式映射或拒绝；旧整站模板只走历史兼容（ADR-0061 §2） | **已定 2026-10-31（ADR-0061）** | 保留既有页面搭建器心智与真实预览链，不再把整站换版当作唯一组织方式 | 中 |
| D-206 | **旧资产退出与来源门禁**：新建、组合、替换与发布只允许已验收的站长导出源稿；101 个已复刻屏保持 101 个原子板块，先归档再逐项准入。旧九套整站模板、三套自创载体与整页片段退出新路径，仅作历史识别/兼容预览；字节一致不等于来源或视觉验收通过（ADR-0061 §2） | **已定 2026-10-31（ADR-0061）** | 保护来源唯一与只许适配边界，避免把转译、自创或未确认资产伪装成正式板块 | 高 |
| D-207 | **板块诊断登记**：S2 资源契约实现登记三条 source 级 code——`block.invalid_manifest` / `block.resource_invalid` / `block.version_unsupported`（族级清单结构错误复用 invalid_manifest，reason 加 `family-` 前缀）；旧 `template.*` 语义不变（ADR-0062 §2） | **已定 2026-11-03（ADR-0062）** | 资源加载器能按契约输出结构化判定；实现镜像与冻结诊断表同步为 53 条 | 高 |
| D-208 | **资源契约 v3 摘要与来源装配**：族/块清单 digest = 排除 digest 字段后的规范化 JSON（键升序无空白，同 build-output §4.1）SHA-256；资源经宿主装配的 `ResourceSource` 读取，`packages/*` 不读 apps 目录；精确版本快照先以确定性写入计划落地，实际安装接线留给有授权的调用方；设计 C0「快照装进用户项目」提案被 project-layout §15「v3 资源不落用户项目」取代（ADR-0062 §2/§3） | **已定 2026-11-03（ADR-0062）** | 摘要算法单点、包边界不回读磁盘；project-io 与 CLI/Studio 默认行为不变 | 高 |
| D-209 | **core-schema 运行时依赖治理**：允许且仅允许 zod 一个第三方运行时依赖（4.6.7，与 templates 同精确版本）；AGENTS.md 红线对齐为「除 zod 外零运行时依赖」，F4 守卫测试继续把关不得新增；「彻底移除 zod」立项为后续独立切片（回答设计 J3 P6 遗留问题），本轮不实施（ADR-0063 §2） | **已定 2026-11-03（ADR-0063）** | 三处权威口径统一；schema API、S1 迁移、消费者零改动；消除切片排期归主对话 | 低 |
| D-210 | **testing.md 诊断计数对齐**：冻结文档 `docs/dev/testing.md` §3.1 的「50 条 code」引用随 ADR-0062 更正为 53 条；纯计数引用，断言结构与覆盖不变（ADR-0064） | **已定 2026-11-03（ADR-0064）** | 补齐 ADR-0062 登记级联在冻结文档的最后一处遗漏；无测试与实现改动 | 低 |
| D-211 | **skill-commands.md 计数表述去硬编码**：冻结文档 §8 反例 3 与 §9 断言 6 的「46 个/46 条」现行引用改为不硬编码总数的表述（论证力与断言语义不变），S-Q07 等历史记述原样保留（ADR-0065） | **已定 2026-11-03（ADR-0065）** | 断言脚本零改动；后续 code 增减不再使该文档漂移 | 低 |
| D-212 | **W16 S3 AST 适配器依赖**：`@psb/templates` 固定新增 `parse5@8.1.0`、`postcss-selector-parser@7.1.7`、`postcss-value-parser@4.2.0`，只供独立 adapter 子路径使用；不改变生产 loader/registry 准入、apps 包边界或性能预算（ADR-0066） | **已定 2026-11-03（站长批准依赖）** | 结构化改写 HTML/CSS selector/value，规避脆弱字符串前缀；生产调用方不加载适配器依赖 | 中 |
| D-213 | **W16 S3 不可等价适配拒收**：新增源码级 `block.adaptation_unsupported`（error；CSS/selector/at-rule/命名空间无法证明安全等价时），沿用 `{code,severity,params,target}` 与 artifact target；既有资源诊断语义不变（ADR-0067） | **已定 2026-11-03（ADR-0067）** | 适配器可通过标准 `Result` fail closed，不把不可隔离资源误报为成功或普通 IO 错误 | 高 |
| D-214 | **W16 S3 适配诊断并入既有 Result**：`adaptBlock` 对不可安全适配的拒收使用既有 `block.adaptation_unsupported` 结构，经 `Result<AdaptedBlockBundle>` 返回；只覆盖 ADR-0066 §3 冲突句，不接入 checks / validation / 生产 loader（ADR-0068） | **已定 2026-11-03（站长确认方案 A）** | 统一冻结诊断契约与适配失败面，不造并行错误类型或用户可见句子 | 高 |
| D-215 | **W16 S4 P2 采用方案 A**：正常零结果使用中性空态；固定构图低于 `min` 默认阻止页面发布，只有块声明允许、用户明确确认且 `acknowledgedDigest` 绑定块版本/输入绑定/source snapshot/`min` 策略时才允许 `neutral-insufficient`；preferred 不足为 warning，overflow 不静默截断（ADR-0069） | **已定 2026-11-04（站长选择方案 A）** | 18 图只有 3 张时不复制、不随机抽取、不改构图；确认变化即失效；不授权 S5 渲染或中性骨架 | 高 |
| D-216 | **W16 S4 内容诊断登记**：新增 `block.incompatible`、`block.params_invalid`、`block.binding_missing`、`block.content_insufficient`、`block.empty`、`block.overflow`、`block.fallback_unconfirmed`，统一遵守四字段诊断形状、现有 target kind 和双语查表（ADR-0069） | **已定 2026-11-04（ADR-0069）** | 内容解析、引用守卫和发布数量规则有可追溯 code；v1/v2 兼容、S3 quarantine 与生产 registry 不变 | 高 |
| D-217 | **W16 S4 quantity thresholds**: variant-level `contentRequirements` may declare non-negative `minItems`, `preferredItems`, and `maxItems` with monotonic ordering; omitted values are not inferred, and `inputs[].cardinality` remains rejected (ADR-0069) | **已定 2026-11-04（ADR-0069）** | Keeps fixed-layout minimums and natural-flow preferences in one variant-owned contract without duplicating input declarations | 中 |
| D-218 | **W16 S4 snapshot 与页面输入接口**：同一只读 snapshot 驱动解析、检查、预览输入和构建；按页实际字段与资源归五 scope；产物提升前漂移即拒绝，review-only 不构成生产准入 | **已定 2026-11-04（ADR-0070）** | 固定 S5 消费接口，保留 v1 清单与 renderer，避免全量索引使无关页面失效 | 中 |
| D-219 | **W16 S4 审查态内容叠加**：用户授权独立 85 块声明，复用既有 inputs/contentRequirements；原始/适配证据及真实标记核验后只投影 review-only，独立 block-review 入口（ADR-0071） | **已定 2026-11-04（用户明确授权）** | 不改 S3 资产、不接入 16 个拒收项、不注册生产；固定索引与循环分开，详情 members 数量按实际图片计算 | 中 |
| D-220 | **W16 S5 版本分派与产物 v2**：项目 1/2、资源 3、旧渲染 1、产物 1/2 独立；同一 S4 快照驱动 SSR/检查，按页资源与提升前重检，review 仅隔离预览（ADR-0072） | **已定 2026-11-04（本阶段机制授权）** | 不改 v1 或 P3 退出政策，正式构建拒绝 review-only | 高 |
| D-221 | **W16 S5 中性骨架与增强生命周期**：沿用 P2-A/D5，能力声明决定替代；受审 ESM 按模块摘要/实例初始化，失败和清理保留 SSR，12 原脚本继续排除（ADR-0072） | **已定 2026-11-04（本阶段机制授权）** | 不承诺 DOM 安全沙箱，不批准原脚本、字体或实际资产生产准入 | 高 |
| D-222 | **W16 S6 Studio 生产目录读取**：新增只读 `/api/blocks` 与 `/api/compositions`，返回复用现有 schema 的已验证声明/配方；仅从宿主配置生产根读取，族与块声明须 approved，quarantined 目录为空（ADR-0073） | **已定 2026-11-05（用户选择方案 1）** | 不改变准入、PageDraft/v2 保存或 D-198 构建；当前黑金 0/0/0 如实为空，不新增第二风格入口 | 中 |
| D-223 | **W16 S6 Studio 共享只读读取面**：Studio 通过 `skill-cli` / `templates` 根门面复用既有容错读盘与生产族目录装配，不复制 schema 或准入逻辑（ADR-0074） | **已定 2026-11-05** | 只扩公开转口，不改诊断、锁、项目格式、生产准入或构建链 | 低 |
| D-224 | **W16 S6 显式 v2 编辑写入与宿主资源**：`block-project` 用途严格解析 v2，同锁保存复用 S4 解析器；检查/构建/保存消费宿主生产族根（ADR-0075） | **已定 2026-11-05** | 不复制资源入用户项目，不升级默认写权限，不新增发布政策 | 中 |
| D-225 | **W16 S6 用户组合与显式升级入口**：组合按声明导出输入槽，迁移计划绑定根与源摘要；v2 会话锁显式授权（ADR-0076） | **已定 2026-11-05** | 复用原事务与命令，不决定 P3/P4 | 中 |
| D-226 | **W16 S6 预览资源挂载**：同一 SSR 接收宿主 previewBasePath，按语言生成资源链接；源文件与生产构建不变（ADR-0077） | **已定 2026-11-05** | 真实产物预览，不增前端 renderer | 中 |
| D-227 | **W16 S7 P3 旧项目读取与升级政策**：v1 维持只读，v2 升级必须显式确认；兼容窗口与退场条件明确前不移除 legacy 读取入口或必要历史资源，窗口未定记为发布阻断项（ADR-0078） | **已定 2026-11-08（站长确认保守方向）** | 不改代码、默认写入、旧资产删除或生产准入；窗口时长不得推定 | 中 |
| D-228 | **W16 S7 P4 官方组合名单门槛**：来源、许可和资产审核完成前不发布官方组合名单；生产 registry 保持 `quarantined` / 0 compositions，不虚构审核结果（ADR-0078） | **已定 2026-11-08（站长确认保守方向）** | 不阻用户自建组合与中性骨架；不等于生产准入或 W16 终验 | 中 |
| D-229 | **W16 S7 P3 迁移 preimage 持久化、专属 Git 历史与显式恢复**：preimage 落 `migrations/<id>/preimage` 并随用户项目 Git 历史保留；迁移成功后经隔离 index 自动生成不夹带既有暂存的专属提交，「盘面完成 / 审计完成 / Git 已记录」三层各自裁决；Studio 只读检测与显式确认恢复；第三种编辑覆盖前全量预检整体阻断（`migration.edit_conflict`）（ADR-0079） | **已定 2026-11-16（用户 AAAA 授权，实现落地）** | 跨机恢复仍记 unknown；不做逐项覆盖选择或冲突比较编辑器；开发树不提交 | 高 |
| D-230 | **W16 S7 P5 系统字体与本地图标派生**：85 个已适配块的未随附字体（`Space Grotesk`）与 Material Symbols 图标 token 走显式启用的确定性派生层（系统字体栈 + 本地 SVG 几何，逐声明/逐元素处理，未知 token 整体失败）；派生是用户批准的新派生版本，不改 `fontStatus` 语义、不闭合来源/许可事实；产物物理隔离于 `review-assets/`，不进生产 loader/registry/打包闭包（ADR-0080） | **已定 2026-11-17（用户确认方向，实现落地）** | 不下载/打包/外链字体；不称源稿像素还原；ADR-0078 生产门槛不变 | 高 |
| D-231 | **W16 S7 P5 本地生成图示例资产**：本机生成图只作显式标注的示例内容进独立示例项目（预览级派生图入仓、54 张来源全量清单、源目录只读、原图不进仓不进安装包）；示例站走既有正式模板与构建函数，属用户自建组合范畴（ADR-0078 §3.4），不构成生产准入（ADR-0080） | **已定 2026-11-17（用户确认方向，实现落地）** | 不写死机器路径进可分发产物；不冒充真实作者经历；P4 矩阵不改 | 中 |
| D-232 | **W16 首发唯一现行板块项目格式**：新建直接写现行 v2，不经过 v1；v1 只属开发历史，保留防误写与证据；仅取代 D-227 的兼容窗口/旧版退出作为发布前置，P4 素材准入不变（[ADR-0081](adr/0081-w16-first-release-single-project-format.md)） | **已定 2026-11-19（站长确认方向）** | 首发只支持现行架构；不删除历史文件，不放行生产 | 高 |
| D-233 | **安装版独立建站，源码与 AI 共用同一站点目录**：桌面直接新建，不要求克隆、GitHub 或预装 Git；一应用多站，每次编辑一站；站点带 Skill，命令由工具提供，源码可不经 EXE 使用（[ADR-0082](adr/0082-w16-first-release-entry-and-compat-retirement.md)） | **已定 2026-11-19（站长确认目标）** | 必须验证跨入口同格式、实际命令可用和安全切换；非验收通过 | 高 |
| D-234 | **源码命令接通 v2 内容创建（仅两项）**：仅 `content collection create` 与 `content work create` 在严格合法 v2 上写 `content/works/*.md` 与 `content/collections.json`，`content list/show` 读 v2；`project.json` 字节不变，其余写动作、默认写入上限（v1）与冻结原文不变（[ADR-0083](adr/0083-w16-first-release-v2-content-create.md)） | **已定 2026-11-19（D-232 第 4 条的首发缺口修补）** | 不放开删除/撤下/取回/link/导入/Studio/桌面等写面；不构成 v2 默认写入完成 | 高 |
| D-235 | **放行 Studio 导入在合法 v2 项目写入素材链（只导照片，自动记录索引）**：仅 `POST /api/import/apply` 在严格合法 v2 上经 `block-project` 用途写 `assets/originals/`、`assets/public/` 缩略图、`content/assets.json` 整份重写，并以隔离 index 追加一笔只含该索引的提交；`createWorks:true` 取锁前按 `usage` 拒绝，导入不建作品；复用原件前实算 SHA-256，字节不符即 `precondition / invalid-state`，不覆盖坏原件、不写成功索引；重复导入先复核索引原件且零提交；自动记录失败回滚索引。scan/thumb 只读，v1 与未知版本维持拒绝，`SUPPORTED_SCHEMA_VERSION=1`、锁内版本门（第二道防线）与其他写动作不变；**D-234 的「不放开导入」边界自本决策起放宽为 Studio 导入一项**（[ADR-0084](adr/0084-w16-first-release-studio-v2-import.md)） | **已定 2026-11-20（D-232 第 4 条首发链路的导入缺口修补，Stage B 返修候选待独立验收）** | 不放开 Studio 建作品/建合集/读取层、删除/撤下/取回/link/桌面/切站/预览导出；不构成 v2 默认写入完成；旧稿「索引前失败重导即可自愈」「导入可选建单图作品」两条结论作废 | 高 |

| D-236 | **Studio 导入的 Git 边界与失败分界（第二轮返修）**：只写站点自有仓库（`rev-parse --show-toplevel` 必须等于站点根），无自有 `.git` 时即使上级目录是仓库也在写前拒绝（父仓 HEAD/index/暂存/文件零变化）；新增只读预检 `gitPreflightIsolatedCommit`（HEAD、真实 `index.lock`、`content/assets.json` 暂存/工作目录干净），`path-dirty` 按 `precondition / invalid-state`、其余 Git 不可用按 `env`，均发生在复制原件与读索引之前；`GitIsolatedCommitError` 带 `headUpdated`/`commitId`，HEAD 更新后的真实 index 刷新失败**不回滚已提交导入**、按成功返回，`verify-failed` 不回滚但报 env，外部 HEAD 变化只回滚本次索引、不 reset 不删他人锁（[ADR-0084](adr/0084-w16-first-release-studio-v2-import.md) §6） | **已定 2026-11-20（D-235 第二轮返修，候选待独立验收）** | 不改变 D-235 的放行范围；不自动对齐被弄脏的真实 index（下次导入预检拒绝）；不放开其他写面；补丁基线更正见 ADR-0084 §6.5 | 高 |
| D-237 | **Studio 导入的 HEAD 后安全收尾与目标路径四态判定（第三轮返修）**：`update-index` 只在 `index.lock` 冲突时有界重试（50/150ms，共三次，不删他人锁），成功后用 `diff --cached --quiet` + `diff --quiet` 校验工作目录/暂存区/HEAD 对索引一致；HEAD 已更新但无法对齐时**不按成功返回**、不回滚已提交索引，报 `env` 并写 `.txn/studio-import-pending.json`，下一次导入预检用新增 `gitAlignIndexToCommit`（祖先校验 + `ls-tree` + `--cacheinfo` + `diff --cached` 验证）自愈；预检区分目标路径「不存在（允许）/存在未跟踪（`path-conflict`）/已跟踪干净（允许）/已暂存或未暂存修改（`path-dirty`）」，后两者均按 `precondition / invalid-state` 提前拒绝，写索引前二次预检兜 TOCTOU（[ADR-0084](adr/0084-w16-first-release-studio-v2-import.md) §7） | **已定 2026-11-20（D-235 第三轮返修，候选待独立验收）** | 改写 D-236 中「HEAD 后刷新失败按成功返回」与「不自动对齐真实 index」两条；仍不删他人锁、不 reset、不移动/覆盖外部 HEAD；不放开其他写面 | 高 |
| D-238 | **待对齐状态不得被后续产品提交绕过、也不得覆盖用户改动（第四轮返修）**：待对齐标记升 v2，记录提交前真实 index 对目标路径的快照 `indexBefore`；`gitAlignIndexToCommit` 只在「待对齐提交仍是 HEAD 祖先、HEAD 与该提交的目标路径 blob/mode 一致或 index 已对齐、当前暂存条目仍等于 `indexBefore`、工作目录字节等于 HEAD blob」时自动对齐，否则 `path-conflict` 保留现场；新增共享模块 `packages/skill-cli/src/import-pending.ts`，`content collection create` / `content work create` 在读写前、`commitChanges` 在 `status` 前调用同一门，冲突按 `precondition / invalid-state`（path=`content/assets.json`，退出 2），Git 层失败按 `env`（退出 4）；Studio 导入预检复用同一模块（[ADR-0084](adr/0084-w16-first-release-studio-v2-import.md) §8） | **已定 2026-11-20（D-235 第四轮返修，候选待独立验收）** | 只收紧待对齐状态的消费边界；仍不删他人锁、不 reset、不移动/覆盖外部 HEAD；不覆盖用户暂存或工作目录；不放开其他写面 | 高 |
| D-239 | **真实 index 条件写入（第五轮返修）**：产品对真实 Git index 的每一次写入（导入收尾刷新、待对齐恢复对齐）都改为条件写入——先独占创建 `.git/index.lock`（被占用即让位，保持 50/150ms 有界重试，不删他人锁），在持锁状态下用 `git ls-files --stage` 证明目标路径的预期旧值仍成立（收尾 = 提交前快照 `indexBefore`；对齐 = 已验证遗留条目；无条目 = 必须仍未跟踪；未合并条目视为不成立），再把基于已验证状态的影子索引经 `update-index --cacheinfo` 更新并原子改名安装；预期旧值不再成立即 `path-conflict`，用户暂存、工作目录、已有提交与待对齐现场原样保留并明确阻断。收尾失败仍按「HEAD 已更新」口径落 v2 标记报 `env`，恢复失败由下一次导入预检显式 `precondition / invalid-state`（[ADR-0084](adr/0084-w16-first-release-studio-v2-import.md) §9） | **已定 2026-11-21（D-235 第五轮返修，候选待独立验收）** | 只改真实 index 写入方式；不加重试次数、不做锁外取证；仍不删他人锁、不 reset、不移动/覆盖外部 HEAD；不放开其他写面 | 高 |
| D-240 | **本地导出（ZIP）接通合法 v2、只打包正式产物目录、打包前复核新鲜度**：仅 `psb export` 与 `POST /api/export`（共用 `runExport` 单一实现，ADR-0050 §2.2 不变）在严格合法 v2（`schemaVersion=2`）上放行；v1/未知/未来版本 `version` 信封退 6（对齐 D-234 的 content 口径），读不出版本的 `project.json` 按 `precondition/invalid-state` 退 2；打包范围收窄为 `dist/` 下非点开头一级语言目录且须含 `site-manifest.json`（schemaVersion=2 且 purpose=production），零正式目录即 `dist-missing`；`build-index.json` 与 `.preview/.trash/.staging` 一律不进包；打包前只读重算五 scope 指纹与 manifest 的 sourceFingerprints 比对（`computeSourceFingerprints`/`computeBlockPageFreshness` 唯一实现），不 fresh 即按 `invalid-state` 拒绝，不给旧产物贴新标签；Studio 侧拒绝路径清理空 `exports/` 目录、成功后幂等补 `.gitignore` 的 `exports/` 行（履约 project-layout.md:72），CLI 侧维持不写项目文件（ADR-0037 §6 第 4 条的 CLI 侧归属仍开放）；载荷 `{out,files,bytes}` 与命令纪律（不联网不构建不取锁不提交）不变（[ADR-0085](adr/0085-local-export-v2.md)） | **已定 2026-11-21（F1-B 第 4 步构建导出，D-232 唯一服务版本=v2 的导出缺口修补）** | 不放开 v1 导出、不自动构建、不动预览/正式分离、不新增诊断 code 或 reason 键、不改 studio-http.md §3 载荷形状；zip 是否含 publish-record/.trash 在 v2 侧定案（不存在/不进包），CLI 侧 .gitignore 行归属仍开放 | 高 |
| D-241 | **init 默认写一张可编辑的首页骨架**：`psb init` 新建 v2 站时写 `content/pages/<ULID>.md` 一张——`kind='home'`、`title` 固定角色名（源语言 zh 开头→「首页」，否则 "Home"）、`intro` 每语言空串、`inNavigation: false`、`parentId: null`、`order: 0`、`withdrawn: false`、`layout` 空 blocks + neutral chrome；`project.addresses` 对 init 声明的**每一个**语言写 `{ [首页id]: 'index' }`，`navigation` 仍 `[]`；幂等比较只比 init 拥有的投影（`schemaVersion/site/settings`），首页 ULID 每次生成必不同、不计入比较面；写盘发生在样式族准入拒绝门**之后**（门失败仍零文件零 `.git` 零 `.lock`），首页文件计入 `written` 清单随既有失败回滚，首笔提交自然带上（[ADR-0086](adr/0086-w16-f1b-homepage-default-and-succession.md)） | **已定 2026-11-22（F1-B 首页批；站长五条首页产品规则 + closure-1 REPORT §7.2 语言根 404 实测缺陷）** | 空站连站点入口都没有是实测缺陷不是设计取舍；逐语言写地址是 D-021 地址按语言分池（P-3）下唯一不回退口径——只在源语言写则其余语言根照样 404、缺陷没修完；空骨架 + 固定角色名不伪造公开内容（M09-R04 精神，规则 4 禁伪造照片/作者介绍/「敬请期待」）；不自动入导航（M05-R02 与首发红线）；命令面零新增、不新增诊断 code、不做「home 至多一个」构建期强校验（直接改文件造多首页仍是检查链盲区，如实记录）；v1 站行为零变化 | 中 |
| D-242 | **页面接任首页 = kind 交换 + 入口语言地址换绑**：「接任」是一次显式确认操作——把目标普通页（`about/gallery/custom`、未撤下、根级且无子页）与现有首页两张页面文件的 frontmatter `kind` 互换，`project.addresses` 随之换绑（新首页在站点入口语言持 `index`，原首页让位 `index-2` 系空闲地址——让位候选在同池全量地址表顺延不因占用拒绝、仅超 I-02 上限拒绝；集合内缺地址语言补 `index`＝在该语言发布；集合外地址不动；原首页不存在或不持 `index` 时集合取目标页已持有地址的语言、合并空集即拒绝）；导航/标题/简介/正文/排序/父子关系一概不动，原首页回普通页不丢内容；写入口唯一 = Studio `POST /api/content/page/:id/set-home`（`confirm: true` 路由层先验），锁内三文件原子写 + 失败补偿（写盘前读入原字节，任一步失败恢复原状，不留双首页/无首页/半切换）；`detail-preset` 与合集不可接任；原首页带子页（回顶层 `children`）、双 home 脏盘面、入口语言空集、根地址冲突一律 `precondition/invalid-state` 拒绝并保留原状态（[ADR-0086](adr/0086-w16-f1b-homepage-default-and-succession.md)） | **已定 2026-11-22（F1-B 首页批；站长五条首页产品规则选定路线甲）** | 路线乙（`ProjectV2.homeId` 项目级指针）放弃——`kind: 'home'` 不可能同时退役（五类版式契约、D-085 保留字豁免判定键、v1 渲染找首页依据），留 kind 又加指针是双真相必然分叉，且冻结模型变更横跨五层判定点；kind 交换让既有全部消费面（删除保护/保留字豁免/产物落根/界面判定/建页白名单/复制禁令/发布排除/页头站名链接）自动跟着新首页走，零字段零 schema 变化；三文件锁内原子写 + 补偿有建页/复制页同锁先例承接；界面入口按同一判据先隐藏（含「当前首页带子页时全部行不出现」），服务端拒绝面保留作直调兜底 | 高 |
| D-243 | **接任板块兼容预校验（写入前拒绝并逐页指名）**：`set-home` 预校验链增补一步——按站点样式族 block manifest 的 `pageKinds`（与构建链 `resolve-blocks` 同一份声明、同一判据，不另立权威）校验目标页已挂板块在新 kind `'home'` 下、原首页已挂板块在新 kind `'custom'` 下是否全部可渲染；任一不兼容 → `precondition/invalid-state` + 信封顶层 `incompatible: { pageId, blocks[] }[]` 逐页指名，零写盘（红 1 首败修复：接任只换 kind 不动板块，此前对板块失明，接任成功但构建必以 `block.incompatible`/page-kind 退出 1）；家族目录加载失败按既有 env 信封透传、`site.styleFamily` 在目录中找不到或板块实例无声明（脏盘面）一律按不兼容拒绝——无法证明兼容就不放行；兼容双页照常放行，两页板块与内容字节不动（[ADR-0087](adr/0087-w16-f1b-homepage-takeover-block-guard.md)） | **已定 2026-11-22（F1-B 首页批返修；站长红线：不删板块/不改通用/不放宽构建校验/不绕保存，无法安全接任须写入前拒绝并指名）** | 「角色=地址」拆法放弃——`kind='home'` 是删除保护/保留字豁免/界面判定/建页白名单/复制禁令/发布排除一整串消费面的单点判据，拆开要动冻结契约多处且保存级 `address.reserved_word` 会把持 index 的非 home 页打成永久红盘面；板块迁移/放宽构建校验被红线明令禁止；判据必须与构建链同源，另立清单即红线 2 的双权威 | 高 |
| D-244 | **站点入口地址写面守卫**：改址路由（`POST /api/content/page/:id/address`）校验链增补——该页在该语言当前持 `index`（当前首页的语言根）时拒绝改走，`precondition` / 专用原因 `entry-address-protected`，界面按专用文案说明「这是站点入口地址，更换首页请用设为首页」；在版本门与 locale/格式/保留字校验之后、占用与 I-07 之前，锁内零写盘；保留字校验不放宽（`index` 仍不可经改址路由赋给任何页面），接任路由仍是唯一换绑写入口，接任前遗留的「首页地址已改走」脏盘面走接任路由既有入口语言集合回退分支修复（红 2 首败修复：改走成功但构建退出 0 且 `dist/<lang>/index.html` 缺失、改回被保留字拦死；构建侧跳转存根不套根特例、无「每语言根页存在」检查，故守卫必须在写面）（[ADR-0087](adr/0087-w16-f1b-homepage-takeover-block-guard.md)） | **已定 2026-11-22（F1-B 首页批返修；studio-http §5「接任路由是唯一换绑写入口」的写面落实）** | 「首页改回 index 放行」（复现取证建议）否决——那是第二个换绑写入口，与唯一写入口口径矛盾且借机扩展能力；守卫只拦「现持 index 改走」一个动作，普通页与已让位地址（index-2 系）照常可改 | 高 |
| D-245 | **桌面启动页只在「无 `--project` 且无有效最近项目」时出现**：`boot()` 仍按 `--project` → 最近项目解析，两者都有时直接开会话、不经过启动页；否则显示 560×460 启动页，含「新建站点」「打开站点」两个按钮与状态区，安全配置与主窗口一致（`contextIsolation`、`sandbox`、同一 preload、拒绝导航与新窗）。新建/打开的取消、目录不合格、初始化失败都留在启动页并恢复按钮；启动/重启路径失败仍弹框退出，只有启动页路径把结构化错误留在页面。运行中不提供新建/切站菜单（多站切换留给后续批次）。运行环境判定统一为 `app.isPackaged && process.defaultApp !== true`，修复 Electron 44 经 `electron.exe <appDir>` 启动时 `isPackaged` 误报导致开发态分流错误的继承回归（[ADR-0088](adr/0088-w16-f1b-desktop-single-site-init.md)） | **已定 2026-11-22（F1-B 第三批首片；站长选定「仅无最近项目时显示启动页」）** | 「总是显示启动页」否决——会让既有 `--project` 与最近项目自动打开多一步；「运行中加新建/切站菜单」不在本片范围，双站安全切换需单独设计；不用原生选择器替代启动页——那正是原基线「只能打开已有站」的缺口 | 高 |
| D-246 | **桌面新建与源码初始化共用同一 `runInit`**：壳不复制骨架逻辑、主进程不 import `packages/*`；开发态 `process.execPath` 跑 `<repo>/scripts/psb.mjs init --root <abs> [--name <basename>]`（cwd=仓库根、`ELECTRON_RUN_AS_NODE=1`、继承 `PSB_PRODUCTION_STYLE_FAMILIES`），安装包跑 `<resources>/kernel/server.mjs --init-mode init …`（cwd=目标父目录、`INIT_CWD`/`PSB_BUILTIN_TEMPLATES`/`PSB_PRODUCTION_STYLE_FAMILIES` 指向 `resources/`）；两条路最终都调 `@psb/skill-cli` 的 `main`→`runInit`，`--init-mode` 是内核内部模式、不新增依赖、不改 `--project` 路径与打包布局。站点名取目标文件夹 basename，空 basename（盘符根）交给 `runInit` 默认名。格式对照实测：同受控风格、同名站点下目录/文件集合、`project.json`（归一首页 id 后）、版本清单、16 份 Skill、`git ls-files` 与 1 次首提交一致，唯一差异是桌面进入编辑器产生的 `.studio/session.json`（被 init 的 `.gitignore` 忽略）（[ADR-0088](adr/0088-w16-f1b-desktop-single-site-init.md)） | **已定 2026-11-22（F1-B 第三批首片）** | 在壳里重写一套骨架（双权威必然分叉）否决；让壳直接 import `packages/*` 否决（违反 D-144 包边界）；给内核算第二套公开命令否决（命令面零新增）；开发态强制用户装 pnpm/Node 否决（Electron 自带 Node 足够） | 高 |
| D-247 | **新建失败保护与「不做无历史降级」**：目标只接受缺失或空目录——已有 `project.json` 引导改用「打开站点」，非空目录在 spawn 前拒绝、零字节写入；成功条件不是退出码 0，而是写后复核 `project.json.schemaVersion===2` + `.git/HEAD` 指向真实 ref + `git rev-list --count HEAD===1`（退出码 0 但信封丢失时同样复核，通过才认）；任何失败不得以无 Git 历史的骨架冒充成功。超时（180 s）先 `killTree`，只删 pid 匹配本轮子进程的 `.lock` 并按启动前形态清回；普通失败信任 `runInit` 自身回滚，桌面只复核空/无锁；创建成功但编辑器启动失败时保留站点并提示用「打开站点」重试。错误按 `errorKind`/`reason`/`stderrTail` 映射稳定 code + 中文消息（[ADR-0088](adr/0088-w16-f1b-desktop-single-site-init.md)） | **已定 2026-11-22（F1-B 第三批首片；ADR-0082 红线「不准用无历史的静默降级」）** | 只认退出码 0 否决（信封丢失或半成品会被当成功）；失败后删整个目标否决（目标允许用户原有空目录，只清本轮写入）；无 Git 时建「无历史站」否决（ADR-0082 明令禁止）；超时后留锁否决（下一轮无法继续） | 高 |
| D-248 | **随包 Git 未定，本片只做进程 PATH 隔离并按阻断记录**：不实现随包 Git、不引入 `isomorphic-git`；首提交继续用 PATH 上的系统 Git 与机器级 `user.name/user.email`。失败对照只在 Electron 测试进程内把 PATH 置空，证明无 Git 时按 `git-unavailable` 失败、目标回滚为空、无 `.lock`、启动页可用；不改系统级 PATH、不改任何 Git 配置、不写 HKCU/HKLM。安装包测试产物只复制 `win-unpacked` 到仓库外临时目录并只向副本注入受控风格，生产登记与仓库风格库零改动。不得据此声称「无预装 Git 的干净 Windows 已实测通过」——随包 Git 的来源/许可/体积/升级责任与「无 Git 或无身份时」的产品处置仍待主对话拍板（[ADR-0088](adr/0088-w16-f1b-desktop-single-site-init.md)） | **已由 D-251 接替（2026-11-22；原阻断记录保留）** | 「静默用无历史骨架」否决（ADR-0082）；「擅自改系统 Git 配置/全局身份」否决（任务书明令）；「本片自行引入 isomorphic-git」否决（来源/许可/行为差异未评估，且会绕开站点历史契约）；「只做进程 PATH 隔离却对外宣称已满足无预装 Git」否决（证据口径造假） | 高 |
| D-249 | **超时清理必须先确认写进程退出、再证明对象归属**：终止改为 `terminateTreeAndWait(child, 10s)`（先挂 `close` 再 `killTree`，与超时竞速）；退出无法确认 → `timeout-unconfirmed`、零删除、保留现场并提示手动检查目标目录与 `.lock`。确认退出后才清理且逐项证明归属：`.lock` 仅当 `pid` 等于本轮子进程、`host` 本机、`startedAt` 落在本轮 spawn 附近（±5 s）才释放，否则 `foreign` 原样保留；目录启动前缺失且现在为空才 `rmdir`，非空保留并跑成功复核探针（合法 v2 才按成功处理）。桌面 spawn 时净化外部 Git 定位变量（`GIT_DIR`/`GIT_WORK_TREE`/`GIT_INDEX_FILE`/`GIT_OBJECT_DIRECTORY`/`GIT_ALTERNATE_OBJECT_DIRECTORIES`/`GIT_COMMON_DIR`/`GIT_NAMESPACE`/`GIT_PREFIX`/`GIT_CEILING_DIRECTORIES`/`GIT_DISCOVERY_ACROSS_FILESYSTEM`/`GIT_AUTHOR_*`/`GIT_COMMITTER_*`）（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md)） | **已定 2026-11-22（F1-B 第三批首片返修；红证：超时窗口内他人文件与外部 `.lock` 被误删）** | 「发出 killTree 就清目录」否决（终止请求不等于已退出）；「按目录形态一律清回」否决（不证明归属即误删）；「等待也无上限」否决（拿不准时保留现场比猜测删除安全） | 高 |
| D-250 | **init 取锁失败零回滚；失败清理只收回可证明属于本轮的对象**：`runInit` 返回 `locked` 后不删文件、不删 `.lock`、不删目录；持锁后空目录复检忽略本轮刚写的 `.lock`，发现文件/非空即 `InitAbort`，外层按失败返回且不触发回滚。独立失败才清理：逐文件 SHA-256 复核后才删（被替换则保留）、`.git` 仅本轮创建才删、`PROJECT_LAYOUT` 与 `.agents` 目录按深度倒序仅 `rmdir` 空目录、根目录仅本轮开始前缺失才 `rmdir`（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md)） | **已定 2026-11-22（F1-B 第三批首片返修；红证：取锁失败后他人文件与锁被回滚删除）** | 「取锁失败也走统一回滚」否决（未持锁就没有删除他人对象的资格）；「失败一律删根目录」否决（目标是用户原有空目录）；「按文件名删写入清单」否决（同名文件可能已被替换） | 高 |
| D-251 | **随包 MinGit 作为应用私有运行时（接替 D-248）**：锁定 Git for Windows `v2.55.0.windows.5` 的 `MinGit-2.55.0.5-64-bit.zip`（38,989,688 字节，SHA-256 `56d7b226…d908e96e`），清单 `apps/desktop/vendor/mingit.json`，`fetch-git.mjs` 校验后解压到 `build/git` 并入 `resources/git`；支持 `PSB_MINGIT_ZIP` 离线源。许可 GPL-2.0-only、包内实际文件为 `LICENSE.txt`，`THIRD-PARTY-NOTICES.txt` 记录来源/指纹/许可位置。解析顺序 `PSB_GIT_EXECUTABLE`（必须存在）→ 打包态 `resources/git/cmd/git.exe` → 开发态 PATH；不改系统 `PATH`、不改用户 Git 配置或其他仓库、不因用户后装 Git 切换；`runGit` 用 `extendEnv:false` 删除外部 `GIT_*` 定位变量、设 `GIT_TERMINAL_PROMPT=0`，保留 `GIT_CONFIG_GLOBAL`/`GIT_CONFIG_SYSTEM`。缺失或不可执行按 `env` 失败并带「随包 Git 不可用：<路径>」，桌面映射为安装组件损坏提示。升级只改清单与 notices 后重跑 `fetch-git`；打包断言六项必需资源（`git.exe`、`LICENSE.txt`、notices、`kernel/server.mjs`、`ui/index.html`、`bin/psb.cmd`）（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md)） | **已定 2026-11-22（站长拍板随包 Git；F1-B 第三批首片返修）** | 「继续依赖系统 Git」否决（ADR-0082 要求不预装 Git 可用）；`isomorphic-git` 否决（行为差异与历史契约未评估）；「修改系统 PATH 或用户配置」否决（污染用户环境）；「缺失时静默回退系统 Git」否决（换来源会掩盖安装包损坏） | 中（升级只换清单版本与指纹） |
| D-252 | **提交身份按命令作用域，应用提交不依赖用户签名环境**：首笔提交（`runInit`）显式用应用身份 `PSB 摄影建站工具 <psb@localhost>`；后续正式记录在用户 `user.name`/`user.email` 都非空时沿用用户身份，否则回退应用身份；两种都用 `git -c` 只作用于该条命令，不写仓库本地配置、不改全局配置。每条应用提交带 `-c commit.gpgsign=false`（随包 MinGit 无 `ssh-keygen`，用户全局 SSH 签名会让提交失败），只禁用该命令签名。每站标准 `.git` 与独立历史，首次建站恰一笔首提交；用户后装系统 Git 打开同一目录可读原有提交，无需重建或迁移（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md)） | **已定 2026-11-22（F1-B 第三批首片返修；打包态首败 `cannot spawn ssh-keygen`）** | 「要求用户先配 Git 身份」否决（普通用户不该被 Git 配置挡住）；「写仓库 local config」否决（会留应用痕迹并覆盖用户选择）；「全局关闭签名」否决（改用户环境） | 中 |
| D-253 | **正式命令入口与 AI 协作说明**：安装包提供 `resources/bin/psb.cmd`——`ELECTRON_RUN_AS_NODE=1` 调 `resources/kernel/server.mjs --cli-mode`，内核 `ensureBundledGit()` 注入随包 Git 与模板/风格族路径；支持 `--root` 明确站点根，复用既有 check、写锁与正式历史规则，不另造历史库、不提供通用 Git 透传。批处理必须 CRLF + 纯 ASCII（cmd 按 OEM 代码页读脚本，UTF-8 中文注释在管道输出下被切碎执行，首败 `'核' is not recognized`；中文 exe 名用通配符解析），`.gitattributes` 固定 `*.cmd`/`*.bat` 为 `eol=crlf`。桌面设置页提供本机生成、可复制的「AI 协作」说明（站点绝对目录、完整命令示例、退出码 3 / `errorKind "locked"` 冲突处置），不写入站点；随站点交付的 Skill 与版本清单保持可移用（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md)） | **已定 2026-11-22（F1-B 第三批首片返修；实链 `psb.cmd check` → `content collection create` → 桌面重开读到）** | 「另造站点级 CLI 或历史库」否决（双权威）；「提供 `git` 透传子命令」否决（绕开检查与写锁）；「把中文写进 `.cmd`」否决（代码页切碎实测）；「把 AI 说明写进站点文件」否决（机器绝对路径污染可移用项目） | 中 |
| D-254 | **init 回滚在写锁内，`.git` 删除必须有所有权证明（收紧 D-250）**：`writeSkeleton` 的失败回滚移进 `withWriteLock` 回调，回滚完成后才抛错、才释放锁；`git init` 成功后立即快照 `.git`（每个文件相对路径 + 大小 + SHA-256，目录 `dev`/`ino`/`birthtimeMs`）。失败时先核对目录身份，一致才原子重命名为 `.git.psb-rollback-<hex>` 并逐文件比对；仅当「快照内文件全部存在且逐字节相同」且「新增路径仅 `index`、`COMMIT_EDITMSG`、`objects/**`」才删除隔离目录，`config`/`info/**`/`hooks/**`/`HEAD`/`refs/**`/`logs/**`/`packed-refs`/`index.lock`/未知路径任何变化都改回 `.git` 并保留；`.git` 已被外部重建时绝不覆盖，原目录留隔离名并准确报告（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md)） | **已定 2026-11-23（F1-B 第三批首片二轮返修；红证：外部 `.config`/`info/exclude` 写入后首提交失败，整个 `.git` 被删）** | 「`git init` 前不存在就在失败后删 `.git`」否决（无法证明中途没有外部内容）；「目录名比对即所有权」否决（可被整体替换）；「一律保留 `.git`」否决（独占的普通提交失败仍应按原契约收回） | 高 |
| D-255 | **桌面超时清理以整棵写进程树消失为确认条件（收紧 D-249）**：首层子进程 `close` 不是充分条件，detached 后代可能继续写盘。Windows 用一次 `Get-CimInstance Win32_Process` 快照按 `ParentProcessId` 递归收集后代，读取 `CreationDate` FILETIME 防 PID 复用（早于 spawn 时刻 10 秒以上 → `uncertain` 且不发终止），父与每个后代逐个 `taskkill /T /F`，每 100 ms 用 `process.kill(pid, 0)` 轮询到全部消失；返回前再枚举，发现新增且存活 → `false`。枚举失败、`EPERM`、超时仍有存活同样 `false`；调用方映射为 `timeout-unconfirmed`，零删除零释放并报告状态；只有 `true` 才进入既有保守清理。非 Windows 保留 child-close 语义（当前只发布 Windows 壳）（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md)） | **已定 2026-11-23（F1-B 第三批首片二轮返修；红证：真实 detached 后代在函数返回 true、锁被删后继续写盘）** | 「首层退出即整树结束」否决（实测后代继续写）；「只按父 pid 杀」否决（shell 拉起的后代活下来）；「无法确认也按清理路径走」否决（等于赌）；「不设上限地等」否决（拿不准时保留现场） | 高 |
| D-256 | **init 回滚按内容证据认领提交产物（收紧 D-254）**：`index`、`COMMIT_EDITMSG`、`objects/**` 的路径名不再是所有权证据。stage 前逐文件复算 SHA-256 核对 `written`，记录 Git blob OID（sha1 与 sha256）与规范化提交说明；回滚时在隔离目录用 `git ls-files --stage -z` 要求「本轮路径 + 本轮 OID + stage 0 + mode 100644」，`objects/**` 逐个解压核对（blob 属于本轮集合、tree 只引用本轮 blob/tree），`COMMIT_EDITMSG` 必须等于本轮说明；其它新增（含 index 内既有外部暂存条目及其对象）一律保留现场并在 stderr/`stderrTail` 说明。目录身份、`.git` 快照与外部 `config`/`info`/`hooks`/`HEAD`/`refs`/`logs`/整体替换按 D-254 保留；独占普通提交失败仍可完整收回（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md)） | **已定 2026-11-23（F1-B 第三批首片 r91 返修；红证：外部真实暂存 A 被首提交失败回滚删除）** | 「index/objects 路径即本轮产物」否决（外部暂存共用同一路径）；「只要 OID 存在就删」否决（无法区分谁写的对象）；「失败一律保留 `.git`」否决（独占失败仍应按契约收回） | 高 |
| D-257 | **桌面孤儿写进程按站点根线索归属（收紧 D-255）**：父链在中间层断开时，只有命令行提及本次站点根目录（含 JSON 双反斜杠形态）的孤儿才计入「无法排除仍是写者」；无关系统孤儿（conhost 等）不得阻断确认。进程表改由 `ConvertTo-Json` 输出 `CommandLine`，PowerShell 用 `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` 绝对路径调用（不依赖 PATH）；不传线索时不做全机孤儿推断。命中线索 → `uncertain`，调用方 `timeout-unconfirmed` / `init-unconfirmed` 零删除零释放；父链完整时仍逐 pid 终止并轮询到全部消失，首层已退出时不按 pid 发送终止以防复用。残余风险：命令行不含站点路径的 detached 写者无法据此识别，按保留现场处理（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md)） | **已定 2026-11-23（F1-B 第三批首片 r91 返修；e2e 首败：正常无 Git 失败被无关孤儿误判为退出无法确认）** | 「任何孤儿都算」否决（系统短命进程让正常失败无法收尾）；「任何孤儿都不算」否决（漏掉真实 detached 写者）；「依赖 PATH 找 PowerShell」否决（PATH 损坏时确认机制自身失效）；「按命令行当所有权证明」否决（只是保守归属线索，拿不准时保留） | 高 |
| D-258 | **首提交用临时索引只提交本轮路径（收紧 D-256）**：首笔提交不再用普通 `git commit` 提交整个索引。`gitCommitPaths` 在 `.git/psb-init-index-<hex>` 建临时 `GIT_INDEX_FILE`，stage 本轮路径后提交该索引；真实 `.git/index` 全程不写入，外部暂存及其对象原样保留，钩子照常执行且不占用真实 `.git/index.lock`。`commitInitial` 在 add 前拒绝与外部暂存重合的本轮路径，add 后核对真实索引 OID；提交后核对真实索引 = HEAD、只对路径做 `git reset`，并复核「恰一笔、提交集合恰好等于本轮路径、blob OID 与 stage 记录一致、工作区字节未变」；任何不一致以 `git-stage` / `git-commit` 失败并保留现场（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md)） | **已定 2026-11-23（F1-B 第三批首片 r92 返修；红证：初始化期间外部暂存 A 被首提交带进 HEAD）** | 「普通 commit 提交整个索引」否决（外部暂存进历史）；「`git commit -- <paths>`」否决（钩子期间持有真实 index.lock，外部 add 失败）；「提交后删外部条目」否决（用户内容被清）；「内容有疑也当成功」否决（历史必须只含本轮建站文件） | 高 |
| D-259 | **桌面孤儿按写运行时映像归属（收紧 D-257）**：进程表增加 `Name`；孤儿满足「创建于 spawn 之后、父 PID 已不在表内、不属于已收集后代」且「命令行提及站点根 **或** 映像是 node/nodejs/electron/git/git-remote-https/sh/bash/dash/cmd/powershell/pwsh/python/python3/py/wscript/cscript」→ `uncertain`。conhost/OpenConsole 等系统控制台宿主不算写运行时，不能把正常失败误报成 `init-unconfirmed`；确认终止、外部锁替换、随包 Git 缺失与编辑器失败恢复走原口径（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md)） | **已定 2026-11-23（F1-B 第三批首片 r92 返修；红证：命令行无站点路径的 node 后代在锁被删后继续写盘）** | 「只认命令行线索」否决（漏掉工作目录访问站点的写者）；「任何孤儿都算」否决（系统短命进程误报，r91 e2e 首败）；「按映像名当所有权证明」否决（仍是保守归属，拿不准时保留） | 高 |
| D-260 | **初始化整棵写进程树圈进 Windows 作业对象（接替 D-259）**：桌面不再直接 spawn 内核，而是 spawn 守护进程（系统自带 PowerShell 5.1，脚本作为命令参数原文传入、不落脚本文件）。守护进程建作业（`KILL_ON_JOB_CLOSE`，不允许脱离），把内核以挂起状态创建、加入作业后才恢复。「确认停止」只问 `QueryInformationJobObject` 的 `ActiveProcesses` 是否归零（先终止再查），不再读进程表、不再看命令行/映像名/父子链；终止只走 `TerminateJobObject`，不按名字或路径杀任何进程。守护进程经 stdin 第一行收启动参数（UTF-8），依次写 `starting` / `started`（带内核 pid）/ `final`（带退出码与 `jobEmpty`）；stdin 出现任何内容或读到结尾 = 结束整棵树（桌面意外退出时管道关闭同样收尾）。圈护建不起来时写 `unavailable`（此时内核从未创建），桌面确认目标仍是原样才退回无圈护直跑，那条路永不确认、失败与超时零删除零释放。`terminateTreeAndWait`、进程表脚本、`WRITER_IMAGE_NAMES`/`isWriterImage`、`orphanHints` 整体撤销（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §8.3） | **已定 2026-11-23（F1-B 第三批首片 r93 返修；红证：任意映像名、只继承工作目录、中间层先退出的写进程在锁被删后继续写盘；且 r92 判定随机器上无关短命进程而变）** | 「继续扩充映像名/路径名单」否决（仍是推断，无法变成证明）；「按全机孤儿一律保留」否决（正常失败也收不了尾）；「先建后加作业」否决（存在竞态窗口，必须挂起创建）；「编码后走命令行」否决（base64 逼近命令行上限，改用原文 + stdin） | 高 |
| D-261 | **首提交先进候选目录，核对通过才更新 HEAD（收紧 D-258）**：在 `<git-dir>/psb-init-<hex>/` 建一次性候选目录（复制真实 `HEAD` 与 `config`、建空 `refs/heads/`、不建自己的对象库），以 `GIT_DIR=候选目录` + `GIT_WORK_TREE=站点根` + `GIT_OBJECT_DIRECTORY=站点根/.git/objects` 执行 `git add` 与普通 `git commit`——对象进站点真实对象库，引用/操作记录/`COMMIT_EDITMSG`/索引都落在候选目录，真实 `HEAD`/`refs`/`logs`/`index` 此阶段一字节不动，钩子照常运行。核对候选：无父提交、作者与提交者都是指定身份、文件集合恰好等于本轮路径、每个对象 ID 等于写盘后记录的内容 ID；调用方再核对工作区。任一项不符即否决候选，站点仍无首提交。转正前复核真实 `HEAD` 字节未变、仍未出生、符号引用未变，再 `update-ref HEAD <候选> <全零>`（比对式更新，外部历史原样保留）。收尾按 `not-committed` / `head-moved` / `index-unaligned` 分流：前者走可证明归属的回滚，后两者整体保留（`index-unaligned` 时若按「未提交」清理会留下历史与文件对不上的残缺站点）（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.3） | **已定 2026-11-23（F1-B 第三批首片 r93 返修；红证：钩子在提交期间把外部文件加进索引，init 退出 4 但 HEAD 已存在且能读回外部内容）** | 「普通 commit 后再核对」否决（核对在移动 HEAD 之后，太晚）；「提交成功再 reset HEAD 回去」否决（历史里出现过含外部内容的提交）；「只靠临时索引」否决（r92 已证明它挡不住钩子改写候选内容） | 高 |
| D-262 | **真实索引对齐改「持锁校验 → 影子索引 → 原子安装」（撤掉 `git reset`，收紧 D-258 收尾）**：产品自己独占创建 `.git/index.lock`（有界等待约 3 秒，绝不删他人的锁），持锁状态下读现状并逐条判定，以真实索引当前字节为底用 `update-index --cacheinfo` 写入本轮条目做成影子索引，逐条核对「其它路径原样、本轮路径是目标条目」后原子改名安装——验证与安装之间没有他人可写的窗口。与 D-239 的差别只在判定：目标路径上已有别人的条目时**保留他的条目**、其余路径照常对齐、逐条报告并写进人类可读提示（D-239 共享函数不改，导入历史与迁移行为不变）。不再用 `git reset`、不整份覆盖索引；sha256 仓库的空索引校验和按 64 位生成（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.4） | **已定 2026-11-23（F1-B 第三批首片 r93 返修；红证：核对索引与 `git reset` 之间他人暂存同一路径，被无条件覆盖）** | 「读完再写」否决（中间窗口他人暂存被覆盖）；「整份索引覆盖」否决（清掉其它暂存）；「删他人 index.lock 重来」否决（破坏他人写入）；「同路径冲突就整体失败」否决（用户只是暂存了自己的版本，不该让建站失败） | 高 |
| D-263 | **首提交转正用 `update-ref --stdin` 的 prepared 事务，HEAD 符号目标与原目标旧值在同一受保护边界（收紧 D-261）**：转正不再执行 `git update-ref HEAD`——那会解引用执行那一刻的 HEAD，把首提交写进外部刚切到的分支。改为 `update-ref --no-deref --stdin`：`start` → `update refs/heads/<原目标> <候选> <全零>` → `prepare`；`prepare` 由 Git 同时锁住 `HEAD`（指向该分支时）与原目标分支，随后重新读 `<git-dir>/HEAD` 原始字节，确认符号目标仍是开工时那一条才 `commit`，不一致即 `abort`。外部 `git symbolic-ref HEAD` 在 prepare 后撞 `HEAD.lock` 失败；更新目标是原目标分支本身，不再经过当时的 HEAD 解引用。冲突保留外部指向、引用与现场，不用 reset 或删引用掩盖（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.5） | **已定 2026-11-24（F1-B 第三批首片 r94 返修；红证：外部在 update-ref 前切到未出生分支，首提交写进审计分支，原目标仍无提交）** | 「写前再比较一次 + `update-ref HEAD`」否决（比较与更新仍是两条命令）；「`symref-verify` + 更新 referent」否决（Git 2.55 报 multiple updates，无法同事务）；「自持 HEAD.lock 再 update-ref」否决（Git 更新分支连带锁 HEAD，直接失败）；「手写 loose ref/reflog」否决（绕过 ref 后端与锁语义） | 高 |
| D-264 | **候选目录清理失败不得覆盖已确定结果（补 D-261 收尾）**：候选目录删除从 `finally` 的抛出点改为结果收尾 `settle`；清理异常只把 `leftover`（候选目录绝对路径）和一句遗留说明附到已经确定的结果上，绝不改变成功/失败分档。四档保持可区分：`not-committed`（未转正，仍按 D-254/D-256 回滚）、`head-moved`（外部引用变化，整体保留）、`index-unaligned`（首提交已转正但索引未对齐，整体保留）、`ok`+`leftover`（提交与索引均完成，仅候选目录残留）。有效首提交已在 HEAD 时，站点骨架、真实索引、用户暂存与历史全部保留，`init` 明示已完成步骤与残留状态（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.6） | **已定 2026-11-24（F1-B 第三批首片 r94 返修；红证：外部句柄占候选 config，清理抛错被当成未提交，回滚删掉 project.json/首页/16 份 Skill，退出 4 却提示已保留现场）** | 「清理失败就整体失败」否决（已转正站点被回滚成历史与文件不一致）；「忽略清理异常但不报告」否决（遗留状态不可见）；「重试到成功」否决（占用可无限持续，收尾不能无界等待） | 高 |
| D-265 | **提交应答超时不得推定引用未写入**：`update-ref --stdin` 发送 `commit` 后超时、被终止或确认消息丢失时，不按未提交回滚。超时后读原目标 OID、HEAD 解引用 OID 与 HEAD 符号目标：原目标/HEAD 都是候选且符号目标未变 → 已写入，继续对齐真实索引；原目标存在但不是候选或 HEAD 不指向它 → `head-moved` 整体保留；只有「非超时 + Git 正常失败 + 进程已终止 + 引用仍不存在」才判未写入并允许按 D-254/D-256 回滚；其余（超时但引用不存在、读取失败、进程未终止）→ 新 `unconfirmed` 分档，整体保留站点、历史、真实索引、用户暂存与锁。`conclude` 用进程 `exit` 而不是 stdio `close` 判断终止，避免 committed 钩子占住管道时误判（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.7） | **已定 2026-11-24（F1-B 第三批首片 r95 返修；红证：committed 钩子暂停超过等待预算，HEAD 已有首提交，按未提交回滚删掉工作区文件）** | 「延长超时」否决（钩子可更久，任务明确不用延长）；「超时当未提交」否决（正是红证）；「超时当成功」否决（引用可能真没写，会伪报）；「读不到引用也回滚」否决（状态不明时只能保留现场） | 高 |
| D-266 | **commit 发出后的引用读取失败不得回流未提交；keepAll 保留站点锁**：`promoteInitialCommit` 在 commit 发出后，classify 与转正后复核的所有 Git 读取都包在 try/catch 中，读取失败/抛错返回 `unconfirmed`，不得落回 `not-committed` 回滚。外部变化、无法确认、首提交已写入但索引未对齐时保留 HEAD、真实索引、用户暂存、站点文件与 `.lock`。`withProjectLock` 只在成功或普通失败时释放本轮锁，回调抛出的错误带 `keepLock:true` 时保留；`InitWriteFailed` 由 `InitError.keepAll` 设置该标记；桌面 `runCreateSite` 对 `init-external-history` / `init-index-unaligned` / `init-ref-unknown` 不调用 `releaseOwnLock`。普通成功与确认终止仍释放锁，外部替换的锁不删（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.8） | **已定 2026-11-24（F1-B 第三批首片 r96 返修；红证：committed 后 Git 副本被改名，HEAD 有首提交但盘上文件被回滚；delete-ref 返回后锁已释放，钩子放行后无锁写盘）** | 「读取失败就按未提交回滚」否决（正是红证 A）；「keepAll 也释放锁」否决（钩子仍可能在无锁状态写盘）；「按路径/名字删锁」否决（会误删后来替换的锁）；「桌面另行重建锁」否决（窗口期与归属证明不可靠） | 高 |
| D-267 | **引用已写入但写进程未确认停止时不得提前报成功**：committed 超时后，即使原目标、HEAD 与符号目标都已指向候选，也不能直接 `promoted`；`classifyCommitTimeout` 返回 `unconfirmed`，保持站点、HEAD、用户暂存与锁，并在返回前尝试把真实索引对齐到已核对的候选提交树（成功写「真实索引已对齐」，失败如实写「未对齐」），并提示「引用已指向候选提交，但无法确认本次写进程已停止」。只有非超时、进程确认终止、引用状态可判读时才允许成功并放锁；不延长等待预算、不跳过钩子、不按映像名扫描/误停无关进程（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.9） | **已定 2026-11-24（F1-B 第三批首片 r97 返修；红证：committed 钩子暂停时 init 已 exit 0，锁已释放，钩子放行后无锁写盘）** | 「引用已写入就返回成功」否决（把写入与进程停止混为一谈）；「延长等待」否决（钩子可无限长）；「直接杀钩子」否决（产品不能替外部钩子做生命周期决定） | 高 |
| D-268 | **无有效首提交时不得写真实索引**：`unconfirmed` 返回前必须重新读取 HEAD、原目标引用与 HEAD 符号目标；只有三者仍一致指向候选提交/原分支时才允许条件式对齐索引。任一读取失败、引用缺失、HEAD 无提交或指向别处、符号目标变化，都不写索引，原索引逐字节保留（原先不存在则保持不存在）；对齐成功且保留用户暂存时，detail 写明条数与路径（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.10） | **已定 2026-11-25（F1-B 第三批首片 r98 返修；红证：prepared 超时/引用删除时 HEAD 无提交，索引 1→22，提示却称已对齐）** | 「超时一律对齐索引」否决（候选未成为历史时改写了用户索引）；「拒写时回滚站点/引用」否决（只保留现场）；「加锁后整份覆盖」否决（沿用 D-262 条件写入） | 高 |
| D-269 | **索引安装期间必须持有引用保护**：真实索引安装不能只依赖安装前的一次复核。取锁顺序固定为「真实 index.lock → no-op 引用事务锁住原目标分支与 HEAD → 复核 → 安装 → 复核 → abort → 释放 index.lock」；引用在等待索引锁或安装前被删/切换/替换时，不安装索引，原索引逐字节保留。所有等待有界，只释放本次拥有的锁（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.11） | **已定 2026-11-25（F1-B 第三批首片 r99 返修；红证：测试占 index.lock 后删引用，r98 仍把索引 1→22）** | 「安装前再读一次就够」否决（读与 rename 之间仍有窗口）；「先写索引再回滚」否决（回滚会覆盖用户索引）；「用 index.lock 代替引用锁」否决（外部 update-ref 不受索引锁约束） | 高 |
| D-270 | **只能凭本次事务的 prepare 成功应答判定持锁**：持锁证明必须来自本次 `git update-ref --stdin` 子进程 stdout 的 `prepare: ok`，且进程仍存活、所需锁存在。只看到锁文件不算；prepare 拒绝、子进程提前退出、启动失败或超时都不安装索引，原索引逐字节保留。正常首提交路径同样不把外部锁当成本次 prepare，失败不发送 `commit`（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.12） | **已定 2026-11-25（F1-B 第三批首片 r100 返修；红证：外部事务持 HEAD.lock/分支锁，产品 prepare 退出 128，r99 仍把索引 1→22）** | 「锁文件存在即视为持锁」否决（外部锁同样存在）；「先写索引再回滚」否决；「正常首提交直接跳过 prepare 校验」否决（同一误判） | 高 |
| D-271 | **正常首提交不得用等待时间推断持锁**：分支锁可见 300ms、子进程尚未退出都不能当作本次 prepared；只有本次 `prepare: ok` 才允许发 `commit`。prepared 钩子延迟可有界等待，超时返回 `unconfirmed` 保留现场；外部锁冲突返回 `conflict` 保留站点；钩子拒绝按 `failed` 收尾；任何未确认都不得向已退出子进程发送提交（[ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.13） | **已定 2026-11-25（F1-B 第三批首片 r101 返修；红证：外部事务持锁 >300ms，r100 正常首提交仍进入提交并回滚站点）** | 「300ms 内子进程没退出就算自己的锁」否决（外推时间不是归属证明）；「prepared 延迟就直接提交」否决；「未确认时按未提交回滚」否决（站点与外部锁必须保留） | 高 |
| D-272 | **导出检查与导出共用同一份正式产物判定**：「检查导出网站」只读检查会进 ZIP 的正式 `dist/<locale>/`，复用 `runExport` 的正式目录判定、`planBlockLocale` 指纹复核与清单逐项核对（抽成共享内部函数），再加成品 HTML 的站内链接/图片引用检查；坏链与缺图用独立 finding 载荷报出页面与目标，不新增诊断 code，不新增 CLI 命令（[ADR-0090](adr/0090-w16-export-site-check.md)） | **已定 2026-11-27（W16 三项改进）** | 「另写一套产物判定」否决（会与导出漂移）；「新增 build.* code」否决（冻结闸门成本高于收益）；「检查预览目录」否决（预览不是交付物） | 高 |
| D-273 | 设计板块可精确引用自己的已准入来源。允许空白站没有默认资源族。见 [ADR-0091](adr/0091-site-template-recipes.md) | 已定 2026-11-30 | 保留既有项目读法 | 高 |
| D-274 | 整站搭配按独立配方在初始化时一起生成页面、合集和导航。见 [ADR-0091](adr/0091-site-template-recipes.md) | 已定 2026-11-30 | 复用普通实体 | 高 |
| D-275 | 随包摄影作品集使用本轮原创代码、系统字体和用户照片。见 [ADR-0091](adr/0091-site-template-recipes.md) | 已定 2026-11-30 | 来源和审核按资产登记 | 高 |
| D-276 | 省略整站搭配时初始化为空白站。见 [ADR-0092](adr/0092-default-init-blank.md) | 已定 2026-11-30 | 复用显式空白站入口 | 高 |
| D-277 | **安全外部链接目标**：`LinkTarget` 扩展 `{ type: 'external', url }`，仅放行 `https://`、`http://`、`mailto:`、`tel:` 并严格拒绝控制字符与危险前缀；`http/https` 输出自动附 `target="_blank" rel="noopener noreferrer"`；导出检查拦截非法前缀（[ADR-0093](adr/0093-personal-site-blocks-and-project-custom-blocks.md)） | 已定 2026-11-30（阶段 1 实现） | 复用 `links` 绑定契约，避免再造平行链接类型 | 高 |
| D-278 | **个人站基础板块与默认关于页**：`folio-paper` 新增 `folio-author`、`folio-pricing`、`folio-contact` 3 个原创静态随包板块（系统字体 + 站内图）；`photography-portfolio` 新建时自动创建「关于与联系」页并加入导航（[ADR-0093](adr/0093-personal-site-blocks-and-project-custom-blocks.md)） | 已定 2026-11-30（阶段 1 实现） | 让作品集新建即具备完整的个人摄影师展示、报价与联系闭环 | 中 |
| D-279 | **设置编辑修复与空白站升级提示收口**：开放 `site.name` / `site.author` 编辑保存并保护其余只读字段；旧版升级提示仅对 `schemaVersion === 1` 显示，v2 空白站不再误弹；编辑器补齐外链交互（[ADR-0093](adr/0093-personal-site-blocks-and-project-custom-blocks.md)） | 已定 2026-11-30（阶段 1 实现） | 修复空白站与个人站配置体验断点，不改动冻结诊断码 | 中 |
| D-280 | **站点根私有自定义板块目录**：可选 `blocks/<板块名>/` 纳入项目 Git，严禁与官方随包板块重名（[ADR-0093](adr/0093-personal-site-blocks-and-project-custom-blocks.md)） | 已定 2026-11-30（阶段 2 实现） | 与官方资源注册表隔离，避免覆盖官方板块 | 高 |
| D-281 | **私有板块轻量交互脚本安全保护**：可选 `script.mjs` 受静态检查与运行时错误隔离保护，失败保留 SSR（[ADR-0093](adr/0093-personal-site-blocks-and-project-custom-blocks.md)） | 已定 2026-11-30（阶段 2 实现） | 兼顾轻量交互与离线静态站稳定性 | 高 |
| D-282 | **用户侧 Skill 手册与制作卡扩展**：阶段 2 更新 `.agents/skills/` 并新增 `psb-custom-block` 制作卡（[ADR-0093](adr/0093-personal-site-blocks-and-project-custom-blocks.md)） | 已定 2026-11-30（阶段 2 实现） | 统一用户侧编码智能体的自定义板块制作规范 | 中 |
| D-283 | **准入 `exifr@7.1.3` 与 EXIF 隐私脱敏**：`packages/media` 锁定引入 `exifr@7.1.3` 提取相机参数并生成 `ParamItem[]`，关闭 GPS 段且强制 `location: null`（[ADR-0094](adr/0094-stage4-render-plumbing-and-exifr.md)） | 已定 2026-12-08（阶段四 · 阶段 1） | 补齐自动相机参数读取且杜绝 GPS 隐私泄漏 | 高 |
| D-284 | **渲染水管修复与完整元数据投影**：`resolveParams` 合并默认值并安全注入 `--psb-param-*`/`data-psb-param-*`（兼容 CSP）、打通多档 `srcset`/尺寸与 `decoration` 装饰图、向后兼容投影 `text`/`exif`/`params`/`sceneNotes`（[ADR-0094](adr/0094-stage4-render-plumbing-and-exifr.md)） | 已定 2026-12-08（阶段四 · 阶段 1） | 修复板块参数静态链、响应图退化与元数据丢弃 | 高 |
| D-285 | **老照片一键补扫 EXIF 接口**：新增 `POST /api/assets/rescan-exif`，v2 写门控与写锁内仅补扫缺失/无效 EXIF 项、保留 `manual` 参数、无变更零写盘零提交（[ADR-0094](adr/0094-stage4-render-plumbing-and-exifr.md)） | 已定 2026-12-08（阶段四 · 阶段 1） | 让既有老站照片无需重导即可补齐相机参数 | 中 |
| D-286 | **全站五字段主题 `SiteTheme` 与 `POST /api/save` 解锁**：`SiteV2Schema` 新增受控五字段 `theme`（`palette`/`fontPair`/`radiusTier`/`buttonKit`/`scalePreset`），`state.ts` 解锁浅合并保存 `site.theme` 并继续锁死 `sourceLocale`/`locales`/`styleFamily`/`favicon`/`footer` 只读（[ADR-0095](adr/0095-stage4-data-model-and-bindings.md)） | 已定 2026-12-08（阶段四 · 阶段 2） | 建立全站统一样式定调层且守住多语言只读边界 | 高 |
| D-287 | **`Asset.locationName`、`LinkEntry.role`、`Binding` 扩展与四级图注装配**：新增文本地点（GPS 坐标保持不出表）、链接角色与 `collection`/`works`/`assets` 排序/截断/展开/局部覆写 `itemOverrides`（含 `locationName`）及 `text.format`，落实四级优先装配与分隔符 `·` 折叠、禁止文件名兜底（[ADR-0095](adr/0095-stage4-data-model-and-bindings.md)） | 已定 2026-12-08（阶段四 · 阶段 2） | 同时满足合集自动同步、组照摊开、单块微调与诚实折叠 | 高 |
| D-288 | **`PageLayout.pageHeading`、`BlockInstance.surface` 与整区点击 `clickAction`**：新增页面系统页头显隐开关（`'auto'\|'show'\|'hide'`）、块级五维 `surface`（`tone`/`spacing`/`width`/`seam`/`scrollTransition`）与整区点击动作 `clickAction`/`blockLink`，全量纳入页级依赖指纹（[ADR-0095](adr/0095-stage4-data-model-and-bindings.md)） | 已定 2026-12-08（阶段四 · 阶段 2） | 解决首屏双标题冲突，支撑无按钮整区跳转与跨块衔接 | 高 |
| D-289 | **Render Contract v4（兼容 v3+v4）、内容门槛与裁剪轻富文本**：`BLOCK_RESOURCE_RENDER_CONTRACT_VERSION = 4` 且双向接受 `3 \| 4` 清单；扩展 `ParamsNodeSchema` 中文 UI 元数据、`InputSchema.richText`、`ContentRequirementsSchema` 三类容量/朝向（含 `'wide'`）/日期/配对门槛、`VariantSchema.header` 与 `defaultClickAction`、`{{link.<name>.label/href/role}}` 及基于 `parse5` 白名单（`<p>`/`<br>`/`<strong>`/`<em>`/`<a href>`）的安全富文本清洗（[ADR-0096](adr/0096-render-contract-v4-and-site-chrome.md)） | 已定 2026-12-08（阶段四 · 阶段 2） | 升级板块表现力与安全清洗边界而不破坏既有 v3 站点 | 高 |
| D-290 | **主题令牌、32 章头、8 按钮套件与跨块三段式滚动转场引擎**：定义 `StyleFamily.tokens` + `SiteV2.theme` CSS 变量层叠、32 套 `headerPreset`（4 组零减量）、8 套 `buttonKit`（补齐停泊/微型/灯箱按钮令牌）、`pageHeading` 自动抑制（保留 `withdrawn`/`moved-alias` 免疫）、7 种静态接缝与 14 种三段式 `data-scroll-transition`（外置 `.css`+`.mjs`、零 `'unsafe-inline'` CSP、`100dvh`、`overflow-x: clip`、`prefers-reduced-motion` 归零）（[ADR-0096](adr/0096-render-contract-v4-and-site-chrome.md)） | 已定 2026-12-08（阶段四 · 阶段 2） | 完整承接双风格主题与通用转场并保证长瀑布流卸妆归零 | 高 |
| D-291 | **非阻断编辑建议与整区点击嵌套交互静态拦截（不扩 62 诊断码）**：维持 `diagnostics.md` §6 的 62 条冻结诊断码不变；`@psb/checks` 导出纯函数 `detectConsecutiveHeadings` 与 `checkBlockEditorialReadiness`（仅依赖 `@psb/core-schema`）；`clickAction` 内嵌套 `<a>`/`<button>`/`[role="button"]` 在加载期以 `block.resource_invalid`、渲染期以 `block.incompatible`（`reason: 'nested-interactive'`）拒绝（[ADR-0096](adr/0096-render-contract-v4-and-site-chrome.md)） | 已定 2026-12-08（阶段四 · 阶段 2） | 消除连续大标题与嵌套交互冲突而不膨胀冻结诊断码表 | 中 |
| D-292 | **个人自托管单人服务器后台模式（锁定「111」）**：新增 `runtimeMode: 'desktop' \| 'server'` 与 `authMode: 'desktop-token' \| 'server-session'`，采用同域 `/admin/` + `/api/*`、首次网页引导设密（`scryptSync` 存 `.studio/auth.json`、`psb_session` Cookie + `PSB_ADMIN_ORIGIN` + IP/全局限流）、3 步分片上传（默认 `100 MiB` 上限与四重 CSRF `PUT` 守卫）、`PSB_WEB_ROOT/releases/<publishId>/` 原子切换与 `K=3` 回退、完整项目 `.tar.gz` 归档及禁用 5 类桌面专属路由（[ADR-0097](adr/0097-self-hosted-single-admin-mode.md)） | 已定 2026-12-08（阶段四 · 阶段 2） | 与桌面端共享同一内核与 UI 实现单人可迁出的自托管部署 | 高 |
| D-293 | **Studio Vite 双基路径与样式 `sideEffects` 实证结论**：`apps/studio/vite.config.mjs` 支持 `base: process.env.PSB_UI_BASE || '/'`，`ui-kit` 与 `ui-tokens` 的 `"sideEffects"` 改为 `["**/*.css"]`；经生产构建对照实测，Vite 8.3.4 / Rolldown 在 `@psb/source` 条件下移除 `treeshake: false` 仍会将 `dist/assets/*.css` 从 `85,587 bytes` 剥离至 `3,640 bytes`，故诚实保留 `rollupOptions.treeshake: false` 并记录实测字节依据（[ADR-0097](adr/0097-self-hosted-single-admin-mode.md)） | 已定 2026-12-08（阶段四 · 阶段 2） | 保证自托管 `/admin/` 与桌面 `/` 双基路径生产构建零丢样式 | 中 |
| D-294 | **准入 `libheif-js@1.23.7` 实现跨平台 `HEIC` 完整解码**：因预编译 `sharp@0.35.5` 未包含 HEVC 解码器，`packages/media` 精确锁定引入 `libheif-js@1.23.7`（`LGPL-3.0`、零传递依赖、内嵌 WASM 的纯 ESM `libheif-bundle.mjs`，运行时依赖维持 3 ≤ 4）；`readImageMeta` 与 `renderVariants` 完整支持 `.heic`/`.heif` 转派生图，并保持拒绝 AVIF 的既有边界（[ADR-0098](adr/0098-heic-and-raw-lightweight-import.md)） | 已定 2026-12-09（阶段二） | 打通苹果 HEIC 跨平台导入与派生而无需多平台原生 C++ 编译 | 高 |
| D-295 | **相机 RAW 轻量快解策略与 `Asset.mime` 扩展（5 → 13 项）**：零新增第三方依赖纯 TS 容器解析覆盖 `.dng`/`.cr2`/`.cr3`/`.nef`/`.arw`/`.raf`/`.orf`/`.rw2`（对应 8 个 `image/x-*` MIME）；原片完整字节写盘 `assets/originals/` 保去重，提取最高分辨率合法内嵌 JPEG 预览经 `sharp` 派生响应式 WebP/AVIF，结合容器与预览 EXIF `Orientation` 正确旋正；普通 RGB/灰度 TIFF 绝不误判（[ADR-0098](adr/0098-heic-and-raw-lightweight-import.md)） | 已定 2026-12-09（阶段二） | 轻量高速接入相机 RAW 原片并严控安装包体积 | 高 |
| D-296 | **HEIC/RAW EXIF 脱敏、WebP 预览回退与全入口放行**：`extractImageExif` 维持 `gps: false`、`location: null`（`CR3` 跳过 `CMT4`），派生图不携带原片 EXIF；同步放行桌面导入、自托管 3 步分片上传、队列格式徽标、Editor 格式标签与 `psb init --assets`；`/api/asset/:id/image` 对 `heic`/`tiff`/`x-*` 缺派生时按需生成临时 WebP 回退（[ADR-0098](adr/0098-heic-and-raw-lightweight-import.md)） | 已定 2026-12-09（阶段二） | 确保桌面端、网页端与 CLI 导入相机原片全链一致且零隐私泄漏 | 中 |
| D-297 | **官方受审板块脚本通道（`host-reviewed`）**：`skill-cli/block-source` 仅对来自宿主注入 `productionStyleFamilyRoots` 且族与块均为 `approved`、且通过 SHA-256 核验的官方 `script.mjs` 装配 `enhancement: { admission: 'host-reviewed', ... }`（不施加私有块 AST 围栏，未受宿主管控的项目内 `templates/style-families/` 继续拒绝未准入脚本）；运行时经 `createEnhancementController` 零 `'unsafe-inline'` 执行并在抛错时恢复静态 SSR（[ADR-0099](adr/0099-official-block-scripts-and-workbench-preview.md)） | 已定 2026-12-11（B1 底座批） | 打通官方交互板块脚本通道同时守住未准入脚本与严格 CSP 边界 | 高 |
| D-298 | **按需离线运行时厂商脚本通道（`runtimeAssets: ['three']`）**：`VariantSchema` 与 `BlockResourceView` 新增可选 `runtimeAssets?: ('three')[]`（去重校验）；离线 Three.js r170（MIT，686,479 字节）落盘 `apps/site-runtime/runtime-vendors/three/`，经宿主 `runtimeVendorRoots` / `PSB_RUNTIME_VENDORS` 与共享 `loadRuntimeVendors` 注入 `renderBlockPage`（严守 `packages/*` 不 import `apps/*`）；仅存在 `ready` 三维板块时同页去重输出单份 `assets/<sha256>.js` 并在 `boot.mjs` 之前以 `<script defer>` 引入，普通页 0 字节输出，缺件时 `production` 报既有 `block.incompatible`（`resource-missing`，维持 62 诊断码）而 `review` 局部降级（[ADR-0099](adr/0099-official-block-scripts-and-workbench-preview.md)） | 已定 2026-12-11（B1 底座批） | 离线支撑 3D 视觉板块且对普通摄影页零体积负担、零包边界破坏 | 高 |
| D-299 | **全站 40 套按钮家族、32 套精修章头与双色缩略图字段**：`SITE_BUTTON_KIT_IDS` 从 8 套扩至精确 40 套（既有 8 + 4388 T1 21 + T2 6 + 4389 5），全量深浅双主题 CSS 与 32 套章头精修、四语零漏翻与可视化面板；`BlockManifestSchema.preview` 新增可选 `thumbnailDark`/`thumbnailLight`（保留 `thumbnail` 向下兼容）（[ADR-0099](adr/0099-official-block-scripts-and-workbench-preview.md)） | 已定 2026-12-11（B1 底座批） | 承接双风格完整按钮与章头体系并支撑深浅双底色真实缩略图 | 中 |
| D-300 | **Studio 板块缩略图与单块实时预览双只读通道**：新增受桌面 Token 与自托管 Cookie 双模鉴权保护、零写盘、无需打开项目的三条只读路由 `GET /api/blocks/thumb/:familyId/:blockId/:version`、`GET /api/blocks/preview/:familyId/:blockId/:version` 与 `GET /api/blocks/preview-asset/:hash`，由纯本地样片包驱动 `renderBlockPage({ purpose: 'review' })` 支撑工作台真图卡片与可交互预览弹窗（[ADR-0099](adr/0099-official-block-scripts-and-workbench-preview.md)） | 已定 2026-12-11（B1 底座批） | 让用户在挑积木阶段零写盘、零外网直接看到真图并交互试玩板块 | 中 |
| D-301 | **多变体板块元数据、目录去重与 Studio 逐变体缩略图/预览链路**：`VariantSchema`/`ProjectVariantSchema` 新增可选 `description` 与 `preview`（`thumbnail`/`thumbnailDark`/`thumbnailLight`/`sourceViewport`）并统一执行 `validateBlockManifestStructure` 大小写碰撞与 `validatePreviewResources` 路径安全检查；`loadProductionFamilyCatalog` 校验全部 `ref.variantId` 后按 `${blockId}@${version}` 去重；`GET /api/blocks/thumb/...` 新增 `?variant=`（缺省回退 `variants[0]?.id`、`block-preview.ts` 同步补齐 `origin=project` 缺省回退）并优先解析 `variant.preview`（`variants/<id>/thumb-{dark,light}.webp`）；Studio UI 同步隔离 `variantId` 缩略图缓存键并呈现本地化变体名称/说明与多变体计数徽标；依 B3 工作树硬边界，`template-contract.md` 与 `studio-http.md` 不在工作树内原地修改（[ADR-0100](adr/0100-block-variant-metadata-and-preview.md)） | 已定 2026-12-11（B3 多变体补齐批） | 打通多变体板块从清单校验、目录呈现到逐变体真实缩略图与工作台切换的完整链路 | 中 |
| D-302 | **退役初代 `folio-*` 风格族、9 套 `v1` 旧模板、`v1 → v2` 迁移通道与 `photography-portfolio`**：永久移除 `folio-paper`（4 块）、`folio-gallery`（3 块）、`apps/site-runtime/templates/`（9 套 v1 旧预设）、`project-io`/`studio` 中的 `v1 → v2` 迁移规划与恢复通道（`/api/migration/*`）及对应界面弹窗；`site-templates.ts`、Studio 自托管引导与桌面启动器移除 `photography-portfolio` 并切换默认推荐至 `swiss-editorial-portfolio`（5 套官方搭配 + `blank`），`apps/desktop` 打包与环境变量同步移除 `templates` 随包资源；维持 62 条冻结诊断码、`v1` 只读加载、`TemplateSwapCard` 及测试专用 `tests/fixtures/legacy-test-templates/` 不变；取代 `D-227`、`D-275`、`D-278` 相关保留条款（[ADR-0101](adr/0101-retire-v1-templates-and-folio-families.md)） | 已定 2026-12-11（主线 A · 施工包 2） | 清退初代遗留包袱与冗余迁移通道，统一新建站点至两套正式生产风格族 | 高 |
| D-303 | **看片选片、批量整理与无损图片版权防盗保护体系**：`AssetSchema` 增可选 `rating`（`0..5`）与 `pickFlag`（`'unflagged' \| 'picked' \| 'rejected'`）；`SettingsSchema` 增可选 `mediaProtection`（`watermark`、`exifFrame`、`antiTheft`，默认全关、严格不含 GPS 并导出 `computeExifFrameStripHeight`/`computeExifFrameTotalHeight`）；原片只读仅于 `public`/`dist` 合成边角文字/PNG 徽标水印与非 GPS EXIF 画廊底框并联动 `paramsDigest` / `.psb-digest` 侧车失效重建；访客防盗外置 `.css`/`.mjs` 严守 `script-src 'self'`；Studio 新增持锁批处理路由、灯箱 `1–5`/`0`/`P`/`X`/`U`/`←`/`→` 极速看片、多维筛选与四语字典及设置页实时预览，维持 62 条冻结诊断码不变（[ADR-0102](adr/0102-photo-culling-and-image-protection.md)） | 已定 2026-12-12（C2 并行线交付） | 提供摄影师高频选片整理与原片零改动无损版权保护能力 | 中 |
| D-304 | **内置零重型依赖 `psb mcp` 服务与 Studio `#/ai` AI 建站连接中心**：`packages/skill-cli/src/mcp` 实现双帧（NDJSON + UTF-8 `Content-Length`）JSON-RPC 2.0 `stdio` 服务，暴露 5 只读工具（`stripAssetGps` 强制剥离 GPS 经纬度、597 官方板块检索）、5 受控写盘工具（`withWriteLock`、`cliSourceWriteGate`、`pendingHistoryGate`、草稿校验、原子写盘与提交记录）、3 资源与 6 引导 Prompt；Studio 新增 `/api/mcp/presets` 与桌面专属 `/api/mcp/apply`（白名单校验、生成 `.bak` 备份、坏 JSON/TOML 拒写保护、Windows 打包态优先直调主程序与 `kernel/server.mjs --cli-mode mcp` 避开直接 spawn `.cmd` `EINVAL`），并新增独立四语 `#/ai` 连接向导页与 6 张动态绑定站点上下文的心愿卡；`scripts/check-skill-commands.mjs` 将 `mcp` 列为 `serviceBridgeCommands` 维持冻结规格不变（[ADR-0103](adr/0103-builtin-mcp-server-and-ai-hub.md)） | 已定 2026-12-12（C3 并行线交付） | 零外部重型依赖打通桌面 AI 助手一键接管本地站点建站工作流 | 中 |
| D-305 | **原片只读无损 `90°` 旋转、构图焦点、双色氛围底、597 块双格式 `<picture>` 与公开站暗房高清灯箱**：`AssetSchema` 新增可选 `rotation`（`0 \| 90 \| 180 \| 270`）、归一化 `focalPoint`（`0..1`）与旋正上下半区柔和平均色 `ambientColors`（`#rrggbb`）；`SettingsSchema` 新增可选 `defaultLightbox?: boolean`；`@psb/media` 严格保持 `assets/originals/` 只读，先按 EXIF 摆正 + `rotation` 旋正再缩放叠加端正水印与底框并写入 `.psb-digest` 侧车（复位 `0°` 精确重绘清理）；Studio 前端提供四语 `↺/↻` 旋转即时刷新（非中心焦点自动几何共旋）、`16:9`/`1:1`/`3:4` 三画幅焦点准星、全量组照拖拽排片与就地设封面及单帧附注；`@psb/templates` 与 `@psb/site-runtime` 为全库 597 块自动升级 `<picture>` AVIF+WebP 双格式与首屏 `preload`，对 `<img>` 注入 `object-position` 与双色渐变底并纳入 CSP `styleHashes`，同时为启用灯箱且未挂载自定义增强脚本的板块按需输出外置四语暗房高清灯箱 `.css`/`.mjs`（严守 `script-src 'self'` 与 62 条冻结诊断码不变，[ADR-0104](adr/0104-nondestructive-media-adjustments-dual-format-and-lightbox.md)） | 已定 2026-12-13（D 系列 `D1 → D2-A ‖ D2-B` 交付） | 打通摄影师原片无损摆正裁切排片与公开站极速双格式加载及暗房级高清看片全链 | 中 |
| D-306 | **可配置四态语言切换器与开箱即部署静态 ZIP 导出**：`SettingsSchema` 新增可选 `localeSwitcher`（`'header-dropdown' \| 'header-inline' \| 'footer' \| 'hidden'`，缺省经 `resolveLocaleSwitcherMode` 回退 `'header-dropdown'`）；`@psb/compose` 向 `BlockPageView` 透传 `locales` 与 `localeSwitcher` 并纳入 `project/site` 构建指纹；`@psb/site-runtime` 在单语或 `hidden` 时自动隐去，在多语可见模式下按 `hreflang` 与 `resolveHref` 渲染四语中性壳切换器，仅为 `header-dropdown` 按需输出外置 `.mjs` 渐进增强脚本（严守 `script-src 'self'` 与 597 官方块零漂移）；Studio `/api/state`、`/api/save` 与 v2 设置页支持四选一持久化；`@psb/skill-cli` 保持磁盘 `dist/<locale>/` 不变，在 ZIP 打包层区分单语扁平（根含 `index.html`、`assets/`、`.nojekyll`、`_headers`）与多语引导页（根含零脚本 `<meta refresh>` + 精确 `style-src-elem` SHA-256 CSP 的 `index.html`、`.nojekyll`、`_headers` 与 `<locale>/`），修复 `export-references.ts` 在非空 `basePath` 下的跨语种路径校验，并校准 `hosting-exits.md`（[ADR-0105](adr/0105-configurable-locale-switcher-and-deploy-ready-export.md)） | 已定 2026-12-14（E1 交付） | 打通多语言公开站访客自切换体验与主流静态托管零配置拖拽即上线 | 中 |
| D-307 | **桌面端多平台一键同步上线与系统安全凭证保险箱**：`@psb/skill-cli/deploy-sync` 零外部依赖实现 Cloudflare Pages（纯 TS `BLAKE3` + 原子部署）、GitHub Pages（推送权预检 + Git Blob/Tree 受管差量增删与正向还原提交）与阿里云 OSS（纯 `node:crypto` `OSS4-HMAC-SHA256` 签名、`SupportSubDir` 检查、自动缓存头与 `K=3` 内容寻址本地快照恢复），均维护 `.psb-sync-manifest.json` 受管文件清单严防误删共用仓库/存储桶中的其他文件并在完成后自动无缓存巡检写回 `.studio/deployments.json`；`apps/desktop` 使用 Electron `safeStorage` 加密存储凭证于 `userData/deploy-vault.json`，通过 `preload.cjs` 四条具名通道与主进程本机环回安全中继调用 `/api/deploy/*`，渲染层永不接触明文密钥；Studio 新增 `/api/deploy/*` 桌面专属接口与四语「一键同步上线」面板（[ADR-0106](adr/0106-desktop-multi-platform-sync-and-vault.md)） | 已定 2026-12-16（第 2 期） | 为纯图形桌面用户打通 Cloudflare / GitHub / 阿里云 OSS 零命令行一键同步、防误删与版本恢复 | 高 |
| D-308 | **640px 自然比例板块缩略图、统一实时预览通道与三层渐进式换风格底座**：`capture-block-thumbs.mjs` 改为 `1280×800` 视口下按自然高度钳位 `[120, 2200]` 截取并输出宽 `640px` WebP，且零修改 `block.json` 与三级摘要；`block-thumb.ts` 导出受边界守卫与 `(mtimeMs, size)` 缓存的 30 字节 WebP 头读取器（`VP8`/`VP8L`/`VP8X`），`GET /api/blocks` 按变体附带可选 `thumbSizes`；Studio 在 `/api/blocks/preview*` 下新增 `?source=sample\|site`（纯只读站点真实照片叠加层，空站优雅回退）、`/api/blocks/preview-composition/:familyId/:compositionId`、`/api/blocks/preview-starter/:templateId` 与无项目可读的 `/api/site-templates`；保持 `POST /api/save` 对 `site.styleFamily` 只读守卫不变，新增 `POST /api/site/style-swap`（`theme-only` / `remap-blocks` / `rebuild-starter`，写前保存 `.studio/last-style-swap.json` 纯文本快照；`remap-blocks` 按大类映射且不丢内容、`rebuild-starter` 安全归档旧页并保留作品合集）、`GET /api/site/style-swap/snapshot` 与 `POST /api/site/style-swap/restore`（[ADR-0107](adr/0107-template-library-natural-thumbs-and-progressive-style-swap.md)） | 已定 2026-12-16（F1 后端底座） | 为新版模板库瀑布流浏览、真实照片实时预览与三层渐进式安全换风格提供完整后端契约 | 中 |
| D-309 | **开放多工具 MCP 接入向导、动态活跃站点指针与 `#/ai` 重构**：`@psb/project-io` 新增用户级 `active-project.json` 与 `known-sites.json` 指针管理（严禁落盘进摄影站点或 Git）；`apps/desktop` 启动就绪后原子刷新指针；`psb mcp --follow-active` 与 `psb_list_sites` / `psb_switch_site` 支撑跨站热切换并保留 `--root` 回退；Studio 扩展 `MCP_CLIENT_IDS` 至 11 客户端（8 自动合并 + 3 纯片段），新增连通探针 `POST /api/mcp/test`、`.mcpb` 扩展包 `/api/mcp/bundle`、`GET/POST /api/ai/prompt` 与动态站点上下文，重构 `#/ai` 为「安全把关 + 四页签向导 + 品味档案」并清理设置页冗余说明（[ADR-0108](adr/0108-open-mcp-onboarding-probe-and-pointer.md)） | 已定 2026-12-18（Wave 1 · 1B） | 解决多站切换配置失效、覆盖 11 个主流 AI 客户端并打通免命令行自检闭环 | 高 |
| D-310 | **人机并发冲突守卫、Studio 只读锁定与 1 秒热同步**：向后兼容扩展 `LockInfo.clientName` 并新增只读 `describeLockState`（严守无自动解锁/无 TTL 红线）；`@psb/project-io` 新增 `.studio/ai-focus.json` 焦点读写与 2 小时过期判定；`psb_session_control` / `psb session` 编排会话接管前置护栏与收尾提交；Studio 服务端为人工写路由前置 `HTTP 423 Locked` 守卫与 `/api/collab/*` 端点，前端提供协作状态胶囊、崩溃恢复横幅、跨路由实时只读广播（含 `#/pages/<id>` 不重挂载即时加解锁）及 `<= 1s` 防抖热刷新（[ADR-0109](adr/0109-human-ai-conflict-guard-and-studio-sync.md)） | 已定 2026-12-18（Wave 1 · 1A） | 杜绝人机同时写入冲突并让摄影师实时感知 AI 改动与接管状态 | 高 |
| D-311 | **联系表选片、视觉自审通道与 `.studio/TASTE.md` 品味档案**：`@psb/media` 新增纯内存 WebP 12–16 格联系表合成器（`#01`–`#16` 编号与亮度基调计算，100% 隔离 `assets/originals/` 与 GPS）；新增 `psb_query_library`（返回 `ImageContent`）、`psb_curate_media`、`psb_import_and_rescan` 选片与补扫工具；`@psb/project-io` 管理受 4 KB 上限约束的 `.studio/TASTE.md` 与确定性启发式偏好草稿器，Studio 提供 `GET/POST /api/ai/taste` 与 `#/ai` 摄影品味表单（[ADR-0110](adr/0110-contact-sheet-culling-and-visual-audit.md)） | 已定 2026-12-18（Wave 1 · 1E） | 在守住原片与 GPS 隐私底线下赋予编码智能体直观视觉选片与品味记忆能力 | 高 |
| D-312 | **AI 写入安全档位、暂存变更提案、可视化对比与渐进式追问**：`@psb/project-io` 新增 `.studio/ai-policy.json` 三档策略（`auto` / `tiered` / `staging`）、`.studio/ai-proposals/` 提案仓库与形式内容 SHA-256 修订指纹 `computeContentRevision`；`@psb/skill-cli` 提供零写盘覆盖层校验渲染、选择性采纳、单意图 Git 提交与 `psb_manage_proposals` 工具，并通过 `Server` 会话 `supportsElicitation` 能力标志在 `psb_manage_proposals` 与 `psb_compose_page_blocks` 输出结构化追问或文本兜底；Studio 新增 `/api/ai/policy`、`/api/proposals*` 路由与全屏三栏卷帘/并排对比抽屉及侧栏「提案箱」徽标入口（[ADR-0111](adr/0111-safety-tiers-staging-proposals-and-elicitation.md)） | 已定 2026-12-18（Wave 1 · 1D） | 为高影响 AI 修改提供先审后落盘的可视化对比护栏与安全把关 | 高 |
| D-313 | **意图工具矩阵与四层渐进板块发现**：构建期脚本生成 `packages/templates/src/catalog-index.generated.json`；建立 L0 只读资源（`psb://catalog/taxonomy`、`psb://site/theme-tokens`、`psb://site/taste-profile`、`psb://studio/selection`）、L1 意图检索 `psb_discover_blocks`（返回 5–8 张候选卡与 `resource_link`）与 L2 精确契约+双底色 640px 预览 `psb_inspect_block`；新增 `inspectCssScope` 暴露 1-based CSS 审计行列号并由 `psb_custom_block_studio` 提供 Wave 1 只读列表、读取与静态审计（[ADR-0112](adr/0112-intent-tools-and-progressive-block-discovery.md)） | 已定 2026-12-18（Wave 1 · 1E） | 大幅降低 597 板块检索 token 消耗并补齐自定义板块行列号级安全审计 | 高 |
| D-314 | **同源交互原型沙盒与自定义板块升格工厂**：确立 `.studio/ai-prototypes/<protoId>/` 扁平白名单沙盒、`fragment.html` 规范、`/api/ai/prototypes/*` 严格 CSP 同源预览、Studio `#/prototypes` 原型工坊、`psb proto {init\|check\|promote\|clone-block}` 及四步转正工厂（结合 `validateCustomBlockScript`、`inspectCssScope`、`VisualCaptureProvider` 双视口自审与 `640px` 双底色缩略图，并严格服从 `.studio/ai-policy.json` 安全档位暂存提案或写锁落盘）（[ADR-0113](adr/0113-same-origin-prototype-sandbox-and-promote-factory.md)） | 定稿 2026-12-18（Wave 2 收官） | 为无风险自定义交互原型试制、视觉自审与升格入库确立统一安全边界 | 中 |
| D-315 | **19 套双语建站技能卡 v4 升级与站点根目录 `AGENTS.md` 出厂注入**：全量刷新 17 对中英双语技能卡至 `version: 4` 并新增 `psb-deploy`、`psb-prototype` 共 19 对，清除过时否定表述并纳入协作锁与三级安全把关流程；`psb init` 幂等写入不含本机硬编码路径与密钥的站点根目录 `AGENTS.md`（[ADR-0114](adr/0114-skill-v4-bilingual-upgrade-and-root-agents.md)） | 已定 2026-12-18（Wave 1 · 1C） | 使 AI 客户端开箱即获准确最新的站点技能指引与根目录协作契约 | 中 |
| D-316 | **远程 MCP 安全加固与令牌治理**：`deploy-check` 新增纯函数 `isBlockedPrivateAddress`、可注入 DNS 解析器及 `redirect: 'manual'` 最多 5 跳逐跳复验并默认强制拦截私有/保留网段、IPv4 映射 IPv6 与本地保留域名；`psb_manage_proposals` 禁止 MCP 调用 `set_policy`（`human-only-policy`）并在非 `auto` 档拒绝 `apply`（`human-approval-required`），同时将 Studio 人工审批路由拆出直调 `applyProposal`/`discardProposal`；`McpTokenManager` 扩展可选 `scope`（缺省 `read-write`）/`expiresAt`、活跃上限 `20`、`expired` 校验及 `lastUsedAt` `60s` 节流写盘；新增 `mcp-security.ts` 落地按 IP 认证失败锁定（15 分钟 5 次 → 15 分钟 `429`）、滑动限流（默认 `60/min`，重型工具 `10/min`）、`read-only` 严格白名单与脱敏审计日志 `.studio/mcp-audit.jsonl`（`0600`、`2 MiB` 轮转 `.1`）；校准 `remoteTransport` 为 `'http-json-rpc'` 并在 `#/ai` 增加令牌权限与有效期选择（[ADR-0115](adr/0115-remote-mcp-security-hardening-and-token-governance.md)） | 已定 2026-12-19（R1-A） | 清零公网自托管远程 MCP 的 SSRF、越权改档、暴破滥用与高频写盘风险 | 高 |
| D-317 | **生产 Docker 精简内核、多架构 CI、增强健康检查与 macOS Git 探测修复**：新增 `apps/studio/scripts/build-server-bundle.mjs`（esbuild 打包 `dist-server/server.mjs`，`sharp` 保持 external 并支持 `--stage-sharp` 精简运行时拷贝）；`deploy/Dockerfile` 改两阶段 `USER node` 无 devDependencies 与 Vite；`docker-publish.yml` 补 `linux/amd64,linux/arm64` 与推前 `amd64` `/api/health` 冒烟；加固 `nginx.conf` / `Caddyfile.example` / `docker-compose*` 并新增 Coolify / Dokploy 模板与无硬编码密钥 `backup-cron.sh`；`/api/health` 扩展为非敏感运行态摘要；`packages/media/src/pool.ts` 支持 `PSB_MEDIA_CONCURRENCY` 整数钳位 `[1, 8]`；`resolveDesktopGit` 在 `darwin` 探测 `xcode-select -p` 防 `/usr/bin/git` 存根弹窗；`update.ts` 导出只读默认清单 `DEFAULT_UPDATE_MANIFEST_URL`（[ADR-0116](adr/0116-production-docker-kernel-and-macos-git-probe.md)） | 已定 2026-12-19（R1-B） | 瘦身生产容器并消除 macOS 干净系统建站弹窗陷阱与低内存并发风险 | 高 |
| D-318 | **向后兼容多语言实体标题与组照场景说明**：在保留全部既有主值字段（`title`、`name`、`sceneNotes`）前提下，为 `Asset`/`Work`/`Page`/`PageV2` 增可选 `titleLocalized`、`Collection` 增可选 `nameLocalized`、`SeriesWork` 增可选 `sceneNotesLocalized`；`@psb/i18n` 新增并导出 `resolveEntityTitle`（复用 `pickLocalizedText` 的 BCP-47 同源回退、禁用 `fallbackToFirst` 与空白项、缺省回退主值），并在 `packages/compose`（`block-inputs` / `resolve-blocks` / `block-manifest` / `compose-site`）全链路接线（未填多语言映射的老站点依赖摘要零变化）；授权同步修订冻结 `docs/specs/data-model.md`（§15）与 `data-model.en.md`（§12）（[ADR-0117](adr/0117-multilocale-entity-titles-and-scene-notes.md)） | 已定 2026-12-19（R2-0） | 实现零迁移多语言标题与单帧附注，同时保持 100% 旧站兼容 | 高 |
| D-319 | **原片回收站双保险与 Git 安全正向还原契约**：扩展 `TrashKind` 支持 `'asset'` 并新增 `trashAssetsDirPath(root)`（`.trash/assets`）与 `asset-trash.ts` 五个调用方持锁原语（`findAssetReferences`、`moveAssetToTrash`、`listTrashedAssets`、`restoreAssetFromTrash`、`purgeTrashedAsset`，不改动 `lock.ts`；强制 ULID 校验与 `lstat`/`realpath` 围栏且禁用递归强删）；`@psb/git-service` 新增 `gitShowCommitDiff`（哈希校验、兼容根提交、`256 KiB` 安全截断）与 `gitRestoreCommitForward`（脏工作区自动快照提交 + `commit-tree` 正向还原提交 + CAS `update-ref` + 两树合并 `read-tree -m -u` 保留忽略原片，严禁 `reset --hard`）并通过 `GitService` 串行队列暴露；`docs/architecture/studio-http.md` §8 预登记 R2-A/R2-B 端点契约（[ADR-0118](adr/0118-asset-trash-and-safe-forward-git-restore.md)） | 已定 2026-12-19（R2-0） | 为高风险删原图与历史恢复提供可逆双保险底层原语 | 高 |
| D-320 | **CLI 命令面收口、AI 会话收尾权、分级发布边界与冻结规格对账**：将 `deploy-check`、`mcp`、`proto` 正式纳入 `docs/specs/skill-commands.md` §2.1/§5 并取消 `scripts/check-skill-commands.mjs` 排除，确立 `proto init`/`clone-block` 的 `--title` 沙盒画稿名豁免边界（13 条内容/结构命令零自由文本铁律不变）；正式允许 AI 过检后调用 `session end` / `psb_session_control(action="end")` 释放 `.lock`（绝不自动解锁、`force-unlock` 仍归人工）；确立 `tiered` 下 `build` 直写、`export` 直出、`publish` 暂存与 `staging` 下 `export` 拒绝（`human-approval-required`）行为；收窄 `.studio/` 密钥禁写表述为明文第三方密钥/密码；授权对冻结规格及全部英文镜像执行 12 段/62 条诊断码、`renderContractVersion: 3\|4`、`webp + avif` 派生格式、退役旧名标注与 `frozen` 状态日期对账（[ADR-0119](adr/0119-cli-surface-session-end-tiered-publish-and-spec-reconciliation.md)） | 已定 2026-12-21（一致性返修第 2 批） | 消除代码、技能卡、门禁脚本与冻结规格之间的漂移与自检盲区 | 高 |
| D-321 | **`@psb/ui-kit` 引入纯图标库 `lucide-react` 与语义图标封装边界**：授权在 `packages/ui-kit` 准入 `lucide-react`（ISC 许可）并统一对外封装语义化图标组件（统一 `24×24` 网格与描边粗细），明确不引入全能 UI 组件库（与 `D-007` 完全相容）、坚守 `ui-kit` 零业务依赖边界与导出静态站零引入边界，第 4 批落盘时同步更新 `THIRD-PARTY-NOTICES.md`（[ADR-0120](adr/0120-ui-kit-lucide-react-icon-dependency.md)） | 已定 2026-12-21（一致性返修第 2 批前置） | 根治 201 处手写 SVG、12 种线条粗细、文字符号替代与一标多义问题 | 中 |
| D-322 | **对外包名、桌面标识与部署服务名收口至 `light-studio` / `com.lightstudiohq.app`**：根 `package.json` `name` 改为 `light-studio`；桌面端 `appId` 与 Windows AUMID（`apps/desktop/electron-builder.yml`、`apps/desktop/src/main.ts`）按项目已注册域名 `lightstudiohq.com` 改为 `com.lightstudiohq.app`；Windows 通知回调协议（`BUILD_DONE_PROTOCOL`）改为 `light-studio`；自托管 Docker Compose 服务名及配套 Nginx/Caddy 上游统一为 `light-studio`（命名卷 `psb_project`/`psb_web` 保持不变以保护既有数据）。明确**保留** `@psb/*` 内部包作用域、`psb` CLI 命令名、项目 `.studio/` 目录与 `PSB_*` 环境变量，避免破坏内部导入与既有命令生态 | 已定 2026-12-21（一致性返修第 5 批） | 消除桌面安装身份、系统通知协议与部署模板中的旧代号残留，同时维持内部包与 CLI 零破坏 | 中 |
| D-323 | **作品、合集与页面统一回收站恢复与永久清理契约**：零迁移复用既有 `.trash/content/{works,collections,pages}/` 与 `.trash/assets/` 布局，将 `TrashManifestEntry.restored/restoredAt/fileMissing` 统一推广至全部四类实体并在 `packages/skill-cli` 构建落点计算（`block-build.ts`/`build-shared.ts`）过滤已恢复条目；`@psb/project-io/src/content-trash.ts` 新增调用方持锁原语（`listTrashedItems`、`restoreWorkFromTrash`、`restoreCollectionFromTrash`、`restorePageFromTrash`、`purgeTrashedContent`，强制 ULID + 双向 `lstat`/`realpath` 围栏与单文件 `unlink`，缺父级自动升顶、恢复页默认不自动挂回顶部导航、单条二次确认清理）；Studio 保留 `/api/trash/assets*` 并新增 `/api/trash` 与 `/api/trash/:kind/:id/{restore,purge}`（全量受 423 AI 会话锁、`.lock`、`v2WriteGateFailure` 与隔离 Git 提交保护）及四语统一回收站面板；CLI 维持禁止永久清空红线（[ADR-0121](adr/0121-unified-content-trash-restore-and-purge.md)） | 已定 2026-12-21（一致性返修第 6 批 / `R-M06`） | 补齐非原片软删除实体的精准找回与安全清理闭环，消除构建期已恢复条目误判 | 高 |
| D-324 | **站点页脚附加链接与可选离线公安备案徽标契约**：在 `ProjectV2.site` 增加完全可选、向后兼容的 `footerLinks`（最多 12 条，单项 `{ label: Localized<string>, url: SafeExternalUrl, icon?: 'none' \| 'police-badge' }`，复用 `ADR-0093` 安全外链校验且不耦合站内地址池）；`packages/compose` 仅在非空时写入 `project/footerLinks` 依赖指纹以保证既有站点摘要零漂移；`packages/site-runtime` 中性页脚对 `http(s)` 自动附 `target="_blank" rel="noopener noreferrer"`，对 `police-badge` 内联渲染零外网、零内联样式的静态 `<svg>` 警徽（严格 CSP 零放宽）；同步打通 Studio `POST /api/save`、实时预览、MCP `psb_update_copy_and_i18n` 与 `#/settings` 四语编辑器（含 ICP/公安备案快捷填入模板），零新增 CLI 命令与诊断码（[ADR-0122](adr/0122-site-footer-links-and-filing-badge.md)） | 已定 2026-12-24 | 原生支持全球通用页脚外链与中国大陆 ICP/公安备案合规展示，同时保持离线零外网与旧站零破坏 | 中 |
| D-325 | **`@psb/ui-kit` 升级为 `@phosphor-icons/react` 与全仓图标治理规范（取代 `D-321`）**：在 `packages/ui-kit` 替换 `lucide-react` 为 `@phosphor-icons/react@2.1.10`（`MIT`），强制按单图标 `/dist/ssr/*` 子路径导入以兼容 Vite `treeshake: false`，增配 ESLint 导入边界门禁；新增 8 枚同源 `256×256` 摄影定制 SVG、确立多字重语义（常规 `regular` / 激活 `fill` / 空态 `light` 或 `duotone`）与偶数尺寸阶梯（`12/14/16/20/24/36px`）；同步修复全部 11 项 P0/P1 语义缺陷、退役 `u3-icons.tsx`、拆除冲突 CSS 覆盖、补齐零图标界面并将 `site-runtime` 与桌面启动页内联 SVG 统一为 Phosphor 几何（[ADR-0123](adr/0123-ui-kit-phosphor-icons-and-icon-governance.md)） | 已定 2026-12-24 | 补齐暗房无彩度激活态实心与大尺寸轻细层次，根治撞标与跨表面风格割裂 | 中 |

## 3. 硬约束

来源标注：`PRD` = 简洁主 PRD v0.32；`MODULES` = 模块详细规格；`原型` = v05 可点击原型。

| 编号 | 约束 | 来源 | 工程含义 |
| --- | --- | --- | --- |
| C-01 | Windows 优先、离线可用，编辑与检查限本机 | PRD §2、MODULES M01-R04 | 不依赖任何云服务；本地起 HTTP 服务即可用 |
| C-02 | 不提供云端账号、云存储、代部署；无内置 AI 任务中心 | MODULES M01-R04 / M09-R04 | 认证、上传、队列全部是本机能力；不要预埋 SaaS 多租户结构 |
| C-03 | Git 是唯一正式项目历史；草稿只防丢，检查结果不是版本 | PRD §6、MODULES M07-R02 | 保存 = 一次 commit；**禁止引入第二套快照库**（CHG-007 已废弃） |
| C-04 | 顺序固定为：保存 → 分级检查 → 所需 Git 记录 → 可用版本 | MODULES M07-R01 | 状态机必须显式建模，不能把「保存成功」当成「已生效」 |
| C-05 | 素材身份与作品身份分开；按内容指纹判重，文件名不作依据 | PRD §5、CHG-021 | `media` 包以 sha256 为核心索引 |
| C-06 | 一份照片可被多个组照引用，仍保留单图身份；被引用素材不可删 | MODULES M04-R02 | 引用完整性检查必须先于删除 |
| C-07 | 页面与作品共用全站名字池，地址上限 60 字符，重名与保留字**不自动加序号**而是拦住保存 | MODULES M08-R01 | 地址注册表是独立领域对象，不是 slugify 工具函数 |
| C-08 | 分级检查结论「绑定受检状态」，外部变化即过期 | MODULES M07-R03—R04 | 检查结果要带输入指纹，否则无法判断过期 |
| C-09 | 只输出选定页面及实际引用；未使用素材不因导入自动公开 | PRD §6、MODULES M06-R01 | 发布 = 引用闭包计算，不是全量构建 |
| C-10 | 真实预览必须区别于已生效结果 | PRD、MODULES M01-R03 / M05-R08 | UI 必须能同时表达两种状态，不允许混称 |
| C-11 | 黑金视觉、低装饰密度、衬线标题 + 无衬线工具文字、**照片保留原色不被主题染色** | 原型、DESIGN 候选 | 令牌层必须保证媒体容器不参与主题着色 |
| C-12 | **i18n**：多语言可切换，中文为一等公民 | 用户要求（D-005） | 见第 6 节 |
| C-13 | 桌面优先，评审视口 1366×900 / 1366×768；宽度 <900px 或高度 <600px 回退自然滚动 | 原型 v05 | 布局必须支持「固定外壳 + 具名区域内部滚动」 |
| C-14 | 只读锁定覆盖所有窗口与写入入口；中断与刷新不自动解锁 | MODULES M09-R03 | 必须是项目级文件锁，不是 UI 禁用 |

## 4. 技术栈

版本号为 2026-10-17 检索所得（npm registry / 官方 changelog），实现前建议复核一次。

| 层 | 选型 | 状态 | 理由 | 复核点 |
| --- | --- | --- | --- | --- |
| 语言与包管理 | TypeScript strict + pnpm workspace + Node 24 LTS | 已定 | sharp / git / 子进程全在 Node 生态，一处复用 | 仓库 `engines` 钉版本，入口脚本统一选择 Node |
| 运行形态 | 无头内核 + localhost Web UI | 已定（D-003） | 见 D-003 | 端口映射与占位预检要一开始就有 |
| 桌面壳 | Electron 44（Tauri 2 备选） | 候选·实现时定 | 主进程原生带 Node，sharp 走 prebuilt；Tauri 的 sidecar 要按 target triple 命名外部二进制、更新器强制签名不可关，而 sharp + Git + spawn agent 全要 Node | 壳只在最后一步引入 |
| Studio 前端框架 | **Vite + React**，自带轻量 Node 服务 | 已定（D-012） | 壳内只需 `http://127.0.0.1`；文件 IO / sharp / git 走同进程 API。不走 Next：打包进 Electron 要跑 Next 服务，静态导出又拿不到服务端能力 | 与运行时共享 `packages/i18n` 的 message 目录，不共享框架 |
| 模板运行时 | Next.js App Router + static export | 已定（D-004） | 团队经验 + 图片优化 | 多语言下的静态导出策略（第 6.5 节） |
| 数据层 | 无数据库；人类可读文件（`content/**` + `project/*.json`）+ 可重建的只读索引 | 已定 | Git 是唯一历史；用户 agent 要能读改；diff 可审 | 索引必须可删可重建，绝不可成为第二真相 |
| 校验契约 | zod 单一事实源 → TS 类型 / 表单校验 / JSON Schema | 已定 | 同时服务 Studio、运行时与 Skill；JSON Schema 交给 agent 用 | 诊断文案必须走 code + params（第 6.2 节） |
| Git 操作 | 抽象层 + 系统 git（execa）优先，isomorphic-git 兜底 | 已定 | 退出码与命令输出可留档，符合 PRD 证据要求 | 用户机器没有 git 时的降级路径 |
| 媒体处理 | sharp；sha256 文件指纹；EXIF 读取 | 已定 | 与现仓一致（C-05） | 缩略图缓存目录不入 Git |
| 样式与令牌 | `packages/design-tokens` 输出 CSS 变量；Tailwind 只做布局工具；组件自研 | 已定（D-007） | 黑金与照片保色必须自控 | 见 5.4 |
| 行为基元 | Base UI `@base-ui/react` 1.9.0（1.0.0 于 2025-12-11） | 建议 | 弹层、选择、Tab、开关、Tooltip 的行为与无障碍不该自研，外观也不该外包 | 必须用新包名：旧名 `@base-ui-components/react` 停在 `1.0.0-rc.0`（2025-12-04）；1.x 内已有 3 次 breaking，故 `packages/ui-primitives` 封装为必需 |
| 数据密集件 | TanStack Table **v9**（9.3.1，9.0.0 于 2026-08-04）+ TanStack Virtual 3.14.21 | 建议 | 队列、诊断列表、历史列表、素材表都靠它 | v8 自 2022-06 起长期为默认版本，实现要按 v9 API 写 |
| 拖拽 | 分级：帧排序优先「按钮 + 键盘」；跨分组搬运用 pragmatic-drag-and-drop 4.0.0（2026-09-24） | 建议 | 组照帧排序规模小（≤20 帧），按键移动比拖拽更可靠、更易做无障碍；拖拽不进关键路径 | pragmatic 仅 3 名 contributor、无 Release/tag、57 条提交中 54 条是内部 monorepo 同步；dnd-kit 经典线停在 `@dnd-kit/core` 6.3.1（2024-12-05）但仓库仍在活动（12 周 31 次提交） |
| 表单 | react-hook-form 7.90.0 + zod 4.6.7 | 建议 | 与 zod 单一事实源天然对齐 | 不用组件库自带 Form，避免双套校验 |
| 状态 | zustand 5.0.15 | 建议 | 单一 store 足够；跨窗口一致性靠文件锁与文件监听 | — |
| 富文本 | 暂不引入（Tiptap 3.32.0 备查；Lexical 仍 0.52 未到 1.0） | 暂缓 | PRD 正文是结构化字段（三段必交、可为空），先按字段存 | 只在「分章叙事页」需要自由版式时再评估 |
| i18n | ICU MessageFormat 单一 message 目录；运行时用 next-intl，Studio 用自建轻量 `t()` 读同一目录 | 已定方向（D-005），细节待定 | 见第 6 节 | 见 6.5 |
| 测试 | vitest（包）+ playwright（工作台 / 公开页） | 已定 | 与现仓习惯一致 | 单一 `pnpm check` 入口 |
| CI | GitHub Actions（windows-latest） | 已定 | 产品本身是 Windows 优先 | 分支保护需 GitHub Pro |

## 5. 组件库选型（Round 1 结论）

### 5.1 先把问题问对

被问的是「有没有比 Ant Design 更适合这类产品的组件库」。但真正的结构事实是：**这套工作台里，能交给组件库的只有交互基元；占版面最大的是固定外壳、分区内部滚动、真站预览 iframe、设备框、诊断列表、拖拽排序、状态表达——业内没有任何库能开箱提供**。

所以比选的是三件事：① 它的视觉体系有多难被黑金覆盖（改造偏离度）；② 它到底替我们省掉了哪些真正贵的组件；③ 升级一次要还多少债。

### 5.2 评分维度与权重

权重由「策展感是产品卖点」与「单人主力 + 社区协作者」这两个前提反推。

| 维度 | 权重 | 说明 |
| --- | --- | --- |
| 视觉可控 / 黑金改造偏离度 | 25% | 最终界面有多少由库决定 |
| 可移交部分的覆盖度 | 15% | 只评它能真正替我们做的那些控件 |
| 与项目模型（zod / 文件 / Git）贴合度 | 15% | 是否迫使我们维护双套状态或校验 |
| 长期维护与升级 | 15% | 大版本迁移成本、维护活跃度 |
| 交付风险与单人可持续性 | 20% | 缺这个维度会得出「自研必胜」的假结论 |
| 社区贡献门槛 | 5% | 新人能否看懂并改 |
| 体积与运行性能 | 5% | Electron 下安装体积由 Chromium 主导，权重应低 |

### 5.3 四方案打分（1–5 分，分数为判断值，非实测）

| 方案 | 视觉 25% | 覆盖 15% | 贴合 15% | 维护 15% | 风险 20% | 门槛 5% | 体积 5% | 加权 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Ant Design 6（6.6.6，v6.0.0 于 2025-11-21） | 2 | 5 | 2 | 4 | 5 | 5 | 2 | **3.50** |
| Mantine 9（9.7.2，9.0.0 于 2026-03-31） | 3 | 5 | 3 | 4 | 4 | 3 | 3 | **3.65** |
| Semi Design | 2 | 5 | 2 | 3 | 4 | 3 | 2 | **3.05** |
| Base UI + 自研令牌与组件 | 5 | 2 | 5 | 5 | 2 | 2 | 5 | **3.80** |
| ~~Arco Design~~（2.66.18，仅补丁） | — | — | — | 1 | 1 | 3 | 2 | 已排除（D-006） |

**关键读数不是排名，而是分差**：3.80 / 3.65 / 3.50 之间不到 0.3，说明「选哪个库」根本不是主矛盾——**主矛盾是「外观层要不要外包」**。所以结论必须是分层，不是选一家。

### 5.3.1 2026-10-18 复核后的修订

| 方案 | 修订 | 修订后加权 |
| --- | --- | --- |
| Base UI + 自研 | 「维护」5 → 3：1.x 内三次 breaking（v1.3.0 / v1.5.0 / v1.6.0），且 1.0 时刚改过一次包名 | **3.50** |
| Mantine 9 | 维持 3.65：triage 质量全表最好（纯 issue 仅 14 条），但 8 年 8 个大版本、无 codemod（改由 LLM 文档辅助迁移），peer 锁 `react ^19.2.0` | **3.65** |
| Ant Design 6 | 维持 3.50：纯 issue 962 条但 contributor 2,780、大版本约 3 年一次且提供 codemod | **3.50** |

修订后三个方向落在 **3.50–3.65**，差 0.15 小于判断值本身的误差；把「社区贡献门槛」从 5% 提到 15%（本项目明确要接社区协作者）即可让 AntD 反超。**结论：分数不能用来定案**，改用 5.10 的硬约束筛选与真实页面 A/B。

### 5.4 结论：三层分工

| 层 | 归属 | 内容 |
| --- | --- | --- |
| 行为层 | 外部库（Base UI） | 弹层、选择器、Combobox、Tab、开关、滑块、Tooltip 的行为与无障碍。**行为永不外包给外观库，外观永不由行为库决定** |
| 数据层 | 外部库（TanStack Table / Virtual、pragmatic-drag-and-drop） | 队列、诊断表、历史列表、素材表、排序 |
| 外观层 | 自研（`packages/design-tokens` + 约 18–25 个组件） | AppShell、SplitPane、Toolbar、SidebarQueue、FieldGroup、StatusBadge、DiagnosisList、DeviceFrame、PreviewFrame、AddressInput、EmptyState、ReadOnlyBanner、ImportQueueRow 等 |

### 5.5 为什么不选 Ant Design（逐条给反例检查）

1. **它最值钱的三个组件在我们这里恰好不成立**。
   - 大表格 → TanStack Table 覆盖 90%，我们需要的行高、状态色、分组头本来就要自绘。
   - 树 → 合集是「扁平列表 + 缩进 + 拖拽」，不是完整 ARIA tree，用 listbox 模式实现成本远低于自研一棵树。
   - 日期选择器 → **本产品几乎不需要**：拍摄参数是「从照片读出、可改可删」的字段，历史与版本是显示型时间戳。这一条直接砍掉 AntD 的一大半价值。
2. **Form 会与 zod 单一事实源打架**。AntD Form 自带状态与校验系统，而我们的校验契约必须是 zod（C 系列的 schema 要同时给运行时和 Skill 用）。引入它等于长期维护两套校验。
3. **视觉偏离不可逆**。AntD v6 已默认 CSS 变量、默认支持 React 19，工程上没问题；问题是表单一多、表格一密，界面会稳定地长成「Ant 系统后台」，而产品卖点恰恰是「有立场的黑金策展感」。改造要覆盖 primary 色阶、中性色、圆角、动效、控件高度一整套。
4. **它解决的是我们没有的痛点**。AntD 的价值在企业级多租户中后台；本产品是单用户本地工具，没有权限矩阵、没有多语言后台配置、没有海量表单。

**反例边界（诚实记录）**：如果后续「任意模块配置器」或「多来源条件构建器」落地，出现 ≥3 个复杂条件配置界面，AntD 的 ProComponents 会明显划算——届时允许局部引入，但必须走 5.7 的闸门。

### 5.6 业界同类产品的实证

做「本地优先 + 内容编辑工作台 + Git 为历史」这一类产品的项目，主界面几乎都不交给通用组件库：Sanity 用自研 `@sanity/ui`；Payload v3 用自研 `@payloadcms/ui`；Keystatic 用自研 `@keystar/ui`（底层 React Aria）；TinaCMS、Directus、Ghost Admin 同样是自有 UI。共同点是：**它们的外观层就是产品本身**。

（据各项目仓库结构判断，未逐行核对；若要把这条写进 ADR，应各取一个 PR 或目录作证据。）

### 5.7 什么情况下回头引入 AntD（触发条件）

任一触发即重新评估，且只允许**局部**引入并被隔离在 `packages/ui-*` 内：
- 出现 ≥3 个复杂条件配置界面（规则构建器 / 任意模块配置器）；
- MVP 排期失守，且缺口集中在「树 + 大表格」两类；
- 团队扩张到 ≥3 名前端，需要降低新人上手门槛。

### 5.8 已排除

| 方案 | 排除理由 |
| --- | --- |
| Arco Design | D-006：功能停更 + React 19 兼容不完整 |
| Semi Design | 外观不可控 + 生态薄（周下载 28,432，为 antd 的 0.7%）。**不再是「停更」理由**：GitHub Releases 停在 v2.88.2（2025-11-18，官方声明后续只在 npm 发布），npm 已到 2.104.0（2026-10-09）、12 周 85 次提交，维护仍在进行 |
| MUI | Material 视觉与黑金冲突最大；每个大版本「几乎重写 API」，且 v4→v5 曾被 React 18 逼迁 |
| Park UI | 仓库实为 `chakra-ui/park-ui`（`park-ui/park-ui` 是 404）、npm 无 `@park-ui/react`、12 周 0 提交、最新发布 2024-11-22（停更约 23 个月） |
| Radix Themes | 2026-01 后无新版，节奏放缓（Radix Primitives 本身仍可用；注意其 GitHub Releases 数为 0，版本只能看 npm） |
| dnd-kit | **排除理由改为「不用于关键路径」**：经典线 `@dnd-kit/core` 停在 6.3.1（2024-12-05），新线 `@dnd-kit/{react,state,vue,svelte,solid}@0.5.1`（2026-10-15）仍在发，仓库 12 周 31 次提交、周下载 28.7M（全表最高）——它没有停更，是「经典线冰封 + 版本线分裂」 |
| 富文本（Tiptap / Lexical） | 正文是结构化字段，编辑器后置（见第 4 节） |

### 5.9 数据来源与复核要求

版本与活跃度检索于 2026-10-17，并于 2026-10-18 用四路调研（GitHub + npm 指标、中文社区、英文社区、9 个同类产品源码核对）复核；来源为 npm registry、GitHub API、包内实际文件清单、各项目官方 changelog。**实现前必须复核**：Base UI 版本与包名、TanStack Table 主版本、Electron 主版本三项。判断性结论（视觉偏离度、覆盖度打分）无实测支撑，属本轮判断值，不得写成营销口径。

复核中已验证的四个坑（写入实现清单）：`@base-ui/react` 新包名（旧名停在 RC）、`@dnd-kit/core` 经典线冰封、`@park-ui/react` 不存在、TanStack Table 已在 v9。

### 5.10 反证与硬约束筛选（2026-10-18 四路调研）

调研结论先说清楚：**没有任何一家在四条硬线上全胜，加权分不能用于定案**。以下是复核后的事实、被推翻的说法，以及改用硬约束筛的结果。

#### 5.10.1 被推翻或修正的说法

| 上一版说法 | 复核后的事实 |
| --- | --- |
| dnd-kit 已停更 | 经典线 `@dnd-kit/core` 停在 6.3.1（2024-12-05），但仓库 12 周 31 次提交、新线 `@dnd-kit/{react,state,vue,svelte,solid}@0.5.1`（2026-10-15）仍在发，周下载 28.7M（全表最高）。它没停更，是经典线冰封 + 版本线分裂 |
| pragmatic-drag-and-drop 可放心替代 | 仍推荐但须记账：contributor 仅 3 人、57 条提交中 54 条标题是 `Synchronise latest changes`（内部 monorepo 同步，不能当 changelog 读）、无 Release 无 tag，版本只能看 npm（4.0.0，2026-09-24） |
| Semi Design 已停更 | GitHub Releases 停在 v2.88.2（2025-11-18，官方声明后续只在 npm 发），npm 已到 2.104.0（2026-10-09）、12 周 85 次提交。排除理由改为「外观不可控 + 生态薄」（周下载 28,432，antd 的 0.7%） |
| Base UI 已 1.0 稳定 | 包名已改：必须 `@base-ui/react`（1.9.0）；旧名 `@base-ui-components/react` 仍停在 `1.0.0-rc.0`（2025-12-04），装错会锁死在 RC。1.x 内三次 breaking：v1.3.0、v1.5.0、v1.6.0 |
| 未提 Table 版本 | TanStack Table 已在 **v9**（9.3.1，9.0.0 于 2026-08-04；v8 自 2022-06） |
| Park UI「预设停更」 | 仓库实为 `chakra-ui/park-ui`（`park-ui/park-ui` 是 404）、npm 无 `@park-ui/react`、12 周 0 提交、最新发布 2024-11-22 → 从候选池剔除 |
| Ghost Admin 自有 UI（Ember） | 已迁到 React + Vite + Tailwind + Radix（`apps/shade`），「自有 UI」要按版本说 |
| 未比较 i18n 能力 | 包内 locale 文件：antd 76、Semi 57、Arco 84；**Mantine / Base UI / Radix / shadcn 均为 0** |
| 未比较样式交付 | antd 与 Chakra 走 CSS-in-JS 运行时（antd 48 个运行时依赖）；Mantine 必须显式 `import '@mantine/core/styles.css'`（包内 212 个 CSS，静态、可离线）；Base UI 零 CSS |

#### 5.10.2 同类产品源码核对（内容/CMS 后台）

9 个「本地优先 + 内容编辑工作台 + Git 为历史」类项目的实际依赖：

| 产品 | 外观/行为底座 |
| --- | --- |
| Sanity | 自研 `@sanity/ui`（仅 clsx、motion、floating-ui） |
| Payload v3 | 自研 `@payloadcms/ui` + `@faceless-ui/*` + dnd-kit |
| Keystatic | 自研 `@keystar/ui`，底层 React Aria 3.50 / React Stately 3.48 |
| TinaCMS | Radix + Plate + Ariakit + TanStack Table + Tailwind |
| Directus | 全自研 Vue（约 258 个组件） |
| Strapi | 自研 `@strapi/design-system` + `@strapi/ui-primitives`（底层 14 个 Radix 包） |
| Ghost Admin | React + Vite + Tailwind + Radix（`apps/shade`） |
| Decap CMS | Emotion + `decap-cms-ui-default` |
| VS Code | 零组件库（自研 DOM） |

**没有一个用 AntD / MUI / Mantine。** 用 AntD 的反例全部集中在「低代码 / 数据表后台」：NocoDB 65,288 stars（ant-design-vue）、NocoBase 24,602（antd 5.24.2）、Apache Superset 75,175（antd 6.6.5）、Appsmith（Blueprint）、ToolJet（Bootstrap + Radix）。

这条证据的意义不是「跟着抄」，而是划出产品类别的分界：**内容工作台（外观即产品）走自研或 headless；低代码/数据表后台走整库。**

#### 5.10.3 四条硬约束的逐条比对

| 硬约束 | Ant Design 6 | Mantine 9 | Base UI + 自研外观 |
| --- | --- | --- | --- |
| 黑金外观是卖点 | 库决定界面；token 生效边界无文档（antd #56603 维护者确认「Spin 的 token 覆盖掉 List 的样式」，且修复推到 v6）；社区强定制案例：为改一个 Select 下拉背景耗时 40 分钟、最终只能 `.ant-select-dropdown{background:#1f1f1f!important}` | 库决定界面；主题可覆盖到组件级，但**无量化实测**能证明能做成本产品要的黑金；英文社区有「over-engineered」的强烈反感证词（被公司强制使用的场景） | 外观 100% 自有（本仓已存在，见 5.10.4） |
| i18n 硬要求（D-005） | 自带 76 个 locale，但只覆盖分页/日期/空态等几十个词；`message` / `notification` / `Modal.confirm` 等**静态方法拿不到 ConfigProvider context**（官方文档明写），而这正是工作台里确认/提示最主要的调用方式；CJS/ESM 混用会让 locale 静默失效（#56003、#57753，半年内两次） | 包内 0 个 locale：100% 自管，无静默英文风险；日期需自行接 dayjs locale | 同 Mantine：0 个 locale，100% 自管 |
| Electron 本地优先 | CSS-in-JS 运行时 + 48 个运行时依赖；同构 dashboard 实测 1.3 MB（antd）vs 577 KB（shadcn） | 静态 CSS（212 个文件），可离线打包；5 个运行时依赖 | 零 CSS；5 个运行时依赖 |
| 社区协作者能改 | 门槛最低（任何前台都认识 antd），但协作者会改 `antd` 的 props，而不是改我们的设计系统 | 中等；社区有现成 pattern 可抄 | 门槛最高；必须靠 `packages/ui-kit` 把「改外观」变成改一个包 |
| 单人可持续性 | 最省决策 | 最省集成（单张表可省 150–200 行胶水代码） | 需自建；公开基线：**~43 人日 / 8–9 周**（含 token、Storybook、axe-core、CI，其中约 1/4 花在基建与 a11y 验收） |

#### 5.10.4 本项目的决定性事实

**外观层不是待开发项，而是已存在的资产**：原型已有 41 屏、`src/styles/app.css` 622 行 / 607 条规则、`src/styles/tokens.css` 40 行令牌、`src/components/ui.js` 34 行内的 15 个基元（icon / link / button / badge / infoTip / sectionHeading / notice / saveDock / empty / header / image / field / statusBand / photoCard / reportRow）。

所以「买一套外观」等于买回来再覆盖，是纯亏；要买的是**行为、无障碍与数据件**。这一条不依赖市场数据，只依赖本仓已有物。

#### 5.10.5 结论（按证据强度分层）

1. **主路线不变**：Base UI（行为）+ TanStack Table/Virtual（数据）+ 自研黑金外观（卖点）。但风险要写实——`packages/ui-primitives` 封装从「可选」升为**必需**（12 个月内 3 次 breaking，禁止业务代码直接 import `@base-ui/react`）。
2. **拖拽改为分级**：帧排序（≤20 帧）优先「上移/下移按钮 + 键盘」，拖拽只作增强；跨分组搬运才用 pragmatic-drag-and-drop。理由：它只有 3 名 contributor、提交历史不可读，不该进关键路径。
3. **Mantine 保留为受控例外**：若第二批（批量维护 / 审计看板 / 内容治理）落地后，表格与字段密集页反复超预算，允许在 `apps/workbench` 的**单一路由**内引入 Mantine 的 Table / Pagination / DatePicker，覆写到黑金 token；不得扩散到首屏与访客站。
4. **AntD 的 5.7 触发条件不变**，不因本次调研升级。
5. **Rich text 维持暂缓**：正文是结构化字段，编辑器只在「分章叙事页」需自由版式时再评估。

#### 5.10.6 为什么现在不应直接定案

社区里最有操作性的判据是「当组件库开始妨碍你写功能时，才是换库的信号」。本产品还没有写过一行真实功能，现在任何定案都是**在市场印象上做决定**，不是在真实摩擦上做决定。

建议 2–3 天做一次同页 A/B：A（Base UI + 现有令牌）与 B（AntD 6 + 主题覆写）各复现 **W06 作品列表 + 批量操作栏**（原型已有像素基准），用同一套验收：

- 视觉：与原型截图逐项比对，偏离项计数（目标 A ≤ 2 处、B ≤ 5 处）；
- 行为：批量选择、全选、跨页保持、确认弹窗、撤销；
- 中文输入法：搜索框拼音输入不吞字、不误触发提交；
- i18n：切英文后无残留中文、无库文案静默退回英文；
- 键盘：Tab 走完列表 → 批量栏 → 弹窗，焦点不丢；
- 打包：Electron 冷启动与首屏产物体积（目标 B ≤ A × 1.5）。

任一项不过则该方案降级；两项都过则按「偏离项更少」定案。

## 6. i18n 架构约定（C-12 展开）

i18n 不是「界面文案抽个字典」，它先约束了**错误与状态的表达方式**。这一节是硬约定，违反会导致后期翻译要重写规则执行器。

### 6.1 必须覆盖的四个层面

| 层面 | 内容 | 边界 |
| --- | --- | --- |
| Studio 界面 | 菜单、表单标签、按钮、帮助、空态、错误提示 | 全部进 message 目录，不硬编码 |
| 运行时公开站 | 导航、空态、错误页、复制链接、页脚、无障碍标签 | 与 Studio 共用 message 规范，独立 catalog |
| 诊断与检查结论 | 分级检查的每条结果、阻塞理由、修复建议 | 必须是 code + params，见 6.2 |
| 文档与社区 | 贡献者文档、issue 模板、提交规范 | 中文为主语言，英文为第二语言（推进节奏待定） |

### 6.2 诊断与错误：code + params，禁止拼好的句子

- 规则执行器只输出 `{ code, severity, params, target }`，**不允许**在规则里拼「标题超过 20 个字符」这样的成品句子。
- 文案在 message 目录里按 `code` 查表，参数做 ICU 插值。
- 理由：① 换语言不用改规则；② Skill 与 agent 拿到的是稳定 code，可判断与复现；③ 同 code 可聚合同类问题（PRD 要求「同问题合并影响位置」）。
- 这条同时约束 Studio、运行时与 `skill-cli`：三者共用同一份 code 表。

### 6.3 内容与语言的关系

- 作者撰写的内容（标题、正文、图注）**不自动翻译**，也不做多语言内容副本；首版一种内容语言。
- 站点壳层（导航、按钮、空态、错误页）跟随站点语言设置。
- 检查器不得把「内容语言与界面语言不一致」判为错误。

### 6.4 地址与名字池不受语言影响（已被 D-021 取代）

- ~~地址是全站唯一标识（60 字符、共用名字池、父子联动、保留字拦截），按语言分池会直接破坏唯一性，明确不做。~~
- **本节结论已被 D-021 推翻（2026-10-18）**：地址池按语言独立取名，唯一性只在同一 locale 内校验；跨语言重名允许，`hreflang` 靠 `pageId` 关联。保留本条只为说明当时为什么担心——担心的是「唯一性没有定义域」，D-021 的解法是**把定义域从全站改成单语言**，唯一性并没有被放弃。
- 仍然成立的部分：60 字符上限、父子前缀联动、保留字拦截、改标题不改地址。

### 6.5 技术选型（细节待定）

- 统一使用 ICU MessageFormat 作为 message 格式，全仓一份规范。
- 运行时（Next.js App Router + static export）：locale 策略已定 = **每种语言生成一份独立站点产物**（D-018），不做 `/en/` 子路径单产物；地址池按语言独立取名（D-021），唯一性只在同一语言内校验。
- Studio（Vite + React，D-012）：自建轻量 `t()`，与运行时**共用同一份 message 目录**（`packages/i18n`），不共用框架与渲染层。
- `packages/i18n` 作为独立包，向上暴露 `t(code, params)`；诊断 code 表与界面文案分文件存放，避免耦合。

### 6.6 排版与字体

- 中文衬线标题字体栈需要显式声明（现仓已有中文渲染踩坑记录，新仓直接内置字体栈与回退顺序）。
- 中英混排：数字与英文使用无衬线工具字体，避免衬线在中英混排下断字。
- 字号与行高必须在令牌层按语言给出差异（同一套令牌，不同语言的 measure 不同）。

### 6.7 验收点

- 切换到第二语言后：无硬编码中文残留、无布局溢出、无乱码。
- 同一条诊断在两个语言下 code 相同、仅文案不同。
- 地址、素材指纹、Git 提交内容不因语言切换而变化。

## 7. 仓库结构（待建）

```
photography-site-builder/
├─ AGENTS.md / CLAUDE.md            薄入口，只做路由
├─ README.md / CONTRIBUTING.md / GOVERNANCE.md / CODE_OF_CONDUCT.md / SECURITY.md / LICENSE
├─ .github/  workflows · ISSUE_TEMPLATE/ · pull_request_template.md · CODEOWNERS · copilot-instructions.md
├─ apps/                             **不发布**的宿主与运行时
│  ├─ studio/                       工作台（先本地 web，后套 Electron 壳）
│  └─ site-runtime/                 模板运行时（访客站）
├─ packages/                         **可发布 / 可被外部引用**的单元，13 个（ADR-0004）
│  ├─ core-schema/                  zod 单一事实源 + 地址池/保留字（并入原 address）
│  ├─ project-io/                   项目目录读写与版本迁移
│  ├─ media/                        sharp、sha256 指纹、EXIF
│  ├─ git-service/                  保存 = commit、历史、保护现场
│  ├─ validation/                   装配、分级、Result、退出码
│  ├─ checks/                       12 条判定器（一条规则一个纯函数，零 I/O）
│  ├─ compose/                      取材、跟随/固定、模块 → 页面
│  ├─ site-runtime/                 渲染内核（纯函数，不落盘）
│  ├─ templates/                    模板加载器 + 5 套内置预设 + 加载校验
│  ├─ ui-tokens/                    黑金令牌，媒体容器不参与着色
│  ├─ ui-kit/                       行为基元（Base UI）+ 工作台自研组件
│  ├─ i18n/                         文案目录 + t()（C-12 的落点）
│  └─ skill-cli/                    命令白名单、参数校验、退出码
├─ examples/                        可直接打开的完整样本项目（演示 / 验收 / 新人上手）
├─ templates/                       （不存在：内置预设随 `packages/templates` 发布，见下）
├─ fixtures/                        正常 / 异常 / 缺件 三个最小样本（测试用）
├─ tests/e2e/
└─ docs/                            ROADMAP · specs · architecture · adr · dev · contributing · records
```

**划分口径：能不能发出去。** `apps/` 里的东西只在本机跑、永不发布；`packages/` 里的东西要么发布、要么被 `skill-cli` 与外部模板引用，所以它们的公共入口与版本必须受控。同类项目的实证是 5/5 都用这条口径（payload 的 45 个可发布包 vs 只做宿主的 `app/`；directus 的 `api/` `app/` `sdk/`），但目录名各叫各的（`app/` `dev/` `dev-projects/` `examples/`）。我们保留 `apps/`（pnpm 与 Turborepo 生态的通用约定），**只吸收它们真正的分类规则，不吸收命名**。

**`examples/` 与 `fixtures/` 不是同一件事**：`examples/` 是能给人看的完整项目（带真实照片与成品站），`fixtures/` 是给测试用的最小样本（几十 KB、字段边界齐全、故意含异常）。五个参照项目全部有前者（payload `examples/` 13 个、sanity `dev/` 14 个、keystatic `dev-projects/` 6 个、tina `examples/` 5 个）；只有把示例塞进 `apps/` 才会与 studio 争"谁是 app"。

**模板是数据，但加载器是包**（P-Q01 / ADR-0004 修正了本节早期结论）：`packages/templates` 只做「读取 + 校验 + 5 套内置预设」，预设本身是随包发布的 JSON 数据（`packages/templates/presets/*`），不单独占一个根目录。用户的自定义模板永远放在**用户项目目录**里（`docs/specs/template-contract.md`），不经过 npm——一旦要求 `npm install` 才能用模板，就击穿了「项目文件自持」的产品前提（PRD 四件套）。

### 7.1 包边界门禁（D-002 的配套，必须自动化）

13 包细分只有在边界被机器检查时才成立，否则半年内会退化成一个平铺目录。规则分两层：

**第一层：`package.json` 的 `exports` 白名单（最有效）**。每个包只导出明确列出的入口，深层路径一律不可达。同类项目里 sanity 的做法是 `boundaries/entry-point: error` + `default: disallow`（允许清单之外全部报错），这比"约定不许 import"强得多——因为违规会当场失败，而不是靠人 review 发现。

**第二层：方向规则（eslint `import/no-restricted-paths` 或 `dependency-cruiser`，进 `pnpm check`）**：

1. `packages/*` **不得** import `apps/*`
2. `apps/site-runtime` **不得** import `apps/studio`（反向同样禁止）
3. `ui-kit` / `ui-tokens` **不得** import 业务包（`compose` / `project-io` / `validation` / `checks`）
4. `core-schema` 保持**零运行时依赖**（除 zod），任何包都不得反向 import 依赖它的上层

执行方式：`dependency-cruiser` 或 eslint `import/no-restricted-paths` 写进 `pnpm check`，PR 时跑。规则文件本身纳入评审，改规则要说明理由。

### 7.2 用户项目目录契约（D-015）

这是**用户自己的摄影项目目录**，不是本仓。它同时是 Studio 的打开单位、Skill 的工作目录、Git 的仓库根：

```
我的作品集/                        ← 目录名由用户起，可含中文
├─ project.json          必需。schemaVersion / site / navigation / addresses（**按语言分池**，约束 4）；不存作品内容
├─ content/
│  ├─ works/<ULID>.md    作品（单图与组照同一套 schema），一件一个文件，文件名是 id 不是 slug
│  ├─ pages/<ULID>.md    站点页面（关于、联系等）
│  ├─ assets.json        全部照片的元数据（指纹、EXIF 摘要）——高频结构化数据，不拆文件
│  └─ collections.json   合集树
├─ assets/
│  ├─ originals/         原图副本（<sha256>.<ext>；默认不进 Git，见 D-031）
│  └─ public/            响应式变体与缩略图（可重建，不进 Git）
├─ .drafts/              未保存草稿：防丢，但不是版本（M07-R06）
├─ .lock                 项目级独占锁（C-14）
├─ .gitignore            工具生成，不手改
└─ .git/                 唯一正式历史（M07-R02）
```

**`content/features/` 首版不建**（L-Q01 结论）：站点级设置归 `project.json`，不设第二处。将来真出现「大段站点文案」再回来加，届时按 ADR 流程。

三条约束：

1. `project.json` **不得**存作品内容——作品只在 `content/`，否则必然双写、必然漂移。
2. 一切可重建的产物（变体图、索引、构建输出）都不进 Git，靠 `schemaVersion` + 重建命令恢复。
3. `.drafts/` 与 Git 的关系必须显式写进文档：草稿是防丢不是版本；恢复前先保护当前现场。

第四条（D-021 的落地）：`addresses` 是 `{ [locale]: { [pageId]: slug } }` 的两层结构，**不是**平铺的一个池。含义有三：唯一性只在同一 locale 内校验；某语言缺地址时视为「该语言未发布此页」，不自动继承中文地址；跨语言切换靠 `pageId` 关联，不靠地址相同。

### 7.3 落地顺序（阶段 0–3）

「先贯穿一条链路、再补齐骨架」（D-017）的具体排法。每个阶段都有可运行的验收，不靠「写完了」判断。

**前置条件**：阶段 0 开工前，第 14 节的**批 1（G-01 数据模型 / G-02 目录契约 / G-08 产物契约）**必须先产出并冻结。理由是这三项决定 `packages/*` 的导出形状与 `types` 骨架，先建仓会让空壳包按「先用着」的形状定型，之后再改就要动全部调用方。

**阶段 0 · 骨架（1–2 天，只写配置与空壳）**

- 根配置：`pnpm-workspace.yaml`、`package.json`（`packageManager` + `engines.node >=24`）、`tsconfig.base.json`、`.npmrc`、`.gitignore`、`LICENSE`、`.changeset/config.json`（`fixed` 全包组，D-026）。
- 入口四件：`AGENTS.md`（≤150 行）+ `CLAUDE.md`（一行 `@AGENTS.md`）+ 两个 3 行适配文件。
- CI：**一个** `ci.yml`（install / lint / typecheck / test / docs:check），用 `paths:` 分流；PR 模板带 Before / After / Why / release-note 四段。
- 门禁：`scripts/check-agent-docs.mjs` 先实现 8.4 的第 1、2、5、7、8 条（链接、路径、域封闭、无符号链接、命令存在性）。
- 13 个 `packages/*`：`package.json` + `src/index.ts` 空导出 + `exports` 白名单，不含业务代码。
- **验收**：`pnpm install && pnpm check` 全绿；故意把 AGENTS.md 里一条路径改错，`docs:check` 必须失败。

**阶段 1 · 内核最小闭环（可无界面跑通）**

- 实现顺序按依赖：`core-schema` → `project-io` → `media`（指纹）→ `git-service` → `validation`（先 3 条规则）→ `checks` → `compose`（先 1 个页面）→ `site-runtime` + `templates`（先 1 套预设）。**`project-io` 不得 import `media`**（P-Q04）：需要哈希时由调用方传入已算好的摘要。
- `skill-cli` 阶段 1 的落地范围是 `init` / `check` / `build` 三条（D-041：命令面本身是 5 条业务命令 + `session` 组，不是上限）。
- **验收**：在空目录里由命令行完成「初始化 → 导入 3 张图（`init --assets`）→ 写 3 件作品 → 检查 → 生成站点 → 自动 commit」；`dist/<locale>/site-manifest.json` 的 `inputs` 指纹与源文件一致；改一张图后对应页面结论变「过期」。

**阶段 2 · Studio 与真实预览**

- `apps/studio`（Vite + React）接入 11.2 的三条本机服务安全约定；预览写 `dist/.preview/`。
- **验收**：浏览器里完成与阶段 1 相同的链路；端口被占用时报错并给出更换方式，**不静默换口**；断网可用。

**阶段 3 · 骨架铺满 + 桌面壳**

- 25 个管理对象按宿主分组实现、10 个公开页、≥5 套模板预设（D-017）。
- Electron 壳：窗口、菜单、文件对话框、自动更新签名。
- **验收**：安装包在干净 Windows 上跑通全链路；卸载后用户项目目录仍可被命令行继续使用（无壳依赖）。

## 8. 文档结构与 AI 协作入口

三层，各管一件事：**入口层**回答「我该读什么」，**事实层**回答「它是什么」，**记录层**回答「当初为什么这么定」。三层之间只许链接，不许复制。

### 8.1 目录

```text
├─ AGENTS.md                  唯一权威入口（≤150 行，硬上限 300）：快照 / 读取顺序 / 红线 / 路由
├─ CLAUDE.md                  一行 `@AGENTS.md` 转发（Claude Code 支持文件导入）
├─ .cursor/rules/entry.mdc    3 行说明，指向 AGENTS.md（Cursor 不支持导入）
├─ .github/copilot-instructions.md  同上
├─ .github/                   PR 模板（Before/After/Why/Release note 四段）、ISSUE 模板、CODEOWNERS、workflows/ci.yml
├─ .agents/skills/<name>/SKILL.md    高频流程（3–5 个起步；AGENTS.md 只写「何时加载哪个」）
├─ README.md                  给人看的简介；**不写状态**
├─ CONTRIBUTING.md  GOVERNANCE.md  CODE_OF_CONDUCT.md  SECURITY.md  LICENSE(AGPL-3.0)
└─ docs/
   ├─ README.md               文档地图：唯一的导航入口（由 frontmatter 生成）
   ├─ ROADMAP.md              进度唯一权威：现在在哪、下一步做什么
   ├─ specs/                  现行权威（D-008）：PRD、模块、追溯、数据契约、objects/
   ├─ adr/                    NNNN-标题.md；只可 supersede；必带「否决了什么」
   ├─ architecture/           packages.md：13 个包各拥有什么、依赖谁、允许/禁止边
   ├─ dev/                    环境、命令、调试、测什么、怎么发布
   ├─ contributing/           代码风格、提交规范、PR 检查单、review 期望
   └─ records/                YYYY-MM-DD-主题.md，只增不改（调研、实验、迁移待办）
```

**`docs/ai/` 默认不建。** 我原本规划了 `MAP.md` / `RECIPES.md` / `PITFALLS.md` 三件，但横评 6 个开源项目（next.js、supabase、calcom、biome、TanStack Query、shadcn）后发现：**没有一家做到这个量级的分层**。主流形状是「一个 AGENTS.md + 一个 CONTRIBUTING.md + `.agents/skills/` 里 3–5 个流程」——supabase 22 个、next.js 21 个、biome 11 个 skill，全部是这个形状。所以改成：**先用单文件 + skills，真写不下再拆**；拆的门槛是 AGENTS.md 超过 300 行，或某个主题需要独立的输入输出契约。

### 8.2 AGENTS.md 只做四件事（≤150 行，硬上限 300）

1. **项目快照**：5 行——这是什么、给谁用、四件套各是什么。
2. **首次读取顺序**：3 步以内；其余一律靠任务路由，不靠顺序表。
3. **硬红线**：8 条以内，每条必须能被 grep 或脚本检查（例：`packages/*` 不得 import `apps/*`）。
4. **路由表**：任务类型 → 只读 1–2 个文件或 1 个 skill。

**参照系**：TanStack Query 的根 `AGENTS.md` 只有 **10 行**（纯路由，把 AI 条款引流到 34 行 `AI_POLICY.md`），next.js 的则是 **535 行**全量事实——两者都能工作，差别在于维护人数。单人 + 少量协作者取前者伸缩性更好；150 行是给「快照 + 红线 + 路由」留的余量，不是硬指标。

**不放**：架构细节、命令全表、目录说明、历史决策——它们分别属于 `architecture/`、`dev/`、`README`、`adr/`。入口文件越长，越容易被工具整篇塞进上下文然后被忽略。

### 8.3 六条硬规则

1. **单一入口 + 薄适配**：只有 AGENTS.md 承载规则；其余三个工具文件各 ≤5 行，一句话指向它。
2. **薄适配用「转发」，不用「复制」**。Claude Code 支持文件导入，因此 `CLAUDE.md` 只写一行 `@AGENTS.md`；Cursor 与 Copilot 不支持导入，各写 3 行说明并指向 AGENTS.md。先例：supabase 的 4 个 `CLAUDE.md` 全部只有一行 `@AGENTS.md`。**唯一不许的做法是符号链接**——Cherry Studio 的 `AGENTS.md` 就是 symlink→`CLAUDE.md`（git mode `120000`），在未开 Developer Mode 的 Windows 上 checkout 出来是 **0 字节**，读 AGENTS.md 的工具拿到空文件还照常开工，规则静默失效。本项目 Windows 优先，这条路直接封死。
3. **一个事实一个家**：同一事实只在一处展开，其余地方只链接。
4. **现行 / 决策 / 记录三分**：`specs/` 只放现行；被取代的进 `records/`；判断进 `adr/` 且必须写「否决了什么、为什么否决」。
5. **状态单一写点**：`docs/ROADMAP.md`（本文件只记设计与决策，不记进度）；README 与 AGENTS.md 都不写状态。
6. **编号由脚本分配**：ADR 与问题编号走取号器，禁止人工避让。

### 8.4 门禁：八条可自动化检查

`pnpm docs:check` 进 CI；本地 pre-commit 只跑第 1、2 条。**CI 用 `paths:` 限定触发**（只有 `docs/**` 与 `AGENTS.md` 变更时才跑），避免每次提交都等文档检查——biome 的 `lint_rule_docs.yml` 就是这么做的。

| # | 检查 | 防的是什么 |
| --- | --- | --- |
| 1 | 所有相对链接可解析 | 文档互相指向已删除的文件 |
| 2 | AGENTS.md 下**每一行提到的路径**真实存在 | 入口路由表腐化——这类体系最常见的死法 |
| 3 | 每篇文档 frontmatter 的 `sources: [路径]` 逐条存在 | 代码目录一挪，文档当天变红（最便宜的抗腐烂手段） |
| 4 | `docs/README.md` 由 frontmatter 生成，`--check` 防漂移 | 手写索引必然与内容脱节 |
| 5 | **文档域封闭集**：`docs/` 只允许 7 个子目录，根目录禁散 `.md` | 随手往 docs/ 丢文件，半年后没人知道该读哪篇 |
| 6 | ADR 与规格编号唯一且连续 | 人工避让撞号 |
| 7 | 仓库内无符号链接 | Windows 上静默失效（见 8.3 第 2 条） |
| 8 | AGENTS.md 里出现的每条 `pnpm <script>` 都存在于 `package.json`，且写明的 Node/pnpm 版本与 `engines`、`packageManager` 一致 | 规则里写了命令，命令早就不存在 |

第 2、3、8 条是同一种病：**入口文件里写着路径和命令，被测对象却悄悄搬走了**。calcom 是现成的病例——`agents/README.md` 41 条规则链接里 1 条断链（指向 `patterns-workflow-triggers.md`，实际文件叫 `patterns-trigger-dev.md`），另有 2 个存在的规则文件没被索引，而全仓没有任何机制发现这件事。

### 8.5 明确不做的四件

1. **不做中英双语配对**（`foo.md` + `foo.zh.md` + hash sidecar）。本仓文档主语言是中文、社区以中文贡献者为主；双语把每次修订成本翻倍，而它保护的是「海外贡献者读文档」这个尚未出现的需求。**产品 i18n 是另一件事**（C-12 / D-005），不受此限。
2. **不要求每个 PR 都写 ADR**。只有「维护者可能重新讨论的决定」需要写：架构、跨模块契约、磁盘/线路格式、流程变更、被否决的方案。琐碎改动强制留痕会把记录变成仪式，最后没人写。
3. **不做手写文档索引**。`docs/README.md` 由 frontmatter 生成。反例：规划仓 README 称 `plans/` 有 9 份、实际 83 份——手写索引的漂移不需要任何理由。
4. **不建「规则分节体系」**（`_sections.md` + `_template.md` + 按前缀分组的几十个规则文件）。calcom 这套有 47 个规则文件，需要人守索引，已经守漏了（见 8.4 末）。规则一旦多到需要自己的目录学，它就已经不是给 agent 读的，是给自己看的。

### 8.6 记录层的边界

`specs/` 写「现在必须怎样」，`adr/` 写「为什么是现在这样、当时否决了什么」，`records/` 写「那天发生了什么」。同一件事在三处各写一句概括可以，但**展开只能有一处**；发现两处都在展开时，删掉一处并留下链接。

## 9. 待拍板项

| 编号 | 事项 | 选项 | 推荐 |
| --- | --- | --- | --- |
| P-01 | 组件库路线（D-007） | A 三层分工不引通用库 / B AntD6 起步经封装层 / C Mantine 9 | **已拍板 A（2026-10-18）** |
| P-02 | Studio 前端框架 | A Next.js（与运行时同栈）/ B Vite + React（更轻、与壳更贴） | **已拍板 B（2026-10-18）**，见 D-012 |
| P-03 | 规格是否迁入本仓 `docs/specs/`（D-008） | A 迁入并宣布唯一权威 / B 规划仓保留权威 | **已拍板 A（2026-10-18）** |
| P-04 | 运行时多语言地址策略 | A `/en/` 子路径 / B 每语言独立产物 / C 地址前缀不入名字池 | **已拍板 B（2026-10-18）**，见 D-018 |
| P-05 | 正式产品名与正式预设命名 | — | **已拍板：首版前再定**，在此之前统一用占位作用域（D-019） |
| P-06 | 是否执行 2–3 天同页 A/B（5.10.6） | A 执行（Base UI vs AntD 6 各复现 W06 + 批量栏）/ B 跳过，直接按 A 路线定案 | **已拍板 A（2026-10-18）**，待排期执行 |
| P-07 | 首个可交付版本的范围 | A 垂直切片 / B 骨架铺满 / **C 两者都做** | **已拍板 C（2026-10-18）**：两者都做，按「先贯穿一条链路、再补齐骨架」的顺序，见 D-017 |
| P-08 | 多语言下地址池是每语言一份还是跨语言共享 | A 每语言独立取名（允许同名）/ B 一套池跨语言共享 | **已拍板 A（2026-10-18）**，见 D-021 |
| P-09 | monorepo 发版策略 | A changesets **fixed**（全包同号）/ B changesets independent（各包独立号） | **已拍板 A（2026-10-18）**，见 D-026 |
| P-10 | 13 个包的目录分组 | A 平铺 `packages/<name>` / B 按域分组 `packages/<scope>/<name>` | **已拍板 A（2026-10-18）**，触发线写死于 D-027 |
| P-11 | lint / format 工具链 | A Biome（单工具）/ B ESLint + Prettier | **已拍板 B（2026-10-18）**，见 D-028 |

## 10. 原型资产的处理（v06 冻结方案）

**现状**：规划仓 `prototypes/photography-site-builder/` 已到 v06，覆盖 15 个工作台屏（T01–T15）、9 个弹层（D01–D09）、10 个公开页（W01–W10，含 C01 大图），合计 25 个管理对象；零依赖、纯 HTML/CSS/ES modules + 内存假数据。配套证据在 `docs/product/photography-site-builder/evidence/v06/`（约 100 张截图 + VALIDATION.md + 两份 json）。

### 10.1 定性：它是参考实现，不是产品代码，也不是规格

- **不是产品代码**：vanilla JS + 内存 model + 假数据，与产品的 React + zod + Git 完全异构。把它搬进产品仓，等于把假实现焊进真架构。
- **不是规格本身**：规格是文字契约（允许什么、禁止什么、失败如何反馈）；原型只是规格的一种可运行表达，二者冲突时以规格为准。
- **是行为与像素的参考实现**：它把「空态/脏态/只读/失败/过期」这些状态真的画出来了——这是纯文字 PRD 最难表达的部分。

### 10.2 只有三样东西进产品仓

1. **`docs/specs/objects/`** — 25 个对象的登记表：身份、宿主页、形态（view/dialog/public）、所属模块、入口、**状态列表**。数据源是 `src/data.js` 的 `objectIndex`，状态列表直接转成验收用例。
2. **`design/baseline/`** — 精选像素基准 **12–20 张**（不是 100 张）：W06 作品列表、T08 单图编辑、T12 编排、T03 导入队列、W03 目录入口、D01 重复检查，外加各自的 readonly / empty 关键态。用于 D-009 的 A/B 与后续实现的偏离判定。
3. **`fixtures/states/`** — 状态矩阵（对象 × 状态 → 期望可见反馈），供 e2e 参数化。

其余全部留在规划仓：原型代码、100 张历史证据、v01–v05 的迭代记录。理由是原型依赖本仓 `public/video_import/` 的素材（跨仓依赖），迁进产品仓会把一个历史资产变成产品依赖。

### 10.3 四条纪律

1. **v06 冻结**，原型不再演进。要改设计：先改产品仓 `docs/specs`，需要视觉验证再临时改原型，改完必须回写规格。**禁止只改原型不改规格**——这是这类项目最常见的死法。
2. **引用一律带 commit**：产品仓文档引用原型时写 `prototype v06 @ <planning-repo commit>`，不写路径（路径会漂）。
3. **不搬代码**：禁止复制 `src/objects/*.js` 或 `app.css` 进产品仓。令牌可以对照重写，不能直接 import。
4. **用完就降级**：`docs/specs/objects/COVERAGE.md` 维护三列对照表（屏幕 / 产品里程碑 / 状态：参考·已实现·已降级），某屏实现通过像素基准后即降级，避免永远背着 41 屏。

### 10.4 与 D-009 的关系

A/B 的视觉基准**直接取 v06 已有的 W06 与批量操作栏截图**，不新画一版。这样 A/B 判定的不是「谁更好看」，而是「谁的偏离项更少」——基准是既有的，不可事后调整。

## 11. 运行时架构（进程、并发与失败模型）

这一节回答「代码怎么跑起来」：四层边界怎么切、重活在哪跑、失败长什么样。判据只有一条——**删掉整个界面层，`psb` 命令必须仍能完成「导入 → 检查 → 发布」全链路**。这条不成立，说明业务规则漏进了 UI。

### 11.1 四层边界

| 层 | 在哪 | 允许做 | 禁止做 |
| --- | --- | --- | --- |
| 内核 | `packages/*`（纯 Node，无 Electron API） | 读写项目文件、跑 Git、处理图片、执行规则、渲染站点 | 弹窗、菜单、任何窗口对象 |
| 服务 | `apps/studio` 的本地服务（127.0.0.1） | 把内核能力暴露为 HTTP + SSE | 自己实现业务规则 |
| 界面 | Vite + React（先浏览器，后 Electron 窗口） | 读接口、发命令、渲染诊断 | 直接碰 `fs` / `git` |
| 壳 | Electron main | 窗口、菜单、文件对话框、自动更新、看护服务进程 | 业务逻辑 |

**为什么走本机 HTTP 而不是 Electron IPC**：D-003 已定「先无头内核 + localhost Web UI」，界面本身就是个网页。用 HTTP 意味着同一个界面既能在浏览器调试，也能被 Electron 包起来，还能被 e2e 直接驱动；IPC 会把这三种能力锁在一种运行时上。代价是必须自己处理本机端口的安全（见 11.2）。

**内核同时可被进程内直接调用**：`packages/*` 导出的是普通函数，`skill-cli` 直接 import，不经 HTTP。所以「删掉界面层仍能跑全链路」在类型层面就是成立的，不需要额外抽象。

### 11.2 本机服务的三条安全约定

localhost 不是安全边界——用户浏览器里任何一个网页都能向 `127.0.0.1:端口` 发请求。因此：

1. 只 bind `127.0.0.1`，不 bind `0.0.0.0`（避免同网段可访问）。
2. 启动时生成一次性 token，界面与接口都带它；token 写进 `.studio/session.json`，重启即失效。
3. 校验 `Origin`/`Sec-Fetch-Site`，拒绝来自外部站点的跨源请求；写操作只接受 `POST` + JSON。

这三条不做，一个恶意网页就能让用户机器上的工具「保存并发布」。

### 11.3 重活不占界面线程

- `sharp` 解码/编码、批量扫描、EXIF 读取、站点构建 → `worker_threads` 池（Electron 下用 `utilityProcess`，两者接口由 `packages/media` 抽象）。
- 主进程只编排；进度用事件流 `{ taskId, phase, done, total }`，取消用 `AbortSignal` 逐层传到 worker。
- 并发上限默认 `min(4, cores - 1)`：本产品的瓶颈是笔记本散热与磁盘 IO，不是 CPU。调高只会让风扇先响。

### 11.4 一次操作 = 一个可回滚事务

- 单文件写入：临时文件 + `rename`（原子替换）。
- 多文件操作：先写 `.txn/<id>.json` 日志（列出待写/待删清单），再逐条落盘；失败按日志逆序回滚，成功后删除日志。进程被强杀时，下次启动看到残留日志就走「保护现场」而不是自动重放。
- **Git 串行队列**：同一项目同时只允许一个 git 子进程。`index.lock` 冲突是桌面工具最常见的崩溃与丢数据来源，不能靠重试掩盖。
- 项目级锁文件 `.lock`：写 pid、主机名、启动时间；**不让界面自动删锁**，交给「恢复现场」流程（对应 M07-R06）。

### 11.5 失败用返回值，不用异常

内核导出函数统一返回 `Result<T>`：

```ts
type Diagnostic = {
  code: string;
  severity: 'error' | 'warning' | 'info';          // 与 diagnostics.md §2 一致（早期写 'warn' 是笔误）
  params: Record<string, string | number | string[]>;  // 允许数组：M07-R05 要求「列出全部位置」
  target: { kind: 'asset' | 'work' | 'collection' | 'page' | 'module' | 'project' | 'address' | 'artifact' | 'repo' | 'check'; id: string };
  evidence?: { path: string; range?: [number, number] };  // 行号区间，不是单个 line
}

// Conclusion：C-08「结论必须绑定受检状态」的载体。字段以 docs/specs/checks.md §5 为唯一权威，
// 这里不重述（ADR-0001 / D-061）；形状在 core-schema 里按该定义落地。

type Result<T> = { ok: true; value: T } | { ok: false; diagnostics: Diagnostic[] }  // 约定形状；不进 core-schema，各包自带别名（D-051）
```

- 异常只表示「程序错误」（bug），不表示「用户操作不合法」。原因：分级检查（M07-R03）本来就要把失败当**结果**展示并留档；用异常会把结构化上下文（哪个文件、哪一段、什么参数）丢在栈里，UI 只能显示一句人话。
- 界面一律按 `code` 查表渲染（与 6.2 同一条规则），内核不产出成品文案。
- `evidence.path` 让界面能直接跳转到出错位置，这是「结论绑定受检状态」（C-08）能被用户信任的前提。

### 11.6 产物契约

- 输出 `dist/<locale>/`，每语言一份、**自包含**（D-018）；manifest 也每语言一份：`dist/<locale>/site-manifest.json`（D-029）。
- manifest 记**五类**输入指纹（`content` / `project` / `templates` / `renderer` / `assets`，D-067）+ 每页的 `inputs[]` 与 `inputDigest`，所以过期判断可以只读完成、精确到单页：任一 `inputs` 变化 → 该页结论标为过期（C-08），不必全量重跑。
- 根下另有 `dist/build-index.json`，只做本机索引（现存哪些语言的产物），**不参与部署、不进 Git**。
- 预览写 `dist/.preview/<locale>/`，发布走 `.staging` → 两步 `rename` 原子替换 `dist/<locale>/`——「真实预览必须区别于已生效结果」（C-10）在文件系统层面就被强制，而不是靠界面自觉；且 `publish` 必须重新构建，不接受把预览改名转正。
- 页面落盘形态：`<slug>/index.html`（D-030），清单的 `pages[].path` 是唯一真相，模板不得自己拼路径。

### 11.7 W16 板块渲染与写入边界

- **版本轴分离**：项目数据 v1/v2、板块资源渲染契约 v3、产物 manifest 版本各自独立；任何消费者不得用旧 `pageLayouts` 形状伪装成 v3 板块资源。
- **顺序与故障域**：服务端先按 `Page.layout.blocks[]` 顺序生成静态 HTML，再挂载每个板块的样式与可选增强脚本。单块资源失败时输出中性故障卡并继续其它块；正式构建只有在检查通过且资源闭包完整时才替换正式 dist。
- **样式边界**：隔离器在构建阶段解析 CSS AST，不用简单字符串前缀；至少处理全局元素、通配符、Tailwind 工具类、`@keyframes`、ID、字体规则、`@import` 和 viewport。无法安全收窄的资源进入不准入状态，而不是运行时碰运气。
- **锁与事务**：任何项目数据、组合、迁移或资源注册表写入前先持有项目 `.lock`；迁移以备份 + 临时副本 + 校验 + 原子替换完成，异常或中断保留现场，不自动删锁、不自动重放。
- **包边界**：契约形状留在 `core-schema`，目录与迁移由 `project-io`，解析/闭包由 `compose`，静态渲染由 `site-runtime`，编辑器只经 Studio HTTP 消费；`packages/*` 不引入 `apps/*`，`site-runtime` 不引入 Studio。

### 11.8 Stage 4 主题、跨块转场与个人自托管运行时边界（ADR-0095～0097）

- **渲染双版本与严格 CSP**：Render Contract v4 保持对 v3 清单与历史 `folio-paper` 站点的向后兼容；主题令牌 CSS 与按需滚动转场脚本 `scroll-transitions.mjs` 均以外置内容寻址资产输出，严禁向 HTML 注入内联 `<script>`/`<style>` 或放宽 CSP `'unsafe-inline'`，静态 `style="..."` 全部计入 `styleHashes`，运行时转场通过 CSSOM 驱动并在揭幕 100% 后彻底卸妆归零。
- **双模同源与安全隔离**：Studio 服务端通过 `runtimeMode` / `authMode` 切换桌面与个人自托管模式，共用同一套内核与前端；`server` 模式下 Node 服务保持监听环回/私有桥接，经反向代理分别对外暴露静态 `PSB_WEB_ROOT/current`（`/`）与受会话+`Origin`+`Sec-Fetch-Site` 保护的后台（`/admin/` + `/api/*`），并彻底关闭 5 类宿主机文件扫描与本地打开路由；`.studio/auth.json`、`.studio/sessions.json` 与 `.studio/uploads/` 严禁进入站点 Git 或导出包。

## 12. 同行参考台账（借用 / 不借用）

调研实证来源：`gh api` 读 payload / keystatic / sanity / tinacms / directus / next.js / supabase / calcom / biome / TanStack Query / shadcn 共 11 个仓，加上本机实读的 Cherry Studio（`E:\project\code\cherrystudio`，HEAD `cc478e3b98`）。下表只记**被采纳或被明确否决**的点；没列的不代表没看，只代表不构成决策。

### 12.1 采纳（已写进正文章节）

| 来源 | 可借鉴点 | 落点 |
| --- | --- | --- |
| payload | 内核零 React 零 Next（`packages/payload` 依赖仅 commander / busboy / dotenv 等），UI 在 `@payloadcms/ui`、框架适配在 `@payloadcms/next`、CLI 是单 bin | §11.1（四层边界） |
| payload | 全包 fixed 发版（root / ui / next 全 4.0.0-beta.2） | D-026 |
| tina | `tina-lock.json`：配置旁必有机器可读产物，供 CLI 与 agent 免编译直读 | §11.6（`site-manifest.json`） |
| tina | `@tinacms/cli` 起本地 server、`datalayer` 负责写 Git，内核与 UI 彻底分开 | §11.1 |
| sanity | `boundaries/entry-point: error` —— 用入口白名单表达边界，而非目录约定 | §7.1（`exports` 白名单 + eslint 方向规则） |
| keystatic / tina / directus | `.changeset/` 管发版流程 | D-020 |
| keystatic / sanity / payload | 每个仓都有一层「现成样本」（`dev-projects/` 6 个、`dev/` 14 个、`examples/` 13 个） | §7（新增 `examples/`，与 `fixtures/` 分工） |
| supabase | 四个工具文件各一行 `@AGENTS.md` 转发 | D-025 / 8.3 第 2 条 |
| biome | 88 行纯路由 + 11 个 skill 索引，事实全部外置 | 8.1 / 8.2 |
| biome | `lint_rule_docs.yml` 用 `paths:` 限定，文档检查只在相关路径变更时跑 | 8.4 |
| Cherry Studio | 红线写成可跑命令（"跑 `pnpm lint`，不通就别交"），并点名禁用易错的错命令 | 8.2 第 3 条 |
| Cherry Studio | `verify-doc-structure.ts`：24 项封闭域集，references 根禁散文件 | 8.4 第 5 条 |
| Cherry Studio | `verify-doc-frontmatter.ts`：`sources` 逐条 `fs.existsSync` | 8.4 第 3 条 |
| Cherry Studio | `gen-doc-index.ts --check`：索引生成而非手写 | 8.4 第 4 条 |
| Cherry Studio | PR 描述正则校验（Before / After / Why / release-note 四段） | 阶段 0 的 PR 模板 |
| Cherry Studio | `.agents/notes/{proposed,implemented,rejected}` + 强制 `## Alternatives considered` | 8.3 第 4 条（ADR 必写否决项） |
| calcom | 反面病例：47 个规则文件 + 分节模板，索引已漂移（1 断链 + 2 未索引） | 8.5 第 4 条 + 8.4 第 8 条 |

### 12.2 明确不采纳（附理由，防止以后重开）

| 来源 | 做法 | 否决理由 |
| --- | --- | --- |
| Cherry Studio / next.js / calcom | 符号链接做工具适配 | Windows 上解成 0 字节，规则静默失效（8.3 第 2 条） |
| Cherry Studio | 23 个 workflow + 多 OS 分片矩阵 | 那是应付每天几十个外部 PR 的组织规模；本仓一个 `ci.yml` 足够 |
| Cherry Studio | 中英双语文档配对 + hash sidecar | 每次都欠一笔对侧改动；文档主语言是中文，产品 i18n 另走一套（8.5 第 1 条） |
| next.js | 535 行 AGENTS.md 承载全部事实 | 依赖专职维护者；单人起步会被自己写的规则压住（8.2） |
| calcom | `_sections.md` + `_template.md` 规则分节体系 | 规则多到需要目录学时，已经不是给 agent 读的（8.5 第 4 条） |
| directus | independent 版本（api 40 / app 18 / sdk 27 / cli 12） | 每次升级写四份说明；我们不对外分发单个包（D-026） |
| directus | 把 `@directus/app` 打进 api 的 dist 一起托管 | 与无头内核 + 独立界面冲突；我们要的是 CLI 可脱离界面跑（§11.1） |
| payload / keystatic / sanity | 配置用需要编译的 TS（`payload.config.ts` / `keystatic.config.tsx` / `sanity.config.ts`） | 用户的 Skill 与编码智能体必须免编译直读项目（D-015 选 JSON 的依据） |
| sanity | 插件拆到独立仓库（`sanity-plugin-*`） | 首版没有第三方插件生态；拆出去只会增加发布协调成本 |
| shadcn（自用仓） | 干脆没有 AI 入口文件 | 它的规则由脚脚手架模板携带；我们是长期维护的单产品仓，需要入口 |

### 12.3 一条方法性结论

样本里**能长期活下来的门禁都只做一件事**：检查某个东西是否还存在（文件、路径、命令、索引项）。凡是想检查「文档写得对不对」的机制，最后都退化成人工审查。所以 8.4 的八条门禁全部是存在性与唯一性检查，没有一条判断文字质量。

## 13. 轮次记录

### Round 0（2026-10-18，规划仓对话）

- **议题**：新项目仓库放哪里、目录怎么规划、技术栈选什么、适不适合 Arco Design、面向社区协作者的文档结构怎么设计。
- **结论**：仓库独立 → 单仓 monorepo → 无头内核 + 本地 Web UI，壳后置 → 运行时 Next.js static export → 不用 Arco（当时的依据是一篇社区调查文章，Round 2 已用 registry 数据精确化）。
- **产出**：未落文档（用户要求「本次只讨论」）；创建空目录 `E:\project\code\photography-site-builder`，0 条目、无 `.git`。
- **遗留**：组件库结论待展开；i18n 尚未提出。

### Round 1（2026-10-18，组件库与 i18n 补充）

- **议题**：① 用户澄清「想知道的是业界有没有比 Ant Design 更适合这种东西的组件库」；② 新增硬要求 i18n；③ 建立本文件作为滚动架构文档。
- **讨论要点**：
  - 用 registry / 官方 changelog 复核上一版说法：Arco 2.66.18（2026-10-12）仍在发补丁，但大版本 2.67.0-beta.0 停在 2025-04-14；React 19 靠 issue 逐个补 → D-006 结论不变，理由更硬。
  - 补齐版本事实：AntD 6.6.6（v6.0.0 2025-11-21，默认 CSS 变量、默认支持 React 19）；Mantine 9.7.2；Base UI 1.9.0；shadcn CLI 4.22.0（已 Base UI / React Aria / Radix 三轨 + Tailwind v4）；TanStack Table 9.3.1 / Virtual 3.14.21；pragmatic-drag-and-drop 4.0.0；RHF 7.90.0 + zod 4.6.7；zustand 5.0.15；Tiptap 3.32.0；Electron 44.9.0。
  - 推翻上一版的一处建议：`dnd-kit`（最后发布 2024-12-05）→ `pragmatic-drag-and-drop`。
- **结论**：D-007 采用三层分工（行为基元 Base UI + 数据件 TanStack/pragmatic + 外观自研）；不引入 AntD / Mantine / Semi 作为基座；同时补 D-005（i18n 硬约束）与第 6 节约定。
- **未决**：P-01 待用户确认；P-02～P-04 待评估。
- **下一轮议题（当时记为 Round 2，因插入组件库调研，顺延为 Round 3）**：项目架构设计细化、组件库或自研方案的落地验证、仓库结构与包边界、项目文档设计（对标 Cherry Studio 等知名开源项目）。**用户要求暂不启动**。

### Round 2（2026-10-18，组件库深挖与反证）

- **议题**：用户要求上 GitHub 与社区论坛调研组件库选型经验，做对比分析并给出最终应采取的方案。
- **执行**：四路并行只读调研（GitHub + npm 指标 14 库 × 11 字段；中文社区经验；英文社区经验；9 个同类产品源码依赖核对），全部结论落到 5.10。
- **推翻/修正 6 处**：dnd-kit「已停更」（实为经典线冰封 + 新线 0.5.1）、Semi「已停更」（GitHub release 停更但 npm 2.104.0 + 12 周 85 提交）、Base UI「1.0 稳定」（须用新包名 `@base-ui/react`，旧名停在 RC）、TanStack Table（已在 v9）、Park UI（仓库名与包名都错，剔除）、Ghost Admin（已迁 React + Radix）。
- **新增证据**：i18n 自带 locale 计数（antd 76 / Semi 57 / Arco 84 / Mantine·Base UI·Radix·shadcn 均 0）；样式交付方式（antd CSS-in-JS 48 依赖 vs Mantine 212 个静态 CSS vs Base UI 零 CSS）；自研外观公开工期基线 ~43 人日 / 8–9 周；AntD 强定制黑箱的一手 bug（#56603）与 i18n 静默失效（#56003、#57753）；9 个内容/CMS 后台无一使用 antd/MUI/Mantine，antd 反例全部集中在低代码/数据表后台。
- **改判**：Base UI 方案加权分 3.80 → 3.50（维护分下调），与 AntD 持平、Mantine 3.65 最高；据此明确**分数不可用于定案**，改用 5.10.3 硬约束比对 + 5.10.6 同页 A/B 验证。
- **结论**：主路线不变（行为 Base UI + 数据 TanStack + 外观自研），但把 `packages/ui-primitives` 封装升为必需、拖拽降级为「按钮+键盘优先」、Mantine 保留为受控例外；AntD 触发条件不变。
- **未决**：P-01 待用户确认；新增 P-06（是否执行 2–3 天同页 A/B）待拍板。

### Round 2 收口：用户拍板（2026-10-18）

用户回复「AB 方案我觉得可以，A，A」，即三项全部取 A，已落入决策表：

- **P-01 = A** → 三层分工定案，D-007 由「建议」改为「已定」。
- **P-06 = A** → 执行同页 A/B（Base UI 三层 vs AntD 6 封装，各复现 W06 作品列表 + 批量操作栏），新增 D-009，待排期。
- **Q2 = A** → 帧排序「按钮 + 键盘」优先、拖拽降为增强，新增 D-010。
- **Q3 = A** → Mantine 仅作「批量维护 / 审计看板」单路由受控例外，新增 D-011。

> 注意：P-06 取 A 意味着**外观层尚未最终锁定**。D-007 锁的是「不引通用库作基座」这一结构判断，A/B 锁的是「自研外观 vs AntD 封装外观」哪个更省摩擦。A/B 结果出来前，`packages/ui-workbench` 只做与库无关的部分（布局、令牌、媒体容器）。

### Round 3（2026-10-18，顶层架构与目录设计）

- **议题**：仓库内目录与包边界、Studio 技术形态、用户项目目录契约、规格归属、开源协议——即第 7 节「待建」与第 8 节「未定」的落地。
- **已在正文给出方案（不等拍板即可执行）**：`docs/` 六分层 + 顶层三件套、包边界门禁的四条方向规则、用户项目目录 `manifest + content + assets + .drafts + .git` 的骨架。
- **待用户回答的六项**（已带推荐）：P-03 规格归属、P-02 Studio 框架、包粒度、预览架构、用户项目目录契约、开源协议。
- **结果（第一轮）**：Studio = **Vite + React**（D-012）；预览 = **compose/runtime 是库、两个 app 是壳**（D-013）；包粒度 = **保持细分、不合并**（D-014；当时记作 12 包，后由 D-040 定为 13 包）。另三项用户表示「没听懂问的是什么」——是提问措辞的问题，分别给出通俗解释后重问。
- **结果（第二轮）**：规格 = **迁入产品仓 `docs/specs/` 唯一权威**（D-008 转已定）；用户项目目录 = **要 `project.json`**（D-015）；协议 = **AGPL-3.0 + CLA**（D-016，用户原话是「比较想保护版权」，据此把诉求翻译为「防止闭源分叉」）。
- **沉淀**：第 7 节补 7.1（包边界四条门禁）与 7.2（用户项目目录契约）；第 8 节从「未定」改为完整结构 + 四条硬规则（逐条对应规划仓暴露的四个实际问题）。
- **本轮教训（保留给后续轮次）**：涉及「仓」「契约」「协议」这类有歧义的词，先给一句定义再提问；用户不选任何选项而写「没明白」时，说明问题本身没问对，不是用户不了解。

### Round 4（2026-10-18，首版范围、多语言产物与原型资产）

- **议题**：P-07 首版范围、P-04 多语言地址策略、P-05 产品名、changesets；以及「另一个对话已把 v06 原型全部画完，这些原型该怎么处理」。
- **拍板**：P-07 = 两者都做（D-017）；P-04 = 每语言独立产物（D-018）；P-05 = 首版前再定、统一占位作用域（D-019）；changesets = 使用（D-020）。
- **原型结论**：见第 10 节。核心判断是「代码留规划仓，只把状态矩阵、精选像素基准、25 对象登记表三样搬进产品仓」；v06 冻结，引用带 commit，禁止搬代码。
- **衍生待决**：P-08（地址池是每语言一份还是跨语言共享）——D-018 的直接后果，尚未定。
- **风险提示**：D-017 把首版范围定到原型全部 41 屏，是本次所有决策里最大的一项。若不在阶段 A 结束时做一次范围复核，最容易演变成「骨架铺完了、链路还不通」。

### Round 5（2026-10-18，地址池归属、文档体系与运行时架构）

- **议题**：P-08 地址池归属；顶层架构如何参考同类与著名开源项目；AI 协作文档如何参考 Cherry Studio。
- **拍板**：P-08 = A 每语言独立取名（D-021）。
- **实证一（相邻开源项目顶层结构）**：`gh api repos/<owner>/<repo>/contents` 读 payload / keystatic / sanity / tinacms / directus 五个仓，结论三条——① 5/5 都按「能否发 npm」划分，但 app 类目录命名各不相同（`app/` `dev/` `dev-projects/` `examples/`），`apps/` 是少数派；② 只有 payload 做到内核零 React 零 Next（`packages/payload` 依赖仅 commander/busboy/dotenv 等，UI 在 `@payloadcms/ui`、框架适配在 `@payloadcms/next`、CLI 是单 bin），这是「无头内核」最硬的同行先例；③ 五个项目的配置**全是需要编译的 TS/TSX**，唯一的机器可读产物是 `tina-lock.json` 与 `payload-types.ts`——反证本项目选 `project.json`（D-015）是对的，因为 Skill 与 agent 必须能免编译直读。
- **实证二（Cherry Studio 文档体系，实读 `E:\project\code\cherrystudio`）**：它不是多文件体系，而是「一文件 + 硬门禁」——`AGENTS.md` 是 0 字节符号链接指向 225 行的 `CLAUDE.md`；红线几乎都落到脚本（`verify-doc-structure.ts` 24 项封闭域集、`verify-doc-frontmatter.ts` 的 `sources` 逐条存在性校验、`gen-doc-index.ts --check`、`i18n:hardcoded:strict`）；ADR 由 `.agents/notes/` 承担但格式门禁未实现。**抄三条**：封闭域集、frontmatter `sources` 存在性校验、红线写成可跑命令。**不抄三条**：符号链接（Windows 需开发者模式，失败形态是「AI 读到空规则还照常开工」）、23 个 workflow（单人团队的提交会等 20 分钟）、双语文档配对（作者自己承认每改一次就欠一笔）。
- **产出**：§8 重写为 8.1–8.6（目录 / AGENTS.md 四件事 / 六条硬规则 / 八条门禁 / 四件不做 / 记录层边界）；新增 §11 运行时架构（四层边界、本机服务三条安全约定、worker 并发、事务与 Git 串行、`Result<T>` 失败模型、产物契约）；决策新增 D-022～D-024；待定新增 P-09（fixed vs independent）、P-10（包是否需要分组）。
- **实证三（6 个开源项目的 AI 协作文档横评，`gh api` 实测）**：next.js 只有一个 535 行的 `AGENTS.md` + 6 处嵌套 + 21 个 skill；supabase 的 4 个 `CLAUDE.md` 每个只有一行 `@AGENTS.md`；calcom 用 `agents/rules/` 47 个规则文件 + `_sections.md` 模板，结果 README 的 41 条链接里 1 条断链、2 个规则文件没被索引；biome 88 行纯路由 + 11 个 skill，并有 `lint_rule_docs.yml` 做文档-代码同源校验；TanStack Query 只有 10 行 AGENTS.md；shadcn 自用仓干脆没有入口文件。据此同日修订：薄适配改用转发、`docs/ai/` 默认不建、门禁扩到 8 条并按 `paths:` 限定触发（D-025）。
- **未完成**：P-09、P-10 待用户拍板。
### Round 6（2026-10-18，参考台账收口与落地顺序）

- **议题**：把三路调研（5 个项目顶层结构、Cherry Studio 文档体系、6 个项目 AI 协作文档横评）从「读过了」变成「写进决策」；收口发版与包分组；给出建仓顺序。
- **拍板**：P-09 = A changesets `fixed` 全包同号（D-026）；P-10 = A 平铺 `packages/<name>`，触发线写死为「超过 15 个包或出现第二个消费方」才分组（D-027）。
- **产出**：新增 §12 同行参考台账（12.1 采纳 17 条 / 12.2 明确不采纳 10 条 / 12.3 方法性结论）与 §7.3 落地顺序（阶段 0–3，每阶段带可执行验收）；P-02 从「待评估」校正为已拍板 B（D-012），消除与 §4 的自相矛盾。
- **方法性结论**：样本里能长期活下来的门禁都只做「存在性检查」，凡是想检查「文档写得对不对」的机制最终都退化成人工审查——所以 8.4 的八条没有一条判断文字质量。
- **一条自我修正**：Cherry Studio 的文档体系原本被我判断为「重门禁」，实读后确认它是「一文件 + 硬门禁」，真正可抄的是把红线写成可跑命令，而不是照搬 23 个 workflow。
- **下一步**：进入阶段 0 建仓（骨架 + 入口四件 + 门禁八条 + 12 个空包），验收为 `pnpm install && pnpm check` 全绿且断链能被抓出。

### Round 7（2026-10-18，不建仓，先把准备做全）

- **用户决定**：暂不建仓，先把准备工作讨论清楚、准备全了再动手；工具链选 **ESLint + Prettier**（P-11=B → D-028）。
- **一项实测发现（改变了工具链结论）**：`typescript-eslint@8.71.2` 的 peer 是 `typescript >=4.8.4 <6.1.0`，而 `typescript` latest 已是 `7.0.2`，且 typescript-eslint 无 9.x。也就是说「最新 TS + 类型感知 lint」目前根本组合不起来。若不查这一下，阶段 0 会在 `pnpm install` 时就撞墙，而且错误信息（peer 警告而非报错）很容易被忽略到 CI 才炸。
- **产出**：D-028（工具链与版本锁定）+ §14 建仓前准备清单（G-01～G-12，三批）。
- **判断**：准备工作的真正瓶颈不是「还有多少没写」，而是**谁依赖谁**——数据模型不定，目录契约就写不实；目录契约不定，产物契约与诊断表都没有落点。所以 §14 按依赖排批次，而不是按重要性。

### Round 8（2026-10-18，三份草案与跨文件对账）

- **用户决定**：先写三份草案（G-01 数据模型 / G-02 目录契约 / G-08 产物契约），再回来讨论草案里的问题，看哪些能当场解决。数据模型按 PRD 的模块建模（M03/M04/M05/M08 优先）。
- **做法**：G-01 我自己写（它决定另外两份的形状），G-02 与 G-08 并行派子代理写，两份草案都要求「与 G-01 逐字对齐、不重复定义、单列待确认表」。
- **产出**：`docs/specs/data-model.md`（341 行）、`docs/specs/project-layout.md`（231 行）、`docs/specs/build-output.md`（357 行），加 `docs/specs/README.md` 索引。
- **对账发现的三处真冲突**（不是笔误，是设计没定）：
  1. §7.2 的示意树还有 `content/features/`，而 G-01 把站点级设置收进 `project.json` —— 两处都自称权威。
  2. §11.6 写「根下 `site-manifest.json`」，隐含单语言；但 D-018 要求每语言可单独上传，单传一种就丢了自证。
  3. 页面落盘形态（`about.html` vs `about/index.html`）从未被决定，却同时影响相对路径深度、子路径部署和撤回时的文件清理。
- **处理**：新增 D-029（清单每语言一份 + 根 `build-index.json`）、D-030（`<slug>/index.html`）、D-031（`assets/originals` 不进 Git），并回改 §7.2 与 §11.6。**教训**：草案的价值不在文本量，而在于它能逼出「两份文档都自称权威」的地方——这类冲突靠通读发现不了，只能靠让两个作者各自写一遍再对账。
- **草案待确认项的收口（同日）**：24 条里 4 条被上述决策接管、14 条按技术默认定、5 条经用户拍板（D-032 正文多语言结构留、D-033 图片 4 档且不生成 legacy JPEG、D-034 旧地址页保留 2 次、D-035 草稿保留期做成设置项）。至此三份草案**全部可冻结**，冻结后改动必须走 ADR。用户对草稿保留的答复是「支持设置 14 / 30 / 不自动清理」——把决策做成可配置项，而不是替用户选一个天数。

### Round 9（2026-10-18，冻结三份契约，进度权威迁出本文件）

- **用户决定**：立即冻结；结论回写正文；G-03 + G-04 一起写、G-05 并行。
- **冻结动作**：三份草案 `status: frozen`、标 v1.0、加冻结提示（改动必须开 ADR）、「待确认」节改名为「已关闭的待决项」，并逐条写上结论（技术默认由起草者裁定、产品项引用 D-032～D-035）。
- **冻结前抓到的最后一类问题**：两份草案里还有 5 张「用空格对齐、没有竖线」的伪表格（建模原则、不变量、四件事、迁移约定、反例清单、待决项），渲染出来全是对齐错乱的文本。已全部转成标准 Markdown 表格并全仓扫描。**教训**：子代理回传「表格已校验」时，它校验的是自己以为的格式；冻结前的最后一道工序必须是实际的结构检查，不能只看它自报。
- **结构决定**：进度不再记在本文件。新建 `docs/ROADMAP.md` 作为「现在在哪、下一步做什么」的唯一权威，本文件只留设计与决策（§2 决策、§11 运行时、§14 准备清单）。理由：一份 830 行的设计文档不适合承担「今天该干什么」，两处记进度必然分叉。
- **并行的两份**：G-03 + G-04（诊断 code 表 + 检查规则，强耦合故合给一个作者）与 G-05（模板契约，无上游依赖）。

### Round 10（2026-10-18，批 2 的前三份：诊断、检查、模板契约）

- **任务**：按用户要求「G-03 + G-04 一起写，G-05 并行」产出三份契约草案。
- **过程事实**：并行派出的子代理全部没有回传可用内容（会话内既无错误也无产物），三份文件最终由主会话直接写成。**教训**：把「并行」当默认解法时，必须同时准备「主会话自己写」的兜底路径；子代理的「已派发」不等于「有产出」，不能据此安排后续依赖。
- **产出**：`diagnostics.md` 210 行（47 个 code / 10 个段）；`checks.md` 153 行（23 条规则分四级）；`template-contract.md` 207 行（10 个封闭插槽、6 种页面 kind、12 条加载校验、换版式三条兼容性检查）。**收口后按 ADR-0001 裁决**：`diagnostics.md` 371 行 / 45 code / 10 段，`checks.md` 267 行 / 12 条规则，`template-contract.md` 348 行 / 6 次版本冲突已消解。
- **新增的两个判断**：
  1. **诊断表是冻结后第一次修订**：写模板契约时发现需要独立的 `template` 段（15 个 code）。借 `page`/`build` 段表达会让外部 agent 无法区分「内容错了」与「模板不合契约」。已按 v1.1 追加，只增不改。
  2. ~~**模板首版不允许带代码**（T-Q01）~~ → **已被 ADR-0002 推翻：允许 `renderer.mjs`，但必须跑在受控沙箱里**。当时的理由（五套预设全部纯声明式）仍然成立，只是不再作为禁令。一旦允许 `renderer.mjs`，就必须同时回答「能读什么、能写什么、超时怎么办、能不能联网」——那是整套沙箱设计，不该和首版一起开工。
- **换版式不丢内容的落地**：不是承诺，是三条会拒绝切换的检查（contractVersion、layouts 覆盖、accepts 覆盖）。**丢内容的「成功切换」是最坏的失败**，所以宁可拒绝。
- **同路径并行覆盖事故**：两条线各写了一遍同一批文件（`diagnostics.md` 出现 30 条与 47 条两版、`checks.md` 12 条与 23 条两版），最后由主会话逐条比对裁决。已开 [ADR-0001](adr/0001-diagnostic-code-set-and-template-segment.md) 记录：采用 30 条版、新增 `template` 段 15 条（合计 45）、模板检查并入 CHK-10 保持 12 条规则、放宽 `Diagnostic.params` 到 `string[]`/`boolean`、`severity` 统一 `warning`、`§6.4` 地址分池被 D-021 取代。**教训**：并行写必须按文件分领地，同一路径两个人写一定会互相覆盖，且覆盖是静默的。

### Round 11（2026-10-18，七条拍板与三份规格冻结）

- **用户拍板**（原话顺序：允许；引入第五个 scope assets；保存级保持 warning、发布级升级为阻塞并带 `reason: previously-published`，不新增 code；要新增；按你推荐的来；按你推荐的来；按你推荐的来）：T-Q01 允许脚本、C-Q02 第五个 scope、C-Q01 发布级升级、C-Q03 新增导航诊断、C-Q04 双档哈希、C-Q05 区分过期与失败、T-Q05 不提供降级。
- **落盘**：新建 [ADR-0002](adr/0002-release-blocking-scope-assets-and-template-sandbox.md)（7 条决定 + 后果 + 被取代的表述 + 验证方法）；本文件加 D-036～D-038（脚本沙箱、五 scope、发布阻塞语义）；`diagnostics.md` / `checks.md` / `template-contract.md` 三份转 `frozen`，正文里的「待确认」小节改为「已关闭的待决项」并逐条写结论。
- **连带的数**：诊断 code 45 → 46（新增 `page.nav_missing_translation`）；`checks.md` 的 CHK-06 改双档、CHK-12 的 scope 集合 4 → 5；`template-contract.md` §12 从「第二阶段开放」改为「首版即开放」。
- **判据**：`docs/specs/` 六份文件全部 `status: frozen`，待拍板 0 条。阶段 0 与阶段 1 的内核闭环由此具备开工条件；Studio（G-07 + G-09）与 Skill（G-06）仍缺，但不挡内核。
- **教训（本轮最值得记的一条）**：七条拍板里有四条是「按推荐值走」，看起来像走过场，实际每条都会改一份冻结文件。批量确认时必须把「这条改了哪份文件、改完谁要重跑」写在同一张表里，否则「同意」之后没人知道该动哪里——ADR 的 §3.1 就是为此存在的。

### Round 12（2026-10-18，G-06 / G-07 / G-09 三份补齐与包结构收口）

- **任务**：用户要求「一起补齐」三份剩余规格，并选定「先把新目录补到 AI 能自足」的选项 A。
- **产出**：`docs/specs/skill-commands.md`（392 行 / 11 节 / 21 表）、`docs/architecture/packages.md`（446 行 / 9 节）、`docs/dev/testing.md`（345 行 / 13 节）。目录 `docs/architecture/` 与 `docs/dev/` 为新建。
- **包结构收口（ADR-0004 + D-040）**：用户拍板「恢复 `i18n`、13 包」。落盘时发现 13 不是「12 + 1」，而是三处既有偏差一起收口：`address` 并入 `core-schema`、`ui-primitives` + `ui-workbench` 合并为 `ui-kit`、`checks` 从 `validation` 拆出，另加 `templates` / `site-runtime` 从壳收窄为包。§7 的仓库树因此重写。
- **会话锁语义（ADR-0003 + D-039）**：`.lock` 在四个必填字段外允许 `mode` / `sessionId` / `task` 三个可选字段，缺省视为 `process`。理由是 Studio 必须能区分「AI 正在改」（该等）与「上次崩溃的残留」（该解），否则用户会在 AI 还在写时手动解锁，形成双写。
- **命令面（D-041）**：「skill-cli 只做三个命令」读作**阶段 1 的落地范围**，命令面本身是 5 条业务命令 + `session` 组；资产导入走 `psb init --assets <dir>`（只入 `Asset` 不建 `Work`），不另开 `asset add`。
- **三份契约的待确认项**：G-06 的 S-Q01～S-Q07、G-07 的 P-Q01～P-Q07、G-09 的 TS-Q01～TS-Q10 全部裁决，分别记录在 ADR-0003 / ADR-0004 与各文件正文。
- **冻结与冲突回写（同日）**：三份补齐后逐条核对，修掉四处「规格与决策互相打架」——`project-layout.md` G2-11 的记录形状补上 ADR-0003 的三个可选字段（原表还是空格对齐的伪表格，一并改回竖线表）；`ARCHITECTURE.md` §7.3 的「只做三个命令」与验收句按 D-041 改写；D-039 的必填字段此前误写成 `heartbeatAt` / `mode: human|ai`，已改为 `host` / `mode: process|session`；ADR-0005 的会话子命令（`acquire`/`release`）与五位退出码表改为以 `skill-commands.md` 为真源（`begin`/`status`/`end`/`force-unlock` + 七值 0–6，删掉不存在的 `--fail-on-warning`）。三份规格 `status: frozen`。
- **教训**：三份子代理文档的「未消解的差异」一栏这次立了功——`i18n` 缺席、`templates` 身份、库壳错位都是它们自己发现的，不是我事后审出来的。**给子代理的任务书里明确写「发现不一致不要自己裁定，登记下来」比写「按规格执行」更有价值。**

### Round 13（2026-10-18，G-11 治理文件全套）

- **任务**：用户要求「先写完 G-11；建仓时随 `package.json` 一起写」（即 G-11 先做完，G-10 留到建仓同批）。
- **产出（17 个文件）**：`CONTRIBUTING.md`(151) · `GOVERNANCE.md`(169) · `CODE_OF_CONDUCT.md`(71) · `SECURITY.md`(74) · `LICENSE`(AGPL-3.0 全文 235 行) · `.github/CODEOWNERS`(19) · `.github/pull_request_template.md`(40) · `.github/ISSUE_TEMPLATE/{bug_report.md,feature_request.md,config.yml}` · `docs/contributing/{style,commits,review}.md`(107/98/75) · `docs/dev/release.md`(130) · `docs/contributing/cla-signees.md`(37) · `docs/records/README.md`(41) · `README.md`(66)。
- **裁决（七处冲突）**：① `pnpm check` 不含文档门禁，文档门禁是独立命令 `pnpm docs:check`（与冻结的 `testing.md` §10 一致），`AGENTS.md` / `README.md` / `CONTRIBUTING.md` 三处错口径同批改正；② 文档路径引用统一用反引号，门禁第 1 条只校真实 markdown 链接（`package.json` 等未建文件因此不会断链）；③ 分支类型六种 + `release`/`hotfix` 属发布流程（`release` 仅 Owner 建），`CONTRIBUTING` 不重复 `GOVERNANCE` §6 的七种；④ 进度权威只有 `docs/ROADMAP.md` 一处，不另建 `STATUS.md`（否则又是双写）；⑤ 「9 份冻结契约」按实际落点表述为「`docs/specs/` 下 7 份 + `docs/architecture/packages.md` + `docs/dev/testing.md`」；⑥ `CODE_OF_CONDUCT` 不采用 Contributor Covenant 全文，改为 5 条行为准则 + 处理流程；⑦ `CLA` 用「评论签名 + `docs/contributing/cla-signees.md` 一行」的轻量形式，不接第三方机器人。
- **新增决策**：D-042（`main` 单一主干 + PR squash；`release/*`、`hotfix/*` 仅 Owner；分支类型六种），并**明确与规划仓的 `--no-ff` 是有意分歧**——那个仓多会话并行需要看合并拓扑，本仓单人 + AI 会话以回退粒度优先。
- **遗留**：G-10（工具链与版本锁定）与 G-12（性能预算）随建仓 / 阶段 0 补；`docs:check` 的具体八条实现与 `scripts/check-agent-docs.mjs` 属阶段 0 代码。

### Round 14（2026-10-18，G-10 工具链与版本锁定先行成文）

- **任务**：用户要求「把 `docs/dev/toolchain.md`（G-10）单独写出来」——先成文过目，配置文件留到建仓生成。
- **产出**：`docs/dev/toolchain.md`（305 行，`status: frozen`，14 节）：§2 运行时（Node 24.11.1、`engines` 区间、`.node-version`）、§3 包管理器（pnpm 12.14.0 的三条实测理由）、§4 版本清单（按语言工具 / 内核运行时 / 界面 / 站点运行时 / 后置五组，逐条写「为什么是这个版本」）、§5 单点映射、§6 依赖准入六问与禁用清单、§7 升级纪律（安全 7 天 / patch+minor 季度 / major 走 ADR）、§8 已知不兼容、§9 Windows 约定、§10 落成文件、§11 CI 与本地一致、§12 不做什么、§13 改动流程、§14 阶段 0 验证清单。
- **本轮的实测结论（写进 §8.1 / §8.4）**：`typescript-eslint@8.71.2` 的 peer 是 `typescript >=4.8.4 <6.1.0`，而 `typescript` latest 已是 **7.0.2**、无 9.x 稳定线 → TS 锁 **6.0.3**，升级触发条件是「typescript-eslint 发 9.x 且 peer 支持 7」。另发现 `@types/node` 的 minor 必须 ≤ 运行时 minor（latest 是 26.6.5，本项目锁 **24.11.2** 对齐 24.11.1），否则出现「TS 编过、运行时炸」。
- **与既有决策的关系**：把 D-028 的十项锁版从「一条决策」扩成「一份可执行规范」，未改任何既有版本值；新增的只是 `@changesets/cli@3.0.3`、`@types/react(-dom)@19.3.0`、`@tanstack/react-virtual@3.14.21`、`react-hook-form@7.90.0`、`zustand@5.0.15`、`yaml@2.9.1`、`sharp@0.35.5`、`execa@10.1.1` 这几条清单项。
- **遗留**：配置文件（`package.json` / `pnpm-workspace.yaml` / `.npmrc` / `.node-version` / `.gitattributes` / `.editorconfig` / `tsconfig.base.json` / `eslint.config.mjs` / `prettier.config.mjs` / `ci.yml`）随阶段 0 建仓生成；G-12 性能预算仍在阶段 0 末。

### Round 15（2026-10-18，阶段 0 仓骨架落地）

- **任务**：用户拍板「现在建仓，本轮只做基座」，范围 A1–A8 必做、B9/B10 建议同批、C 明确不做（zod schema、project-io、media、git-service、templates、UI、Electron、G-12、部署、发 npm、第二套组件库）。
- **产出（在 `feat/stage-0-baseline` 上按步切分提交）**：仓级五件（`.gitattributes` / `.editorconfig` / `.gitignore` / `.npmrc` / `.node-version`）· 根 `package.json`（`engines.node >=24.11.0 <25`、`packageManager pnpm@12.14.0`、7 个脚本）与 `tsconfig.base.json`（10 项必选开关，`noEmit` 放基座防误写盘）· 15 个工作区空壳（13 包 + `apps/studio` + `apps/site-runtime`，每包三样：exports 白名单 / tsconfig / `export {}` + TODO 指向 packages.md 小节）· `eslint.config.mjs`（flat + `projectService` 类型感知，react 两插件只对 studio）· `prettier.config.mjs` · `packages/.dependency-cruiser.js`（13 条禁止规则，违规信息带 F 编号）· `tests/contracts/boundaries.test.ts`（exports / files / sideEffects / 包名 / process 白名单）· 两个门禁负例自测 · `scripts/check-agent-docs.mjs`（§8.4 第 1/2/5/7/8 条）· 单 `.github/workflows/ci.yml`（`scope` 先算变更集，`docs` 只跑文档门禁，`check` 在 ubuntu + windows 各跑一遍）· `.changeset/config.json`（13 包同组 `fixed`）+ 首个 changeset。
- **验收结果**：`pnpm install --frozen-lockfile` 通过（16 个 workspace 项目）· `pnpm check` 全绿（typecheck + lint + deps:check + format:check + 32 个测试）· `pnpm docs:check` 五条全绿 · 三条反例均在门禁上当场失败后复原（exports 改 `"./*"` → 契约测试 3 例红；core-schema 写 `import '@psb/checks'` → F4 + 未声明依赖两条红；AGENTS.md 写不存在路径 → 规则 2 红）。细节见 `docs/records/2026-10-18-stage-0.md`。
- **与冻结件的四处偏差（不改冻结件，记账在此）**：① npm scope 用用户拍板的 `@psb/`，而 `docs/architecture/packages.md` §4 的示例写的是 `@psb-placeholder/`——两者都是「非正式产品名」的占位作用域，语义一致，正式化时再走 ADR；② 两个 app 与 `packages/site-runtime` 撞名，app 的包名用 `@psb/site-runtime-app`；③ devDependencies 只装 12 个，**未装** `@playwright/test` / `husky` / `lint-staged`（toolchain §4 是依赖白名单，不是必装清单；阶段 0 没有 e2e 与 git 钩子，装了会腐烂）；④ `docs/dev/toolchain.md` §14 是 `frozen`，本轮没有就地打勾，验收结论只写进 records。
- **踩到的三个坑**：① dependency-cruiser 18 的 `forbidden` 里 `couldNotResolve` 不能和 `dependencyTypes` 同组（会报一长串 `oneOf` 必填错误），且 `workspace` 不是合法 `dependencyTypes` 值；② 文档门禁第一版先剥掉行内代码再去反引号里找路径，**规则 2 因此一次都没真正校验**，是它的负例测试当场抓出来的；③ PowerShell 双引号里给 `git commit -m` 转义引号会被截断成 pathspec 错误，提交正文一律改用单引号。
- **教训**：负例测试的价值在本轮兑现了——它抓到的不是「门禁会不会失败」，而是「门禁根本没在检查」。凡是写「校验」的脚本，配一条反例再交付，顺序不能反。
- **遗留**：G-12 性能预算；`.github/CODEOWNERS` 与 `.github/ISSUE_TEMPLATE/config.yml` 的 `@OWNER` / `OWNER/REPO` 占位（缺真实 GitHub 账号与仓库地址）；`feat/stage-0-baseline` 尚未合入 `main`（D-042 要求走 PR）；F5 分层矩阵与 F8 类型造假两条门禁等阶段 1 有真实依赖边再补。

### Round 16（2026-10-18，阶段 1 六工作树并行落地与汇流）

- **任务**：用户要求把阶段 1 的第一批实现拆成六个互不干扰的工作树并行推进（`E:\project\code\Photography` 下带大写字母后缀的目录），各树只写自己的目录，越界处写成文档而不是猜。做完后回到主会话汇流。
- **产出（六分支 + 汇流）**：`core-schema-A`（zod 形状、地址纯函数、诊断 code 常量、`Result` 别名与类型测试）· `i18n-ui-tokens-B`（文案目录与 `createTranslator` / `missingKeys`、36 个令牌名与 `tokens.css`、窄化门禁一条）· `media-C`（`sharp` 探测与派生、内容寻址命名、档位阶梯、哈希）· `project-io-git-service-D`（`ADR-0008` 的能力注入、锁、原子写、索引与摘要、真实 Git 命令与错误映射）· `checks-validation-E`（判定器与校验器、诊断构造与文案）· `gates-infra-F`（补全 `check-agent-docs.mjs` 第 3/4/6 条、F5 分层矩阵与 F8 检测、生成 `docs/README.md` 索引）。
- **汇流结果**：六个分支按 `A → D → F → E → B → C` 顺序合并进 `feat/stage-0-baseline`；合并前把 B/C 未提交的收尾各自补成一个提交；`pnpm install` 重链后 `pnpm check` 全绿（36 个测试文件、478 个测试）、`pnpm docs:check` 八条全绿。
- **裁定（14 条，`ADR-0009`）**：派生档位阶梯（D-045）、诊断参数命名与 code 复用（D-046）、令牌计数以 §7.1 为准（D-047）、i18n 目录与缺键行为（D-048）、跨包只走包名（D-049）、`core-schema` 只管形状（D-050）、失败模型两层（D-051）、跨包类型唯一来源与五处副本限期回填（D-052）、门禁盲区写进 §3（D-053）、保留字 12 词（D-054）、真实 Git 用例迁夹具层（D-055）、`CheckInput` 可选扩展（D-056）、`NavigationItem.slug` 待修订（D-057）、日期与轮次口径（D-058）。
- **同步改动的冻结正文**：`build-output.md` §7 档位一行、`packages.md` §3 门禁段与 §5.10 令牌计数、`template-contract.md` §9 诊断 code、`diagnostics.md` §4.2 参数命名——共五处，逐处对照见 `ADR-0009` §4。
- **教训**：① 六个分支里唯一「门禁生效」的证据是 F 的门禁在 D 新增 `ADR-0008` 之后拒绝过——索引过期真的会红；② 让各树把越界项写进文档而不是就地绕，汇流时 29 条待拍板一次收口，比事后 grep 六份 diff 便宜得多；③ 分支并行不等于合并无痛：`i18n` / `ui-tokens` 两处 `src/index.ts` 与两份 record 都冲突过，冲突解法统一取「两边都要」。
- **遗留**：五处跨包类型副本的回填（阶段 2 第一批第一条）、`git-service` 夹具层搬运、`CheckInput` 与 `NavigationItem.slug` 的契约修订、`.github` 两个 `OWNER` 占位。
- **收口（同日补记）**：`feat/stage-0-baseline` 以**快速前进**并入 `main`（保留六个 `merge:` 提交，D-042 同日补「本地多树汇流保留合并节点」例外），六个工作树目录随即删除。并行流程本身写成 `docs/dev/parallel-worktrees.md`；`AGENTS.md` 新增 §8，把「一轮结束必须把边界阻断与待拍板项写进本分支文档并提交」定为硬规则——这条直接来自本轮 29 条越界项全靠文档才收得住的教训，写进文件是为了下一个会话不必重新发明。
- **收口（同日再补记）**：`ADR-0010` 把「地址保留字」从「四个未裁定项之一」变成一条硬决定（D-059：唯一来源是 `core-schema/src/address-reserved.ts`，12 词、不可自定义），核实过程顺带发现原清单根本不在契约点名的地方、而是写在 `checks` 里且是另一组系统目录词；`ADR-0011` 则推翻 `ADR-0009` §3.8 的半句（D-060：`tsc` 与 `vitest` 也读源码），因为阶段 1 没有 `dist`，P1 回填跨包引用会当场 `TS2307`。两条都是「先把地基修平再动下一批」的成本，比让 P1 的智能体在墙前猜便宜。

### Round 17（2026-10-18，阶段 1 第二批 P1「收口」，单工作树）

- **任务**：按 `docs/ROADMAP.md` §4.3.2 的 P1 收口——把跨包共享形状与常量收进 `core-schema`，让 `pnpm check` 的六条判据同时成立。**这一段必须单树**，因为它改的是六个包的 `import` 面（并行树在这里只会把冲突推迟到合并）。
- **产出（6 个提交，`feat/a-core-schema-consolidation`）**：`121e97a` 接 `@psb/source` 解析；`a8dbf63` 把 46 条 code 表与保留字收进 `core-schema`；`88db16f` 四个包的 `Diagnostic`、五处 `DiagnosticTarget`、`LockInfo` 收敛到 `core-schema`（各包加 `workspace:*` 依赖）；`3e1c913` 删掉保留字覆盖口子（D-059）；`5317cef` 真实 Git 用例迁夹具层（D-055）；`c33622a` 工作树手记。
- **主会话补的四件事**（都不在该树写范围内）：① A-01 裁定后改 `packages/.dependency-cruiser.js` 的 `conditionNames`（`@psb/source` 必须排第一，否则门禁先命中不存在的 `dist`，4 条误报）；② `ADR-0012`（D-061）把冻结正文与已拍决定对齐八处，包括 `Result` 移出 G1、`checkAddressFormat` 改 `boolean`、`LockInfo` 改 re-export、`Conclusion` 两处不再重述字段；③ 按 `checks.md` §5 补上 `Conclusion` 类型；④ 三份包内过时待拍板记录标成已裁定。
- **结果**：`pnpm check` 37 个测试文件 482 个测试全绿（含 `deps:check` 的 63 模块 138 依赖 0 违规）、`pnpm docs:check` 八条全绿；六条完成判据逐条 grep 通过（跨包引用 10 处、形状定义只剩 `core-schema`、保留字覆盖口 0 命中）。以**快速前进**并入 `main`，工作树与分支删除。
- **教训**：① 手记里的 A-01 是「冻结的门禁配置不认新解析条件」，这类阻断只有真跑一遍才会发现——所以「每块跑 `pnpm check`」的规矩救的正是这一步；② 同一份形状写两遍（`Result` 进 G1、`Conclusion` 的字段在 `packages.md` 与 `ARCHITECTURE.md` 各写一份）会持续生产新的不一致，`ADR-0012` 的办法是「只留权威定义，别处只许指针」；③ 工作树把「不猜契约」执行到位：A-02～A-08 全部停在手记里等人裁，没有一处自作主张改冻结文档。

### Round 18（2026-10-18，G-12 性能预算冻结，主会话直写）

- **任务**：`ARCHITECTURE.md` §14 的十二项准备物里，G-12 是唯一还没写的一份；而 `template-contract.md` §11 第 12 条已经引用「性能预算」（诊断 code `template.style_budget`）——引用了一个不存在的权威。站长本轮直接拍板四个数字并要求「现在就写」，于是本轮不开工作树，主会话直接写契约。
- **产出**：新建 `docs/specs/performance.md`（108 行，`status: frozen`）；`ADR-0014`（D-063）；`docs/specs/README.md` 的 G-12 行从「未写」转冻结，并补齐 §6 决策表里从 ADR-0007 起就断掉的八行；`ARCHITECTURE.md` §14 状态从「11 项已就绪」改为「12 项全部就绪」。
- **四个预算与一条关键切分**：导入 50 张 ≤90s（只含原图复制 + sha256 + 元数据 + 480 档缩略图）、单图派生 ≤2s（完整 ≤4 档）、内存峰值 ≤1GB、预览首屏 ≤1.5s。**B-01 与 B-02 不叠加**——不把「导入」与「完整派生」混成一个端到端数字，否则 `50 × 2s = 100s` 会与 90s 直接打架。超上限 110% 阻塞发布（110% 是因为同机三次测量噪声约 ±8%），且**不许靠调大预算达标**。
- **测量口径进契约、实测值进记录**：基准机 4 核 / 8GB / SSD / Windows 11；`performance.now()` 三次取中位数；内存取 RSS 采样 + Electron `app.getAppMetrics()` 合计；预算不在 `pnpm check` 里跑（CI 机器差异会让阈值变成假红灯），落地形态是本机脚本 + `docs/records/`，脚本排到 P3 渲染链之后。
- **教训**：① 一个「被引用的空权威」能藏很久——模板契约引用了性能预算，而预算文件不存在，直到清点 §14 才发现；写契约时凡出现「见某预算/某表」，都要顺手确认那个文件真的存在。② `docs/specs/README.md` §6 的手工决策表从 ADR-0007 起就停了，而自动生成的 `docs/README.md` 只给标题不给「影响面」——手工表不会有人替你更新，改 ADR 时要一起改。③ 预算给两个数字时先问「它们是不是同一个工作量」，这次 B-01/B-02 的切分就是被这个问题逼出来的。

### Round 19（2026-10-18，阶段 1 第二批 P2「`templates` 契约级实现」，单工作树）

- **任务**：`packages/templates`（L3）从空壳做到契约级实现——`TemplateManifestSchema` + 10 个插槽封闭集、`loadTemplate` 的 §11 十四条顺序校验、`scanStyles`（`postcss@8.5.30`）、`checkSwapCompatibility`、`resolveTemplate`、`collectPresetFiles`，外加 `apps/site-runtime/templates/` 下两套真实预设数据。单树：链头，`compose` 在等它的 `TemplateBundle`，没有第二棵树可并。
- **产出（6 个提交，`feat/c-templates`）**：`c1683c6` schema、插槽封闭集与诊断构造；`545030e` §11 十四条顺序短路加载 + postcss 静态扫描；`7a3f975` 换版检查、预设 digest 清单、`resolveTemplate` 与公开面；`38c9859` `editorial-black` / `full-frame` 两套预设数据；`9467377` 8 个测试文件 97 条用例（§11 逐条正反例 + 两套预设的真实目录用例）；`1da91a2` 工作树手记。`packages/templates/src` 11 个文件、总计 28 个文件 +3257/−5，未碰任何冻结文档与根配置。
- **主会话裁定的四条**（手记 A-01～A-04）：A-01 补 `packages.md` §5.5 的可选 `builtinTemplatesDir` 并订正 P-Q01 对预设数据位置的表述（D-064；手记以为契约没写内置根，其实 `template-contract.md` §3.2 写明在 `apps/site-runtime/templates/`，真正的缺口是「根怎么进函数」）；A-02 允许 `templates` 直接依赖同版本 zod（D-065，改 `toolchain.md` §4.2 的 owner 与 §5.5 依赖行）；A-03 warning 级发现不走 `Result`，成功路径用 `scanStyles` 复算（D-066，§5.5 补「两处装配约定」）；A-04（schema 用 `z.partialRecord` 让第 6 条在校验层报出）只记录、不改契约。
- **结果**：先 `git merge main` 把 Round 18 的文档并进来，再补 `ADR-0015`（D-064～D-066）与四份文档同步；`pnpm check` 45 个测试文件 579 个测试全绿（`deps:check` 73 模块 182 依赖 0 违规）、`pnpm docs:check` 八条全绿。以快速前进并入 `main`，工作树与分支删除。
- **教训**：① 工作树「不猜契约」执行到位——三条待拍板全部停在手记里；但手记的自我诊断也会错（A-01 说「契约没写内置根」，实际 §3.2 写了），**主会话核实时要回到契约原文，而不是相信手记的问题描述**。② 冻结正文里的「旧表述」（P-Q01 的「收内置 5 套预设数据」）不会自己跟着后来的契约走，每轮收口要顺手 grep 一遍相关关键词。③ 一条 `Result` 装不下 warning 这件小事，暴露的是「失败容器」与「发现容器」的分工——在两态失败模型下，warning 必须是可查询的独立入口，而不是塞进返回值。

### Round 20（2026-10-18，阶段 1 第二批 P3 前置「渲染链契约收口」）

- **任务**：在 P3（`compose` + `site-runtime`）开工前，先把两包共用的契约缺口收口。三份只读调研（契约一致性、`build-output.md` 细读、仓库现状）共发现 **12 项矛盾**，其中 7 项高优先级：`Scope` 四值 vs 五值、`basePath` 无字段只有引用、`ComposedSite` / `RenderedPage` 等共享形状全仓无定义、`PageArtifact.bytes` 回填无归属、`moved-alias` / `withdrawn` 的 address 来源未定。不先裁，P3 的树第一步就要在「不猜契约」红线前停下。
- **产出**：新建 `docs/adr/0016-render-chain-contract-closure.md`（D-067～D-073）；同步 `build-output.md`（十处）、`data-model.md`（`withdrawn` + `basePath`）、`template-contract.md`（§9 basePath）、`packages.md`（§3 L6/L7、§5.8/§5.9 依赖与公开面、`finalizeManifest`）、`toolchain.md`（§4.2 React 例外）、`packages/.dependency-cruiser.js`（两包 allowed）、`ARCHITECTURE.md`（§2 + §11.6 五类）、`ROADMAP.md`、`docs/specs/README.md` §6。切分是：能靠正文订正解决的进 D-067，需要新字段/新形状的进 D-068～D-070，依赖与工具链口径进 D-071/D-072，构建期时序进 D-073。
- **同日 P3 工作树已就位**：`git worktree add E:\project\code\Photography\render-chain-D -b feat/d-render-chain`，`pnpm install --frozen-lockfile` 后基线 `pnpm check` 全绿（45 个测试文件 579 个测试）；提示词待合同步合入 `main` 后再发。
- **教训**：① 最贵的缺口不是「写错了」而是「被引用但从未定义」——`ComposedSite` 在 `packages.md` 的签名里出现多次，全仓却没有一行字段表；冻结之后要按「下游读者能不能只靠契约写代码」通读一遍。② 同一个概念出现两套口径（`Scope` 四值 vs 五值）通常意味着某次 ADR 只改了表格没改正文，收口时用 grep 找同名词比读全文可靠。③ 契约矛盾要**先裁定再开工**，把这些留进工作树手记会让树在第一天就停下来等主会话，汇流成本高于提前一天的调研。

### Round 21（2026-10-18，阶段 1 第二批 P3「渲染链」单工作树与汇流）

- **任务**：单工作树 `E:\project\code\Photography\render-chain-D`（分支 `feat/d-render-chain`，起点 `ddb0fb8`）把 L6 `compose` 与 L7 `site-runtime` 从空壳做到可跑通整条构建：共享形状、引用闭包、五类指纹、manifest 骨架与回填、插槽填充、路径与 srcset、React 渲染入口、`node:vm` 沙箱、minimal 夹具与集成用例。
- **树的产出**：9 个提交（`64b1017` → `3be92fa`），57 文件、+5905/−18；`pnpm check` 57 文件 / 690 用例 / 24.5s 全绿；工作区干净。手记 `docs/records/2026-10-18-D-工作树手记.md`（192 行）列 A-01～A-24 二十四个待裁点。
- **主会话裁定**：新建 `docs/adr/0017-render-chain-integration.md`（D-074～D-083）——`compose` 不接模板束（D-074）、`SlotAssignment` 归 `site-runtime`（D-075）、补四个诊断 code 46→50 并放宽 `missing_layout` 的 `targets`（D-076）、沙箱定 `node:vm` 并明确它不是安全边界（D-077）、目录计数（D-078）、`usedBy` 用产物 id（D-079）、导航由 `compose` 投影（D-080）、`toolVersion` 由调用方注入（D-081）、i18n 条数由契约表推导（D-082）、四处正文订正（D-083）。同步 `diagnostics.md`（§6 四条 + 总数）、`template-contract.md`（§12）、`packages.md`（§5.8/§5.9 与计数）、`testing.md`（§4.2 + 50 条）、`build-output.md`（`usedBy`）、`data-model.md`（`basePath` 读盘落实现）。
- **结果**：汇流后 `pnpm check` 全绿并 ff 并入 `main`；P3 工作树与分支删除。
- **教训**：① 树交回的 24 条里，真正需要「新决定」的只有 5 条（D-074/075/076/077/078），其余是「正文没写清 → 实现只能猜」——下一轮提示词要显式要求树**先读契约再写代码**，并把「契约未写」与「契约矛盾」分开记。② 借码是最容易在汇流时被漏掉的一类：测试全绿、行为正确，只有对照 `diagnostics.md` 段表才看得出「文案会指向错对象」；今后汇流检查单加一条「新增诊断 code 与段表逐一对照」。③ `node:vm` 与 `worker_threads` 的分歧说明**契约里的实现细节会随时间过期**，冻结正文应只写「约束」不写「机制」，机制挪进 ADR。

### Round 22（2026-10-18，阶段 1 第二批 P4「Skill CLI」单工作树与汇流）

- **任务**：阶段 1 的最后一段——把 `packages/skill-cli` 从空壳做到命令面可跑：`init` / `check` / `build` / `session` 组、信封与退出码、读盘层与 `CheckInput` 装配、`.lock` 语义、`bin` 入口。单工作树 `E:\project\code\Photography\skill-cli-E`（分支 `feat/e-skill-cli`，起点 `a8bbca5`）。
- **树的产出**：6 个提交（`b1969fd` 渲染器数据面改 `ComposedPage` 全量 JSON、`672d1d3` 信封/参数/锁、`a654a7b` 读盘层与检查装配、`0d3b6f6` 五条命令编排、`7ce8fca` 74 条命令契约用例、`91112b4` 手记），32 文件 +6914/−19；`pnpm check` 62 文件 / 779 用例全绿；冻结正文零改动。手记 `docs/records/2026-10-18-E-工作树手记.md` 列 E-01～E-24 二十四个待裁点。
- **主会话裁定**：新建 `docs/adr/0019-skill-cli-integration.md`（D-085～D-099）——首页豁免 CHK-01（D-085）、`skill-cli` 零第三方依赖（D-086）、公开面自有类型（D-087）、结论装配归 `skill-cli`（D-088）、规则时机进 `checks`（D-089）、`inputs` 口径（D-090）、产物事实由读盘层注入（D-091）、`force-unlock` 回显口径（D-092）、frontmatter 归 `project-io` 并用 `yaml@2.9.1`（D-093）、`assetFiles` 未接（D-094）、未声明语言走诊断（D-095）、`bin` 与验收脚本排阶段 2（D-096）、`build-index.json` 字段（D-097）、`locked` 载荷可空（D-098）、产物派生图路径规范化（D-099）。同步 `skill-commands.md` §3.4、`packages.md` §5.2 / §5.6 / §5.7 / §5.9 / §5.12、`ARCHITECTURE.md`、`ROADMAP.md`、`AGENTS.md`、`docs/specs/README.md`。
- **结果**：汇流后 `pnpm check` 63 文件 / 792 用例、`docs:check` 八条全绿；ff 并入 `main`，P4 工作树与分支删除。阶段 1 的内核闭环到此完成。
- **教训**：① 手记里最值钱的不是「卡在哪」，而是「实现与正文互斥」的那几条——E-01（YAML vs JSON）、E-20（锁读不出来）、E-15（产物图路径）都是照契约写就对、照直觉写就错的点，下一轮提示词要直接要求「先读契约再写代码」。② 「契约未写」不要用假实现补：`assetFiles` 没接就写清楚不触发，比造一份空壳数据让检查通过更安全（D-094）。③ 冻结正文自相矛盾时（D-098 的两条），订正要**同时**给出退出码与载荷口径，只改一半等于把矛盾挪到下一层。

### Round 23（2026-10-18，阶段 1 收尾轮：三样本夹具与 G-12 测量脚本）

- **任务**：阶段 1 的最后三件账外物——`typical` 夹具、`broken/*` 样本、G-12 测量脚本与首条基线。用户明确定序：先收完阶段 1，再进阶段 2（Studio）。
- **调研先行**：两个只读子代理分别扫 `docs/dev/testing.md` §3.3 / §4 与 `E2E-01`～`E2E-10`（典型夹具）和 `K-10` / `F-09`～`F-15` 逐条列出故障夹具需求；主会话读 `diagnostics.md`、`project-layout.md`、`project-io` 与 `media` 的实现，按「`testing.md` §4.4 表里已有、且现有 `check` 能报出来的」锁定六个 case：`missing-original` / `sha-mismatch` / `dup-slug` / `cover-not-in-members` / `missing-layout` / `schema-too-new`。
- **夹具**：`tests/fixtures/typical`（27 文件：`project.json`、`content/{assets,collections}.json`、四个 `content/pages/01JD8Q2W3X4Y5Z6A7B8C9DP00{1..4}.md`、11 张 8×8 PNG 原图与 8 张派生图、`themes/<preset>/template.json` 与 `styles/`）与 `tests/fixtures/broken/` 六个一项目一故障的样本目录（每个目录只坏一处，随附 `<case>.expected.json` 写清该报的 code、severity、params 与 `note`，与 `testing.md` §4.4 表逐条对齐）。全部夹具直接进 Git，不写生成脚本（订正 `testing.md` §4.1）。
- **验收入口**：`pnpm fixtures:verify` → `tests/gates/fixtures.test.ts`（8 passed / 1 skipped；`sha-mismatch` 因检查输入还没有哈希通道而 `it.skip` 并写清升级条件）。夹具里每一项断言都指向某条 code，`typical` 必须零诊断——这两条是把「夹具」变成「契约回归」的关键。
- **G-12 测量**：`scripts/measure-performance.mjs`（壳：起 vitest 子进程、读 `PERF_RESULT` JSON、打印人读摘要；`WINDOWS` 上需 `shell: true` 才能跑 `pnpm exec`）、`scripts/measure.vitest.config.mjs`（独立 config，`test.include` 只含 `tests/perf`，不进 `pnpm check`）、`tests/perf/measure.test.ts`（B-01～B-04 分项、单项失败不拖整体、三次取中位数、结果写 `/tmp` 临时文件再交壳）。根 `package.json` 加 `perf:measure`、`fixtures:verify` 两个脚本；根 `vitest.config.ts` 排除 `tests/perf/**` 防止被日常门禁带跑。
- **首条基线** `docs/records/2026-10-18-perf-baseline.md`：基准机 i9-14900HX / 32 核 / 31.6GiB / NVMe SSD / Windows 11 / Node 24.11.1；B-03 内存峰值 137.3MB（预算 1GB，通过）；B-01 / B-02 / B-04 依赖导入、派生、预览服务三条还没实现的链路，记 `not-measurable` 并写明升级条件；另测两条工程参考值（内核进程内 `check` 15.5ms、`build` 141.2ms，不含 pnpm 启动与类型检查）不进预算。
- **结果**：`pnpm check` 65 文件 / 800 用例全绿，`docs:check` 八条全绿；三份冻结正文订正（`testing.md` §4.1 / §4.2 / §4.6、`performance.md` §3 测量口径两处澄清）落 `ADR-0020` / D-100。
- **教训**：① 夹具不是数据是契约回归——每一项断言都必须指向一条 code，否则它只是「程序能跑」的另一份证据。② 测量脚本的第一价值不是数字，是「让不可测项显式记为不可测」：B-01/B-02/B-04 若强行测空壳会给出假绿色。③ 子代理做只读调研（两份需求清单）与主会话做实现并行，是对的省时方式；但两份清单的合并必须由主会话对照实现做一遍，因为「规格要求」与「现有代码能报」不是一回事。

### Round 24（2026-10-18，阶段 2 第一波：Studio 壳 + 本机服务 + ui-kit）

- **任务**：按 `docs/dev/studio-wave-plan.md` 做阶段 2 第一波——一个共享脚手架提交（`apps/studio` 的 Vite/React 依赖、`vite.config.mjs`、`docs/architecture/studio-http.md` 九路由契约、ui-kit 契约桩），然后三棵工作树并行：A `ui-kit` 组件、B `apps/studio` 本机服务、C 界面壳。用户要求「先在这个对话里做前置提交，再开三棵树并给提示词」。
- **脚手架**：`dedac72`（studio 依赖与 Vite 入口、F2 门禁拆成 studio→site-runtime 与 site-runtime→studio 两条单向规则、`studio-http.md` 冻结九路由与三条安全约定）+ `de4545b`（ui-kit 15 组件契约桩 + `toStudioCssTokens`）。三棵树各建工作树并跑基线，均 800 通过 / 1 跳过。
- **三树交付**：A（`feat/a-ui-kit`，4 提交，15 组件真实实现 + 30 单测）；B（`feat/b-studio-server`，7 提交，8 路由 + SSE + 39 测试，`apps/studio` 声明四个内核包依赖）；C（`feat/c-studio-shell`，5 提交，三栏壳 + 5 页面 + 31 单测，`VITE_MOCK` 与真 HTTP 两态）。三棵树都写了自己的手记并列出待拍板项，均未 merge / push。
- **汇流与 Wave 1b**：`main` 依次 `--ff-only` 并入 A、`--no-ff` 并入 B 与 C；`pnpm install` 后 `pnpm check` 80 文件 / 900 用例全绿。随后补预览链路：`/api/state` 增加 `works`/`pages` 只读列表；`vite.config.mjs` 的 dev 反代（读 `.studio/session.json`、补 `x-psb-token`）；`studio-http.md` §1 记令牌注入、§3 记 state 列表；`read.test.ts` 增列表断言。`pnpm typecheck` 与 `tests/unit/studio` 70 条全绿。
- **裁定**：三份手记的十项待拍板（内核包依赖、列表载荷、dev 反代、SSE 令牌形态、ConfirmDialog Portal、诊断跳转回退、测试助手可见性、`.studio/`、revision、构建进度）全部落 `ADR-0021` / D-101～D-110；明细路由与逐语言进度留给 S4。
- **S4 收口（同日补记）**：启动入口落成——`apps/studio/src/server/main.ts` + `scripts/serve.mjs` + 根脚本 `pnpm studio`（`ADR-0021` D-111）；实测 `POST /api/open` → `POST /api/build` → `GET /api/preview/zh-CN/` 返回 `<title>首页</title>`，`/api/state` 的 `works` 5 条 / `pages` 4 条，无令牌均 `401`。e2e 冒烟的「服务 + Vite dev + 令牌注入」编排留到 Wave 2 前置（D-112），`pnpm test:e2e` 仍为 0 用例。
- **教训**：① 三棵树并行时手记文件名会撞（A 与 C 都按 `<日期>-<字母>-工作树手记.md` 起名并各自改名），说明「手记带树标识」要在提示词里写死，不能只靠 AGENTS §8 的模板。② 界面要的「列表」与服务要的「内容路由」是两件事：前者进 state 投影，后者各自一条路由，混在一起会让 state 变成第二个内容接口。③ 反代放 Vite 而不是服务端，是为了同源；令牌补在代理层是唯一不把它写进 URL 的位置。④ 服务端入口用 Vite 的 SSR 加载器是「零新依赖」与「不改构建步骤」约束下的自然解；`node --experimental-strip-types` 无法重写 `.js` 说明符，这条约束值得在新增入口时复用。

### Round 25（2026-10-18，阶段 2 第二波：素材导入 + 作品编辑）

- **任务**：按 `docs/dev/studio-wave-plan.md` §8 做第二波——先由主会话提交共享面（`7f22629`：`studio-http.md` §3 三条新路由 `/api/import/scan`、`/api/import/apply`、`/api/content/work/:id`，以及 `/api/save` 的 body 键与回执），再开两棵 feature 树并行：A `features/import`（扫描、导入队列、导入页）、B `features/work-editor`（作品编辑页、frontmatter、正文保存、诊断）。共享面（路由表、AppShell、i18n 表）只由主会话改。
- **两树交付**：A（`feat/w2-a-import`，5 提交，HEAD `aaff74f`，22 条新测试）：`/api/import/scan` 回 `directory/files/mime/duplicateOf/imported`，`/api/import/apply` 在锁内复制原件、整份重写 `assets.json`、为单图建作品，导入页接 `onImported`。B（`feat/w2-b-work-editor`，5 提交，HEAD `50b2437`，23 条新测试）：`GET /api/content/work/:id`、`/api/save` 写正文、`#/works/:id` 编辑页与诊断面板。
- **汇流与契约对齐**：`main` 依次 `--no-ff` 并入 A（`d875684`）与 B（`1e18cd5`），唯一冲突在 `StudioApp` 同时接 `onImported` 与 `onWorkSaved`（取并集）；B 按提示词示例用了 `{ content, body, path }` 与 `invalid-state`，汇流时按冻结契约改成 `{ id, frontmatter, body }` 与 `precondition` / `not-found`（`ADR-0022` / D-113），类型、mock、界面与测试同步。另补启动预检：`serve.mjs` 用 `INIT_CWD` 解析 `--project`，`startStudio` 先 `isProjectRoot`，缺 `project.json` 退出 2（D-116）。
- **门禁**：`.tsx` 测试纳入 vitest 与两份 tsconfig（D-114）；`apps/studio` 增 `@psb/media` 依赖（D-115）；`pnpm check` 84 文件 / 950 通过 + 1 跳过，`pnpm docs:check` 8 条规则全绿；两棵工作树与分支删除。
- **教训**：① 提示词里的「示例形状」会被当成契约复刻——以后提示词只引用路由表与字段表，不写示例载荷；② 两棵树同时改 `StudioApp` 这类共享壳文件必然冲突，共享面归属要在脚手架提交里先写死，树只接 props；③ `pnpm --filter` 会把 cwd 换成包目录，任何「相对路径参数」都要用 `INIT_CWD` 解析并在启动前校验目标——错位置留下的会话文件比启动失败更难查。

### Round 26（2026-10-18/19，阶段 2 Wave 3 夜间推进：六片串行）

- **任务**：按 `docs/dev/overnight-brief.md` 用一个智能体夜间串行推进 Wave 3。S1 e2e 冒烟、S2 预览收口、S3 坏文件容错、S4 界面双语文案四片各自交付并记 `ADR-0023`（D-120～D-122）/ `ADR-0024`（D-123～D-125）；S5 接上阶段 1 转来的 `assetFiles` 欠账（D-094），设计落 `ADR-0025`（D-126～D-128）；S6 只读 Git 时间线进概览页。分支 `feat/w3-overnight` 共 7 笔提交。
- **S5 的三处实质修正**：① `core-schema` 的 `AssetArtifactSchema.files` 升序校验由严格 `<` 改非严格 `<=`——`build-output.md` §7 要求每档固定 webp+avif 双格式，同 `w` 双文件是契约常态，严格升序会把契约自己要求的形状判非法（实测任何导入素材的构建都 `internal`）；② `skill-cli` 的 `copyAssets` 源回查键带 format——原来只按宽度，同宽 webp/avif 在 Map 里后写覆盖先写，dist 的 avif 产物装进 webp 字节（独立评审发现，stash 对照实证：撤修复即红）；③ 端到端断言按 D-099 产物路径口径修正，并把「产物可取」升级为响应体 sha256 与清单 `files[].sha256` 比对（预览路由 content-type 按扩展名取值，测不出字节错拷）。
- **门禁**：`pnpm exec vitest run tests/unit/studio/server` 9 文件 68 用例全绿；`pnpm test` 88 文件 966 通过 + 1 跳过；`pnpm typecheck` 与触达文件 eslint / prettier 均绿；完整 `pnpm check` 与 e2e 留汇流验收。
- **汇流验收（主会话，2026-10-19 晨）**：分支终态 `pnpm check` 89 文件 975 通过 + 1 跳过、`pnpm test:e2e` 1 passed、`pnpm docs:check` 8 条规则全绿；`--no-ff` 并入 `main`（`eefd333`），另补 `98df4a8` 把 D-120～D-127 落进决策表、D-094 标为已落地。合并后 `main` 复跑 `pnpm check`（89 文件 975 + 1 跳过）、`pnpm docs:check`、`pnpm test:e2e`（1 passed，6.4s）全绿。复核期间有一次未复现的 `pnpm check` 失败（07:52），此后连续 5 次全量运行全绿，按偶发记录在 `ADR-0025` §4，不当作已解决。
- **教训**：① 冻结契约的排序约束要对照正文读——「按 `w` 升序」在「每档双格式」的语境下只能是非严格读法，实现先写、测试后锁，就把误读固化成了两层；② 端到端断言只查「能取到」不查「字节对」时，搬运类 bug（错拷、串档）全部漏网，凡有内容指纹可比对的地方就直接比指纹；③ 「导入即发布」（自动给导入作品分配地址）是产品语义变化，本轮按待拍板处理、未替产品决定。

### Round 27（2026-10-19，阶段 2 Wave 4 单树连续推进：素材库 + 组照 + 合集树 + 页面编辑）

- **任务**：按 `docs/dev/wave4-brief.md` 用一个智能体在单树 `feat/w4-solo` 串行推进 Wave 4 六片：S1 服务端读写面（`/api/state` 增 `assets` / `collections` 只读投影、`/api/content/asset/:id` 详情与 usage 反查、work 建/删、page 读、collection 建/删）、S2 素材库（只读网格 + 搜索筛选 + 引用详情侧栏）、S3 组照（素材库多选建组、成员有序编辑、设封面、解散）、S4 合集树（树形增删改移，`CollectionSummary` 按该活文档 §5 流程先补 `workIds` 再实现）、S5 页面编辑（只改 `title` / `intro` / `inNavigation` / `withdrawn` 四键，正文 `body` 特权不开放）、S6 收尾（e2e 素材库冒烟、收尾报告与本轮记录）。判断落 `ADR-0026`：D-129～D-135 七条树内判断 + §2 其余实现判断逐条收录；§3 八项契约/行为悬置点待拍板（失败信封 `paths`/`children` 形状、precondition `reason` 词表、save 的 `parentId` 跨条目约束、page 补丁 `body` 特权、批量 usage 通道、`WorkSummary.memberCount` 口径、`PageSummary` intro 摘要、组照编辑标题输入去留）。
- **门禁（分支终态，收尾轮实跑）**：`pnpm check` 退出码 0（tsc 通过、eslint 0 问题、depcruise no dependency violations（185 modules, 646 dependencies）、prettier 通过，Test Files 97 passed (97) / Tests 1080 passed | 1 skipped (1081)）；`pnpm docs:check` 8 条规则全过；`pnpm test:e2e` 2 passed（5.7s，原作品链路冒烟 + 素材库冒烟，双服务 4319/4320）。待汇流验收。
- **要点**：素材库只读（浏览与引用反查不写盘）；组照成员顺序 = `members` 数组顺序，移出封面成员回落 `null`（跟随首张）；合集删除不级联（只删自身，有子给 `has-children` 拒删）；「导入不发布、用户分配地址后进闭包」口径维持（`ADR-0025` 待拍板项）；`docs/specs/*.md` 冻结集全程未动。
- **教训**：任务书不是契约——brief S1 写的 `GET /api/library` 路由与 §5.6 的 `@testing-library/react` 都与实际交付面/依赖白名单不符，实现以契约为准并逐条记进日志偏差；e2e 冒烟的断言数字以夹具实况为准（素材 11 份，不是任务书写的 5 张）。

### Round 28（2026-10-19，阶段 2 Wave 4 拍板落地：page body 特权 + 服务端环校验 + `/api/library` 聚合路由）

- **任务**：站长对 `ADR-0026` §3 八项待拍板逐项定夺后，在 `feat/w4-solo` 单树内当日落地（D-136）：① page 补丁开放 `body` 键（`studio-http.md` §3 注改「work 与 page 双 kind」，页面编辑器加正文 Markdown 编辑区随同一笔 `POST /api/save` 提交）；② collection 换父加服务端跨条目校验（`invalid-parent` / `parent-cycle`，界面拦截保留互为兜底）；③ 新增 `GET /api/library` 聚合路由（素材带 usage、组照作品带 memberCount，`?kind=` / `?q=` 服务端过滤；素材网格「被引用」与作品列表「组照 · N 张」的 N 次轻量 GET 由此消掉）；④ `PageSummary` 增 `intro`（`Localized<string>` 原样投影，页面列表显示简介摘要）；precondition `reason` 词表八 token 固化进 `ADR-0026` §3，其余四项（信封 `paths`/`children` 形状、组照标题编辑保留、两笔过期报告提交不改写等）为追认/记录。
- **门禁**：`pnpm check` 退出码 0（tsc 通过、eslint 0 问题、depcruise no dependency violations（185 modules, 649 dependencies）、prettier 通过，Test Files 97 passed (97) / Tests 1092 passed | 1 skipped (1093)）；`pnpm docs:check` 8 条规则全过；`pnpm test:e2e` 2 passed（原作品链路冒烟 + 素材库冒烟，双服务 4319/4320，4317 未触碰）。待汇流验收。
- **要点**：契约改动全部由拍板记录背书（`studio-http.md` §3 三处：state 行 `intro`、新路由行、`body` 注改写），`docs/specs/*.md` 冻结集仍未动；「schema 管形状、precondition 管语义」的分工未破——非 ULID 的 `parentId` 仍走 `schema` 失败，跨条目校验只认 ULID 形状的 id；usage 反向查询提公共函数，`asset/:id` 与 `/api/library` 一处实现。
- **教训**：拍板项落地先定「校验归谁」再写实现——服务端环校验若抢了形状校验的活，既有契约测试（非 ULID → schema）会立刻咬住；既有的失败口径测试是变更面的第一道探测器，动行为前先读它。满载跑测时 F-GIT-02（git-service 并发保存超时）再次偶发，单独重跑全绿后复跑全量通过，仍按既有偶发口径记录、不改那些测试。另一条：界面侧（`src/ui/**`）不 import Node 侧内核包——mock 为复用 `ID_PATTERN` 引了 `@psb/project-io`，浏览器 bundle 随之拉进 `node:fs`，e2e 两条全挂（页面白屏），改本地同式常量后恢复；一个正则的复用不值得一条跨端依赖边。

### Round 29（2026-10-19，阶段 2 Wave 4 汇流验收）

- **任务**：把 `feat/w4-solo` 以 `--no-ff` 并入 `main`（`09d74cb`，父 `1fbe4b3` / `bddd6d6`），独立复跑三门禁并核对交付面；按 `ADR-0026` §4 的清单由主会话把 D-129～D-136 落进 `ARCHITECTURE.md` §2 决策表，同步 `ROADMAP.md` §2 / §4.4 / §5，删工作树与分支。
- **门禁（合并后 `main` 实跑）**：`pnpm check` 97 文件 1092 通过 + 1 跳过；`pnpm docs:check` 8 条规则全过；`pnpm test:e2e` 2 passed（8.9s，端口 4319/4320，4317 未触碰）。与分支终态同口径。
- **要点**：分支上的 Round 27 / Round 28 记录保留原样（历史不改写），验收结论与决策表回填在主会话；`ADR-0026` §2 的七条树内判断与 §3 八项拍板逐条对过，无悬置项。
- **教训**：本轮再次验证「任务书不是契约」——`wave4-brief.md` 里的 `GET /api/library` 与 `@testing-library/react` 都与当时契约/依赖白名单不符，执行侧按契约做并记偏差，汇流侧只需核对偏差是否被记录，不必重推实现。

### Round 30（2026-10-19，Wave 5 发布链路）

- **任务**：把 `feat/w5-publish` 以 `--no-ff` 并入 `main`（`047c0c2`，父 `c05a9fe` / `45cd5e7`），独立复跑三门禁并核对交付面；把 `ADR-0027` 的 D-137～D-143 落进 §2 决策表，同步 `ROADMAP.md`，清理工作树。
- **交付面**：7 笔提交、工作区干净。S1 `publish` 从 `not-implemented` 变真实现（`build-shared.ts` 抽出公共流水线，`ensureTrashDir` + `renameWithRetry` 治 Windows EPERM）；S2 `POST /api/publish` 同进程 `runPublish(noCommit)`、构建/发布共用单并发；S3 预览页发布面板；S4 `POST /api/template` 换版（`checkSwapCompatibility` 三条规则）；S5 页面模块上下移/删除（持原对象引用）；S6 e2e 5→10 条；S7 `ADR-0027`。
- **门禁（合并后 `main` 实跑）**：`pnpm check` 102 文件 1146 通过 + 1 跳过；`pnpm docs:check` 8 条全过；`pnpm test:e2e` 10 passed（9.2s）。
- **偏差记录**：① 树侧因 `tests/e2e/helpers.ts` 的 F-GIT-02 在 102 文件并行下耗时 5.26s 超过 vitest 默认 5s 而红（单跑 1.24s），改为 20s 显式超时（`bdf8500`）——是测试门限问题，不是行为缺陷；② 任务书 S2 写「body 可带 `allowPartial`」，冻结契约里发布无此参数，服务端只收空 body，已在 `wave5-brief.md` 就地标注；③ `--exclude` 只留档不摘除（D-139），是任务书范围裁剪，扩展条件写在 `ADR-0027` §5。
- **教训**：「跑得慢」也会让门禁红。用例的默认超时按单跑耗时设，遇到全量并行会翻几倍；跨 Git 子进程的用例应显式给足超时，而不是依赖默认值。

### Round 31（2026-10-19，阶段 3 规划与薄壳脚手架）

- **任务**：站长定「薄壳优先、深度随后」的方向后，把阶段 3 的第一切片切成可交给外部智能体的任务书并开树——写 `ADR-0028`（D-144～D-152）、补 `apps/desktop` 的架构位与 Electron 版本单点、让 Studio 的界面端口可由壳注入、写 `docs/dev/wave6-brief.md`、建工作树 `desktop-shell-A`。
- **拍板要点**：`apps/desktop` 作为第二个 app（不是包里的一片）；Node 24 起是真实最低版本（Node 22.18+ 才有稳定类型剥离）；壳不复制内核，以 `ELECTRON_RUN_AS_NODE=1` 拉起 `serve.mjs`，并另起 Vite 界面，端口都由系统/内核选；窗口只加载本机界面，`contextIsolation` + `sandbox`，preload 只开四个方法；壳不引第三方依赖；打包/签名/更新延后。
- **脚手架改动**：`apps/studio/vite.config.mjs` 读 `PSB_STUDIO_UI_PORT`（默认仍 4317，`strictPort` 不变）；`studio-http.md` §1 补壳的启动路径；`toolchain.md` §4.2 与 `packages.md` §2 补 `electron@44.9.0` 与 `apps/desktop` 行；`ROADMAP.md` §2 / §4.4 / §5 记 Wave 6。
- **门禁（脚手架提交前实跑）**：`pnpm check` 102 文件 1146 通过 + 1 跳过；`pnpm docs:check` 8 条全过。
- **未做**：壳本体（工作树里做）；打包、e2e 出壳、托盘/通知都排 v0 之后（D-151）。

### Round 32（2026-10-19，阶段 3 第一片：Electron 薄壳 v0）

- **任务**：在单工作树 `desktop-shell-A`（分支 `feat/w6-a-desktop`）按 `docs/dev/wave6-brief.md` 做薄壳 v0，主会话独立复验后汇流。
- **交付**：7 提交（HEAD `86c8533`），`apps/desktop` 落地 `src/main.ts`（点单例、菜单、窗口与外壳事件）、`preload.ts`（五个方法）、`session.ts`（内核回传端口、同源会话取 token）、`window-state.ts`、`open-path.ts`（拖拽与打开所在文件夹）、`smoke.ts`（无窗自检）；根命令 `pnpm desktop --project <dir> [--smoke]`；`apps/studio/vite.config.mjs` 的界面端口可注入是上一轮的脚手架。
- **独立验证**：`pnpm check` 106 文件 1169 通过 + 1 跳过（`tests/perf` 按设计不进 `check`，故 107 个测试文件中有 1 个不计）；`pnpm test:e2e`（Studio）10 passed 9.6s；壳冒烟 1.2s 通过（退出码 0、`.studio/session.json` 有 `token`/`port`）；`packages/skill-cli` 与 `packages/templates` 单跑 30 文件 125 通过。
- **汇流**：`--no-ff` 并入 `main` = `8fefaee`（父 `f195ca4` / `86c8533`）。
- **拍板补记**：D-145 的 mac 位留着不启用（v0 只做 Windows）；D-149 的「壳自选根目录」在 v0 = 必须显式 `--project` 或拖拽，不读上次；D-152 的桥面为五个方法（`openProject`/`currentProject`/`importPaths`/`revealInFolder`/`onProjectChanged`）。
- **未做**：打包 / 签名 / 自动更新（D-151）、托盘与通知、壳的完整 e2e、Vite dev 模式的外网可达收紧、`--smoke` 与 dev 代理同时开的端口双占风险（记在 `docs/records/2026-10-19-w6-report.md` §6）。

### Round 33（2026-10-20，阶段 3 第二片：桌面打包与生产模式）

- **任务**：在单工作树 `desktop-package-A`（分支 `feat/w7-a-package`）按 `docs/dev/wave7-brief.md` 把薄壳推进到可安装：生产界面同源静态、内核打单文件、electron-builder 出安装包、`app.isPackaged` 启动分支、打包冒烟；主会话独立复验后汇流。
- **交付**：7 提交（HEAD `789f472`）——S0 可行性探针、S1 内核 `--ui-dir` 同源静态、S2 esbuild 内核 + sharp 原生件、S3 electron-builder 配置与产物、S4 生产启动分支、S5 冒烟/ADR/报告、补记未实跑路径；新增 `apps/studio/src/server/static.ts`、`apps/studio/scripts/kernel-entry.mjs`、`apps/desktop/electron-builder.yml` 与四个构建/冒烟脚本；`docs/adr/0029-desktop-packaging.md`。
- **产物（实测）**：`release/win-unpacked/摄影建站工具.exe` 247,199,744 B、`release/摄影建站工具-0.0.0-x64.exe` 118,819,029 B、`摄影建站工具-0.0.0-x64-portable.exe` 118,563,170 B；`win-unpacked` 约 393 MB；签名状态 `NotSigned`；`resources` 布局 app.asar 36 KB / kernel ≈24 MB / ui 473 KB / templates 20 KB。
- **独立验证**：`pnpm check` 107 文件 1173 通过 + 1 跳过；`pnpm docs:check` 8 条全绿；`pnpm --filter @psb/desktop smoke:packaged` → PASS（会话就绪、无令牌 401、带令牌 200、界面 200）；合并后在 `main` 复跑同样数字。
- **汇流**：`--no-ff` 并入 `main` = `abca5c7`（父 `831c622` / `789f472`）；D-153～D-157 进 §2，`ADR-0029` 转「已接受」。
- **偏差（均记 ADR-0029 §3.4）**：根 `eslint.config.mjs` 加 `**/release/**` 忽略（不加则打包产物被 `eslint .` 当源码扫，`check` 必红）；内核入口放 `apps/studio/scripts/`（放 desktop 会触发跨 workspace 相对 import 门禁）；静态能力落 `routes.ts`/`index.ts`/`types.ts`/`static.ts`（必须挂在同一 `handleRequest`）；`--smoke` 只是标记、冒烟判定看会话文件与健康接口；生产界面只用 API 走通「导入 → 预览 → 发布」，未把 CDP 驱动界面入库；产物版本仍是 `0.0.0`。
- **未做 / 风险**：安装器未实跑（验收在 `win-unpacked` 上完成，NSIS/portable 只验证了构建产物）；打包包上的首次原生选择器与 `recent.json` 未复测；签名、自动更新、托盘通知、壳完整 e2e 仍后置；构建机对 `app.asar` 有只写句柄，需 `release/pkg-<n>` 镜像后再覆盖（本机工具链问题，`release/` 已 gitignore）；`apps/desktop/release-tmp/` 是被句柄占住的空壳，未入库。
- **生产构建补修**：`@psb/ui-kit` 的 CSS 在生产构建被 treeshake 丢掉（dev 不受影响），在 `apps/studio/vite.config.mjs` 设 `build.rollupOptions.treeshake: false` 恢复，CSS 6.78 KB、JS +10.5 KB（ADR-0029 §3.2）。

### Round 34（2026-10-20，阶段 3 第三片：桌面壳收口）

- **任务**：单工作树 `desktop-finish-A`（分支 `feat/w8-a-finish`）按 `docs/dev/wave8-brief.md` 完成安装器实跑、壳的 Electron e2e、托盘与「构建完成」通知、签名/更新决策草案与收尾；工作树交付后由主会话复验并汇流。
- **交付**：5 提交（S1 `ea619a1` / S2 `63303f3` / S3 `4468a1f` / S4 `5e13760` / S5 收尾）——新增 `tests/e2e/desktop-shell.spec.ts`、`playwright.desktop.config.ts`、`test:desktop`；壳加托盘、关窗到托盘、构建完成通知与单实例唤回；`scripts/make-icon.mjs` 产物进 `resources/icon.png`；`docs/adr/0030-desktop-signing-and-update-proposal.md` 草案；`docs/records/2026-10-20-w8-install-log.md` 与 `2026-10-20-w8-log.md`/`w8-report.md`。
- **S1 安装器**：Wave 7 产物静默安装 3 次均 exit 0（9,820 / 9,515 ms）；最终 S3 后产物 `release/pkg-2` 重新静默安装 exit 0（11,447 ms），安装目录 213 文件 / 411,456,347 B；首启无 `--project` 出现「选择项目文件夹」，取消后退出；`--project` 启动标题「摄影建站工具 · Studio」、health 401/200、state 4/5/2/11、build 202、preview 200（508 ms）；静默卸载 exit 0（796 ms + 约 6.5 s 收尾），安装目录、开始菜单、桌面快捷方式、HKCU 卸载键全清，用户数据（70 文件 / 13,778,827 B）与项目（48 文件 / 162,225 B）保留。
- **S2 e2e**：`pnpm test:desktop` 6 passed（23.9 s）——起窗与桥、`--project` 自动打开、CDP 真实拖拽经 `webUtils.getPathForFile` 扫描 11 张、reveal 根内放行/根外拒绝、单实例退出、托盘隐藏与第二实例唤回、构建完成通知。发布到默认 `test:e2e` 之外，本轮不接入 CI；`testing.md` TS-Q05 的 Windows runner 冒烟目标需另开 ADR 才能落地。
- **S3 托盘/通知**：关窗 hide、托盘「退出」才真退；`task.done` 成功且窗口不可见时发通知、点击聚焦；图标缺失/通知不支持时降级日志。e2e 用 `Notification.prototype` 桩记录 title/body，不弹真实 toast。
- **S4/S5 签名与更新**：`ADR-0030` 保持 `draft`（证书类型/预算、主体材料、私钥载体、发布渠道、版本策略均未拍板）；§2 只落 D-158～D-161，不引 `electron-updater`，产物仍 `NotSigned`。
- **最终产物**：`release/pkg-2/摄影建站工具-0.0.0-x64.exe` 118,853,101 B（SHA-256 `ddfa54a9…b363df`）、portable 118,597,243 B（`8a6cfe5f…31486c`）、`win-unpacked/摄影建站工具.exe` 247,199,744 B（`534c28b8…51cb7`）、`resources/app.asar` 41,433 B、`resources/icon.png` 34,218 B；三个二进制 `Get-AuthenticodeSignature` 均为 `NotSigned`。
- **门禁**：`pnpm check` 107 文件 / 1173 通过 + 1 跳过；`pnpm docs:check` 8 条全绿；`pnpm --filter @psb/desktop smoke` PASS（窗口标题「摄影建站工具 · Studio」）；`PSB_SMOKE_DIR=<repo>/apps/desktop/release/pkg-2/win-unpacked pnpm --filter @psb/desktop smoke:packaged` PASS（会话就绪、无令牌 401、带令牌 200、界面 200）。
- **汇流**：`--no-ff` 并入 `main` = `e50e552`（父 `8ff7b70` / `bb7f45b`）；主会话独立复跑——`pnpm check` 107 文件 / 1173 通过 + 1 跳过、`pnpm docs:check` 8 条全绿、`pnpm test:desktop` 6 passed（23.7 s）、`pnpm test:e2e` 10 passed（10.3 s）、dev smoke 与 pkg-2 `smoke:packaged` PASS；S1 在最终产物上独立重跑静默安装（9,537 ms、213 文件 / 411,456,347 B）与卸载（6,108 ms 后安装目录、快捷方式、注册表全清），三个产物 SHA-256 与 `NotSigned` 复核一致。
- **偏差 / 风险**：本机宿主锁住 `release/win-unpacked/resources/app.asar`，裸 `pnpm package` 报 EBUSY，最终产物用 `pnpm --filter @psb/desktop exec electron-builder --config.directories.output=release/pkg-2` 构建；`smoke:packaged` 新增 `PSB_SMOKE_DIR` 覆盖实际产物目录。真实系统 toast 的显示/点击与托盘右键菜单未自动化（不做全局输入）；原生选择器自动选中夹具仍未做成；SmartScreen 真实双击与 portable 首次运行未实测；装配版只验证了「安装 → 起窗 → API/预览 → 退出」，未在安装包里跑完整界面动作。

### Round 35（2026-10-20，阶段 2 深度三项：Wave 9 汇流验收）

- **任务**：单工作树 `studio-w9-depth`（分支 `feat/w9-depth`，基线 `bd11afb`）按 `docs/dev/wave9-brief.md` 补齐阶段 2 三项深度缺口：`--exclude` 真正摘除产物、用户模板清单与复制、页面模块字段编辑；不碰桌面壳/签名/自动更新，不新增诊断 code 与 e2e 条目。
- **交付**：7 提交——S0 `a0dac61`（`ADR-0031` / D-162～D-165，冻结正文按 ADR 最小条目改 `skill-commands.md` §5.4、`build-output.md` §1/§10、`project-layout.md` §2）、S1 `cb9f44f`（compose 排除通道、首页与悬空目录目标拒绝、CLI `--exclude` 接线）、S2 `1349648`（`listTemplates`、`/api/templates` 合并项目模板、`/api/templates/duplicate`、`TemplateSwapCard` 复制与打开目录）、S3 `3add338`（模块字段模型/视图/容器、`ApiFailure.issues`、服务端读回与字段级定位测试、既有 e2e 补字段断言）、S4 `80f4c6c` 收尾，以及主会话补修 `15613df`（失效 section 目标阻断保存）与 `ea4730d`（换位/删除时重映射目标下标）。主要范围：`packages/compose`、`packages/core-schema`、`packages/skill-cli`、`packages/templates`、`apps/studio` 服务端与页面编辑 UI、`tests/unit/**`、`tests/e2e/studio-smoke.spec.ts`。
- **S1 `--exclude`**：`ComposeInput` 增 `exclude`，闭包按排除后实体重算；被排除页不进 HTML/manifest/导航/地址，被排除作品从 follow/fixed/计数中过滤且专属素材不进 dist；首页排除 `usage`/2、未排除页 catalog 指向被排除页 `precondition`/2（复用 `page.catalog_target_missing`）；`publish-record.json` 七字段不变。新增/扩展 `closure.test.ts`、`compose-site.test.ts`、`publish.test.ts` 覆盖。
- **S2 用户模板**：`project-layout.md` 增可选 `templates/<id>/`；`listTemplates` 合并内置与项目、同 id 项目优先、无效跳过；`GET /api/templates` 列全部有效项目模板；`POST /api/templates/duplicate` 只从内置复制，`.lock` + 临时目录 + 校验 + 原子 rename，目标已存在于项目拒绝、允许同名覆盖内置（`shadowsBuiltin`）；`TemplateSwapCard` 支持复制与打开目录（浏览器模式隐藏后者），复制后刷新清单、不自动换版。
- **S3 模块字段**：模型层提供三类模块 typed 视图与 `update*`/`switchSourceMode`/catalog 条目增删移动；follow→fixed 切换按 compose 同序展开合集作品；section 目标序号只列本页 section 的模块下标，换位/删除按位置重映射，指向被删章节的失效值禁用保存并提示重选；gallery 无 intro（以 `data-model.md` §6.3 为准）；保存仍走 `POST /api/save` 的 page 顶层 `modules` 字段，失败沿用 `schema` + `issues[]` 且不写盘。
- **门禁（实跑）**：`pnpm check`——树内 S1 107 文件 1182 通过 + 1 跳过；S2 108 文件 1197 通过 + 1 跳过；S3/S4 108 文件 1219 通过 + 1 跳过。`pnpm docs:check` 8 条全绿。`pnpm test:e2e` 10 passed（9.9s，端口 4319/4320，4317 未触碰；e2e 仍 10 条，既有页面场景补「改标题 → 保存 → 重开仍在」）。主会话独立复跑：`pnpm check` 108 文件 / 1221 通过 + 1 跳过、`docs:check` 8 条、`test:e2e` 10 passed（11.4s）；汇流后 e2e 暴露「下移模块」被新增保存拦截挡住（9 passed / 1 failed），补 `ea4730d` 后终验 `pnpm check` 108 文件 / 1223 通过 + 1 跳过、`docs:check` 8 条、`test:e2e` 10 passed（10.3s）。
- **偏差 / 复核结论**：保存失败的 `errorKind` 沿用 `schema` + `issues[]`（与任务书草稿的 `precondition` 不同，保留）；模块数组走顶层 `modules` 而非 `body` 键（同一保存通道，无第二套协议）；任务书 S3 写 gallery 可编辑 intro，与冻结 `data-model.md` §6.3 冲突，按数据模型不提供；catalog 条目允许增删（保留）；section 失效目标由「只告警」改为「禁用保存 + 提示重选」，并由 `ea4730d` 保证合法编排不误伤；复制只支持内置源、项目内同名目标拒绝；悬空目录目标拒绝策略保留。详见 `docs/records/2026-10-20-w9-report.md` §6/§10。
- **未验证**：用户模板复制未加 e2e（任务书允许只做单测并在报告写明），浏览器/服务端/组件测试已覆盖；模块 follow/fixed 切换与 catalog 条目增删只在单测覆盖，e2e 只走「改 section 标题」；未在桌面壳/安装包内复跑本波。
- **汇流**：`--no-ff` 并入 `main` = `e89e59a`（父 `bd11afb` / `15613df`）；主会话补修 `ea4730d` 后终验如上。工作树 `E:\project\code\Photography\studio-w9-depth` 与分支 `feat/w9-depth` 已删除，无句柄锁残留。

### Round 36（2026-10-20，阶段 3 第四切片：Wave 10 发布工程化与人工验收收口）

- **任务**：单工作树 `studio-w10-release`（分支 `feat/w10-release`，基线 `603367d`）按 `docs/dev/wave10-brief.md` 完成 S1～S4：版本化打包输出、产物清单与校验、发布验收单与本机实跑、收尾。不改冻结契约、不新增 D、不引依赖、不碰签名与自动更新、不新增 e2e 条目。
- **交付**：4 提交——S1 `e2b8247`（`scripts/release-env.mjs` / `scripts/package-app.mjs`，输出 `release/<version>-<shortSha>`，`PSB_RELEASE_ID` 只接受单层目录名）+ `db0dee5`（可选 `PSB_ELECTRON_DIST` 目录模式）、S2 `0e0392e`（`scripts/release-manifest.mjs` + 3 条 CLI 集成测试；完整打包自动挂 `manifest.json`，缺产物退出 1，`package:dir` 不挂）、S3 `8f10c1e`（`docs/dev/release-acceptance.md` 与安装/卸载实跑），S4 收尾（`release.md` §9、本记录、路线图、日志与报告、索引）。
- **S1**：`pnpm package` / `package:dir` 输出按 HEAD 绑定；完整打包在本机连续两次 `EPERM: rename 'win-unpacked.tmp' -> 'win-unpacked'`，Restart Manager 指向宿主 `Qoder CN` 持有 `default_app.asar`；未杀进程、未重试，新增可选 `PSB_ELECTRON_DIST` 以目录模式复制已解压 Electron 绕行。成功构建 63,490 ms，产物 NSIS 118,859,604 B / portable 118,603,695 B / exe 247,199,744 B，冒烟 PASS（1,837 ms）。
- **S2**：清单字段 `releaseId` / `version` / `commit.full` / `commit.short` / `builtAt` / `platform` / `arch` / `artifacts[].{kind,file,bytes,sha256,signatureStatus}` / `toolchain`；签名只认 `Valid` 与 `NotSigned`，其余 `unknown`；缺产物先删旧清单再退出 1。最终构建 63,369 ms（`release/0.0.0-0e0392e`）：NSIS 118,859,554 B（SHA-256 `821cff84…8343`）、portable 118,603,692 B（`703039a6…922d`）、exe 247,199,744 B（`534c28b8…1cb7`），均 `NotSigned`；免安装冒烟 PASS（1,909 ms）。
- **S3**：静默安装（Node `spawnSync`，`/S` + `/D=`）退出 0 / 11,758 ms，213 文件 / 411,493,542 B，开始菜单与 `E:\desktop` 快捷方式、HKCU 卸载键均写入；安装版运行会话 pid 60,660 / 端口 60,425 / 令牌 48 字符，401/200/200，用户数据 66 文件 / 13,804,203 B；安装目录冒烟 PASS（1,642 ms）；静默卸载退出 0 / 906 ms，另 6,038 ms 收尾后目录、快捷方式、注册表全清，用户数据与项目目录保留。人工项（SmartScreen、托盘菜单、系统通知、原生选择器、portable 首跑、交互式卸载）分列在验收单，未写 PASS。
- **S4**：`release.md` 增 §9（版本化输出、清单、验收指针、宿主锁已知问题），修正两处「安装包要等阶段 3」的过时描述；`ROADMAP.md` §2/§4.4/§5 记 Wave 10；`docs/records/2026-10-20-w10-log.md` / `w10-report.md` 落真实数字与残留清单；`docs/README.md` 重建索引。
- **门禁（本树实跑）**：`pnpm check` 109 文件 1226 通过 + 1 跳过（测试段 13.96s）；`pnpm docs:check` 8 条全绿；`pnpm test:e2e` 10 passed（10.3s，端口 4319/4320，4317 未触碰）。本片未复跑 `pnpm test:desktop`（未改壳运行时）。
- **偏差 / 未验证**：`pnpm install` 因 `ERR_PNPM_IGNORED_BUILDS` 改用 `--config.strictDepBuilds=false`，未改工作区策略；宿主文件锁导致的失败目录 `release/0.0.0-e2b8247*` 与 `release/copy-probe` 未清理（句柄仍在）；原生选择器自动选中、SmartScreen、托盘右键、真实系统 toast、portable 首跑、交互式卸载均需人工验收。详见 `docs/records/2026-10-20-w10-report.md` §5～§7。
- **汇流（2026-10-20）**：分支 6 提交以 `--no-ff` 并入 `main` = `fef949e`（父 `603367d` / `4de70f8`）。主会话独立复跑：`pnpm check` 109 文件 1226 通过 + 1 跳过（14.16s）、`docs:check` 8 条、`test:e2e` 10 passed（9.7s，端口 4319/4320）；独立复算 NSIS 118,859,554 B / portable 118,603,692 B / exe 247,199,744 B 的 SHA-256，与 `manifest.json` 一致。产物锚点为 `0e0392e`，其后 `8f10c1e` / `e9b151f` / `4de70f8` 只改 `docs/`，运行时产物无需按 `fef949e` 重打。工作树与分支已删除；终产物 `0.0.0-0e0392e` 移到主工作树 `apps/desktop/release/` 供人工验收。孤儿目录仅剩宿主锁住的 `default_app.asar` 与父目录（`release/0.0.0-db0dee5`、`release/0.0.0-e2b8247*`、`release/copy-probe`、`node_modules/.pnpm/electron@44.9.0.../dist/resources/default_app.asar`，共约 620 KB），待重启宿主后删除。

### Round 37（2026-10-20，阶段 3 通知唤回修复：构建完成 toast 协议激活）

- **背景**：站长人工验收反馈「构建完成 / 预览已更新，点击回到 Studio。」在通知中心点击后窗口不出现；其余人工项全部通过。根因取证走 electron#49002：Electron `Notification` 在 Windows 通知中心点击不触发 `click`（维护者确认自 Electron 15 起如此，弹出期短暂点击才有效）；本机证据——安装版快捷方式 AUMID `com.psb.studio` 与 ToastActivatorCLSID `{6007CC6E-…}` 均在，HKCU COM LocalServer32（「Electron Notification Activator」）也在且由 Electron 运行时自写（electron-builder 模板只 `SetLnkAUMI`），COM 激活同样到不了运行实例。构建耗时长，用户实际点到的几乎都是通知中心条目。修复与决策见 D-166。
- **修复（`1e6fd85`）**：新增 `apps/desktop/src/toast.ts`（`buildToastXml`：`launch="psb-studio://build-done"` + `activationType="protocol"`，文本转义）；`notifyBuildDone` 在 Windows 传 `toastXml`，点击经 shell 转成第二次启动，由既有单实例锁转发回 `showMainWindow`；壳启动时 `setAsDefaultProtocolClient('psb-studio')` 注册协议，`PSB_DESKTOP_USER_DATA` 隔离模式跳过（不写 HKCU）；macOS 与弹出期点击保留 `click` 回调。D-166 落 §2。
- **测试**：单测 `tests/unit/desktop/toast.test.ts` 2 条（launch / activationType 属性、XML 转义）；壳 e2e 新增「协议激活：第二实例带 `psb-studio://` 参数把收进托盘的窗口唤回」（真实 toast 点击无法自动化，验接收端链路）。门禁（主会话实跑）：`pnpm check` 110 文件 1228 通过 + 1 跳过；`pnpm test:desktop` 7 passed（29.7s，含新增 1 条）。
- **未验证 / 后续**：真实 Windows 通知中心点击唤回需用新产物人工复验——现有 `release/0.0.0-0e0392e` 不含本修复，重打后按 `docs/dev/release-acceptance.md` M-07 复测。
- **复测与拍板（2026-10-20）**：重打产物 `0.0.0-8d38d33`（NSIS 118,943,716 B / portable 118,687,805 B / exe 247,199,744 B，均 `NotSigned`，冒烟 PASS）后站长复测 M-07 **通过**——通知中心点击正常唤回窗口，本通知问题收口。同日拍板：签名暂不办理、以未签名状态分发；自动更新托管渠道定阿里云 OSS（账号与桶未建，暂不启动）；卸载「同时删除用户数据」选项确认要做，排下一片。三项记录落 `ADR-0030` §9 与 `release-acceptance.md` §4。

### Round 38（2026-10-20，skill-cli 编排设计探讨落 ADR）

- **任务**：主会话主持 skill-cli 编排设计八题探讨——高频动作拆分、触发与输入输出、按意图动态编排、Skill 触发与执行双层测试、Skill 与 CLI 结合面、渐进式披露、决策/Skill/CLI/Agent 四层判据、能力边界——由站长逐题拍板，产物是 skill-cli 规划清单（扩充 `skill-commands.md` 的 ADR 输入）。全程约束：冻结契约改必开 ADR；规则只出 `{code,severity,params,target}`；写操作先取 `.lock` 且不自动解锁；项目文件与 Git 是唯一正式历史；skill-cli 零第三方依赖。
- **结论（D-167～D-171）**：① 命令面 5 → 15（8 条结构写、零文本参数 + 2 条读），文字仍走改文件 + `psb check --level save`（D-167 / ADR-0032）；② `init` 默认写 `.agents/` 16 份说明书与 `AGENTS.md` 转发行，`--no-skill` 可关，二次 init 除 `.agents/` 外零字节变化（D-168 / ADR-0033）；③ `session end` 在删锁前兜底提交一笔、无变更不提交，人默认、Agent 经用户明确确认可代收尾（D-169 / ADR-0034，§2.3 于本日修订）；④ 模板是可改的项目文件，升级只覆盖与出厂摘要一致的文件（D-170 / ADR-0035）；⑤ 说明书的出厂载体取「生成成代码」：`scripts/gen-skills.mjs` 产出 `skills.generated.ts`，构建期按 sha256 校验，打包清单不动（D-171 / ADR-0036）。
- **产出**：`.agents/skills/` 16 份（`psb-site` + 15 张任务卡）与 `_shared/version.json`（`858402f`）；ADR-0032～0035（`858402f`）与 ADR-0036；`psb-site` 与 ADR-0034 的收尾口径修订（本回合，未提交）。
- **订正**：新四份 ADR 原自标 D-162～D-165，与 ADR-0031（Wave 9）占用的同号重复，`ARCHITECTURE.md` §2 出现两套同名行；按先到先得改为 D-167～D-170 并调整行序，ADR 标题同步。
- **门禁**：`pnpm docs:check` 8 条全绿；本回合不碰代码，未跑 `pnpm check`。
- **未决**：`skill-commands.md` 正文仍是 5 条命令（ADR 先于正文，契约修订排实现轮）；`gen-skills.mjs` 与 `init` 写 `.agents/` 尚未实现；`check-skill-refs.mjs` 未写；16 份说明书的防混触发验收测试排在 B4。

### Round 39（2026-10-20，skill-cli 命令面与删除语义落 ADR）

- **任务**：无人值守夜间批（分支 `feat/skill-cli-night`，纯文档批次）按 `docs/records/2026-10-20-skill-cli-规划清单.md` 落五件文书；只改文档，不碰代码，不由本批提交（总控脚本统一验收后提交）。
- **结论（D-172～D-176）**：① 命令面 5 → 18：既有 5 条不改 + 13 条新命令（2 读 + 8 结构写 + 2 撤下/取回 + 1 打包）逐条定名定参，参数零文本铁律，参数错 errorKind + 退出码 2、引用断链用既有码 + 退出码 1（D-172 / ADR-0037）；② 删除语义与回收区：项目根 `.trash/`（原相对路径 + 顶层 `manifest.json`）、不进 Git、CLI 永不自动清理、删除提交标题带被删标题（程序读出）、旧链接落点（作品/合集回原归属、页面留「此页已撤下」说明页）、界面必须写明「回收区仅在本机项目文件夹完整时有效」（D-173 / ADR-0038）；③ 交卷清单由提交时对着真实改动算：`session end` 对 `git diff --name-status HEAD` + 未跟踪新文件分类写提交正文，清单不由 AI 提供，无改动不提交（D-174 / ADR-0039）；④ ADR-0032 的 15 条口径被 ADR-0037 承接（D-175）；⑤ 页面撤下保留说明页，与删除语义对齐（D-176 / ADR-0026 追记）。
- **交付**：新增 `docs/adr/0037-command-surface-5-to-18.md`、`0038-delete-semantics-and-trash.md`、`0039-delivery-manifest-from-git.md`；修订 `docs/adr/0032-skill-command-surface.md`（加承接行）、`docs/adr/0026-wave4-studio.md`（§3 追记对齐条 + reason 词表增补 `nav-slot-occupied`）；修订 `docs/specs/skill-commands.md` 五节——§2.1（18 条命令表 + 约定 4「新命令未实现纪律」）、§2.2（回收区例外）、§2.3（自由文本参数 / 批量 / 清空回收区 / export 联网四条新拒绝）、§7（提交表增 13 行）、§9（断言 7），frontmatter 保持 frozen；勘误三处「自称草案」状态句（`skill-commands.md` :22、`checks.md` :17、`testing.md` :320，结论不动）；`docs/ROADMAP.md` §2 / §4 同步。
- **门禁（本批自查实跑）**：改动前后各跑一次 `pnpm docs:check`——改动前基线 8 条全绿；新增 ADR 后规则 4 报索引缺条目，按批次授权 `node scripts/check-agent-docs.mjs --write-index` 重建 `docs/README.md`（107 篇）后复跑 8 条全绿。`pnpm check` 本批未跑（零代码改动，由总控统一实跑作准）。
- **偏差 / 待拍板**：① 导航槽冲突退出码落 2（`precondition` + `nav-slot-occupied`）——任务书原写 1，但冻结退出码表要求退出码 1 必须携带诊断表内 code、既有 46 条无导航槽冲突条目且本批禁止新增 code（ADR-0037 §2.4 注记，待站长复核）；② 重建的 `docs/README.md` 不在批次 add 清单内，但为规则 4 门禁必需，随批暂存；③ §2 决策表既有缺口：D-171（ADR-0036）从未落 §2 行（表尾 D-170 后直接 §3），本批按指示只追加 D-172～D-176、未越权补行；④ 三处冻结契约的后续授权修订点：`.trash/` 收编进 `project-layout.md`、旧地址去向页收编进 `build-output.md` §9、作品/合集 hide 的持久标记字段进 `data-model.md`——均已记入对应 ADR 未决节；⑤ 三处勘误按「只改状态句」执行：`skill-commands.md` 与 `checks.md` 各删去一句已失效的「未冻结」从句，`testing.md` 只换引导句、条件列表保留为达成记录。
- **未决**：「挪到第一张/最后一张」排序命令（`link set --work --position`）、回收区界面文案最终措辞、`testing.md` :275 夹具勘误、`content list` 游标形状、`export` 的 zip 细节——见 ADR-0037 §6 与 `ROADMAP.md` §2 待拍板行。

### Round 40（2026-10-21，拍板执行轮批次 A：说明书版本清单路径统一）

- **任务**：对夜间手记「待拍板」的站长三项决定执行第一项（另两项由同轮后续批次执行）。唯一真源定为 `.agents/_shared/version.json`（仓库与用户项目同口径），删除夜间批次 2 按施工令多写的 `.agents/skills/_shared/version.json`；`gen-skills.mjs` / `skills:check` / `init` 全部对齐唯一路径，开 ADR-0040 收口；`link set --nav` 槽位冲突退出码维持 2 的拍板结论一并落档（不改代码）。
- **结论（D-177）**：版本清单路径唯一，见 §2；ADR-0037 §2.4 的退出码 2 口径经拍板确认不变（落档于 ADR-0040 §1 背景 2）。
- **交付**：新增 `docs/adr/0040-skill-manifest-single-path.md`；`scripts/gen-skills.mjs` 的 `MANIFEST_RELATIVE` 改 `.agents/_shared/version.json`（头部注释同步）；删除 `.agents/skills/_shared/version.json`（含空目录）；`packages/skill-cli/src/commands/init.ts` 的 `writeSkillBundle` 落盘路径与 `tests/unit/skill-cli/init-skills.test.ts` 的断言随唯一口径更新；`packages/skill-cli/src/skills.generated.ts` 经 `node scripts/gen-skills.mjs` 复核逐字节不变（清单内容不随路径变，未列入本批改动）。`docs/specs/project-layout.md` 经查全文不含 `.agents/` 条目、本决策与其无冲突，ADR-0040 §2.4 明确无需修订（`.agents/` 收编进目录树属 ADR-0033 §4 遗留，另批处理）。`docs/ROADMAP.md` §2 同步（D-177、ADR-0040、待拍板行销项）。
- **门禁（本批自查实跑）**：`node scripts/gen-skills.mjs`（未落盘，生成物与清单逐字节不变）→ `node scripts/gen-skills.mjs --check` 与 `pnpm skills:check` 退出 0；`pnpm exec vitest run tests/unit/skill-cli/init-skills.test.ts tests/gates/skills-gate.negative.test.ts` 2 文件 5 用例全绿。`pnpm check` 全量与 `pnpm docs:check` 由总控统一实跑作准。
- **偏差 / 待拍板**：无新增。夜间遗留的 `ARCHITECTURE.md` §8.4「门禁八条 vs 实际 9 条」与 `AGENTS.md` §6 缺 `commands:check` / `test:trigger` 两行不在本批授权（批次任务只点名 §2 与 §13），照旧挂账。

#### Round 40 · 批次 B（同日续，撤下落点页与作品/合集撤下，ADR-0041 / D-178～D-179）

- **任务**：拍板执行轮第 3 项——撤下页在构建产物中保留「此页已撤下」落点页（授权修订 `build-output.md` §9）、作品与合集增加撤下字段（授权修订 `data-model.md`）、Studio 界面删除接回收区（本 ADR 记录决定，实现归批次 C）；内核实现产物链路读撤下状态生成落点页、project-io 把 hide/restore 从页面扩展到作品与合集。
- **结论（D-178 / D-179）**：见 §2。落点页形态为 `kind: 'withdrawn'`（删除页面旧地址 + 撤下作品详情地址共用，`site-runtime` 的 `renderWithdrawn` 零改动复用）；撤下字段镜像页面语义，取材过滤走 D-162 排除口径（静默、不产诊断），目录计数同口径排除。
- **交付**：新增 `docs/adr/0041-withdrawn-landing-and-entity-fields.md`；`build-output.md` §9 增补落点页两触发表、`data-model.md` §5 / §6.1 增字段（两文 frontmatter `updated` 随修订，其余一字未动）；`core-schema` 的 `Work` / `Collection` 增 `withdrawn`、`ComposeInput` 增 `deletedPages`（`DeletedPageLanding` 形状）；`compose` 的取材层过滤撤下作品/合集、撤下作品详情落点、删除页面落点块（`moved-alias` 同址时让位）；`skill-cli` 的 `planLocale` 读 `.trash/manifest.json` 传 `deletedPages`（`build` / `publish` / Studio 进程内 `runBuild` 三条入口同源生效）；`project-io` 撤下状态层扩展 `setWorkWithdrawn` / `setCollectionWithdrawn`；`content work create` 骨架补 `withdrawn: false`（schema 增字段的编译对齐，新建作品不撤下）。
- **测试**：`tests/unit/project-io/withdrawn.test.ts`（新，4 用例：作品/合集翻转、正文与条目字段保留、not-found / unreadable 拒绝）；`compose-site.test.ts` 增 5 用例（撤下作品落点+取材过滤+素材裁剪+取回恢复、撤下合集 follow 过滤+子合集不牵连、目录计数两向、删除页面落点+导航过滤、退化三态、moved-alias 同址优先）；`build.test.ts` 增端到端 1 用例（`movePageToTrash` 真实删除 → `psb build` → `dist` 落点页进 manifest 且 `indexable: false`）；既有 4 处严断言随 schema 增字段对齐（studio collection 三处 + `content work create` 骨架）。
- **门禁（本批自查实跑）**：`pnpm typecheck` 退出 0；`pnpm test` 全量 121 文件 / 1330 通过 + 1 跳过（仓库既有 skip）。`pnpm check` 全量与 `pnpm docs:check` 由总控统一实跑作准。
- **偏差 / 待拍板**：① 删除作品/合集的旧地址落点（ADR-0038 §2.4「回原归属」）未做——「所属合集页 / 父合集页」多页引用时取哪个是产品判断（手记批次 3 卡在哪 1b），ADR-0041 §4 未决；② CLI `content hide` / `restore` 的作品/合集分支仍是显式未实现（命令层不在本批 add 范围，现 comment 引用的 ADR-0037 §8.2 缺口已由 ADR-0041 §2.2 补上）；③ `inputCounts.works` 现计入撤下作品（其落点页仍在产物里，与撤下页面计入 `inputCounts.pages` 同口径）。

#### Round 40 · 批次 C（同日续，Studio 界面删除接回收区与拍板追记，ADR-0041 §2.3 / D-180）

- **任务**：拍板执行轮第 3 项的界面半边（批次 B 只记录决定）——Studio 删除端点改调 `project-io` 回收区写路径、删除确认文案按 ADR-0038 §2.5 写明回收区仅在本机有效；端点级测试覆盖「删除进回收区、原位置消失、牵连清单返回、取回后恢复」；把手记草稿并入夜间手记追记节；§2 落 D-180、本小节。
- **结论（D-180）**：见 §2。`deleteWork` / `deleteCollection`（`apps/studio/src/server/content.ts`）在原 `withWriteLock` 锁内改调 `moveWorkToTrash` / `moveCollectionToTrash`——锁语义不变，写路径自身不查锁；成功载荷扩为 `{ id, trashPath, detached }`；失败映射：`referenced-by-page` → `precondition` / `referenced` + `paths`（引用页面文件，与既有 UI 契约同形）、`has-children` → `children`、`not-found` 照旧、`unreadable` 与 manifest 损坏抛出 → `env` / `io-error`；零新增诊断 code。
- **交付**：`apps/studio` 服务端 `content.ts` 重写两个 delete；`routes.ts` 未动（路由表无新行）；界面两处两段式确认文案（`messages.ts` 中英：组照解散与合集删除的 confirm 句）按硬要求改写；合集删除的失败分支新增「被页面 follow 引用」处理（`CollectionsView` / `CollectionsPage`：`paths` → `deleteBlockedReferenced` + 引用文件回显——这是接写路径带来的收紧，此前硬删不查 follow）；`client.ts` 两条 delete 注释随新语义更新；夜间手记追记节并删除草稿 `_decision-notes-scratch.md`。
- **测试**：`content-write.test.ts` 删除面重写（移入回收区、回收区文件字节原样、manifest 全字段记账、返回 `trashPath`/`detached`、从所属合集删除时索引同步摘除、人工取回后照常可读、被拦不进回收区）；`collection-write.test.ts`（follow 引用的合集被拒、无引用合集删除的快照/manifest/作品原样、canonicalJson 断言改「键升序 + 五契约字段在场」——回收区写路径按原条目重写不改未知字段，夹具旧条目本无 `withdrawn`，逐键清单断言随实现口径更新）；`collections-page.test.tsx` 增 referenced 失败分支断言。全套 `pnpm test` 121 文件 / 1333 通过 + 1 跳过（仓库既有）。
- **门禁（本批自查实跑）**：`pnpm typecheck` 退出 0；受影响 5 个测试文件 68 用例全绿；改动 8 文件 eslint 0 error、prettier 全过。`pnpm check` 全量与 `pnpm docs:check` 由总控统一实跑作准。
- **偏差 / 待拍板**：① Studio 没有页面删除端点（`studio-http.md` §3 路由表本就无此行，界面也无入口）——本批任务书「作品/合集/页面删除进 `.trash/`」中页面一项无从落地：开新路由须先改 `studio-http.md`（§5：新增路由必须先改本文），该文件不在本批 add 清单；`movePageToTrash` 写路径已就绪，待下一批授权后接线。② 成功载荷 `{ id }` → `{ id, trashPath, detached }` 是对 `studio-http.md` §3 两行载荷的加字段扩充（向后兼容），该文件同不在本批 add 清单，需文书批把两行载荷与 D-180 口径收编。

#### Round 40 · 批次 D（修复收口轮，补授 project-layout.md 的 .trash/ 目录定义，ADR-0042 / D-181）

- **任务**：修复收口轮的授权链缺口——昨夜提交 `d71a725` 给冻结契约 `docs/specs/project-layout.md` 加了两行 `.trash/` 定义（§2 目录树行、职责表行），ADR-0038 §3-1 原文明言该批未授权修订此文件、后续 ADR 未补授；站长施工令 §3 批次 3 明文要求「docs/specs/project-layout.md 补 .trash/ 目录定义」。开 ADR-0042 把站长层面的授权补录成 ADR 形式；§2 落 D-181、本小节。
- **结论（D-181）**：见 §2。ADR-0042 记载：原结论（ADR-0038 §3-1 将 `project-layout.md` 的 `.trash/` 收编列为「后续授权点」，ADR-0041 只补授了 `build-output.md` §9 半边）；新结论（施工令 §3 批次 3 的明文要求视为站长授权，正式补授 `d71a725` 已落盘的第 52 行与第 70 行，此后该文件以含 `.trash/` 的版本为准）；为什么（授权链自洽：夜间施工令即站长指令，缺的只是 ADR 形式）；影响下游（无代码影响，`project-layout.md` 无需进一步修订）。
- **交付**：`docs/adr/0042-project-layout-trash-backfill.md`（新增）；`docs/ROADMAP.md` §2 决策行（D-001～D-181、ADR-0001～0042）与「最近落地」行同步；`docs/README.md` ADR 索引收编 0042；夜间手记追记节补批次台账条目。
- **门禁（本批自查实跑）**：`pnpm docs:check` 实跑全绿（9 条规则全过；首跑曾因 README 索引行多写描述后缀被规则 4 拦下，修正后复跑通过）；全量 `pnpm check` 与其余门禁由总控统一实跑作准。

### Round 41（2026-10-21，第二批拍板：三项开工决定落档与 ADR-0043 契约先行）

- **任务**：站长对遗留三项做出第二批决定（2026-10-21，不得翻案），并要求全部明确写入项目文档（不依赖对话上下文可照做）——①**暂不合流**：`feat/skill-cli-night` 继续留在本地，不合并回 `main`；②⑤⑥ 本轮开做：删除作品/合集旧地址落点按 ADR-0038 §2.4 既有口径写死、CLI `content hide`/`restore` 作品/合集分支接线（字段授权 ADR-0041 §2.2 已就位）；③⑦ 授权修订 `docs/architecture/studio-http.md` 并补 Studio「删除页面」入口：先开 ADR-0043 承载授权与路由形状，再按该文件 §5 规则「先改本文再写实现」，实现归本轮后续批。本批（落档批）承担文书：ADR-0043、studio-http.md §3 增行、ROADMAP ⑤⑥⑦ 改写为自包含执行条目、§2 落 D-182 与本小节。
- **结论（D-182）**：见 §2。`POST /api/content/page/:id/delete`：请求 `{ confirm: true }`、取 `.lock`；删除进回收区（`movePageToTrash`——导航条目同步移除记牵连清单、`project.addresses` 保留、无「被引用先拒绝」前置，catalog 失效目标交既有检查）；成功载荷 `{ id, trashPath, detached }`；失败复用既有 precondition 信封（找不到 `not-found`，盘面 / `project.json` / 回收区清单损坏 `env` / `io-error`），零新增诊断 code；界面入口与两段式确认文案写明 ADR-0038 §2.5 硬要求原句。
- **交付**：新增 `docs/adr/0043-studio-page-delete-route.md`；`docs/architecture/studio-http.md` §3 增页面删除路由行（其余未动；§5 为约定本身、无修订记录规则，无追加）；`docs/ROADMAP.md` §2（Round 41 句、决策行 D-182 / ADR-0043、待拍板行⑤⑥⑦改写为已决执行项＋暂不合流）与 §4（「2026-10-21 第二批拍板执行项」四条自包含条目：暂不合流、⑤落点、⑥CLI 接线、⑦页面删除路由的 a–d 具体缺口）；`docs/README.md` ADR 索引收编 0043；`docs/records/2026-10-21-skill-cli-夜间工作手记.md` 追记节补「2026-10-21 第二批拍板」小节。本批零代码改动。
- **门禁（本批自查实跑）**：`pnpm docs:check` 实跑全绿（9 条规则全过，新 ADR 已进索引）；全量 `pnpm check` 由总控统一实跑作准。
- **偏差 / 待拍板**：① 既有两条 delete 行（work / collection）的成功载荷在 `studio-http.md` §3 仍写 `{ id }`，D-180 实现已扩为 `{ id, trashPath, detached }`——本批授权范围只有增路由行（「其余不动」），两行收编归 ⑦ 的实现批（`ROADMAP.md` §4 执行条目 d 已写明）；② 首页（`kind:'home'`）删除是否在路由层拒绝属产品判断，写路径层未拦，ADR-0043 §4 按最小改动记未决（实现批不特判，交既有检查报告；要拦则一行改动待拍板）。

### Round 42（2026-10-21，第三批拍板：首页禁止删除与删除载荷契约收编）

- **任务**：站长对上文两处遗留做出第三批决定（2026-10-21，不得翻案）——①**暂不合流（延续）**：`feat/skill-cli-night` 继续留在本地，不合并回 `main`；②**既有两条 delete 行载荷收编**：`studio-http.md` §3 第 44/47 行从 `{ id }` 收编为 `{ id, trashPath, detached }`（与 D-180 实现一致，Round 41 偏差①销项）；③**首页（`kind:'home'`）禁止删除**：路由层拒绝 + 界面拦截双层（Round 41 偏差②销项）。本批（第三轮批次A，纯文档）承担契约与落档：ADR-0044、`studio-http.md` 三处修订、§2 落 D-183 与本小节，实现归本轮批次B。
- **结论（D-183）**：见 §2。载荷收编为纯契约描述对齐（实现与既有端点级测试零改动）；首页禁止删除——路由层复用既有 precondition 信封形状（业务失败 HTTP 200 + `{ ok: false, errorKind: 'precondition', precondition: { reason: 'home-protected', path } }`），reason 沿用 kebab 风格机器 token、新 token `home-protected` 由 ADR-0044 §2.2 登记，界面首页行不提供删除入口（隐藏或置灰，实现批取其一）并保留兜底拦截；零新增诊断 code。
- **交付**：新增 `docs/adr/0044-home-delete-guard-and-payload-contract.md`；`docs/architecture/studio-http.md` §3 三处（:44 / :47 载荷收编、页面删除行补首页拒绝语义；其余未动）；`docs/ROADMAP.md` §2（Round 42 句、决策行 D-001～D-183 / ADR-0001～ADR-0044、待拍板行第三批拍板与 ⑦ 收编销项）与 §4（「2026-10-21 第三批拍板执行项」三条自包含条目）；`docs/README.md` ADR 索引收编 0044；`docs/records/2026-10-21-skill-cli-夜间工作手记.md` 追记节补「2026-10-21 第三批拍板」小节。本批零代码改动。
- **门禁（本批自查实跑）**：`pnpm docs:check` 实跑全绿（9 条规则全过，新 ADR 已进索引）；全量 `pnpm check` 由总控统一实跑作准。
- **偏差 / 待拍板**：① ADR-0026 §3 的 reason 词表原文要求「新增 token 必须先进本表再实现」，本批硬边界禁改既有 ADR 正文，`home-protected` 的登记暂落在 ADR-0044 §2.2——词表回填一行表格行归后续有授权的批次；② 界面「隐藏 vs 置灰」由实现批取其一（拍板已授权二选一）；③ Round 40 追记的 publish 用例 5s 级偶发超时三候选方案仍待站长拍板（与本批无关，照旧挂账）。

### Round 43（2026-10-21，第四批拍板：ADR-0045 补授 checks.md 状态句勘误）

- **任务**：站长对 2026-10-21 红线复核的可疑记录做出第四批决定（2026-10-21，不得翻案）——其一，开 ADR-0045 补授 `checks.md` 第 17 行「自称草案」状态句勘误（该勘误由昨夜施工令批次 1 明文要求并已随提交 `d0cefec` 落盘，但无专属 ADR，与 ADR-0042 补授 project-layout.md 完全同型）；其二，`tests/unit/studio/server/collection-write.test.ts` 第 274-278 行被放宽的合集读回键集断言收紧为「恰为新 6 字段全集」的精确断言（含 `withdrawn`，归本轮批次B）；其三，暂不合流延续。本批（第四轮批次A，纯文档）承担文书：ADR-0045、§2 落 D-184 与本小节。
- **结论（D-184）**：见 §2。原结论（红线 1 要求冻结文档改动须开 ADR；勘误已落盘但无专属 ADR，仅夜间手记 :23 与 Round 39 偏差⑤背书，红线复核记可疑）；新结论（站长拍板开本文补授，勘误自此有 ADR 背书，`checks.md` 以含状态句的版本为准）；为什么（同 ADR-0042：授权在站长层存在，缺 ADR 形式）；影响下游（无代码影响；此后冻结文档改动一律先 ADR 后改）。
- **对照（避免后续复核重复报）**：`skill-commands.md:22` 同句勘误已由 ADR-0037 背书（该文件正文修订整体列为 ADR-0037 落地项）；`testing.md:320` 同句勘误经本批核对，`docs/dev/testing.md` frontmatter 为 `status: frozen`（非活文档），是同一提交 `d0cefec` 里的同型缺口——不在本条拍板点名范围，本批不扩范围，登记于 ADR-0045 §4 未决与 `ROADMAP.md` §2，待站长另行补授或明示豁免；在此之前「授权链闭环」仅对 `checks.md:17` 与 `skill-commands.md:22` 两处成立。
- **交付**：`docs/adr/0045-checks-status-sentence-erratum-backfill.md`（新增）；`docs/ROADMAP.md` §2（Round 43 句、决策行 D-001～D-184 / ADR-0001～ADR-0045、待拍板行第四批拍板）与 §4（「2026-10-21 第四批拍板执行项」三条自包含条目）；`docs/README.md` ADR 索引收编 0045；`docs/records/2026-10-21-skill-cli-夜间工作手记.md` 追记节补「2026-10-21 第四批拍板」小节。本批零代码改动，`checks.md` 本身一字未动。
- **偏差 / 待拍板**：① `testing.md:320` 同型缺口（见对照）——站长拍板的「彻底闭环」表述基于 testing.md 属活文档的前提，与仓库事实不符，本批如实登记不扩范围；② 断言收紧归本轮批次B，不在本小节记录。

#### Round 43 · 补批（授权链终验：补授 testing.md 状态句勘误，ADR-0046 / D-185）

- **任务**：站长对上文偏差①（ADR-0045 §4 未决：`testing.md:320` 同句勘误缺专属 ADR）做出决定（2026-10-21，不得翻案）——拍板「授权链彻底闭环」，开 ADR-0046 补授该勘误；暂不合流延续。本批纯文档：ADR-0046、§2 落 D-185 与本小节。
- **结论（D-185）**：见 §2。原结论（`docs/dev/testing.md` frontmatter 第 4 行 `status: frozen` 为冻结文档；其 §12 引导句 :320 的「自称草案」勘误由站长施工令批次 1 明文列出并已随 `d0cefec` 落盘，因当时误认活文档而未开 ADR，ADR-0045 §2.1 对照 3 与 §4 登记未决）；新结论（本批补授，`testing.md:320` 自此有 ADR 背书，ADR-0045 §4 未决就此关闭，`testing.md` 正文一字不动）；为什么（同 ADR-0042 / 0045：授权在站长层一直存在，缺的只是 ADR 形式这一环）；影响下游（无代码影响；至此冻结文档改动逐文件有 ADR 背书——`skill-commands.md` ← ADR-0037、`data-model.md` 与 `build-output.md` ← ADR-0041、`project-layout.md` ← ADR-0042、`checks.md` ← ADR-0045、`testing.md` ← ADR-0046）。
- **交付**：`docs/adr/0046-testing-status-sentence-erratum-backfill.md`（新增）；`docs/ARCHITECTURE.md` §2 落 D-185 与本小节；`docs/ROADMAP.md` §2（决策行 D-001～D-185 / ADR-0001～ADR-0046、最近落地行）与 §4（「2026-10-21 第五批拍板执行项」自包含条目）；`docs/README.md` ADR 索引收编 0046；`docs/records/2026-10-21-skill-cli-夜间工作手记.md` 追记节补「ADR-0046 补授（授权链终验）」小段。本批零代码改动，冻结文档（含 `testing.md`）一字未动，ADR-0045 正文未改（其 §4「未决」表述原样保留，由 ADR-0046 承接）。

### Round 44（2026-10-21，feat/skill-cli-night 汇流回 `main`）

- **任务**：站长拍板合流——把夜间六批施工与四轮拍板执行所在的分支 `feat/skill-cli-night`（顶端 `b9d7192`，20 个提交，起点即当时 `main` 顶点 `e371538`）按 `docs/dev/parallel-worktrees.md` §5 汇流检查单并回 `main`；第二～五批拍板的「暂不合流」就此解除。
- **执行**：预检（工作区干净、`main` 顶点 `e371538` 为分支直接祖先、无远端）；合并前在分支树实跑 `pnpm check` 全绿（121 文件 1353 通过 + 1 既有跳过）；`git merge --no-ff feat/skill-cli-night`（提交信息「merge: feat/skill-cli-night — skill-cli 命令面、删除可恢复、说明书出厂与四轮拍板执行」）零冲突完成，合并提交 `b1a6134`（89 文件，+10807/−189）；合并后依次实跑 `pnpm install --frozen-lockfile`（退出 0）→ `pnpm check`（121 文件 1353 通过 + 1 既有跳过，退出 0）→ `pnpm docs:check`（9 条规则全过，退出 0），三条全绿，汇流完成。
- **逐树手记**：`docs/records/2026-10-21-skill-cli-夜间工作手记.md` 已通读；各批「待拍板」已经四轮拍板全部落档（ADR-0037～0046、D-172～D-185），无需新增裁定；仍开放的零星项（publish 用例 5s 级偶发超时的三个候选方案、ADR-0026 §3 `home-protected` 词表回填挂账、页面删除确认文案的 catalog 提示等）均已登记在 `ROADMAP.md` §2 待拍板行，不因汇流变化。
- **分支处置**：确认并入后删除分支 `feat/skill-cli-night`（`git branch -d`；删前 `git branch --no-merged HEAD` 因他树在途分支 `docs/visual-planning` 非空，该分支不属本轮汇流范围、未动；本分支无独立工作树目录，检出于主仓目录，无可删树）。
- **交付**：合并提交 `b1a6134`；本小节、`ROADMAP.md` §2（Round 44 句、待拍板行合流拍板、最近落地行）与 §4（四条「暂不合流」销项注记）；`docs/records/2026-10-21-skill-cli-汇流.md` 新增；`docs/README.md` 索引收编该记录。不新增 D 编号、不改冻结文档、不 push（仓库无远端）。

### Round 45（2026-10-21，B1 视觉还原前置：视觉回归 ADR 与只读图片通道）

- **任务**：站长确认 B1 视觉还原的开工顺序（写任务书 → 主会话落两个前置 → 开 B1 工作树）。本批承担前置 P1：修订冻结的 `testing.md` TS-Q03，建立 Studio 视觉回归层规则；前置 P2（只读取图通道）随本批同树落地。
- **结论（D-186）**：见 §2。`testing.md` 从「首版不做视觉回归」改为「Studio 工作台自 B1 起引入独立视觉回归层」——Playwright 固定视口基线、Windows 生成与比对、独立命令 `pnpm test:visual`、不进 `pnpm check`、CI `windows-latest` 独立 job 先非阻塞；基线是验收资产、不能替代语义断言。修订落在 §2 原则 4、新增 §4.7、§13 TS-Q03 与 frontmatter `updated`，授权载体为 ADR-0047。
- **P2（只读图片通道）**：`studio-http.md` §3 增 `GET /api/asset/:id/image?width=480|960|1440|2160`（按 assets.json 的 id 找 sha，读 `assets/public/<sha>/<w>.webp`，缺档取不大于请求宽度的最大档、再缺回原件；`Cache-Control: private, max-age=86400, immutable` + `ETag`）与 `GET /api/import/thumb/:sha`（只认本次扫描会话的 64 位 sha，`renderVariants` 单档 128px/WebP 到系统临时目录、读入内存后删除，LRU 上限 256）；两条都走现有 token/Origin 门，不接受任意路径，不新增项目目录。界面侧新增 `images.ts`（带令牌取二进制 → object URL，按 id+width / sha 缓存，引用计数归零时释放）。
- **交付**：`docs/adr/0047-studio-visual-regression-layer.md`（新增）；`docs/dev/testing.md`（§2 / §4.7 / §13 / frontmatter）；`docs/dev/visual-restoration-plan.md` §7.0 P1 状态；`docs/dev/visual-wave1-brief.md`（新增）；`docs/architecture/studio-http.md` §3；`apps/studio/src/server/media.ts` 与路由/装配；`apps/studio/src/ui/data/client.ts` / `mock.ts` / 新增 `images.ts`；`tests/unit/studio/server/media.test.ts`、`tests/unit/studio/ui/images.test.ts`；`docs/ROADMAP.md` §2 / §4 与本小节；`docs/README.md` 索引。
- **偏差 / 未验证**：视觉回归的实际截图能力、`playwright.visual.config.ts`、S0 的 4 张壳层基线与 CI `visual` job 归 B1 S0——本批只落规则与前置代码，不声称「视觉回归已验收」；`pnpm test:visual` 在 S0 之前不存在。

### Round 46（2026-10-22，B1 Studio 视觉还原：工作树交付，待汇流）

- **任务**：按 `docs/dev/visual-wave1-brief.md` 在单工作树 `E:\project\code\Photography\studio-visual-A`（分支 `feat/b1-visual`，基线 `main@0d38272`）执行 B1 S0～S6：对照原型 v06 黑金方向还原 8 条路由，建立视觉回归层，收口内联样式；不 push、不 merge、不动 `main`。
- **结果**：八笔提交——S0 `74f62b3`（主题层 / 壳层 / 诊断抽屉 / 视觉配置与 4 张基线 / Windows 非阻塞 CI job）、S1 `5031081`（P0 组件与既有组件改造）、S2 `1577d1d`（图片消费与总览 / 导入 / 素材库）、S3 `4021724`（作品 / 组照 / 合集编辑器）、S4 `c190e7b` + S4-D `fc05f12`（页面列表 / 三栏搭建器 / 设置换版与基线）、S5 `7bc0fe4`（预览与发布五态）、S6（`Toast` / 跳到主内容 / 错误与保存中基线 / 样式收尾 / 文档）。`@psb/ui-kit` 扩到 29 个组件（另导出 2 个辅助函数）；视觉基线 33 张，覆盖 8 路由 × 1366×900、1600 / 1120 / 900×600 与空 / 错误 / 保存中 / 发布阻断 / 发布成功；独立 `pnpm test:visual` 不进 `pnpm check`（ADR-0047）；内联 `style={{` 从 81 个对象降到 1 个运行时对象（`packages/ui-kit/src/components/split-pane.tsx:21`），`apps/studio/src/ui/app/styles.ts` 删除。
- **门禁**：本树实跑 `pnpm check` 131 文件 1483 通过 + 1 跳过、`pnpm fixtures:verify` 8 通过 + 1 跳过、`pnpm test:e2e` 17 passed（15.7s）、`pnpm test:visual` 35 passed（39.6s）；e2e 端口 4319 / 4320、视觉端口 4321 / 4322，开发端口 4317 未触碰，视觉配置 `reuseExistingServer: false`。
- **偏差 / 未验证**：33 张基线只经执行者目检，站长 / 设计评审未开始，B1 视觉验收不算完成；Windows 视觉 CI job 从未在真实 runner 执行（无远端、未 push）；Electron 壳内界面与跨浏览器未验证；四项契约缺口按「不夹带」留档——页面创建无接口（`PagesPage.tsx:20`）、换版 `layouts` 无法预检（`template-swap-model.ts:5`）、作品投影无 `updatedAt`（`types.ts:120`）、素材删除入口缺失（`visual-wave1-brief.md:117` 的要求只有只读半边）。不新增 D 编号、不改冻结契约、不新增诊断 code、不改发布 / 检查 / 构建内核语义。
- **交付**：`docs/records/2026-10-22-b1-report.md`、`docs/records/2026-10-22-b1-工作树手记.md`（新增）；`docs/dev/visual-restoration-plan.md` §9；本小节；`docs/ROADMAP.md` §2 / §4.4；`docs/README.md` 索引。汇流由主会话按 `docs/dev/parallel-worktrees.md` §5 复跑门禁并组织基线评审后决定。

### Round 47（2026-10-22，B1 汇流验收）

- **任务**：主会话验收 `feat/b1-visual`（工作树 `studio-visual-A`，基线 `main@0d38272`，分支 HEAD `be7621d`）并本地汇流：预检、越界审计、工作树与合并后各复跑五条门禁、基线抽查、收尾文档；不 push、不改冻结契约、不新增 D 编号。
- **结果**：`git merge --no-ff feat/b1-visual` 零冲突，合并提交 `d540f3d`；8 笔提交、136 文件 +15,228/−3,050。越界审计：冻结契约零改动；`package.json` 仅新增 `test:visual`，锁文件未变；内联 `style={{` 仅 1 个运行时对象；`styles.ts` 已删；33 张基线。工作树终态与合并后主仓均全绿：`pnpm check` 131 文件 1483 通过 + 1 跳过、`fixtures:verify` 8 通过 + 1 跳过、`test:e2e` 17 passed（16.8s / 15.3s）、`test:visual` 35 passed（35.4s / 36.0s）、`docs:check` 9 条。
- **偏差 / 未验证**：33 张基线仍待站长 / 设计评审，B1 视觉验收按产品口径未完成；Windows 视觉 CI job 未在真实 runner 执行；Electron 壳内与跨浏览器未验证；四项契约缺口（页面创建、换版 `layouts` 预检、作品 `updatedAt`、素材删除）保持原状。首轮并行门禁出现 5s 超时，经主仓同批失败、单文件通过、默认并发复跑全绿，判定为机器负载抖动，非代码回归。
- **交付**：`docs/records/2026-10-22-b1-汇流.md`（新增）；`docs/ROADMAP.md` §2 / §4.4；本小节；`docs/README.md` 索引。工作树暂保留，待站长确认可清理后再移除。

### Round 48（2026-10-24，B2 站点模板内容：工作树交付，待汇流）

- **任务**：按 `docs/dev/b2-templates-brief.md` 在单工作树 `E:\project\code\Photography\templates-b2`（分支 `feat/b2-templates`，基线 `main` 含 `82bb75a`）执行 B2 S0～S6：把 `apps/site-runtime/templates/editorial-black` 从验证夹具重建为产品级黑金预设，建立公开站视觉基线（B8），实测换版式链路（C1），竞品深挖落档（C2）；不 push、不 merge、不碰 `packages/templates` / `packages/site-runtime` / `packages/compose` / `packages/ui-tokens` / `apps/studio` / `apps/desktop` / `full-frame` 与冻结契约、不新增插槽或版式键、不新增依赖与诊断 code。
- **结果**：七笔施工提交——S0 `581b502`（公开站基线工具链：`tests/visual/prepare-site.mjs` / `serve-site.mjs` / 端口 4326 的第三个 webServer 与 `site` 项目、五版式重建前参考图 5 张）＋硬化 `b85a3e3`（EADDRINUSE 明确报错、就绪超时 240s）；S1 `d38d2ba`（`base.css` 结构层 + `editorial-black.css` 黑金主题层，`template.json` 2.0.0，`slots`/`layouts`/`tokens.allowed` 逐字未动；`tokens.defaults` 扩到全部 23 个 allowed 令牌——自述经升级裁决 2026-10-23 放行（仓内无独立记录，汇流前需主会话追认，见手记 §4.13），公开站令牌唯一通道是 defaults → `:root` 注入）；S2 `796df38`（page.body 三类模块、hero、空态、叙事页排版与计数位证据）；S3 `7b70bcc`（gallery masonry 网格 = CSS multi-column，3/2/1 列随 767/480 断点递减；aside 双布局；gallery 空态；justified 判定 CSS 契约内做不到，四条障碍落档）；S4 `daea542`（`detail.meta` 参数带成品、撤下样本与 detail 四基线、实测发现 G-9）；S5 `02c62be`（full-frame ↔ editorial-black 换版实测四条 + e2e 新增 `template-swap.spec.ts` 2 条）。S6 收口（基线全量复核：13 张 `site-*` ↔ 用例 ↔ dist 页面三方一一对应、hreflang 41 条 HTML 链接 0 断链——manifest 45 条中 4 条属两份撤下 detail 页不渲染；`docs/ROADMAP.md` §2/§4 与本小节；报告与手记）为文档批提交 `3cba202`；收口后五笔：`292201c`（review 修复：hreflang 计数更正 45→41、S6 状态对账、S1 升级裁决追认登记入手记 §4.13）、`86767f0`（S2 复验门禁修复：`content-commands` 三处与 `release-manifest` 一处用例级超时 15s→30s，断言原样；改动面偏差待追认，手记 §4.14）、`7b9e2db`（S5 复验 e2e 修复：换版用例等模板清单双拉取落地再交互，修并发下 180s 超时，只改 `tests/e2e/studio-smoke.spec.ts`）、`c870636`（S6 复验对账：基线重跑复核与收口后三笔入档）、本笔（review 修复七条：470 行误引更正、ROADMAP 改动面补 `tests/unit/**`、提交计数更正、偏差追认口径补齐等）。分支 S0 起共 13 笔提交（`git rev-list --count 82bb75a..HEAD` = 17，减 4 笔早于 S0 的任务书/环境铺垫）。
- **门禁**：每片由外部脚本代跑回传全绿（S5 终态 `pnpm run check` / `test:visual` / `fixtures:verify` / `test:e2e` 均 0 失败；S6 收口终态五条回传全绿：check:0 / test:visual:0 / docs:check:0 / fixtures:verify:0 / test:e2e:0，记录于 `3cba202` 正文）；树内实跑数字见各提交正文与 `docs/records/2026-10-23-b2-report.md` §2（S5：`node tests/.tmp/s5-swap.mjs` 终轮 0 失败、`template-swap.spec.ts` 2 passed / 8.4s）；收口后两轮复验回传全绿——`86767f0` 轮 `pnpm run check` EXIT=0（vitest 131 文件 1488 通过）+ test:visual:0，`7b9e2db` 轮 `pnpm run test:e2e` 19 passed（21.5s）+ check:0 / test:visual:0 / fixtures:verify:0 / test:e2e:0；复验会话另实跑 `template-swap.spec.ts` 2 passed（8.9s）。
- **偏差 / 未验证**：数据面缺口 G-1～G-9 落档（`docs/records/2026-10-23-b2-竞品深挖.md` §2.5/§四/§五、`docs/records/2026-10-23-b2-工作树手记.md` §4），其中 G-1（作品详情页 `moduleData` 恒空 → `detail.gallery` 恒不渲染）、G-8（详情页无标题块）、G-9（`prevManifest` 接线缺失 → 改地址后旧地址 404）的修补都属 `compose` / `site-runtime` / `skill-cli` 包源码改动，超出 B2 改动面未做；撤下页与旧地址页不走模板是契约行为（build-output.md §9 / ADR-0017），模板侧工作量为零；灯箱 CSS-only 结论「机制可行、体验不合格，不做」；13 张 site 基线与重建后页面**待站长评审**；Windows 视觉 CI 未在真实 runner 执行；390 档仅四页、767/1120 未扩充（任务书 §6 开放项）。工作区另有接手前已存在的 4 个 Windows 测试基建改动（rm 重试 / 单测超时 30s），不属 B2 改动面、未提交，处置待主会话（手记 §3）；S1 两处偏差（`tokens.defaults` 扩充 + `render-page.test.ts` 断言同步）的放行依据无仓内独立记录，汇流前需主会话追认（手记 §4.13）。
- **交付**：重建后的 `apps/site-runtime/templates/editorial-black/**`（`template.json` 2.0.0 + `styles/base.css` 437 行 + `styles/editorial-black.css` 108 行）；`tests/visual/**` 公开站项目与 13 张 `site-*` 基线；`tests/e2e/template-swap.spec.ts` + `prepare-swap-site.mjs`；`docs/records/2026-10-23-b2-before/`（5 张）；`docs/records/2026-10-23-b2-竞品深挖.md`（S0～S5 追记）、`docs/records/2026-10-23-b2-report.md`、`docs/records/2026-10-23-b2-工作树手记.md`（新增）；`docs/ROADMAP.md` §2/§4 与本小节；`docs/README.md` 索引。不新增依赖、不改冻结契约、不新增诊断 code、不新增 D 编号。

### Round 48 · R1 追记（2026-10-24，站长四项拍板与 G-9 修复，待汇流）

- **任务**：站长 2026-10-24 对 B2 工作树四项待办拍板：① 追认 S1 升级裁决（`tokens.defaults` 扩 23 令牌 + `tests/unit/site-runtime/render-page.test.ts:88-97` 断言同步，手记 §4.13 销项）；② 追认 S3 定稿（gallery masonry、灯箱 CSS-only 不做，手记 §4.11 销项）；③ G-9（`prevManifest` 接线缺失）开 ADR 修复——原结论 / 新结论 / 为什么变 / 影响下游见 **ADR-0048 与 D-187**（`docs/adr/0048-prevmanifest-wiring-moved-alias.md`；契约语义零改动，记录的是实现层接线决定：`planLocale` 读上一版 `dist/<locale>/site-manifest.json` 传 `composeSite`，preview 与正式各自分系，缺失/损坏退化不传）；④ 工作树接手前的 4 个 Windows 测试基建改动拍板「保留并归属提交」（手记 §3 销项）。
- **结果**：两笔提交——遗留四文件归属一笔（`tests/fixtures/verify-broken.test.ts` / `verify-typical.test.ts` / `tests/unit/skill-cli/helpers.ts` 的 `rm` 重试与 `vitest.config.ts` 超时 30s）；ADR-0048 + D-187 + 修复（`build-shared.ts` 的 `readPrevManifest` + `planLocale` 传参、`build.ts`/`publish.ts` 传 `prevLocaleDir`）+ `tests/unit/skill-cli/build.test.ts` 四条新用例 + 文档对账（报告 §5 第 2 条改判 PASS、手记 §3/§4.1/§4.11/§4.13 更新、竞品手记 §4.5/§5.1 追记、ROADMAP 决策行）。S5 换版式实测第 2 条在 `tests/.tmp/r1-alias.mjs` 副本实跑改判 PASS：改 `studio` → `studio-log` 两趟构建后旧地址 `GET /zh-CN/studio/index.html` → 200、manifest 恰 1 条 `moved-alias`、页面 noindex + `tpl-title`/`tpl-lede` 钩子 + 去向链接指新地址、head 零 `<style>`（不走模板 CSS 仍为 ADR-0017 契约行为）。
- **门禁**：树内实跑 `pnpm exec vitest run tests/unit/skill-cli/build.test.ts` → 17 passed（13 既有 + 4 新增）；五条门禁由外部脚本代跑**回传全绿**（check:0 / test:visual:0 / docs:check:0 / fixtures:verify:0 / test:e2e:0）。
- **偏差**：本批新增 D-187 / ADR-0048 与 `skill-cli` 三文件改动，均为站长 2026-10-24 拍板的授权例外（Round 48 正文「不新增 D 编号」仅指 S0～S6 模板施工批）；对账 G-9 自缺口清单移除，G-1 / G-8 仍开放。

### Round 48 · 二期追记（2026-10-24，T1/T2/F1 与 S6 收口重跑，待汇流）

- **任务**：站长 2026-10-24 二期新指令（「基于当前已有的变换一些样式」，覆盖任务书 §1.4「不加第二套预设」旧拍板）后的三片 + 收口片：T1 第二套预设 editorial-ivory「编辑纸白」（`c125053`）、T2 第三套预设 editorial-mono「编辑银盐」（`50cd5b9`，方向依竞品手记证据线在 sepia/mono 间择 mono）+ e2e 换版扩两档锚点互斥（`template-swap.spec.ts` 第 3 条，构建档位 2→4）、F1 纯文档收口（`1840793`）；及 F1 入档后四笔 `docs/records` 复验片（`1113292` F1 review 修复、`6cef68c` S0 手记数据面节改写、`a9e0f9c`/`82ce7c4` S3/S4 追记恢复）与同日 S6 收口重跑。
- **结果**：`apps/site-runtime/templates/editorial-{ivory,mono}/`（各 v2.0.0，`slots`/`layouts`/`tokens.allowed` 与 editorial-black 逐字一致——F1 node 深比对各三项全 `true`；差异全在 `tokens.defaults` 与两份主题层 CSS，CSS 红线同 black：零颜色字面量/零裸 px 字号间距/零 `!important`/零 `<script>`，断点只用白名单）；视觉工具链按预设参数化（`tests/visual/site-presets.ts` 单一真相 → 每预设一组 webServer + Playwright 项目，black 4326 / ivory 4327 / mono 4328）；公开站基线 46→56 张 PNG（`site-*` 13→23：black 13 + ivory 5 + mono 5；附加态基线仍只由 black 出图）。`6cef68c` 改写竞品手记数据面盘点节时把 §三/§四/§五 三节定稿追记一并脱落，S3/S4 复验片与 S6 收口重跑已按「原文恢复 + 恢复说明」口径全部接回（§五 于收口重跑自 `1113292` 版恢复）；报告 §1 提交台账补齐至 S0 起 23 笔（`git rev-list --count 82bb75a..HEAD` = 27，减 4 笔早于 S0 的铺垫；该批随 `ff4f0bc` 入档，ff4f0bc 后 rev-list = 28、S0 起 24 笔）。收口重跑会话复验（HEAD `82ce7c4`，第一手实跑）：`tests/.tmp/s5-swap.mjs` 0 失败 / exit=0（S5 四条全 PASS）、`tests/.tmp/r1-alias.mjs` 13 项断言 ALL PASS / exit=0（exp② 修复后证据）、三套预设 CSS 禁令审计 AUDIT CLEAN (0 hit) ×3、hreflang 23 页 41 链 0 断链。二期台账见 `docs/records/2026-10-23-b2-report.md` §8。
- **门禁**：T1/T2/F1 三片的五条门禁均由外部脚本代跑回传全绿（记录于各片提交正文：`check:0 / test:visual:0 / docs:check:0 / fixtures:verify:0 / test:e2e:0`）；收口重跑会话的五条门禁由外部脚本代跑、结论以当轮回传为准，树内只做轻量复核。
- **偏差 / 待拍板**：T1/T2 的 `tests/unit/studio/server/template.test.ts` 清单断言 +2 落在任务书 §4.3 授权清单外，按 §4.13/§4.14 同型口径登记待追认（手记 §4.15；`86767f0` 的追认 §4.14 亦仍开放）；**二期指令对任务书 §1.4「不加第二套预设/浅色主题」旧拍板的覆盖同挂待站长追认**（2026-10-24 review 复核扩界：授权原文只在 T1/T2 提交正文转述、仓内无独立拍板记录，追认/处置路径见手记 §4.15 与报告 §7.4-7）；二期后 23 张 `site-*` 基线与三套预设的公开站页面**待站长评审**，评审通过前不写 B2 视觉验收完成。不新增依赖、不改冻结契约、不新增 D 编号（D-187 见 R1 追记）。

### Round 48 · 复验批追记（2026-10-24～25，S3/S4 复验片、S5 视觉基线修复与 S6 收口重跑第二轮，待汇流）

- **任务**：F1 入档（`82ce7c4`）后的复验批：S3/S4 复验片（`7523afe`/`13b3adb`，零跟踪文件改动，当片验证数字记于各笔提交正文）；S5 视觉基线竞态修复 `2db2067`——单图编辑器基线（`tests/visual/editors.spec.ts`，+8 行）补「strip 占位清零」等待（StripThumb 在图片租约解析前渲染占位 span，不在 `waitForStablePixels` 的 `document.images` decode 等待列；测试层等待缺口，模板与 `site-*` 基线零改动）；S6 收口重跑第二轮（2026-10-25，docs-only 对账）；同批入档站长两项追认与三项去向登记（`0db6680`/`613c733`：手记 §4.14/§4.15 销项、G-1/G-4/G-8 排入后续轮次）。
- **结果**：复验全部一手实跑（HEAD `2db2067`）：`tests/.tmp/s5-swap.mjs` 0 失败 / exit=0（S5 四条实测全 PASS）；`tests/.tmp/r1-alias.mjs` 13 项断言 ALL PASS / exit=0（G-9 / ADR-0048 修复后 exp② 证据：manifest `{"page":4,"detail":5,"moved-alias":1}`，旧地址 `GET /zh-CN/studio/index.html` → 200）；三套编辑系列预设 CSS 禁令审计 AUDIT CLEAN (0 hit) ×3；hreflang 23 页 41 条 HTML 链接 0 断链；视觉基线 56 张 PNG（`site-*` 23：black 13 + ivory 5 + mono 5）↔ `public-site.spec.ts` 用例 ↔ dist 页面三方对应，本轮零基线更新（`site-*` 最后一次变更仍为 T2 `50cd5b9`）。台账补登 `82ce7c4` 后八笔，分支 S0 起 32 笔（`git rev-list --count 82bb75a..HEAD` = 36）。
- **门禁**：五条门禁（`check` / `test:visual` / `docs:check` / `fixtures:verify` / `test:e2e`）由外部脚本代跑，结论以当轮回传为准（此前各轮回传记录见报告 §2）。
- **偏差**：零——复验批不新增依赖、不改冻结契约、不新增 D 编号、不新增插槽/版式键/诊断 code；`2db2067` 的 `tests/visual/editors.spec.ts` 改动属 B1 视觉测试层的等待补齐（任务书 §4.3 授权的 `tests/visual/**` 面），模板内容零改动。产品口径仍**待站长评审**。

### Round 48 · cimaise 追记（2026-10-25，Cimaise 模板迁移 S0～S7，待汇流）

- **任务**：按迁移任务书 `E:\project\code\photography-site-builder\docs\dev\cimaise-template-migration-brief.md`（跨仓只读权威，主仓零改动）在同一工作树（分支 `feat/b2-templates`）完成外部开源项目 Cimaise 的版式重建：先来源与许可证审查，再只读盘点与布局映射，最后在本项目模板契约内逐片重建与验证；不碰冻结契约、既有 ADR、`packages/**`、`apps/studio`、`apps/desktop`、既有模板，不新增插槽/版式键/诊断 code/依赖。
- **结果**：七片交付（M1 `3fddbe5` / M2 `cf44edf` / M3 `9d2d0b1` / M4 `3923cab` / M5 `c98afd9` / M6 `ac361b3` / M7 收口）。来源裁定：Cimaise=`github.com/fabiodalez-dev/Cimaise` @ `24659cd8f…`，GPL-3.0-only（README「MIT licensed」判笔误）；零复制、全量独立重写。新模板 **cimaise-portfolio「画轨」**（全仓第七套）：`template.json` v1.0.0 五类 layouts、28 令牌，`slots` 逐字同既有口径；CSS 零颜色字面量/零裸 px/零 `!important`/零 `<script>`，断点只用白名单 480/767/1120/1600；三候选版式映射（editorial 刊头→home、masonry 原比例墙→gallery、filmstrip 帧序+bento→detail-preset/custom）。验证面：六状态、四宽 DOM 扫描 + 767/1600 像素基线、zh/en 链接爬取零死链、basePath 134 引用全可达、WCAG 8 组 ≥4.5:1、七轮换版构建链内容保留全组断言。灯箱「未支持」（TC-07 禁 `<script>`，CSS-only 方案体验不合格不硬凑）与 EXIF「有限支持」（`detail.meta` 手填参数）边界如实落档；renderer 逐项跨度不可表达坐实（`packages/site-runtime/src/page.ts:503-510` 单容器插入），退均匀 12 栏。
- **偏差 / 待拍板**：本批零 ADR、零契约改动；M1 三项裁定（仓库认定/许可证裁定/零复制路线）待站长追认；跨预设共性缺口两项待拍板（叙事页无页题、hreflang alternate 目标不跨语言，均为运行时缺口非本批引入）；G-1 帧序可视验待数据面。**13 张画轨基线与画轨页面待站长评审。**
- **交付**：`apps/site-runtime/templates/cimaise-portfolio/**`；`tests/visual/**` 与 13 张 `site-cimaise-portfolio-*` 基线（`site-*` 33→46 张）；`tests/e2e/**` 换版链扩画轨档；`docs/records/2026-10-25-cimaise-*.md` 七份（来源审查/盘点/手记/M3–M6 记录/验收报告）；`docs/ROADMAP.md` §2/§4；本小节；`docs/README.md` 索引。不新增 D 编号。

### Round 48 · 追认与端口段批追记（2026-10-26，G1/G2/G4 收口批与 B2 汇流）

- **任务**：B2 报告 §13 登记的收口批：G1（Stitch 第二批三处登记偏差追认销项，`62193a0`，docs-only）、G2（测试端口段按工作树错开，`c813ed8` + review 修复 `96bdd62`，ADR-0049 / D-188，`tests/ports.ts` 端口段单一真相）、G4（docs-only 收口 `dfde55e`：报告 §13、手记 §12 与 ROADMAP §2/§4 落档）。
- **端口段结论（D-188）**：主检出永久保留基准段 4319-4333；链接工作树按 `git worktree list` 字典序名次确定性派生进保留段 4520-4559（12 口一块，块内 e2e / 视觉 / 预设各占其位）；基准段与保留段零交集，段内按名次互斥；第 4 棵链接树与运行中增删工作树按配置加载报错 / 快速失败处置，`PSB_TEST_PORT_BASE` 作人工逃生口（全串严格整数校验）。已知边界如实登记：真实多树并发效果未实测；旧配置树（如 `feat/b1-visual`）在合入本规则前与其余树的 43xx 互撞维持现状，随各分支合入逐步消除。
- **汇流（2026-10-26，主会话）**：站长拍板收尾后，主会话先补登主仓材料（cimaise 迁移任务书登记笔 `e9da967`——执行会话按「主仓零改动」纪律未提交主仓文件），再以 `--no-ff` 将 `feat/b2-templates`（基点 `e410e94`，`git rev-list` 实测 77 笔）并入 `main`（合并提交 `c3a63a4`）。汇流前主会话对该分支实跑五门禁全绿：`check` 131 文件 1520 过 / 1 跳、`test:e2e` 24 过、`test:visual` 102 过 / 125 跳 / 0 失败、`docs:check` 9 规则、`fixtures:verify` 8 过 / 1 跳。合并后 `main` 五门禁复验见 ROADMAP §2 Round 48 汇流行。
- **产品口径**：9 套模板 / 56 张 `site-*` 基线的观感评审待站长完成，评审通过前不写「B2 视觉验收完成」；五项运行时 / 数据面缺口（G-1 详情双档图、G-4 参数开关无运行时消费、G-8 详情正文缺作品题、叙事页无页题、hreflang alternate 不跨语言）按台账留后续轮次。

### Round 49（2026-10-26，波次 3 收尾批：wave11-deploy）

- **任务**：按 `docs/dev/wave11-deploy-brief.md` 在单工作树 `E:\project\code\Photography\wave11-deploy`（分支 `feat/wave11-deploy`，基线 `main@6b80da8`）执行 S0～S6：卸载器删除用户数据选项、mock 通路删除与 G-12 复测、B5 易漏规则复核（焦点恢复 / 字素 / M04-R05 手记）、B2 五缺口销项（G-1 / G-4 / G-8 / 叙事页 h1 / hreflang）、部署出口 S1（托管指引 + Studio 导出按钮方案手记）；不 push、不 merge、不改冻结契约、不新增依赖与诊断 code、不新增 D 编号。
- **结果**：S0 `1d6553c`（五门禁基线 + 端口段 r=2 实测）；S1 `33233bf`（`nsis-uninstall.nsh`：MUI2 自定义卸载页复选框默认不勾，删除面仅 `%APPDATA%\@psb`；静默 / 交互不勾 / 交互勾选三条路径在真实安装包上实走验证；release-acceptance M-09 更新 + M-10 人工待办）；S2 `bf3d4e9`（mock 产品通路删除零残留——9 个 UI 套件依赖其可变行为，整体迁为测试夹具 `client-fixture.ts` 待主会话追认；perf 三项 not-measurable 落成真测量：B-03 610.6MB ✓ / B-04 51.2ms ✓ / B-01 端到端超集 184.85s ✗ / B-02 3.879s/张 ✗，G-12 勾选框维持未勾）；S3 `ad01f83`（焦点恢复四条流：页面 / 合集 / 组照解散 / 模块移除，`neighborIdAfterDelete` 纯函数 + e2e 键盘走查；字素复核记录；M04-R05 停工手记）；S4 `2939591` / `6b7f065` / `74d406d`（五缺口销项：compose 详情页自带作品投影 + detailGallerySlot 全组图、detailMetaSlot 标题块 + full-frame 版式补位、params 接线（接线非契约变更，判定成立）、九套叙事版式补 `page.hero`（模板层选型待追认）、hreflang 语言目录段；23 张基线重制）；S5 `0e40e05`（`docs/dev/hosting-exits.md` 四类出口 + zip 实走留证 + Studio 导出按钮方案手记待 ADR-0050）；S6 本笔（报告 / ROADMAP §2·§4 / 本小节）。
- **门禁**：每片 `pnpm check` 绿后提交，S2 起加 `test:e2e`、S4 起加 `test:visual`；收口终态五门禁数字见报告 §1（check 132 文件 / e2e 25 过 / visual 102 过 + 0 失败 / docs:check 9 规则 / fixtures:verify 8 过 + 1 跳）。
- **偏差 / 未验证**：两个产品缺陷坐实登记（`psb init` 空项目首次导入被拒——scan/apply 两端口径不一致；desktop e2e「通知」用例自 `7bc0fe4` 起期望过期，stash 隔离基线复跑同败证实与本批无关）；mock 夹具迁移形态待追认（手记 §3-4）；detail / 叙事面 23 张基线的观感评审待站长；交互式卸载两条路径为 UIA 自动驱动，站长按 M-09/M-10 人工复核；B-01 / B-02 超预算的处置（拆「导入期缩略图 + 后台全量派生」vs 改预算）交主会话；一次 visual 复验 101 过退 1 的 webServer 瞬时抖动零改动复跑即绿（B2 既有签名）。
- **交付**：`apps/desktop/scripts/nsis-uninstall.nsh` + electron-builder.yml include；mock 通路删除与 `tests/unit/studio/ui/client-fixture.*`；`tests/perf/measure.test.ts` 四预算真测量 + `docs/records/2026-10-26-perf-rebaseline.md`；焦点恢复（`focus-after-delete.ts` + 四流接线 + e2e 1 条）与两份 B5 记录；五缺口修复（compose / page.ts / 九套 template.json）+ 23 张基线；`docs/dev/hosting-exits.md` + 导出按钮方案手记；报告 `docs/records/2026-10-26-wave3-report.md` + w11 手记；ROADMAP §2/§4。不新增依赖、不改冻结契约、不新增诊断 code、不新增 D 编号。
- **汇流（2026-10-26，主会话）**：站长确认免人工审核后，主会话以 `--no-ff` 将 `feat/wave11-deploy`（基点 `6b80da8`，16 笔提交）并入 `main`（合并提交 `68425ee`，90 文件 +2120/−325，零冲突）。汇流前主会话对该分支实跑五门禁全绿：`check` 132 文件 1541 过 / 1 跳、`test:e2e` 25 过、`test:visual` 102 过 / 125 跳 / 0 失败、`docs:check` 9 规则、`fixtures:verify` 8 过 / 1 跳。合并后 `main` 复验：`check` 132 文件 1541 过 / 1 跳、`test:e2e` 25 过、`test:visual` 102 过 / 125 跳 / 0 失败、`test:desktop` 7 过（42.5s）——执行批登记的桌面 e2e「通知」用例期望漂移由主会话一行修断言（`desktop-shell.spec.ts:321` 页题「预览」→「站点预览」，`7bc0fe4` 只改了页 H1，导航链接标签未变）。站长 w11 手记 §8 拍板项已随性能批执行：mock 夹具迁移追认、G-12 重测勾选、B-01/B-02 处置落地；仍开放的人工项：卸载器 M-09/M-10 走查与 23 张重制基线观感评审。

### Round 49 · 性能批追记（2026-10-26，站长指派本树直接执行）

- **任务**：站长拍板（w11 手记 §8-1）「拆导入期只出缩略图 + 完整派生转后台」+ 配套修空项目导入缺陷 + 批内复测四预算 + G-12 重测再勾。
- **结果**：P1 `95f12af`（`readAssetsIndex` 对缺失 `content/assets.json` 按**空表**——`psb init` 不落该文件，空项目首次导入此前被 invalid-state 拒；scan 侧同口径）；P2 `4a45c93`（`writePublicVariants` 接 media worker 池：此前不传池逐档串行，24MP 全量档 8 次编码 ≈3.9s/张 是 B-02 超标主因）；P3 `bc474e2`（导入期 `thumbnailPlan` 只出最小档 ≤480——B-01 规格口径落地；锁外后台补全 `completePublicVariants` 缓存复用只补缺档，路由层 fire-and-forget，`backgroundDerivation` 开关生产/e2e 开、单测关；信封/载荷/SSE 事件零变化——studio-http.md 一字未动；D-094 语义细化：导入期缩略图 + 后台补全，最终档位仍齐）；P4（measure verdict 对齐 §5.1 三档 + 复测）：**B-01 7.05s**（首测 184.85s）、**B-02 2.061s/张**（103.05%，判定线内）、B-03 386.8MB、B-04 55.9ms——四项全过，**G-12 勾选框勾上**（站长「重测再勾」口径）。另坐实并定案 Windows 收尾清场坑（rm+maxRetries 在 sharp 滞留句柄状态下不返回 → 无重试 rm+吞错，w11 手记 §10）。
- **门禁**：P1/P2/P3 每片 `pnpm check` 绿（P2 首笔因命令链断裂在 check 红时提交、amend 修复并登记教训）；P3 加跑 `test:e2e` 25 passed；收口五门禁见 w11 手记 §13。
- **偏差 / 未验证**：B-02 中位 2.061s 高于名义上限 2s 但在 §5.1 的 110% 判定线内（三次两贴一过，测量噪声带）；后台补全失败静默计数（无独立重试触发点，下次导入自愈）；导入后立即构建的中间态只带低档图（可开站，补全后下次构建齐全）。
- **P5（`f54cd8c`，工程发现）**：sharp/libvips 对路径输入持惰性 mmap、实例到 GC 才释放句柄——render.ts 缓冲输入根治（视觉 git clean EINVAL 19 连挂、单测 rm EBUSY/挂死同根因）；防御层（stopServer 吞错 rm、visual reset 重试）保留。

### Round 50（2026-10-26，收口批准备轮：三 ADR 与冻结文档同步，主会话纯文档批）

- **任务**：波次 3 交付的三份手记各开一篇 ADR 并做冻结文档同步，为收口批工作树（Studio 导出按钮实现 + M04-R05 实现）铺契约：ADR-0050（Studio「导出 zip」：`POST /api/export` 同步直回、复用 `runExport`、落 `<project>/exports/`）/ ADR-0051（`skill-commands.md` §2.1 十三格「待实现」勘误为「阶段 2」）/ ADR-0052（M04-R05 发布级升级按 D-038 既有设计在 validation 装配层实现，**纠正停工手记 §5 的「新 code」路线**——C-Q01 明写「不新增 code」，severity 三级词表无 blocking 值，升级语义的登记归属本来就是 validation）。
- **冻结文档同步**：`studio-http.md` §3 增 `/api/export` 路由行、`project-layout.md` §2 增 `exports/` 目录行与树图一行（均 ADR-0050 授权）；`skill-commands.md` §2.1 十三格状态勘误（ADR-0051 授权）；**diagnostics.md / checks.md / data-model.md / build-output.md / packages.md 零改动**（ADR-0052 全走既有拍板区）。决策表新增 D-189 / D-190 / D-191。
- **边界**：本批纯文档 + 三篇 ADR，零代码零测试；实现归收口批工作树（任务书 `docs/dev/closeout-brief.md`，分支另建）；「已接受」状态中 ADR-0050 的两个体验点（同步直回、落盘 exports/）为主会话按方案手记推荐口径定死，站长可否决重开。

### Round 51（2026-10-27，收口批复验与续轮准备：两 ADR 与冻结文档同步，主会话批）

- **复验**：收口批工作树（`feat/closeout-batch`，基线 `main@8f7ed11`，6 提交，28 文件 +1711/−41）主会话独立复验通过。五门禁全部自跑：`pnpm check` exit 0（134 文件 / 1566 通过 + 1 跳过）、`test:e2e` 27 passed、`test:visual` 102 passed + 125 skipped、`fixtures:verify` 8 通过 + 1 跳过、`docs:check` 9 条规则全 ✔；冻结契约（`docs/specs` + `docs/architecture`）零 diff、无新依赖与 lock 变化、诊断码表与 i18n 文案零 diff、`typical` 夹具维持零诊断。4 张重制视觉基线经 sharp 逐像素独立复核：差异全部落在单一 153×36 / 154×36 的按钮行内（占画面 ~0.3%，最大通道差 215），别处零变化——「diff 仅限导出按钮行」的断言独立成立。首轮 `pnpm check` 曾 exit 2（`ENOENT … test-results`），根因是主会话自己把 `check` 与 Playwright 两条门并行跑造成的目录竞态，单独重跑 exit 0；**教训入档：同一棵树内不并行跑会碰同一份临时目录的门禁**（与 ADR-0049 之前的 43xx 端口互撞同族）。
- **任务**：站长 2026-10-27 对收口批手记 §2 四项拍板（选项 2/1/2/1）中需要 ADR 的两项由主会话落定——ADR-0053（只读链呈现发布级升级：`check` 值增 `wouldBlock[]`、§5.2 增一项读盘、退出码不变）/ ADR-0054（`publish-record.json` 的 `blocking[]` 增 `origin: 'user' | 'rule'`，**不扩** `decision` 词表）。两篇各纠正了上游一处：手记把值契约权威引成不存在的「`checks.md` §5.2」（实为 `skill-commands.md` §5.2 + §3.2），拍板建议的 `decision: 'previously-published'` 会把「规则原因」混装进定义为「用户选择」的字段——查证 `build-output.md` §10 后回报两种形状，站长二次拍板选独立字段。
- **冻结文档同步**：`skill-commands.md` §5.2 两处（「读」增 `publish-record.json`；`wouldBlock[]` 字段说明与三条约束）+ §5.4 两处（`--exclude` 行的留档说明、D-162 排除语义句的「形状不变」改为「增 `origin` 键、`decision` 词表不变」），`build-output.md` §10 两行（`blocking[]` 类型与说明、`excluded[]` 不带 `origin` 的口径）——均 ADR-0053 / ADR-0054 授权；`checks.md` / `diagnostics.md` / `data-model.md` / `packages.md` / `studio-http.md` / `project-layout.md` 零改动。决策表新增 D-192 / D-193。
- **边界**：本批纯文档 + 两篇 ADR，主会话零代码零测试。接线（拍板 §4.1 只读链、§4.3 `origin`）与样式（§4.4 `ui-kit.css` 间距）归收口批工作树续轮，任务书另出；拍板 §4.2（补集口径的两个语义边界）已定案，随汇流轮 Round 记录落账。汇流仍待站长拍板，合并时补 Round 记录、销 ADR-0027 §3-2 的「未实现」登记（ADR-0052 §3-4）、追认工作树的 `docs/README.md` 索引 +3 行（报告写 +2，实测 +3，均为 `--write-index` 自动生成条目）。

### Round 52（2026-10-27，收口批 R1+R2 汇流：ADR-0055 勘误与「发布级=完整检查」定案，主会话批）

- **汇流**：站长 2026-10-27 拍板「接受，补 ADR 后汇流」——先接受 R2 把显式 `--level publish` 展开为完整检查的口径，由主会话开勘误 ADR，再合并。主会话落 `ADR-0055` / D-194（`49ac98d`：ADR + `skill-commands.md` §5.2 一行 + 决策表 + `docs/README.md` 索引，4 文件 +55/−1），随后以 `--no-ff` 将 `feat/closeout-batch`（基点 `ef395de`，12 笔：R1 六笔 `685b151` / `7e94cf4` / `be200fe` / `7d3ae45` / `e886cf3` / `faa7619`，并入 main 的 `5fa6f3f`，R2 五笔 `83253d6` / `1d5d8b2` / `4d6da1c` / `22e9f89` / `ffe9789`）并入 `main`（合并提交 `2749ab0`，37 文件 +2375/−61，零冲突）；未 push、未 rebase（R1/R2 提交号原样保留）。
- **发布级=完整检查定案（ADR-0055 / D-194）**：显式 `--level publish` 展开为 `save+relation+source+publish`，`value.level` 报告展开后的级别集，退出码契约不变，`packages/checks` 零改动；默认三级与 `--only` 口径不动。起因是 ADR-0053 §2.2-3（wouldBlock 项须共现于 `conclusions[].diagnostics`）与 §3-3（`check --level publish` 恰一项）在窄读法下互斥——CHK-12 是唯一 publish 级规则，`work.series_single_member` 由关系级 CHK-08 发出；实现者按 `checks.md` §2「发布是独立的一轮完整检查」宽读法落地并升级，站长复核后接受。勘误的是 ADR-0053 的隐含前提，不是实现。
- **拍板 §4.2 的两个语义边界（定案备查）**：「曾公开」维持「当前作品 − 上一版 `excluded[]`/`blocking[]`」补集口径。边界 1：上一版发布后新建的单成员组照会被误判「曾公开」；边界 2：非粘性——被升级排除一次后其 id 进入新记录 `excluded[]`/`blocking[]`，第三次发布按补集反而不拦。ADR-0052 决定节不就地改，以本记录为准。
- **销项**：ADR-0027 §3-2「CHK-08 发布级升级（previously-published）未实现」按 ADR-0052 §3-4 在本记录销项——发布级升级已由 `be200fe` 在 validation 装配层落地，零新增诊断 code。
- **追认**：① R1 的 `docs/README.md` +3 行（`--write-index` 自动生成条目；报告写 +2、实测 +3）；② R2 两处白名单外改动——`packages/skill-cli/src/index.ts` +3（导出 `inferBlockingOrigin` / `BlockingOrigin`，让 Studio 与 CLI 共用唯一推断；执行者已申报）与 `apps/studio/src/ui/data/types.ts` +1（`PublishRecordPayload.blocking[].origin: string` 投影镜像；执行者未申报）。两处均为「推断只有一份实现」的结构必需，主会话复核接受。
- **合并后门禁（`main`，串行自跑）**：`check` 首轮 exit 1——`tests/fixtures/git-service/service.test.ts` 的 F-GIT-02 在 20 000ms 超时（同文件其余真实 Git 用例 8.6s / 7.4s，机器高并发下进程启动抖动；merge 未触碰 `git-service`）；该文件隔离复跑 5/5 通过（该用例 3.1s）、整道复跑 exit 0（135 文件 / 1579 通过 + 1 跳过，41.0s）。其余四项一次通过：`test:e2e` 27 passed（45.8s）、`test:visual` 102 passed + 125 skipped（2.7m，基线零 diff）、`fixtures:verify` 8 通过 + 1 跳过、`docs:check` 9 条规则全 ✔。**门禁仍须串行**（Round 51 教训）；真实 Git 夹具用例对并行负载敏感，红灯先隔离复跑再判定。
- **边界**：合并结果与 `49ac98d` 对比 `docs/specs` + `docs/architecture` 零 diff（分支自身冻结文档零改动；全批唯一冻结改动是 main 侧 ADR-0055 授权的一行）；依赖与 lockfile 零 diff；`diagnostics.md` 与 i18n 文案零 diff。仍开放（不阻塞）：`skill-commands.md` §9 声称的 `scripts/check-skill-commands.mjs` 不存在，待站长定「补脚本」或「勘误 §9」（ADR-0053 §4-4）。

### Round 53（2026-10-29，Wave 12 · 12-A 页面搭建收口：S0～S6 六片 + S3-R1 微修，工作树批）

- **范围**：工作树 `page-builder-w12`（分支 `feat/w12-page-builder`，基线 `9983bd8`）交付任务书 `wave12-page-building-brief.md` 的 12-A 全部六片；不 push、不 merge，验收后由站长决定汇流。
- **契约落地（S0 批，前序）**：ADR-0056（页面生命周期四路由）、ADR-0057（`PageSummary.parentId` / `WorkSummary.coverAssetId` 投影、`inNavigation` 按 `Project.navigation` 派生）、ADR-0058（页面 `body` 界面退场，服务器特权保留）、ADR-0059（保存后自动构建策略）；`studio-http.md` §3 在 ADR 点名范围内同步。
- **本轮六片**：S1 页面生命周期服务端（创建 / 复制 / 删除子页守卫，锁内原子写）；S2 页面列表 + 新建三步向导 + 导航编辑器（`#/navigation` 第 9 入口，导航写入同锁回写 `inNavigation`，正文编辑退场）；S3 三栏搭建器外壳（240 / auto / 320）+ 模块添加 / 复制 / 删除 / 拖拽（`insertModule` / `duplicateModule` / `moveModuleTo`，catalog section 目标索引映射表重映射）+ detail-preset 只读；S4 内容组装（作品 / 合集 / 素材三取材器收进 Drawer，`WorkSummary.coverAssetId` 封面缩略图，条目 80px 缩略图 + 拖拽排序，目标板块级显示模块标题并联动画布高亮）；S5 保存与预览循环（`Ctrl/Cmd+S` / `Ctrl+Enter` / `Esc`，保存后自动构建 + SSE 进度 + buildId 刷新，预览语言按 `site.locales`、设备四档 390/767/1120/1600、iframe 指向当前页、脏横幅、issue.path 映射字段标红滚动）；S6 收口（搭建器四态视觉基线 4 张 + 文档 + 手记）。
- **S3-R1 微修（提交 `c382855`）**：Esc 取消选中改挂 document 级 keydown（添加面板 / 删除确认开着时不抢，`!defaultPrevented` 让路给 Base UI 弹层自管）；添加 / 复制后的焦点链改双 rAF（等 SideDialog 关闭时 Base UI 的焦点还原落地）；修一个 **S3 既有缺陷**——Base UI 菜单挂在卡片自身 React 子树里，菜单项激活点击沿传送门逻辑树冒泡回卡片 `onClick`（重选旧下标），覆盖「复制 / 删除后选中相邻模块」的迁移，四个菜单项 handler 补 `stopPropagation`；卡片摘要 section 简介从硬编码 `'zh-CN'` 改传 `sourceLocale`。
- **决策**：① S4 起取材器收进 `SideDialog`（Drawer 壳传送门内容，网格 / 树本体导出供 SSR 单测，沿用任务书「ui-kit 无通用 Dialog，浮层用 Drawer」口径）；② 设备宽度四档不动 `DeviceKind` 枚举，给 `DeviceFrame` / `PreviewFrame` 加 `maxWidth` 档位 prop（`data-device` 仍表达形态语义）；③ 预览快捷键 `isPreviewShortcut` 与 issue 定位 `issueAnchorSelector` / `issueModuleIndex` 落 `page-editor-model.ts` 纯函数层（可单测，不进 ui-kit）；④ 作品选择器按 schema 实情只接 `fixed.workIds`（任务书 §2.6 行内「catalog 条目用」无字段承接，记偏差）；⑤ 窄屏（<1200px）结构栏 / 检查器降抽屉未做（S3 起在案偏差，沿 ui-kit 既有断点口径另批处理）。
- **验证（收口态，2026-10-29 实测）**：`check` 138 文件 1664 通过 + 1 跳过（本轮自 1640 起 +24 条单测）；`docs:check` 9 规则绿；`test:e2e` 36 通过（新增 Esc / 焦点链 / 取材器链路 / 保存预览循环四条）；`test:visual` 109 通过 + 125 跳过（新增搭建器四态基线：空页 / 选中模块 / 取材抽屉 / 预览模式；`builder-*` 旧三张零变化——缩略图只出现在选中模块态）；`fixtures:verify` 8 通过 + 1 跳过（`typical` 夹具字节未动）。手记见 `docs/records/2026-10-29-w12-12a-收口手记.md`。
- **主会话复核（2026-10-29，通宵批四笔）**：S3-R1 `c382855` / S4 `196de50` / S5 `5974e76` / S6 `5f3303b` 逐笔核 diff（Esc document 级监听与对话框让路、双 rAF 焦点链、菜单四项 stopPropagation；五个取材纯函数；自动构建 ref 防重入与 issue 定位映射；四态基线），整批边界核对——基线变化恰好 4 张新增 builder 四态、冻结契约零 diff、锁文件与依赖清单零 diff、`typical` 夹具零改动；五门禁主会话串行复跑全绿（check 138 文件 **1664** 过 + 1 跳过——工作树三份文档原记 1663，主会话勘误 `1d4c548`；docs:check 9 规则；e2e 36；visual 109 过 + 125 跳基线零漂移；fixtures 8 过 + 1 跳）。
- **汇流（Round 53，2026-10-29，主会话）**：站长拍板四项——① 12-A 免实操走查放行（任务书 §1.3 三个产品句走查**后续补**，通过前不称「产品验收完成」）；② 先汇 `main` 再开 12-B；③ 窄屏（<1200px）结构栏/检查器降抽屉**另批处理**（不进 12-B）；④ catalog 条目不接作品选择器的口径**追认为最终口径**（条目 schema 无作品列表字段，将来要扩须另开 ADR）。主会话以 `--no-ff` 并入（合并提交 `364d4ef`：分支 23 笔，90 文件 +10179/−1962，零冲突；未 push、未 rebase）。合并后 `main` 五门禁串行复跑：`check` 138 文件 1664 通过 + 1 跳过（与工作树收口态同数；ui-kit `side-dialog` 等 S0～S3 侧单测已含在 138 文件口径内）、`docs:check` 9 规则绿、`test:e2e` 36 通过、`test:visual` 109 通过 + 125 跳过（基线零 diff）、`fixtures:verify` 8 通过 + 1 跳过。12-B（S7～S12）随即在同一工作树 `feat/w12-page-builder` 开工。

### Round 54（2026-10-29，Wave 12 · 12-B 页面搭建收口：S7～S12 六片，工作树批）

- **范围**：同一工作树 `page-builder-w12`（分支 `feat/w12-page-builder`，基线 `022cb6a`——开工三步把 main 并入本分支作 12-B 基线，快进合并后 `check` 138 文件 1664 过 + 1 跳过基线绿）；S7～S12 六片一批到底，不 push、不 merge，验收后由站长决定汇流。
- **本轮六片**：S7 页面结构与地址（`POST /api/content/page/:id/structure` 与 `:id/address` 按 ADR-0056 已登记契约落地——同级顺延「跨组补位/让位、组内按临时位次轮转」，I-07 子树前缀拒绝带顶层 `children`；检查器补父级/同级排序/按语言地址，逐行直发路由不走草稿保存循环）；S8 组装深度（作品选择器全选当前筛选与按合集导入、合集成员预览、条目聚焦联动画布高亮、「加一组」组合块 `insertModuleGroup`、同标题重复提示）；S9 多语言填充（页面 intro `introLocales` 与章节 intro 按 `site.locales` 语言 tab、未填写回退提示与从源语言复制、预览语言无地址「未发布此页」说明页替代 404）；S10 配方与模板联动（内置配方常量表 + 向导卡面 chips + 创建后一笔 savePage 套用空模块、版式卡当前模板能力行；换版兼容提示沿用 Round 44 的四块预览未改）；S11 校验安全网（`pagePendingItems` 六类内联口径 + 画布「本页 N 处待处理」汇总条逐项跳转、发布面板保留全部诊断并按最近编辑页过滤 + 「先去检查这一页」链接）；S12 收口（visual 连跑两轮 + 文档）。
- **决策**：① S9 页面 intro 草稿保持源语言串 `intro` 不变、新增 `introLocales` 承其余语言键（改动面最小，保存补丁整对象替换时合并）；② 导航 label 保持行内逐语言输入形态（S2 密排行），只补未填标记与复制按钮（记偏差待追认）；③ 发布面板过滤范围 = StudioApp 在 hashchange 事件里记录的最近编辑页（事件驱动，规避 effect 内同步 setState 的 lint 红线）；④ 配方套用失败的 `savePage` 静默不阻断（板块留空手动加，S2 旧行为，记偏差）；⑤ e2e 建页统一「轮询 `/api/state` 就绪 + 同地址幂等复用」（壳可见 ≠ 服务端已 open）。
- **验证（收口态，2026-10-29 实测）**：`check` 138 文件 1703 通过 + 1 跳过（本轮自 1664 起 +39 条单测）；`test:e2e` 40 通过（新增改地址→重建→旧地址 200、组合块插入、多语言预览说明、missing 目标→汇总条→发布面板本页提示四条）；`test:visual` 109 通过 + 125 跳过**连跑两轮全绿**（基线变更 6 张 builder 系 + 1 张向导开态（共 7 张）——页面设置新增区、加一组按钮、简介 tab、配方 chips、汇总条各按其提交正文；`builder-1366x900-preview-mode.png` 零变化）；`docs:check` 9 规则绿；`fixtures:verify` 8 通过 + 1 跳过（`typical` 夹具字节未动）。零新增诊断 code、零新增依赖、`packages/*` 零改动、冻结契约零 diff。手记见 `docs/records/2026-10-29-w12-12b-收口手记.md`。**12-A 三个产品句 + 12-B 各片的人工走查待做，此前不称「页面搭建验收完成」。**
- **站长追拍（2026-10-29，收口批后）**：对 12-B 手记 §5 的两项拍板——① 导航 label 页签化**另开小批**（不进 12-B，行内逐语言输入 + 标记/复制维持现状）；② 配方套用失败**补行内提示**，当批落地：向导在配方空模块的 `savePage` 失败时留在原页给行内提示（页面已创建、下一步/提交禁用防重复创建），用户点「继续前往搭建器」收尾；单测 +2（提示形态与正常流不渲染）。
- **追拍小批（2026-10-29，同一工作树）**：导航 label 页签化落地（`96b8215`：`NavigationPage` 逐语言堆叠输入改 S9 同口径语言页签，复用既有文案键 `labelUnfilled` / `copyLabelFromSource`，空语言兜底 `[sourceLocale]`，排序/增删/拖拽处理器零改动；`navigation-1366x900.png` 有意重制）+ 手记 §5-2 落地补记（`dcf2479`，提示词误写 §5-1 的落点勘正）。主会话复核：基线 delta 恰 1 张、冻结契约 / `packages/*` / 锁文件 / 夹具零 diff，五门禁串行复跑全绿（check 138 文件 1707 过 + 1 跳、docs 9、e2e 40、visual 109 过 + 125 跳两轮全绿、fixtures 8 过 + 1 跳）。
- **汇流（Round 54，2026-10-29，主会话）**：站长拍板「免人工走查放行，剩余部分全收进收官批」；主会话以 `--no-ff` 并入（合并提交 `dbc68d1`：分支 10 笔，37 文件 +3491/−104，零冲突；未 push、未 rebase），合并后 `main` 五门禁串行复跑全绿（`check` 138 文件 1707 过 + 1 跳、`docs:check` 9 规则、`test:e2e` 40、`test:visual` 109 过 + 125 跳基线零 diff、`fixtures:verify` 8 过 + 1 跳）。随后主会话清理五棵已并入的旧工作树与分支，落 **Wave 13 收官批**任务书（`docs/dev/wave13-finish-brief.md`：窄屏降抽屉 / 检查更新·手动提示（ADR-0060）/ §9 断言脚本 / 英文 i18n 缺口），工作树 `studio-w13-finish`（`feat/w13-finish`）开工；Round 55 归 Wave 13。

### Round 55（2026-10-31，W16 S0：板块—页面—风格族架构契约正式化）

- **主干纯文档批**：站长确认三层模型后，新增 `ADR-0061`（accepted，D-199～D-206），落盘完整设计 `docs/dev/w16-block-page-style-design.md` 与实施计划 `docs/dev/w16-block-page-style-implementation-plan.md`；本轮不改业务代码、不接入 W14 资产、不提交、不合并、不推送。
- **冻结规格授权增补**：按 ADR-0061 在 G-01/G-02/G-03/G-04/G-05/G-06/G-08/G-12 追加 W16 版本分层、目录、v3 板块资源、诊断注册闸门、检查覆盖、产物闭包、命令边界和测量面；旧 v1 语义仍作为兼容读取权威，S0 不新增诊断 code、依赖或命令入口。
- **路线与边界**：`ROADMAP.md` 记录 S0 仅完成架构/契约正式化，S1～S7 未实现；P1～P6 仍为开工闸门。旧九套模板、三套自创模板、整页片段只保留历史兼容方向；101 个原子板块尚未等同于黑金生产准入。
- **复验口径**：本轮应串行复跑 `pnpm docs:check`、`pnpm check` 与 `git diff --check`；不运行 e2e、视觉、桌面或新模型构建，不以既有测试通过代替 W16 实现验收。保留已有未跟踪 Wave14 文档与 `nul`，不触碰 W14 工作树锁。

### Round 56（2026-11-01，W16 S1：双版本读取与可恢复迁移基础闭环）

- **实现范围**：新增 `core-schema` 的 Page/Project v2、板块实例与组合形状；`project-io` 新增 v1/v2 版本探测、页面原文保留、组合读写、v1→v2 显式确认迁移和 `.txn` 恢复路径。旧 `readProject` 继续只读 v1，避免 Studio、checks、skill-cli 和旧夹具在 S1 被动切换。
- **兼容边界**：v1 的 modules、正文和整页 `layoutId` 迁为 `system.legacy-*`，不把旧 preset 注册为生产风格族；高版本拒写，混合版本拒绝，旧项目读取/预览不自动写盘。101 个板块、黑金注册表、渲染器、compose 与 Studio 默认读写留待 S2～S6。
- **验证**：S1 定向测试 4 个文件 / 14 个测试通过；`pnpm check` 通过（144 个测试文件、1745 个测试通过、1 个跳过），`pnpm docs:check` 与 `pnpm fixtures:verify` 通过；lint 仅有既有 Studio warning 3 条。未运行 e2e、视觉和桌面门禁，因为 S1 尚未接入渲染与编辑器链路。

### Round 57（2026-11-02，W16 S1 收尾与 S2 开工放行）

- **收尾裁决**：站长确认 P1（101 个已复刻导出屏全部进入首批生产名单，但逐项来源、摘要、资源、字体、脚本和视觉验收仍是准入条件）、P5（接入 W14 原始导出稿、证据和必要适配历史；不接入自创模板或转译资产）、P6（发现 `core-schema` 边界问题可单列最小修复，不新增依赖、不升级 TypeScript）。
- **阻断范围**：P2/P3/P4 尚未裁决，但仅分别阻断短缺降级发布、旧项目发布例外/legacy 退出、官方页面组合上架；不阻断 S2 原稿归档、注册表和 loader 基础工作。
- **放行**：S1 继续保持 v1 兼容读、显式迁移和未接生产默认的边界；主对话为 S2 创建隔离工作树并精确带入必要的未提交 S0/S1 基线，保留源目录改动；核验后输出完整强模型提示词，由站长手动新开对话并投递，主对话不得自行新开或派生对话。S2 先完成原始档案、准入证据、registry/manifest/loader 和来源注入接口。

### Round 58（2026-11-03，W16 S2 强模型阶段：原始资产归档与资源加载基础，工作树批，未提交）

- **执行方式**：站长在强模型执行对话（工作树 `w16-s2-block-assets`，detached HEAD `ef29e08`，继承 32 个 S0/S1 文件）投递 S2 提示词；无子代理、不提交、不合并、不推送。开始时接管了本任务链前次规划阶段遗留的死锁（持有进程已核验死亡，见工作树手记 §1）。
- **资产归档**：W14（HEAD `cfd21db`，只读）101 个导出板块目录按字节原样复制到 `apps/site-runtime/design-exports/`——315 文件、HTML 601,825 B + CSS 2,045,289 B + 脚本 21,477 B + block.json 50,711 B（合计 2,719,302 B），复制前后 SHA-256 双端核验零差异，另做一次不依赖证据文件的独立逐文件复核；证据落 `docs/dev/w16-s2-design-exports-evidence.json`。该证据只证明复制一致，不证明来源、许可或脚本安全。
- **资源契约 v3 实现**（ADR-0062 / D-207、D-208）：`packages/templates` 新增 family / block-manifest / block-load / block-registry / composition / localized 六个模块与 `ResourceSource` 接口；公开 `loadStyleFamily` / `loadBlock(resourceSource, ref)` / `listBlocks` / `listCompositions` / `createBlockRegistry` / `computeManifestDigest` / `planFamilySnapshotInstall`；宿主 `apps/site-runtime/src/resource-source.ts` 装配磁盘 source（结构同构，不新增 app 依赖声明）。族根 `style-families/black-gold/` 建边界骨架（version 0.1.0、生产清单为空、provenance quarantined）。
- **诊断登记**：站长批准按 ADR-0062 登记三条 source 级 `block.*` code（invalid_manifest / resource_invalid / version_unsupported），级联 diagnostics.md（50→53、§6.11、§11.2、§12 状态注）、template-contract.md §16.4、core-schema 镜像表、checks 参数映射、validation 代码目录、i18n 双语文案与三处计数测试。
- **边界与冲突**：设计 C0「快照安装进用户项目」按冻结契约 project-layout §15（v3 资源不落用户项目）处理为「读取边界 + 纯写入计划」；`.prettierignore` 增补一行排除 `design-exports/`（字节原样档案不能被格式化器改写，唯一可行做法，已在手记与报告明示）。并发冲突（另一会话接管锁并改写实现与冻结契约）的完整处置见 Round 59 与工作树手记 §5。
- **验证（实测）**：`pnpm check` 退出码 0（skills/commands/typecheck/lint/deps/format/test 全链）；全量测试 **151 文件、1835 通过 + 1 跳过**（新增 7 个 v3 资源测试文件，含并发冲突处置后并入的加固回归面）；依赖方向无新增反向边（depcruise 通过）。数字为冲突处置后的最终复跑值（本 Round 初稿的 150/1822 为冲突前读数，作废）。未跑 `test:e2e` / `test:visual` / `test:desktop`（本阶段无界面与渲染验收），`fixtures:verify` 未跑（未触碰既有验收夹具）。
- **未完成**：101 项仅是首批名单 + 档案归档——逐块清单草稿、来源/许可/字体/脚本证据、适配与视觉验收全部未做，生产注册表为空；S2 整体未收口（本 Round 只是强模型阶段交付，不是 S2 完成），批量任务与文件边界见 `docs/dev/w16-s2-handoff-checklist.md`。

### Round 59（2026-11-03，并发冲突处置与验收意见修订：强模型阶段交付口径校正 + P6 治理，工作树批，未提交）

- **并发冲突处置**：主对话验收复查发现另一会话曾与本对话同时工作——接管锁后改写了 `packages/templates/src/{source,family,block-load,block-manifest}.ts` 与测试夹具、新增重叠助手文件、改写 ADR-0062 与 packages.md，并把被否决的「快照装入用户项目 + 证据字段强制」口径写入三份冻结规格（template-contract §16.5、project-layout §15、build-output 增小节）；其半成品语法错误曾致全仓数十个测试文件导入崩溃。按站长「采信本对话交付」裁决：已登记实现与三份冻结规格全部恢复（project-layout.md 从主仓继承原件字节级恢复），夹具还原，重叠文件删除；其六项真实加固（族/组合 realpath 根校验、IO 故障 `io` 隔离、快照前缀校验、清单 digest 自洽性复核、Windows 保留路径拒绝、声明文件大小写碰撞）经复核采纳并补登记进 ADR-0062 §5 与 diagnostics.md §6.11 枚举。处置全程见工作树手记 §5 与 `docs/dev/w16-s2-lock-handoff.json`。
- **P6 治理**（ADR-0063 / D-209，站长裁决「治理对齐 + 立项后续切片」）：登记 core-schema 允许且仅允许 zod 一个第三方运行时依赖（4.6.7），AGENTS.md §3 红线对齐为「除 zod 外零运行时依赖」；F4 守卫测试注释订正；「彻底移除 zod」立项为后续独立切片，排期归主对话。core-schema 源码与 package.json 零改动，schema API、S1 迁移、消费者零影响。
- **验收意见计数校正**：ROADMAP §2 与 ARCHITECTURE §13 Round 58 的测试数字更正为最终复跑值 **151 文件、1835 通过 + 1 跳过**（初稿 150/1822 为冲突前读数，作废）；`packages/checks/src/index.ts` 头注「50 条 code」订正为 53 条。阶段口径统一为「**W16 S2 强模型阶段交付**」：S2 整体未收口，逐块清单、证据与测试扩展仍在交接清单。
- **最后一轮验收修复（同日续）**：全仓扫描后修正现行材料残留的旧计数与索引——specs/README G-03（375 行/50 code/10 段 → 395/53/11 段）与 G-05（348 → 389 行）、ROADMAP 诊断索引（371/50 → 395/53）与模板契约索引（348 → 389 两处）、validation 与 i18n fixtures 注释（50 → 53）、rules.test 标题改为不硬编码总数；冻结文档 `docs/dev/testing.md` §3.1 经 **ADR-0064 / D-210** 授权后由 50 改 53（纯计数引用，断言结构不变）。历史记录（ARCHITECTURE Round/ADR-0017 的 46→50 记述、各 records 当年数字）按「当时状态」原样保留。
- **「46 条」陈旧引用清扫（同日再续，独立复核指认）**：三处指认点（validation 头注与 assembleReport 注释、rules.test 标题）及扫描新增的九处指向**当前诊断表**的注释（core-schema schema-diagnostics/index/diagnostics、project-io locate/layout/errors、git-service run/errors、i18n interpolate.test、core-schema PENDING-DECISIONS「仍然有效」条、checks OPEN-QUESTIONS 候选指令）全部改为「现行 code 表 / 业务 code 表」等**不硬编码总数**的表述——后续 code 增减不再使其漂移；schema-diagnostics 的 §6.1～§6.10 范围引用同步订正为 §6.11。冻结文档 `skill-commands.md` §8 反例 3 与 §9 断言 6 经 **ADR-0065 / D-211** 授权改为不硬编码表述（断言脚本已核验无 46 硬编码，行为零变化）。历史记录原样保留：ARCHITECTURE §2 决策行与 §13 各轮次（含 46→50 记述）、ROADMAP 冻结时点勾选、adr/0009·0012·0017·0031·0037·0040、各 records、parallel-worktrees 计划表、PENDING-DECISIONS 阶段快照、skill-commands S-Q07。
- **验证（实测）**：`pnpm check` 退出码 0、`pnpm docs:check` 退出码 0、`git diff --check` 退出码 0；继承基线 32 文件对照 27 未动 + 5 精确增补（AGENTS.md 为 P6 授权内的新增修改，不在 32 文件清单内）。

### Round 60（2026-11-04，W16 S3：CSS/HTML AST 适配与 review-only 隔离证据，工作树批，未提交）

- **适配接口**：`packages/templates` 新增独立 `@psb/templates/block-adapter` 子路径；`adaptBlock(bundle, options): Result<AdaptedBlockBundle>` 通过 PostCSS、selector/value AST 与 parse5 fragment AST 完成 CSS 作用域、HTML/SVG/ARIA ID 绑定和字体使用审计。不可证明安全等价的规则沿用 `block.adaptation_unsupported`，不造并行错误类型。
- **隔离范围**：实现覆盖根选择器、Tailwind preflight、selector list、嵌套 `:is()`/`:has()`、转义 utility、`@layer`、`@keyframes`、`@property`、变量/URL、`@font-face`、fixed/sticky/rem 与重复实例；原始脚本只读摘要、未执行，不进入适配束。review-only 读取只允许 `fp-new-25` 与 `wf-old-03`，不接生产 loader/registry。
- **视觉证据**：`PSB_VISUAL_SCOPE=block-review pnpm test:visual --reporter=json` 退出 0，3/3 通过，视口 `1366×900`、DPR `1`，两个样本 pixel diff ratio 均为 `0`，门槛 `0.002` 未调整；双实例插入/删除/调序及中性骨架 computed style 通过。人工视觉评审尚未完成。
- **证据与阻断**：交付 `docs/dev/w16-s3-evidence.md`；`fontStatus=unknown`，Space Grotesk/Material Symbols 仍无随档字体或许可证据，101/101 设计来源许可仍 unknown；black-gold registry 保持 0 块、0 组合，quarantined 不变，未发布批次 D。完整命令退出码与回滚/交接写在证据文档。

### Round 61（2026-11-04，W16 S3：101 项批量适配与证据矩阵，工作树批，未提交）

- **批量执行**：复用 Round 60 的 `adaptBlock`，由 `tests/unit/templates/batch-adapt-101.test.ts` 驱动 `tests/unit/templates/batch-adaptation.ts`，按 `docs/dev/w16-s2-cost-partitions.json` 对 101 项逐块执行：a1 49（40 适配 / 9 拒收）、a2 23（17/6）、a3 29（28/1），合计 85 适配 / 16 结构化拒收；输入阶段拒收 0、缺失资源 0、digest 不一致 0、重复或遗漏 0。失败隔离为单块 `rejection.json`，不中断其它板块。
- **产物与证据**：review-only 适配产物落 `apps/site-runtime/block-adapted/<block-id>/{index.html,style.css,adaptation.json}`（拒收仅 `rejection.json`），目录 README 声明非生产；分片证据 `docs/dev/w16-s3-adaptation-a{1,2,3}.json`，批量矩阵 `docs/dev/w16-s3-batch-matrix.json`；B1 契约审计（15/15）、B3 风险汇总、B2 视觉抽样、执行计划、锁记录与 S3→S4 交接见 `docs/dev/w16-s3-{batch-contract-audit,batch-risk-audit,batch-visual-sampling,cost-execution-plan,cost-lock,handoff}`。`.prettierignore` 增补 `block-adapted/`（适配 HTML/CSS 的字节即摘要证据，格式化会让 `adaptedHtmlSha256`/`adaptedCssSha256` 失真），理由同 `design-exports/`。
- **视觉抽样**：仍只有 2 块真实像素配对（`fp-new-25`、`wf-old-03`，ratio 0，门槛 0.002 未调整），连同隔离与中性骨架断言共 3/3 通过；其余 99 块 `visually-pending`，不构成 101 项视觉验收，人工评审未做。
- **边界**：字体 0 文件 / 0 `@font-face` / 0 许可，85 块适配产物全部 `fontStatus=unknown`；12 份含脚本草稿只存 SHA-256 与静态风险，执行/加载 0；101 项设计来源许可 unknown、provenance quarantined；black-gold 正式 registry 仍 0 blocks / 0 compositions / 0 fonts，未发布批次 D，`adaptBlock` 公开契约与依赖未变。
- **验证（实测）**：定向批量单测 1 文件 5/5（含反序重读与 101 目录隔离）；`PSB_VISUAL_SCOPE=block-review pnpm test:visual` 3/3 通过；`pnpm check` 首次因 prettier 报 277 文件格式失败，按上述 `.prettierignore` 增补并对两份手写测试与四份证据 JSON 执行 `--write` 后重跑，**退出码 0，158 文件、1872 通过 + 1 跳过**；`pnpm docs:check` 退出码 0（10 条规则全绿）。未跑 `test:e2e` / `test:desktop` / `fixtures:verify`（本阶段未改相应夹具与界面行为）。
- **未完成**：S3 整体仍未收口——字体文件/许可/字形闭包、设计来源许可、人工视觉评审、S4 内容绑定、S5 构建/runtime、S6 Studio、S7 最终验收与旧资产退场、生产准入全部待办；本 Round 只交付批量适配与证据。

### Round 62（2026-11-04，W16 S4：通用内容编译接口与资产契约决策门，工作树批，未提交）

- **决定**：P2-A 经用户确认，ADR-0069 / D-215～D-217 登记不足态确认、七条诊断与变体级数量阈值；ADR-0070 / D-218 固定 snapshot、实际输入闭包、按页五 scope 与 S5 消费接口。
- **实现边界**：compose 提供 resolvePageBlocks/composeBlockPages；checks 提供真实引用删除守卫，CLI 只读检查复用该解析结果；v1 构建提升前核验源快照，失败保留旧 dist。未实现 v2 HTML renderer、脚本、中性骨架或 Studio 写协议，没有增加依赖或升级 TypeScript。
- **决策门 S4-B1**：用户明确授权独立 review-only 叠加层，ADR-0071 / D-219 登记；85 块真实标记、输入数量与原始/适配摘要关联，16 项拒收不接入。固定槽 63 块、循环 22 块；不因此批准生产。
- **证据边界**：仅 85 adapted 用作 review-only 内容解析输入；16 拒收项没有被改写或接入解析。必跑总门禁包含既有 S3 的只读拒收回归，未使用 W16_S3_WRITE，不物化或修改 S3 证据。生产 registry 保持 0/0/0；未提交、合并、推送，未调用子代理。
- **验证记录**：详见 `docs/records/2026-11-04-w16-s4-工作树手记.md`；工作树交付待独立验收，S3 视觉、许可与生产准入仍未完成。

### Round 63（2026-11-05，W16 S5：有序 SSR 与真实 v2 构建，工作树批，未提交）

- ADR-0072 / D-220、D-221：项目 schema、资源契约、旧 renderer 和 manifest 四个版本轴分离；本地受审 ESM 生命周期不授予原始 12 份脚本执行权。
- 同一 S4 快照驱动检查和 SSR，复用 S3 AST 并重新定位已适配束的实例 ID、ARIA、SVG、CSS 变量、动画及字体名；仅实际消费资源进入语言产物。历史地址结转、回收区中性落点、无块/零结果/确认短缺/withdrawn 状态维持既有契约。
- 真 v2 staging 写盘逐项核验页面与资源字节，提升前重读源和辅助历史；同步/异步增强错误与清理失败逐实例保留 SSR；两次 rename 失败均有旧合法产物逐文件摘要保留证据。
- 验证、失败修复与精确数量以 docs/dev/w16-s5-evidence.md 为准；合成机制截图和 fp-new-25 审查态真实构建截图不替代源稿配对、原字体、人工评审或生产准入。保护树 693 文件、正式 registry、依赖锁与 TypeScript 约束不变。
- 单执行者无子代理；不提交、合并、推送、改 HEAD；主对话验收、S5 批量扩展及 S3/S6/S7 事项各自归属，见接力清单。

### Round 64（2026-11-05，W16 S5 强模型主对话独立验收）

- 独立复核 S5 增量清单 57 项：35 新增、22 修改；修改前摘要与 S4 源工作树一致，修改后摘要全匹配。另有机械生成索引 1 项。没有新依赖；lockfile、TypeScript 与四棵保护资产摘要不变。
- 主对话重跑 11 个定向测试文件（199 通过）、`pnpm check`（181 文件、2489 通过 + 1 跳过）、`pnpm fixtures:verify`（8 通过 + 1 跳过）、目标 `test:e2e`（4 通过）、目标 `test:visual`（2 通过）、`pnpm docs:check`（10 条）和 `git diff --check`，均通过。一次并行执行 docs 门禁时测试临时目录被清理，序列化重跑通过，不构成产品代码失败。
- 接受强模型最小交付，允许在同一工作树进入 S5 性价比批量测试扩展；S5 整体未收口。S3 来源/字体/视觉准入、P3 发布政策、P4 官方组合、S6 Studio 与 S7 全链路不因此确认或放行。详细证据见 `docs/dev/w16-s5-master-acceptance.md`。

### Round 65（2026-11-05，W16 S5 性价比：批量测试扩展，工作树批，未提交）

- 只新增测试与证据，不改运行时、构建、契约、夹具或保护资产：A 覆盖 85 个 review-only 声明的 SSR 组合（63 indexed / 22 repeat、45 context / 40 works；16 拒收仅读元数据）与 14 个横切场景；B 覆盖资源最小闭包、语言/页面隔离、五 scope freshness、生产拒绝与两次 rename 的旧 dist 字节保护；C 覆盖浏览器顺序/重建、无 JS、增强失败隔离、reduced-motion、basePath、本地 MIME、真实 review 与状态页，并新增 4 张 `s5-batch-*` 视觉基线。
- 总矩阵 126 场景 / 402 用例，既有 S4/S5 覆盖引用、notApplicable、notExecuted 与生产隔离单列。为让 block-runtime 作用域实际发现新 spec，只把 `playwright.visual.config.ts` 的 `testMatch` 扩为 `block-(composed|runtime-batch)`，阈值/视口/设备/workers 不变。
- 门禁：定向 11 文件 199、A+B 390、`pnpm check` 183 文件 2879 通过 + 1 跳过、fixtures 8 通过 + 1 跳过、E2E 12、visual 6、docs 10、`git diff --check` 0；保护树 693/693、registry 0/0/0、lockfile 与 TypeScript 6.0.3 不变。证据见 `docs/dev/w16-s5-cost-evidence.md`、`docs/dev/w16-s5-batch-matrix.json`。
- 不宣布 S5 整体完成或 S6 开工；真实源稿视觉、字体/许可与生产准入仍开放。

### Round 66（2026-11-05，W16 S5 性价比阶段主对话独立验收）

- 主对话独立复跑 A+B 2 文件 390 项、定向回归 11 文件 199 项、`pnpm check`（183 文件、2879 通过 + 1 跳过）、`pnpm fixtures:verify`（8 通过 + 1 跳过）、`pnpm docs:check`（10 条）、目标 E2E 12 项、目标 visual 6 项及 `git diff --check`；全部通过，保留 3 条既有 Studio lint warnings。
- 复算矩阵为 126 个唯一场景 ID / 402 个用例；保护树 693/693 零差异，registry 0/0/0 且 quarantined，lockfile 摘要及 TypeScript 6.0.3 不变。回滚表 13 行含 14 个唯一文件路径，所有 SHA 匹配；报告中的 13 项是行数口径，不是文件数。
- 通过 S5 性价比批量测试子阶段验收；S5 整体仍未收口，S3 来源、许可、字体、人工视觉与生产准入仍开放，不据此宣布 S6 开工。详细记录见 `docs/dev/w16-s5-cost-master-acceptance.md`。

### Round 67（2026-11-05，W16 S6 开工与目录接口决策）

- S6 强模型执行计划先于业务代码建立，按真实 Studio/server/CLI 接口核查确认现有 `/api/templates` 不提供板块或组合清单。用户选择方案 1，ADR-0073 / D-222 登记专用只读目录路由；只有 approved 族与块可列出，quarantined 资产不进入目录，当前 0/0/0 保持空态。
- Studio v2 状态投影需复用 `skill-cli` 既有容错读取，并由包门面转出生产目录装配器；ADR-0074 / D-223 固化公开面与包边界，未引入新依赖或第二套校验。
- 本轮尚未实现 S6 业务代码或完成阶段验收；P3/P4 仍只归属后续发布政策与官方组合上架，不阻断编辑器机制。验证与实施状态以 `docs/dev/w16-s6-strong-execution-plan.md` 和后续阶段证据为准。

### Round 68（2026-11-05，W16 S6 强模型本轮实现与本地验证）

- ADR-0075～0077 / D-224～D-226 补齐显式 v2 项目写权限、用户配方/迁移入口与真实预览挂载；Studio/CLI 复用同一 S4 解析校验，宿主资源根单点注入，不形成 app 反向依赖或第二份参数契约。
- 唯一 PageDraft 接组合/自由搭建、声明参数与绑定、键盘/拖动排序、保 ID 替换、撤销、v2 页面增删复制；旧模板入口改板块与风格，v1只读/明确升级。真实构建队列一次在途加一次最新待构，构建失败不丢草稿并定位控件；预览是同一 SSR 产物。
- pnpm check 195文件2912通过+1跳过；S6浏览器2条（含未保存草稿后退/点击导航保护）与4张视觉比对、桌面8条、fixtures8通过+1跳过。S5渲染浏览器12条和视觉6条回归通过。保护资产693/693、正式黑金0/0/0 quarantined、lockfile/TS/HEAD不变。
- Skill真源6份更新后用既有生成器同步；首次失败、文件职责与精确回滚在 docs/dev/w16-s6-strong-evidence.md。未调用子代理，未提交/合并/推送；等待主对话独立验收，不宣称S6整体完成或放行下一阶段。P3/P4及来源、字体、许可、人工视觉/准入不在本轮替站长裁决。

### Round 69（2026-11-05，W16 S6 强模型阶段独立验收）

- 主对话独立复核 111 文件增量、保护树和精确回滚 manifest；主对话复跑 `pnpm check`、文档、S6 浏览器/视觉、桌面、夹具及 S5 渲染回归均通过。验收记录见 `docs/dev/w16-s6-master-acceptance.md`。
- S6 强模型阶段通过，只放行同一工作树上的性价比测试扩展；S6 整体未完成，S7 不放行。正式 registry 仍空且 quarantined；P3/P4 与来源、字体/许可、人工视觉、生产准入仍按原边界归属后续阶段。

### Round 70（2026-11-05，W16 S6 性价比阶段批量测试执行）

- A/B/C 三个互不重叠写域并行补测已验收 S6 契约：A 服务/API/CLI 6 用例（多生产根隔离、未登记块/未声明变体拒写保字节、关系类问题可存草稿、组合导出双拒绝路径不留部分写入、迁移待定态绑定 root+planId、失效用户配方现状记录）；B 编辑器 8 用例（installComposition 完整语义、v1 只读摘要无编辑控件、参数/绑定更新纯函数语义）；C 浏览器/视觉 4 条 E2E + 2 条视觉（quarantined 族浏览器不可见、旧页只读且字节零变化、复制实例 ID 全新、撤销恢复身份；3 张 `s6-cost-*` 新基线人工核对）。
- 无设计变化、无新增 ADR 与决策编号：全部改动为本轮新增测试/配置/证据文件，外加 `tsconfig.lint.json` include 两行（登记两份新 Playwright 配置进类型感知 lint 工程）。正式 registry 保持 0/0/0 quarantined，保护树 693/693，family/lockfile/TS 不变；`pnpm check`、cost e2e/visual、docs:check、fixtures:verify、`git diff --check` 均退出 0。
- 五条「记录现状，非认可」观察（CLI `--level save` 口径、失效用户配方拖垮整份清单、v2 项目含无 layout 页时严格保存整体拒绝、旧页摘要无样式类排布、多变体块生产装载拒载）记入总矩阵，归属主对话/用户后续评估，均不阻断本阶段；待拍板 0 项。矩阵与证据见 `docs/dev/w16-s6-cost-matrix.json` 与 `docs/dev/w16-s6-cost-evidence.md`。本阶段等待主对话独立验收；S6 整体未完成，S7 不放行。

### Round 71（2026-11-07，W16 S7 工程终验最小闭环，工作树批，未提交）

- 工作树 `w16-s7-acceptance`（detached `ef29e08`）中按原 101 项名单重数：85 adapted / 16 rejected（15 html-reference + 1 selector-global）；机制复跑 101/101、review 构建 85/85，16 个拒收项保持隔离且不进入成功输入。生产准入 101 项阻断、人工源稿视觉 99 项未执行 + 2 项抽样复用，均未记通过。
- 无设计变化、无新增 ADR 或 D 编号：新增 4 个测试文件（迁移恢复单测 6 + E2E 1、G-12 资源计量 4、桌面资源闭包 6）与证据文档；对 `packages/project-io/src/migration.ts` 做一处最小修复——`recovered`/`failed` 状态在恢复入口直接无操作，避免 `failed` 状态重复回滚已恢复的 preimage，语义与既有恢复记录一致。
- 工程验证覆盖真实 CLI/Studio 构建读取、组合安装后编辑、换序/重复实例/重绑、长中文/换图/1-3-18、桌面与手机预览、无 JS/增强失败/零远程请求、v1 只读/v2 升级/故障注入/恢复身份/过高版本拒写；G-12 四预算与桌面资源层实测（B-02 首轮 2.266s/113.3%、终轮 1.884s/94.2%，方差未归因，阈值未放宽）；桌面 dev 壳 8、资源闭包 6、真实打包成功（首败 EPERM，`PSB_ELECTRON_DIST` 目录模式重试）、打包冒烟 401/200/200，三件产物 NotSigned；安装器实跑、SmartScreen、人工开窗视觉未执行。
- 本轮只完成 S7 工程切片，**不宣布 S7 完成或生产放行**：P3/P4 未裁决，来源许可、字体/字形闭包、人工视觉与生产准入继续开放。证据入口 `docs/dev/w16-s7-strong-evidence.md`，逐文件职责与回滚见 `docs/dev/w16-s7-file-delta.json`，性能/桌面记录见 `docs/records/2026-11-07-w16-s7-perf.md` 与 `docs/records/2026-11-07-w16-s7-desktop.md`。

### Round 72（2026-11-07，W16 S7 工程终验最小闭环主对话独立验收）

- 接受 S7 工程终验最小闭环强模型切片；主对话独立复核 16 项增量的 15 个普通文件 SHA、file-delta 外部 manifest 摘要、回滚补丁摘要与反向检查。矩阵为 101 项、12 项 cross-check 全通过；保护树 693/693、black-gold quarantine 0/0/0 与依赖边界不变。
- 主对话复跑 `pnpm check`（200 文件、2950 通过 + 1 跳过）、`pnpm docs:check`（10 条）、`pnpm fixtures:verify`、`pnpm perf:measure`（8 项）、迁移恢复 E2E、S5/S6 目标 E2E/视觉、`pnpm test:desktop` 及版本化打包冒烟，均通过。打包三件产物与 manifest 的大小和 SHA 匹配，签名均为 NotSigned。
- B-02 最新独立复测 1.962s/张（三跑 1.962 / 1.673 / 1.969），记录中的 1.884s 与 1.94s 保留为此前各轮历史数据；开发机不是性能规格基准机，波动未归因，不作稳定性能或发布判定，也不改阈值。
- 仅接受工程切片，**S7 全链路、W16 终验及生产放行仍未完成**：P3/P4、来源许可、字体/字形闭包、人工源稿视觉、生产准入和安装器/SmartScreen 人工验收仍开放。下一步仅可在用户明确工作树绝对路径后准备 S7 性价比测试与证据扩展。验收证据见 `docs/dev/w16-s7-master-acceptance.md`。

### Round 73（2026-11-08，W16 S7 P3/P4 保守方向正式化，文档批，未提交）

- 按站长已确认方向新增 ADR-0078 / D-227、D-228：P3 旧项目维持只读、v2 升级必须显式确认、兼容窗口与退场条件明确前不移除 legacy 读取入口或必要历史资源；P4 来源、许可和资产审核完成前不发布官方组合名单，生产 registry 保持 `quarantined` / 0 compositions。
- 冻结规格只做最小同步：`data-model.md` §11.3 第 5～6 条固定 P3 只读、显式升级、读取入口保留与未定窗口的发布阻断；`template-contract.md` §16.3 固定 P4 组合名单门槛，并交叉引用 P3 的 legacy 入口退场条件。
- 本轮只改文档与索引，不改代码、测试、registry、四棵保护树、性能阈值或依赖；未重跑性能，未判定 B-02，未开放生产准入。S7 整体仍未完成，W16 终验与生产放行未发生。证据与回滚见 `docs/records/2026-11-08-w16-s7-p3-p4-policy-工作树手记.md`。

### Round 74（2026-11-16，W16 S7 P3 显式迁移与恢复最小闭环，单树三里程碑，未提交）

- 按用户 AAAA 授权实现 Q05/Q06/Q07 四项决策：迁移 preimage 落 `migrations/<id>/preimage/`（事务 manifest 以 `preimageBase` 兼容旧 `.txn` 现场）；审计落盘后经 git-service 新增的隔离 index 原语（`gitCommitPathsIsolated` / `gitFindRecordedCommit`，经 project-io 的 `MigrationHistoryAdapter` 注入，包边界不变）自动生成专属迁移提交；Studio 新增 `/api/migration/inspect`（只读）与 `/api/migration/recover`（显式确认，锁内二次校验）与界面恢复入口。
- 第三种编辑在覆盖前对事务清单全量预检，收集全部冲突后整体阻断；新增诊断 `migration.edit_conflict` 按 §12 闸门登记（ADR-0079 + diagnostics.md §6.12 + core-schema/validation/i18n 三处镜像，61→62 条）。
- 同轮文档同步：`project-layout.md` §15 的既有要求在本轮实现（规格零改动）；`studio-http.md` §3 增两行；ROADMAP §2/§4.5 进度；实施计划 `docs/dev/w16-s7-p3-migration-recovery-closure-plan.md` 与 ADR-0079。
- 验证：全量 `pnpm check` 228 文件 3284 通过 + 1 跳过（基线 226/3261+1 的精确增量）；原六文件组合 45 通过；相邻 git-service/lock/atomic 与 G09/G14 回归 101 通过；Studio 生产构建通过；隔离浏览器界面实跑「检测→第三种编辑阻断→处理后确认恢复→历史失败（身份缺失）重试→真实专属提交」全循环通过。跨机恢复仍记 unknown，Q08/P4/兼容退场归属不变，G05/G06/G07 整体、G14/G09 整体、G01/S7/W16 与生产门禁不由本片关闭。证据与回滚见 `docs/records/2026-11-16-w16-s7-p3-migration-recovery-closure-工作树手记.md`。

### Round 75（2026-11-17，W16 S7 P5 本地示例资产与系统字体闭环，单工作树，未提交）

- 按用户确认的三条方向（ADR-0080 / D-230、D-231）：新增 `@psb/templates/block-derivation` 子路径（postcss 系统字体栈替换 + parse5 本地 SVG 图标替换，逐声明/逐元素、未知 token 整体失败、派生确定性可复核），物化 85 块派生资产与完整清单到 `apps/site-runtime/review-assets/system-fonts/`（review-only 壳页标注，不进生产 loader/registry）；新增 `examples/local-photo-site/` 独立示例项目（54 张本机生成图全量来源清单、≥12 张预览级派生接入、首页/组照/详情三页面角色走既有正式模板与 `runBuild`，源目录只读）。
- 验证：派生/示例定向单测、断网浏览器实跑（示例图全解码、无外网请求、无裸 token、无横向溢出、无关键报错）、六块双视口视觉专属基线、Studio 构建与桌面打包路径实测、保护面 693 文件硬值与 registry 0/0/0 终态复核；计数对账与命令 EXIT 见 `docs/dev/w16-s7-p5-local-media-fonts-evidence.md`。
- 边界：四保护树与冻结规格零改动；来源/许可/人工视觉继续开放；S7/W16 不由本片关闭，生产 registry 保持 `quarantined` / 0/0/0。

### Round 76（2026-11-19，W16 首发范围与唯一现行板块架构）

- 站长确认旧格式只用于开发、不是已对外推广的版本；[ADR-0081](adr/0081-w16-first-release-single-project-format.md) 记录首发直接新建板块项目，取消以历史兼容窗口阻断首发，不撤现有数据保护，不改素材准入。
- 阶段顺序与完成情况只见 [路线图](ROADMAP.md)，本轮不改产品代码。

### Round 77（2026-11-19，首发安装版、源码与本地 AI 的使用边界）

- ADR-0082 / D-233 确认安装版独立初始化、一应用多站单会话、站点 Skill 随目录、工具命令能接手，同一项目格式不因安装渠道改变。无预装 Git 约束安装版，不把开发工具链当首发用户前置。
- 记录已定目标和验证口径，未改产品或批准发版；进度见 [路线图](ROADMAP.md)。

### Round 78（2026-11-19，W16 F1-02 源码命令接通 v2 内容创建，单工作树，未提交）

- ADR-0083 / D-234：只放行 `content collection create` 与 `content work create` 在严格合法 v2 上写内容文件，`content list/show` 读 v2；`project.json` 字节不变，`SUPPORTED_SCHEMA_VERSION`、`versionGate`、`resolveWritePermission` 默认用途与其他写动作不变。
- 实现：`packages/skill-cli` 新增 v2 读盘层（严格项目校验 + 容错内容层）与门内 `block-project` 取锁分支；`scripts/psb.mjs` 修正 `--assets` 只对 `init` 作路径改写。真实隔离站完成 collection → single → series → list/show → 重开 → check 链路，只读零写入、`--no-commit`、拒绝矩阵与中途失败补偿均验证；候选未提交，验收见证据文档。
- 边界：不改冻结规格原文、不动四棵保护树与依赖锁；删除/撤下/取回/link/导入/Studio/桌面/切站/预览导出仍不接替，S7/W16 不由此关闭。

### Round 79（2026-11-20，W16 Stage B Studio 导入放行 v2 素材链，单工作树，未提交）

- ADR-0084 / D-235：仅放行 `POST /api/import/apply` 在严格合法 v2 上经锁外 `block-project` 用途写素材链（原件复制、最小档缩略图、`content/assets.json` 整份重写）；scan/thumb 只读不变，v1 / 未知版本 / 坏文件 / 他人锁四条拒绝路径行为原样；锁内 `importWriteGate` 保留为「锁外判 v2 → 锁内换盘」窗口的第二道防线。D-234 的「不放开导入」边界自本决策起放宽为 Studio 导入一项。**本条初稿中的「可选单图作品」「失败补偿两分口径」经 Stage B 独立验收判定不通过，由 Round 80 返修取代。**
- 实现：`apps/studio/src/server/import.ts` 的 `applyImport` 锁外读盘选锁用途（与 state.ts 保存门同款、锁外读盘带接错保持坏文件 `env` 信封不变）；守卫测试两段 v2 断言翻转、`import-algorithm.test.ts` 文件头注释更新、新增 `import-v2-apply.test.ts`（真实锁成功路径 / 空批次 / 重复 / 他人锁 / 失败补偿 / 锁内外读盘窗口）。
- 边界：不改冻结规格原文与 `studio-http.md`（路由与载荷形状不变）、不动 `packages/*`、桌面与其余 Studio 写路由；Studio 素材库/素材详情/建作品/建合集读取层在 v2 仍断（属后续范围），S7/W16 不由此关闭。候选未提交，Stage B 未通过。

### Round 80（2026-11-20，W16 F1-02 Stage B 返修：导入只导照片、原件字节校验、自动记录，单工作树，未提交）

- ADR-0084 / D-235 更正：导入只导照片，`createWorks` 唯一合法值 `false`（缺失/`true` 在取锁前 `usage` 拒绝），界面不再提供建作品开关，`imported[].workId` 恒 `null`；作品由 D-234 的 CLI 在导入后创建。
- 原件完整性：已有原件只有在「普通文件且实算 SHA-256 与索引指纹一致」时才复用，不匹配 `precondition / invalid-state`、不覆盖；新复制经 `.<sha>.importing` 临时名 + 复制后实算 + 改名后实算；源文件复制期间变化按 `env / io-error` 拒绝并清理临时文件；重复分支先复核索引原件的存在、大小与 SHA-256。旧稿「坏字节仍在即自愈」结论作废。
- 正式历史：导入成功且索引确有新增时，以隔离临时 index 追加一笔只含 `content/assets.json` 的提交（`psb studio import: 导入 N 张照片`）；重复导入与空批次零提交；提交失败回滚索引到导入前字节。`gitCommitPathsIsolated` 不夹带用户既有暂存。
- 门禁：ESLint、依赖检查与文档检查的排除从整个 `review-assets` 收窄到 `review-assets/<候选>/00-round-start/tracked-copy/**` 与 `*-excerpt.md` 快照副本；证据报告/日志/清单继续受检，旧证据字节不动。
- 测试：新增 `import-original-integrity.test.ts`（4）与 `import-history.test.ts`（4）；重写 `import-v2-apply.test.ts`（7）与相关用例（algorithm 9 / write-guard 14）；真实隔离 v2 新站跑浏览器扫描导入 → CLI 单图与组照 → 重启读回 → `git show` 同版本素材可解析。故障注入只证明注入点之后的补偿路径，不等同断电/崩溃恢复证明。候选未提交，待独立验收。

### Round 81（2026-11-20，W16 F1-02 Stage B 第二轮返修：Git 边界与失败分界，单工作树，未提交）

- ADR-0084 §6 / D-236：只写站点自有仓库。`gitCommitPathsIsolated` 提交前新增 `assertOwnRepository`；新增只读 `gitPreflightIsolatedCommit`（自有仓库 → HEAD → 真实 `index.lock` → `content/assets.json` 无暂存/工作目录改动）。站点没有自己的 `.git`、上级目录是仓库时提前拒绝，父仓 HEAD/index/暂存/文件零变化。
- 失败分界：`GitIsolatedCommitError` 带 `headUpdated` 与 `commitId`。HEAD 更新前失败回滚索引并报 `env`；HEAD 更新后真实 index 刷新失败**不回滚、按成功返回**；`verify-failed` 不回滚但报 `env`；`head-moved` 只回滚本次索引，不 reset、不删他人锁、不覆盖外部提交。
- 脏路径预检：`assets.json` 自身已暂存或仅工作目录有改动 → `precondition / invalid-state`（path=`content/assets.json`），零写入零提交；其他路径已暂存不拦、不夹带、提交后仍保留。
- 测试：`commit-isolated` 17、`import-history` 10、`import-v2-apply` 7 共 34 例新增/改写通过；其余导入 5 文件 36 例、迁移原调用方 5 文件 39 例全过。隔离站复跑预置锁、父仓、两类脏索引与「其他路径暂存」四类场景；真实浏览器导入 → CLI 单图与组照 → 同版本引用 → 重启读回复跑通过。
- 证据：`apps/site-runtime/review-assets/w16-f1-02-stage-b-repair-2/`（新证据另存）；旧报告、首败、P1–P5 与验证日志只读保留。P5 以真实前像 `docs/README.md`（SHA-256 `2f2cd4ec…`）另封补正包，正反向逐字节复核。候选未提交，待独立验收。

### Round 82（2026-11-20，W16 F1-02 Stage B 第三轮返修：HEAD 后安全收尾与路径四态，单工作树，未提交）

- ADR-0084 §7 / D-237：HEAD 更新后不再把「真实 index 刷新失败」当成功。`gitCommitPathsIsolated` 对 `update-index` 只在 `index.lock` 冲突时有界重试（50/150ms，共三次），成功后用 `diff --cached --quiet` 与 `diff --quiet` 校验三方一致；失败带 `indexRefreshFailed=true`。接口返回 `env`、不回滚已提交索引，并写 `.txn/studio-import-pending.json`。
- 自愈：新增 `gitAlignIndexToCommit`（提交必须是 HEAD 祖先 → `ls-tree HEAD -- path` → `update-index --add --cacheinfo` → `diff --cached --quiet`）。下一次导入预检开头消费标记并对齐真实 index，成功删标记，失败保留并报 `env`；普通用户只需重试导入。
- 四态判定：`gitPreflightIsolatedCommit` 区分「不存在（允许首次导入）／存在未跟踪（`path-conflict`）／已跟踪干净（允许）／已暂存或未暂存修改（`path-dirty`）」，后两者都映射 `precondition / invalid-state`，发生在复制原件与写索引之前；写索引前再做一次同样预检（TOCTOU）。
- 测试：`commit-isolated` 22 例（含持续锁重试、验证命令失败、未跟踪拒绝、`gitAlignIndexToCommit` 自愈/非祖先/路径已消失）、`import-history` 12 例（含 HEAD 后失败→env+标记→解除锁重导自愈、未跟踪同路径拒绝、TOCTOU、外部 HEAD 变化）与其余导入文件共 10 文件 98 例全过；真实链空站浏览器导入 → 故障注入 → 解除锁重导自愈 → 批量导入 → 外部提交后继续导入 → CLI 单图与组照 → 逐提交审计 → 重启读回。
- 证据：`apps/site-runtime/review-assets/w16-f1-02-stage-b-repair-3/`；修复前复现、旧报告、旧补丁与前两轮封存只读保留。候选未提交，待独立验收。

### Round 83（2026-11-20，W16 F1-02 Stage B 第四轮返修：待对齐状态不可绕过/不可覆盖，单工作树，未提交）

- ADR-0084 §8 / D-238：待对齐标记升 v2，`GitIsolatedCommitError` 带提交前真实 index 快照 `indexBefore`（`git ls-files --stage -z -- <paths>`）；`gitAlignIndexToCommit` 新增 `expectedIndex`，只在待对齐提交仍是 HEAD 祖先、HEAD 与该提交目标路径条目一致（或 index 已对齐）、当前暂存条目仍等于 `indexBefore`、工作目录 `hash-object` 等于 HEAD blob 时一次 `--cacheinfo` 对齐，否则 `path-conflict` 保留现场；不碰工作目录、HEAD 与他人锁。
- 共享门：新增 `packages/skill-cli/src/import-pending.ts`（标记读写、`reconcilePendingHistory`）；`content collection create` / `content work create` 在读写前调用，`commitChanges` 在 `git status` 前兜底；冲突映射 `precondition / invalid-state`（`content/assets.json`，退出 2），Git 层失败映射 `env`（退出 4）。Studio 导入预检改用同一模块。
- 测试：`import-history` 17 例、`commit-isolated` 28 例、新增 `content-pending-gate` 5 例；定向与迁移原调用方 6 文件 49 例全过。修复前两条阻断在隔离站复现并封存，修复后 B1 两条变体、B2 与 C1–C7 对照在最终代码上重跑全过；真实链空站浏览器导入 3 张 → 默认 CLI 建合集与两个作品 → 5 笔提交逐笔审计（无 `D content/assets.json`、作品引用与同版本 `assets.json` 一致）41/41 通过。
- 证据：`apps/site-runtime/review-assets/w16-f1-02-stage-b-repair-4/`（含 `00-round-start` 基线快照、两条修复前复现、`20-fixed`、`21-final` 复跑、`22-realchain`、`30-gates`、`40-patches`）；旧报告、旧补丁与前三轮封存只读保留。候选未提交，待独立验收。

### Round 84（2026-11-21，W16 F1-02 Stage B 第五轮返修：真实 index 条件写入，单工作树，未提交）

- 独立验收指出的并发缝隙在隔离站复现并封存（真实 Git 垫片，两条时序）：正常导入收尾的第一次真实 index 写入遇他人 `index.lock` → 持锁方在同一窗口内完成对同一素材索引的新暂存 → 产品下一次尝试覆盖该版本并返回成功；待对齐恢复的第一次 `--cacheinfo` 写入同理。修复前两条时序均观察到「导入 `ok:true`、用户暂存被覆盖、暂存区清空」。
- ADR-0084 §9 / D-239：产品对真实 index 的全部写入改为条件写入——先独占创建 `.git/index.lock`（被占用让位，保持 50/150ms 有界重试，不删他人锁），持锁状态下用 `git ls-files --stage` 证明目标路径的预期旧值仍成立（收尾 = 提交前快照；对齐 = 已验证遗留条目；无条目 = 必须仍未跟踪；未合并条目不成立），再把基于已验证状态的影子索引经 `update-index --cacheinfo` 更新后原子改名安装；预期旧值不成立 → `path-conflict` 保留用户暂存/工作目录/已有提交/待对齐现场并明确阻断。收尾写入内容改取提交树 `--cacheinfo`（不再按工作目录 `--add`），工作目录漂移由既有三方校验拦截。不加重试次数、不做锁外取证。
- 测试：`commit-isolated` 32 例（新增收尾/对齐锁窗口内持锁方暂存两条阻断 + 两条无人改变现场对照）、`import-history` 20 例（新增收尾窗口与恢复窗口两条链路：阻断、用户版本保留、撤销后安全自愈零新提交）、`content-pending-gate` 5 例；定向与迁移原调用方 8 文件 100 例全过。
- 证据：`apps/site-runtime/review-assets/w16-f1-02-stage-b-repair-5/`（开工快照、修复前两条时序复现 `10-repro-a`/`11-repro-b`、修复后 `20-fixed` 与六场景真实验证链 `21-fixed-chain` 59/59、`30-gates`、`40-patches` 含 P5 文档补正包）；旧报告、旧补丁与前三轮封存只读保留。候选未提交，待独立验收。
- 锁所有权修补（独立验收复核发现的窗口）：条件写入 rename 安装成功的那一刻即结束对旧锁路径的所有权（`installed` 标志），清理只删除「自己创建且尚未改名安装」的锁，绝不按同名路径删除或改写下一位写入者独占新建的锁；独占建锁的让位有界重试与其余条件写入语义不变。红证（前像清理删除他人新锁）与绿证（两条路径的红绿用例 + 定向回归）见 `apps/site-runtime/review-assets/w16-f1-02-stage-b-repair-5/50-lock-ownership/`。

### 整站模板（2026-11-30）

D-273～D-275 将整站搭配、现有站点默认资源与板块资源引用拆开。详情见 [ADR-0091](adr/0091-site-template-recipes.md)。

D-276 统一了默认命令与显式空白站的初始化行为。详情见 [ADR-0092](adr/0092-default-init-blank.md)。

### Round F1（2026-12-16，模板库自然比例缩略图、统一实时预览与三层渐进式换风格底座）

- **自然比例缩略图与零摘要漂移**：升级 `scripts/capture-block-thumbs.mjs` 以 `1280×800` 视口按自然高度 `[120, 2200]` 截取并输出 `640px` 宽 WebP（597 块 / 616 变体 / 1,232 张全量重截），同时实现 `parseWebpDimensions` / `readBlockThumbDimensions` 并于 `GET /api/blocks` 附加可选 `thumbSizes`，保持 `block.json` 与三级摘要零变动。
- **统一实时预览与整站起手目录**：在 `/api/blocks/preview*` 下新增 `?source=sample|site` 真实站点叠加层、组合多块预览 `/api/blocks/preview-composition/:familyId/:compositionId`、起手首页预览 `/api/blocks/preview-starter/:templateId` 与无项目只读 `/api/site-templates`。
- **三层渐进式换风格与回退快照**：保留 `POST /api/save` 对 `site.styleFamily` 只读保护，新增 `POST /api/site/style-swap`（`theme-only` / `remap-blocks` / `rebuild-starter`）、`GET /api/site/style-swap/snapshot` 与 `POST /api/site/style-swap/restore`。详情见 [ADR-0107](adr/0107-template-library-natural-thumbs-and-progressive-style-swap.md)。

### Round F2（2026-12-17，一级「模板库」界面、多维筛选瀑布流与三设备独立弹窗）

- **一级入口与四语平权**：`@psb/ui-kit` 新增 `templates` 图标，路由与左侧主导航在 `pages` 后新增第九主入口 `#/templates`（支持 `?tab=sites|pages|blocks|custom`）；同步补齐 `zh-CN` / `zh-TW` / `en` / `ja` 四语文案与 `TEMPLATE_LIBRARY_TABLES`（保持 `en` 零中日文字符）。
- **瀑布流与多维筛选**：`apps/studio/src/ui/features/template-library/` 新增纯计算与筛选层（`masonry-layout.ts` / `template-filters.ts` / `template-prefs.ts`），实现 `1/2/3` 列最短列优先瀑布流、`1:1.3` 长图柔和淡出截断、`0px` 无缝整页叠加卡片、照片特点矩阵及分批渐进加载。
- **可复用独立弹层**：抽离 `DevicePreviewModal`（`1280×800` / `768×1024` / `390×844` 等比外框、`示例图`/`我的照片`、`dark`/`light`）、`TargetPagePickerModal`、`CreatePageFromTemplateModal`（显式选择「显示在顶部菜单」或「仅作独立页面」）与 `StyleSwapDialog`（三档切换 + 顶部快照恢复横幅），为后续 F3 页面编辑器复用做好隔离准备（本轮保持 `BlockEditorView.tsx` 不变）。

### Round F3（2026-12-17，页面编辑器统一预览、换风格与左栏板块流升级）

- **统一多设备预览与三档换风格**：在 `BlockEditorView.tsx` 与 `BlockLibrary.tsx` 中移除旧版 `<dialog data-psb="tpl-preview-modal">`、`SideDialog` 静态预览及 `TemplateSwapCard` 弹层挂载，统一接入 F2 沉淀的 `DevicePreviewModal`（支持 `block` / `composition` / `starter` 三类目标与收藏联动 `template-prefs.ts`）与三档 `StyleSwapDialog`（懒加载 `client.siteTemplates()`）；`CompositionPicker.tsx` 新增可选 `onPreview` 图标按钮，保持原有添加/替换组合按钮与确认弹窗不变。
- **左栏「板块」统一、自然比例缩略图与舞台快捷入口**：`router.ts` 保持无参 `templateLibraryHash()` 返回 `#/templates` 且显式 `templateLibraryHash('blocks')` 返回 `#/templates?tab=blocks`；左栏新增「全部模板 ↗」跳转桥接、「已收藏」筛选切换与卡片心形收藏，缩略图框按 `getBlockThumbDimensions` 夹持高宽比 `[0.34, 1.15]` 顶对齐展示，消除强制 `16/10` 裁切；`DevicePreviewCanvas.tsx` 支持 `stageFooter` 在编辑画布正下方提供 `+ 插入板块` 快捷聚焦入口。
- **顶栏图标与四语大白话对齐**：为 `editor-theme-shortcut` 增配调色盘矢量图标并保留 `全站外观` 文案；同步更新 `EDITOR_COPY` 与 `BLOCK_EDITOR_TABLES` 四语（对齐 `切换风格`、`作品展示页`/`关于与联系`/`自定义页面`），清零页面编辑器旧行话残留并增补 `page-editor-f3-unification.test.tsx`。

### Round F4（2026-12-17，模板库与页面编辑器全链路 E2E、Windows 打包实机验收与阶段收口）

- **E2E 导航基线同步与 F1–F3 全链路闭环测试**：同步更新 `studio-smoke.spec.ts`、`ai-hub.spec.ts` 与 `desktop-shell.spec.ts` 左侧主导航 9 入口断言；新增严格自隔离的 `tests/e2e/template-library-and-editor.spec.ts`（`os.tmpdir()/psb-f4-e2e-*`、临时 Vite 构建产物与 `createStudioServer({ port: 0 })`），完整覆盖 9 入口 → 4 页签切换 → 展开筛选矩阵与自然高度瀑布流 → 滚屏回到顶部 → `DevicePreviewModal` 三端/双底色/双源预览 → `TargetPagePickerModal` 加块 → `CreatePageFromTemplateModal` 建页进编辑器 → `全部模板 ↗` 桥接、夹持高宽比、收藏联动、`+ 插入板块`、预览插块与三档 `StyleSwapDialog` 切换及 `tpl-restore-btn` 一键还原。
- **Windows 桌面打包态真机验证与收口文档**：完成 `package:dir`、`smoke:packaged`、`pnpm test:desktop`（14 通过 + 2 安装候选条件跳过）与仓库外临时副本 `LightStudio.exe` 真机启动实测（含 `installPreviewToken` 预览鉴权、`640px` 自然缩略图、桌面/手机实时预览 iframe、页面编辑器与三档 `StyleSwapDialog` 四张截图及零控制台/页面/HTTP>=400 报错）；同步更新 `docs/ROADMAP.md`、本文件与 `docs/records/2026-12-17-f4-工作树手记.md` 并执行全仓门禁。

## 14. 建仓前准备清单（G-01～G-12）
**读法**：这 12 项是「写代码之前必须有、且写完即冻结」的设计物。冻结的意思是——后续要改，必须新增一条 ADR 说明为什么改，而不是就地改。

**排序原则是依赖，不是重要性**：数据模型不定，目录契约写不实；目录契约不定，产物契约与诊断表没有落点；接口签名不定，门禁写出来也没东西可检查。

### 14.1 清单

> **状态（2026-10-18，Round 18 更新）**：12 项 **全部就绪**——11 项 `status: frozen` 的契约：G-01 / G-02 / G-08、G-03（50 code）/ G-04（12 规则）/ G-05（模板契约）、G-06（命令面）/ G-07（13 包）/ G-09（测试策略）、G-10（工具链，Round 14）、G-12（性能预算，Round 18，`ADR-0014`）；外加 G-11（治理，Round 13，`living` 但内容定稿）。三份后补的规格共 24 条待确认（S-Q 7 / P-Q 7 / TS-Q 10）已全部裁决并入正文，分别由 ADR-0003 / ADR-0004 / ADR-0005 与各文件「已关闭的待决项」一节承载。索引与依赖图见 `docs/specs/README.md`。G-10 的配置文件随阶段 0 建仓生成（Round 15 已生成并验证：`pnpm check` / `pnpm docs:check` 全绿）；G-12 的测量脚本与首条基线记录排在阶段 1 收尾之后（P3/P4 已完成，脚本进阶段 2 首轮；预算本身已冻结，不带脚本也能判「这版变慢了」）。

| # | 准备项 | 产出物（写在哪） | 不先做的后果 | 批次 |
| --- | --- | --- | --- | --- |
| G-01 | **数据模型** | `docs/specs/data-model.md` + `packages/core-schema` 的 zod 定义：Work / Series / Frame / Page / Module / Address / ProjectManifest | schema 会被实现倒推成「好写的样子」，然后四处漏字段（M04-R02 的一图多组照、M08 的地址联动都会在这里破） | 1 |
| G-02 | **用户项目目录契约 v1** | `docs/specs/project-layout.md`：`project.json` 字段表、`content/` 布局、`assets/` 放什么、`.drafts/` 语义、`.lock` 语义、`schemaVersion` 迁移位 | 目录一旦被用户数据填充就几乎不能改；这是**唯一改一次要写迁移器**的文件 | 1 |
| G-03 | **诊断 code 表** | `docs/specs/diagnostics.md` + `packages/i18n` 的 code 目录：`{ code, severity, params[], 文案键 }`，先 20–30 条 | 规则里会开始拼中文句子，换语言要重写规则（C-12 已列此坑） | 2 |
| G-04 | **分级检查规则清单** | `docs/specs/checks.md`：12 条左右的规则，每条写「读什么 → 判什么 → 输出哪个 code → 结论过期条件」 | 「检查」会变成一个越来越大的 if 块，且无法回答「哪条结论因为什么过期了」 | 2 |
| G-05 | **模板运行时契约** | `docs/specs/template-contract.md`：模板如何声明模块、插槽、令牌消费、预设清单（≥5 套） | 模板格式会被第一套模板绑死，后面 4 套要重写 | 2 |
| G-06 | **Skill 命令规范** | `docs/specs/skill-commands.md`：命令面 = 5 条业务命令 + `session` 组；参数校验、退出码表、`.lock` 语义、幂等断言 | Skill 与 agent 会各自发明参数，兼容性无从验证（PRD 明确三 agent 兼容未验证） | 2 |
| G-07 | **13 个包的接口签名** | 每个包 `src/index.ts` 的导出清单 + `docs/architecture/packages.md` | 包边界门禁能跑，但「谁导出什么」靠实现决定 → 循环依赖从这里长出来 | 3 |
| G-08 | **构建产物契约** | `docs/specs/build-output.md`：`dist/<locale>/` 结构、`site-manifest.json` 字段、`sourceFingerprints` 算法 | 结论过期判断、部署迁移、撤回都会各自实现一套指纹 | 1 |
| G-09 | **测试策略** | `docs/dev/testing.md`：三层分工（单元 / 契约 / e2e）、minimal–typical–broken 三样本、10 条必测 e2e、结论过期的注入法 | e2e 会长成「截图冒烟」，而真正要防的是迁移与过期判断 | 3 |
| G-10 | **工具链与版本锁定** | `docs/dev/toolchain.md`（已冻结，305 行）+ 建仓时生成的 `package.json` `engines` / `packageManager` / `.npmrc` / `tsconfig.base.json` / `eslint.config.mjs` / `prettier.config.mjs` | 版本漂移没人认领：本机能跑、CI 换台机器就挂（`@types/node` 与运行时大版本不对齐是最典型的一种） | 3（文档已冻结，配置随建仓生成） |
| G-11 | **仓库治理** | `CONTRIBUTING.md` / `GOVERNANCE.md` / PR 模板 / `CODEOWNERS` / 分支与 release 步骤 | 第一个外部 PR 到来时才开始定，会被迫接受别人的默认 | 3 |
| G-12 | **性能预算** | `docs/specs/performance.md`（**已冻结 2026-10-18，Round 18，`ADR-0014`**）：导入 50 张 ≤90s、单图派生 ≤2s、内存峰值 ≤1GB、预览首屏 ≤1.5s，附基准机与测量口径 | 没有预算就没有「这版变慢了」的判断，优化永远排不上 | 3（已完成） |

### 14.2 三批交付

- **批 1（契约核心，G-01 / G-02 / G-08）**：这三项互相咬合，一起写才不会自相矛盾。产出后架构基本定形，可以开始建仓但还不写业务代码。
- **批 2（规则与对外接口，G-03 / G-04 / G-05 / G-06）**：规则、诊断、模板、Skill 四者共享同一批 code 与同一套参数约定，分开写必然漂移。
- **批 3（工程配套，G-07 / G-09 / G-10 / G-11 / G-12）**：可以边写骨架边补，但**不得晚于阶段 1 结束**。

### 14.3 每项的验收写法

准备物和代码一样要验收，否则会写成「看起来完整」的散文。四项验收标准：

1. **能反向生成**：G-01 的 zod 能生成 TS 类型且 `z.infer` 通过 `tsc`；G-08 的 manifest 字段能从一次真实构建里填满。
2. **能被脚本检查**：G-03 的每个 code 在文案目录里必须存在；G-04 的每条规则必须绑定至少一个 code。
3. **有反例**：每个准备物至少举一个「这样写就是错的」的例子，否则读的人不知道边界在哪。
4. **有冻结日期**：每条写「冻结于 YYYY-MM-DD」，未来改它时才知道要开 ADR。

### Round 85（2026-11-21，W16 F1-B M3 本地导出接通 v2：ADR-0085 / D-240，单工作树，未提交）

- **议题**：F1-B 任务书第 4 步「构建导出」——把合法 v2 站的本地打包接通：CLI `psb export` 与 Studio `/api/export` 共用 `runExport` 单一实现（ADR-0050 §2.2），v1/未知版本按首发策略拒绝，缺正式产物/只有预览缓存/输出冲突/产物过期逐条实测，ZIP 解包断网离线复验自足，零夹带零覆盖。
- **结论**：登记 [ADR-0085](../docs/adr/0085-local-export-v2.md) / D-240——仅 `schemaVersion=2` 放行（v1/未知/未来退 6，读不出版本退 2）；打包范围收窄为正式语言目录（`build-index.json` 与 `.preview/.trash/.staging` 不进包，review 不进导出在导出面落点）；打包前经 `planBlockLocale`（与构建同一账本口径，正式口径不传 previewBasePath）重算 manifest 指纹比对，不 fresh 即 `invalid-state` 拒绝；Studio 侧拒绝路径清理空 `exports/` 目录、成功后幂等补 `.gitignore` 的 `exports/` 行（CLI 侧归属仍开放）。ARCHITECTURE §2 追加 D-240；build-output.md §15.2 与 skill-commands.md 命令表随 ADR 增补；studio-http.md §3 载荷形状零改动。
- **实现**：`packages/skill-cli/src/commands/export.ts` 重写版本门/范围/新鲜度；`compose/index.ts` 导出既有指纹实现；Studio `export.ts/state.ts/routes.ts` 服务层三点；`export-state.ts/PublishPanel.tsx/messages.ts` 文案查表映射。
- **验证**：M1/M2 同站真实链——CLI 导出与真实界面导出双包 10 条目逐字节一致（整包差异仅 DOS 时间戳=调用时刻，可复算）；离线复验解包后本地静态服务 + Playwright 拦截非本地请求计数 0、入口页 200、三张绑定照片 200（含组照成员呈现=最后一次保存痕迹）、块顺序 [m1-grid-b, m1-hero-a]、产物零外链（唯一命中为 sitemap 命名空间标识符）、file:// 冒烟附加；拒绝矩阵 v1/未来/缺产物/只有预览/review 清单/过期/--out 占用/他人锁照常逐条实测；防夹带断言全绿；导出前后四指纹逐字不变（页面 0b9635f3、站点顶端 2eaf0a4、dist/zh 92083065、四保护树 e63840ce）。三段首败（UI 令牌环境变量、`fs.rm` 缺 recursive 的 EISDIR、新鲜度口径误用全量 sourceFiles——真实对照锁定页依赖账本口径后修复）全程留档。门禁：`pnpm check` 单测 3,482 过 / 1 失败（唯一失败为既有 local-photo-manifest 基线）、`pnpm docs:check`、`git diff --check` 全过；补丁正反向应用与 17 个跟踪文件逐字一致验证全绿。证据：[review-assets/w16-f1b-m3-export-offline](../apps/site-runtime/review-assets/w16-f1b-m3-export-offline/REPORT.md)。
- **边界**：候选未暂存未提交未合并未推送；不放开 v1 导出、不自动构建、不动预览/正式分离、不加诊断 code、不改 studio-http.md §3；CLI 侧 `.gitignore` 行归属（ADR-0037 §6.4）仍开放；S7/W16 不由此关闭。
- **收口轮补充（2026-11-21）**：M3 曾把 v2 导出口径就地写入冻结规格（build-output.md §15.2、skill-commands.md §2 export 行）；收口轮已把这两处还原为 M3 前的实际继承字节（往返核验证明 M3 之后无人再动），契约细节归属 ADR-0085 §7（「契约细节以该 ADR 为准、冻结规格待正规流程再落」）；M3 证据目录两份 .ts 测试副本归档为 `.ts.txt`（原字节副本封存于 `w16-f1b-closure-1/90-sealed-ts/`）。证据：`review-assets/w16-f1b-closure-1/`。

### Round 86（2026-11-22，W16 F1-B 首页批契约先行：ADR-0086 / D-241～D-242，单工作树，未提交）

- **议题**：F1-B 首页批 S0——按仓库红线「冻结文件不得就地改；要改先开 ADR 并在 §2 追加 D 编号」，在一切代码之前落首页行为契约：init 默认首页骨架（D-241）与页面接任首页 = kind 交换语义（D-242）。设计输入是站长已确认的五条产品规则（新建 v2 站自动带可编辑首页骨架、合适普通页可接任且原首页保留不丢内容、单张作品详情与合集不可接任、首页只是入口角色且默认首页不伪造公开内容、detail-preset 是详情版式预设不是普通页面）与 closure-1 REPORT §7.2 实测缺陷（空站 `/zh/` 与 `/zh/index.html` 均 404）。
- **结论**：登记 [ADR-0086](../docs/adr/0086-w16-f1b-homepage-default-and-succession.md) / D-241～D-242。路线取舍：选定路线甲（页面类型转换，kind 交换 + 地址换绑——零新增字段、零 schema 变化、既有全部 kind 消费面自动跟随新首页）；放弃路线乙（`ProjectV2.homeId` 项目级指针——kind 不可能退役，留 kind 又加指针是双真相必然分叉，冻结模型变更横跨五层）。ARCHITECTURE §2 追加 D-241/D-242；`studio-http.md` §3 增加 `POST /api/content/page/:id/set-home` 路由行并 §5 补「首页角色由 kind 承载，接任路由是唯一换绑写入口」；`skill-commands.md` §5.1「不写」条款与「写」清单按 ADR 依据最小同步（Page 仅限一张默认首页骨架）；`data-model.md` §6.2 追加两条要点（home=站点入口角色；接任=kind 交换 + 入口语言地址换绑）；`ADR-0081` / `ADR-0083` 末尾各追加一行状态更新（只追加不改字句）；`docs/README.md` 决策记录段补 ADR-0086 索引行。`project-layout.md` / `build-output.md` / `checks.md` / `diagnostics.md` / `template-contract.md` 零改动；`.agents/skills/` 实查无冲突表述、零改动、version.json 不动。
- **边界**：本条只登记契约与架构取舍——init 默认骨架、接任服务层与路由、界面行菜单与确认框、隔离站整链复验（语言根 200、页头站名链接、导航可达、多语言接任、离线打开）由本批后续切片实现并另行验证，实现结论与门禁对账不写在本条；不新增 CLI 命令、不新增诊断 code、不做「home 至多一个」构建期强校验（直接改文件造双首页仍是盲区，如实记录）；不造构建期兜底首页/隐藏占位页；v1 站行为零变化；候选未暂存未提交未合并未推送。

### Round 87（2026-11-22，W16 F1-B 首页批返修契约先行：ADR-0087 / D-243～D-244，单工作树，未提交）

- **议题**：首页闭环候选被站长独立验收退回后的返修契约。三条红证（先复现后计划，全部封存于 `w16-f1b-homepage-rework-1/red/`）：红 1 接任成功但构建必挂（接任只换 kind 不动板块，构建按板块声明 pageKinds 拦停）；红 2 改址路由可把当前首页语言根 index 改走（构建退出 0 但 `dist/<lang>/index.html` 缺失，改回被保留字拦死）；红 3 旧两片补丁正向产物缺后补测试锚、零文档增量（独立重放取证 21 对象三档分档）。
- **结论**：登记 [ADR-0087](adr/0087-w16-f1b-homepage-takeover-block-guard.md) / D-243～D-244。D-243：接任预校验按站点样式族 block manifest 的 `pageKinds`（与构建链同判据同源）校验两页板块在新 kind 下可渲染，不兼容写入前拒绝并顶层 `incompatible` 逐页指名，无法证明兼容一律拒绝；D-244：改址路由对「该页该语言现持 index」拒绝改走（专用原因 `entry-address-protected`），保留字校验不放宽、唯一换绑入口不变。`ImportDeps` 增可选 `productionStyleFamilyRoots`（state.ts `importDeps` 同源透传）；失败信封 `BlockedPageStructureFailure.reason` 扩 `entry-address-protected`、`children` 改可选、增顶层 `incompatible`。弃用方案：「角色=地址」拆法（牵动冻结契约多处判定 + 保留字豁免把持 index 非 home 页打红）、「首页改回 index 放行」（第二换绑入口）。冻结规格与 checks/diagnostics/compose/site-runtime 零改动，零新增诊断 code，`.agents/skills/` 零改动。
- **边界**：本条只登记返修契约——服务端两守卫、界面回显与文案、定向测试、终验链、补正包与门禁对账由本轮实现切片实做并在返修 REPORT 登记；发布冒烟夹具适配、导出目录自动创建、桌面与生产不在本轮范围；候选未暂存未提交未合并未推送。

### Round 88（2026-11-22，W16 F1-B 第三批首片：桌面直接新建 v2 站点，单工作树，未提交）

- **议题**：F1-B 第三批首片——Windows 桌面首启提供「新建站点／打开站点」，选空目录直接建 v2 站并进编辑器，走真实新建→编辑保存→关闭→同站重开。交付边界只到单站首建，不含双站切换、外部 AI 接手、旧版清退、生产素材准入、签名、自动更新与发布。
- **结论**：登记 [ADR-0088](adr/0088-w16-f1b-desktop-single-site-init.md) / D-245～D-248。D-245 启动页只在无 `--project` 且无有效最近项目时出现，`--project` 与最近项目自动打开不回归，运行中不做新建/切站；D-246 桌面新建复用 `@psb/skill-cli` 同一 `runInit`（开发态 `scripts/psb.mjs`、安装包内核 `--init-mode`），壳不复制骨架、不 import `packages/*`；D-247 目标只收缺失/空目录，成功按 v2 + 恰好 1 个 Git 提交复核，失败/超时回启动页，不做无历史降级；D-248 随包 Git 未定，只做进程 PATH 隔离并记为阻断。实现同时修复继承回归：Electron 44 经 `electron.exe <appDir>` 启动时 `app.isPackaged` 误报 `true`，统一改用 `app.isPackaged && process.defaultApp !== true`，基线壳 e2e 8 条恢复通过。
- **验证**：定向单测 17 例；开发态 e2e（首启新建 → 编辑保存 → 关闭 → 最近项目重开；取消/非空/已有站/无风格/无 Git 失败矩阵）；安装包副本 e2e（仓库外 `win-unpacked`，只向副本注入受控风格）2 例；源码 vs 桌面格式对照零非预期差异（唯一 `.studio/session.json` 被 `.gitignore` 忽略）；`pnpm check` / `pnpm docs:check` / `git diff --check` 与壳回归日志及退出码见 `apps/site-runtime/review-assets/w16-f1-03-desktop-init/`。未验证：无预装 Git 的干净 Windows（只做进程 PATH 隔离）、真实用户机器原生选择器、SmartScreen/杀软；F1-B 整体验收、S7/W16 关闭与生产放行不变。

### Round 89（2026-11-22，W16 F1-B 第三批首片返修：桌面安全建站、随包 Git、同目录 AI 接手，单工作树，未提交）

- **议题**：首片候选被退回的四件事——桌面超时清理可能误删并发写入的用户文件与外部锁；`runInit` 取锁失败仍回滚删他人文件与锁；安装包没有 Git 导致「不要求预装 Git」未兑现（D-248 阻断）；桌面关闭后没有站点目录级的正式命令入口。两条误删路径先按原始代码在仓外隔离目录复现、封存红证，再改代码。
- **结论**：登记 [ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) / D-249～D-253。D-249 超时清理先 `terminateTreeAndWait` 确认写进程退出，再按 pid/host/`startedAt` 证明 `.lock` 归属、按启动前形态与合法 v2 复核决定目录去留，退出无法确认即零删除保留现场，并净化 spawn 环境的外部 `GIT_*` 变量；D-250 取锁失败零回滚，独立失败仅逐文件 SHA-256 复核后删除、目录按深度倒序仅 `rmdir`、根目录仅本轮前缺失才删；D-251 以 MinGit `2.55.0.5`（字节 + SHA-256 锁定、GPL-2.0-only、实际许可文件 `LICENSE.txt`、notices 随包）接替 D-248，统一经 `PSB_GIT_EXECUTABLE` 解析、不改 PATH/用户配置、缺失即按 `env` 明确失败；D-252 首笔提交用应用身份、后续有用户身份则沿用、每条提交 `-c commit.gpgsign=false`（MinGit 无 `ssh-keygen`），身份只作用于单条命令；D-253 安装包 `resources/bin/psb.cmd`（CRLF + 纯 ASCII + 通配符解析中文 exe 名）走内核 `--cli-mode`，设置页提供本机生成、可复制的 AI 协作说明。D-247 超时分支口径被 D-249 收紧，D-248 状态标为已由 D-251 接替，旧决议与旧报告原样保留。
- **验证**：修复 A 真实超时四分支（初始目录缺失/空、外部文件与锁出现、退出无法确认）转绿；修复 B 正常入口他人持锁 `deleted: []`、文件与锁字节原样，独占失败完整收回；打包态 e2e 三条（PATH 无系统 Git 建站、外部 `psb.cmd` 接手后桌面重开读到同一合集、随包 Git 移走时明确失败且零残留）全绿；同站点随包 Git 与系统 Git 读取提交数/HEAD 一致，源码 `pnpm psb init` 复跑同一 v2 格式、16 份 Skill、版本清单逐字节相同；`pnpm check` 零新增失败（唯一红为开工基线已有的示例产物缺失）、`pnpm docs:check` 10/10、`git diff --check` 零输出。未验证：无系统 Git 的干净 Windows 整机验收（无自动可驱动沙箱）、真实用户原生选择器、第三方 AI 自动识别应用私有 Git；F1-B 整体验收、S7/W16 关闭与生产放行不变。证据见 `apps/site-runtime/review-assets/w16-f1-03-desktop-init-repair/REPORT.md`。

### Round 90（2026-11-23，W16 F1-B 第三批首片二轮返修：初始化回滚、桌面超时与交付补正，单工作树，未提交）

- **议题**：首片二轮独立复验退回的四件事——`runInit` 只凭启动 Git 前 `.git` 不存在，就在首笔提交失败后整目录递归删除（打包内核实测退出 4 且外部写入的 `.git/config`、`info/exclude` 一起消失）；`terminateTreeAndWait` 把首层子进程退出当成整棵写进程树结束，真实 detached 后代在函数返回 `true`、锁被删后仍写盘；设置页 AI 只读示例含 `git diff HEAD~1..HEAD`，在恰一笔首提交的站点退出 128；上一轮交付补丁漏了 `StudioApp.tsx` 的 `aiBridge` 接线。两条误删路径仍先在仓外隔离目录/单测复现、封存红证，再改代码。
- **结论**：登记 [ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7/§8 / D-254、D-255，分别收紧 D-250 与 D-249。D-254 回滚移进写锁；`git init` 成功后立刻快照 `.git`（相对路径 + 大小 + SHA-256 + 目录 `dev`/`ino`/`birthtimeMs`）；失败时先比对目录身份，再原子改名隔离并逐文件比对，只允许 `index`、`COMMIT_EDITMSG`、`objects/**` 作为本次提交产物新增，`config`/`info/**`/`hooks/**`/`HEAD`/`refs/**`/`logs/**`/`packed-refs`/`index.lock`/未知路径任何变化或 `.git` 被重建一律保留现场并报告，独占失败仍按原契约收回。D-255 Windows 用一次 `Win32_Process` 快照递归收集后代并读 `CreationDate` 防 PID 复用，逐个 `taskkill /T /F` 后每 100 ms 轮询全部消失，返回前再枚举新增；确认不了即 `timeout-unconfirmed`，零删除零释放。AI 说明改为「查看当前改动」与「查看某一笔提交」两组，去掉 `HEAD~1`。交付补丁改为完整补丁（HEAD → 交付态，35 文本路径 + `psb.cmd` 字节文件）与 r89 候选 → 最终 delta，并纳入 `StudioApp.tsx`。
- **验证**：init 红证 3 失败/1 对照通过，打包内核复跑从「`.git` 整体消失」转为「`exit=4` 且 `.git`、`config`、`info/exclude`、用户文件逐字节保留」；init 定向 42 通过、桌面定向 41 通过；真实 detached 后代红→绿（后代被终止、迟到文件未出现），注入矩阵覆盖枚举失败、`uncertain`、终止未确认、确认消失、返回前新增后代；打包副本注入会话启动失败后，启动页给出站点路径与「打开站点」，恢复后重开同一站点、同一 HEAD、工作区干净；AI 五条示例在恰一笔与三笔站点全部 `exit=0`，旧 `HEAD~1` 命令 `exit=128`，随后两次 `psb.cmd content collection create` 使历史 1→2→3、作者均为应用身份、工作区干净；补丁在仓外副本正反向重放，34/34 指纹一致；桌面 e2e 13 通过、源码 `pnpm psb init` 与双 Git 读史一致。未验证：无系统 Git/Node/pnpm 的干净 Windows 整机（仅环境探测）、真实用户原生选择器、SmartScreen/杀软；F1-B 整体验收、S7/W16 关闭与生产放行不变。证据见 `apps/site-runtime/review-assets/w16-f1-03-desktop-init-r90-repair/REPORT.md`。

### Round 91：F1-B 第三批首片 r90 后续返修（2026-11-23）

- **议题**：r90 独立复验退回的两条误删路径各有一个缺口——首提交失败回滚仍把 `index`/`COMMIT_EDITMSG`/`objects/**` 的**路径名**当本轮产物，外部真实暂存 A 在钩子拒绝提交后被删除；桌面孤儿检测把「任何父链断开的进程」都算可能写者，真实机器上系统短命进程（conhost 等）让正常失败变成 `init-unconfirmed`，且确认逻辑按 PATH 找 `powershell.exe`，PATH 损坏时自身失效。
- **结论**：登记 [ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.1/§8.1 / D-256、D-257，分别再收紧 D-254 与 D-255。D-256 stage 前逐文件复算 SHA-256 并记录 Git blob OID（sha1/sha256）与规范化提交说明；回滚在隔离目录用 `ls-files --stage -z` 核对「路径 + OID + stage 0 + mode」、逐个解压核对 loose object（tree 只引用本轮 blob/tree）、`COMMIT_EDITMSG` 按内容比对；其它新增一律保留并报告。D-257 进程表改读 `CommandLine`（`ConvertTo-Json`），PowerShell 用 System32 绝对路径；只有命令行提及站点根目录的孤儿判 `uncertain`，不传线索不做全机推断，确认失败零删除零释放。
- **验证**：staged 探针在最终包上从三消失转为「`.git` 保留、`git show :user-note.txt`/`cat-file` 读回 A、工作区 B 逐字节保留」；超时与提前失败两条桌面探针从「锁删、后代写盘」转为「`timeout-unconfirmed`/`init-unconfirmed`、锁与现场保留」，确认终止对照仍为「子进程死、锁释放、无迟到写」；桌面 e2e 13 通过（含无 Git 失败恢复 `git-unavailable`），打包副本编辑器启动失败后「打开站点」找回同一 HEAD；`pnpm check`、`pnpm docs:check`、`git diff --check` 与 `pnpm package` 见本轮报告。工作树保持 r90 交付态之上未暂存未提交，交回主对话独立验收。证据见 `apps/site-runtime/review-assets/w16-f1-03-desktop-init-r91-repair/REPORT.md`。

### Round 92：F1-B 第三批首片 r91 后续返修（2026-11-23）

- **议题**：r91 修复后仍有两条归属缺口——首笔提交用普通 `git commit` 提交整个索引，初始化期间外部进程真实暂存的版本 A 被带进 HEAD；桌面孤儿归属只认命令行里的站点根，最后一层写进程用**工作目录**访问站点、命令行只有 `node worker.cjs` 时，中间层退出后被当成无关孤儿，锁被删而它继续写盘。
- **结论**：登记 [ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.2/§8.2 / D-258、D-259，分别再收紧 D-256 与 D-257。D-258 首提交改用临时 `GIT_INDEX_FILE` 的普通 `git commit`，真实索引与外部暂存全程不动，钩子不被真实 `index.lock` 挡住；add 前拒绝路径重合，add 后/提交后复核索引与 HEAD，最后只对本轮路径 `git reset`，并复核提交集合、blob OID 与工作区字节。D-259 进程表增加映像名；创建于 spawn 之后、父 PID 已消失的孤儿，只要命令行提及站点根**或**映像是 node/git/sh 等写运行时，就判 `uncertain` 并保留锁与现场；conhost 等系统宿主不再误报。
- **验证**：主对话 `first-commit-probe.py` 从「HEAD 含外部暂存 A」转为「HEAD 只含本轮路径、索引仍是 A、`cat-file` 读回 A、工作区 B 不变」；`staged-probe.py` 仍保留 `.git` 与 A；`desktop-cwd-probe.mjs` 超时与提前退出两条路从「锁删、迟到写」转为「`timeout-unconfirmed`/`init-unconfirmed`、锁与现场保留」，确认终止对照仍释放锁且无迟到写；最终包桌面 e2e 13 通过，打包副本编辑器失败后恢复「打开站点」仍同 HEAD；`pnpm check` 仅余继承的 `local-photo-manifest.test.ts:128` 失败。证据见 `apps/site-runtime/review-assets/w16-f1-03-desktop-init-r92-repair/REPORT.md`。

### Round 93：F1-B 第三批首片 r92 后续返修（2026-11-23/24）

- **议题**：r92 独立验收退回的三条实跑缺口——①桌面只按「命令行含站点根」与「映像名在名单内」认领孤儿，任意映像名、只继承工作目录、中间层先退出的写进程两条都不命中，锁被删后它继续写盘（复跑还查明 r92 的判定会随机器上无关短命进程而变）；②首提交先用普通 `git commit` 移动 HEAD、再核对候选形状，钩子在提交期间把外部文件加进索引时，init 虽退出 4 但 HEAD 已存在且能读回外部内容；③转正后「先读真实索引核对、再 `git reset` 对齐」之间没有锁，期间他人暂存同一路径会被无条件覆盖（退出 0、用户暂存被换成 HEAD 的对象）。
- **结论**：登记 [ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.3/§7.4/§8.3 / D-260、D-261、D-262。D-260 用 Windows 作业对象圈护初始化的整棵写进程树（内核挂起创建、加入作业后才恢复）：「确认停止」改问系统 `ActiveProcesses` 是否归零，终止只走 `TerminateJobObject`；`terminateTreeAndWait`、进程表脚本、映像名名单、孤儿线索整体撤销，按名单继续加名字的路线到此结束。D-261 首提交先写进一次性候选目录（对象仍进站点真实对象库，引用/操作记录/索引都在候选目录），核对「无父提交、应用身份、文件集合恰好等于本轮路径、内容 ID 与本轮记录一致」通过后，才用比对式 `update-ref` 更新真实 HEAD；失败按 `not-committed` / `head-moved` / `index-unaligned` 分流，后两者整体保留。D-262 真实索引对齐改为独占索引锁 → 持锁校验 → 影子索引 → 原子安装，同路径他人暂存改为「保留并报告」而非整体失败；`git reset` 撤销。
- **验证**：三条主对话红证先在 r92 最终包（整体改名封存、指纹与 r92 报告一致）上复现，再改代码。最终包上：`desktop-helper-image-probe.mjs`（原件未改）两路均为「写进程已结束、锁正常释放、无迟到写入」；`git-hook-head-probe.py`（原件未改）转为「退出 4、站点无首提交、外部文件读不回、索引仍是 A、工作区 B 原样」；`git-reset-boundary-probe.py` 留作红证（挂在已撤销的 `git reset` 上，触发点不再出现），由两条新写的等价竞争探针覆盖同一窗口——持锁期间他人暂存被索引锁挡下、加锁之前他人暂存逐字节保留。新增 Git 探针六场景在源码内核与最终包内核上各 56/56 全过；桌面圈护探针在源码产物与包内代码上各 51 项全过（含旁观进程未被误停、他人替换的锁与文件逐字节保留、真实初始化恰一笔应用身份提交）；`pnpm test:desktop` 13 通过（安装包副本新建→编辑→关闭→重开、桌面关闭后 `psb.cmd` 接手、安装包失败保护）；源码 `psb init` 一笔提交，随包与系统 Git 读到同一提交与同一作者，五条 AI 只读命令全退出 0，正式入口 `check` 通过、建合集使历史 1→3 且后续提交沿用用户身份；`pnpm check` 3618 通过 / 1 失败 / 2 跳过（唯一失败是继承项 `local-photo-manifest.test.ts:128`），`pnpm docs:check` 十条全绿，`git diff --check` 零输出。未验证：由系统服务代理创建的进程（计划任务/WMI/提权）不在作业内；直接放进 `.git/hooks` 的本地钩子在首提交阶段不运行（用户 Git 配置指定的 `core.hooksPath` 照常生效）；用户把全局对象格式改为 sha256 的完整场景只有单测覆盖。证据见 `apps/site-runtime/review-assets/w16-f1-03-desktop-init-r93-repair/REPORT.md`。

### Round 94：F1-B 第三批首片 r93 后续返修（2026-11-24）

- **议题**：r93 独立验收退回的两处 Git 阻断——①首提交转正用 `git update-ref HEAD` 解引用「执行那一刻」的 HEAD；外部在比较与更新之间把 HEAD 切到另一条未出生分支时，首提交写进审计分支、原目标仍无提交；②候选目录删除在 `finally` 抛出，外部句柄占住候选 `config` 时异常穿出，`runInit` 按「未提交」回滚，删掉已转正站点的 `project.json`、首页与 16 份 Skill，退出 4 却提示已保留现场。另有一项 r93 封存指纹失配需补正。
- **结论**：登记 [ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.5/§7.6 / D-263、D-264。D-263 转正改 `update-ref --stdin` 的 `start → update 原目标 <候选> <全零> → prepare` 事务：`prepare` 由 Git 同时锁住 HEAD（指向该分支时）与原目标，持锁后复核 HEAD 字节，外部切换即 `abort`；不再解引用当时的 HEAD，不 reset、不删引用。D-264 候选目录清理改为结果收尾 `settle`，清理异常只附 `leftover` 与遗留说明，不改变成功/未转正/外部引用变化/索引未对齐四档；有效首提交已在 HEAD 时站点骨架、索引、用户暂存与历史全部保留。r93 `logs/96` 清单早于日志 1 秒生成，旧字节不可得如实注明。
- **验证**：两条主对话原件先在 r93 最终包（改名封存，manifest `f446b8fa…`）上复现：`initExit=4`、审计分支有首提交；`initExit=4`、HEAD 有 `project.json`、盘上 `project.json` 不存在。r94 等价探针（旧 switch 探针因交互事务不再触发注入点，另存副本）在源码与最终包内核上 A 三组 35/35、B 三组 42/42；r93 六场景（旧包装器补 stdin 转发后另存）在源码与最终包各 56/56；桌面圈护源码 0 失败/51 项、包内 8 场景 0 失败；`pnpm test:desktop` 13 通过；编辑器启动失败后「打开站点」找回同一 HEAD；源码 `psb init` 一笔提交，随包与系统 Git 同 HEAD/同作者；`pnpm check` 3623 通过 / 1 失败 / 2 跳过（唯一失败仍是继承项 `local-photo-manifest.test.ts:128`；首次复跑另有一例 `migration-history` 30 秒超时，单独复跑通过、下一次全仓复跑不再出现，首败保留），`pnpm docs:check` 十条全绿，`git diff --check` 零输出。证据见 `apps/site-runtime/review-assets/w16-f1-03-desktop-init-r94-repair/REPORT.md`。

### Round 95：F1-B 第三批首片 r94 后续返修（2026-11-24）

- **议题**：r94 独立验收退回的一处状态误判——首提交的 `reference-transaction` 钩子进入 `committed` 阶段后暂停，`update-ref` 在等待预算内没有应答；r94 把「没等到应答」当成「没写入」，`init` 退出 4 并回滚，HEAD 已是有效首提交，盘上 `project.json`、首页与 16 份 Skill 被删，`git status` 出现成批删除。及时放行的对照正常。
- **结论**：登记 [ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.7 / D-265。提交后超时不再按未提交回滚：超时后读原目标 OID、HEAD OID 与 HEAD 符号目标——已写入则继续索引对齐；外部引用变化按 `head-moved` 整体保留；只有「非超时 + Git 正常失败 + 进程已终止 + 引用仍不存在」才判未写入并允许按 D-254/D-256 回滚；其余新增 `unconfirmed` 分档，整体保留站点、历史、真实索引、用户暂存与锁。`conclude` 改用进程 `exit` 而不是 stdio `close` 判断终止，避免钩子占管道时误判。未延长等待预算、未跳过钩子。
- **验证**：主对话 `post-ref-timeout-probe.py` 在 r94 最终包上复现慢路径退出 4、HEAD 有 `project.json`、盘上缺失、成批 `D`；r95 最终包上慢路径退出 0，21 个树条目、16 份 Skill、版本清单与首页完整，HEAD/索引/工作区一致；及时放行退出 0；prepare 拒绝退出 4 且无首提交；删除引用后 `unconfirmed` 退出 4、现场整体保留。r94 分支切换/候选目录占用各 3 组、r93 六场景、用户暂存与索引条件安装全部回归通过；`pnpm test:desktop` 13 通过；`pnpm check`、`pnpm docs:check`、`git diff --check` 见 r95 报告。证据见 `apps/site-runtime/review-assets/w16-f1-03-desktop-init-r95-repair/REPORT.md`。

### Round 96：F1-B 第三批首片 r95 后续返修（2026-11-24）

- **议题**：r95 独立验收退回的两条锁/引用缺口——①committed 钩子后引用读取失败（应用专用 Git 副本被改名），`classifyCommitTimeout` 抛错回流到 `not-committed`，已转正站点的文件被回滚；②`unconfirmed` 返回后 `.lock` 已释放，钩子放行后能在无锁状态写盘，信封却声称锁已保留。
- **结论**：登记 [ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.8 / D-266。commit 发出后的 classify/复核读取异常一律 `unconfirmed`，不回流未提交；`withProjectLock` 支持 `keepLock`，`InitWriteFailed` 按 `keepAll` 设置；桌面失败收尾对 external-history/index-unaligned/ref-unknown 保留本轮锁。普通成功与确认终止仍释放，外部替换锁不删。
- **验证**：两条主对话原件在 r95 最终包上复现（A：退出 4、HEAD 有 project.json、盘上缺失、成批 D；B：originalLockAtResult=false、lockAtLateWrite=absent）；r96 最终包上 A 退出 4 但 21 个文件/16 份 Skill/首页/版本清单保留、HEAD 仍是候选、锁存在；B 转为 originalLockAtResult=true、lockAtLateWrite=present。r96 分支切换/候选目录占用（锁保留期望更新）与 r93 六场景全部通过；桌面 e2e 13 通过；编辑器失败后找回同一 HEAD。`pnpm check`、`pnpm docs:check`、`git diff --check` 见 r96 报告。证据见 `apps/site-runtime/review-assets/w16-first-release-f1-03-desktop-init-r96-repair/REPORT.md`。

### Round 97：F1-B 第三批首片 r96 后续返修（2026-11-24）

- **议题**：r96 独立验收退回的一处成功提前——committed 钩子暂停时，引用已指向有效首提交，`classifyCommitTimeout` 直接 `promoted`，init 发出 `exitCode=0/ok=true` 并释放 `.lock`；钩子放行后在无锁状态写盘。
- **结论**：登记 [ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.9 / D-267。committed 超时且引用已指向候选时改判 `unconfirmed`，保持站点、HEAD、用户暂存与锁，并在返回前尝试把真实索引对齐到候选树；成功写「真实索引已对齐」，失败如实写「未对齐」。只有非超时、进程确认停止才成功放锁。D-266 的锁保留规则沿用。
- **验证**：r96 最终包慢路径 exit 0、`originalLockAtResult=false`、`lockAtLateWrite=absent`；r97 最终包慢路径 exit 4、`true`/`present`，HEAD 与 21 个文件/16 份 Skill/首页/版本清单完整，真实索引 21 条、`git status` 只剩 `?? late-audit-hook.txt`；快速对照 exit 0、钩子写盘时锁在、结束后锁释放；第二写入口 `build` exit 3 / locked，锁字节不变。r96/r93 回归与桌面 13 例通过。证据见 `apps/site-runtime/review-assets/w16-f1-03-desktop-init-r97-repair/REPORT.md`。
### Round 98：F1-B 第三批首片 r97 后续返修（2026-11-25）

- **议题**：r97 在 `unconfirmed` 返回前无条件对齐真实索引；prepared 超时与 committed 钩子删除引用时 HEAD 无提交，索引仍从用户 1 条变为 22 条，并提示「真实索引已对齐」。同轮补丁还漏了 `packages/skill-cli/src/commands/init.ts` 的 r97 提示改动。
- **结论**：登记 [ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.10 / D-268。写入前重新读取 HEAD、原目标引用与符号目标；只有三者仍一致指向候选/原分支才允许条件式对齐；否则不写索引，原索引逐字节保留（原先不存在则保持不存在）。对齐成功保留用户暂存时，detail 写明条数与路径。补丁补上 `init.ts` 的完整 r96→r97 正反向重放。
- **验证**：r98 最终包 prepared/deleted 从「索引 1→22、`indexByteIdentical=false`」转为「1→1、`indexByteIdentical=true`、锁字节不变、HEAD 无提交」；有效 committed 超时仍对齐并保留用户暂存；源码 CLI 与安装包同结果；引用读取失败索引不写；r97 锁语义、第二写入口、r96/r93 回归与桌面 13 例通过。证据见 `apps/site-runtime/review-assets/w16-f1-03-desktop-init-r98-repair/REPORT.md`。
### Round 99：F1-B 第三批首片 r98 后续返修（2026-11-25）

- **议题**：r98 在进入 `alignRealIndexEntries` 前复核引用；等待真实 `index.lock` 期间引用被删除/切换/替换后，仍用旧候选树安装索引，索引 1→22。
- **结论**：登记 [ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.11 / D-269。取锁顺序改为「index.lock → no-op 引用事务锁住 HEAD/原分支 → 复核 → 安装 → 复核 → abort → 释放 index.lock」；拿不到保护或引用变化时不写索引，原索引逐字节保留。索引锁等待 3 秒、引用锁 2 秒，均只释放本次拥有的锁。
- **验证**：r99 最终包与源码 CLI 上，等索引锁期间删除/切换/替换引用均索引字节不变；取得索引锁后外部删除被引用锁拒绝（`exit 1`、`master.lock` 存在），随后索引正常对齐；不撤引用的对照索引 1→22 且保留用户暂存。r98 边界、r97 锁语义、r96/r93 回归与桌面 13 例通过。证据见 `apps/site-runtime/review-assets/w16-f1-03-desktop-init-r99-repair/REPORT.md`。
### Round 100：F1-B 第三批首片 r99 后续返修（2026-11-25）

- **议题**：r99 的 `holdCandidateRefs` 只看 HEAD.lock/分支锁文件是否存在判定本次 prepare 成功。外部真实事务持有这两个锁时，产品子进程 prepare 退出 128，却仍安装索引（1→22）；正常首提交路径有同类判定。
- **结论**：登记 [ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.12 / D-270。持锁必须读到本次 `update-ref` 子进程 stdout 的 `prepare: ok`；prepare 拒绝、提前退出、启动失败或超时都不写索引。正常首提交保留短暂窗口等待自己的 prepared 钩子，但子进程退出即判冲突，不向已退出进程发送 commit。
- **验证**：r99 最终包红证索引 1→22；r100 最终包与源码在外部事务持锁时索引 1→1、外部事务可自行 abort；等索引锁期间删除/切换/替换引用索引不动，取得本次锁后外部删除被拒并正常对齐；正常建站、r98/r97/r96/r93 回归与桌面 13 例通过。证据见 `apps/site-runtime/review-assets/w16-f1-03-desktop-init-r100-repair/REPORT.md`。
### Round 101：F1-B 第三批首片 r100 后续返修（2026-11-25）

- **议题**：r100 的正常首提交在分支锁可见 300ms 后即当作本次 prepared；外部真实事务持 HEAD/分支锁超过 300ms 时，本产品 `update-ref` 子进程 prepare 退出 128，产品仍发送 commit 并按未提交回滚站点。
- **结论**：登记 [ADR-0089](adr/0089-w16-f1b-desktop-safety-bundled-git-and-handoff.md) §7.13 / D-271。删除时间推断，只认本次 `prepare: ok`；prepared 钩子延迟有界等待，超时 `unconfirmed`、外部锁冲突 `conflict`、钩子拒绝 `failed`，都不向已退出子进程发送 commit，不写索引。
- **验证**：r100 封存包红证站点回滚；r101 最终包与源码在外部锁 >1.5s 时 exit 4、HEAD 无提交、索引仍不存在、站点与外部锁完整；外部事务释放后正常 init 恰一笔、索引 21 条、工作区干净；prepared 延迟 600ms 正常提交；r100 锁归属探针、r99 五类、r98 边界与桌面 13 例通过。证据见 `apps/site-runtime/review-assets/w16-f1-03-desktop-init-r101-repair/REPORT.md`。

### Round 102：完整个人站基础拼图（阶段 1，2026-11-30）

- **议题**：现有 `folio-paper` 作品集只有首页和主题展列页，缺少作者介绍、报价与服务、联系方式基础拼图；`LinkTarget` 不支持外部链接；设置页网站名与作者署名只读；v2 空白站 `BlocksStyleCard` 会因 `styleFamily === null` 误显旧版升级提示。同时需为阶段 2 的站点私有 `blocks/` 自定义板块与安全轻量脚本完成正式立项。
- **结论**：新增 [ADR-0093](adr/0093-personal-site-blocks-and-project-custom-blocks.md)，登记 `D-277`～`D-282` 并同步 [数据模型](specs/data-model.md)、[模板契约](specs/template-contract.md)、[构建产物](specs/build-output.md) 与 [Studio HTTP 契约](architecture/studio-http.md)：`D-277` 在 `LinkTarget` 增 `{ type: 'external', url }` 并仅放行 `https://`、`http://`、`mailto:`、`tel:`（`http`/`https` 渲染自动附加 `target="_blank" rel="noopener noreferrer"`，导出引用检查同步拦截非法前缀）；`D-278` 新增原创静态板块 `folio-author`、`folio-pricing`、`folio-contact`（系统字体 + 站内照片，开放给 `home`/`about`/`custom`），「摄影作品集」新建时默认生成 `kind: 'about'` 的「关于与联系」页（避开 `RESERVED_ADDRESSES` 中的 `about`/`contact`，合法地址分配 `about-contact`）并加入顶部导航；`D-279` 放开设置页 `site.name`/`site.author` 编辑保存并改按 `schemaVersion === 1` 判断旧版升级提示，页面检查器补齐外部链接添加与非法前缀即时提示；`D-280`～`D-282`（站内私有 `blocks/`、`script.mjs` 检查与 `psb-custom-block` 手册）已立项，留待阶段 2 实现。
- **验证**：定向 11 份单测（233/233）与类型/lint/依赖/格式门禁通过；使用 `PSB_TEST_PORT_BASE=4620` 在仓库外临时目录实机验证空白站与摄影作品集全流程（空白站无旧版升级按钮、设置页改名改作者重启持久化、关于页 3 板块渲染与第三档留空隐藏、预览点字直编、`https://`/`mailto:`/`tel:` 添加、`javascript:alert(1)` 在检查器提示 / `/api/save` `schema` 拒写与篡改版 `check-export` 三重拦截、正式发布、检查导出零错、ZIP 导出、解压后在 1280×800 桌面与 390×844 手机断网实测全通；实机目录与截图见 `C:\Users\fzp\AppData\Local\Temp\psb-stage1-verify-1796048989020` 与 `brain/.../scratch/screenshots/`）。待主对话独立复核。

### Round 103：站点私有自定义板块、轻量脚本安全围栏与 AI 手册（阶段 2，2026-11-30）

- **议题**：依据 [ADR-0093](adr/0093-personal-site-blocks-and-project-custom-blocks.md)（`D-280`～`D-282`），在已有的官方个人站基础拼图之上开放站点根目录 `blocks/<板块名>/<版本>/` 私有自定义板块与受保护的轻量交互脚本 `script.mjs`，并同步用户侧 AI 手册与规格契约。
- **结论**：
  1. **站点私有自定义板块（`D-280`）**：`core-schema` 新增 `ProjectBlockInstanceSchema`（`source: 'project'`）与 `BlockResourceView.origin`；`project-io` 新增 `createProjectBlocksReader` 防逃逸/防符号链接目录读取器；`templates` 新增 `project-block-load.ts`，严禁与任何官方随包板块重名（`official-name-conflict`）、校验清单与文件摘要、拦截危险 HTML 与外网 `@import`/远程字体/外网 `url(...)` 并复用 `scopeCss` 局部隔离；`compose` 将自定义板块文件摘要纳入 `templates` 过期指纹、`skill-cli` 与 `studio` 全链贯通，Studio 页面编辑器清晰展示「官方板块」/「本站自定义」标签并在坏块发生时提供普通人可读提示且不影响其他合法板块。
  2. **轻量脚本安全围栏（`D-281`）**：`templates/src/script-guard.ts` 复用仓库已有 TypeScript 编译器 AST（零新依赖），校验 UTF-8、32 KB 上限、单文件标准 ESM 导出 `init(...)`，拦截 `import`/动态 `import()`/`require`、联网请求、`eval`/`Function`、存储读写、高危 DOM/跨页操作及下标/解构/别名绕过；`site-runtime` 将通过校验的脚本以 `'project-guarded'` 准入输出到 `assets/<sha256>.mjs`，保持严格 CSP 不放宽，并复用 `createEnhancementController` 在抛错时自动恢复完整静态画面。
  3. **用户侧 AI 手册同步（`D-282`）**：同步更新 `psb-site`、`psb-skin`、`psb-protect`（明示尚未内置自动水印）、`psb-detail`（明示尚未内置自动读取 EXIF），新增 `psb-custom-block`，重算 `.agents/_shared/version.json` 与 `skills.generated.ts`（共 17 份手册），并同步更新 `project-layout.md`、`data-model.md`、`template-contract.md`、`build-output.md`、`diagnostics.md`、`ROADMAP.md` 与本文件。
- **验证**：以本轮 `pnpm check`、`pnpm docs:check`、`git diff --check`、新增自动化单测与仓库外隔离站点全链实机及负面实测结果为准（见交付报告）。

### Round 104：阶段四阶段 1 —— 底层渲染水管修复与相机参数自动提取（2026-12-08）

- **议题**：进入阶段四界面重构前，修复渲染链与照片元数据链路断点：导入写死 `exif: null` / `params: []` 且缺少老照片补扫接口；`resolveParams` 未合并 `paramsSchema` 默认值、`prepareBlockMarkup` 未注入块根参数、站点运行时仅用首档图并过滤 `decoration` 图片；`ComposedImage` / `ResolvedBlockWork` / Studio 摘要投影丢弃已有 `text`、`exif`、`params` 与 `sceneNotes`。
- **结论**：新增 [ADR-0094](adr/0094-stage4-render-plumbing-and-exifr.md)，登记 `D-283`～`D-285`（后续阶段 2 原规划 ADR 顺延为 `0095`/`0096`/`0097`）并同步 [工具链与版本锁定](dev/toolchain.md)、[Studio HTTP 接口](architecture/studio-http.md) 与 [文档总索引](README.md)：
  1. **准入 `exifr@7.1.3` 与导入/补扫 EXIF（`D-283`、`D-285`）**：在 `packages/media` 精确安装 `exifr@7.1.3`（零传递依赖、默认禁用 GPS、`location` 恒 `null`、WebP 经 `sharp` 原始 EXIF 回退、坏头容错）；`apps/studio/src/server/import.ts` 导入即入库真实 `exif` 与 `params`（`source: 'exif'`），并接入 `POST /api/assets/rescan-exif`（v2 写门控 + `.lock`、仅扫缺失/`readOk=false` 项、保留同键 `source: 'manual'`、无变化零写盘零提交、有变化仅隔离提交 `content/assets.json`）。
  2. **打通渲染水管与元数据投影（`D-284`）**：`templates/src/block-resource-view.ts` 升级 `resolveParams` 递归合并默认值；`templates/src/block-render.ts` 安全向 `[data-psb-root]` 注入 `data-psb-param-*` 与 `--psb-param-*`、在 `rewriteCss` 还原 `var(--psb-param-*)`、保持严谨字符串转义与 `styleHashes` 计算，并在白名单校验下注入受控 `width`/`height`/`srcset`/`sizes`；`site-runtime/src/blocks.ts` 传入 `block.params`、统一 `renderBlock` 与 `neutralBlock` 的同宽优先 `webp > jpeg > avif` 多档响应图选择及 `imagePaths` 收集、放行 `decoration` 绑定图片；`core-schema`、`compose`、`site-runtime` 与 Studio 服务端补齐 `text`、`sceneNotes`、脱敏 `exif`、`params` 与 `importedAt` 投影。
- **验证**：以最终改动后的 `pnpm check`、`pnpm fixtures:verify`、`pnpm deps:check` 与 `pnpm docs:check` 执行结果为准。

### Round 105：阶段四阶段 2 —— 三份正式 ADR 落地、契约冻结与双端接缝同步（2026-12-08）

- **议题**：在进入阶段四后续双风格迁移（阶段 4/5）及桌面/自托管端并行开发（阶段 3-1/3-2）前，完成三份正式 ADR、对应冻结规格升级、`core-schema`/`compose`/`templates`/`site-runtime`/`checks` 内核能力扩展与 5 处并行解耦共享接缝冻结。
- **结论**：落地 [ADR-0095](adr/0095-stage4-data-model-and-bindings.md)、[ADR-0096](adr/0096-render-contract-v4-and-site-chrome.md)、[ADR-0097](adr/0097-self-hosted-single-admin-mode.md)，顺延登记 `D-286`～`D-293`，同步更新 [数据模型](specs/data-model.md)、[模板契约](specs/template-contract.md)、[用户项目目录契约](specs/project-layout.md)、[构建产物与指纹](specs/build-output.md)、[Studio HTTP 接口](architecture/studio-http.md)、[包接口清单](architecture/packages.md) 与 [文档总索引](README.md)（保持 62 条冻结诊断码与 `diagnostics.md` 不膨胀）。
- **验证**：以 `pnpm docs:check`（10/10 规则全绿）、`pnpm fixtures:verify`、`pnpm check` 与双基路径（`/` 及 `/admin/`）生产构建实测产物验证结果为准（已实测确认 Vite 8.3.4 / Rolldown 在 `@psb/source` 下移除 `treeshake: false` 会将 CSS 从 `85,587 bytes` 缩减至 `3,640 bytes`，故诚实保留 `treeshake: false`）。

### Round 106：阶段四阶段 7 —— 整站配方装配、体验补丁与双端实机总验收（2026-12-08）

- **议题**：完成阶段四收官收口：恢复 `block-render.ts` 的全局主题变量映射（`M-03`）、打通素材地点/说明/参数端到端编辑（`S7-B1`）与服务端实时计算只读 `acknowledgementDigest`（`S7-B2`）、为 `swiss-editorial` 与 `soft-minimal` 装配官方组合与 3 套整站配方，并对桌面端与自托管容器端执行真实环境实机总验收。
- **结论**：
  1. **体验修复与服务端实算接缝（`M-03`、`S7-B1`、`S7-B2`）**：`block-render.ts` 保留各板块 `--<family>-*` 重映射同时补回 `--psb-*` 主题令牌；`studio-http.md` 同步登记素材保存字段约束、`GET /api/content/page/:id` 附带 `fallbackDigests` 与只读 `POST /api/content/page/:id/fallback-digests`（基于 `packages/skill-cli/src/page-draft.ts` `computePageFallbackDigests`）；`Studio` 完成素材详情编辑表单、降级摘要实时对齐与 `CollectionsView.tsx` 依赖告警清零。
  2. **双语/预览摘要一致性根治**：`packages/compose/src/block-inputs.ts` 新增纯函数 `acknowledgementContentSnapshot`，`resolve-blocks.ts` 计算 `acknowledgementDigest` 时绑定规范化多语言内容快照与依赖实体集、解耦单次评估的 `locale` 与预览 `basePath`（不改变 `FallbackSchema` 与按语言增量 freshness 闭包），使双语站点一次确认即可清除 `zh-CN` / `en-US` 两端阻塞。
  3. **整站配方装配与实机发现的线上缺陷修复**：为 `swiss-editorial` 与 `soft-minimal` 各落盘 3 套官方 `compositions/*.json` 并重算 `family.json` 摘要，`packages/skill-cli/src/site-templates.ts` 新增 `swiss-editorial-portfolio`、`soft-minimal-gallery`、`darkroom-narrative`（保留 `photography-portfolio`）。修复 `tests/perf/measure.test.ts` 预置脏 `assets.json` 与固定端口冲突问题；新增 `.dockerignore` 并于 `deploy/Dockerfile` 补充系统级默认 Git 身份（`PSB Studio <psb@localhost>`、`commit.gpgsign=false`）；修复 `packages/skill-cli/src/project.ts` `walkFiles` / `loadContentTolerant` / `loadAssetFiles` 跳过 `.tmp`/隐藏文件并容忍并发 `ENOENT`，消除上传后后台派生图未完时 `/api/state` 竞态报错。
- **验证**：三套新配方 `1440×900` / `390×844` 双视口浏览器全通、Windows 桌面构建打包（含全 5 族与新组合 JSON）及 `pnpm test:desktop` 通过、真实 Docker + Nginx HTTPS 全 6 步实机闭环通过并彻底停机清卷；终态全部指标以最后一处编辑后独立复跑的 `pnpm check`、`pnpm docs:check`、`pnpm fixtures:verify`、`pnpm perf:measure`、双入口 Studio 构建及 `pnpm test:desktop` 实测结果为准。

### Round 107：阶段四展陈板块全量扩容与模板搭配嵌入（2026-12-09）

- **议题**：在阶段四收官合流（`f5881e0`）后继续把两大正式风格族的原型目录全量扩容落盘，补齐两套风格的多页面公式组合，扩展整站新建配方并全部嵌入桌面新建向导。
- **结论**：
  1. **两大正式风格族全量板块扩容**：`swiss-editorial` 由 64 扩至 270 个 Render Contract v4 正式板块（+206，涵盖 `hero` 至 `footnote` 全部 19 类非标题/非按钮组 T1/T2 条目，其中 `classic` / `archive` / `dual-speed` 规范化为 `det-classic-adaptive` / `wf-archive-caption` / `wf-dual-speed`）；`soft-minimal` 由 59 扩至 317 个正式板块（+258，涵盖全部 19 类含 `sm-title-12..21`，新板块保持 `defaultClickAction` 不变且匿名化原型人名与地名）；全部源码仅用系统字体与 `--psb-*` 令牌，通过静态 CSP 与主题重映射校验。
  2. **官方页面组合扩至每族 6 套与 `D04` 槽位边界验证**：为 `swiss-editorial` 新增 `01JH8SE0000000000000000D04` / `E05` / `T06`，为 `soft-minimal` 新增 `01JH8SM0000000000000000D04` / `E05` / `P06`。遵循 `CompositionBindingSlotSchema` 与 Studio `saveUserComposition` / `applyComposition` 既定契约，详情预设 `D04` 在组合 `bindingSlots` 中不声明 `context` 类型的 `work` 槽位，由页面编辑器在实例化时按块 `inputs` 自动绑定 `current-work`。两族 `family.json` digest 分别重算为 `5a794c59ee3c97db62566f4f4d8645e059f46b10b385b3e14ba6bfd7ec244206` 与 `006e264f62cd33cb5d220e4790533acbe90ec52cce7891b89a4334611d1274f5`。
  3. **整站配方扩编与桌面新建向导嵌入**：`packages/skill-cli/src/site-templates.ts` 同步两族最新 digest，并将官方搭配扩展至 6 套（新增 `swiss-exhibition-chronicle`、`soft-minimal-monograph`）；`apps/desktop/src/launcher.html` / `launcher.css` 将全部 6 套搭配 + `blank` 卡片及 `<select id="site-template">` 选项嵌入 680×480 暗房向导窗口，采用弹性可滚动双栏网格保持底部状态提示与新建按钮始终位于视口内。
- **验证**：以全部文档及代码改完后执行的 `pnpm docs:check`、`pnpm fixtures:verify`、`pnpm check`、双基路径 `@psb/studio build`、`@psb/desktop build`、`tests/unit/desktop/window-launcher.test.ts` 与真实 Chromium 双视口/桌面启动页（`680×480`）实测结果为准；未触动既有打包发行物，亦未自动提交。

### Round 108：开源个人自托管第一批 —— 空目录网页建站向导与分片备份恢复（2026-12-09）

- **议题**：既有的自托管模式（[ADR-0097](adr/0097-self-hosted-single-admin-mode.md)）要求容器启动前宿主目录里必须预先放好 `project.json`，空挂载目录直接启动失败；同时设置页仅支持下载 `.tar.gz` 完整项目备份，缺少从浏览器上传同一份 `.tar.gz` 在线恢复/迁移的闭环能力，且 Nginx 默认 `client_max_body_size 16m` 会拦截大摄影包整包直传。
- **结论**：
  1. **空目录冷启动与原子网页建站（`server-init.ts` / `routes.ts` / `server-auth.ts`）**：`runtimeMode === 'server'` 下目录不存在、为空或仅含 `.studio/` 时允许服务正常启动并钉死该路径，`GET /api/auth/status` 增补可选字段 `projectInitialized?: boolean`（桌面模式省略保持兼容）；`POST /api/auth/setup` 增补可选 `siteInit`，校验通过后在 `.studio/init-staging-*` 执行与桌面端同源的 `runInit`（含 6 套官方整站搭配与 `blank`、真实 Git 首提交），全部通过后原子移入项目根并打开，确认成功后再写 `.studio/auth.json` 与签发会话 Cookie；已登录空目录可单独调 `POST /api/server/init-site`。非空杂乱目录与文件路径仍明确拒启；同一 `ServerLifecycleMutex` 串行保护建站与恢复。
  2. **3 步分片 `.tar.gz` 备份恢复与安全边界（`chunk-store.ts` / `backup-restore.ts`）**：抽出共享分片存储 `chunk-store.ts` 复用至照片分片上传与备份恢复（4 MiB 默认分片穿过 Nginx `16m` 限制），恢复接口延续 `respondBinaryChunkWrite` 四重 CSRF 守卫；流式 `gunzip` + 纯 JS POSIX/PAX/GNU-LongName ustar 解包（零新增第三方依赖），强制校检和拒绝软链接/硬链接/设备节点/`..` 绝对路径穿越/非白名单路径（`.studio/` 与 `.lock` 严禁覆写）与解压超限（防压缩炸弹），预校验为合法 `v2` 项目后在 `.lock` 内将现有目录移入 `prev/` 暂存并原子换入新站点（失败自动逆序还原 `prev/`），保持 `.studio/auth.json` 与当前登录 Cookie 不断线，若归档不含 `.git/` 则写默认 `.gitignore`/`.gitattributes` 并以 `APP_GIT_IDENTITY` 重建初始 Git 提交，后台触发公开派生图补全。
  3. **Studio 前端向导与配对恢复卡（`AuthGate` / `ServerOnboardingGate` / `StarterTemplatePicker` / `SettingsPage`）**：提取共享 7 套纯 CSS 缩略搭配选择器 `StarterTemplatePicker`；未建站首次设密时 `AuthGate` 自动展开宽卡支持「同时创建新站点」或「仅先设密」；已登录但未建站时进入 `ServerOnboardingGate` 可切换新建或上传 `.tar.gz` 恢复；`SettingsPage` 在设置页备份卡配对增加覆盖恢复区与高危确认勾选框门控。
- **验证**：以全部文档与代码落地后实际运行的 `pnpm docs:check`、`pnpm fixtures:verify`、`pnpm check`、双入口 Studio 构建（`/` 与 `/admin/`）、`@psb/desktop build`、新增服务端与界面测试及真实 Playwright Chromium 端到端实测结果为准。

### Round 109：阶段二 —— 苹果 HEIC 完整解码与 8 种相机 RAW 轻量快解导入（2026-12-09）

- **议题**：预编译 `sharp@0.35.5` 受 HEVC 专利约束未包含 `libde265`（导致 `.heic`/`.heif` 实际导入/派生失败），且摄影师日常拍摄的 8 种主流相机 RAW 底片无法直接进入作品库并读取拍摄参数。同时桌面安装包与容器镜像需严格控制体积、避免新增多平台 C++ 原生编译模块与 GPS 隐私泄漏。
- **结论**：依据 [ADR-0098](adr/0098-heic-and-raw-lightweight-import.md)（`D-294`～`D-296`）在独立工作树 `stage2-heic-raw`（分支 `feat/s2-heic-raw-lite`）落地：
  1. **`HEIC` 跨平台纯 WASM 解码（`D-294`）**：`@psb/media` 精确锁定准入 `libheif-js@1.23.7`（`LGPL-3.0`、零传递依赖、内嵌 WASM 的 ESM `libheif-bundle.mjs`），补充严格声明文件 `heif-bundle.d.ts` 与 `heic.ts`，绕过 `HeifDecoder` 日志包装直接调用低层导出接口完成主图探测与 RGBA 解码；`inspectIsobmffBrand` 严格拒绝 AVIF。
  2. **相机 `RAW` 轻量快解与 `Asset.mime` 扩展（`D-295`）**：[数据模型](specs/data-model.md) §13 与 `AssetSchema.mime` 扩充至 13 项，零新增依赖实现 `raw.ts` 支持 `.dng`/`.cr2`/`.cr3`/`.nef`/`.arw`/`.raf`/`.orf`/`.rw2` 容器识别、最高分辨率内嵌 JPEG 预览提取与 1..8 方向旋正、以及普通带相机厂商标签的 `.tif`/`.tiff` 防误判保护；`renderVariants` 改为每轮惰性单次缓存解码并保留原始底片于 `assets/originals/`。
  3. **EXIF 脱敏、CLI 与 Studio 全端打通（`D-296`）**：`exif.ts` 保持 `gps: false` / `location: null`（`CR3` 跳过 `CMT4`、`ORF`/`RW2` 规范化 TIFF 副本）；`psb init --assets`、桌面扫描导入、自托管 3 步分片上传（含非原生格式 128px 真解码防伪造校验）、`/api/asset/:id/image` 不可直渲原件按需 WebP 回退、上传队列格式徽标与编辑器格式标签全面接通。
- **验证**：以全部文档与代码定稿后工作树实跑的 `pnpm docs:check`（10/10）、`pnpm fixtures:verify`、`pnpm check`、Studio 双入口（`/` 与 `/admin/`）构建、`@psb/desktop` 构建与单文件内核 `server.mjs` 实际启动 HTTP 实测，以及真实 Chromium 浏览器完整导入上传/图库预览实测结果为准。

### Round 110：工作台界面全面重构与双端收口（U0–U5，2026-12-09）

- **议题**：工作台界面（`@psb/studio` 与桌面启动页）原有金色边框卡片风格与多段分散交互偏离后续确立的「工具蓝现代扁平原型」，且缺失自托管模式回切前最近发布版本列表展示与全端直观口语化表达。
- **结论**：分 U1–U5 五批完成合并与收口，严格维持冻结契约与三大风格族目录零改动：
  1. **U1–U4 合流与原型对齐（`a32ab5f0` / `9125946b` / `70954587` / `2cf45138`）**：落地工具蓝深浅双主题切换与侧边栏外壳、`apps/desktop` 暗房启动器与自托管空目录设密建站/分片恢复界面、图库/作品/组照/合集三段式策展工作区，以及页面编辑与连线动线白板（1+2 分区、自动读取 `/api/blocks` 人类名称兜底与 `.lock` 只读保护）。
  2. **U5 发布、设置与接口扩展（同步 [Studio HTTP 接口](architecture/studio-http.md) §6.2）**：新增自托管专用 `GET /api/publish/releases` 接口（`readWebReleases` 返回保留的最近 K=3 线上版本与时间，桌面模式严格 404）；`PreviewPage` 重构为无框 42px 紧凑子工具条、`PublishPanel` 改为三步分层并支持回切前直列 K=3 历史版本及只读锁禁用；`SettingsPage` 重构为飞书风左侧目录 + 吸顶面包屑 + 连续滚动分节（自动按 `runtimeMode` 区分桌面/自托管内容），全面清退金色强调色与生硬技术术语并统一按钮进度插值。
- **验证**：以全部修改定稿后在 `main` 实际复跑的 `pnpm docs:check`、`pnpm fixtures:verify`、`pnpm check`、Studio 双入口构建（`/` 与 `PSB_UI_BASE=/admin/`）、`@psb/desktop` 构建、`pnpm test:e2e`、`pnpm test:desktop`、Chromium 多视口截图目检及 `pnpm package` 安装包实跑结果为准。

### Round 111：B1 底座通道、40 套外观体系、维护工具与工作台预览重构（2026-12-11）

- **议题**：为后续 587 个正式板块全面升级（B2）与工作台挑积木重构打通前置底座：打通官方受审 `script.mjs` 通道与按需离线 Three.js 注入、将全站按钮扩展至 40 套并精修 32 套章头、提供三层校验码刷新与双色真缩略图批量截取工具，并登记与实现 Studio 板块缩略图及单块实时交互预览只读路由。
- **结论**：新增 [ADR-0099](adr/0099-official-block-scripts-and-workbench-preview.md)（`D-297`～`D-300`），同步更新 [模板契约](specs/template-contract.md) §17.5、[Studio HTTP 接口](architecture/studio-http.md) 与 [文档地图](README.md)（维持 62 条冻结诊断码与 `diagnostics.md` 不变）：
  1. **官方脚本通道与按需离线三维引擎（`D-297`、`D-298`）**：`core-schema`/`templates` 扩展 `runtimeAssets?: ('three')[]` 与 `preview.{thumbnailDark, thumbnailLight}` 并经 `blockResourceView`/`projectBlockResourceView` 透传；离线 Three.js r170（MIT，686,479 字节）落盘 `apps/site-runtime/runtime-vendors/three/`；`skill-cli` 新增 `runtimeVendorRoots` / `PSB_RUNTIME_VENDORS` / `loadRuntimeVendors` 并仅对宿主 `productionStyleFamilyRoots` 下的 `approved` 官方脚本装配 `'host-reviewed'` 增强；`site-runtime` 按需同页去重输出单份 `assets/<sha256>.js` 并于 `boot.mjs` 之前以 `<script defer>` 加载，普通页面 0 字节输出，缺件时 `production` 报 `block.incompatible`（`resource-missing`）而 `review` 局部降级。
  2. **40 套按钮、32 套章头、维护脚本与工作台预览（`D-299`、`D-300`）**：登记 `GET /api/blocks/thumb/:familyId/:blockId/:version`、`GET /api/blocks/preview/:familyId/:blockId/:version` 与 `GET /api/blocks/preview-asset/:hash` 三条只读路由契约，并按 B1-2～B1-5 切片推进外观面板、自动化脚本、样片装配与工作台挑积木重构。
- **验证**：B1-1 切片以 `pnpm docs:check`、`pnpm deps:check`、`pnpm typecheck` 与定向单测结果为准；整阶段以 B1-5 全部落盘后的全仓 `pnpm check`、双入口 Studio 构建、`pnpm test:e2e` 与双视口双底色实拍截图验收为准。

### Round 112：B3 全端四语打通、19 套代表性板块多变体、桌面资源闭包与双端总验收（2026-12-11）

- **议题**：继 Round 111（B1）与 `c0a12a1c`/`7093967c`（B2 两套正式风格族 597 板块还原）合流之后，补齐跨语言包、目录、工作台与风格族运行时脚本的完整四语支持，打通多变体板块清单、服务端路由与工作台界面链路并补齐高价值结构变体，同时封闭桌面安装包预览资源缺口与硬编码磁盘路径，执行双端离线真机总验收。
- **结论**：新增 [ADR-0100](adr/0100-block-variant-metadata-and-preview.md)（`D-301`）并在独立工作树 `feat/b3-i18n-variants-final-qa` 分四波（W1–W4）完成交付，严格维持 `docs/specs/*`、`docs/architecture/studio-http.md`、`pnpm-lock.yaml`、根构建配置与 `black-gold`/`folio-paper`/`folio-gallery` 零改动：
  1. **W1 全端四语与运行时国际化**：`@psb/i18n` `pickLocalizedText` 升级统一 BCP-47 优先级（`zh-CN`/`zh-TW`/`en`/`ja` 及 `zh-Hant`/`zh-HK`/`zh-MO`/`en-US`/`ja-JP` 归并）并同步各包与 Studio 查找逻辑；`packages/templates/src/theme-catalog.ts`（12 类目 123 项）与 `packages/skill-cli/src/site-templates.ts`（6 套整站配方含页面/作品/组照/合集与 `project.navigation` 四语标签）补齐四语；Studio 页面编辑器组件（`BlockEditorView`/`BlockInspector`/`BlockList`/`BlockLibrary`/`CompositionPicker`）将编目名称、变体说明与参数标签改为跟随 `useUiLanguage()` 切换（保持作品内容与预览 `iframe` 追随站点源语言）；`swiss-editorial`（270 块 + 6 组合 + `family.json`）与 `soft-minimal`（327 块 + 6 组合 + `family.json`）完成清单与全部交互 `script.mjs`（`swiss-editorial` 203 份中 179 份含 UI 文案脚本；`soft-minimal` 323 份含 UI 文案脚本）四语改造，并修复 `hero-letterbox-cinema/1.0.0/style.css` 首屏网格行塌陷遮挡主图问题。
  2. **W2 多变体管道、`S1–S9` / `M1–M10` 正式变体与 CSSOM 预览修复**：依 `D-301` 在 `VariantSchema`/`ProjectVariantSchema` 增补可选 `description` 与 `preview`、执行路径/大小写校验与 `loadProductionFamilyCatalog` 按 `${blockId}@${version}` 去重；打通 `GET /api/blocks/thumb/...` `?variant=`、`block-preview.ts` 缺省首变体回退及工作台变体缩略图缓存/说明/计数徽标/切换保存构建导出闭环；落地 `swiss-editorial`（`S1–S9` 共 9 块）与 `soft-minimal`（`M1–M10` 共 10 块）结构/交互级非默认变体及 38 张深浅 `.webp` 缩略图（全库达 597 块 / 616 变体），扩展 `scripts/capture-block-thumbs.mjs --variants` 并发安全采集；修复 Studio 预览 `iframe` 内联 `<style>` 注入触发 CSP `style-src-elem 'self'` 报错问题（`DevicePreviewCanvas.tsx` 与 `preview-edit-bridge.ts` 改为纯 CSSOM 控制）。
  3. **W3 桌面打包资源闭包与本机路径清理**：`apps/desktop` 打包配置与校验同步纳入 `resources/runtime-vendors/three/`（686,479 B）与 `resources/kernel/images/`（8 张预览样片 `.webp`，修复打包态单块预览缺图失败）、在 `create-project`/`services`/`psb.cmd` 透传 `PSB_RUNTIME_VENDORS` 并将 `installPreviewToken` 扩展至 `/api/blocks/thumb*` 与 `/api/blocks/preview*`；移除 `capture-block-thumbs.mjs`、交互测试与 `w16-s7-p8-*.mjs` 中的个人绝对路径。
- **验证（W4 终态实测，`PLAYWRIGHT_BROWSERS_PATH=D:\software\develop\playwright`）**：
  - `node scripts/refresh-block-digests.mjs --family all --check` 退出 0（0 偏差：`swiss-editorial` 270 块 + 6 组合 `digest=8cca5573b36f854b1ae659650cd114e5a2c531c43711bb08f78c4ed02e467049`，`soft-minimal` 327 块 + 6 组合 `digest=43f2d28101c07b633616fe8a54abfababd4a3a9a427df0b29154798e236f6ec7`）；
  - `pnpm format:check`、`pnpm skills:check`（17 份）、`pnpm commands:check`（17 文档 / 42 示例）、`pnpm typecheck`、`pnpm deps:check`（1,503 模块 / 1,959 依赖 / 0 违规）、`pnpm lint`（0 error / 16 既有 warning）、`pnpm fixtures:verify`（2 文件 8 通过 + 1 跳过）与 `pnpm test:e2e`（38/38）全部退出 0；排除 `.gitignore` 屏蔽 `review-assets/` 导致的 3 份历史单测后全量单测 **302/302 文件（4,097 通过 + 2 跳过）** 全绿（完整 `pnpm check` 305 文件中仅该 3 份及 `pnpm test:desktop` 中的 `desktop-new-site.packaged.spec.ts:140` 报 `ENOENT`）；
  - `pnpm --filter @psb/studio build`（736 模块，CSS `363.88 kB`）与 `pnpm package`（`0.0.0-7093967` NSIS/Portable/`win-unpacked`）出包后通过仓库外实机 Electron `BrowserWindow` 冒烟验证（`0` 报错，多变体 `split-masthead` 与 3D `three-hand-curl` 全资源 200）；6 套配方四语离线导出（300 份 HTML / 65 轮 Chromium 审计）0 外网/0 内联/0 报错/`three.min.js` 按需加载，Studio Chromium 实时验证 0 控制台/页面报错、`injectedStyleTags: 0`、四语编目与变体切换及 390px 手机预览框无溢出全通。详见 [B3 工作树手记](records/2026-12-11-b3-工作树手记.md)。

### Round 113：主线 A 施工包 2——退役初代 folio 风格族、v1 旧模板与迁移通道（2026-12-11）

- **议题**：依据已确认的退役决策清退仓库内初代 `folio-paper`/`folio-gallery` 风格族、9 套 `v1` 旧预设（`apps/site-runtime/templates/`）、`v1 → v2` 迁移及恢复通道与 `photography-portfolio` 起步搭配，并将 Studio 与桌面新建默认搭配切换为 `swiss-editorial-portfolio`。
- **结论**：新增 [ADR-0101](adr/0101-retire-v1-templates-and-folio-families.md)（`D-302`），同步标注 [ADR-0078](adr/0078-w16-s7-p3-p4-conservative-policy.md)（`D-227`）、[ADR-0091](adr/0091-site-template-recipes.md)（`D-275`）与 [ADR-0093](adr/0093-personal-site-blocks-and-project-custom-blocks.md)（`D-278`）取代关系，并在工作树 `feat/a12-black-gold-retire-and-showcase` 完成清理：
  1. 永久移除 `apps/site-runtime/style-families/{folio-paper,folio-gallery}` 与 `apps/site-runtime/templates/`；删除 `packages/project-io/src/migration*.ts`、`apps/studio/src/server/migration.ts`、`/api/migration/*` 路由及 Studio 界面升级规划/恢复提示逻辑（保持 62 条冻结诊断码、`TemplateSwapCard` 及 `/api/template*` 换版链路与 `v1` 只读兼容能力不变）。
  2. 更新 `@psb/skill-cli` `site-templates.ts`/`deps.ts`、Studio `server-init.ts`/引导组件/四语字典，以及 `apps/desktop` 打包清单/服务启动/`launcher.html`/`launcher.js`/`psb.cmd`（移除 `photography-portfolio` 与 `templates` 打包资源，切换默认推荐使用 `swiss-editorial-portfolio`，合计 5 套官方搭配 + `blank`）。
  3. 抽离最小测试夹具 `tests/fixtures/legacy-test-templates/`（`editorial-black`、`full-frame`）支撑合法 v1 契约/渲染/换版与夹具验收，删除退役迁移专测并更新桌面闭包/引导/配方测试。
- **验证**：以本轮工作树实际执行的 `node scripts/refresh-block-digests.mjs --family all --check`、`node scripts/check-agent-docs.mjs`、`pnpm check` 与 `pnpm fixtures:verify` 实测结果为准。

### Round 114：并行汇流 C2（看片选片与无损图片保护）与 C3（内置零依赖 MCP 服务与 AI 建站连接中心）（2026-12-12）

- **议题**：在 C1（门面实拍与双平台 CI 绿灯）之后通过两条互不干扰的并行工作树同步交付两项核心产品能力——摄影师高频看片选片与三项无损图像版权保护（C2），以及零外网免密钥的内置标准 `psb mcp` 通信通道与工作台 `#/ai` 连接向导（C3）——并解决验收查出的 Windows 安装包直接启动 `.cmd` 报 `EINVAL` 限制后汇流 `main`。
- **结论**：
  1. **C2（[ADR-0102](adr/0102-photo-culling-and-image-protection.md) / `D-303`）**：向后兼容扩展 `AssetSchema`（`rating`/`pickFlag`）与 `SettingsSchema`（`mediaProtection`），在 `@psb/media` 与 `@psb/skill-cli` 实现原片 100% 只读的无损边角文字/PNG 徽标水印及纸白/深墨非 GPS EXIF 底框（联动 `paramsDigest` 与 `.psb-digest` 侧车失效重建），在 `@psb/site-runtime` 输出严守 `script-src 'self'` 的防右键/禁拖拽外置模块，并在 Studio 补齐持锁批处理接口、灯箱快捷键看片、多维筛选、四语字典与设置页实时预览。详见 [C2 工作树手记](records/2026-12-12-c2-工作树手记.md)。
  2. **C3（[ADR-0103](adr/0103-builtin-mcp-server-and-ai-hub.md) / `D-304`）**：在 `packages/skill-cli/src/mcp` 构建零重型第三方依赖的双帧 JSON-RPC 2.0 `stdio` 服务（5 只读含 GPS 剥离 + 5 受控写盘 + 3 资源 + 6 引导 Prompt），在 Studio 服务端新增 `/api/mcp/presets` 与桌面专属 `.bak` 安全合并写入 `/api/mcp/apply`（修复 `resolveDesktopCommand` 在 Windows 打包环境下优先直调安装主程序 + `ELECTRON_RUN_AS_NODE=1` 启动 `kernel/server.mjs --cli-mode mcp` 并透传随包资源与 `PSB_GIT_EXECUTABLE`），并在工作台新增侧栏第 8 入口 `#/ai` 与独立四语心愿卡界面。详见 [C3 工作树手记](records/2026-12-12-c3-工作树手记.md)。
  3. **硬边界与主仓汇流同步**：冻结规格（含 62 条诊断码）零改动；按双工作树约定汇流后统一刷新 `docs/README.md` 索引与 `docs/ROADMAP.md` 进度。
- **验证**：以汇流收口全部定稿后主仓库（含完整 `apps/site-runtime/review-assets/`）实跑的 `pnpm docs:check`、`pnpm docs:bilingual:check`、`node scripts/refresh-block-digests.mjs --family all --check`、`pnpm check`、`pnpm fixtures:verify`、`pnpm --filter @psb/studio build`、`pnpm --filter @psb/desktop build:kernel` 与 `pnpm test:e2e` 实测结果为准。

### Round 115：Wave 1 并行汇流与收口接线（1A–1E）（2026-12-18）

- **议题**：将 5 条并行开发线（`1A` 人机并发冲突守卫与只读同步、`1B` 开放多工具 MCP 接入向导、`1C` 19 套双语建站技能卡 v4 与根目录 `AGENTS.md`、`1D` 安全把关与视觉提案箱、`1E` 联系表选片、品味档案与意图工具矩阵）汇流至 `feat/w1-merge`，补齐跨轨集成接线与文档连续性，同时预留 Wave 2 Track 2B 原型沙盒提案 `ADR-0113`。
- **结论**：
  1. **MCP `supportsElicitation` 会话能力接线**：`packages/skill-cli/src/mcp/server.ts` 在 `initialize` 采集 `params.capabilities?.elicitation` 并写入 `McpRuntimeContext`，在 `psb_manage_proposals` 与 `psb_compose_page_blocks` 中按客户端真实能力输出结构化追问或文本兜底。
  2. **Studio 前端跨轨集成**：`StudioApp.tsx` 挂载侧栏「提案箱」导航与待审徽标（响应初始加载、`proposal.created`/`proposal.resolved`/`session.released` SSE 与 `ProposalsDrawer` 解决事件），并将 `isAiTakeoverLocked` 透传至 `PageEditorPage` 订阅 `psb:state-changed` 实现不重挂载即时锁定与刷新；`AiHubPage.tsx` 通过 `taste-client.ts` 接入 `#/ai`「摄影品味档案」表单；对齐 `types.ts` 中 11 个 `McpClientId` 与 `routes.ts` 允许客户端报错口径。
  3. **ADR 与文档总览收口**：新增 `ADR-0113`（`proposed`）保持 `0001..0114` 编号连续，在 `docs/ARCHITECTURE.md` §2 登记 `D-309`–`D-315`，并重生成 `docs/README.md` 索引。
- **验证**：在 `w1-merge` 工作树执行 `pnpm typecheck`、`pnpm deps:check`、`pnpm skills:check`、`pnpm commands:check`、`node scripts/check-skill-commands.mjs`、`pnpm docs:check`、`pnpm docs:bilingual:check`、`pnpm lint`、`pnpm format:check` 及独立测试与 E2E 门禁实测验证。

### Round 116：Wave 2 AI 协作拓展合流与实机打包收口（ADR-0108～ADR-0114 定稿）（2026-12-18）

- **议题**：将 Wave 2-0 前置契约与 Track 2A（双轨视觉拍图与自审）、Track 2B（同源原型工坊与四步转正工厂）、Track 2C（无状态远程 MCP 与部署差异预览）按序汇流至 `feat/w2-closeout`，完成 `systemDeps` / `factory.ts` 真实 `VisualCaptureProvider` 联调、Windows 打包与仓外实机验证及文档收口。
- **结论**：
  1. **Wave 2-0 与三线并行合流**：依次并入 `feat/w2-0-contracts`（`97311d67`）、`feat/w2a-visual-capture`（`aced1472`）、`feat/w2b-prototype-factory`（`2c38e7d5`）与 `feat/w2c-remote-deploy`（`431b1b37`），守住 `F1`/`F5`/`F8` 包分层、`.lock` 红线 7、`assets/originals/` 只读与 `deploy-vault.ts` 密钥隔离、自托管零路径泄露及独立 Bearer 令牌与严格 CSP / 32 KB 脚本守卫。
  2. **Closeout 默认拍图接线与移动端溢出修补**：`packages/skill-cli/src/deps.ts`（`systemDeps`）默认解析 `resolveVisualCaptureProvider`，`packages/skill-cli/src/index.ts` 导出 `resolveVisualCaptureProvider`、`evaluateVisualAudit` 与 `buildThumbViewportSpec`，`packages/skill-cli/src/prototype/factory.ts` 打通双视口检查、`640px` 双底色缩略图生成及 `renderPrototypeThumbnailHtml` 移动端基础图片限宽；`psb-prototype` 双语指南还原为 `version: 4` 并同步生成物；定稿 [ADR-0113](adr/0113-same-origin-prototype-sandbox-and-promote-factory.md)（`D-314`），`ADR-0108`～`ADR-0114` 全部为 `accepted`。
- **验证**：在 `feat/w2-closeout` 实跑 `pnpm check`（352 测试文件、4,351 用例通过）、`pnpm docs:check`、`pnpm docs:bilingual:check`、`pnpm package`（`0.0.0-f90b2c0`）、`pnpm test:desktop`（14 通过 + 2 安装候选条件跳过）、仓外 `win-unpacked` 实机 `desktop-electron` 离屏截图与同屏热刷新及转正落盘，以及 4 张新增界面真实渲染截图抽查；`main` 分支保持 `77636c06` 未合并或推送。

### Round 117：v0.1.0 公开首发冲刺 R1–R3 全线合流与发版前终验（ADR-0115～ADR-0118，2026-12-19）

- **议题**：按已拍板冲刺方案分三阶段收口 `v0.1.0` 公开发布前置缺口：远程 MCP 安全加固与令牌治理（R1-A）、精简生产 Docker 内核与 macOS Git 探测修复（R1-B）、多语言实体标题/单帧附注与原片回收站/Git 正向还原契约及界面（R2-0/R2-A/R2-B），并在集成分支补齐 0 元在线样板展示站与全套发版前实测验收（R3）。
- **结论**：
  1. **R1（`ADR-0115`/`ADR-0116`，`feat/r1-integration` @ `04f7a023`）**：完成 SSRF 防护、人类审批硬拦截、令牌权限/有效期/上限/限流/审计、单文件 `dist-server/server.mjs`（`18.18 MB`）两阶段非 root 镜像、多架构 GHCR CI、增强健康检查、Coolify/Dokploy 部署模板、`PSB_MEDIA_CONCURRENCY` 钳位与 macOS `xcode-select -p` 探测修复，并将 `dist-server/` 排除出格式/检查/依赖门禁。
  2. **R2（`ADR-0117`/`ADR-0118`，`feat/r2-0-contracts` @ `0ea182b1` → `feat/r2a-desktop-ux-safety` @ `a063c7d5` + `feat/r2b-multilocale-polish` @ `d197efc4`）**：完成向后兼容可选 `titleLocalized`/`nameLocalized`/`sceneNotesLocalized` 与冻结 `data-model.{md,en.md}` 同步；新增 `.trash/assets/` 五个持锁原语与自动快照正向 Git 还原原语（`lock.ts` 零改动）；落地桌面外部拖拽、备份对称、原片回收站、历史差异恢复、自托管改密、最近项目 20 条置顶搜索、窗口状态记忆、崩溃三选一、`Cmd/Ctrl+K` 命令面板、多语言编辑与 `CHK-04`、提案箱四语与未保存守卫。
  3. **R3 合流与发版前深度排查修复（`feat/r3-v010-closeout`）**：新增 `scripts/build-showcase-pages.mjs` 与 `.github/workflows/showcase-pages.yml`（动态适配 `zh`/`zh-CN`/`en` 产物目录，`37ef3703`）；修复编辑器离开弹窗确认二次拦截与对比框标题定位（`80b97edd`）；随后完成三路深度审计并按 4 批本地提交加固：`c3253c30`（Git 还原/回收站隔离提交/SSRF/回环代理与限流）、`4c0e2a4f`（macOS Git 接线/多拖入/导航多语言 H1 修复/部署模板与 CI）、`0157bb16`（深浅主题令牌/引用检查重试/四语 AI 提示/命令面板与热更新警告 27→23）、Slice 4（`r2-safety-and-multilocale.spec.ts`、样板站运行时验证与 `studio-http.md` 契约同步）。
- **验证**：在 `feat/r3-v010-closeout` 全部提交落地后将串行复跑 `docs:check`、`docs:bilingual:check`、`@psb/studio build`、`build:server`、`pnpm check`、`fixtures:verify`、`test:e2e`、`pnpm package`、`smoke:packaged` 与 `test:desktop`，最终实测数字记录于本机本地报告 `_local/v010-r3-acceptance-and-checklist.{md,html}`；`main` 分支保持 `3e6c2bcb` 未合并、未升版、未打标签或推送。

### Round 118：全仓一致性返修第 1～2 批——高危故障修复与 ADR/规格/文档统一（ADR-0119～ADR-0120，2026-12-21）

- **议题**：依据全仓名称、图标与规则一致性排查结果（40 项高+中优先级问题分 6 批推进），先完成第 1 批高危故障修复，再在第 2 批按 `AGENTS.md` §3 先行增补 ADR 后统一冻结规格、门禁脚本、技能卡与开源治理文档。
- **结论**：
  1. **第 1 批（高危故障修复）**：修正桌面 NSIS 卸载清理同时覆盖 `%APPDATA%\light-studio` 与 `%APPDATA%\@psb`；抽离共享备份清单 `apps/studio/src/server/backup-manifest.ts` 统一服务端与桌面端备份恢复白名单（补齐 `compositions/`、`migrations/`、`.agents/`、`AGENTS.md`、`.gitignore`、`.gitattributes`）；消除 `main.ts`、`mcp-config.ts` 与 `release.yml` 中的 `0.0.0` 版本硬编码与 `INPUT_RELEASE_TAG` 忽略缺陷；补齐 `block-editor-copy.ts` 简繁 `{slot}` 占位符、`THIRD-PARTY-NOTICES.md` 的 `sharp 0.35.6` 及 `proposals-copy.ts` 两处繁体错字。
  2. **第 2 批（[ADR-0119](adr/0119-cli-surface-session-end-tiered-publish-and-spec-reconciliation.md) / `D-320`、[ADR-0120](adr/0120-ui-kit-lucide-react-icon-dependency.md) / `D-321`）**：正式登记 CLI 全部 12 个顶级命令并取消 `scripts/check-skill-commands.mjs` 排除盲区；对齐 `session end` 收尾权、`tiered`/`staging` 构建导出行为、`.studio/` 明文密钥禁写边界、`12 段 / 62 条` 诊断码、`renderContractVersion: 3|4`、`webp + avif` 派生格式、退役旧名标注及全量 `docs/specs/*.en.md` 冻结状态与日期；同步 `AGENTS.md`、`DESIGN.md`、`README*`、`CONTRIBUTING*`、`SECURITY.md`、`THIRD-PARTY-NOTICES.md`、`bug_report.yml`（Windows & macOS 双平台 + 远程 `/api/mcp`）、`GOVERNANCE.md` 与 PR 模板对齐，并留存 [治理变更记录](records/2026-12-21-治理变更.md)。
  3. **第 3～5 批（术语、图标品牌与对外代号收口 / `D-322`）**：四语术语、品牌名与 `MB/KB` 单位全仓统一；`@psb/ui-kit` 引入 `lucide-react` 封装语义图标层并替换全站 200+ 手写 SVG 与文字符号图标，抽离 `<BrandMark />` 并重截 4 张展示图；按项目域名 `lightstudiohq.com` 将桌面 `appId` 迁至 `com.lightstudiohq.app`，并将根包名、通知协议与自托管部署服务名统一为 `light-studio`（保留 `@psb/*`、`psb` CLI、`.studio/` 与 `PSB_*`）。
  4. **第 6 批（[ADR-0121](adr/0121-unified-content-trash-restore-and-purge.md) / `D-323`，`R-M06`）**：补齐作品、合集与页面的统一回收站列表、受锁精准恢复（含缺失原片守卫、父级缺失自动升顶、首页/`detail-preset` 单例守卫、地址与 I-07 自愈、默认不自动回填顶部导航）、单条二次确认永久清理及构建期 `restored` 过滤，将 Studio 设置页升级为四语统一「回收站」面板并同步冻结规格与 `psb-organize` 技能卡。
- **验证**：以各批落地后实跑的 `pnpm skills:gen`、`pnpm skills:check`、`pnpm commands:check`、`node scripts/check-agent-docs.mjs --write-index`、`pnpm docs:check`、`pnpm docs:bilingual:check` 与 `pnpm check` 为准。

### Round 119：图标系统升级至 `@phosphor-icons/react` 与全仓语义/样式治理（ADR-0123 / D-325，2026-12-24）

- **议题**：基于全仓代码审计、39 张实机截图审查及主流图标库评测，将底层图标库从 `lucide-react` 升级为 `@phosphor-icons/react@2.1.10`（`MIT`）+ 8 枚摄影定制 SVG，并一次性治理语义缺陷、尺寸冲突、零图标空白区及跨表面 SVG 不一致。
- **结论**：
  1. 在 `packages/ui-kit` 严格按 `/dist/ssr/*` 单图标子路径导入 Phosphor（兼容 `apps/studio/vite.config.mjs` 的 `treeshake: false`），通过 `eslint.config.mjs` 锁死边界并禁用 `lucide-react`。
  2. 新增 8 枚 `256×256` 摄影定制图标，确立 `regular / fill / light / duotone / bold` 多字重分工与 `12/14/16/20/24/36px` 偶数阶梯，清理 `prototype-theme.css` 冲突覆写。
  3. 修复 11 项 P0/P1 语义缺陷与多义/分裂问题，退役 `u3-icons.tsx`，补齐原型工坊、命令面板、认证/初始化页与空状态图标，并将 `site-runtime`（灯箱含缩放图标切换、语言切换器）与桌面启动页内联 SVG 统一为 Phosphor `256×256` 几何。
- **验证**：以本次落地后实跑的 `pnpm check`、`pnpm docs:check`、`pnpm docs:bilingual:check`、`pnpm --filter @psb/studio build` 与 `pnpm test:visual` 实测结果为准。
