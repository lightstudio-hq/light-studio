---
name: psb-frame
description: "Edit the site frame: footer, about/credits pages, nav placement, and the 4-mode localeSwitcher. 用户说“页脚加一句”“关于页写什么”“导航放哪”“切语言按钮放页眉还是页脚”时用。"
version: 4
---
**What** — the parts every page shares: footer, about/credits pages, nav placement, and `localeSwitcher` mode.
**When** — the user asks about the footer, About/credits page, navigation placement, or where the visitor language switcher appears.
**Stop at** — which pages are in the nav (`psb-organize`) and final wording (`psb-copy`).
**Hands to** — `psb-organize` for nav slots, `psb-copy` for copy edits.

# 框架与多语言切换器

## 什么时候用我
- 「页脚加一句版权或联系邮箱。」
- 「关于页、署名页该放哪些内容？」
- 「多语言站点的语言切换器想放到页脚，或改成页眉下拉/隐藏。」
- "Add a copyright line to the footer." / "Where should the language switcher sit?"

## 我怎么干
1. **分清职责**：导航里有哪些页与顺序（→ `psb-organize`）；导航标签与版权文案（→ `psb-copy`）；页脚、关于/署名页结构、导航形态与语言切换器模式（我）。
2. **四态语言切换器（`settings.localeSwitcher`）**：
   - v2 站点支持四态外置零内联脚本切换器：`header-dropdown`（默认，页眉地球下拉菜单）、`header-inline`（页眉平铺胶囊）、`footer`（页脚平铺胶囊）或 `hidden`（隐藏）；单语言站点自动隐藏。可通过 Studio「站点 → 导航」或 MCP `psb_manage_pages_and_nav` / `psb_style_and_protection` 切换。
3. **页脚与关于/署名页规则**：
   - 页脚只放用户提供的信息（备案号、联系方式、版权句）；绝不编造。
   - 关于页按 `psb-plan` 栏目或围绕「你是谁、拍什么、怎么联系」组织；署名页与作品署名保持一致。
4. **改后跨页预览**：跑 `psb check --level save` 并在预览里抽查首页、普通页与手机宽度（390px 下语言切换器不溢出）。

## 我不干什么
- 不管导航挂载与顺序（→ `psb-organize`）、不编撰正文（→ `psb-copy`）、不管普通页主体板块（→ `psb-compose`）。

## 收工前
- 跑 `psb check --level save`。
- 最后一句人话：「页脚与语言切换器已配好，多页与手机宽度显示一致。」
