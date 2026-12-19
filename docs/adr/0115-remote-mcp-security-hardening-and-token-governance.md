---
title: ADR-0115 远程 MCP 安全加固与令牌治理
summary: 为公网自托管远程 MCP（POST /api/mcp）与在线探测工具（psb deploy-check）建立 SSRF 内网拦截与重定向逐跳复验、AI 提案人工审核门禁、Bearer 令牌权限作用域/有效期/上限 20 与 lastUsedAt 60 秒节流落盘、认证失败锁定、滑动窗口限流及脱敏审计日志，并校准远程传输协议标识为 http-json-rpc。
status: accepted
updated: 2026-12-19
sources:
  - docs/ARCHITECTURE.md
  - docs/architecture/studio-http.md
  - docs/adr/0108-open-mcp-onboarding-probe-and-pointer.md
  - docs/adr/0111-safety-tiers-staging-proposals-and-elicitation.md
---

# ADR-0115：远程 MCP 安全加固与令牌治理（D-316）

- 状态：accepted
- 日期：2026-12-19
- 决策编号：D-316

## 背景

在 Wave 2（ADR-0108 / ADR-0111）打通自托管远程 MCP 端点（`POST /api/mcp`）、独立 Bearer 令牌（`.studio/mcp-tokens.json`）与公网部署巡检（`psb deploy-check`）后，面向公开 `v0.1.0` 发布前的安全审计发现五项关键缺口：

1. **SSRF 风险**：`psb deploy-check --url` 使用盲目 `redirect: 'follow'`，未拦截本机环回、私有网段、云元数据（`169.254.169.254`）、IPv4 映射 IPv6（`::ffff:...`）与本地保留域名，攻击者可通过远程 MCP 触发探测服务器内网或经公开域名 302 跳转内网。
2. **AI 策略越权与提案绕过**：MCP 工具 `psb_manage_proposals` 同时允许调用 `set_policy` 自行切换至 `auto` 档位并在 `tiered`/`staging` 下直接 `apply`，导致安全档位与提案箱失去人工最后把关；同时 Studio 自有人工审批路由（`POST /api/proposals/:id/apply`、`discard`）原先借道 MCP 工具调用，需彻底拆开。
3. **令牌治理与高频同步写盘**：`McpTokenManager` 未限制活跃令牌上限、不支持权限分级（只读/可写）与过期时间，且每次认证均同步全文件重写 `.studio/mcp-tokens.json`。
4. **缺少防暴破、限流与脱敏审计**：`POST /api/mcp` 未限制连续认证失败与重型工具调用频率，也缺少仅含非敏感摘要且自动轮转的审计日志。
5. **传输标识失真**：`mcp-config.ts`、`onboarding-routes.ts` 与前端提示词将单次无状态 HTTP POST JSON-RPC 2.0 端点误标为 `streamable-http`。

## 决策

### 一、部署巡检 SSRF 防护与重定向逐跳复验

- 在 `packages/skill-cli/src/commands/deploy-check.ts` 新增纯函数 `isBlockedPrivateAddress(ip)`、主机名判定与可注入 DNS 解析器 `lookupAddresses`（默认 `node:dns/promises` `lookup(host, { all: true, verbatim: true })`）。
- 拦截 IPv4 `0.0.0.0/8`、`10.0.0.0/8`、`100.64.0.0/10`、`127.0.0.0/8`、`169.254.0.0/16`、`172.16.0.0/12`、`192.168.0.0/16`，IPv6 `::`、`::1`、`fc00::/7`、`fe80::/10`、IPv4 映射 IPv6（`::ffff:0:0/96`，兼容点分与十六进制写法）及主机名 `localhost`、`*.localhost`、`*.local`、`*.internal`。
- 移除 `redirect: 'follow'`，改为 `redirect: 'manual'` 逐跳循环（上限 `5` 跳），每次请求前（含根地址、重定向目标、语言入口与样图）重新执行目标地址与 DNS 解析校验；拦截时记为 `live.ssrf_blocked`。
- `blockPrivateNetwork` 默认 `true`，且在 MCP 工具 `psb_deploy_check` 中强制开启，不允许外部参数关闭。

### 二、AI 安全策略与提案采纳人工门禁

- 在 `packages/skill-cli/src/mcp/tools/proposals.ts` 中：
  - `set_policy` 一律拒绝并返回 `errorKind: 'precondition'`、`precondition: { reason: 'human-only-policy', path: '.studio/ai-policy.json' }`；
  - `apply` 读取当前策略，若读取失败或 `safetyTier !== 'auto'`，一律拒绝并返回 `precondition: { reason: 'human-approval-required', path: '.studio/ai-policy.json' }`；
  - 保留 `get_policy`、`list`、`inspect`、`discard` 与 `auto` 档位 `apply`。
- 在 `packages/skill-cli/src/index.ts` 导出 `applyProposal` 与 `discardProposal`，由 `apps/studio/src/server/routes-ai/proposal-routes.ts` 直接调用，保证人类站长在 Studio UI 审批提案不受 MCP 门禁影响，也不在 MCP 协议内开设可伪造的“人工已确认”参数。

### 三、Bearer 令牌治理与 `lastUsedAt` 60 秒节流落盘

- 向后兼容扩展 `McpTokenRecord` / `McpTokenSummary`（`@psb/project-io`）可选字段 `scope?: 'read-only' | 'read-write'`（缺省视为 `'read-write'`）与 `expiresAt?: string`（ISO 时间），并在摘要中提供 `expired?: boolean`（`active` 要求既未吊销又未过期）。
- `McpTokenManager` 强制活跃令牌上限 `20`（已吊销与已过期不占名额）、拒绝过期或过去时间签发、校验命中过期令牌返回 `'expired'`（跳过已吊销/过期项但不误判），且 `lastUsedAt` 仅在缺失或距今 `>= 60s` 时才持串行队列重写 `.studio/mcp-tokens.json`。

### 四、认证锁定、限流、只读白名单与脱敏审计日志

- 新增 `apps/studio/src/server/mcp-security.ts` 并按 `StudioService` 实例通过 `WeakMap` 隔离内存状态：
  - 按可信来源 IP（复用 `extractTrustedClientIp`）在 15 分钟窗口内累计 5 次认证失败即锁定 15 分钟，返回 HTTP `429` 与 `Retry-After`；
  - 滑动窗口限流：默认每令牌/IP 每分钟 `60` 次；重型工具 `psb_build_or_publish`、`psb_preview_and_audit`、`psb_publish_and_deploy` 额外限制每分钟 `10` 次，超限返回 HTTP `429`；
  - `read-only` 令牌采用严格默认拒绝白名单，拦截所有写工具与未知工具（`psb_manage_proposals` 仅允许 `list | inspect | get_policy`），违者返回 HTTP `403`；
  - 追加写入 `<root>/.studio/mcp-audit.jsonl`（权限 `0600`，达 `2 MiB` 自动轮转保留 `.1`），仅记录 `ts`、`tokenId`、`label`、脱敏来源（掩码末段）、`method`、`tool`、`outcome`、`status`、`durationMs`，严格清除明文令牌、Cookie、原始参数与宿主绝对路径。

### 五、远程传输标识校准与 `#/ai` 令牌界面

- 将 `remoteTransport` 由 `'streamable-http'` 校准为 `'http-json-rpc'`（同步 `mcp-config.ts`、`onboarding-routes.ts`、`ui/data/types.ts`、`onboarding-client.ts` 与 `AiHubPage.tsx` 提示文案）。
- 在 `#/ai`「连接令牌」签发区增加权限选择（只读 / 可写）与有效期选项（永不过期 / 7 天 / 30 天 / 90 天），列表中显示作用域与到期状态，四语同步且保持零括号、按钮简洁。

## 影响与权衡

- **向后兼容**：既有无 `scope` / `expiresAt` 的 `.studio/mcp-tokens.json` 记录无需迁移即可继续按 `'read-write'` 永不过期读取与校验；本地测试需要探测 `127.0.0.1` 时显式传入 `{ blockPrivateNetwork: false }`。
- **单进程内存限流边界**：认证失败锁定与滑动窗口计数器保存在单个 Studio 服务进程内存中，重启清零；生产公网部署仍建议配合边缘反代（Nginx/Caddy）限流形成双层纵深防御。
- **冻结规格零变动**：本决策不涉及 `docs/specs/*.md` 或项目锁 `packages/project-io/src/lock.ts` 修改。
