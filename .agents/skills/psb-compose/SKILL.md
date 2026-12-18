---
name: psb-compose
description: "Arrange approved blocks, surface rhythm, and portable compositions on regular v2 pages. 用户说“关于页重新排”“这页放哪些块”“安装组合配方”时用：只排普通页，首页和详情页不归我。"
version: 4
---
**What** — decide a regular page's blocks, bindings, `surface` rhythm, and order.
**When** — the user says a normal page is messy or asks what blocks/compositions it should contain.
**Stop at** — the homepage (`psb-home`), the work detail page (`psb-detail`), and theme/style swaps (`psb-skin`).
**Hands to** — `psb-home`, `psb-detail`, `psb-copy` for words, `psb-prototype` / `psb-custom-block` for bespoke sections.

# 排页面

## 什么时候用我
- 「关于页太乱，重新排一下。」
- 「这个专题页放哪些板块、用什么组合配方合适？」
- 「列表页要不要加一个联系区块或调整板块留白与底色？」
- "Rearrange the About page."
- "What blocks or compositions should this page have?"

## 我怎么干
1. **先查版本与焦点**：跑 `psb content show` 或读取 `psb://site/overview`、`psb://studio/selection` 查看项目版本与页面结构；v1 项目维持只读兼容，在 Studio「板块与风格」查看显式升级计划，不静默迁移。
2. **四层检索选块（MCP 优先按需钻取）**：
   - 先给至少两套顺序方案，每套一句说清“先看什么、再看什么”；用户已有想法就照他的。
   - 在 v2 页面可使用 MCP `psb_discover_blocks` / `psb_inspect_block`（支持真实站点照片预览）或 Studio 板块库与官方组合配方（`compositions`），只选当前风格族与 `pageKind` 兼容的官方板块或已过检的 `blocks/` 私有板块。
3. **组合、表层与绑定规矩**：
   - 组合安装后成为独立实例，可各自调序、替换变体（保留 `instanceId`）、配置 `surface`（`tone`/`spacing`/`width`/`seam`）与 `clickAction`，删除可撤销。
   - 参数严格按板块 schema；缺图或失效引用定位到对应绑定槽；保存用户组合时绑定转为输入槽，不复制实体 ID 或原图路径。文字交 `psb-copy`。
4. **安全把关与校验**：
   - 默认 `tiered` 策略下，整页板块替换或大规模重排会暂存为可视化对比提案（`.studio/ai-proposals/`），经用户在 Studio 审阅并「采纳」后正式落盘。
   - 绝对不把旧版 `psb link set` 的页面模块写法用于 v2 页面（v2 只持久化 `layout`）；CLI 校验与构建统一用 `psb check` 与 `psb build`。

## 我不干什么
- 不管首页（→ `psb-home`）、详情页（→ `psb-detail`）、文字编写（→ `psb-copy`）、全站主题换风格（→ `psb-skin`）。
- 到这儿停；再往下是 `psb-copy` 的活，交给它。

## 收工前
- 跑 `psb check --level save`（有新增或自定义板块再加 `psb check --level source`），保存/采纳后等待真实构建完成再看预览。
- 最后一句人话：「页面已排好（高影响重排已生成对比提案待确认），从上到下是：介绍、作品与联系方式。」
