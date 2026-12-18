---
title: Wave 2 AI 协作拓展合流与实机打包收口手记（feat/w2-closeout）
summary: 记录 Wave 2-0 至 Track 2A/2B/2C 合流联调、真实 VisualCaptureProvider 缩略图接线、全仓门禁、Windows 打包真机实测、仓外拆包复核、四张实机渲染截图抽查与文档收口。
status: living
updated: 2026-12-18
sources:
  - ../ARCHITECTURE.md
  - ../ROADMAP.md
  - ../adr/0108-open-mcp-onboarding-probe-and-pointer.md
  - ../adr/0110-contact-sheet-culling-and-visual-audit.md
  - ../adr/0113-same-origin-prototype-sandbox-and-promote-factory.md
---

# Wave 2 AI 协作拓展合流与实机打包收口手记（`feat/w2-closeout`）

- 工作树路径：`D:\projects\code\phoptography-site-builder\worktrees\w2-closeout`
- 分支：`feat/w2-closeout`（基于 `feat/w2-0-contracts` 按 `2A -> 2B -> 2C` 顺序汇流，继承 Wave 1 `main` @ `77636c06`）
- 边界声明：`main` 分支（`77636c06`）、保留工作树（`a-black-gold-showcase-v2`、`swiss-soft-minimal-studio`）与 Wave 1 既有工作树均未修改或清理，未向 `main` 合并或推送，待用户拍板后执行合并收口。

## 1. Wave 2 各阶段交付与合流接线

1. **Wave 2-0（`feat/w2-0-contracts` @ `97311d67`）**：
   - 锁定 `VisualCaptureProvider` 双轨接口（`packages/skill-cli/src/visual-audit/types.ts`）、`.studio/ai-prototypes/` 扁平白名单防逃逸存储（`packages/project-io/src/ai-prototypes.ts`）、`serverMode` 根路径锁死与 `redactHostPath`、`buildThemeTokensSnapshot` 导出与桌面端预览令牌过滤规则。
2. **Track 2A（`feat/w2a-visual-capture` @ `aced1472`）**：
   - 交付 Electron 离屏截图环回服务 `apps/desktop/src/offscreen-capture.ts` 与 `desktop-capture.json` 指针生命周期、`resolveVisualCaptureProvider` 双轨探测（`packages/skill-cli/src/visual-audit/capture.ts`）、`evaluateVisualAudit` 与 `buildThumbViewportSpec` 纯内存 DOM/像素审计（`packages/skill-cli/src/visual-audit/metrics.ts`）以及 `psb_preview_and_audit`（MCP 工具）。
3. **Track 2B（`feat/w2b-prototype-factory` @ `2c38e7d5`）**：
   - 交付原型工坊与四步转正工厂（`packages/skill-cli/src/prototype/factory.ts`、`psb proto {init|check|promote|clone-block}`、4 个原型 MCP 工具 + `ui://light-studio/prototype-lab` 资源、Studio `#/prototypes` 原型工坊与严格 CSP 同源 iframe、`psb-prototype` v4 双语指南）。
4. **Track 2C（`feat/w2c-remote-deploy` @ `431b1b37`）**：
   - 交付 `McpTokenManager` 独立令牌（`0600` 权限 `.studio/mcp-tokens.json`）、无 Cookie 复用的 `POST /api/mcp` 远程 Bearer 端点、自托管模式 `#/ai` 三页签零路径泄露界面（`AI 指令` / `远程接口` / `连接令牌`）、集中 `serverMode` 守卫与 `psb_publish_and_deploy`（`plan` / `publish` / `export`）。
5. **Wave 2-Closeout（`feat/w2-closeout`）**：
   - 在 `packages/skill-cli/src/deps.ts`（`systemDeps`）与 `packages/skill-cli/src/prototype/factory.ts` 注入真实 `resolveVisualCaptureProvider`（打通 `1200x800` / `390x844` 双视口视觉自审与 `640px` 深/浅双底色缩略图 `thumb-dark.webp` / `thumb-light.webp` 生成），并在 `packages/skill-cli/src/index.ts` 导出 `resolveVisualCaptureProvider`、`evaluateVisualAudit` 与 `buildThumbViewportSpec`。
   - 修复 `renderPrototypeThumbnailHtml` 默认示例图在 `390px` 移动端视口下的宽度约束（于 `${options.css}` 前补充 `img { max-width: 100%; height: auto; }`），并将 `psb-prototype` 双语指南还原为 `version: 4` 后重新生成清单。
   - 推进 [ADR-0113](../adr/0113-same-origin-prototype-sandbox-and-promote-factory.md)（`D-314`）为 `accepted`，核对 `ADR-0108`～`ADR-0114` 全部定稿。

## 2. 已实测门禁与真机证据

1. **全仓基础门禁（`pnpm check`）**：
   - 退出码 `0`：`skills:check`（19 份一致）、`commands:check`（19 份 / 96 条示例）、`typecheck`、`deps:check`（1062 模块 2508 边，0 违规）、`lint`（0 error & 23 既有警告）、`format:check` 全通过。
   - `vitest run`：`352 passed | 2 skipped (354)` 测试文件、`4351 passed | 71 skipped (4422)` 用例。
2. **文档门禁（`pnpm docs:check` 与 `pnpm docs:bilingual:check`）**：
   - 刷新索引并校验全绿（0 违规，中英文档与规格成对完整）。
3. **Windows 桌面打包与自动化测试（`pnpm package` & `pnpm test:desktop`）**：
   - `pnpm package` 退出码 `0`，产出 `apps/desktop/release/0.0.0-f90b2c0/`（`LightStudio-0.0.0-x64.exe`、`LightStudio-0.0.0-x64-portable.exe`、`win-unpacked/LightStudio.exe`）。
   - `pnpm test:desktop` 退出码 `0`，`14 passed | 2 skipped`（`desktop-new-site.installed.spec.ts` 2 条按未设 `PSB_INSTALLED_CANDIDATE` 条件跳过；`desktop-shell.spec.ts` 8/8 同步为 10 项导航含 `#/prototypes`）。
4. **仓库外 `win-unpacked` 实机复核**：
   - 独立进程运行仓库外 `LightStudio.exe` + `psb.cmd proto check`，验证 `desktop-electron` 离屏截图（`821ms`，`verdict: green`，`1200x800` `11776 B` / `390x844` `10408 B`，`overflow: 0`）。
   - 在桌面界面 `#/prototypes` 验证 `file.changed` SSE 同屏热刷新（`878ms` 零整页重载）与「转为正式 → 提案箱采纳」落盘 `blocks/desktop-live-demo/1.0.0/`（含 `thumb-dark.webp` `9688 B`、`thumb-light.webp` `10380 B`）。
5. **真实渲染截图抽查**：
   - 截图留档于仓外目录 `D:\projects\code\phoptography-site-builder\_local\wave2-verify-shots\`：
     - `prototype-lab.png`（原型工坊 `#/prototypes`）
     - `server-mode-ai-guide.png`（自托管服务器模式 `#/ai`「AI 指令」）
     - `server-mode-ai-remote.png`（自托管服务器模式 `#/ai`「远程接口」）
     - `server-mode-ai-tokens.png`（自托管服务器模式 `#/ai`「连接令牌」）
   - 人工抽查确认：零括号、操作按钮均 `<= 8` 字、无大段说明墙、自托管远程模式零宿主硬盘绝对路径泄露。
