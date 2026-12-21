---
name: psb-site
description: "Ground rules for every PSB site task: conflict-guard locking, three safety tiers, routing across 18 task cards, and v2 site invariants."
version: 4
---
**What** — the one page every task reads first.
**When** — before any change to this site project.
**Stop at** — anything this page does not authorize.
**Hands to** — the skill named by the routing table (§4).

# Site Ground Rules

## 1. Three Things on Entry

1. Read this page first, then read one task card; do not touch any file until both are read.
2. Until the user says "start editing", only discuss and propose options—change zero files; the user decides how long to discuss.
3. Acquire the conflict-guard lock before editing: prefer MCP `psb_session_control` (`action: "begin"`) or CLI `psb session begin` (Studio automatically enters read-only lock mode and blocks manual writes); once edits pass checks, run `psb_session_control` (`action: "end"`) or `psb session end` to verify, commit, and release `.lock`.

## 2. Red Lines (Non-Negotiable)

- Never run concurrent writes: inspect lock status before any write; if occupied by another session or unrecovered process, stop immediately—never run `force-unlock` on your own (crashed sessions are recovered by the user in Studio via "Restore Clean State" or explicit `psb session force-unlock --ack-i-checked`).
- Never modify, overwrite, or delete any bytes under `assets/originals/`; watermarks, EXIF frames, rotation, and focal points apply only to derived images and metadata.
- Never fabricate facts: keep photographer, location, camera settings, and dates factual; ask if unknown. Never read or output EXIF GPS coordinates, and never write plaintext third-party hosting API keys, plaintext access tokens, or plaintext passwords into site files, `.studio/`, or chat (in self-hosted server mode, `.studio/auth.json`, `sessions.json`, and `mcp-tokens.json` are strictly system-managed `0600` hashed stores).
- Never memorize or duplicate parameter tables, schema tables, diagnostic codes, or exit codes; run `psb --help` when needed.
- For v2 official content, prefer approved bundled blocks from the active style family (`swiss-editorial` / `soft-minimal`); for exploratory interactive layouts start with `psb-prototype`, and place finalized private blocks under `blocks/<block-id>/<version>/` (`psb-custom-block`). Never collide with official block names or modify bundled originals. Keep v1 projects read-only compatible; never silently upgrade them.
- Always confirm before deleting, and check whether any page references the target first; one invocation equals one intent and one commit.
- Never edit frozen spec files in place; rules emit `{ code, severity, params, target }` only.

## 3. Three Safety Tiers & Advice Boundary

- `.studio/ai-policy.json` (configurable in Studio `#/ai`) governs how AI writes take effect:
  1. **Direct (`auto`)**: valid writes apply and commit immediately after checks pass.
  2. **Tiered (`tiered`, default)**: focused single-entity copy updates, curation metadata, minor parameter tweaks, and local `build` apply directly, and offline ZIP `export` writes directly to `exports/`; high-impact changes (full page recompose, batch >= 5 entities, cross-family `style-swap`, deletions, enabling custom blocks, formal `publish`) stage as proposals in `.studio/ai-proposals/` for visual diff review (`Apply` / `Discard`).
  3. **Staging (`staging`)**: all write intents (including `build` and `publish`) stage as proposals for human review before touching formal files; offline ZIP `export` is refused for AI (`human-approval-required`, requiring manual export in Studio or changing the safety tier).
- Outside the red lines above, everything in a task card means "default approach"; a single sentence from the user overrides it. Each task card defines at most 2 hard rules.

## 4. Routing Table (18 Task Cards)

- Don't know where to start / target audience / section structure → `psb-plan`
- Too many photos / culling & ratings / grouping / ordering / rotation & focal point / naming → `psb-curate`
- Initialize site / create single work or series / create collection → `psb-new`
- Move position / reorder / reparent / mount in nav / delete to trash → `psb-organize`
- Which blocks go on a normal page / install or save compositions / page looks cluttered → `psb-compose`
- Edit titles / body copy / captions / manual location / multilingual copy / nav labels → `psb-copy`
- Homepage opener / featured works on homepage / homepage block order → `psb-home`
- Opening a photo / lightbox / prev-next navigation / camera EXIF & parameters → `psb-detail`
- Looks broken on mobile / text too large / buttons untappable → `psb-mobile`
- Theme palette & fonts / progressive `style-swap` / block style exploration → `psb-skin`
- Draft interactive prototype sketches (tokens, static fallback, safe `script.mjs`) → `psb-prototype`
- Author or maintain site-private custom blocks (`blocks/<id>/<version>/`) → `psb-custom-block`
- Watermarks / EXIF gallery frame / anti-theft / authorship proof → `psb-protect`
- Nav placement / 4-mode locale switcher / footer / about & credits pages → `psb-frame`
- Audit my site / verify edits / exported-site acceptance / post-launch spot check → `psb-audit`
- Check reported errors / publishing blocked / custom block validation failed → `psb-fix`
- Local verification and formal build to `dist/<locale>/` → `psb-publish`
- Deploy-ready ZIP export / guided public deploy, updates & rollback / live troubleshooting, probe & secret-free ledger → `psb-deploy`

## 5. Four Cross-Cutting Rules

- **Start**: Check `.studio/TASTE.md` (taste profile) and `.studio/ai-focus.json` (Studio focus), then acquire `.lock` via `psb_session_control` (`begin`) or `psb session begin` and record `sessionId`; never run concurrent sessions.
- **Wrap up**: Run `psb check --level save` (or appropriate check level, warnings allowed), then call `psb_session_control` (`end`) or `psb session end` to validate, commit, and release `.lock`; never leave an unclosed session lock behind.
- **Check**: `psb check` (and `psb deploy-check`) are read-only, acquire no lock, and write zero bytes; if checks fail, hand off to `psb-fix`.
- **Multi-site & context**: With MCP, use `psb_list_sites` / `psb_switch_site` to confirm the target project, and read `psb://site/overview` and `psb://studio/selection` before editing.

## 6. v2 Site & Block Baseline

- Inspect the real `schemaVersion` first; v2 pages persist `layout` (`blocks[]`, `chrome`, `surface`) only—never mix back legacy `modules`, and never use legacy `psb link set --page --modules` on v2 pages.
- Official bundled style families (`swiss-editorial` and `soft-minimal`, 597 blocks) and `compositions` support 3-tier `style-swap` (`theme-only`, `remap-blocks`, `rebuild-starter` with atomic snapshot restore).
- Built-in v2 capabilities include non-destructive C2 media protection (watermark, EXIF frame, anti-theft), D1–D2 auto-EXIF extraction (GPS stripped), lossless 90° rotation, normalized `focalPoint`, `ambientColors`, dual-format `AVIF + WebP`, fullscreen lightbox, and 4-mode `localeSwitcher`.
- Site-private extensions follow `psb-prototype` (sketch spec) and `psb-custom-block` (`blocks/<id>/<version>/` validation).

## 7. Reading Output

- CLI `stdout` emits exactly one JSON object: inspect `value` on success, `errorKind` on failure, and run `psb --help` for exit codes; keep human-readable explanations in chat, never mixed into `stdout`.

## 8. Fallback

- Ambiguous between two cards: follow "Plan → Skeleton → Pages → Appearance → Wrap-up → Deploy" and pick the earliest stage.
- Ambiguous across everything: run read-only `psb content list` / `psb content show` and ask the user to choose between two options; if the user names a card, follow the user.
