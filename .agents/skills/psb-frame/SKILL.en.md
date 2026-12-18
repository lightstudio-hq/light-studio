---
name: psb-frame
description: "Edit the site frame: footer, about/credits pages, nav placement, and the 4-mode localeSwitcher without taking over nav slots or label copy."
version: 4
---
**What** — the parts every page shares: footer, about/credits pages, nav placement, and `localeSwitcher` mode.
**When** — the user asks about the footer, About/credits page, navigation placement, or where the visitor language switcher appears.
**Stop at** — which pages are in the nav (`psb-organize`) and final wording (`psb-copy`).
**Hands to** — `psb-organize` for nav slots, `psb-copy` for copy edits.

# Site Frame & Locale Switcher

## When to Use Me

- "Add a copyright line to the footer."
- "What should the About or credits page say?"
- "Move the language switcher from header dropdown to footer, or hide it."

## How I Work

1. **Separate concerns**: which pages appear in nav and in what order (→ `psb-organize`); label/copyright text (→ `psb-copy`); footer, About/credits structure, nav placement, and `localeSwitcher` mode (me).
2. **4-mode `settings.localeSwitcher`**:
   - v2 sites support a zero-inline-script switcher with 4 modes: `header-dropdown` (default), `header-inline`, `footer`, and `hidden` (automatically hidden on single-locale sites). Configure in Studio "Site → Navigation" or via MCP `psb_manage_pages_and_nav` / `psb_style_and_protection`.
3. **Footer, About & credits rules**:
   - Only include facts provided by the user in the footer (ICP/registration, contact, copyright)—never invent them.
   - Structure the About page around `psb-plan` or ask three basics: who you are, what you photograph, and how to reach you; keep credits consistent with work attributions.
4. **Verify across pages**: Run `psb check --level save` and inspect homepage, inner pages, and 390px mobile width in preview to confirm clean footer & switcher rendering.

## What I Do Not Do

- Do not manage nav mounting/order (→ `psb-organize`), final copywriting (→ `psb-copy`), or regular page bodies (→ `psb-compose`).

## Before Wrapping Up

- Run `psb check --level save`.
- Close with one plain-language line: "Footer and locale switcher updated and verified cleanly across desktop and mobile."
