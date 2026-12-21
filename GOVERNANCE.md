# 仓库治理（GOVERNANCE）

本文件适用于 **Light Studio（光影工坊）**，回答四个问题：**谁决定、能改什么、怎么合并、怎么发版**。它不写「怎么贡献」（见 `CONTRIBUTING.md`）、不写「漏洞怎么报」（见 `SECURITY.md`）、不写「行为规范」（见 `CODE_OF_CONDUCT.md`）。三者与本文件冲突时，以本文件的过程条款为准，并在下一次治理变更里对齐。

## 1. 适用范围与效力

- 适用：本仓库的代码、文档、模板、发布动作与以项目名义的对外沟通。
- 事实源优先：`docs/ARCHITECTURE.md` 的决策表（D-0xx、C-0x）与 `docs/specs/` 的冻结契约定义「是什么」；本文件只管「由谁、按什么程序改」。两者冲突时以事实源为准，并按第 8 节修本文件。
- 生效方式：合并进 `main` 即生效；不追溯已合并的历史。

## 2. 协议与著作权（D-016）

| 项 | 内容 |
| --- | --- |
| 协议 | AGPL-3.0 |
| 允许 | 自由使用、修改、分发 |
| 要求 | 分发、或把改过的版本作为网络服务提供，都必须同样以 AGPL-3.0 开源（含修改部分） |
| 著作权 | 归作者 |
| 外部贡献 | 需签 CLA（见第 3 节） |

- 判定口径：把改过的版本部署成他人可访问的站点或服务，视同分发，触发开源义务。
- 动机（D-016 原文诉求）：「防止别人拿代码闭源改一改去卖钱」。AGPL 与 CLA 是这一诉求的两个支点：前者约束使用方，后者保留商业双许可的可能。
- 代价：部分商业用户会因此不采用。此处不做例外授权；真要开例外，走 ADR 并公开理由。
- `LICENSE` 文本随建仓落到根目录，本文件不复述条款。

## 3. CLA 与分阶段机制

**为什么需要**：没有 CLA，任何一份外部贡献都会把项目永久钉在「AGPL 单轨」上——将来要谈商业双许可时，得回头找每一位贡献者补签。CLA 的作用是把这一步提前，不是拿走贡献者的著作权。

### 3.1 现阶段：PR 模板勾选 + 合并时记录

1. PR 模板含一条勾选项：「我已阅读并同意 CLA」。勾选是**声明**，不是签署凭证。
2. 真正的凭证是记录：站长在**合并时**把签署人追加进 `docs/contributing/cla-signees.md`。
3. 该文件由 Owner 维护，只增不改；一行一人一次，格式固定：

| 签署日期 | PR | GitHub 用户名 | 姓名（可选） | CLA 版本 | 记录人 |
| --- | --- | --- | --- | --- | --- |
| 2026-10-18 | #12 | @someone | 张三 | v1.0 | @Fu-Jumping |

4. 上表首行只是格式示例，不是真实签署记录；取数规则：GitHub 用户名以 PR 作者为准，`CLA 版本` 取 CLA 正文的版本号，`记录人` 写执行合并的人。
5. 未勾选、或勾选了但没记录的 PR，状态是「待补签」，不是拒稿；补齐后继续合并。
6. 记录缺行的后果由 Owner 承担：台账不全时不得发布，也不得对外声称已完成 CLA 治理。

### 3.2 达成规模后：自动签署

- 触发条件（任一即可）：外部贡献者累计达 10 人；或手工记录开始漏记；或开始接收企业身份贡献。
- 方案：改用 CLA Assistant 一类工具，在 PR 上自动校验签署状态，签署记录存外部系统并在仓库留链接。
- 迁移动作：切换当天把 `docs/contributing/cla-signees.md` 标记为历史台账，此后不再双写；新签署只走自动工具。

### 3.3 协议正文与生效版本

- 个人贡献者许可协议（v1.0）正文已落盘于 `docs/contributing/cla.md`，与 `.github/pull_request_template.md` 勾选框及 `docs/contributing/cla-signees.md` 台账配合执行。
- 不做企业级 CCLA（企业贡献协议），除非真的出现企业贡献者，并按第 5 节开 ADR。

## 4. 角色

| 角色 | 能做 | 不能做 | 现状 |
| --- | --- | --- | --- |
| Owner（站长） | 定产品范围；合并任何 PR；发版与打 tag；任免 Maintainer；经 ADR 改冻结契约；执行行为准则与安全响应 | 直接 push `main`；跳过 ADR 改冻结契约；跳过第 8 节改治理文件 | 一人，`@Fu-Jumping` |
| Maintainer | 审 PR；合并符合规范的 PR（冻结契约与治理文件除外，除非 Owner 逐次授权）；triage issue；回讨论 | 定产品范围；发版；改冻结契约；改治理文件；任命其他 Maintainer | 目前无 |
| Contributor | 提 issue、提 PR、参与评审与讨论、写文档与模板 | 合并任何 PR（含自己的）；直接 push `main`；代表项目对外承诺 | 任何人 |

- **只有 Owner（以及将来被任命的 Maintainer）能合并 PR。**
- **任何人不得合并自己的 PR。**唯一例外：Owner 自己的 PR——现无第二人可合并，允许自合并，但必须在 PR 正文写明自查范围；出现第一位 Maintainer 后，此例外自动失效。
- 角色由行为与授权产生，不由头衔产生；Owner 变更只有第 9 节的移交情形。

## 5. 决策方式

| 决定什么 | 谁决定 | 载体 |
| --- | --- | --- |
| 产品范围（做什么、不做什么、顺序） | Owner | `docs/ROADMAP.md`、`docs/ARCHITECTURE.md` 决策表 |
| 工程决策（接口、目录、规则、依赖、协议） | Owner 拍板，ADR 留档 | `docs/adr/NNNN-标题.md` |
| 改冻结契约（11 份 `status: frozen`） | 先有 ADR，再改契约正文 | ADR + `docs/specs/*` 等 |
| 实现细节（怎么写、命名、测试组织） | 作者与评审共识 | PR 描述、`docs/dev/` |

### 5.1 ADR 规则

- 路径与命名：`docs/adr/NNNN-标题.md`；四位编号、连号、作废也不复用。
- frontmatter 至少含 `status` / `date` / `deciders` / `sources`；`status` 取 `accepted` / `superseded` / `rejected`。
- **只可取代，不可改写**：结论变了就新写一份，旧的那份只把 `status` 改成 `superseded` 并指向新的编号。
- **必须写「否决了什么」**：至少一条被否决的备选方案、否决理由、以及因此付出的代价。
- 必须写影响的下游：哪份文件、哪个包、哪条规则会跟着变（依赖图见 `docs/specs/README.md` §3）。
- 冻结契约的改动，PR 正文必须链接对应 ADR；没有链接的 PR 不合规，不进入评审。

### 5.2 事实冲突怎么办

1. 先不动手改任何一方，在 issue 里把「谁说了什么、在哪一行」列成事实清单。
2. 用 `docs/specs/README.md` §4 的字段归属表找唯一权威，而不是投票或比谁写得多。
3. 仍定不下来，由 Owner 拍板并开 ADR；结论写进决策表，不留在一串 PR 评论里。

## 6. 分支与合并

- 主干是 `main`。**禁止直接 push**，一个字也走 PR；唯一例外是建仓期尚未开启 PR 权限的初始化提交。
- 分支名 `<类型>/<主题>`，主题用小写英文与短横线。贡献者日常九类（`feat`、`fix`、`docs`、`refactor`、`test`、`chore`、`ci`、`build`、`perf`）与 Owner 专用的两类（`release`、`hotfix`）与 `CONTRIBUTING.md` §5 及 `docs/dev/release.md` 保持一致：

| 类型 | 用于 |
| --- | --- |
| `feat` | 新能力 |
| `fix` | 修缺陷 |
| `docs` | 只改文档 |
| `refactor` | 不改行为的重构 |
| `test` | 测试与夹具 |
| `chore` | 配置、依赖、脚本 |
| `ci` | CI 工作流与自动化门禁 |
| `build` | 构建系统与打包配置 |
| `perf` | 性能优化 |
| `release` | 发版准备（仅 Owner） |
| `hotfix` | 紧急线上热修（仅 Owner） |

- 一条分支一个目的；不打算合并的分支不留长期挂着——超过一个发布周期就关闭或写明原因。
- PR 正文按 `.github/pull_request_template.md` 写清六段：`Summary` / `Before & After` / `Why & Scope` / `Validation & Screenshots` / `Release Note` / `Checklist`；没有用户可见变化时，`Release Note` 保持 `NONE`。
- 评审必须看完整 diff；评审人不能是作者本人。
- `main` 的期望保护：需要 PR + 至少一次 Owner 评审。分支保护在 GitHub 免费私有仓不可用时，靠本条款与 `CODEOWNERS` 人工执行，不因此放宽。

## 7. 发版

- 版本管理：changesets 加 **fixed 组**（D-020 / D-026）——13 个包同号，一个版本号走天下。
- 版本号语义：`0.x` 阶段 minor 可以含破坏性改动，patch 只修缺陷；`1.0` 起按 semver 严格执行。
- Changelog 由 changesets 生成，不手改；tag 命名 `v<version>`，与该版本 `package.json` 的版本一致。
- 发版权归 Owner；Maintainer 不发版、不打 tag。
- 操作细节（changeset 命令、发版检查单、回滚与撤回）以 `docs/dev/release.md` 为准；本文件只定「谁发、发什么号」。

## 8. 改治理文件

- 范围：`GOVERNANCE.md`、`CODE_OF_CONDUCT.md`、`SECURITY.md`、`CONTRIBUTING.md`，以及 `.github/CODEOWNERS` 与 PR 模板。
- 流程：PR + **Owner 明确同意** + 在 `docs/records/` 留一条 `YYYY-MM-DD-治理变更.md`。
- 该记录的必备内容，缺一项即视为流程未完成：
  1. 改了哪些文件、哪几节；
  2. 为什么改（触发事实，而不是「顺手优化」）；
  3. 谁同意、在哪同意（PR 链接）；
  4. 影响面（对贡献者、对发布、对在途 PR 的影响）；
  5. 生效日期。
- 记录只增不改；后续变更另写一条，不回改旧记录。
- 与冻结契约相关的治理变更，仍要按第 5 节先开 ADR。

## 9. 利益冲突与移交

### 9.1 利益冲突

- 自审禁止：作者不评审、不 approve 自己的改动（Owner 的自合并例外见第 4 节，且必须写明自查范围）。
- 披露：评审到与自己的雇主、客户、商业合作相关的 PR 时，在 PR 里一句话说明，由 Owner 决定是否换人。
- Owner 的商业动作（例如双许可谈判）影响本仓方向时，先在 issue 里公开边界再动手，避免治理规则被商业目标临时改写。

### 9.2 Owner 长期不活跃

- 判定（同时满足）：连续 **6 个月**无合并、无发布、无 issue 回复；且已有明确愿意接手的人。
- 移交三步，缺一步不算移交完成：
  1. 在 `docs/records/` 写 `YYYY-MM-DD-owner-移交.md`：判定依据、接手人、生效日期、原 Owner 是否声明异议；
  2. 更新 `.github/CODEOWNERS`，把 `@Fu-Jumping` 换成接手人的真实用户名（多人时按目录分配）；
  3. 在仓库置顶 issue 或 Release 说明里公告一次。
- 无人接手时，仓库进入只读式维护：不再合并新增功能，但可合并安全修复与文档更正；协议不得由旁人改动。
- Owner 主动退出走同一套三步，可省略「6 个月」判定。

## 10. 不承诺的事

- **不承诺响应 SLA**：issue 与 PR 的回复时间没有上限，催更不改变优先级。
- **不承诺接受所有 PR**：范围、风格、维护成本任一不合就可能关闭；关闭时说明理由，但不必逐行反驳。
- **不承诺路线图按期**：`docs/ROADMAP.md` 是排序，不是承诺；单人项目的时间不可控。
- **不承诺功能与接口永久保留**：`0.x` 阶段的契约可变，但变必须走 ADR 且在 Changelog 里写明迁移方式。

## 11. 相关文件

| 文件 | 管什么 | 谁能改 |
| --- | --- | --- |
| `CONTRIBUTING.md` | 怎么提 PR、代码风格、提交规范、评审期望 | 第 8 节流程 |
| `CODE_OF_CONDUCT.md` | 行为规范与处理分级 | 第 8 节流程 |
| `SECURITY.md` | 漏洞报告、支持版本、披露政策 | 第 8 节流程 |
| `.github/CODEOWNERS` | 评审归属 | 第 8 节流程 |
| `docs/ARCHITECTURE.md` | 决策表、硬约束、架构事实 | 新决策走 ADR |
| 11 份 `status: frozen` 契约 | `docs/specs/` 8 份（含 `performance.md`）+ `docs/architecture/packages.md` + `docs/dev/testing.md` + `docs/dev/toolchain.md`，清单见 `docs/specs/README.md` §2 | 先 ADR |
| `docs/dev/release.md` | 发版操作细节 | Owner |
| `docs/records/` | 一次性记录：治理变更、移交、调研 | 只增不改 |
| `docs/contributing/cla-signees.md` | CLA 签署台账 | Owner |
