[English](CONTRIBUTING.md) | [简体中文](CONTRIBUTING.zh-CN.md)

# 贡献指南

欢迎参与 **Light Studio（光影工坊）** 开发。本文件说明开发环境、仓库结构、门禁命令、分支与 PR 流程、冻结契约变更以及协作规范。规则唯一权威在 [AGENTS.md](AGENTS.md)，项目进度只看 [docs/ROADMAP.md](docs/ROADMAP.md)，三大低门槛贡献赛道见 [docs/contributing/ways-to-contribute.md](docs/contributing/ways-to-contribute.md)。

## 1. 职责边界与单一事实源

同一事实只在仓库里保留一处权威，其余文件通过链接引用，避免各自复述导致分叉：

- **编码红线与完整命令全表**：[AGENTS.md](AGENTS.md)（§3 红线、§6 命令）
- **贡献赛道与任务认领**：[docs/contributing/ways-to-contribute.md](docs/contributing/ways-to-contribute.md)
- **规格索引与字段归属**：[docs/specs/README.md](docs/specs/README.md)
- **架构决策（`D-NNN`）**：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §2 与 `docs/adr/`
- **代码风格、提交规范与评审细则**：[docs/contributing/style.md](docs/contributing/style.md)、[docs/contributing/commits.md](docs/contributing/commits.md)、[docs/contributing/review.md](docs/contributing/review.md)
- **工具链、测试策略与发布流程**：[docs/dev/toolchain.md](docs/dev/toolchain.md)、[docs/dev/testing.md](docs/dev/testing.md)、[docs/dev/release.md](docs/dev/release.md)
- **治理与 CLA 条款**：[GOVERNANCE.md](GOVERNANCE.md)、[docs/contributing/cla.md](docs/contributing/cla.md)、[docs/contributing/cla-signees.md](docs/contributing/cla-signees.md)

## 2. 开发环境

| 项 | 要求 / 版本 | 依据 |
| --- | --- | --- |
| 运行时 | Node.js 24 LTS（`>=24.11.0 <25`，`.node-version` 锁定 `24.11.1`） | `package.json`、`.node-version`、[docs/dev/toolchain.md](docs/dev/toolchain.md) §2 |
| 包管理器 | pnpm 12（`pnpm@12.14.0`，由 `corepack enable` 自动切换） | `package.json`、`pnpm-workspace.yaml` |
| TypeScript | `6.0.3`（按 `D-028` 锁定：`typescript-eslint@8` peer 上限 `<6.1.0`） | `package.json`、[docs/dev/toolchain.md](docs/dev/toolchain.md) §4.1 |
| 检查与格式化 | ESLint 10 + Prettier 3 | `eslint.config.mjs`、`prettier.config.mjs` |
| 测试 | Vitest + Playwright | [docs/dev/testing.md](docs/dev/testing.md) |

一次性初始化：

```bash
corepack enable
pnpm install
pnpm check
```

请通过 `corepack enable` 让 `pnpm` 按 `packageManager` 自动对齐 `12.14.0`，使用 nvm / fnm 对齐 `.node-version`（`24.11.1`），不要关闭 `engine-strict`。

## 3. Monorepo 结构与包边界

本仓库使用 `pnpm` workspace 管理：

- `packages/*`（13 个内核与可复用包）：`checks`、`compose`、`core-schema`、`git-service`、`i18n`、`media`、`project-io`、`site-runtime`、`skill-cli`、`templates`、`ui-kit`、`ui-tokens`、`validation`。导出清单与分层见 [docs/architecture/packages.md](docs/architecture/packages.md)。
- `apps/*`（3 个应用）：
  - `apps/desktop`：Windows 与 macOS（`arm64` / `x64`）Electron 桌面壳，拉起无头内核与 Studio 界面。
  - `apps/studio`：本地 Web Studio 与个人自托管单站长后台模式（`PSB_RUNTIME_MODE=server`，见 [ADR-0097](docs/adr/0097-self-hosted-single-admin-mode.md)）。
  - `apps/site-runtime`：静态站运行时、内置模板、离线运行时依赖与官方风格族。
- **双端渲染、官方板块与多语言**：
  - `apps/site-runtime/style-families/` 下包含 **2 个生产风格族、共 597 个官方板块**：`swiss-editorial`（270 个）与 `soft-minimal`（327 个），同时支持用户站点内的私有自定义板块（`blocks/`）。
  - 支持 **4 种语言**：`zh-CN`、`zh-TW`、`en`、`ja`。
- **包边界硬约束**（由 `pnpm check` 中的 `deps:check` 与 `exports` 白名单自动守门）：
  - `packages/*` 不得 import `apps/*`。
  - `site-runtime` 不得 import `studio`。
  - `ui-*`（`ui-tokens`、`ui-kit`）不得 import 业务包。
  - `core-schema` 除 `zod`（`D-209`）外零运行时依赖。
  - 规则层只产出结构化 `{ code, severity, params, target }`，禁止拼装用户可见句子（[AGENTS.md](AGENTS.md) §3）。

## 4. 核心命令与门禁

完整命令表统一以 [AGENTS.md](AGENTS.md) §6 为准，本文不重复罗列所有脚本。日常贡献必跑与常用门禁如下：

- **`pnpm check`**：唯一必跑总门禁（依次执行 Skill 对账、命令对账、类型检查、ESLint、包边界 `deps:check`、Prettier 格式校验与 Vitest 单测/契约测试）。
- **`pnpm demo:prepare`**：30 秒一键体验沙盒（向 `tests/.tmp/demo-site` 初始化带 8 张真实样片的站点，随后可直接运行 `pnpm studio --project tests/.tmp/demo-site` 体验工作台）。
- **`pnpm repo:set-owner`**：仓库所有者占位一键替换脚本（`scripts/set-repo-owner.mjs --owner <owner> --repo <repo> [--dry-run]`），供公开发布或 Fork 时统一替换 `@OWNER` / `OWNER/REPO`。
- **`node scripts/refresh-block-digests.mjs --family all --check`**：修改任何官方板块或风格族清单/资源后必须运行，核验三级 SHA-256 摘要一致。
- **`node scripts/capture-block-thumbs.mjs`**：官方板块视觉有变化时，截取深浅双色 WebP 缩略图并同步刷新校验码。
- **`pnpm docs:check`**：独立文档门禁（校验所有 `.md` 相对链接、`docs/` 封闭目录、`ADR`/规格连号、`docs/README.md` 同步、零符号链接以及 `AGENTS.md` 命令与版本一致性）。
- **`pnpm changeset`**：改动 `packages/*` 对外行为、类型或产物时生成变更条目（13 个包同属 `fixed` 组，共用一个版本号）。

## 5. 分支、提交、PR 与 ADR 流程

### 分支与合并规则

- `main` 是唯一受保护主干，禁止直接向 `main` push，所有改动均须通过 Pull Request 合入。
- 合并方式一律采用 **squash merge**（一条 PR 对应 `main` 上一条可独立回滚的提交），合并后删除源分支。
- 分支命名采用 `<类型>/<主题>`（小写英文 kebab-case，例如 `feat/address-pool-naming`、`fix/import-dedupe-on-copy`）。
- 贡献者可用的分支前缀：`feat/`、`fix/`、`docs/`、`refactor/`、`test/`、`chore/`、`ci/`、`build/`、`perf/`（`release/*` 与 `hotfix/*` 仅限 Owner 在发版/热修时创建，见 [GOVERNANCE.md](GOVERNANCE.md) §6 与 [docs/dev/release.md](docs/dev/release.md)）。

### PR 标题与提交格式

由于采用 squash 合并，PR 标题即最终合入 `main` 的提交标题。格式细则见 [docs/contributing/commits.md](docs/contributing/commits.md)：

- **标题格式（英文）**：`<type>[(scope)]: <concise English summary>`（祈使句英文摘要，允许类型：`feat`、`fix`、`docs`、`refactor`、`test`、`chore`、`ci`、`build`、`perf`、`revert`；结尾不加 `.` 或 `。`）。自 `2026-12-13` 起新提交与 PR 标题统一使用英文；既有历史中文提交保持原样，不重写历史。
- **提交正文（英文）**：用三段英文说明 `What`（改了什么）、`Verification`（怎么验证）与 `Risk`（风险）。
- **PR 描述**：按 [.github/pull_request_template.md](.github/pull_request_template.md) 填写 `Summary`、`Before & After`、`Why & Scope`、`Validation & Screenshots`、`Release Note` 与 `Checklist`（欢迎英文或中英对照填写背景说明，方便双语评审）。

### 仓库三层语言分工

- **英文默认**：主门面 `README.md`、`CONTRIBUTING.md`、AI 规则总入口 `AGENTS.md`（及薄指针文件）以及今后所有新提交与 PR 标题。
- **中英双版维护**：对外协作指南、社区治理文件、`.agents/skills/` 用户建站指南与 `docs/specs/` 核心规格。
- **保留简体中文**：内部深度工程档案（`docs/ARCHITECTURE.md`、`docs/ROADMAP.md`、`docs/adr/`、`docs/records/`）。

### Changeset（变更集）

`packages/*` 下全部 13 个包共用同一个版本号（`fixed` 组）。只要改动影响了 `packages/*` 的公开 API、行为或产物，就在同一分支运行 `pnpm changeset` 并提交 `.changeset/*.md`。纯文档、纯测试或纯 CI 改动不需要 changeset。请勿手动修改各包的 `version` 字段或 `CHANGELOG.md`。

### 修改冻结契约（必须先写 ADR）

仓库中有 **11 份冻结契约**：`docs/specs/` 下 8 份 `status: frozen` 文档（`data-model.md`、`project-layout.md`、`build-output.md`、`diagnostics.md`、`checks.md`、`template-contract.md`、`skill-commands.md`、`performance.md`），以及 [docs/architecture/packages.md](docs/architecture/packages.md)、[docs/dev/testing.md](docs/dev/testing.md) 和 [docs/dev/toolchain.md](docs/dev/toolchain.md)（完整索引见 [docs/specs/README.md](docs/specs/README.md) §2）。

修改任何冻结契约前，必须按以下步骤执行：

1. 按 [GOVERNANCE.md](GOVERNANCE.md) §5.1 在 `docs/adr/NNNN-标题.md` 新增连续编号的 ADR（写清背景、决策、被否决方案与代价、下游影响与回滚方式）。已接受的 ADR 只可由新 ADR 取代，不可直接改写历史结论。
2. 在 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §2 追加对应的 `D-NNN` 决策行。
3. 运行 `node scripts/check-agent-docs.mjs --write-index` 同步更新 [docs/README.md](docs/README.md)，并跑通 `pnpm docs:check`。
4. 在 PR 描述中链接该 ADR。

## 6. 文档目录约定

`docs/` 为封闭目录结构（由 `pnpm docs:check` 校验，不要在 `docs/` 根目录或自建子目录下散放文件）：

- `docs/specs/`：现行权威规格（数据模型、项目目录、产物结构、诊断码、检查规则、模板契约、Skill 命令面、性能预算）。
- `docs/adr/`：架构决策记录（`NNNN-*.md`）。
- `docs/records/`：只增不改的事实记录、性能基线与治理变更记录。
- `docs/architecture/`：包边界、Studio HTTP 接口与架构说明。
- `docs/dev/`：环境、工具链、测试与发版文档。
- `docs/contributing/`：贡献细则（[ways-to-contribute.md](docs/contributing/ways-to-contribute.md)、[style.md](docs/contributing/style.md)、[commits.md](docs/contributing/commits.md)、[review.md](docs/contributing/review.md)、[cla.md](docs/contributing/cla.md)、[cla-signees.md](docs/contributing/cla-signees.md)）。
- [docs/ROADMAP.md](docs/ROADMAP.md)：项目进度的唯一权威。
- [docs/README.md](docs/README.md)：由脚本生成的文档索引，请勿手改。

## 7. AI 协作指引

- 根目录 [AGENTS.md](AGENTS.md) 是本仓库编码智能体规则的**唯一权威**。[CLAUDE.md](CLAUDE.md)、`.cursor/rules/entry.mdc` 与 [.github/copilot-instructions.md](.github/copilot-instructions.md) 均为薄指针文件（禁用符号链接，避免 Windows 未开开发者模式时检出为 0 字节）。
- 面向仓库贡献者的流程 Skill 位于 `.github/skills/`（包含 `contrib-create-pr`、`contrib-block-author`、`contrib-block-polish`、`contrib-draft-adr`、`contrib-deploy-guide`、`contrib-showcase-site`），用于辅助起草 PR、编写与精修官方板块、起草 ADR、整理云部署实测指南以及投稿示例作品站。
- 请注意：`.agents/skills/` 是随 `psb init` 写入**用户摄影站点项目**的产品交付物，不是本仓库的开发规则。
- 欢迎贡献者自由选择顺手的编辑器或 AI 工具参与协作；所有 PR 均统一以代码质量、契约一致性与门禁验证结果作为评审标准。

## 8. 首次 PR 与评审期望

- 一次 PR 只做一件事，不要顺手重排或修改无关文件的格式与空白。
- 不要未经讨论引入新依赖；确需引入时，请在 PR 中说明体积、维护状况与替代方案。
- 严禁提交构建产物（`dist/`）、`node_modules/`、测试临时目录或本地状态文件。
- 评审顺序、阻塞项与作者自检清单见 [docs/contributing/review.md](docs/contributing/review.md)。首轮评审反馈通常目标为 3 个工作日内给出（非严格 SLA）。

## 9. 许可证与 CLA

本项目采用 **AGPL-3.0** 协议（见 [LICENSE](LICENSE) 与 `D-016`）。外部贡献同样以 AGPL-3.0 授权，并适用 `v1.0` 个人贡献者许可协议（见 [docs/contributing/cla.md](docs/contributing/cla.md) 与 [GOVERNANCE.md](GOVERNANCE.md) §3）：

- 首次贡献者只需在 [.github/pull_request_template.md](.github/pull_request_template.md) 中勾选 CLA 确认项（当前阶段不启用 CLA bot）。
- 合并 PR 时，Owner 会将签署记录追加至 [docs/contributing/cla-signees.md](docs/contributing/cla-signees.md)。

## 10. 提交前自检

```bash
pnpm check
pnpm docs:check   # 改动文档时运行
pnpm docs:bilingual:check   # 改动双语文档时运行
node scripts/refresh-block-digests.mjs --family all --check   # 改动官方板块时运行
git status
git diff
```
