---
name: psb-copy
description: "Write or edit site copy across works, pages, collections, nav labels, manual locationName, and multilingual fields while matching TASTE.md voice. 用户说“标题改短”“写介绍”“补图注与地点名”“翻译多语言文案”时用。"
version: 4
---
**What** — every word that appears on the site, across all configured locales.
**When** — the user wants a title, intro, caption, alt text, `locationName`, collection name, nav label, or multilingual copy updated.
**Stop at** — structure (`psb-organize`), block composition (`psb-compose`), theme/style (`psb-skin`), or inventing facts/GPS locations.
**Hands to** — `psb-home`/`psb-compose` when words need a new block, `psb-frame` for footer/nav placement.

# 写文案与多语言文字

## 什么时候用我
- 「标题太长了，改短点。」
- 「帮我给这组照片写段介绍、补图注和组照场景备注（`sceneNote`）。」
- 「给照片填上拍摄地点名，或者补齐英文/繁体/日文文案。」
- "Shorten this title." / "Write an intro and captions." / "Translate copy into English."

## 我怎么干
1. **读品味与现状**：先看 `.studio/TASTE.md`（若存在，参考其语气偏好如克制/叙事/极简）及目标文件或 `psb://site/overview`，确认站点配置了哪些语言（`locales`）。
2. **只改文字字段，守住四级图注顺序**：
   - 支持更新作品/页面/合集/导航的多语言文案，以及 `locationName`（手工地点名）、组照 `sceneNote`、`titleOverride`/`textOverride` 与 `alt`。
   - MCP 场景下优先用 `psb_update_copy_and_i18n`；只改文字字段，其余结构与布局字段一概不动。
3. **事实与隐私红线**：
   - 不编事实：拍摄者、地点、参数、日期照实，不知道就问。
   - **严禁**从 EXIF GPS 坐标反查或泄露经纬度；地点名只写作者明确告知的 `locationName`。
4. **改完复检**：跑 `psb check --level save`（只读、不取锁），把改动过的句子念给用户听。

## 我不干什么
- 不动结构（→ `psb-new` / `psb-organize`）、不排板块（→ `psb-compose`）、不改配色（→ `psb-skin`）。
- 导航放哪些页归 `psb-organize`，导航位置与语言切换器形态归 `psb-frame`；我只改字。

## 收工前
- 跑一遍 `psb check --level save`；把改动后的文案原文展示给用户确认。
- 最后一句人话：「已按确认语气更新文案（标题已收短并补齐多语言字段），保存级检查通过。」
