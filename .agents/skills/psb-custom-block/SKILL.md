---
name: psb-custom-block
description: "Author and validate project-local custom blocks under blocks/<id>/<version>/ with --psb-* tokens, scoped CSS, and AST-guarded script.mjs. 用户说“帮我写一个自定义板块”“把原型转正”“修改我的私有板块”时用。"
version: 4
---
**What** — create, audit, and maintain site-private custom blocks under `blocks/<blockId>/<version>/`.
**When** — the user wants a custom section, unique layout, or lightweight interaction (such as FAQ accordion, tab toggle, or custom gallery card) not covered by official 597 blocks.
**Stop at** — modifying official style-family assets, duplicating official block names, or introducing unsafe scripts/remote URLs.
**Hands to** — `psb-prototype` to sketch/iterate interactive drafts first, `psb-compose` to place the custom block on a page, `psb-copy` for content edits, `psb-fix` if checks report violations.

# 制作站点私有自定义板块

## 什么时候用我
- 「我想加一个官网没有的折叠问答（FAQ）板块。」
- 「把刚才确认的交互原型正式放到站点 `blocks/` 目录里。」
- 「改一下我站点 `blocks/` 里的那个自定义板块。」
- "Create a custom FAQ accordion block for my site."
- "Promote our interactive prototype into `blocks/`."

## 1. 目录与命名规矩（必读）
1. **存放路径**：所有站点私有板块必须放在站点根目录 `blocks/<板块名>/<版本号>/` 下（随站点一起纳入 Git 历史），例如 `blocks/faq-accordion/1.0.0/`：
   - `block.json`：板块说明清单（必填）
   - `index.html`：HTML 模板片段（必填）
   - `style.css`：局部样式文件（必填）
   - `script.mjs`：可选的轻量交互脚本（选填）
2. **严禁与官方重名**：`<板块名>` 仅允许小写字母、数字、点、下划线与连字符（匹配 `^[a-z0-9][a-z0-9._-]{0,63}$`），**严禁与任何官方随包板块重名**（不区分大小写，否则加载器会明确拒绝加载并报错）。建议带清晰业务前缀，如 `my-faq`、`studio-pricing-v2`。
3. **版本号**：必须是精确的三段式语义化版本（如 `1.0.0`），并与目录名及 `block.json` 的 `version` 字段一致。

## 2. 清单 `block.json` 规范
- `manifestVersion`: `1`，`renderContractVersion`: `3`。
- `id` 与 `version` 必须分别等于目录名与版本目录名。
- `name`: 多语言显示名（至少包含站点源语言，如 `{ "zh-CN": "常见问题折叠" }`）。
- `pageKinds`: 允许放入的页面类型数组，如 `["home", "about", "custom"]`（详情页为 `"detail-preset"`）。
- `inputs`: 声明可供 Studio 检查器绑定的输入槽（支持 `text`、`links`、`works`、`collection`、`assets`、`context`），例如：
  `{ "name": "heading", "type": "text", "required": false, "role": "content", "localizable": true }`
- `fonts`: 必须为空数组 `[]`（自定义板块禁止自带或加载远程字体，一律使用站点 `--psb-*` 字体变量或系统字体）。
- `variants`: 至少声明一个变体，指定 `files.html`、`files.css` 与可选的 `files.script`（均只写相对本版本目录的文件名，如 `"index.html"`、`"style.css"`、`"script.mjs"`）。如果填写了 `bytes`、`sha256` 或清单 `digest`，必须保证与磁盘字节严格一致；省略时由加载器按实际文件自动核验。

## 3. HTML 与标记语法（`index.html`）
- 只写片段本身（不要写 `<!doctype>`、`<html>`、`<head>`、`<body>`）。
- 支持的安全内容标记：
  - 文本槽：`{{text.字段名}}`（自动转义与换行）、`{{paragraphs.字段名}}`（按空行分段为 `<p>`）
  - 单条与多条链接：`{{link.字段名}}`、`{{#links.链接组名}}<a href="{{link.href}}">{{link.label}}</a>{{/links.链接组名}}`
  - 作品/图片列表：`{{#items}}<img src="{{item.image}}" alt="{{item.alt}}" />{{/items}}`（支持 `item.title`、`item.href`、`item.counter`、`item.index`）
  - 详情上下文：`{{text.context.字段名}}`
  - 空槽隐藏：未绑定的可选文本槽会输出为空串，可在 `style.css` 中对对应容器使用 `:empty { display: none; }` 自动隐藏空区块。
- **严禁写入**：`<script>`、`<style>`、`<iframe>`、`<object>`、`<embed>`、`<base>`、`<link>`、`<meta>`、`<form>` 标签；严禁 `on*` 内联事件、`srcdoc`、`srcset`、`action`、`formaction` 属性；严禁外网图片地址（`http://`/`https://`）与危险链接前缀（`javascript:`、`data:` 等）。

## 4. 局部 CSS 规则（`style.css`）
- 构建与预览时会自动通过 AST 语法树把选择器收窄到当前板块实例容器，不会污染页面其他板块或导航/页脚。
- 优先复用站点 `--psb-*` 主题变量（如背景 `bg` / `bg-alt`、文字 `ink` / `muted`、强调 `accent`、分割线 `line`、字体 `font-display` / `font-body`，完整交互稿规范见 `psb-prototype`）。
- **严禁写入**：
  - 任何 `@import` 规则；
  - 任何 `@font-face` 或远程字体地址（请使用 `--psb-*` 字体变量或 `system-ui, sans-serif`）；
  - 任何外网 `url(https://...)` / `url(http://...)` / `data:` 资源（只允许 `#id` 片段引用）；
  - `position: fixed` 或修改全局 `html` / `body` 根字号的规则。

## 5. 轻量脚本安全围栏（可选 `script.mjs`）
> **安全提醒**：站点自定义脚本在访客浏览器中执行，**仅运行自己编写或由你信任的 AI 编写的脚本**；不要从未知来源直接复制不明脚本放进 `blocks/`。

- **体积与编码**：必须是合法 UTF-8 编码的单文件标准 ESM 模块，单文件大小不得超过 32 KB。
- **唯一导出**：必须且仅允许导出 `init({ root, inputs, params, signal, reducedMotion })` 函数（可为 `async`），可返回一个清理函数；请将所有事件监听传给 `{ signal }` 并在减弱动态偏好 `reducedMotion === true` 时保持静态/无动画。
- **先写好完整静态 HTML**：脚本只做渐进增强（如点击展开/收起）；即使未运行脚本或脚本初始化报错，运行时也会自动恢复完整静态内容并显示中性提示，绝不整页白屏。
- **严格禁止（加载与检查期直接拦截，含精确行列号提示）**：
  - 任何外部导入或动态加载：`import ...`、`export ... from`、`import(...)`、`import.meta`、`require(...)`；
  - 任何联网操作：`fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource`、`navigator.sendBeacon`、`Worker`、`BroadcastChannel` 等；
  - 任何动态执行或原型链逃逸：`eval`、`Function`、`setTimeout("...")`、`setInterval("...")`、`.constructor`、`__proto__`；
  - 任何存储读写：`document.cookie`、`localStorage`、`sessionStorage`、`indexedDB`、`caches`；
  - 任何高危 DOM 或跨页操作：`innerHTML`、`outerHTML`、`insertAdjacentHTML`、`document.write`、`document.writeln`、`window.open`、裸 `open()`、`location`、`createElement('script'|'iframe'|...)`、`setAttribute('on...')`；
  - 任何通过 `window['fetch']`、`globalThis['eval']`、解构赋值或动态变量下标访问全局对象绕过检查的写法。

## 6. 改完必须验证与把关
1. 可先调用 MCP `psb_custom_block_studio` 获取带行列号的 CSS/脚本安全审计结果；
2. 跑 `psb check --level save` 检查配置与结构；
3. 跑 `psb check`（含 `source` 级扫描）确认 `blocks/` 下自定义板块名称、HTML、CSS 与 `script.mjs` 全部通过安全校验；
4. 在默认 `tiered` 安全策略下，将新建自定义板块启用至正式页面时会触发提案审核（经 Studio 可视化对比确认后生效）；跑 `psb build --preview` 实测电脑与手机宽度交互和样式隔离效果。
