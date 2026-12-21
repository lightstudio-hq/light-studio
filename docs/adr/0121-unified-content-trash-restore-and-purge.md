---
title: ADR-0121 作品、合集与页面统一回收站恢复与永久清理契约
summary: 延续 ADR-0038 与 ADR-0118，为已在 .trash/content/{works,collections,pages}/ 落盘的软删除作品、合集与页面补齐统一列表查询、受锁精准恢复、冲突修复/拦截、单条二次确认永久清理及构建期 restored 条目过滤，将 Studio 设置页升级为四类统一回收站，同时保持 CLI 禁清回收站红线不变。
status: accepted
date: 2026-12-21
updated: 2026-12-21
deciders:
  - Owner
sources:
  - docs/ARCHITECTURE.md
  - docs/adr/0038-delete-semantics-and-trash.md
  - docs/adr/0118-asset-trash-and-safe-forward-git-restore.md
  - docs/specs/project-layout.md
  - docs/specs/skill-commands.md
  - docs/architecture/studio-http.md
---

# ADR-0121：作品、合集与页面统一回收站恢复与永久清理契约（D-323）

- 状态：accepted
- 日期：2026-12-21
- 决策编号：D-323

## 背景

1. `ADR-0038` 已落地作品（`.trash/content/works/<id>.md`）、合集（`.trash/content/collections/<id>.json`）、页面（`.trash/content/pages/<id>.md`）的软删除落盘与 `.trash/manifest.json` 登记，但未提供界面恢复与永久清理入口，导致非原片回收区长期只进不出。
2. `ADR-0118`（`D-319`）为原片（`kind: 'asset'`）补齐了 `.trash/assets/<id>/<basename>`、HTTP 路由（`/api/trash/assets*`）及 `SettingsPage` 内的 `AssetTrashSection`，但作品、合集、页面三类实体仍缺失恢复与永久清理入口（全仓一致性审计项 `R-M06`）。
3. 既有构建读取点（`packages/skill-cli/src/commands/block-build.ts` 与 `build-shared.ts`）读取 `.trash/manifest.json` 计算删除落点页时未过滤 `entry.restored === true`；开放作品与页面恢复后，必须同步忽略已恢复条目，防止已恢复实体仍被当作已删除实体参与落点计算。

## 决策（`D-323`）

### 1. 磁盘布局：100% 复用既有 `.trash/` 目录（零迁移）

完全复用 `ADR-0038` 与 `ADR-0118` 既有磁盘路径，不新建平行目录：

- `.trash/manifest.json`：四类实体共用的 JSON 数组清单（`kind: 'asset' | 'work' | 'collection' | 'page'`）。
- `.trash/assets/<id>/<basename>`：软删除原片（`ADR-0118`）。
- `.trash/content/works/<id>.md`：软删除作品（`ADR-0038`）。
- `.trash/content/collections/<id>.json`：软删除合集单实体快照（`ADR-0038`）。
- `.trash/content/pages/<id>.md`：软删除页面（`ADR-0038`）。

清单字段扩展：`TrashManifestEntry` 既有的 `restored?: boolean`、`restoredAt?: string`、`fileMissing?: boolean` 正式适用于全部四类 `TrashKind`。同一实体 ID 经历「删除 → 恢复 → 再删除」时，查询与操作仅以 `entry.restored !== true` 的最新活动记录为准。

### 2. 构建期 `restored` 过滤不变量

`@psb/project-io` 导出统一判定辅助 `isActiveTrashEntry(entry)`（`entry.restored !== true`）。`packages/skill-cli` 中读取 `.trash/manifest.json` 计算删除落点页的全部位置（`block-build.ts` 的 `loadBlockHistory`、`build-shared.ts` 的 `deletedPages` / `deletedWorks` 与 `verifySourceSnapshot`）必须仅消费活动条目（`isActiveTrashEntry`），确保已恢复的作品或页面不再被构建器视为已删除实体。

### 3. `@psb/project-io` 写路径原语与安全护栏

在 `packages/project-io/src/content-trash.ts` 新增调用方持锁原语（维持 L2 包边界，不引入 Git 或 HTTP 依赖）：

- **`listTrashedItems(root, options?)`**：只读返回活动回收站条目（支持按 `kind` 筛选，按 `deletedAt` 倒序，按 `(kind, id)` 去重保留最新未恢复条目，并实时探测磁盘对应文件是否存在以标出 `fileMissing`）。清单缺失或损坏按既定退化语义返回空列表。
- **`restoreWorkFromTrash(root, workId, options?)`**：
  - 严格校验 ULID 与双向 `lstat`/`realpath` 围栏（拒绝对符号链接和越界路径操作）；
  - 若 `content/works/<id>.md` 已存在 → 拒绝 `already-exists`；
  - 校验 `.trash/content/works/<id>.md` 的 frontmatter 符合 `WorkSchema` 且 `id === workId`；
  - **引用完整性守卫（CHK-06）**：检查单图 `assetId` 或组照 `members` / `coverAssetId` 均存在于现行 `content/assets.json`；任一缺失 → 拒绝 `missing-asset` 并返回 `missingAssetIds`；
  - 检查并按需修复 `project.addresses`（各语言缺失或与现存实体冲突时分配无冲突地址并记入 `adjustedAddresses`）；
  - 移动文件回 `content/works/<id>.md`，并把 `workId` 回挂至 `entry.detached` 中仍存活的合集（记录 `reattachedCollectionIds` 与 `skippedCollectionIds`）；
  - 原子回写 `.trash/manifest.json` 标记 `restored: true, restoredAt`；中段失败时自动恢复盘面现场。
- **`restoreCollectionFromTrash(root, collectionId, options?)`**：
  - 校验 ULID 与 `lstat`/`realpath` 围栏；若 `content/collections.json` 已含同 `id` → 拒绝 `already-exists`；
  - 校验快照 JSON 符合 `CollectionSchema` 且 `id === collectionId`；
  - **父合集缺失自动升顶（Owner 拍板 Q1=1）**：若 `parentId !== null` 且父合集当前不存在于 `collections.json`，自动提升至顶层（`parentId: null`、`order = maxRootOrder + 1`）并返回 `parentPromotedToRoot: true`；
  - **成员作品过滤（CHK-06）**：过滤掉已不在 `content/works/` 的 `workIds`（返回 `reattachedWorkIds` 与 `skippedWorkIds`）；
  - 原子写入 `content/collections.json`、标记 manifest `restored: true, restoredAt`，并 `unlink` 已消费的 `.trash/content/collections/<id>.json` 单文件快照。
- **`restorePageFromTrash(root, pageId, options?)`**：
  - 校验 ULID 与双向 `lstat`/`realpath` 围栏；若 `content/pages/<id>.md` 已存在 → 拒绝 `already-exists`；
  - 校验 frontmatter 符合 `PageV2Schema`（v2 项目）或 `PageSchema`（v1 回退）且 `id === pageId`；
  - **单例页守卫**：待恢复页为 `kind === 'home'` 且站点已有 `home` 页 → 拒绝 `home-protected`；待恢复页为 `kind === 'detail-preset'` 且站点已有 `detail-preset` 页 → 拒绝 `detail-preset-exists`；
  - **父页面缺失自动升顶（Owner 拍板 Q1=1）**：若 `parentId !== null` 且父页不在 `content/pages/`，改写 frontmatter 为 `parentId: null`（完整保留 Markdown 正文）并返回 `parentPromotedToRoot: true`；
  - **地址池与 I-07 前缀自愈**：对非 `detail-preset` 页，逐语言核验 `project.addresses[locale][pageId]`（非空、非保留字且首页除外、无同语言冲突、有父页时满足 `parentAddr/` 前缀）；异常时自动分配安全地址并记入 `adjustedAddresses`；
  - **顶部导航默认不自动挂回（Owner 拍板 Q2=1）**：保持 `project.navigation` 不变，返回 `hadNavigationSlots: boolean` 供界面提示用户按需在页面设置中重新开启；
  - 恢复文件至 `content/pages/<id>.md`，更新 `project.json`（如发生地址修复）与 manifest `restored: true, restoredAt`，返回 `checkRecommended: true`。
- **`purgeTrashedContent(root, kind, id)`**（`kind ∈ 'work' | 'collection' | 'page'`）：
  - **仅支持单条显式清理（Owner 拍板 Q3=1）**：校验 ULID 与 `lstat`/`realpath` 围栏，仅对单一目标文件执行 `unlink`，严禁递归删目录，绝不触碰 `content/**`、`assets/**` 或 `.git/**`；
  - 文件已丢失（`fileMissing`）时仍允许移除活动清单条目；原子回写 `.trash/manifest.json` 移除匹配的未恢复记录。

### 4. Studio HTTP 路由与锁/Git 纪律（同步 `docs/architecture/studio-http.md` §8.1）

保持既有 `/api/trash/assets*` 路由 100% 向后兼容，新增统一接口：

- `GET  /api/trash`（可选 `?kind=asset|work|collection|page`）：只读返回 `{ items, counts }`（按 `deletedAt` 倒序）。
- `POST /api/trash/:kind/:id/restore`（`:kind ∈ assets | works | collections | pages`，请求体 `{ confirm: true }`）：受 `session-routes.ts` HTTP `423` AI 会话锁守卫 + `.lock` + `v2WriteGateFailure` 保护；若存在 `.git` 则以 `gitCommitPathsIsolated` 仅提交 `changedPaths`（HEAD 更新前失败时撤销盘面写盘），随后 `bumpRevision()`、`onFilesWritten()` 并广播 `state.changed`。
- `POST /api/trash/:kind/:id/purge`（`:kind ∈ assets | works | collections | pages`，请求体必须为 `{ confirm: true, permanent: true }`）：受 HTTP `423` 守卫 + `.lock` + `v2WriteGateFailure` 保护；不产生 Git 提交；成功后 `bumpRevision()` 并广播 `state.changed`。

### 5. CLI 红线与 Studio 界面

- 严格保持 `ADR-0038 §2.2` 与 `docs/specs/skill-commands.md §2.3` 红线：**CLI 与 MCP 仍不新增任何 `trash empty` / `purge` 永久清空命令**。
- 升级 `SettingsPage` →「目录与备份」下的 `AssetTrashSection.tsx` 为四类统一「回收站」面板（保留导出名与全部既有 `data-psb` 定位器）：展示 `ADR-0038 §2.5` 要求的本地有效提示、四类筛选标签与计数、统一 `@psb/ui-kit` 图标与清晰按钮边框、单条恢复/二次确认彻底删除以及四语完整文案。

## 备选方案与否决理由

- **新建 `.trash/{works,collections,pages}/` 平行目录**：否决；复用既有 `.trash/content/{works,collections,pages}/` 零迁移且直接兼容历史上已软删除的所有记录。
- **父级缺失时阻断恢复（Q1=2）**：否决；若父级已被永久清理，阻断策略会导致子合集/子页面永久无法通过界面救回。
- **恢复页面自动回填顶部导航（Q2=2）**：否决；自动修改线上菜单会打乱用户删除后已调整好的顶部导航排版。
- **新增按分类一键清空按钮（Q3=2）**：否决；保持与既有原片回收站一致的单条二次确认门禁，最大程度避免手滑误清。

## 契约影响与回滚

- **受影响文档与技能卡**：`docs/ARCHITECTURE.md`（§2 `D-323`、§13）、`docs/specs/project-layout.{md,en.md}`、`docs/specs/skill-commands.{md,en.md}`、`docs/architecture/studio-http.md`（§8.1）、`.agents/skills/psb-organize/SKILL.{md,en.md}`。
- **向后兼容**：既有 `/api/trash/assets*`、旧版 `.trash/manifest.json` 条目（缺 `restored` 字段默认视为活动条目）及全部既有 UI `data-psb` 定位器均 100% 兼容。
- **回滚方式**：可立新 ADR 取代 `D-323` 并移除新增 `/api/trash/:kind/*` 路由与 `content-trash.ts` 导出，不影响既有项目目录结构或 Git 历史。
