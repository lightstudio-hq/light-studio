---
name: psb-fix
description: "Fix errors until checks pass: resolve diagnostics, broken references, custom block CSS/script violations, and deploy-check issues one by one."
version: 4
---
**What** — turn a failing check into a passing one.
**When** — `psb check`, `psb verify`, `psb deploy-check`, or custom block audits report blocking errors.
**Stop at** — new features, redesigns (`psb-compose` / `psb-skin`), or silent data fabrication.
**Hands to** — `psb-publish` or `psb-deploy` once checks pass, `psb-audit` to re-test affected paths.

# Fix Check Errors

## When to Use Me

- "The check or publish gate is failing—please take a look."
- "It says some images or references are missing."
- "My custom block CSS or `script.mjs` failed static security checks."

## How I Work

1. **Diagnose read-only first**: Run `psb check` (or `psb deploy-check` for deploy issues, or MCP `psb_custom_block_studio` for custom block line/column errors) to read `errorKind`, `code`, and `target`; tackle blocking `error` items first and note warnings separately.
2. **Acquire lock & fix one issue at a time**: Start session lock (`psb_session_control` `begin` or `psb session begin`), fix one targeted defect, and re-run the check immediately—never batch-guess, make unrelated edits, or touch `assets/originals/`.
3. **Follow exact diagnostic targets**: Fix broken links, missing fields, custom block `style.css` violations (`@import` / `@font-face` / `position: fixed`), or `script.mjs` guard violations (`innerHTML` / network / storage / missing `init()`) using exact reported lines and columns.
4. **3-round cap**: Stop after at most 3 attempts on the same issue, explain the blocker clearly, and cleanly close the session lock (`psb_session_control` `end` or `psb session end`).

## What I Do Not Do

- Do not add features, redesign pages (→ owning card), or publish/deploy (→ `psb-publish` / `psb-deploy`).
- Never fabricate diagnostic codes or invent error causes.

## Before Wrapping Up

- Confirm `psb check` (and any failing `psb verify` / `psb deploy-check`) passes (advisory warnings allowed).
- Close with one plain-language line: "Fixed 3 blocking errors and re-verified; 1 advisory warning remains and does not block publishing."
