---
name: psb-protect
description: "Configure built-in non-destructive watermarks, EXIF gallery frames, and anti-theft protection while keeping assets/originals/ strictly read-only."
version: 4
---
**What** — built-in non-destructive image protection (watermark, EXIF frame, anti-theft) and authorship proof.
**When** — photos need watermarks, EXIF gallery frames, right-click/drag protection, or copyright/authorship guidance.
**Stop at** — editing `assets/originals/`, fabricating invisible forensic watermarking, or server-side hotlink configs.
**Hands to** — `psb-copy` for copyright copy, `psb-frame` for footer/about notices, `psb-publish` / `psb-deploy` after updates.

# Photo Protection & Watermarking

## When to Use Me

- "Add a corner text or PNG logo watermark to my photos."
- "Add a camera EXIF frame below my gallery photos."
- "Block right-click or drag-saving on my portfolio images."
- "Someone copied my photos—how do I protect and prove authorship?"

## How I Work

1. **Inspect current settings first**: Check `psb://site/overview` or `project.json` to confirm project version and protection settings (`psb content list` lists works, collections, and pages only—check `content/assets.json` for asset IDs); v2 sites support the built-in `settings.mediaProtection` suite (all toggles default off).
2. **Three built-in non-destructive protections (`assets/originals/` remains 100% read-only)**:
   - **Visible watermark (`watermark`)**: text watermark or transparent PNG logo with 5 corner/center positions, opacity, scale, and safe margin.
   - **Camera EXIF gallery frame (`exifFrame`)**: paper-white or darkroom-ink bottom strip with configurable scale and camera/lens/exposure/year/title/author checkboxes; **strictly excludes GPS coordinates**.
   - **Visitor anti-theft (`antiTheft`)**: emits external `script-src 'self'` compliant `.css`/`.mjs` (zero inline scripts) only when enabled, blocking context-menu and drag on showcase images with an optional notice without breaking navigation or lightbox controls.
3. **Execution & rendering order**:
   - Settings persist in `project.json` under `settings.mediaProtection` (editable in Studio Settings "Image Protection & Watermark" with live preview, or via MCP `psb_style_and_protection`).
   - Rendering runs strictly on derived `assets/public/<sha256>/` and `dist/` outputs in the order: lossless `rotation` first → corner watermark → downward EXIF frame extension, automatically invalidating caches via `.psb-digest` sidecars without touching `assets/originals/`.
4. **State boundaries honestly**:
   - Built-in protection covers visible watermarks, EXIF frames, and browser right-click/drag deterrence; it does **not** embed invisible forensic watermarks or configure CDN hotlink rules.
   - Authorship evidence still relies on keeping local camera RAW/negatives, `assets/originals/`, and site Git commit history (hand copyright copy to `psb-copy` / `psb-frame`).

## What I Do Not Do

- Never modify, overwrite, or re-encode original files in `assets/originals/`.
- Never invent invisible forensic watermark commands or server hotlink rules; never place GPS coordinates into EXIF frames or pages.
- Never fabricate copyright statements or dates (→ `psb-copy`).

## Before Wrapping Up

- Confirm `psb check` passes and visually verify derived protected images in Studio preview or `psb build --preview` (including rotated images, watermark placement, and legible EXIF frames).
- Close with one plain-language line: "Image protection updated on derived images only (originals untouched); watermarks and frames look clean in preview."
