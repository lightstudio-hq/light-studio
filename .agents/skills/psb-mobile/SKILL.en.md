---
name: psb-mobile
description: "Check the site at phone widths (375/390px) and fix mobile layout issues using declared responsive variants and surface options without altering desktop design."
version: 4
---
**What** — everything that breaks on a phone viewport (375px / 390px).
**When** — the user saw the site on a phone and something overflows, clips, or cannot be tapped.
**Stop at** — altering the desktop design (`psb-home` / `psb-compose`) or injecting global CSS overrides.
**Hands to** — `psb-publish` after the fix, `psb-copy` for shorter wording, `psb-audit` for full acceptance.

# Fix Mobile View

## When to Use Me

- "It looks broken or overflows horizontally on my phone."
- "I can't tap this button or language switcher on mobile."
- "The heading is too big on mobile and pushes off-screen."

## How I Work

1. **Inspect in real preview**: Switch preview to mobile widths and walk at least `375px` and `390px` screen by screen.
2. **Track 5 issue classes**: horizontal overflow, untappable/tiny hit targets, obscured elements, oversized text, and unclosable overlays/lightboxes.
3. **v2 compliant fixes**:
   - Adjust only via declared block responsive variants, parameters, `surface` (`spacing`/`width`), or `localeSwitcher` mode; if an official block lacks a needed capability, report honestly or hand off to `psb-prototype` / `psb-custom-block`—never edit bundled originals or inject global CSS overrides. Keep v1 read-only compatible.
   - If long titles break mobile wrapping, hand shortening to `psb-copy`.
4. **Re-test**: Re-verify homepage, regular pages, and a work detail page at `375px`/`390px`; at most 3 iterations on the same issue.

## What I Do Not Do

- Do not alter desktop design (→ `psb-home` / `psb-compose`), rewrite copy (→ `psb-copy`), or publish/deploy (→ `psb-publish` / `psb-deploy`).

## Before Wrapping Up

- Run `psb check --level save` and re-inspect homepage + one detail page (including lightbox & locale switcher) on mobile.
- Close with one plain-language line: "No horizontal overflow at 375px or 390px; buttons and lightbox are easy to tap on mobile."
