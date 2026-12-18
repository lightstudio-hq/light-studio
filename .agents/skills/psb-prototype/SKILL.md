---
name: psb-prototype
description: "《交互原型画稿指南》：以站内主题令牌、系统字体、安全插槽、静态退化与 AST 安全 init() 编写并审计交互原型画稿，再交 psb-custom-block 转正。用户说“先画个交互原型”“试一个动效/自定义区块草稿”时用。"
version: 4
---
**What** — 《交互原型画稿指南》: safely design, sketch, and audit interactive block prototypes before promoting them to `blocks/<id>/<version>/`.
**When** — the user wants to experiment with a custom interactive section, scroll/gallery interaction, or bespoke layout before locking it into a formal custom block.
**Stop at** — shipping raw prototypes directly into production `dist/`, using `innerHTML`/network/storage/remote fonts, or inventing unimplemented CLI commands.
**Hands to** — `psb-custom-block` to formalize into `blocks/<id>/<version>/`, `psb-compose` to place on pages, `psb-fix` if static checks fail.

# 交互原型画稿指南

## 什么时候用我
- 「我想先试一个带交互或动效的自定义板块原型，确认好看再放进站点。」
- 「帮我按 Light Studio 的安全与主题规范打一份交互板块草稿。」
- 「为什么我的交互原型脚本被静态安全检查拦下了？」
- "Sketch an interactive block prototype using site tokens before promoting it."
- "Audit my interactive prototype HTML, CSS, and script."

## 1. 六条硬设计规范（与正式自定义板块同源）
1. **消费全站 `--psb-*` 主题令牌，严禁硬编码配色**：
   - 统一使用站点注入的 `--psb-*` 主题变量（含底色 `bg` / `bg-alt`、文字与边框 `ink` / `muted` / `accent` / `accent-ink` / `line`、字体 `font-display` / `font-body` / `font-mono`、圆角 `radius-card` / `radius-btn` / `radius-inner`、字号倍率 `scale-mul` 与缓动 `ease-editorial`，完整键值见 `psb://site/theme-tokens`）。
   - 原型必须同时在暗色（`darkroom` / `cinema`）与亮色（`paper` / `pure`）调色盘下保持可读对比度（>= 4.5:1），严禁写死 `#000` / `#fff` 等字面量或覆盖 `html`/`body` 全局样式，也不使用 `position: fixed`、远程 `@import` 或 `@font-face`。
2. **仅用系统字体**：
   - 字体族只继承站点 `--psb-*` 字体变量（`font-display` / `font-body` / `font-mono`）或系统无衬线/衬线栈（如 `system-ui, sans-serif`）；严禁请求外网字体或内联 `data:` 字体。
3. **声明式内容槽（`{{text.*}}` / `data-slot`）**：
   - 用安全模板占位与语义钩子组织内容：`{{text.字段}}`、`{{paragraphs.字段}}`、`{{link.字段}}`、`{{#links.组名}}...{{/links.组名}}`、`{{#items}}...{{/items}}` 与结构化 `data-slot` 属性；严禁把真实作品 ID 或 `assets/originals/` 路径硬编码进原型。
   - 严禁出现 `<script>`、`<style>`、`<iframe>`、`<form>`、`<link>`、`<meta>`、内联 `on*` 事件或 `javascript:` / `data:` 链接。
4. **静态退化优先（Zero-JS Readable）**：
   - 不运行 JS 时，完整文字与图片仍须按正常流清晰排版、立即可读、不塌陷、不整块隐藏；可用 `:empty { display: none; }` 折叠未绑定可选槽位。
5. **AST 安全交互脚本（`<= 32 KB`）**：
   - 仅允许导出标准 ESM 函数：`export function init({ root, inputs, params, signal, reducedMotion })`（可 `async`，可返回清理函数）。
   - 所有事件监听统一传入 `{ signal }` 防止卸载泄漏；当 `reducedMotion === true` 时必须跳过位移/视差动画并直接呈现在稳态。
   - **严禁**：`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `document.write`、`fetch` / `XMLHttpRequest` / `WebSocket` / `EventSource`、`localStorage` / `sessionStorage` / `document.cookie` / `indexedDB`、`eval` / `Function` / 字符串定时器、`import ...` / `import()` / `require()`、访问 `window`/`globalThis`/`document` 动态下标或 `.constructor` / `__proto__`。请用 `document.createElement`（安全标签）+ `textContent` + `classList` / `dataset` / CSS 过渡实现交互。
6. **严禁对照片加滤镜或强裁切**：保留原色，不遮挡照片主体。

## 2. 工具与转正路径
- 可用 MCP `psb_custom_block_studio` 对当前自定义板块/原型源码执行静态安全与 CSS 作用域审计（获取精确行列号报错）；后续原型沙箱与一键转正将统一接入工作台原型通道。
- **注意**：当前 CLI 命令面没有单独的原型子命令，切勿在终端或文档里编造未实现的命令行指令；正式落盘遵循 `psb-custom-block` 放到 `blocks/<板块名>/<版本号>/`，再用 `psb check --level source` 与 `psb build --preview` 在桌面与手机宽度实测。

## 3. 我不干什么
- 不绕过 AST 安全围栏或静态退化原则；不直接修改官方随包板块原稿。
- 不把未经过检的原型直接视为已准入正式页面（默认 `tiered` 模式下，启用自定义板块会生成提案待确认）。

## 4. 收工前
- 确认 HTML/CSS/脚本均满足 `--psb-*` 令牌、静态退化、`reducedMotion` 与安全围栏清单；若已转存到 `blocks/`，跑 `psb check --level source` 与 `psb build --preview`。
- 最后一句人话：「交互原型画稿已按 `--psb-*` 令牌与静态退化规范就绪，安全检查无违规，可继续预览或交 `psb-custom-block` 正式落盘。」
