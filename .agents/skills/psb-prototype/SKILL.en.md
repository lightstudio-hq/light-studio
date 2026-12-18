---
name: psb-prototype
description: "Interactive Prototype Sketch & Promote Guide: author prototypes in .studio/ai-prototypes/<id>/fragment.html using --psb-* tokens, system fonts, static fallback, and AST-safe init(), audit/auto-fix them, and promote via the 4-step factory into blocks/<id>/<version>/."
version: 5
---
**What** — Interactive Prototype Sketch & Promote Guide: safely author, audit, auto-fix, and promote interactive block prototypes from `.studio/ai-prototypes/<id>/fragment.html` into `blocks/<id>/<version>/index.html`.
**When** — the user wants to experiment with a custom interactive section, scroll/gallery interaction, or clone an existing block into the same-origin Prototype Lab before locking it into a formal custom block.
**Stop at** — shipping raw prototypes directly into `dist/`, using `innerHTML`/network/storage/remote fonts, or inventing unimplemented CLI commands.
**Hands to** — `psb-custom-block` when custom manifest tweaking is needed, `psb-compose` to arrange promoted blocks on pages, `psb-fix` if static checks fail.

# Interactive Prototype Sketch & Promote Guide

## When to Use Me

- "Let's prototype an interactive block layout first before installing it permanently."
- "Clone an existing block into the Prototype Lab so we can customize its layout and motion."
- "Check my interactive prototype and promote it into a formal custom block."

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

## 2. Same-Origin Prototype Lab, CLI & MCP Workflow

- **Sandbox workspace**: Prototypes live under `.studio/ai-prototypes/<protoId>/` (`prototype.json`, `fragment.html`, `style.css`, optional `script.mjs`, and `data.json`).
- **CLI commands**:
  - Initialize: `psb proto init --id my-proto --title Demo --page-kind home`
  - Clone an existing block: `psb proto clone-block --from hero-minimal --id my-proto`
  - Check & deterministic auto-fix: `psb proto check --id my-proto --auto-fix`
  - 4-step promote factory (supports `--dry-run`): `psb proto promote --id my-proto --block-id my-block --version 1.0.0 --add-to-page home`
- **MCP tools**: `psb_prototype_init`, `psb_prototype_clone_block`, `psb_prototype_check` (with `autoFix`), `psb_prototype_promote` (with `dryRun`). `psb_prototype_init` and `psb_prototype_check` emit `_meta['ui/resourceUri'] = 'ui://light-studio/prototype-lab'`.
- **Promoted output**: Writes `blocks/<blockId>/<version>/` (`block.json`, `index.html`, `style.css`, optional `script.mjs`, dual-tone thumbnails). Under `tiered`/`staging`, stages a `promote-block` proposal in `.studio/ai-proposals/`; under `auto`, acquires the write lock and commits directly.

## 3. What I Do Not Do

- Never bypass the AST script guard or static fallback; never edit official bundled originals.
- Never promote prototypes with `red` (error-level) audit issues.
- Never serve `assets/originals/` inside prototype previews.

## 4. Before Wrapping Up

- Run `psb proto check --id <protoId>` to verify zero error-level issues; once promoted, guide the user to preview in Studio's Prototype Lab or Proposals Drawer.
- Close with one plain-language line: "Interactive prototype is audited with `--psb-*` tokens, static fallback, and AST-safe `init()`—ready to preview in Prototype Lab or promote."
