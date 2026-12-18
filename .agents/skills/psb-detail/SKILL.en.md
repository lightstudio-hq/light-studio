---
name: psb-detail
description: "Configure work detail pages, fullscreen lightbox, dual-format AVIF+WebP viewing, and automatic EXIF plus manual camera parameter display."
version: 4
---
**What** — how a single photo or series looks when opened, including detail preset blocks, lightbox, and EXIF/parameter display.
**When** — opened photos are too small, missing prev/next navigation, missing camera settings, or needing fullscreen lightbox behavior.
**Stop at** — list pages, normal pages, watermarking (`psb-protect`), or fabricating missing EXIF values.
**Hands to** — `psb-copy` for work copy, `psb-custom-block` for custom detail layouts, `psb-protect` for EXIF frames/watermarks.

# Work Detail Page & Camera EXIF

## When to Use Me

- "The photo opens too small, or I want fullscreen lightbox viewing."
- "There's no next/previous navigation when viewing a series."
- "Show camera settings (camera / lens / focal length / aperture / shutter / ISO)."

## How I Work

1. **Inspect a real sample first**: Run `psb content show` or MCP `psb_list_pages_and_collections` to inspect the `detail-preset` page and sample work's `exif`, `params`, `locationName`, `rotation`, and `focalPoint`.
2. **Use automatic EXIF + manual parameters honestly**:
   - On import or EXIF rescan (Studio import, `psb_import_and_rescan`), the system automatically extracts `Asset.exif` (capturedAt, camera, lens, focalLength, aperture, shutter, ISO) across standard images, HEIC, and 8 camera RAW formats (DNG/CR2/CR3/NEF/ARW/RAF/ORF/RW2) and folds empty fields cleanly without dangling separators.
   - **Privacy red line**: GPS latitude/longitude is strictly stripped and never displayed; when showing place names, use author-entered `locationName` only (hand text edits to `psb-copy`).
   - For film scans or exports without EXIF (`readOk: false`), report the gap honestly and guide the user to add manual `params` (`source: "manual"`, e.g. film stock) in Studio—never fabricate settings.
3. **Detail blocks & lightbox behavior**:
   - For v2, configure declared block parameters and bindings on `detail-preset` (`clickAction: "lightbox" | "work-detail" | "link" | "none"`, or site-wide `settings.defaultLightbox`); builds automatically serve dual-format `AVIF + WebP` responsive images and soft `ambientColors` gradients.
   - For bespoke detail layouts, hand off to `psb-custom-block` using `context` input bindings; never edit official bundled originals. Keep v1 read-only compatible.
4. **Verify**: Run `psb check --level save`, then open both a single-photo work and a multi-photo series (testing prev/next and lightbox) in preview.

## What I Do Not Do

- Never fabricate unrecorded camera/film parameters; never read or expose GPS coordinates.
- Do not manage list/regular pages (→ `psb-compose`), copywriting (→ `psb-copy`), or watermark/EXIF-frame rendering (→ `psb-protect`).

## Before Wrapping Up

- Open both a single work and a series in preview to confirm crisp high-res images, working prev/next/lightbox controls, and clean parameter formatting.
- Close with one plain-language line: "Work detail and lightbox are set up; auto-extracted EXIF displays cleanly (and missing film-scan fields are flagged for manual entry)."
