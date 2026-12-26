---
title: ADR-0123 将 @psb/ui-kit 图标库升级为 @phosphor-icons/react 并建立全仓图标治理规范
summary: 取代 ADR-0120（D-321），在 packages/ui-kit 引入 MIT 许可的 @phosphor-icons/react@2.1.10（强制按单图标 /dist/ssr/* 子路径导入以兼容 Vite treeshake: false），配套 8 枚 256×256 摄影定制 SVG、六档字重语义规范、偶数尺寸阶梯与跨表面（site-runtime、apps/desktop）统一路径。
status: accepted
date: 2026-12-24
updated: 2026-12-24
deciders:
  - Owner
sources:
  - docs/ARCHITECTURE.md
  - docs/adr/0120-ui-kit-lucide-react-icon-dependency.md
  - docs/architecture/packages.md
  - DESIGN.md
  - THIRD-PARTY-NOTICES.md
---

# ADR-0123：将 `@psb/ui-kit` 图标库升级为 `@phosphor-icons/react` 并建立全仓图标治理规范（D-325）

- 状态：accepted
- 日期：2026-12-24
- 决策编号：D-325
- 取代：[ADR-0120](0120-ui-kit-lucide-react-icon-dependency.md)（`D-321`）

## 背景

全仓图标代码审计、39 张实机全窗口截图审查与 2025–2026 主流图标库横向评测（2026-12-24）发现：

1. `lucide-react` 仅提供单一线性描边变体，缺乏原生的 `fill`（激活态导航/开关）、`light`（大尺寸空状态与导入区减重）及 `duotone`（柔和中性灰层次）变体，难以在暗房低饱和无彩度界面中建立清晰焦点。
2. 即使此前通过 `ADR-0120` 完成依赖收口，业务层仍遗留 11 项高优先级语义错位（如模板库日月反转、隐藏板块未切闭眼、单图编辑器双相机撞标、组照箭头不对称、旋转与重置撞标、发布按钮误用播放三角、公开站灯箱放大未切缩小图标等）、155+ 处 CSS/JSX 尺寸覆盖冲突、一图多义与同义多图分裂，以及多个零图标页面。
3. 导出静态站（`packages/site-runtime`）与桌面启动页（`apps/desktop`）仍保留多套互不兼容的 `16×16` / `24×24` 手写 SVG。

## 决策（`D-325`）

1. **替换纯图标依赖为 `@phosphor-icons/react@2.1.10`（`MIT` 许可，与 `AGPL-3.0-only` 完全兼容）**：
   - 仅在 `packages/ui-kit/package.json` 声明 `@phosphor-icons/react`，继续坚守 `D-007`（不引入全能 UI 组件库）与 `F1`–`F9` 零业务依赖边界。
   - **强制子路径 SSR 导入**：由于 `apps/studio/vite.config.mjs` 为保留 CSS 必须维持 `build.rollupOptions.treeshake: false`（`ADR-0097` / `D-293`），全仓严禁从根入口 `'@phosphor-icons/react'` 导入 barrel；`icons.tsx` 与 `nav-icon.tsx` 须逐图标从 `'@phosphor-icons/react/dist/ssr/<Name>'` 按需导入 `<Name>Icon`，类型从 `'@phosphor-icons/react/dist/lib/types'` 导入。
   - 通过 `eslint.config.mjs` 的 `no-restricted-imports` 硬门禁禁止 `lucide-react` 全仓回潮，并禁止 `icons.tsx` / `nav-icon.tsx` 以外的文件导入 `@phosphor-icons/*`。
2. **85/15 架构：8 枚 `256×256` 摄影定制 SVG**：
   - 在 `packages/ui-kit/src/components/custom-photo-icons.tsx` 维护与 Phosphor 严格同源的 `256×256` 视框、等效 `1.5px@24px` 线宽、支持 `regular` / `light` / `bold` / `fill` / `duotone` 变体的 8 枚领域图标：`ImportPhotoIcon`、`MasonryLayoutIcon`、`JustifiedLayoutIcon`、`EditorialStreamIcon`、`ExifBadgeIcon`、`AspectRatioFrameIcon`、`DarkroomCompareIcon`、`WatermarkFrameIcon`。
3. **多字重与偶数尺寸阶梯**：
   - 常规控件默认 `weight="regular"`（原生 `1.5px@24px`）；侧栏当前页（`NavIcon active`）与选中开关切 `weight="fill"`；`size >= 28` 的空状态/导入区默认切 `weight="light"` 或显式 `weight="duotone"`；`12px` 紧凑角标按需用 `weight="bold"`。
   - 确立偶数尺寸阶梯：`12 / 14 / 16 / 20 / 24 / 36px`（同步写入 `workbench-theme.css` `--psb-icon-*` 令牌），并清理 `prototype-theme.css` 中覆盖 JSX `size` 的冲突规则。
4. **语义收口与退役 `u3-icons.tsx`**：
   - 修复全部 11 项 P0/P1 语义缺陷；拆清 `Camera` / `Aperture`（EXIF）/ `Photo`（占位与单图）/ `Series`（`FilmStrip`）/ `Collection`（`Books`）/ `Folder`（OS 目录）/ `Import`（`UploadSimple`）/ `Publish`（`RocketLaunch`）/ `Play`（仅视频）/ `ZoomIn`（统一放大镜）/ `Trash`（全部删除）/ `Close`（仅关闭）/ `Unlink`（断连线）。
   - 退役 `apps/studio/src/ui/features/library/u3-icons.tsx`，并补齐原型工坊、命令面板、认证/初始化页与空状态图标。
5. **跨表面零依赖统一**：
   - `packages/site-runtime`（暗房灯箱与中性多语言切换器）与 `apps/desktop/src/launcher.{html,js}` 仍严禁引入 `@phosphor-icons/react`，改用与 Phosphor 官方 `regular` / `fill` 路径完全一致的 `viewBox="0 0 256 256"` `fill="currentColor"` 纯内联/DOM SVG，并修复灯箱放大后未切换缩小图标的缺陷。保留 `POLICE_BADGE_SVG`（`ADR-0122`）与 `<BrandMark />` 不变。

## 影响与回滚

- **受影响范围**：`packages/ui-kit`、`apps/studio/src/ui`、`packages/site-runtime/src/{lightbox,neutral-chrome}.ts`、`apps/desktop/src/launcher.{html,js,css}`、`eslint.config.mjs`、`THIRD-PARTY-NOTICES.md`、相关单测与视觉回归基线。
- **兼容性**：保留 `@psb/ui-kit` 既有语义图标组件导出名并兼容可选 `strokeWidth` 参数（废弃无副作用），`exports` 白名单保持 `.` 与 `./package.json` 不变。
- **回滚方式**：全仓图标仍高度收口于 `@psb/ui-kit` 两个文件内，如需回退可通过 Git 还原并重新安装 `lucide-react`。
