---
title: ADR-0119 CLI 命令面收口、AI 会话收尾权限、分级发布边界与冻结规格一致性对账
summary: 将 deploy-check、mcp、proto 正式纳入 skill-commands 规格并取消脚本排除，确立 proto --title 沙盒画稿名豁免边界，允许 AI 过检后调用 session end 收尾释锁，明确 tiered/staging 下 build/export/publish 实际行为，并授权对多份冻结规格及英文镜像执行数量、状态与退役标注对账。
status: accepted
date: 2026-12-21
updated: 2026-12-21
deciders:
  - Owner
sources:
  - docs/ARCHITECTURE.md
  - docs/specs/skill-commands.md
  - docs/specs/diagnostics.md
  - docs/specs/checks.md
  - docs/specs/project-layout.md
  - docs/specs/template-contract.md
  - docs/specs/README.md
  - docs/architecture/packages.md
  - scripts/check-skill-commands.mjs
  - packages/skill-cli/src/args.ts
  - packages/skill-cli/src/mcp/tools/deploy.ts
  - packages/skill-cli/src/proposal-engine.ts
---

# ADR-0119：CLI 命令面收口、AI 会话收尾权限、分级发布边界与冻结规格一致性对账（D-320）

- 状态：accepted
- 日期：2026-12-21
- 决策编号：D-320

## 背景

在完成 `v0.1.0` 公开前全仓一致性审计后，发现现行已落地代码、建站技能卡、验收脚本与早期冻结规格之间存在以下 5 类明确漂移，需先经 ADR 正式定案后再同步修订冻结契约与门禁脚本（严格遵守 `AGENTS.md` §3 第 1 条）：

1. **`session end` 调用权冲突**：早期 `docs/specs/skill-commands.md` §4.3 / §5.5 与 `S-Q06` 要求“仅由人运行 `session end`，Skill 必须明令禁止 agent 自调”；但随着 Wave 1–2 落地协作锁与可视化提案箱（`ADR-0109`、`ADR-0111`、`ADR-0114`），现行 `.agents/skills/psb-site/SKILL*.md` 与全部 6 套 MCP Prompts 均要求 AI 在过检后自行调用 `psb_session_control(action="end")` / `psb session end` 提交并释放锁，避免长期残留半锁态。
2. **`tiered` / `staging` 下构建与导出行为描述冲突**：`psb-site/SKILL*.md` §3 笼统宣称“上线导出等高影响操作在 `tiered` 自动暂存为提案”；而实际代码（`packages/skill-cli/src/mcp/tools/deploy.ts`、`proposal-engine.ts`）与 `psb-deploy/SKILL.md` 为：`tiered` 下 `build` 判为 `small` 直写、`export` 直接打包输出到 `exports/`、`publish` 自动暂存为提案；`staging` 下 `build` / `publish` 暂存为提案、`export` 拒绝 AI 直接导出（`human-approval-required`）。
3. **CLI 命令面与校验脚本盲区及 `proto --title` 边界**：`packages/skill-cli/src/args.ts` 已包含 12 个顶级命令（含 `deploy-check`、`mcp`、`proto`），但 `docs/specs/skill-commands.md` §2.1 未登记这 3 组命令，且 `scripts/check-skill-commands.mjs` 通过 `serviceBridgeCommands` 硬排除这 3 个命令导致命令面封闭检查出现盲区；同时 `psb proto init` / `clone-block` 接受 `--title` 用于 `.studio/ai-prototypes/` 沙盒画稿名，需明确与 `ADR-0037` 正式内容/结构命令零自由文本铁律的隔离边界。
4. **诊断码、派生格式、渲染版本与退役旧名漂移**：
   - `packages/core-schema/src/diagnostics.ts` 实际已注册 **12 段 / 62 条** 诊断码，但 `diagnostics.md` §3、§9、`checks.md` §3、`docs/specs/README.md` 与 `docs/architecture/packages.md` 仍残留旧计数（9/10 段、44/46/50/54/61 条）；
   - `diagnostics.md` §6.11 仍写 `renderContractVersion ≠ 3`，实际已由 `ADR-0096` 扩展为接受 `3 | 4`；
   - `project-layout.md` §5 / §13 `L-Q07` 与 `docs/specs/README.md` 仍写派生图一律 `webp`，与 `build-output.md` 及 `packages/media/src/formats.ts` 默认双格式 `webp + avif` 不符；
   - `skill-commands.md` §5.1（`photography-portfolio`）、`template-contract.md` §16（`folio-paper` / `folio-gallery`）及 `checks.md` §11（`v1 → v2` 迁移）未注明已按 `ADR-0101` 退役；
   - `diagnostics.md` / `checks.md` 题头仍残留“草案未冻结”，且 8 份 `docs/specs/*.en.md` 镜像统一误标 `status: living` 且日期滞后。
5. **`.studio/` 密钥禁写表述过宽**：`psb-site/SKILL*.md` 与 `psb init` 出厂 `AGENTS.md` 笼统禁止向 `.studio/` 写入任何密码或令牌，未与自托管模式下系统受控写入的 `0600` 哈希认证文件（`.studio/auth.json`、`sessions.json`、`mcp-tokens.json`）区分。

## 决策（`D-320`）

1. **AI 会话锁收尾权限（取代 `skill-commands.md` §4.3 约定 2 与 `S-Q06` 早期限定）**：
   - 保持现行代码、技能卡与 MCP Prompts 行为：允许 AI 在完成改动并通过对应级别 `psb check` 后，自行调用 `psb session end --session <id>` 或 MCP `psb_session_control(action: "end")` 完成校验、提交并释放 `.lock`。
   - 既有的硬红线全部保持不变：绝不自动解锁、无 TTL 心跳、崩溃遗留锁与 `force-unlock --ack-i-checked` 仍严格归人类确认操作，且高影响改动仍受 `.studio/ai-policy.json` 安全档位与提案审批约束。
2. **安全档位下 `build` / `export` / `publish` 正式行为**：
   - 保持现行代码行为并同步修订 `.agents/skills/psb-site/SKILL*.md`：
     - `auto`：全部过检后直接执行；
     - `tiered`（默认）：`build` 视为 `small` 直接构建到 `dist/`、`export` 直接打包到 `exports/`、`publish` 自动暂存为提案待人工可视化审核；
     - `staging`：`build` 与 `publish` 均暂存为提案、`export` 拒绝 AI 直接执行（返回 `human-approval-required`）。
3. **CLI 命令面全量收口与 `proto --title` 豁免边界**：
   - 正式将 `psb deploy-check`、`psb mcp`、`psb proto init|check|promote|clone-block` 写入 `docs/specs/skill-commands.md` §2.1 命令表与 §5.6–§5.8 参数表（总计 12 个顶级命令：5 基础命令 + 13 内容与结构命令 + `session` 组 + 3 组工程与协作命令）。
   - 移除 `scripts/check-skill-commands.mjs` 中 `serviceBridgeCommands` 对 `mcp`、`deploy-check`、`proto` 的排除，使命令面封闭校验覆盖 100% 顶级命令，并扩展断言 3 校验三者的选项表。
   - **零自由文本铁律边界**：`ADR-0037` 针对全部 13 条正式内容与结构命令（`content *`、`link set`、`export`）的零自由文本参数禁令一字不松动；仅对非正式内容域的沙盒原型命令 `psb proto init` 与 `psb proto clone-block` 豁免 `--title`（仅写入 `.studio/ai-prototypes/<id>/prototype.json` 供原型工坊展示，不改写正式站点内容）。
4. **授权冻结规格与镜像一致性勘误**：
   - 授权同步更新以下冻结规格与架构文档及其英文镜像，不改变任何已冻结数据结构、诊断码集合或退出码语义：
     - `docs/specs/diagnostics.md` / `diagnostics.en.md`、`docs/specs/checks.md` / `checks.en.md`、`docs/architecture/packages.md`：统一为 **12 段 / 62 条**（`template.*` 17 条、`CHK-10` 20 条）、`renderContractVersion: 3 | 4`、清除“草案未冻结”过时标头；
     - `docs/specs/project-layout.md` / `project-layout.en.md`：派生图默认格式对齐为 `webp + avif`（与 `build-output.md` 及 `packages/media` 一致）；
     - `docs/specs/skill-commands.md` / `skill-commands.en.md`、`docs/specs/template-contract.md` / `template-contract.en.md`：明确标注已由 `ADR-0101` 退役的旧模板/旧族名（`photography-portfolio`、`folio-paper`、`folio-gallery`）；
     - 全部 8 份冻结规格的 `docs/specs/*.en.md` 英文镜像统一将 frontmatter `status` 对齐为 `frozen` 并同步 `updated` 日期（`README.en.md` 维持 `living`）；
     - 同步更新 `docs/specs/README.md` / `README.en.md` 的行数、诊断码数量、命令面与 `G-10` 冻结状态。
5. **`.studio/` 密钥禁写表述精准化**：
   - 将 `psb-site/SKILL*.md` 与 `packages/skill-cli/src/commands/init.ts` 出厂 `AGENTS.md` 中的表述收窄为「严禁写入明文第三方托管 API 密钥、明文访问令牌或明文密码」，与自托管模式下系统受控写入的 `0600` 哈希凭证文件（`.studio/auth.json`、`sessions.json`、`mcp-tokens.json`）明确区分。

## 备选方案与否决理由

- **备选方案 A：改回代码，禁止 AI 调用 `session end` 并让 `tiered` 下 `export` 强制进提案**。
  - **否决理由**：若禁止 AI 释放会话锁，Studio 会在每次 AI 协助后卡在只读态，显著破坏已验证的 Wave 1–2 人机协作体验；若 `export` 强行进提案，需要把二进制 zip 打包改造成异步提案审批流，复杂度高且 `export` 本身不改站点内容也不联网上线，收益极低。用户已明确拍板保持现行代码行为并更新规格与技能卡。
- **备选方案 B：继续在 `check-skill-commands.mjs` 中排除 `mcp` / `deploy-check` / `proto`**。
  - **否决理由**：永久保留脚本排除名单会让新增 CLI 命令脱离 `docs:check` 规则 10 的机器监督，导致文档与代码持续漂移。正式登记并取消排除只需一次收口，后续任何新增或删改都会自动被门禁捕获。
- **代价与权衡**：`skill-commands.md` §2.1 与 §5 篇幅略有增加，且 `proto` 成为零自由文本规则下唯一记录在册的沙盒元数据例外；为此在 `check-skill-commands.mjs` 中明确把豁免钉死在 `proto init` / `proto clone-block` 的 `--title`，防止例外扩散到正式内容命令。

## 契约影响与回滚

- **受影响文件**：
  - 冻结规格及英文镜像：`docs/specs/skill-commands.{md,en.md}`、`docs/specs/diagnostics.{md,en.md}`、`docs/specs/checks.{md,en.md}`、`docs/specs/project-layout.{md,en.md}`、`docs/specs/template-contract.{md,en.md}`、`docs/specs/data-model.en.md`、`docs/specs/build-output.en.md`、`docs/specs/performance.en.md`、`docs/specs/README.{md,en.md}`、`docs/architecture/packages.md`；
  - 技能卡与出厂模板：`.agents/skills/psb-site/SKILL.{md,en.md}`、`packages/skill-cli/src/skills.generated.ts`、`.agents/_shared/version.json`、`packages/skill-cli/src/commands/init.ts`；
  - 门禁脚本与注释：`scripts/check-skill-commands.mjs`、`tests/unit/scripts/check-skill-commands.test.ts`、`packages/core-schema/src/diagnostics.ts`、`packages/checks/src/index.ts`。
- **兼容性**：不破坏任何已有项目数据、CLI 退出码、JSON 信封字段或外部 AI 客户端调用；所有既有自动化测试继续保持兼容。
- **回滚方式**：本 ADR 仅涉及规格对账、文案收窄与门禁收严；如需回退，另立新 ADR 将本文件标为 `superseded` 并恢复对应规格段落与脚本校验即可。
