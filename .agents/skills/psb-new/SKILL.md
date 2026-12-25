---
name: psb-new
description: "Initialize a v2 site (with root AGENTS.md and skills) or create work/series and collection skeletons without inventing copy. 用户说“新建站点”“把这些照片做成组照”“建个合集”时用。"
version: 4
---
**What** — create entries: initialize a site, or create works, series, and collections.
**When** — the user asks to initialize a project or add a work, series, or collection.
**Stop at** — names, text (`psb-copy`), placement/nav (`psb-organize`), and page layout (`psb-compose`).
**Hands to** — `psb-copy` (names and text), `psb-organize` (placement).

# 建站与建骨架

## 什么时候用我
- 「先把摄影站点项目初始化起来（或顺带导入目录里的照片）。」
- 「把这组精选照片建成一个组照。」
- 「新建一个合集。」
- "Initialize the photography site project."
- "Make a series out of these photos."
- "Create a new collection."

## 我怎么干
1. **新建站点**：使用 `psb init --root .`（可配 `--name`、`--author`、`--source-locale`、`--locales`、`--site-template`、`--assets`；参数跑 `psb --help`）。`psb init` 会建出 v2 骨架，幂等写入站点根 `AGENTS.md` 与 `.agents/skills/`（19 套建站技能卡），并生成初始提交。
2. **新建作品/合集骨架**：
   - 先读 `psb content list`（仅列作品、合集与页面，不含素材）确认现有结构；素材 ID 请调 MCP `psb_query_library` / `psb_list_assets_and_works` 或直接读取 `content/assets.json`。
   - CLI 用 `psb content work create` 与 `psb content collection create` 一次建一个实体；MCP 场景下优先用 `psb_create_work` / `psb_manage_collection` / `psb_upsert_works_and_collections`（含合集关联与封面设置）。
   - 若通过 CLI 补充归属或父子关系，用 `psb link set`（仅限作品归属/合集父子/导航槽，不手改文件）。
3. **提醒补名字**：建完立刻提醒用户定名与写简介，占位名不算完成内容。

## 我不干什么
- 不编造标题、不写介绍文案（→ `psb-copy`）、不排页面板块（→ `psb-compose`）。
- 不做大范围挪动或删除（→ `psb-organize`）。

## 收工前
- 跑 `psb check --level save`，确认没有新增报错。
- 最后一句人话：「骨架已建好（或站点已初始化并写入根目录 `AGENTS.md`），下一步请给它起个名。」
