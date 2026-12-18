---
title: ADR-0108 开放多工具 MCP 接入向导、动态活跃站点指针与 #/ai 重构
summary: 登记 D-309：新增用户级活跃站点指针与已知站点存储（--follow-active 与 psb_list_sites / psb_switch_site），扩展 Studio MCP 配置至 11 客户端并增加连通探测与 .mcpb 扩展包，重构 #/ai 为安全把关与四页签接入向导并清理设置页双轨说明
status: accepted
updated: 2026-12-18
sources:
  - docs/ARCHITECTURE.md
---

# ADR-0108：开放多工具 MCP 接入向导、动态活跃站点指针与 `#/ai` 重构

- 状态：accepted
- 日期：2026-12-18
- 决策编号：D-309
- 影响：`packages/project-io`、`packages/skill-cli`、`apps/desktop`、`apps/studio`
- 说明：按 Wave 1 并行线隔离约定，本工作树不直接修改 `docs/ARCHITECTURE.md` 与 `docs/README.md`，索引与总览登记由 Wave 1 汇流阶段统一完成。

## 1. 背景

1. **桌面全局 MCP 配置写死单站点路径导致切换失效**：此前桌面客户端配置生成片段将当前项目的 `--root <绝对路径>` 写死在 Claude Desktop、Cursor 等全局配置中；摄影师切换工作台站点或打开新建站点时，必须重新覆盖配置文件并重启 AI 客户端。
2. **客户端覆盖窄且缺少自检与免配置入口**：此前仅支持 4 个客户端，缺少 Claude Code、Antigravity、VS Code、Trae 等常用工具及纯片段型客户端（Cherry Studio、Chatbox、Jan）的明确区分；同时缺少一条面向普通摄影师的动态自然语言接入指令、一键 `.mcpb` 扩展包及实时连通探针。
3. **`psb link` 与 `psb content` 删除/撤下命令仍残留 v1 版本门**：`commands/link.ts` 与 `commands/content.ts` 中的部分写路径仍在入口处用 `SUPPORTED_SCHEMA_VERSION = 1` 拦截 `schemaVersion = 2` 站点。
4. **`SettingsPage` 与 `#/ai` 存在双轨冲突**：`SettingsPage` 保留了旧版 `AiInstructionsSection` 长文本墙，与 `#/ai` 的连接向导重叠且容易产生过时指引。

## 2. 决策（D-309）

### 一、用户级活跃站点指针与多站点切换（`user-pointer.ts`、`--follow-active`、`psb_list_sites`、`psb_switch_site`）

1. **用户级存储位置**：
   - 新增 `packages/project-io/src/user-pointer.ts`，在跨平台用户数据目录管理 `active-project.json`（`ActiveSitePointer`）与 `known-sites.json`（`KnownSitesStore`），优先级为 `PSB_USER_POINTER_DIR` > `PSB_DESKTOP_USER_DATA` > 平台标准配置目录（Windows `%APPDATA%\light-studio`、macOS `~/Library/Application Support/light-studio`、Linux `$XDG_CONFIG_HOME/light-studio` 或 `~/.config/light-studio`）。
   - 严禁把用户级指针写入任何摄影站点目录或站点 Git 仓库。
2. **桌面启动刷新与包边界隔离**：
   - `apps/desktop/src/services.ts` 在 `startApi()` 与 `startPackagedApi()` 启动会话就绪后，使用纯 Node 原生 `node:fs/promises` / `node:os` / `node:path` 原子刷新 `active-project.json` 与 `known-sites.json`（严格遵守架构分层规则，不引入 `@psb/project-io`）。
3. **MCP 动态追踪与会话内切换**：
   - `psb mcp` 新增 `--follow-active` 标志（`packages/skill-cli/src/args.ts`、`main.ts`、`mcp/server.ts`）。开启后在每次 `initialize`、`tools/call`、`resources/read` 前动态读取 `active-project.json` 解析当前活跃站点（若无效则安全回退到初始 `--root`）。
   - `packages/skill-cli/src/mcp/tools/sites.ts` 保持既有 `psb_site_overview` 与 `psb_run_check` 行为不变，新增只读工具 `psb_list_sites`（`readOnlyHint: true`）与切换工具 `psb_switch_site`（校验 `isProjectRoot`，更新当前 MCP 会话根与 `active-project.json` / `known-sites.json`）。
4. **解除 `link.ts` 与 `content.ts` 过时 v1 门禁**：
   - 参照 `commands/session.ts` 的版本感知口径，解除 `link.ts` 与 `content.ts`（删除与撤下/取回）对 `schemaVersion === 2` 的误拒，允许 v1 与 v2，对 `schemaVersion > 2` 仍以退出码 `6`（`versionError`）拒绝。

### 二、11 客户端配置矩阵、`.mcpb` 扩展包与连通探针

1. **11 客户端配置矩阵（`apps/studio/src/server/mcp-config.ts`）**：
   - 扩展至 `claude-desktop`、`cursor`、`windsurf`、`codex`、`claude-code`、`antigravity`、`vscode`、`trae`（8 个安全白名单路径，`canAutoApply: true`）与 `cherry-studio`、`chatbox`、`jan`（仅提供标准 JSON 片段，`canAutoApply: false`）。
   - 桌面全局配置统一生成 `--follow-active` 启动参数（绝不写死单个站点路径）；命令行入口使用相对工作目录 `psb mcp --root .`。
2. **零临时文件 `.mcpb` 归档与 Windows 安全探针**：
   - 复用 `@psb/skill-cli` 的 `createZip` 在内存中直接构建 `light-studio.mcpb`。
   - 新增 `probeMcpConnection`，在 Windows 上通过受控进程（绝不裸起 `.cmd`）执行真实 `stdio` MCP `initialize` + `tools/list` 握手，返回耗时、服务端信息与工具数量。
3. **Studio AI 接入路由（`apps/studio/src/server/routes-ai/onboarding-routes.ts`）**：
   - `POST /api/mcp/test`：`server` 模式返回 HTTP `403` `desktop-only`；`desktop` 模式执行 `probeMcpConnection`。
   - `GET /api/mcp/bundle`：`server` 模式返回 HTTP `403` `desktop-only`；`desktop` 模式返回 `.mcpb` 压缩包下载。
   - `GET /api/ai/prompt`：按 `?safetyTier=auto|tiered|staging`（缺省读 `.studio/ai-policy.json` 或回退 `'tiered'`）动态生成自然语言接入指令。

### 三、`#/ai` 交互重构与设置页去双轨

1. **接入向导与安全把关（`AiHubPage.tsx`、`onboarding-client.ts`）**：
   - 顶部保留站点摘要与「去页面」入口；主体提供「安全把关」三档卡片（`直接生效` / `分级把关` / `全部暂存`）与「接入向导」四页签（`AI 指令`默认激活、`桌面端`、`命令行`、`扩展包`）。
   - 界面文案零括号、短按钮（<= 8 字）、零长篇说明墙、零硬编码站点路径；底部预留 `data-psb="ai-hub-taste-slot"` 挂载位。
2. **设置页收敛（`SettingsPage.tsx`）**：
   - 移除 `AiInstructionsSection` 旧双轨指令文本墙，替换为「前往 AI 助手」单行跳转卡。

## 3. 权衡与回滚

- **为什么桌面壳不直接依赖 `@psb/project-io`**：遵循仓内依赖分层守卫，保持桌面主进程壳只依赖 Node 标准库，避免跨层循环或打包体积膨胀；两处对 `active-project.json` 与 `known-sites.json` 的 JSON 契约一致。
- **回滚**：移除 `user-pointer.ts`、`onboarding-client.ts`、新增 MCP 工具与 `--follow-active`，还原 `mcp-config.ts`、`onboarding-routes.ts`、`AiHubPage.tsx`、`SettingsPage.tsx` 与 `link.ts`/`content.ts` 即可恢复原状。
