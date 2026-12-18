---
name: psb-prototype
description: "Interactive Prototype Sketch Guide: author and audit interactive block prototypes using --psb-* tokens, system fonts, {{text.*}}/data-slot markers, static degradation, and AST-safe init() before promoting via psb-custom-block."
version: 4
---
**What** — Interactive Prototype Sketch Guide: safely design, sketch, and audit interactive block prototypes before promoting them to `blocks/<id>/<version>/`.
**When** — the user wants to experiment with a custom interactive section, scroll/gallery interaction, or bespoke layout before locking it into a formal custom block.
**Stop at** — shipping raw prototypes directly into production `dist/`, using `innerHTML`/network/storage/remote fonts, or inventing unimplemented CLI commands.
**Hands to** — `psb-custom-block` to formalize into `blocks/<id>/<version>/`, `psb-compose` to place on pages, `psb-fix` if static checks fail.

# Interactive Prototype Sketch Guide

## When to Use Me

- "Let's prototype an interactive block layout first before installing it permanently."
- "Draft an interactive showcase following Light Studio's theme tokens and security guard."
- "Why did the static guard reject my interactive prototype script or CSS?"

## 1. Six Hard Design Rules (Aligned with Custom Block Guard)

1. **Consume `--psb-*` theme tokens; never hardcode colors**:
   - Use site-injected tokens: `--psb-bg`, `--psb-bg-alt`, `--psb-ink`, `--psb-muted`, `--psb-accent`, `--psb-accent-ink`, `--psb-line`, `--psb-font-display`, `--psb-font-body`, `--psb-font-mono`, `--psb-radius-card`, `--psb-radius-btn`, `--psb-radius-inner`, `--psb-scale-mul`, and `--psb-ease-editorial`.
   - Keep contrast >= 4.5:1 across both dark (`darkroom`, `cinema`) and light (`paper`, `pure`) palettes; never hardcode literal colors, mutate global `html`/`body`, use `position: fixed`, or add remote `@import` / `@font-face`.
2. **System fonts only**:
   - Inherit `var(--psb-font-display)`, `var(--psb-font-body)`, `var(--psb-font-mono)`, or system stacks (`system-ui, sans-serif`); never fetch remote fonts or inline `data:` fonts.
3. **Declarative content slots (`{{text.*}}` / `data-slot`)**:
   - Bind content with safe markers (`{{text.field}}`, `{{paragraphs.field}}`, `{{link.field}}`, `{{#links.group}}...{{/links.group}}`, `{{#items}}...{{/items}}`) and semantic `data-slot` hooks; never hardcode real entity IDs or `assets/originals/` paths.
   - Strictly forbid `<script>`, `<style>`, `<iframe>`, `<form>`, `<link>`, `<meta>`, inline `on*` handlers, and `javascript:` / `data:` URLs.
4. **Static degradation first (Zero-JS readable)**:
   - Without JS running, all text and images must still lay out cleanly and remain readable without collapsed heights or hidden content; collapse unbound optional containers with `:empty { display: none; }`.
5. **AST-safe enhancement script (`<= 32 KB`)**:
   - Export only `export function init({ root, inputs, params, signal, reducedMotion })` (optionally `async`, optionally returning a cleanup function).
   - Pass `{ signal }` to every event listener and jump straight to the settled state when `reducedMotion === true`.
   - **Strictly forbidden**: `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`; `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`; `localStorage`, `sessionStorage`, `document.cookie`, `indexedDB`; `eval`, `Function`, string timers; `import`, `import()`, `require()`; dynamic global/prototype escapes. Build DOM updates strictly via safe `createElement` + `textContent` + `classList` / `dataset` / CSS transitions.
6. **Keep photos unaltered**: Never apply CSS filters, blend modes, or color overlays over photographs.

## 2. Tooling & Promotion Path

- Use MCP `psb_custom_block_studio` to audit prototype/custom block HTML, CSS scope, and `script.mjs` with exact line/column diagnostics; dedicated Studio prototype sandbox and one-click promote channels integrate smoothly from this same contract.
- **Note**: There is no standalone CLI subcommand for prototypes in `args.ts`—never invent unimplemented `psb` commands. When ready to formalize, hand off to `psb-custom-block` under `blocks/<id>/<version>/`, then run `psb check --level source` and `psb build --preview`.

## 3. What I Do Not Do

- Never bypass the AST script guard or static fallback; never edit official bundled originals.
- Never treat an unaudited prototype as production-ready (enabling a custom block under default `tiered` policy stages a proposal for review).

## 4. Before Wrapping Up

- Confirm HTML/CSS/script satisfy `--psb-*` tokens, static fallback, `reducedMotion`, and AST guard rules; if placed under `blocks/`, verify with `psb check --level source` and `psb build --preview`.
- Close with one plain-language line: "Interactive prototype sketch is ready with `--psb-*` tokens, static fallback, and AST-safe `init()`—ready to preview or promote via `psb-custom-block`."
