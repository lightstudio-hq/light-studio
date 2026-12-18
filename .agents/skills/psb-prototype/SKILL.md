---
name: psb-prototype
description: "《交互原型画稿与转正指南》：在 .studio/ai-prototypes/<id>/ 创建同源原型（fragment.html / style.css / script.mjs / data.json），按 --psb-* 令牌与 AST 安全围栏审计修复后，经四步工厂转正为 blocks/<id>/<version>/。用户说“先画个交互原型”“试一个动效/自定义区块草稿”或“把原型转成正式板块”时用。"
version: 5
---
**What** — 《交互原型画稿与转正指南》: safely author, audit, auto-fix, and promote interactive block prototypes from `.studio/ai-prototypes/<id>/fragment.html` into `blocks/<id>/<version>/index.html`.
**When** — the user wants to experiment with a custom interactive section, scroll/gallery interaction, or clone an existing block into the same-origin Prototype Lab before locking it into a formal custom block.
**Stop at** — shipping raw prototypes directly into `dist/`, using `innerHTML`/network/storage/remote fonts, or inventing unimplemented CLI commands.
**Hands to** — `psb-custom-block` when custom manifest tweaking is needed, `psb-compose` to arrange promoted blocks on pages, `psb-fix` if static checks fail.

# 交互原型画稿与转正指南

## 什么时候用我
- 「我想先试一个带交互或动效的自定义板块原型，确认好看再放进站点。」
- 「帮我复制一个已有官方板块到原型实验台，再改一改样式与交互。」
- 「检查我的交互原型是否通过红黄绿灯审计，并转为正式自定义板块。」
- "Sketch an interactive block prototype using site tokens before promoting it."
- "Audit, auto-fix, or promote an interactive prototype into a formal block."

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

## 2. 同源原型工坊、CLI 与 MCP 工具路径
- **沙盒目录约定**：原型隔离存放在 `.studio/ai-prototypes/<protoId>/`，包含 `prototype.json`、`fragment.html`（非 `index.html`）、`style.css`、可选 `script.mjs` 与 `data.json`。
- **CLI 命令**（均返回结构化 JSON 信封）：
  - 创建原型：`psb proto init --id my-proto --title 我的原型 --page-kind home`
  - 从已有板块复制起稿：`psb proto clone-block --from hero-minimal --id my-proto`
  - 红黄绿灯检查与自动修复：`psb proto check --id my-proto --auto-fix`
  - 四步转正工厂（支持 `--dry-run` 预演）：`psb proto promote --id my-proto --block-id my-block --version 1.0.0 --add-to-page home`
- **MCP 工具**：`psb_prototype_init`、`psb_prototype_clone_block`、`psb_prototype_check`（支持 `autoFix: true`）、`psb_prototype_promote`（支持 `dryRun: true`）；`psb_prototype_init` 与 `psb_prototype_check` 附带 `ui://light-studio/prototype-lab` MCP Apps 视图关联。
- **转正后目录**：通过四步工厂转正后的正式自定义板块落盘至 `blocks/<blockId>/<version>/`（`block.json` + `index.html` + `style.css` + 可选 `script.mjs` 与双底色缩略图）。默认 `tiered` / `staging` 安全档位下进入 `.studio/ai-proposals/` 提案箱预览采纳，`auto` 档位下直接取锁落盘并提交。

## 3. 我不干什么
- 不绕过 AST 安全围栏或静态退化原则；不直接修改官方随包板块原稿。
- 不把未通过红黄灯检查的原型强行转正（存在 error 级问题时转正工厂会自动拦截）。
- 不将原图目录 `assets/originals/` 暴露给同源原型预览。

## 4. 收工前
- 运行 `psb proto check --id <protoId>` 确认红黄绿灯报告无 error 级拦截项；如已转正，按安全档位提示用户在工作台「提案箱」或「原型工坊」确认预览。
- 最后一句人话：「交互原型已按 `--psb-*` 令牌与静态退化规范完成审计，无安全违规，可在工作台同源沙盒预览或直接转正。」
