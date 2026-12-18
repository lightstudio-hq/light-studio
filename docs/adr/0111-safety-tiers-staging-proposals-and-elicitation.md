---
title: ADR-0111 AI 写入安全档位、暂存变更提案、可视化对比与渐进式追问
summary: 引入三档 AI 写入安全策略（auto/tiered/staging）、.studio/ai-proposals 暂存提案仓库、基于内容 SHA-256 指纹的乐观并发守卫、零写盘覆盖层校验渲染、选择性采纳与单意图 Git 提交、MCP Elicitation 文本兜底，以及 Studio 卷帘/并排视觉对比抽屉。
status: accepted
updated: 2026-12-18
sources:
  - docs/ARCHITECTURE.md
---

# ADR-0111：AI 写入安全档位、暂存变更提案、可视化对比与渐进式追问

- 状态：accepted
- 日期：2026-12-18

## 背景

1. **AI 大改缺少先审后落盘护栏**：此前 `psb mcp` 写工具（如整页重排、批量创建、站点主题切换）会直接修改 `project.json` 与 `content/**`，摄影师无法在正式落盘前预览改后页面效果，也无法逐项勾选或丢弃部分修改。
2. **并发修改缺少修订指纹守卫**：当摄影师与 AI 在短时间内先后编辑同一站点时，缺少基于形式内容树的修订指纹（`If-Match`）校验，容易出现陈旧提案或覆盖后续修改。
3. **跨客户端追问能力不一**：并非所有 MCP 客户端都声明支持 `capabilities.elicitation`，需要一套自动退化为编号文本列表的追问封装，保证在任意客户端中都能清晰收敛选项。

## 决策

### 一、`@psb/project-io` 策略、提案仓库与内容修订指纹（`ai-proposals.ts`）

1. **安全把关配置（`.studio/ai-policy.json`）**：
   - 导出 `readAiPolicy` 与 `writeAiPolicy`，默认档位为 `tiered`（`SafetyTier = 'auto' | 'tiered' | 'staging'`）。
   - `auto`：所有合法写入直接落盘并按原路径提交；`tiered`：小范围文案/局部微调直接生效，整页重排、跨风格族重映射、批量 >= 5 项、删除与自定义板块启用等高影响变更自动暂存；`staging`：全部 AI 写入先生成提案进入提案箱。
2. **提案仓库（`.studio/ai-proposals/<id>.json`）**：
   - 导出 `listProposals`、`readProposal`、`writeProposal`、`deleteProposal`，使用严格的 `PROPOSAL_ID_PATTERN` 与路径边界守卫拦截目录穿越与非法 ID。
   - 仅存于 `.studio/`（被 `.gitignore` 忽略），绝不污染正式内容目录或 Git 提交历史。
3. **确定性内容修订指纹（`computeContentRevision`）**：
   - 基于 `node:crypto` 与 `canonicalJson` 对 `project.json` 及 `content/**` 全部文件按 POSIX 相对路径升序计算 SHA-256，产出 `ContentRevisionInfo`（`{ revision, computedAt, entityRevisions }`），严格遵守 `L2 project-io` 分层边界（零 `@psb/media` / `@psb/git-service` 导入）。

### 二、提案路由、零写盘覆盖层校验、选择性采纳与 Elicitation（`packages/skill-cli`）

1. **写入分级与路由（`proposal-engine.ts`）**：
   - `classifyWriteIntent(op, entityCount)` 将操作归类为 `'small'` 或 `'large'`；`shouldStageProposal(tier, size)` 决定直接落盘或暂存。
   - **零写盘覆盖层校验与编排**：在内存中构建叠加后的 `ProjectV2`、`PageV2`、`Work` 与 `Collection` 状态，经 `ProjectV2Schema` / `PageV2Schema` / `WorkSchema` / `CollectionSchema`、`@psb/compose`（`resolvePageBlocks`）与 `@psb/validation` 诊断门完成全量校验，不写盘、不取写锁。
   - **`If-Match` 并发冲突守卫**：支持可选 `expectedRevision` 与 `baseRevision` 校验，不一致时拒绝写入或采纳并返回 `precondition`（`revision-conflict`）。
   - **选择性采纳与丢弃**：`applyProposal` 在 `.lock` 内复核修订指纹与选中条目，应用勾选条目至正式盘面后通过 `@psb/git-service`（`formatCommitMessage`）生成单意图确定性提交，并将提案标记为 `applied` 或 `partially-applied`；`discardProposal` 仅更新提案状态为 `discarded`，零修改正式文件。
2. **MCP 工具与能力兜底（`elicitation.ts`、`tools/proposals.ts`、`tools/content.ts`）**：
   - `buildElicitationPayload` 与 `formatNumberedChoicesFallback` 根据 `supportsElicitation` 自动在标准结构化追问与编号纯文本列表之间切换。
   - `psb_manage_proposals` 支持 `list | inspect | apply | discard | get_policy | set_policy`。
   - `content.ts` 保留全部 5 个既有工具 100% 向后兼容，新增可选 `expectedRevision` / `dryRun` 与安全档位/提案路由，并补充 5 个领域意图工具（`psb_upsert_works_and_collections`、`psb_manage_pages_and_nav`、`psb_compose_page_blocks`、`psb_update_copy_and_i18n`、`psb_style_and_protection`）。

### 三、Studio 提案路由、视觉对比预览与抽屉组件（`apps/studio`）

1. **HTTP 路由与真实渲染预览（`proposal-routes.ts`、`block-preview.ts`）**：
   - 提供 `GET /api/ai/policy`、`POST /api/ai/policy`、`GET /api/proposals`、`GET /api/proposals/:id/preview`、`POST /api/proposals/:id/apply`、`POST /api/proposals/:id/discard`；采纳或丢弃后广播 SSE 事件 `proposal.resolved`。
   - `renderProposalPreview` 在内存中基于真实站点照片与选中提案条目渲染改前/改后 HTML，复用 `/api/blocks/preview-asset/:hash` 内存 LRU 与严格同源 CSP。
2. **前端客户端与提案对比抽屉（`proposals-client.ts`、`ProposalsDrawer.tsx`、`proposals.css`）**：
   - 支持 `卷帘` / `并排` 对比模式、`桌面` / `手机` 视口切换、卷帘滑杆（`clip-path`）、逐项勾选清单及 `采纳` / `丢弃` 操作，保持标签零括号与短动词按钮规范。

## 影响与权衡

- **无侵入暂存**：未采纳的提案全部留在 `.studio/ai-proposals/`，丢弃零残留，正式站与 Git 历史保持干净。
- **跨线协作安全**：`packages/project-io/src/index.ts` 仅在 Track 1D 专属段落追加导出，前端样式通过 `ProposalsDrawer.tsx` 直接引入 `proposals.css`，避免与其他并行赛道产生文件冲突。
