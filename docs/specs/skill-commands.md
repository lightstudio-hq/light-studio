---
title: Skill 命令规范
summary: psb 命令面、参数校验、退出码、stdout 机器接口与 M09-R03 只读锁语义（G-06）
status: frozen
updated: 2026-12-21
sources:
  - docs/ROADMAP.md
  - docs/ARCHITECTURE.md
  - docs/specs/data-model.md
  - docs/specs/project-layout.md
  - docs/specs/build-output.md
  - docs/specs/diagnostics.md
  - docs/specs/checks.md
  - docs/specs/template-contract.md
  - docs/adr/0001-diagnostic-code-set-and-template-segment.md
  - docs/adr/0002-release-blocking-scope-assets-and-template-sandbox.md
  - docs/adr/0003-lock-record-optional-fields.md
  - docs/adr/0005-command-surface-and-asset-import.md
  - docs/adr/0119-cli-surface-session-end-tiered-publish-and-spec-reconciliation.md
  - docs/adr/0121-unified-content-trash-restore-and-purge.md
  - E:\project\code\lnsylight-planning\docs\product\photography-site-builder\MODULES.md
---

> **状态：本文结论已冻结；文中『草案』字样为历史遗留，以 frontmatter status 为准。** §10 的 S-Q01～S-Q07 已于 2026-10-18 全部关闭（S-Q01 走 ADR-0003，已 accepted），本文按关闭后的结论写成；§11 所列实现与门禁条件的落地进度见 `docs/ROADMAP.md`。
> **上游**：`MODULES.md` M09-R01～R04（四类任务、命令白名单、证据链）、M07-R01～R08（保存链、分级检查、诊断、恢复、发布）；`ARCHITECTURE.md` §11（四层边界、失败模型、事务、锁）、C-03 / C-04 / C-08 / C-12 / C-14；`data-model.md`（G-01）、`project-layout.md` §7 与 §10（G-02）、`build-output.md` §5 / §10 / §11（G-08）、`diagnostics.md`（G-03）、`checks.md`（G-04）
> **下游**：`packages/skill-cli`（实现）、`.agents/skills/`（Skill 正文，本规格只定命令面，不写 Skill 文案）、`scripts/check-skill-commands.mjs`（§9 的验收脚本）
>
> 本文只定义**命令叫什么、参数怎么校验、退出码是什么、stdout 长什么样、锁怎么算持有了**。不定义字段语义（G-01）、不定义诊断 code 与 severity（G-03）、不定义检查规则与分级语义（G-04）、不定义产物结构（G-08）、不定义界面动作。
> **引用口径**：M09-R01～R04 的编号权威在 `MODULES.md` §M09；同目录 `PRD.md` 已改为跳转页，正文没有 `M09-Rxx` 编号。

---

## 1. 这份契约要解决的四件事

| # | 要解决的问题 | 判据 |
| --- | --- | --- |
| A | agent 不会各自发明参数 | 参数、默认值、校验规则只有一份；`--help` 由同一份 schema 生成 |
| B | 退出码能对上 code | 退出码是 `Result` 形状的函数，诊断细节在 stdout 的 `diagnostics[]` 里按 code 区分 |
| C | 人能读、机器也能读，且不打架 | stdout 只放 JSON，人话与进度一律 stderr |
| D | AI 改版期间工作台必须全只读，且不会自己解锁 | 一把项目锁 + 两种持有模式；解锁是**显式动作**，不是副作用 |

**贯穿全篇的一条边界**：`packages/*` 导出普通函数，`skill-cli` 直接 import，不经 HTTP（`ARCHITECTURE.md` §11.1）。所以本文的每条命令都必须能在**没有界面**的情况下完成它的全部工作；任何需要界面参与才能成立的语义（弹窗确认、按钮点击）都不是契约。

## 2. 命令面

可执行名 `psb`（`packages/skill-cli` 的 bin，`ARCHITECTURE.md` §11 与 `build-output.md` §11 已使用该名）。

### 2.1 业务命令（12 个顶级命令：18 条创作与导出命令 + `session` 组 + 3 组工程与协作命令）

命令面总数：**12 个顶级命令**——既有 5 条基础命令（`init` / `check` / `build` / `publish` / `verify`，其中 `verify` 是 `check --level publish` 的别名、不新增实现，语义不变）+ **13 条内容与结构命令**（ADR-0037：2 读 + 8 结构写 + 2 撤下/取回 + 1 打包）+ **`session` 组**（`begin` / `status` / `end` / `force-unlock` 四个子命令）+ **3 组工程与协作命令**（`deploy-check`、`mcp`、`proto init|check|promote|clone-block`，经 ADR-0103 / ADR-0113 / ADR-0119 正式纳入）。13 条内容与结构命令的逐条参数、信封字段与退出码以 **ADR-0037 §2.3 为唯一权威**；`import` / `asset add` / `module` / `content edit|add|rm` / `repair` / `deploy` / `serve`、13 条内容/结构命令任何接受自由文本的形态与永久清空回收区的形态一律不在命令面上（§2.3）。

| 命令 | 一句话 | 写盘 | 取锁 | 落地阶段 |
| --- | --- | --- | --- | --- |
| `psb init` | 在目标目录建出 G-02 §2 的目录树与最小 `project.json` | 是 | 是 | 阶段 1 |
| `psb check` | 跑 G-04 的分级检查，只产出结论与诊断 | 否 | 否 | 阶段 1 |
| `psb build` | 调 `packages/compose` + `site-runtime` 产出 `dist/<locale>/` | 是 | 是 | 阶段 1 |
| `psb publish` | 重新构建 → 前置校验 → 写 `publish-record.json` → 原子替换正式产物 | 是 | 是 | 阶段 2 |
| `psb session begin\|status\|end\|force-unlock` | 申请 / 查询 / 释放 AI 只读交接会话 | 是（仅 `.lock`） | 见 §4 | 阶段 1（`begin` / `status` / `end`） |
| `psb verify` | **别名**，等价 `psb check --level publish` | 否 | 否 | 阶段 2 |
| `psb content list` | 目录卡：id、名称、所属、状态、路径；坏文件列末尾并计数 | 否 | 否 | 阶段 2 |
| `psb content show` | 单实体完整 JSON + 源文件路径 + 引用它的页面 | 否 | 否 | 阶段 2 |
| `psb content work create` | 由素材 id 建作品骨架（1 个 = single、多个 = series） | 是 | 是 | 阶段 2 |
| `psb content work delete` | 移入 `.trash/`（ADR-0038），返回牵连清单 | 是 | 是 | 阶段 2 |
| `psb content collection create` | 建合集骨架，缺省名「未命名合集」 | 是 | 是 | 阶段 2 |
| `psb content collection delete` | 移入 `.trash/`，返回牵连清单；不级联 | 是 | 是 | 阶段 2 |
| `psb link set --work` | 挪作品与合集的成员关系 | 是 | 是 | 阶段 2 |
| `psb link set --collection` | 换合集父子关系；省略 `--parent` = 提到最外层 | 是 | 是 | 阶段 2 |
| `psb link set --nav` | 设页面导航槽；槽位冲突即拒绝（ADR-0037 §2.4 注记） | 是 | 是 | 阶段 2 |
| `psb link set --page` | 换页面模块的 source 与顺序（`--modules` JSON 文件） | 是 | 是 | 阶段 2 |
| `psb content hide` | 撤下：站点不出现，文件与地址保留（页面走 `withdrawn`） | 是 | 是 | 阶段 2 |
| `psb content restore` | 取回撤下的内容 | 是 | 是 | 阶段 2 |
| `psb export` | 打包既有 `dist/` 为 zip；不联网、不产生「已上线」 | 是（zip） | 否 | 阶段 2 |
| `psb deploy-check` | 上线前静态包体体检与上线后公网可达性只读探针（ADR-0115 含 SSRF 防护） | 否 | 否 | 阶段 4 |
| `psb mcp` | 启动本地 stdio JSON-RPC 2.0 MCP 服务桥接（`--follow-active` 跟随活跃站点，ADR-0103） | 否 | 按工具 | 阶段 4 |
| `psb proto init\|check\|promote\|clone-block` | 同源交互原型沙盒（`.studio/ai-prototypes/`）创建、体检、克隆与转正工厂（ADR-0113） | 是（沙盒/转正） | `promote` 取锁 | 阶段 4 |

四条落地约定：

1. **`verify` 不是新命令**。`build-output.md` §11 与 §14 已冻结使用 `psb verify` 这个名字，本规格把它定义为 `check --level publish` 的别名，以避免同一件事有两个实现。除 `command` 与 `durationMs` 两个字段外，两者的 stdout 必须逐字节相同（§9 断言 5）。
2. **阶段 1 只要求 `init` / `check` / `build` + `session`**。`ARCHITECTURE.md` §7.3「`skill-cli` 只做三个命令」按**阶段 1 的落地范围**读，**不是**命令面的上限（S-Q03 已定，ADR-0005 已 accepted 2026-10-18）：若读作上限，`publish` / `verify` / `session` 都不能有，M09-R03 与 `build-output.md` §10 / §11 就无处落地。`publish` 与 `verify` 的定义先落、实现后置。未实现的命令**必须**返回退出码 2 与 `errorKind: 'precondition'`、`reason: 'not-implemented'`，**不许**静默返回 0（反例 §8-11）。阶段 1 的验收句见 §5.1。
3. `--help` / `--version` 是唯一输出纯文本到 stdout 的两种调用，退出码 0。
4. **13 条新命令沿用约定 2 的未实现纪律**（退出码 2 + `reason: 'not-implemented'`），且全部受 ADR-0037 §2.2 零文本铁律约束：除 id、枚举、数字、路径外不接受任何自由文本参数；会印在站上的字只能改项目文件。

### 2.2 四类 Skill 任务到命令的映射（M09-R04）

| 任务类 | 命令面 | 说明 |
| --- | --- | --- |
| 初始化 | `init` → `check` → `build` | 首次建站；建完必须能只读复查 |
| 模块定制 | 改 `content/pages/<ULID>.md` 的 `modules[]` 与 `project.json.site.preset` → `check --level source` → `build` | **没有专用命令**。模块只有三类且内嵌在 `Page` 里（`data-model.md` §6.3），它的「合法性」由 CHK-09 / CHK-10 判定，不由命令判定 |
| 内容维护 | 改 `content/*.md` / `content/assets.json` / `content/collections.json` → `check` → `build` | **没有专用命令**。内容改动的正确性判据来自 CHK-01～09，且 M03-R06 要求共用正文的改动影响全部引用——这是检查的职责，不是编辑命令的职责 |
| 错误修复 | `check` → 改文件 → `check` | **没有专用命令**。M07-R05 明令「无法判断原因就写待分析，不伪造结论」；一个自动修复命令在归因不明时只能猜，属于禁止项 |

**为什么把「模块定制 / 内容维护」做成裸文件编辑，而不是两条命令**：这两类任务的输入是**用户的意图**，不是**结构化的参数**。给它们造命令（`psb module add --type=gallery --mode=follow`）等于把 Studio 的表单层搬进 CLI，直接违反 `ARCHITECTURE.md` §11.1（内核不做界面）与 M09-R04（不新增任务表单）。**文件就是这两类任务的接口**，命令只负责校验与产出。

**回收区例外（ADR-0038 / ADR-0121）**：上表「没有专用命令」只适用于**文字内容**的修改。删除 / 撤下是结构动作、有结构化输入，走命令（§2.1 的 `content work|collection delete` / `content hide` / `content restore`）；被删实体移入项目根 `.trash/`（ADR-0038：不进 Git、永不自动清理；作品/合集/页面/原片的恢复与单条二次确认永久清理统一在 Studio 界面由人操作，见 ADR-0118 / ADR-0121）。**回收区内的未恢复文件不再参与检查、构建与引用闭包**——它们已离开活动内容集；`check` / `build` / `publish` 的读取范围不含 `.trash/`（构建期仅消费未标记 `restored: true` 的清单条目计算旧地址落点），这是「`content/` 下所有内容文件都受检」的唯一例外。

### 2.3 明确拒绝的命令

| 被拒绝的形态 | 拒绝条件 | 理由 |
| --- | --- | --- |
| `psb module …` | 任何子命令 | 见 §2.2；模块是页面的内嵌字段（其**编排面**由 `link set --page --modules` 承担，ADR-0032 §2.3） |
| `psb content edit\|add\|rm` | 任何子命令 | 见 §2.2；且「内容维护」必须以用户的文字为准，命令不得补写未确认文字（M09-R02）。**文字面维持拒绝**；骨架 / 结构 / 撤下面由 §2.1 的 13 条新命令承担（ADR-0037） |
| `psb repair [--auto]` | 任何子命令 | M07-R05 禁止在归因不明时猜；自动改写用户内容是不可逆的猜测 |
| `psb import` / `psb asset add` | 任何子命令 | 首版不做（S-Q02 已定）：资产只走 `init --assets <dir>` 这一次性入口，独立导入命令会引入「已建项目再导」的第二套语义，不在 v1 范围 |
| `psb deploy` / `psb publish --deploy` | 任何形态 | 产品不代部署；产物必须能被用户自己拖到任何静态托管（`build-output.md` 前置声明） |
| `psb serve` / `psb studio` | 任何形态 | Studio 是独立入口（`apps/studio`），不在本 bin 内 |
| 正式内容/结构命令任何带自由文本参数的形态（`--title` / `--text` / `--description` / `--name` 或等价物） | 参数期即 `usage` | ADR-0037 §2.2 零文本铁律：会印在站上的字只能改文件，命令收到文本就会绕过 diff 审批；仅 `psb proto init` / `clone-block` 经 ADR-0119 豁免 `--title` 用于 `.studio/ai-prototypes/` 沙盒画稿元数据 |
| 一次调用删多项或跨项目的任何形态（多值 `--id`、项目外路径） | 参数期即 `usage` | 一条命令一个意图（规划清单 §4-7）；批量删除把「可恢复」变成「不可审计」 |
| 清空 / 绕过回收区的任何形态（`trash empty`、`content purge`、删除 `.trash/` 条目的命令） | 任何形态 | 永久清理只在 Studio 界面由人二次确认执行（ADR-0038 §2.2 / ADR-0121）；CLI 永不销毁可恢复证据 |
| `psb export` 的任何联网 / 凭据 / 部署形态（`--deploy`、`--target`、账号参数） | 参数期即 `usage` | 打包不联网、不产生「已上线」（ADR-0037 §2.3 ⑬）；出口只能是用户手里的 zip |

## 3. 通用约定

### 3.1 全局参数

所有子命令都接受，且**只有**这些是全局的；子命令专属参数见 §5。

| 参数 | 类型 | 必填 | 默认 | 校验规则 |
| --- | --- | --- | --- | --- |
| `--root <path>` | 路径 | 否 | `.`（cwd） | 绝对化后项目根 + 最长相对路径 ≤ 240 字符（`project-layout.md` §9）；命中 Windows 保留名即拒绝；`init` 允许目录不存在，其余命令要求存在 |
| `--session <id>` | ULID | 否 | 环境变量 `PSB_SESSION_ID` | 26 位大写字母数字；只用于辨认「我是不是锁的持有者」（§4.2） |
| `--wait <秒>` | 整数 | 否 | `0` | `0`–`300`；仅写入类命令有效。等待期间每 500ms 重试一次**读锁**，期间不写 `.lock`、不改 mtime（§4.6） |
| `--no-commit` | 布尔 | 否 | 关闭 | 仅 `init` / `build` / `publish` 有效；这三条命令**默认**产生 Git 记录，加此参数才关闭（§7，S-Q04 已定）。对 `check` / `session` 给它是 `usage` 错误，不是静默忽略 |
| `--quiet` | 布尔 | 否 | 关闭 | 抑制 stderr 上的摘要与进度；不影响 stdout 与退出码 |
| `--help` / `--version` | 布尔 | 否 | — | 纯文本、退出码 0（§2.1 约定 3） |

参数名一律 `--kebab-case` 全小写 ASCII。**不接受中文参数名，不接受大小写混用的长选项别名**（反例 §8-5）。

### 3.2 stdout 是唯一机器接口

六条硬约定，任何一条破了 agent 就无法解析：

1. **stdout 恰好一个 JSON 对象**，单行紧凑、UTF-8 无 BOM、以 LF 结尾。除 `--help` / `--version` 外没有任何其他 stdout 内容。
2. **人话与进度一律走 stderr**：摘要、进度、`--verbose` 细节、错误的人读解释。`--quiet` 只关 stderr。这样「机器读不坏、人也不瞎」两件事同时成立。
3. **信封是 `Result` 的 CLI 包装**，不重新定义 `Result`（`ARCHITECTURE.md` §11.5）：成功是 `{ ok: true, value }`，失败是 `{ ok: false, errorKind, diagnostics }`；顶层**额外**加四个字段——`schemaVersion`、`cli: { name, version }`、`command`、`exitCode`。
4. **`exitCode` 字段必须等于进程退出码**。这是可脚本断言的强不变量（§9 断言 4），也让日志里的一份 stdout 自带结果。
5. **`value` 里的诊断不扁平化**：`check` 的告警只出现在 `conclusions[].diagnostics` 里，不在 `value` 顶层再放一份（同一事实两处存放必分叉）。失败时顶层 `diagnostics[]` 只放**导致失败**的那些。
6. **`schemaVersion: 1` 之内只增字段、不改名、不删除、不改语义**。要删改就升到 2，并让旧 agent 拿到 `exitCode: 6`（§3.3）。

### 3.3 退出码（0–6，七值固定）

| 退出码 | `errorKind` | 含义 | 业务是否跑过 |
| --- | --- | --- | --- |
| `0` | —（`ok: true`） | 成功。可能有 `warning` / `info` 诊断 | 是（完整） |
| `1` | `diagnostics` | 存在**阻塞结论**：命令按设计没有完成 | 是（完整） |
| `2` | `usage` / `precondition` / `schema` | 请求层拒绝：参数非法、前置条件不成立、项目文件不符合 schema | 否 |
| `3` | `readonly` / `locked` | 当前不允许写：只读模式，或锁被他人持有 | 否 |
| `4` | `env` | 本机环境失败：git 非零退出、磁盘满、权限拒绝、IO 失败 | 可能部分（必须回滚） |
| `5` | `internal` | 程序 bug（未捕获异常），`ARCHITECTURE.md` §11.5 规定异常只表示 bug | 不确定 |
| `6` | `version` | 版本不兼容：`schemaVersion` 高于程序支持（G2-19），或产物清单无法识别 | 否 |

**三条推论，全部可脚本断言**：

- **退出码由「结论」决定，不由 `severity` 决定**。`severity` 描述「有多严重」，`checks.md` §2 与 `diagnostics.md` §2.2 已经把它和「在哪拦」分开；退出码问的是第三个问题——「这次命令有没有完成」。所以判据是：任一 `conclusion.verdict === 'fail'`，或（`level === 'publish'` 且 `verdict === 'stale'`）⇒ 退出码 1。
- **这一条正好解开 C-Q01 的形状分歧**：一图组照在发布级的「升级为阻塞」= 该结论 `verdict` 变 `fail`，而诊断的 `severity` 仍是 `warning`（ADR-0002 明令不改 severity）。若退出码按 severity 算，这条阻塞就永远不生效。
- **`warning` / `info` 永不改变退出码**，无论出现在哪一级。所以「有告警」与「命令失败」在脚本里是两个独立信号。
- **退出码不携带「哪个 code 失败」的信息**。要定位就看 `diagnostics[].code` + `target`（`diagnostics.md` §5），不要发明「100 = 地址重复」这类编码（反例 §8-3）。

### 3.4 失败通道：九个 `errorKind`

`errorKind` 是 `ok: false` 时必填的单一枚举，**与退出码一对一或二对一**（§3.3 表）。它承载 `diagnostics.md` §7 那三类「不进诊断表」的失败，以及 `checks.md` §3.3 为 CHK-11 规定的 `readonly` / `locked`。

| `errorKind` | 何时 | 附带字段 | 来源 |
| --- | --- | --- | --- |
| `usage` | 参数缺失、未知参数、取值越界 | `usage: { arg, expected, received }` | 本规格 |
| `precondition` | 前置条件不成立：目标目录非空且无 `project.json`、`dist/` 缺失、清单与工作区不一致而拒绝发布、命令未实现 | `precondition: { reason, path? }` | 本文 §5；`build-output.md` §10 |
| `schema` | 项目文件不过 zod | `issues: { path, expected, received, sourceFile }[]` | `diagnostics.md` §7 第 1 类 |
| `diagnostics` | 业务失败，阻塞结论在顶层 `diagnostics[]` | `diagnostics[]` | `ARCHITECTURE.md` §11.5 |
| `readonly` | 只读模式（版本过高、或会话锁让他人持有时被显式要求写） | `state: { readonly: true }` | `checks.md` §3.3 CHK-11 |
| `locked` | `.lock` 被他人持有；`.lock` 存在但**不可解析**也按此处理（G2-14，退出码同样是 3） | `lock: { pid, host, startedAt, appVersion, mode, sessionId? } \| null` + `lockReadable: boolean`——文件里的**原始记录快照**，缺 `mode` 时按 `'process'` 输出；**不含 `task`**（ADR-0003 §3：自由文本不进诊断）。读不出来时 `lock: null`、`lockReadable: false`：**不伪造** pid/host（ADR-0019 / D-098） | `checks.md` §3.3、`project-layout.md` G2-12、ADR-0003、ADR-0019 |
| `env` | 环境错误；**不带 code**，`params` 只放机器键 | `params: { reason, exitCode?, stderrTail? }` | `diagnostics.md` §7 第 2 类 |
| `internal` | 未捕获异常 | `params: { stage }` + stderr 栈 | `ARCHITECTURE.md` §11.5 |
| `version` | 版本门（§4.2 第 1 步） | `state: { found, supported }` | G2-19 |

**`env` 与 `precondition` 的人话怎么来**：`reason` 是封闭枚举 key（例：`git-nonzero`、`disk-full`、`target-not-empty`、`not-implemented`），文案同样走 `packages/i18n`（键名 `env.<reason>` / `precondition.<reason>`），**但这些键不进诊断表**——C-12 要求的是「规则不产句子」，不是「所有字符串都要变成 code」。

### 3.5 与 Studio 共用同一份判定

「此刻能不能写」是**一个**事实，被三个消费者读：Studio 的只读模式、`skill-cli` 的写入前置门、诊断 `git.lock_conflict` 的触发条件（`checks.md` §3.3 CHK-11 已把它写成「三段共享同一个事实」）。因此：

- 判定函数只有一份（`packages/project-io` 导出 `resolveWritePermission(root, sessionId)`），Studio 与 `psb` 都调它，**不许各写一份**。
- 它的返回值是 `{ writable, blockedBy: 'none' | 'lock' | 'version', lock }`，`blockedBy` 直接决定 §3.3 的退出码是 0、3 还是 6。`lock` 是原始记录快照（含 `mode` / `sessionId`，不含 `task`），判定只用 `mode` 与 `sessionId`，**不看 `pid` 是否存活**。
- **解冻按钮能不能点，同样只有一份实现**：`packages/project-io` 导出 `describeLock(lock)`，返回 `{ kind: 'none' | 'process' | 'session-mine' | 'session-other' | 'unparsable', pidAlive, safeToUnlock }`。`pidAlive` 是**事实**（进程是否还在），`safeToUnlock` 是**唯一**允许把「可安全解除」写成判定的地方；它只决定 G2-13 解冻按钮的启用状态，**不触发任何删除**——删除永远走 `psb session force-unlock`（§4.5）。
- 它们**不做任何写动作**：不删锁、不刷新锁的 mtime、不建目录。

## 4. 只读锁与会话互斥（M09-R03）

### 4.1 一个项目一把锁

`project-layout.md` G2-10 已定「锁是项目级、进程持有的」。本规格不新增第二把锁文件，而是给**同一把 `.lock`** 加一个持有模式。字段扩展已按 ADR-0003（2026-10-18 accepted）定案：必填四字段**不动**，只追加三个**可选**字段。

锁记录形状（ADR-0003 §2）：

```json
{
  "pid": 1234,
  "host": "DESKTOP",
  "startedAt": "2026-10-18T09:00:00Z",
  "appVersion": "0.1.0",
  "mode": "session",
  "sessionId": "01J9Z7E4E9R3F2Q1S8V6N4K2T0",
  "task": "import-assets"
}
```

| 字段 | 必填 | 缺省 | 由谁写 | 用途 |
| --- | --- | --- | --- | --- |
| `pid` | 是 | — | 取锁的进程 | 谁在持有；`session` 模式下只表示发起会话的那个 shell |
| `host` | 是 | — | 同上 | 判「是不是同一台机器」，跨机才谈得上冲突 |
| `startedAt` | 是 | — | 同上 | 只用于显示，**不**参与陈旧判定（L-Q06） |
| `appVersion` | 是 | — | 同上 | 版本门与工单复现 |
| `mode` | 否 | `'process'` | 取锁的一方 | 区分「一个进程持锁」与「一个 AI 会话持锁」；**读锁分支只按它分叉** |
| `sessionId` | 否 | 无 | `psb session begin` | 同一会话跨多条命令的身份；`--session` 与之相等即「我是持有者」 |
| `task` | 否 | 无 | `psb session begin --task` | 会话自报在做什么。**只进锁记录**，当不可信输入处理：不进诊断 `params`、不进 `locked` 快照、不写 Git（ADR-0003 §3） |

**向后兼容**：旧锁文件缺 `mode` 时按 `'process'` 解释，所以「升级程序后旧锁突然被当成会话锁」不会发生；现有读锁实现无需迁移。写入方也**不得**把 `mode: 'process'` 显式写进记录就当成新格式——`process` 是缺省值，写不写等价。

两种持有模式：

| 模式 | 谁写它 | 何时释放 | 崩溃后 |
| --- | --- | --- | --- |
| `process` | Studio 的写会话、或 `psb` 的单次写入命令 | 进程**正常**退出时 | 遗留 → 人工确认解除（G2-13）；`pid` 不存活只说明进程没了，**不构成**自动解除的许可 |
| `session` | `psb session begin` | **只有** `psb session end` 或人工 `force-unlock` | 遗留 → `pid` 不存活可安全解除（解冻按钮启用），`pid` 存活提示「AI 正在工作」并禁用解除、只留只读打开；**正常退出也不释放** |

**为什么会话锁必须是长命的**：M09-R03 的只读期是「准备至复查交还期间」，横跨「agent 改文件 → 人复查 → 交还」多个动作和多个进程。如果它按进程生命周期释放，`psb check` 一退出锁就没了，Studio 立刻可写——这正是要防止的双写。

### 4.2 写权限判定顺序（唯一实现）

写入类命令与 Studio 都按这个顺序走，前一步成立就不再往下看。第 3 步之后的分叉**只按 `mode` 判**（ADR-0003）：

| 步 | 判什么 | 成立时 |
| --- | --- | --- |
| 1 | `project.json.schemaVersion` > 程序支持 | `errorKind: 'version'`，退出码 6（G2-19：只读打开、拒绝写入） |
| 2 | `.lock` 不存在 | 取锁（`mode: 'process'`），继续执行 |
| 3 | `.lock` 存在、`mode: 'session'`、且 `sessionId` 等于 `--session` / `PSB_SESSION_ID` | **视为自己持有**：不取、不释放，继续执行 |
| 4 | `.lock` 存在、但不可解析 | 按「有锁」处理（G2-14）→ `errorKind: 'locked'`，退出码 3 |
| 5 | `.lock` 存在、`mode: 'process'`（含缺 `mode` 的旧记录） | **他人的进程锁** → `errorKind: 'locked'`，退出码 3（`--wait` 时先等再看）；文案「另一实例正在编辑」 |
| 6 | `.lock` 存在、`mode: 'session'`、`sessionId` 不等于我的 | **他人的会话锁** → `errorKind: 'locked'`，退出码 3（`--wait` 时先等再看）；文案「AI 会话 #`<sessionId>` 正在工作」，带 `--task` 时附任务名 |

第 5、6 步**都不看 `pid` 是否存活**：`pid` 不存活也不构成解除许可（§4.4 明令不自动解锁），写请求一律按 `locked` 结束；「`pid` 不存活」只在**解冻侧**起作用（§4.5）。ADR-0003 之前这里只能得到「有锁」这一个结论、分不清「AI 正在改」与「上次崩溃」；现在按 `mode` 分叉即可区分，而区分结果只影响**提示文案与解冻按钮的启用状态**，不影响写权限本身——写权限只问「这把锁是不是我的」。

只读类命令（`check` / `verify` / `session status`）**不进入这个顺序**：它们不取锁、不写盘，因此第 1、2、4、5、6 步都不构成它们的失败。唯一例外是 `session status`，它把 `resolveWritePermission` 的结果当作 `value` 返回，不改退出码（加 `--assert-writable` 时不可写即退出码 3）。

**`check` 为什么不取锁**：`checks.md` §6 已规定 12 条规则全部可在只读下跑完，且 §7 第 6 步的「防覆盖自检」就是为了对付「检查期间世界变了」。让 `check` 去取写锁，等于宣布只读会话里不能做检查——与 §6 直接冲突。

### 4.3 会话锁的申请与释放

| 动作 | 命令 | 前置 | 结果 |
| --- | --- | --- | --- |
| 申请 | `psb session begin [--task <string>]` | `project.json` 存在；`.lock` 不存在 | 写 `.lock`：`mode: 'session'` + 新 `sessionId` + 可选 `task`，返回 `sessionId` |
| 查询 | `psb session status` | 无 | 只读返回 `writable` / `blockedBy` / 锁快照；退出码恒 0 |
| 释放 | `psb session end --session <id>` | `sessionId` **完全匹配** | 删除 `.lock`；不匹配则退出码 3 且**不删** |
| 强制 | `psb session force-unlock --ack-i-checked` | 人工已确认无其他实例 | 删除任意模式的 `.lock`，原内容回显到 stdout 与 stderr |

四条不许让步的约定：

1. **谁申请**：agent 在开始改版**之前**申请，且必须建立在「Studio 已收尾、保存与检查已完成」之上（M09-R01）。异常修复同流程（M09-R02）。
2. **谁释放（ADR-0119 / D-320 修订）**：人或完成改动并通过对应级别 `psb check` 的 AI 均可运行 `psb session end --session <id>`（或 MCP `psb_session_control(action: "end")`）收尾提交并释放 `.lock`；高影响改动仍受 `.studio/ai-policy.json` 安全档位与可视化提案审批约束。CLI **不做交互式确认**，v1 **不加** `--confirm`（S-Q06）；绝不自动解锁，崩溃遗留锁的 `force-unlock` 仍严格归人工确认。
3. **`session begin` 不幂等**：已有会话锁时第二次 `begin` 必须失败（退出码 3）。若允许覆盖，第二个 `sessionId` 会把第一个悄悄踢出持有者身份，第一个 agent 的后续写入全部变成 `locked`，而人以为一切正常。
4. **`force-unlock` 必须带 `--ack-i-checked`**，参数名刻意长得不像常规开关；缺它就退出码 2。它**不留存**被删掉的原锁内容副本（`.drafts/` 只用于草稿，G2-05），所以原内容必须回显，让 agent 的日志成为证据。

### 4.4 不自动解锁（硬要求）

以下事件**全部**不得删除或重写 `.lock`：

| 事件 | `process` 模式 | `session` 模式 |
| --- | --- | --- |
| 进程正常退出 | 释放（G2-10 的定义） | **保留** |
| Ctrl-C / SIGTERM / 进程被强杀 | 保留 | 保留 |
| 断电 / 蓝屏 / 强制重启 | 保留 | 保留 |
| HTTP 连接断开、界面刷新、浏览器关闭、窗口关闭 | 保留 | 保留 |
| `psb check` / `verify` 返回失败 | 保留（它们不碰锁） | 保留 |
| `psb build` / `publish` 中途抛异常 | 保留 | 保留 |
| Git hook 拒绝、commit 失败 | 保留 | 保留 |
| agent 任务结束、Skill 会话结束 | 保留 | 保留 |

**为什么「界面刷新不解锁」要写成硬要求**：只读期的唯一价值是「agent 在改，人别动」。刷新一次就解锁，等于把 M09-R03 变成一句提示语。同理，任何「N 分钟无心跳即视为陈旧」的机制都在**猜**——`project-layout.md` L-Q06 已经裁定不设自动阈值，本文不推翻它。

### 4.5 陈旧锁处置（按 `mode` 分叉）

- 不设自动阈值，不做心跳，不读 mtime 判活（L-Q06）。唯一被允许的判据是 ADR-0003 给的 `mode` + `pid` 存活，且**只用于解冻侧**，不改写权限（§4.2）。
- `session status` 只输出**事实**：锁的原始记录（含 `mode` / `sessionId`，不含 `task`）、`lockReadable`、`pid`、`host`、`startedAt`，以及 `lockPidAlive`（`true` / `false` / `null`，`null` = 无锁或不可解析）。它**不判断**「是否陈旧」、不给「可以解除」的结论——事实由它提供，判断交给人。
- 「可安全解除」的判定只有一处：`describeLock(lock)`（§3.5）的 `safeToUnlock`，规则就是 ADR-0003 §3 的两条：
  - **`session` 且 `pid` 不存活 → `safeToUnlock: true`**：会话锁的主人是一个已经退出的 shell，不存在第二个写者，人可以安全解除。
  - **`session` 且 `pid` 存活 → `safeToUnlock: false`**：界面提示「AI 正在工作」，**禁用解除按钮、只留「只读打开」**。此时既不许把 `pid` 存活解释成「锁一定有效」（`pid` 会复用、shell 可能已在别处），也不许反过来自动解锁——两种情况都只有一个出口：等人。
- `mode: 'process'`（含缺 `mode` 的旧记录）**没有**这个捷径：`pid` 不存活只说明进程没了，仍然只能由人确认后解除，与 G2-13 原文一致。
- `pid` 的语义按模式不同，必须写在 `--help` 里：`process` 模式下 `pid` 是**活着的那一个进程**；`session` 模式下 `pid` 只是**发起会话的那个 shell**，它随时可能已经退出。所以 `pid` 存活**不能**证明会话还在（见上一条），只有 `pid` 不存活是可用的**单向**判据。
- 解除只有一条路：人确认后 `psb session force-unlock --ack-i-checked`（对应 G2-13 的「确认无其他实例后解除」按钮；两者必须指向同一个实现）。`safeToUnlock` 只决定按钮**能不能点**，从不代替人点。

### 4.6 与 Studio 的互斥与排队

- **同一项目同时只有一个写者**。Studio 的写会话与 `psb` 的写入命令抢的是同一个 `.lock`，判定顺序共用 §4.2 的那一份实现。
- **不内置排队**（G2-12：不排队、不抢占）。后到者立即失败并退出码 3。所谓「排队」是由调用方（人或 agent）**显式重试**形成的，不是 CLI 内部阻塞等待。
- `--wait <秒>` 是唯一的有上限等待：0–300，默认 0。等待期间只**读锁**，每 500ms 一次；**不写锁、不改 mtime、不做占位标记**。超时即以退出码 3 结束。
- 会话锁存在期间 Studio 打开即只读，且**不得**因为「反正读得到」而降级为可写；它必须与 `psb` 调同一个 `resolveWritePermission`。

## 5. 逐命令

所有命令的共同前提：`--root` 校验通过（§3.1）；除 `init` 外要求 `project.json` 存在，否则退出码 2 + `reason: 'not-a-project'`。

### 5.1 `psb init`

| 参数 | 类型 | 必填 | 默认 | 校验规则 |
| --- | --- | --- | --- | --- |
| `--name <string>` | 文本 | 否 | 目标目录名 | 非空；不得以 `.` 或空格结尾（Windows 路径安全） |
| `--author <string>` | 文本 | 否 | `""` | 可为空 |
| `--source-locale <tag>` | 语言标签 | 否 | `zh` | 满足 `data-model.md` §3 的 `zLocale` |
| `--locales <tag>[,<tag>…]` | 语言列表 | 否 | `[sourceLocale]` | 每项是 `zLocale`；必须包含 `sourceLocale` |
| `--site-template <id>` | 文本 | 否 | `blank` | `blank` 创建空白站，与已准入资源的数量无关（D-276）。现行支持 5 套官方起步配方（默认 `swiss-editorial-portfolio`）；早期 `photography-portfolio` 已按 ADR-0101 / D-302 退役，配方不可用时在写盘前退出 4（D-274）。 |
| `--preset <name>` | 文本 | 否 | `default` | `[a-z0-9-]+`；目录不存在只让 CHK-10 报，不在参数期拦 |
| `--assets <dir>` | 路径 | 否 | 无 | 存在且可读；按扩展名过滤图片，**只入 `Asset` + 原件，不建 `Work`**（S-Q02 已定，ADR-0005 §2.2） |

- **读**：无（目标目录必须为空，或只含 `assets/` 等可建前缀）。
- **写**：`project.json`、`content/`、`.gitignore`、`.gitattributes`、`assets/` 骨架，并执行 `git init`。`--no-commit` 只跳过首次 commit。带 `--assets` 时另写 `assets/originals/**` 与 `content/assets.json`。
- **页面与内容**：空白站只有一张可编辑首页（`kind='home'`、地址 `index`、空内容、不入导航），`site.styleFamily` 为 `null`（D-241 / D-276）。作品集按配方写入页面、地址、导航和空主题合集（D-274）。两种方式均由用户自行建立作品。
- **退出码**：`0` 成功或幂等 no-op；`2` 目标目录非空且无 `project.json`、路径超预算、保留名；`3` 被锁；`4` git init 或写盘失败；`6` 目标目录已有 `project.json` 且版本过高。
- **阶段 1 验收句（S-Q02 已定）**：初始化 → 导入 3 张素材 → 写 3 件作品 → 检查 → 生成站点。第一、二步由一次 `psb init --assets <dir>` 完成，第三步是人工写 3 个 `content/works/<ULID>.md`（内容维护是裸文件编辑，§2.2，没有专用命令），第四、五步是 `psb check` 与 `psb build`。整条链路不超出阶段 1 的 `init` / `check` / `build` 三条命令，也**不**需要独立的导入命令（这就是不把 `psb import` 放进命令面的原因）。

### 5.2 `psb check`

| 参数 | 类型 | 必填 | 默认 | 校验规则 |
| --- | --- | --- | --- | --- |
| `--level <save\|relation\|source\|publish>` | 枚举，可重复 | 否 | `save,relation,source` | 取值必须来自 `checks.md` §2 的四级；重复即累加；**显式含 `publish` 时按 `checks.md` §2「发布是完整的一轮检查」展开为全四级**，`value.level` 报告展开后的级别集（ADR-0055 / D-194） |
| `--only <CHK-xx>` | 枚举，可重复 | 否 | 无 | 必须是 `checks.md` §3 里存在的规则号；与 `--level` 同时给时以 `--only` 为准 |
| `--assert-writable` | 布尔 | 否 | 关闭 | 仅影响 `value.readonly` 与退出码（不可写则 3） |

- **读**：五 scope 的输入文件（`build-output.md` §4.3）；`--level publish` 另读 `dist/<locale>/site-manifest.json`、产物字节与 `dist/<locale>/publish-record.json`（末者供发布级升级判定，ADR-0053；缺失、损坏或形状不对一律不注入、不报错）。保存 / 关系 / 来源三级不读发布记录。
- **写**：**一个字节都不写**。结论只活在进程内存里，不写缓存、不写 `dist/`、不写 `.drafts/`（`checks.md` §6 末条）。
- **不 commit、不取锁**（§4.2）。
- **退出码**：`0` 无阻塞结论；`1` 存在 `verdict: 'fail'`（含发布级 `stale`）；`2` 非项目、参数非法、zod 失败；`4` 读盘失败；`6` 清单 `schemaVersion` 无法识别。
- **`--level publish` 且 `dist/` 不存在**：不是错误。CHK-12 的结论为 `verdict: 'stale'` 并发出 `build.stale`，此时按 §3.3 判退出码 1（因为是发布级 stale），`value.artifactPresent: false` 说明原因。
- **`--level publish` 的成功值另带 `wouldBlock[]`（ADR-0053 / D-192）**：元素 `{ code, target, reason }`，陈述「若现在发布，这些件会被逐件挡下」（当前唯一来源是曾公开的一图组照，`reason: 'previously-published'`，语义见 `checks.md` C-Q01）。**仅发布级、仅命中时出现且非空**，其余情况整个键省略（不是空数组）。三条约束：① 只是增字段（§3.2 第 6 条），既有键名、类型与语义一字不动；② **不复制诊断**——每项的 `(code, target)` 必须同时出现在本次 `conclusions[].diagnostics` 里，且不带 `params` / `evidence` / 文案（§3.2 第 5 条：它是「诊断 + 一项诊断里没有的额外事实」推出的判定，不是诊断的第二份存放）；③ **不改退出码**——升级条目是 `warning` 级，退出码仍只由 `verdict` 决定（阻塞发生在发布动作，只读命令只陈述「将会被挡」）。别名 `verify` 走同一路径、带同一字段，§9 断言 5 的逐字节等价不受影响。

### 5.3 `psb build`

| 参数 | 类型 | 必填 | 默认 | 校验规则 |
| --- | --- | --- | --- | --- |
| `--locale <tag>` | 语言标签，可重复 | 否 | `project.site.locales` 全量 | 必须已在 `site.locales` 里声明，否则 `project.locale_not_declared`——这是**项目状态问题，走诊断、退出码 1**，不是用法错误 2（D-095） |
| `--preview` | 布尔 | 否 | 关闭 | 打开时写 `dist/.preview/<locale>/`，绝不写正式目录 |
| `--allow-partial` | 布尔 | 否 | 关闭 | 存在 `error` 诊断时仍产出（按 `build-output.md` §1 C3 的引用闭包逐件排除），诊断照报 |

- **前置**：`check --level save,relation,source` 先跑一遍（**不是**保存时的全量构建，`build` 本身就是构建，M07-R03 管的是保存路径）。有 `error` 诊断且未给 `--allow-partial` 时**不写 dist**，退出码 1。
- **读**：五 scope 输入 + `templates/<preset>/**`。
- **写**：`dist/.staging/<locale>-<buildId>/` → 两步 `rename` → `dist/<locale>/` 或 `dist/.preview/<locale>/`；`dist/build-index.json`（`build-output.md` §2 / §6）。**不写 `content/`、不写 `project.json`**。
- **退出码**：`0` 成功；`1` 有 `error` 诊断且未 `--allow-partial`；`2` 前置条件不成立；`3` 被锁；`4` 渲染或写盘失败（staging 必须清理）；`5` bug；`6` 版本门。

### 5.4 `psb publish`

| 参数 | 类型 | 必填 | 默认 | 校验规则 |
| --- | --- | --- | --- | --- |
| `--locale <tag>` | 语言标签，可重复 | 否 | 全部已声明的语言 | 同上 |
| `--exclude <kind:id>` | `kind:id`，可重复 | 否 | 无 | `kind` ∈ `page` / `work`；`id` 是 ULID 且必须存在；**实际从产物中排除**并写进 `publish-record.json` 的 `blocking[]`（`decision: 'exclude'` + `origin: 'user'`，M07-R08 逐件留档、ADR-0054）；首页不可排除 |

- **排除语义（D-162）**：被排除页面不进 HTML / `site-manifest.json` / 导航，地址不输出；被排除作品不进任何 `follow` / `fixed` 来源的解析与计数，只有它引用的素材不进 dist；`fixed` 里显式列出的被排除作品直接过滤，不报错。引用闭包按排除后的集合重算（`build-output.md` §1 C3）。`publish-record.json` 的 `blocking[]` 保留 `decision: 'exclude'` 并带 `origin`（ADR-0054 / D-193）：用户 `--exclude` 写 `origin: 'user'` 且 `code` 为空串，规则升级的逐件排除写 `origin: 'rule'` 且 `code` 为真 code（当前唯一是曾公开的一图组照 `work.series_single_member`，ADR-0052）；`excluded[]` 只记实际未进入产物的实体，不带 `origin`。
- **首页不可排除**：`--exclude page:<首页 id>` 以 `usage`、退出码 2 拒绝（产物必须有首页）。
- **悬空目录目标拒绝**：任一未排除页面的 `catalog` 条目 `target.kind = 'page'` 指向被排除页面时，以 `precondition`、`reason: 'invalid-state'`、退出码 2 拒绝，顶层 `diagnostics[]` 用 `page.catalog_target_missing` 列出引用页、模块序号与条目；导航项指向被排除页面则直接移除，不算悬空。
- **前置**：必须**重新构建**（`build-output.md` §6：不接受把 `.preview/` 改名转正）。构建后校验 `site-manifest.sourceFingerprints` 与工作区一致，不一致即 `errorKind: 'precondition'`、`reason: 'manifest-mismatch'`、退出码 2（`build-output.md` §10：这是拒绝，不是诊断）。
- **写**：`dist/<locale>/`（原子替换）、`dist/<locale>/publish-record.json`、`dist/.trash/`（只留最近 1 次）。
- **退出码**：`0`；`1` 有阻塞结论；`2` 清单不一致、`--exclude` 指向不存在的实体、排除首页、未排除页面的目录项指向被排除页面；`3`；`4`；`6`。
- **不幂等**：每次新 `publishId`、`previousPublishId` 推进、产物整体替换（§6）。

### 5.5 `psb session`

| 子命令 | 专属参数 | 写 | 退出码 |
| --- | --- | --- | --- |
| `begin` | `--task <string>`（人可读任务名，进锁记录，可为空） | `.lock`（`mode: 'session'` + 新 `sessionId`） | `0` / `2`（非项目）/ `3`（已有锁）/ `6` |
| `status` | `--assert-writable` | 无 | `0`；加 `--assert-writable` 且不可写则 `3` |
| `end` | `--session <id>`（**必填**） | 删除 `.lock` | `0`（含「本来就没锁」的幂等）/ `2`（缺 `--session`）/ `3`（id 不匹配）/ `4` |
| `force-unlock` | `--ack-i-checked`（**必填**）、`--reason <key>` | 删除 `.lock` | `0`（含幂等）/ `2`（缺 `--ack-i-checked`）/ `4` |

`status` 的 `value` 至少包含：`writable`、`blockedBy`、`lock`（原始记录或 `null`，含 `mode` / `sessionId`）、`lockReadable`、`lockPidAlive`、`schemaVersion`、`supportedSchemaVersion`、`session`。它**不判断陈旧**（§4.5）。

`task` 的可见性：只有当 `--session` 与锁记录的 `sessionId` 相等（本人就是持有者）时，`status` 才回传 `lock.task`；其他情形**省略**该字段。`task` 是持有者自报的自由文本，按 ADR-0003 §3 当不可信输入处理，不做全局广播。

`end` 由人或过检收尾的 AI 显式发起（ADR-0119 / D-320 修订 S-Q06）：CLI 不做交互式确认，v1 不加 `--confirm`；多传 `--confirm` 是 `usage` 错误（退出码 2），不是被忽略。

### 5.6 `psb deploy-check`

| 参数 | 类型 | 必填 | 默认 | 校验规则 |
| --- | --- | --- | --- | --- |
| `--platform <id>` | 枚举 | 否 | `generic` | 属于 `generic` / `cloudflare-pages` / `github-pages` / `alibaba-oss` / `tencent-cos` |
| `--url <url>` | URL | 否 | 无 | 线上公网探针目标 URL（经 ADR-0115 SSRF 防护拦截私有/保留地址与本地回环） |
| `--base-path <path>` | 路径 | 否 | 项目 `basePath` | 用于核对子路径部署下的静态资源引用 |
| `--timeout <ms>` | 正整数 | 否 | `10000` | 单次线上探针超时时间（毫秒） |

### 5.7 `psb mcp`

| 参数 | 类型 | 必填 | 默认 | 校验规则 |
| --- | --- | --- | --- | --- |
| `--follow-active` | 布尔 | 否 | 关闭 | 启用全局活跃站点指针跟随模式（读用户目录 `active-site.json`，ADR-0108） |

### 5.8 `psb proto`

| 子命令 | 专属参数 | 写 | 退出码 |
| --- | --- | --- | --- |
| `init` | `--id <slug>`、`--title <string>`（ADR-0119 沙盒元数据豁免）、`--page-kind <kind>`、`--html <path>`、`--css <path>`、`--script <path>` | `.studio/ai-prototypes/<id>/` | `0` / `2` / `4` |
| `check` | `--id <slug>`、`--auto-fix`、`--visual` | 无（`--auto-fix` 仅改沙盒） | `0` / `1` / `2` / `4` |
| `promote` | `--id <slug>`、`--block-id <slug>`、`--version <semver>`、`--add-to-page <ulid>`、`--dry-run` | `blocks/<blockId>/<version>/`（受写锁与安全档位约束） | `0` / `1` / `2` / `3` / `4` |
| `clone-block` | `--from <blockId>`、`--id <slug>`、`--family <familyId>`、`--version <semver>`、`--title <string>`（ADR-0119 沙盒元数据豁免） | `.studio/ai-prototypes/<id>/` | `0` / `2` / `4` |

## 6. 幂等与可重入

| 命令 | 重复执行的结果 | 判据 |
| --- | --- | --- |
| `init` | 幂等：`ok: true`、`value.noop: true`、`value.created: []`，**项目中零字节变化**（不重写 `project.json` / `.gitignore`、不重跑 `git init`、不产生空 commit） | 第二次执行前后 `git status --porcelain` 输出完全相同 |
| `check` | 幂等：同一输入两次的 `conclusions[]` 除 `checkId` / `checkedAt` 外全等 | `checkedAt` 明令不参与过期判断（`checks.md` §5 约定 3） |
| `build` | **按内容幂等，按字节不幂等**：五 scope 摘要与产物内容哈希集合相同，但 `buildId` 每次是新 ULID、`builtAt` 每次是当前时刻——这两个字段明令不参与指纹（`build-output.md` §3 / §12-2） | 两次构建的 `site-manifest.json` 去掉 `buildId` / `builtAt` 后全等 |
| `publish` | **不幂等**：新 `publishId`、`previousPublishId` 推进、`dist/<locale>/` 整体替换 | 允许，且必须可追溯；不许宣称幂等（反例 §8-10） |
| `session begin` | **不幂等**：第二次必须失败（§4.3 约定 3） | — |
| `session end` / `force-unlock` | 幂等：本来没锁也返回 `0` + `removed: false` | 让重试安全，不制造假失败 |
| `build` 的 Git 副作用 | 幂等：`dist/` 不入 Git，重复 build 不产生任何新 commit | `build-output.md` §2 与 `project-layout.md` §2 |

**重入的判定点**：一条命令**只取一次锁**（在 §4.2 的顺序里，命令开始处），真正落盘之前做的是**只读复查**——重新读一次 `.lock`，确认持有者仍是自己；**不二次取锁**，因为「检查之后再抢一次」会把窗口变成竞态（D-091）。这不是重复劳动——`ARCHITECTURE.md` §11.4 的「一次操作 = 一个可回滚事务」要求这个窗口尽量小，而不是假设它不存在。

`force-unlock` 的回显口径（D-092）：被删掉的原文是**唯一副本**，信封 `value.contents`（字符串）里放它，同一条命令的 stderr 原样再写一遍；`--reason` 只进 stderr 的人读行，不进信封。

## 7. Git 记录

C-03 规定「保存 = 一次 commit」，M07-R02 规定 Git 是唯一正式历史。CLI 路径上没有「保存」这个动作（agent 用编辑器直接改文件），所以必须指定谁写记录。S-Q04 已定：下表标注「是」的命令**默认**产生记录，`--no-commit` 才关（缺省关的话，纯 CLI 路径上没有人写记录，M07-R02 在 agent 场景直接失守）。13 条内容与结构命令的逐条语义见 ADR-0037 §2.3，本表只记「产不产生记录」。

| 命令 | 产生 Git 记录 | 说明 |
| --- | --- | --- |
| `init` | 是（`--no-commit` 关闭） | 首次 commit，把目录树定为可用版本；`--no-commit` 只跳过 commit，`git init` 照跑 |
| `build` | 是（`--no-commit` 关闭） | 构建前先 commit 输入侧，使「这个产物的输入」在历史里可定位；`dist/` 不入 Git，输入没变时不产生新 commit（§6） |
| `publish` | 是（`--no-commit` 关闭） | 发布记录与输入状态成对 |
| `check` | **永不** | 检查不得写盘（`checks.md` §6、`checks.md` §8-8）；`check` 也不取锁（S-Q05，§4.2 末段） |
| `content list` | **永不** | 只读命令，一个字节都不写（ADR-0037 §2.3 ①） |
| `content show` | **永不** | 只读命令，同上 |
| `content work create` | 是（`--no-commit` 关闭） | 一次调用 = 一个意图 = 一笔 `psb content work create` 提交 |
| `content work delete` | 是（`--no-commit` 关闭） | subject `psb content work delete: <标题>`，标题由程序从被删文件读出（ADR-0038 §2.3） |
| `content collection create` | 是（`--no-commit` 关闭） | subject `psb content collection create` |
| `content collection delete` | 是（`--no-commit` 关闭） | subject `psb content collection delete: <名称>`，名称由程序读出 |
| `link set --work` | 是（`--no-commit` 关闭） | 成员变更前后对照进提交正文 |
| `link set --collection` | 是（`--no-commit` 关闭） | 父子变更前后对照进提交正文 |
| `link set --nav` | 是（`--no-commit` 关闭） | 导航槽变更前后对照进提交正文 |
| `link set --page` | 是（`--no-commit` 关闭） | 模块变更前后对照进提交正文 |
| `content hide` | 是（`--no-commit` 关闭） | 撤下是结构状态变更，记一版历史（ADR-0038 §2.6） |
| `content restore` | 是（`--no-commit` 关闭） | 取回同款 |
| `export` | **永不** | zip 是产物不是项目文件，不入 Git（ADR-0037 §2.3 ⑬）；读项目 + 写 `--out`，不取锁 |
| `deploy-check` | **永不** | 上线前/后只读体检与公网探针，不改项目文件 |
| `mcp` | 按具体 MCP 工具 | stdio 桥接本身不写盘；内部工具遵循各自命令与安全档位规则 |
| `proto` | 仅 `promote` 正式落盘时 | `init`/`check`/`clone-block` 仅在 `.studio/ai-prototypes/`（不入 Git）；`promote` 转正写入 `blocks/` 并按安全档位提交或暂存提案 |

- 提交信息格式固定：subject `psb <command>: <summary>`，正文每行 `- <key>: <value>`；**不得含时间戳或随机串**，否则 §9 断言 6 无法比对。
- 提交必须走 `ARCHITECTURE.md` §11.4 的 Git 串行队列；`index.lock` 冲突不是重试信号，而是 `errorKind: 'env'` + `reason: 'git-index-locked'`。
- 只在项目**自己的**仓里提交，不碰全局 git 配置（除 `project-layout.md` §9 允许的项目级 `core.quotepath=false`）。

## 8. 反例清单（这样写就是错的）

| # | 反例 | 为什么会出事 | 正确做法 |
| --- | --- | --- | --- |
| 1 | 检查失败时打印「地址 "my-trip!" 含非法字符」 | 违反 C-12；换语言要重写规则；agent 无法按 code 分支 | 只发 `{ code, severity, params, target }`，句子在 `packages/i18n` |
| 2 | 退出码一律 0，把失败写进 stdout 的 `ok: false` | shell 脚本、CI、agent 的重试逻辑全部失效；`&&` 链路一路走通 | §3.3 七值；`exitCode` 必须等于 `$?` |
| 3 | 用退出码表达是哪个 code 失败（如 `100` = 地址重复） | 62 个 code 撑爆 0–255 且与 `severity` 双写；新增 code 就要改退出码表 | 退出码只表达「完成 / 未完成 / 哪一层拒绝」，定位靠 `diagnostics[]` |
| 4 | 中断后自动删锁、刷新页面自动解锁、超过 10 分钟算陈旧 | G2-13 / L-Q06 / M09-R03 三处明令禁止；误删即双写 | §4.4 的事件表 + §4.5 的人工解除 |
| 5 | 参数用中文名（`psb check --范围 保存`）或加大小写混用别名 | agent 生成的命令跨 shell / 跨平台必抖；`--Help` 与 `--help` 变成两个东西 | `--kebab-case` 全小写 ASCII |
| 6 | 把 `check` 做成「顺便构建一次就什么都查了」 | 违反 M07-R03；检查从毫秒变分钟，用户会关掉它 | `check` 只读、只判定；要产物就跑 `build` |
| 7 | `check` 通过后顺手 commit | 检查写盘，结论与「只读可跑」（`checks.md` §6）冲突；只读会话里 `check` 会直接失败 | Git 记录只由 `init` / `build` / `publish` 产生（§7） |
| 8 | `init` 在已有项目上「覆盖重建」或静默补写 `project.json` | 用户的内容被静默重置；`git status` 出现一片改动而没人知道是谁 | §6：`init` 的幂等是 `noop`，不是「重做一遍」 |
| 9 | `publish` 把 `dist/.preview/<locale>/` 改名转正 | `build-output.md` §6 / §12-3：预览可能被外部进程改过 | 发布必须重新构建（§5.4 前置） |
| 10 | stdout 混人话、进度条、彩色日志 | `JSON.parse` 直接失败，agent 只能正则，兼容性无从验证 | stdout 恰好一个 JSON；人话与进度走 stderr（§3.2） |
| 11 | 加 `--force` 让 `build` 跳过阻塞诊断 | 「跳过检查」一旦存在就会被当成默认路径；坏产物上线且没有任何留档 | 要放宽只能显式逐件排除并留档（`--allow-partial` / `--exclude`，进 `blocking[]`） |
| 12 | 把 `session` 锁的 `pid` 存活当成「锁一定还有效」的证明；或反过来，拿 `pid` 不存活当自动删锁的许可 | `pid` 会复用（存活不等于同一进程）、发起会话的 shell 可能已在别处退出；自动删锁就是 §4.4 禁止的隐式解锁，真双开时两方同时写盘 | `pid` 只做**单向**判据：`session` 且 `pid` 不存活 ⇒ `safeToUnlock` 可启用（仍由人执行 `force-unlock`）；`pid` 存活 ⇒ 不改判写权限、禁用解除只留只读；两种模式都**不**自动删（§4.5） |
| 13 | 做 `psb repair --auto` 自动改用户内容 | M07-R05 禁止归因不明时猜；改动不可逆且会覆盖用户的文字 | 错误修复 = `check` → 改文件 → `check`（§2.2） |
| 14 | 在 `params` 里塞用户标题或整段正文 | 长度不可控、内容泄进日志；`diagnostics.md` §9-2 已列为反例 | 用 `target` 指向实体，界面自己读标题 |

## 9. 验收：怎么用脚本证明命令面与诊断对得上

一个只读脚本 + 七组断言，进 CI 的 `docs:check`，一条命令：

```bash
node scripts/check-skill-commands.mjs
```

| # | 断言 | 比对的两个集合 | 典型失败原因 |
| --- | --- | --- | --- |
| 1 | 命令面封闭 | 本文 §2.1 表解析出的命令名 ↔ `packages/skill-cli/src/commands/` 下的目录名；`verify` 标为别名（`aliasOf: check`）不参与目录比对 | 实现里偷偷加了一条命令；或文档写了没实现；或给别名建了第二套实现 |
| 2 | 退出码封闭 | 源码里所有 `exit(n)` / `process.exitCode = n` 的 `n` ⊆ `{0,1,2,3,4,5,6}`，且 `EXIT_BY_ERROR_KIND` 表与本文 §3.3 / §3.4 **双向**一致 | 新增 `errorKind` 忘了配退出码；或直接 `process.exit(1)` 绕过映射 |
| 3 | 参数有 schema | 每个命令模块必须导出 `argsSchema`（zod），且本文 §3.1 / §5 的每个参数名都能在 schema 里找到 | 有人用 `process.argv` 手搓；或 schema 与文档各写一份 |
| 4 | stdout 契约 | 对每个命令跑最小成功用例与最小失败用例，断言 stdout 能被 `JSON.parse`、恰好一个对象、`.exitCode === $?` | 混了人话；或 `exitCode` 字段与真实退出码不同步 |
| 5 | 别名等价 | `psb verify` 与 `psb check --level publish` 的 stdout 除 `command` / `durationMs` 外逐字节相同 | 给别名写了第二套实现 |
| 6 | 对得上诊断 | 对故意破坏的产物跑 `check --level publish`，断言退出码 1 且 `diagnostics[].code` 全部 ∈ `diagnostics.md` §6 的 62 条（复用 `scripts/check-diagnostics.mjs` 的解析器，见 `diagnostics.md` §8.3） | 命令层自己造了一套错误字符串 |
| 7 | 内容 / 结构命令契约（ADR-0037） | 13 条新命令并入断言 1 的目录比对；静态扫描每个 `argsSchema`：不存在 `title` / `text` / `description` / `name` 及任何自由文本型参数（零文本铁律）；写入命令最小成功用例各产生**恰好一笔** subject 匹配 `psb <command>: …` 的提交、读命令与 `export` 零提交；删除被引用拦截时退出码 1 且 `diagnostics[].code` ∈ 既有表、成功时 `.trash/` 出现条目且 `manifest.json` 追加一行（ADR-0038）；`session end` 的交卷清单可由同一笔提交前的 `git diff` 复算一致（ADR-0039 §3） | 命令面偷偷收文本参数；一条命令多笔（或零笔）提交；清单由 AI 自报而不是程序实算 |

**还要一条反向证据**（对应 M07-R04「不能用口头结果当证据」、PRD 首版验收「至少一个源码定制任务有任务前后对照、命令输出和退出码记录」）：至少一次真实的「模块定制」任务，把 `psb check` 的 stdout、`psb build` 的 stdout、两条 Git 记录按顺序留在同一个证据文件里，且 `git log` 能对上提交信息格式（§7）。

## 10. 已关闭的待决项（2026-10-18）

编号 `S-Qxx`（`S` = Skill commands，`Q` = 决项编号；与硬约束 `C-0x`、其他文件的 `Q-0x` 编号体系无关，注意别混读）。七项由站长于 2026-10-18 全部拍板，正文已按结论改写；下面保留「问题 / 影响」两列作为决策记录，便于日后回看当初在权衡什么。

| # | 问题 | 影响 | 结论 |
| --- | --- | --- | --- |
| S-Q01 | `.lock` 记录要不要在 `project-layout.md` G2-11 冻结的 `{pid, host, startedAt, appVersion}` 之外追加字段 | AI 交接期 Studio 能否区分「AI 正在改」与「上次崩溃」；分不清时 G2-13 的解冻按钮会在 AI 仍在工作时被人点下去（X-08 的翻版） | **已批准：追加 `mode` / `sessionId` / `task` 三个可选字段**，见 ADR-0003（accepted 2026-10-18）。必填四字段与现有读锁实现不动，缺省 `mode: 'process'`，旧锁文件无需迁移；`task` 只进锁记录，不进诊断、不进 `locked` 快照、不写 Git。§3.4 / §3.5 / §4.1 / §4.2 / §4.5 / §8-12 已按 `mode` 分叉 |
| S-Q02 | 资产导入进不进命令面（`ARCHITECTURE.md` §7.3「只做三个命令」与同节验收句「导入 3 张图」自相矛盾） | 阶段 1 验收能否只用 `psb` 跑通；加一条独立导入命令会把命令面从 3 涨到 5 | **已定：只做 `psb init --assets <dir>`**，只入 `Asset` + 原件、不建 `Work`（标题属用户意图，M09-R04 禁止替用户决定；ADR-0005 §2.2）。命令面总数因此定为 **5 条业务命令**（`init` / `check` / `build` / `publish` / `verify`）+ `session` 组；阶段 1 验收句「初始化 → 导入 3 张素材 → 写 3 件作品 → 检查 → 生成站点」落在 §5.1 |
| S-Q03 | `ARCHITECTURE.md` §7.3「`skill-cli` 只做三个命令」是**阶段 1 的落地范围**，还是**命令面的上限** | 若读作上限，`publish` / `verify` / `session` 都不能有，M09-R03 与 `build-output.md` §10 / §11 无处落地 | **已定：读作阶段 1 的落地范围**，不是命令面上限（§2.1 约定 2，ADR-0005 §2.1）。`ARCHITECTURE.md` §7.3 的括注由主会话补，本文以本条为口径 |
| S-Q04 | `init` / `build` / `publish` 成功收尾时是否**默认**产生 Git 记录（`--no-commit` 可关） | 默认关则纯 CLI 路径上没人写记录，M07-R02「Git 是唯一正式历史」在 agent 场景失守；默认开则 `build` 会改 Git 历史，与「build 只写 dist」的直觉不同 | **已定：默认开，`--no-commit` 才关**（§7）。依据：C-03 把「可用版本」与「一次记录」绑定，而 CLI 没有别的记录时间点；`dist/` 不入 Git，输入没变时 `build` 不产生新 commit（§6） |
| S-Q05 | `check` 是否取锁；结论自洽靠什么保证 | 若要求 `check` 取锁，只读会话（`checks.md` §6）里就无法做检查，与冻结条文冲突 | **已定：不取锁**（§4.2 末段）。12 条规则全部可在只读下跑完，「检查期间世界变了」由 `checks.md` §7 第 6 步的防覆盖自检兜住 |
| S-Q06 | `session end` 由谁发起、CLI 是否做交互式确认 | 早期限制 agent 不得自调 `session end`；随着协作锁与提案箱落地，卡在半锁态会阻塞工作台 | **已定（2026-10-18；2026-12-21 由 ADR-0119 / D-320 修订）**：CLI 不加 `--confirm`；现允许 AI 在过检后显式调用 `session end` 收尾提交并释锁，高影响改动由 `.studio/ai-policy.json` 提案把关，`force-unlock` 仍严格归人工 |
| S-Q07 | `diagnostics.md` §6.5 的标题写「`page`（4）」，表内实为 5 条（含 ADR-0002 的 `page.nav_missing_translation`）；段合计 46 条是对的 | §9 断言 6 与 `scripts/check-diagnostics.mjs` 不读标题，不影响判定；但人肉核对条数时会以为总数是 45 | **已执行（2026-10-18）**：标题已改为「`page`（5）」。只改标题、未动任何 code，46 条总数不变，无需额外手续 |

## 11. 冻结条件

本文从「草案」转「冻结 v1」需要同时满足：

1. §10 的 S-Q01～S-Q07 全部已关闭（2026-10-18），ADR-0003 已 accepted（2026-10-18）；本文不再有待决项，剩余条件是实现与门禁。
2. §3.3 / §3.4 的两张表在 `packages/skill-cli` 里是**唯一**真源（`EXIT_BY_ERROR_KIND` 与 `ERROR_KINDS` 两个常量），`tsc` 能证明 `emit()` 与 `fail()` 的参数是它们的子集——类型层挡住「实现里悄悄加退出码」。
3. §9 的六组断言进 CI，且**故意**给某个命令加一条 `process.exit(9)` 时 CI **确实**变红（验证门禁本身有效，与 `diagnostics.md` §11 第 3 条同款要求）。
4. §4.2 的判定顺序有一份实现被 Studio 与 `psb` 同时调用（`resolveWritePermission`），并有至少一个「Studio 持锁时 `psb build` 退出码 3」与一个「会话锁存在时 Studio 打开为只读」的端到端证据。
5. §6 的三条幂等断言有测试：`init` 二次执行 `git status --porcelain` 为空；`build` 二次构建的 manifest 去 `buildId` / `builtAt` 后全等；`session begin` 二次执行退出码 3。
6. §4.4 的八种「不解锁」事件中至少三种有测试（Ctrl-C、进程强杀、`check` 失败退出）。

## 12. W16 增补：板块/组合命令边界（ADR-0061）

现有 `init`、`check`、`build`、`publish` 和 `session` 命令面不新增一套与 Studio 分叉的页面编辑协议。W16 的页面读写、组合安装、板块排序/替换/删除和绑定校验必须共享 `core-schema`、`project-io`、`checks`、`compose` 的同一数据面；CLI/Skill 只消费命令契约，不直接拼 HTML/CSS。

- 新建或明确升级后，`init`/保存写 v2 的 `styleFamily`、`layout.blocks[]` 和项目内 `compositions/`；未升级项目仍按 v1 只读兼容，不在 `check` 或 `build` 中偷偷写回。
- `check` 读取板块资源闭包、绑定、版本和迁移状态；`build` 按页面实例顺序输出 SSR 与资源闭包；`publish` 只接受已通过源稿/资源/内容检查的页面。具体新增诊断 code 需先走 `diagnostics.md` §12 注册闸门。
- ADR-0091 接通板块站的 `publish`。预览和正式目录继续分开，发布重新构建并写入发布记录。板块站通过撤下页面或作品控制出站范围，`--exclude` 仍用于旧站点发布。
- 组合安装是一次受锁保护的复制操作；用户保存组合只保存待绑定槽位，不复制照片和本机路径。安装后页面不继承组合修改，删除组合不删除页面。
- 原「模板换版」命令/入口不作为 v3 语义继续扩展；旧 `template`/`preset` 参数只留 legacy 读取分派。跨风格族没有自动转换，必须显式映射或拒绝。

所有写操作继续遵守 `.lock`、草稿与 Git 语义。迁移失败返回既有失败通道并保留现场，不借退出码伪装成功；新增命令或参数如确有必要，必须另开 ADR 并更新本节的机器接口表。
