---
title: ADR-0113 同源交互原型沙盒与自定义板块升格工厂（Wave 2 规划）
summary: 登记 D-314（proposed）：规划 Wave 2 同源交互原型沙盒（.studio/prototypes/）、/api/ai/prototype/* 与 Studio 同源 iframe + 工具栏、以及 psb_promote_prototype 升格工厂（脚本/样式审计 + 多语词条抽取 + 预览截图 + 写入或暂存提案）。
status: proposed
updated: 2026-12-18
sources:
  - docs/ARCHITECTURE.md
---

# ADR-0113：同源交互原型沙盒与自定义板块升格工厂（D-314）

- 状态：proposed（Wave 2 Track 2B 预留）
- 日期：2026-12-18
- 决策编号：D-314
- 范围：`packages/project-io`、`packages/templates`、`packages/skill-cli`、`apps/studio`

## 1. 背景

1. 在摄影师需要超越既有官方风格族板块的交互展示（如自定义视差画廊、交互胶片暗房灯桌、定制时间轴）时，若直接生成完整自定义板块并写入站点，缺少零风险的交互草稿沙盒与摄影师确认环节。
2. 既有 Wave 1 已落地 `psb-prototype` 技能卡规范、`psb_custom_block_studio` 只读列表与脚本/样式静态审计（`validateCustomBlockScript` + `inspectCssScope`），以及 `.studio/ai-proposals/` 安全把关提案箱，尚待 Wave 2 打通独立原型草稿沙盒与自动化升格工厂。

## 2. 规划方案（Wave 2 Track 2B）

1. **原型沙盒持久化与 HTTP 通道（`.studio/prototypes/<id>/`）**：
   - 隔离存储于 `.studio/prototypes/`（被 `.gitignore` 忽略），仅允许严格白名单文件名，防止路径穿越。
   - Studio 新增 `/api/ai/prototype/*`（列表、同源安全头渲染、版本对比与清理），严守 CSP 与 `sandbox="allow-scripts"` 同源安全边界。
2. **升格工厂（`psb_promote_prototype` / `psb prototype promote`）**：
   - 对已确认原型依次执行 `validateCustomBlockScript` 与 `inspectCssScope` 行号级安全审计；
   - 抽取结构化参数 `paramsSchema` 与多语文案槽位，生成自定义板块包结构并生成深/浅双底色预览图；
   - 严格服从 `.studio/ai-policy.json` 安全档位：在 `tiered` / `staging` 档位下默认路由为暂存提案进入「提案箱」等待摄影师预览采纳，在 `auto` 档位下受项目写锁保护落盘提交。
3. **Wave 1 当前边界**：
   - Wave 1 仅在工作台与技能卡体系预留原型能力入口与只读审计工具，本 ADR 保持 `proposed` 状态，待 Wave 2 实现后推进为 `accepted`。
