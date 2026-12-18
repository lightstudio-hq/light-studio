---
title: ADR-0109 人机并发冲突守卫、Studio 只读锁定与 1 秒热同步
summary: 扩展 LockInfo.clientName（兼容旧版 .lock）、新增 .studio/ai-focus.json 焦点投影与会话接管生命周期编排，并在 Studio 服务端提供 HTTP 423 写锁守卫与 /api/collab/* 协同端点、前端提供协作状态胶囊/横幅/焦点跳转与 1 秒防抖热刷新。
status: accepted
updated: 2026-12-18
sources:
  - docs/ARCHITECTURE.md
---

# ADR-0109：人机并发冲突守卫、Studio 只读锁定与 1 秒热同步（D-310）

- 状态：accepted
- 日期：2026-12-18
- 决策编号：D-310

## 背景

1. **人机双写竞态与客户端身份缺失**：此前 `.lock` 记录（`D-039` / `ADR-0003`）仅记录 `pid`、`host`、`startedAt`、`appVersion` 与可选 `mode` / `sessionId` / `task`，缺少外部 AI 客户端标识（`clientName`），导致 Studio 界面与 `session status` 无法直观展示当前接管方，且缺少显式的焦点目标文件 `.studio/ai-focus.json` 供人类向 AI 传递当前关注页面或区块。
2. **缺少接管前护栏与收尾门禁**：外部 AI 会话接管前若工作区仍有未提交的人工修改或残余草稿，直接写入会与人类改动混杂；会话结束若不经过快速仓库校验与收尾提交，可能留下损坏的站点状态。
3. **Studio 服务端与界面联动不足**：Studio HTTP 路由此前仅在锁内通过 HTTP `200` 信封返回 `errorKind: 'locked'`，尚未对人工写接口前置 `HTTP 423 Locked` 拦截，前端缺少实时协作状态胶囊、崩溃恢复横幅、跨路由只读广播以及 `<= 1s` 防抖热刷新与焦点区块高亮定位。

## 决策

### 一、锁形状扩展与焦点持久化（`packages/core-schema` 与 `packages/project-io`）

1. **`LockInfo.clientName` 可选字段扩展**（记录于 `packages/core-schema/src/lock.ts` 与 `packages/project-io/src/lock.ts`）：
   - 在 `LockInfo` 与 `LockContext` 中新增可选字段 `clientName?: string`；序列化与落盘保持向后兼容，缺省时不写默认值且旧版无 `clientName` 的 `.lock` 文件必须照常解析。
   - **严格遵守锁红线（红线 7）**：`packages/project-io/src/lock.ts` 绝不提供任何自动解锁、超时/TTL 清理陈旧锁或心跳续租机制。
   - 保持 `describeLock(lock, sessionId)` 签名与返回完全向后兼容，并新增 `describeLockState(root, sessionId?): Promise<Result<LockDescribeResult>>`：统一返回 `{ kind, pidAlive, safeToUnlock, safeToForceUnlock, lock, readable }`；其中仅当 `.lock` 可读、`mode === 'session'` 且 `!pidAlive` 时 `safeToForceUnlock` 才可为 `true`（不可解析或 `process` 锁均保持 `readable: false / safeToForceUnlock: false`）。
2. **`.studio/ai-focus.json` 焦点管理（`packages/project-io/src/ai-focus.ts` 与 `paths.ts`）**：
   - 在 `paths.ts` 新增 `.studio` 目录与 `ai-focus.json` / `ai-policy.json` 路径构造函数（全部使用 `path.join`）。
   - `ai-focus.ts` 导出 `readAiFocus(root)`、`writeAiFocus(root, selection)`（原子写）、`isAiFocusStale(selection, nowMs, maxAgeMs = 2 * 60 * 60 * 1000)` 与 `clearAiFocus(root)`。
   - 遵守 L2 包边界约束：`@psb/project-io` 不导入 `@psb/git-service`、`@psb/media`、`@psb/templates`、`@psb/compose` 或 `@psb/skill-cli`。

### 二、AI 会话接管生命周期与 MCP 控制工具（`packages/skill-cli`）

1. **`packages/skill-cli/src/session-lifecycle.ts`**：
   - `preTakeoverCleanup(root, deps)`：检查 `.drafts/` 与 `gitStatus`；若存在 `.drafts/` 未清理草稿或未解决合并冲突，在取锁前返回结构化失败；若存在干净的已追踪/内容修改（排除 `.studio/`、`.lock`、`.drafts/`），调用 `@psb/git-service` 使用确定性提交信息 `formatCommitMessage({ command: 'session', summary: 'human: pre-ai handoff checkpoint' })`（零时间戳、零 UUID）自动生成交接快照。
   - `beginAiSession(root, options)`：先检验锁与 `preTakeoverCleanup`，再写入带 `mode: 'session'`、`sessionId`、`clientName`、`task` 的 `.lock`。
   - `finishAiSession(root, options)`：严格校对 `sessionId` 与 `.lock` 一致后执行快速全站校验（`save` / `relation` / `source`）；存在阻塞性错误时拒绝释放 `.lock` 并返回诊断；校验通过且仍有脏文件时以确定性提交信息完成收尾提交后删除 `.lock`。
2. **`commands/session.ts` 与 `mcp/tools/session.ts`**：
   - 将 `psb session end` 接入 `finishAiSession`，保持 `--session` 严格匹配与 `force-unlock --ack-i-checked` 既有契约不变。
   - 导出 `SESSION_TOOL_ENTRIES`，提供 `psb_session_control`（支持 `status`、`begin`、`end`、`force_unlock`、`get_focus`、`set_focus`）。

### 三、Studio HTTP `423` 守卫、协同路由与 1 秒热同步

1. **服务端（`apps/studio/src/server/routes-ai/session-routes.ts` 与 `watch.ts`）**：
   - `watch.ts` 继续忽略 `.lock`、`dist/`、`.git/`、`node_modules/`、`.studio/`，保持 `300ms` 防抖以支撑 `<= 1s` 端到端热刷新。
   - 在项目已打开（`ctx.deps.service.root !== null`）且命中人工写请求（`POST` / `PUT`，排除 `/api/collab/*`、`/api/auth/*`、`/api/open`、`/api/check`、`/api/check-export`、`/api/mcp*`、`/api/ai/*`、`/api/proposals/*`、`/api/taste/*`、`/api/proto/*` 与只读 `POST` 路由）时读取 `.lock`：仅当 `lock !== null && lock.mode === 'session'` 时拦截并返回 `HTTP 423`（`{ ok: false, errorKind: 'locked', lock, lockReadable: true }`）；对于 `mode: 'process'` 或不可解析锁直接放行回落既有 `routes.ts` HTTP `200` `errorKind: 'locked'` 契约。
   - 实现 `GET /api/collab/status`、`POST /api/collab/focus`、`POST /api/collab/unlock`（强制校验 `confirm === true && description.safeToForceUnlock === true`，`pidAlive === true` 时拒绝）与 `POST /api/collab/session`。
2. **界面端（`collab-client.ts`、`StudioApp.tsx`、`PagesPage.tsx`、`MediaHostPage.tsx`）**：
   - 新增专属 `collab-client.ts` 读取 `sessionStorage` 中的 `psb.studio.token` 并统一解包信封。
   - 在顶栏呈现协作胶囊（`可编辑` / `AI 锁定中` / `异常中断`）与全局锁定/恢复横幅（`AI 正在修改页面，已锁定手动编辑`、`AI 意外中断，检测到未收尾草稿` 及 `恢复干净状态` 按钮），全部文案零括号且按钮不超过 8 字。
   - 收到 `session.locked` / `session.released` / `file.changed` SSE 事件后触发 `<= 500ms` 防抖快照刷新与 `psb:state-changed` 广播以联动各编辑页只读锁定，并在存在 `?focusBlock=` 或焦点区块 ID 时平滑滚动并高亮 `[data-block-instance="<id>"]`。
   - `PagesPage.tsx` 与 `MediaHostPage.tsx` 接入只读锁合并判定并新增 `"设为焦点"` 按钮调用 `POST /api/collab/focus`。

## 影响与权衡

- **向后兼容零破坏**：旧版 `.lock` 无 `clientName` 仍可正常读取；进程锁与损坏锁保持原有 HTTP `200` `errorKind: 'locked'` 行为，仅 AI `session` 锁激活 HTTP `423` 守卫。
- **确定性历史与人工主导恢复**：接管前与交接后均生成无时间戳、无随机串的规范 Git 提交，崩溃锁不自动清理而交由人类确认后经 `恢复干净状态` 安全解除。
