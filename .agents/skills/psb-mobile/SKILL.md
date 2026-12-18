---
name: psb-mobile
description: "Inspect and fix mobile-viewport issues using declared responsive variants, surface width/spacing, and 390px safe chrome without altering desktop design. 用户说“手机上不对”“按钮点不到”“字太大”“横向溢出”时用。"
version: 4
---
**What** — everything that breaks on a phone viewport (375px / 390px).
**When** — the user saw the site on a phone and something overflows, clips, or cannot be tapped.
**Stop at** — altering the desktop design (`psb-home` / `psb-compose`) or injecting global CSS overrides.
**Hands to** — `psb-publish` after the fix, `psb-copy` for shorter wording, `psb-audit` for full acceptance.

# 手机版适配

## 什么时候用我
- 「手机上打开左右能拖出白边，或者字太大撑破屏幕。」
- 「手机上导航、语言切换器或按钮点不到/被遮挡。」
- 「灯箱在手机上关闭按钮太小或切图不顺。」
- "It looks broken or overflows horizontally on my phone."
- "I can't tap this button on mobile."

## 我怎么干
1. **在真实预览实测**：切到手机尺寸，至少检查 `375px` 与 `390px` 两种宽度，逐屏走一遍。
2. **记录五类问题**：横向溢出、按钮点不到（点击热区过小）、元素被遮挡、字号过大、弹层/灯箱关不掉。
3. **v2 合法修复路径**：
   - 只通过板块声明的响应式变体、实例参数、`surface`（`spacing`/`width`）或调整 `localeSwitcher` 模式修复；若某官方板块未声明对应能力，如实告知或交 `psb-prototype` / `psb-custom-block` 定制私有块，绝不修改官方随包原稿或写全局 CSS 覆盖。v1 项目维持只读兼容。
   - 若标题在手机上过长换行难看，交 `psb-copy` 收短文字。
4. **改完复测**：回到 `375px` / `390px` 复看首页、普通页与详情页；同一处最多修 3 轮。

## 我不干什么
- 不改桌面端布局（→ `psb-home` / `psb-compose`）、不代写文案（→ `psb-copy`）、不直接发布上线（→ `psb-publish` / `psb-deploy`）。

## 收工前
- 跑 `psb check --level save`，并在手机宽度重测首页 + 一个详情页（含灯箱开关与语言切换）。
- 最后一句人话：「手机上 375px 与 390px 均无横向溢出，按钮和灯箱都能顺手点到。」
