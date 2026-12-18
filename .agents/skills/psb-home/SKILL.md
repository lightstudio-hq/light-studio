---
name: psb-home
description: "Curate the homepage: opening image, featured works, compositions, and block order on v2 sites. 用户说“首页太乱”“换张开场图”“首页放这几张”时用：只改首页。"
version: 4
---
**What** — what a first-time visitor sees on the homepage.
**When** — the homepage is messy, needs a new opener, or needs a different selection.
**Stop at** — other pages (`psb-compose`), detail views (`psb-detail`), theme/palette (`psb-skin`), final wording (`psb-copy`).
**Hands to** — `psb-copy` for words, `psb-skin` for theme/style-swap, `psb-curate` if cover photos need picking first.

# 首页

## 什么时候用我
- 「首页太乱，重新排一下。」
- 「开场图换这张，或者把焦点调到人物眼睛上。」
- 「首页只放这三组代表作。」
- "The homepage is too busy—rearrange it."
- "Use this photo as the opener."

## 我怎么干
1. **先读首页现状与焦点**：用 `psb content show` 或 MCP `psb_list_pages_and_collections`、`psb://studio/selection` 查看首页配置、候选作品与品味偏好（`.studio/TASTE.md`）。
2. **先对齐第一眼意图**：开场想放一张大作还是一组系列？访客第一眼该记住什么？若横竖构图有裁切需要，先配合 `psb-curate` 设置构图焦点 `focalPoint`。
3. **给出结构方案再落盘**：给一套节奏清晰的首页板块顺序，每块一句话说清；用户点头再改。
4. **v2 首页编排规范**：
   - 使用当前风格族的官方板块或组合配方（可先用 MCP `psb_discover_blocks` / `psb_inspect_block` 按真实站点照片预览），通过声明参数、输入槽、`surface`（`tone`/`spacing`/`width`/`seam`）与 `clickAction`（如全屏灯箱或进入详情）绑定开场作品；不修改官方随包板块源码或全局 CSS。
   - 默认 `tiered` 安全策略下，整页重排首页会暂存为对比提案（`.studio/ai-proposals/`），经人在 Studio 对比「采纳」后落盘。v1 项目维持只读兼容。
5. **保存与实测**：等待真实构建完成，再在预览核对桌面与手机尺寸；CLI 统一走 `psb check` 与 `psb build`。

## 我不干什么
- 不管其他页（→ `psb-compose`）、详情页（→ `psb-detail`）、全站主题与换风格（→ `psb-skin`）、最终文字（→ `psb-copy`）。
- 到这儿停；再往下是 `psb-copy` 的活，交给它。

## 收工前
- 跑 `psb check --level save`。
- 最后一句人话：「首页现在一进来是开场图，往下是三组精选作品，桌面与手机预览均已确认。」
