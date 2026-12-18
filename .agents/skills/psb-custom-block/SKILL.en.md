---
name: psb-custom-block
description: "Author and validate project-local custom blocks under blocks/<id>/<version>/ with --psb-* tokens, scoped CSS, and AST-guarded script.mjs."
version: 4
---
**What** — create, audit, and maintain site-private custom blocks under `blocks/<blockId>/<version>/`.
**When** — the user wants a custom section, unique layout, or lightweight interaction (such as FAQ accordion, tab toggle, or custom gallery card) not covered by the 597 official blocks.
**Stop at** — modifying official style-family assets, duplicating official block names, or introducing unsafe scripts/remote URLs.
**Hands to** — `psb-prototype` to sketch/iterate interactive drafts first, `psb-compose` to place the custom block on a page, `psb-copy` for content edits, `psb-fix` if checks report violations.

# Author Site-Private Custom Blocks

## When to Use Me

- "Create a custom FAQ accordion block for my site."
- "Promote our confirmed interactive prototype into `blocks/`."
- "Edit the custom block inside my site's `blocks/` directory."

## 1. Directory & Naming Rules (Required)

1. **Storage path**: All site-private blocks must reside under `<site-root>/blocks/<block-id>/<version>/` (tracked in site Git history), e.g. `blocks/faq-accordion/1.0.0/`:
   - `block.json`: block manifest (required)
   - `index.html`: HTML fragment template (required)
   - `style.css`: scoped CSS stylesheet (required)
   - `script.mjs`: optional lightweight enhancement script (optional)
2. **Never collide with official block names**: `<block-id>` allows lowercase ASCII letters, digits, dots, underscores, and hyphens (`^[a-z0-9][a-z0-9._-]{0,63}$`) and **must never match any official bundled block ID** (case-insensitive; otherwise the loader rejects it). Use a clear site prefix such as `my-faq` or `studio-pricing-v2`.
3. **Version**: Must be an exact 3-part semver string (e.g. `1.0.0`) matching both the folder name and `block.json`'s `version` field.

## 2. `block.json` Manifest Rules

- `manifestVersion`: `1`, `renderContractVersion`: `3`.
- `id` and `version` must match the block directory name and version directory name respectively.
- `name`: localized display name (at least covering the site `sourceLocale`, e.g. `{ "en": "FAQ Accordion" }`).
- `pageKinds`: allowed page kinds, e.g. `["home", "about", "custom"]` (`"detail-preset"` for work detail pages).
- `inputs`: declare binding slots exposed in the Studio inspector (`text`, `links`, `works`, `collection`, `assets`, `context`), e.g.:
  `{ "name": "heading", "type": "text", "required": false, "role": "content", "localizable": true }`
- `fonts`: must be an empty array `[]` (custom blocks cannot bundle or fetch remote fonts; use `--psb-font-*` tokens or system font stacks).
- `variants`: declare at least one variant pointing to `files.html`, `files.css`, and optional `files.script` (relative filenames within the version directory, e.g. `"index.html"`, `"style.css"`, `"script.mjs"`). If `bytes`, `sha256`, or manifest `digest` are specified, they must match disk bytes exactly; if omitted, the loader verifies actual files automatically.

## 3. HTML & Marker Syntax (`index.html`)

- Write an HTML fragment only (no `<!doctype>`, `<html>`, `<head>`, or `<body>`).
- Supported safe content markers:
  - Text slots: `{{text.fieldName}}` (auto-escaped with newline handling) and `{{paragraphs.fieldName}}` (blank-line split into `<p>`).
  - Single & repeated links: `{{link.fieldName}}`, `{{#links.groupName}}<a href="{{link.href}}">{{link.label}}</a>{{/links.groupName}}`.
  - Work/image items: `{{#items}}<img src="{{item.image}}" alt="{{item.alt}}" />{{/items}}` (supports `item.title`, `item.href`, `item.counter`, `item.index`).
  - Detail context: `{{text.context.fieldName}}`.
  - Empty-slot collapse: unbound optional text slots render as empty strings; use `:empty { display: none; }` in `style.css` to collapse empty containers cleanly.
- **Strictly forbidden**: `<script>`, `<style>`, `<iframe>`, `<object>`, `<embed>`, `<base>`, `<link>`, `<meta>`, `<form>`; inline `on*` event attributes; `srcdoc`, `srcset`, `action`, `formaction`; external image URLs (`http://`/`https://`); dangerous URL schemes (`javascript:`, `data:`, etc.).

## 4. Scoped CSS Rules (`style.css`)

- During build and preview, selectors are automatically AST-scoped to the current block instance container so they cannot leak into other blocks, navigation, or footer.
- Consume site theme tokens (`--psb-bg`, `--psb-bg-alt`, `--psb-ink`, `--psb-muted`, `--psb-accent`, `--psb-line`, `--psb-font-body`, `--psb-font-display`, etc.; see `psb-prototype` for full interactive sketch guidelines).
- **Strictly forbidden**:
  - Any `@import` rules;
  - Any `@font-face` or remote font URLs (use `--psb-font-*` or `system-ui, sans-serif`);
  - Any external `url(https://...)` / `url(http://...)` / `data:` references (fragment `#id` references only);
  - `position: fixed` or rules mutating global `html` / `body` root font sizing.

## 5. Lightweight Script Safety Guard (Optional `script.mjs`)

> **Security notice**: Custom block scripts execute in visitor browsers. **Only run scripts written by yourself or an AI you trust**; never copy untrusted scripts from unknown sources into `blocks/`.

- **Size & encoding**: Valid UTF-8 single-file standard ESM module, at most 32 KB.
- **Single export**: Must export only `init({ root, inputs, params, signal, reducedMotion })` (optionally `async`), returning an optional cleanup function; attach all listeners with `{ signal }` and respect `reducedMotion === true` by staying static.
- **Complete static HTML first**: Scripts are progressive enhancement only (e.g. click expand/collapse); if scripts are skipped or throw, the runtime restores the full static SSR content with a neutral notice—never a blank page.
- **Strictly blocked (rejected with line/column diagnostics at load and check time)**:
  - External imports or dynamic loading: `import ...`, `export ... from`, `import(...)`, `import.meta`, `require(...)`;
  - Networking APIs: `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `navigator.sendBeacon`, `Worker`, `BroadcastChannel`, etc.;
  - Dynamic execution or prototype escapes: `eval`, `Function`, `setTimeout("...")`, `setInterval("...")`, `.constructor`, `__proto__`;
  - Storage APIs: `document.cookie`, `localStorage`, `sessionStorage`, `indexedDB`, `caches`;
  - Dangerous DOM / cross-page APIs: `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `document.writeln`, `window.open`, bare `open()`, `location`, `createElement('script'|'iframe'|...)`, `setAttribute('on...')`;
  - Computed/aliased bypasses such as `window['fetch']`, `globalThis['eval']`, destructuring aliases, or dynamic bracket access on globals.

## 6. Required Verification & Safety Gate

1. Use MCP `psb_custom_block_studio` first to audit CSS scoping and `script.mjs` with exact line/column diagnostics.
2. Run `psb check --level save` to verify config and structure.
3. Run `psb check` (includes `source`-level scanning) to confirm every custom block's name, HTML, CSS, and `script.mjs` under `blocks/` passes security validation.
4. Under default `tiered` policy, enabling a custom block on a page stages a proposal for visual diff approval in Studio; run `psb build --preview` and test interaction and CSS isolation at desktop and mobile widths.
