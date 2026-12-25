---
name: psb-curate
description: "Pick, rate, flag, rotate, set focal points, group, order, and choose covers using contact sheets and culling metadata without altering originals. 用户照片太多挑不出来、看片标星、旋正、设构图焦点、分组排序起名时用。"
version: 4
---
**What** — curate photos: contact-sheet review, ratings/pick flags, lossless rotation, focal points, grouping, ordering, and covers.
**When** — too many photos, needing culling, grouping, sequence, rotation/focal-point tweaks, or covers.
**Stop at** — creating works or collections (`psb-new`), writing copy (`psb-copy`), or modifying `assets/originals/`.
**Hands to** — `psb-new` (create works/collections), `psb-copy` (text), `psb-compose` / `psb-home` (layout).

# 看片、选片与编排

## 什么时候用我
- 「旅拍 200 张，帮我挑 30 张做一组。」
- 「帮我用看片表看看哪些废片可弃、哪几张标精选。」
- 「这张竖图横放封面把人物眼睛切掉了，帮我调一下焦点或顺时针转 90°。」
- 「这几组照片怎么分、按什么节奏排、哪张当封面？」
- "Pick 30 out of 200 photos and mark picks/ratings."
- "Rotate this scan 90° and set the focal point for the cover."

## 我怎么干
1. **看片与筛选**：
   - CLI 下可用 `psb content list` 查看现有作品、合集与页面（素材 ID 请查 `content/assets.json`）；MCP 场景下优先调用 `psb_query_library` 生成带 `#01`–`#16` 编号的看片联系表（基于 `assets/public/` 派生图，绝不读原片），按横/竖/方比例、星级（`0–5`）、旗标（`picked` / `rejected` / `unflagged`）筛选；若需导入新目录或重扫 EXIF，用 `psb_import_and_rescan`（严禁写 `assets/originals/` 既有原件）。
2. **三看挑片与打标**：
   - 重复的留一张、相似的选最好、不成组的单放；Studio 灯箱支持 `1–5`/`0` 标星与 `P`/`X`/`U` 标旗，MCP 可通过 `psb_curate_media` 批量更新 `rating`、`pickFlag`、顺时针无损 `rotation`（`0 | 90 | 180 | 270`）与归一化构图焦点 `focalPoint`（`0..1`），并自动刷新 `ambientColors`。
   - **红线**：`assets/originals/` 原始字节 100% 只读，旋转与焦点只写元数据与派生图。
3. **分组与节奏排序**：
   - 一个主题/一次拍摄/一个地点一组（建议每组 12–20 张，用户另有偏好听用户的）；先问用户第一眼想让人看到哪张，再围绕它排节奏，选定最能代表这组的封面。
   - 起名短、一眼认出（建议 8 字内，不编拍摄地点或参数）。
4. **交付清单或更新打标**：选片建议清单在对话里给（文件名 / 编号 / 组别 / 顺序 / 封面）；涉及打标/旋转/焦点落盘需在会话锁内并跑保存级检查。

## 我不干什么
- 不新建组照或合集实体（→ `psb-new`）、不写正文长句（→ `psb-copy`）、不排页面板块（→ `psb-compose`）。
- 绝不动或覆盖 `assets/originals/` 原片，不做破坏性修图。

## 收工前
- 若更新了星级、旗标、旋转或焦点，跑 `psb check --level save`；若只出选片方案，明确标出推荐顺序与封面编号。
- 最后一句人话：「挑了 32 张分成 3 组，已标好精选与封面，旋转和构图焦点只在派生图生效、原片未动。」
