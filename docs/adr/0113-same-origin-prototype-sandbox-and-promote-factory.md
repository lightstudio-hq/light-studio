---
title: ADR-0113 同源交互原型沙盒与自定义板块升格工厂
summary: 登记 D-314（accepted）：确立 Wave 2 同源交互原型沙盒（.studio/ai-prototypes/<protoId>/fragment.html）、/api/ai/prototypes/* 与 Studio 同源 iframe + 工具栏、以及 psb_prototype_promote / psb proto promote 四步转正工厂（四维审计 + block.json 契约抽取 + 640px 双底色缩略图 + 按安全档位暂存提案或写锁落盘）。
status: accepted
updated: 2026-12-18
sources:
  - docs/ARCHITECTURE.md
---

# ADR-0113：同源交互原型沙盒与自定义板块升格工厂（D-314）

- 状态：accepted（Wave 2 收官定稿，2026-12-18）
- 日期：2026-12-18
- 决策编号：D-314
- 范围：`packages/project-io`、`packages/templates`、`packages/skill-cli`、`apps/studio`

## 1. 背景

1. 在摄影师需要超越既有官方风格族板块的交互展示（如自定义视差画廊、交互胶片暗房灯桌、定制时间轴）时，若直接生成完整自定义板块并写入站点，缺少零风险的交互草稿沙盒与摄影师确认环节。
2. 既有 Wave 1 已落地 `psb-prototype` 技能卡规范、`psb_custom_block_studio` 只读列表与脚本/样式静态审计（`validateCustomBlockScript` + `inspectCssScope`），以及 `.studio/ai-proposals/` 安全把关提案箱，尚待 Wave 2 打通独立原型草稿沙盒与自动化升格工厂。

## 2. 规划方案（Wave 2 Track 2B）

1. **原型沙盒持久化与 HTTP 通道（`.studio/ai-prototypes/<protoId>/`）**：
   - 隔离存储于 `.studio/ai-prototypes/<protoId>/`（被 `.gitignore` 忽略，内含 `prototype.json`、`fragment.html`、`style.css`、可选 `script.mjs` 与 `data.json`），仅允许严格白名单文件名，防止路径穿越。
   - Studio 新增 `/api/ai/prototypes/*`（列表、详情、初始化、保存、红黄绿灯检查、自动修复、转正、加入首页、同源安全头 `preview` 渲染、外链 `runner.mjs` / `assets/public/` 照片读取与删除），严守 `default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'` 与零内联脚本 CSP 边界。
2. **四步转正工厂（`psb_prototype_promote` / `psb proto promote`）**：
   - Step 1：对原型执行 HTML / CSS / `script.mjs`（`validateCustomBlockScript` + `inspectCssScope`）及可选视觉审计；
   - Step 2：抽取结构化参数 `paramsSchema` 与 `inputs` 词条，生成正式自定义板块 `blocks/<blockId>/<version>/`（`block.json` + `index.html` + `style.css` + 可选 `script.mjs`）；
   - Step 3：通过双轨 `VisualCaptureProvider`（桌面 Electron 离屏 / 本机无头 Chromium）生成 `640px` 深/浅双底色缩略图（`thumb-dark.webp` / `thumb-light.webp`）；
   - Step 4：严格服从 `.studio/ai-policy.json` 安全档位：在 `tiered` / `staging` 档位下默认生成 `promote-block` 暂存提案进入「提案箱」等待摄影师预览采纳（仅采纳落盘时原型状态流转为 `promoted`），在 `auto` 档位下受项目写锁保护落盘提交。
   - MCP Apps 关联：`psb_prototype_init` / `psb_prototype_check` 返回 `_meta['ui/resourceUri'] = 'ui://light-studio/prototype-lab'`。
3. **收官状态**：
   - Track 2B 实现同源原型工坊、CLI 与 MCP 工具及四步转正工厂，Wave 2-Closeout 完成真实 `VisualCaptureProvider` 双视口检查与双底色缩略图联调；本 ADR 已于 Wave 2 收官定稿为 `accepted`。
