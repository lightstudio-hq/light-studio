---
title: ADR-0120 在 @psb/ui-kit 引入纯图标库 lucide-react 并统一语义图标导出边界
summary: 授权在 packages/ui-kit 引入零业务依赖的纯 SVG 图标库 lucide-react（ISC 许可）并对外封装语义化图标组件，统一工作台 24x24 网格与描边粗细，替换 201 处手写 SVG 与 Unicode 替代符号，明确不违背 D-007（不引入全能 UI 组件库）。
status: superseded
date: 2026-12-21
updated: 2026-12-24
deciders:
  - Owner
sources:
  - docs/ARCHITECTURE.md
  - docs/architecture/packages.md
  - docs/dev/toolchain.md
  - THIRD-PARTY-NOTICES.md
---

# ADR-0120：在 `@psb/ui-kit` 引入纯图标库 `lucide-react` 并统一语义图标导出边界（D-321）

- 状态：superseded（已由 [ADR-0123](0123-ui-kit-phosphor-icons-and-icon-governance.md) / `D-325` 取代）
- 日期：2026-12-21
- 决策编号：D-321

## 背景

全仓一致性审计发现，Web Studio 工作台目前没有统一图标来源，存在以下 4 类严重视觉与维护问题（对应 `I-H01`～`I-H03`、`I-M01`～`I-M03`）：

1. **大量重复手写 SVG 导致同义异标**：全站分散着 201 处内联 `<svg>` 与 97 个局部图标函数，撤销/恢复、侧栏折叠、复制、返回、导入箭头等常见操作在多处各画各的，甚至出现「导入照片」箭头方向相反（向下进托盘 vs 向上出托盘）、「发布」与「预览」共用眼睛图标等高危语义冲突。
2. **线条与画板体系分裂**：现存内联 SVG 混用了 12 种 `strokeWidth`（`1`～`2`）、4 种 `viewBox`（`16`/`20`/`24`/`32`）以及实心/线性混排，即便在同一 `u3-icons.tsx` 文件内也不统一。
3. **几何 Unicode 符号冒充图标**：生产代码中混用了大量 `✕`、`×`、`✓`、`▶`、`⌂`、`○`、`★`、`☆`、`⌄` 等文字字符作为界面操作图标，跨操作系统字体渲染偏移、粗细不一致。
4. **一标多义**：五角星（4 义）、盾牌（5 义）、四角星芒（2 义）、地球仪（3 义）、`>_`（2 义）被复用于完全无关的业务概念。

根据 `AGENTS.md` §3 第 4 条（`D-007`）与 `docs/dev/toolchain.md` 依赖准入原则，新增第三方依赖必须先开 ADR 登记范围、许可合规与包边界。

## 决策（`D-321`）

1. **在 `packages/ui-kit` 准入纯图标依赖 `lucide-react`**：
   - 仅在 `packages/ui-kit/package.json` 声明 `lucide-react` 依赖（ESM tree-shakable、MIT/ISC 友好许可——`lucide-react` 为 `ISC` 许可，与本项目 `AGPL-3.0-only` 完全兼容）。
   - **不违背 `D-007`**：`lucide-react` 是纯粹的矢量 SVG 图标集，不含任何交互行为组件、全局样式表或主题框架；工作台交互基元继续坚守 `@base-ui/react` + `@tanstack/react-table` + 自研外观令牌体系。
2. **统一封装与包边界约束（遵守 `F1`–`F9`）**：
   - `packages/ui-kit` 保持零业务依赖边界（仅依赖 `@psb/ui-tokens`、`@base-ui/react`、`@tanstack/react-table`、`lucide-react` 与 `react` peer），不在 `packages/ui-kit` 引入任何领域/业务包。
   - `apps/studio` 原则上**不直接散落导入裸 `lucide-react` 图标名**，而是统一消费 `@psb/ui-kit` 导出的语义图标组件与标准属性约定（统一 `24×24` 网格、默认 `strokeWidth: 1.5` 或 `1.75`、圆角端点 `round`、`aria-hidden="true"` 配合按钮 `aria-label` 或可见文字）。
   - 品牌专属双画幅叠透圆日标志 `<BrandMark />` 独立封装并严格保持与 `favicon.svg` / `logo.png` 一致，不使用通用图标库替代。
   - 纯键盘快捷键字符（如 `⌘K`、`Ctrl+K`、`Esc`）保留文本呈现，不强转图标。
3. **开源合规与打包范围**：
   - 安装依赖落盘时（返修第 4 批）同步更新 `THIRD-PARTY-NOTICES.md` 增列 `lucide-react`（版本、`ISC` 许可、用途与上游仓库）。
   - 导出给摄影师的纯静态站产物（`apps/site-runtime` / `dist/<locale>/`）**不引入 `lucide-react`**，零额外前端体积。

## 备选方案与否决理由

- **备选方案 A：在 `packages/ui-kit` 全部纯手写维护 60+ 枚内联 SVG 路径**。
  - **否决理由**：人工绘制与长期维护数十枚光学对齐、等笔重、跨尺寸一致的图标成本高，后续新增功能时极易再次退化为各自复制粘贴内联 `<svg>`，难以根治画风分裂。
- **备选方案 B：直接在 `apps/studio` 安装并散落导入 `lucide-react`**。
  - **否决理由**：缺乏集中语义映射层，容易再次出现不同页面为同一动作挑选不同图标（如 `Upload` vs `Download`、`Copy` vs `Clipboard`）或传入不同 `strokeWidth` 的问题。经由 `@psb/ui-kit` 统一封装语义名与默认笔重，既享受按需打包体积，又能从根源锁死一标一义。
- **代价与权衡**：`@psb/ui-kit` 新增 1 个外部纯图标依赖，打包产物按实际引用图标 tree-shake（增量极小，约数 KB gzip）；需在第 4 批集中替换全站旧内联 SVG 与文字符号并刷新相关视觉测试基线。

## 契约影响与回滚

- **受影响文件（第 4 批落地时实施）**：
  - `packages/ui-kit/package.json`、`packages/ui-kit/src/icons/`、`packages/ui-kit/src/index.ts`、`pnpm-lock.yaml`；
  - `apps/studio/src/ui/` 下内联 SVG 与文字符号调用点、`u3-icons.tsx`、`StudioApp.tsx`、`AuthGate.tsx`、`ServerOnboardingGate.tsx`；
  - `THIRD-PARTY-NOTICES.md`、`docs/dev/toolchain.md`（若记录前端图标依赖时同步）。
- **边界与兼容性**：不影响 `packages/core-schema`、`packages/site-runtime`、`packages/skill-cli` 或任何用户站点产物；`@psb/ui-kit` 既有组件导出保持向后兼容。
- **回滚方式**：由于业务界面通过 `@psb/ui-kit` 的语义图标层间接消费，若未来需替换图标库或改用静态 SVG 精灵，只需替换 `packages/ui-kit` 内部实现并立新 ADR 取代本文件，无需修改业务页面调用点。
