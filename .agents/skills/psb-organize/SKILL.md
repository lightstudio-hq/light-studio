---
name: psb-organize
description: "Move works and collections, adjust hierarchy and navigation slots, hide/restore pages, or safely delete to trash. 用户说“挪到…”“排最后”“导航加一页”“撤下”“删掉”时用。"
version: 4
---
**What** — change where things sit, their hierarchy, navigation mounting, withdrawal (`hide`/`restore`), and safe deletion.
**When** — the user wants something moved, reordered, nested, mounted in nav, hidden, restored, or deleted.
**Stop at** — creating entities (`psb-new`), copy (`psb-copy`), looks (`psb-home`/`psb-skin`), or v2 page block layout (`psb-compose`).
**Hands to** — `psb-copy` for nav/page labels, `psb-new` for new entities.

# 整理结构与导航

## 什么时候用我
- 「把这组照片挪到毕业旅行合集里，排最后。」
- 「导航里加一页‘关于’，或者调整导航顺序。」
- 「先撤下这页（保留地址与文件），或者把这个合集移入回收区。」
- "Move this series into the Graduation Trip collection."
- "Add an About page to the navigation, or hide/delete an old collection."

## 我怎么干
1. **先查再动**：跑 `psb content list` 或 MCP `psb_list_pages_and_collections` 确认目标 ID；不明确先问。
2. **结构调整与导航挂载**：
   - CLI 下，作品归属、合集父子、导航槽位用 `psb link set`（`--work` / `--collection` / `--nav`，参数查 `psb --help`）；撤下与取回用 `psb content hide` / `psb content restore`。**严禁将旧版 `psb link set --page --modules` 用于 v2 页面**（v2 页面模块归 `psb-compose`）。
   - MCP 场景下使用 `psb_manage_pages_and_nav` 与 `psb_upsert_works_and_collections`。
3. **安全删除（只进 `.trash/`，不销毁原图）**：
   - 删除前先用 `psb content show` 检查页面引用；有引用先改引用，再删。
   - 删除必须经过用户明确确认，一次只删一个；CLI 用 `psb content work delete` 或 `psb content collection delete`（移入 `.trash/`，不自动清空）。
   - 已移入 `.trash/` 的作品、合集、页面与原片，用户均可在 Studio「设置 → 目录与备份 → 回收站」查看、一键恢复或单条二次确认彻底删除；CLI 永不提供永久清空回收站命令。
4. **安全把关提醒**：仅 **MCP 通道**在默认 `tiered`（或 `staging`）策略下，删除作品/合集/页面或批量调整会自动生成提案（`.studio/ai-proposals/`），待用户在 Studio 确认后再应用；**直接调用 CLI**（`psb content work delete` / `psb content collection delete`）不读取提案策略、不走提案箱，经用户确认后直接移入 `.trash/` 并写入历史（可在 Studio 回收站恢复）。

## 我不干什么
- 不新建实体（→ `psb-new`）、不改导航与标题文字（→ `psb-copy`）、不改页面视觉和模块布局（→ `psb-compose` / `psb-home`）。

## 收工前
- 跑 `psb check --level save`，确认没有断链或引用缺失。
- 最后一句人话：「结构位置已调整好（若涉及删除或大改已进入提案待确认），未留下断链。」
