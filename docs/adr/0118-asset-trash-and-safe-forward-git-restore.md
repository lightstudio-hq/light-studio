---
title: ADR-0118 原片回收站双保险与 Git 安全正向还原契约
summary: 扩展 TrashKind 支持 asset 与 .trash/assets/<id>/ 路径围栏原语（引用阻断、移入、列出、恢复、单目标彻底清理），并在 git-service 新增提交差异预览 gitShowCommitDiff 与自动快照 + commit-tree 正向还原提交 gitRestoreCommitForward，严禁 git reset --hard 与历史改写。
status: accepted
updated: 2026-12-19
sources:
  - docs/ARCHITECTURE.md
  - docs/architecture/studio-http.md
  - docs/adr/0038-delete-semantics-and-trash.md
---

# ADR-0118：原片回收站双保险与 Git 安全正向还原契约（D-319）

- 状态：accepted
- 日期：2026-12-19
- 决策编号：D-319

## 背景

在公开版本 `v0.1.0` 发布前，用户高频的两类高风险操作缺少可逆双保险底座：

1. **原片删除**：现有回收站机制（`ADR-0038`）仅覆盖 `work` / `collection` / `page`，尚无原片引用全景扫描、原片移入 `.trash/assets/`、一键恢复与受路径围栏保护的单条彻底清理原语。
2. **历史恢复**：现有 `/api/timeline` 仅支持只读列表，缺乏安全的提交变动预览与不改写历史的还原能力。若直接使用 `git reset --hard`，既会抹除未保存编辑，又破坏 Git 作为唯一正式历史的追溯性（红线与 `C-03`）。

## 决策

### 一、原片回收站原语（`@psb/project-io`，调用方持锁，不改动 `lock.ts`）

1. 扩展 `TrashKind` 联合为 `'work' | 'collection' | 'page' | 'asset'`，并在 `paths.ts` 新增 `trashAssetsDirPath(root)`（`<root>/.trash/assets`）。
2. `TrashManifestEntry` 仅对 `kind === 'asset'` 增补可选字段：`assetSnapshot?: Asset`、`fileMissing?: boolean`、`restored?: boolean`、`restoredAt?: string`；既有 `work`/`collection`/`page` 条目形状保持零变化。
3. 在独立模块 `packages/project-io/src/asset-trash.ts` 落地五个调用方持锁原语：
   - `findAssetReferences(root, assetId)`：扫描单图作品 `assetId`、组照 `members` / `coverAssetId`、页面 v1 `catalog.entries[].imageAssetId`、页面 v2 板块绑定（`assets` / `entity-field(asset)` / `itemOverrides` / `system.legacy-module`）与 `project.settings.mediaProtection.watermark.logoAssetId`，去重排序返回 `{ kind, id }[]`。
   - `moveAssetToTrash(root, assetId, options)`：存在任何引用即拒绝（`reason: 'referenced'`）；校验 `originalPath` 严格位于 `<root>/assets/originals/` 内且无符号链接逃逸；幂等补齐 `.gitignore` 的 `.trash/` 行；移动原片至 `<root>/.trash/assets/<id>/<basename>`（原文件缺失时容错记录 `fileMissing: true`）；原子更新 `content/assets.json` 并追加含完整 `Asset` 快照的 manifest 记录（写盘失败尽力回退原位）。
   - `listTrashedAssets(root)`：读取 `.trash/manifest.json` 中尚未恢复且未清理的 `asset` 条目（清单缺失或损坏安全返回 `[]`）。
   - `restoreAssetFromTrash(root, assetId, options?)`：校验 ULID 与双端路径围栏、确认回收区文件存在且 `assets.json` 中无同 ID 冲突且目标路径未被占用，移回原路径、恢复 `Asset` 快照至 `content/assets.json`、将 manifest 条目标记为 `restored: true` 并清理空 `<id>` 目录。
   - `purgeTrashedAsset(root, assetId)`：强制严格 ULID 校验与 `lstat` + `realpath` 路径围栏（严禁符号链接、嵌套子目录、父目录或 `assets/originals/`），仅对单个 `<root>/.trash/assets/<id>` 目录内文件逐个 `unlink` 后 `rmdir` 移除空目录（绝不使用递归强删），并删除对应 manifest 条目。

### 二、提交差异预览与安全正向还原（`@psb/git-service`）

在独立模块 `packages/git-service/src/restore.ts` 实现并通过 `createGitService` 串行队列暴露：

1. `gitShowCommitDiff(root, commitHash, options?)`：
   - 严格校验 `/^[0-9a-f]{7,40}$/i`（拦截 flag 注入、分支表达式与非法字符）。
   - 经 `rev-parse --verify <hash>^{commit}` 解析完整提交 SHA，使用 `git show --no-color --name-only --pretty=format: -z` 与 `git show --no-color --stat --patch` 兼容根提交与普通提交。
   - 默认按 `256 KiB` UTF-8 字符边界安全截断并标注 `truncated: boolean`。
2. `gitRestoreCommitForward(root, targetCommitHash, identity?)`：
   - 绝不执行 `git reset --hard`，绝不改写已有历史。
   - 严格校验哈希、前置检测 `.git/index.lock` 并核实目标提交与 `HEAD` 均存在。
   - 若工作区存在任何已暂存、未暂存或未跟踪的非忽略改动，先自动执行 `git add --all` 与 `git commit` 生成快照提交 `chore(snapshot): auto-save before restore to <shortHash>` 并记录 `snapshotCommitId`。
   - 基于目标提交的 tree 对象执行 `git commit-tree <targetTree> -p <parentHead>`（显式传入 `GIT_AUTHOR_*` / `GIT_COMMITTER_*` 与 `-c commit.gpgsign=false`）创建新的正向还原提交 `chore(restore): restore content to <shortHash>`。
   - 经 CAS `git update-ref HEAD <newCommit> <parentHead>` 前进当前分支，再用两树合并 `git read-tree -m -u <parentHead> <newCommit>` 同步索引与工作区（删除新版新增文件、恢复旧版删除文件、更新变更文件，同时保证 `.gitignore` 忽略的 `assets/originals/` 与 `.studio/` 零改动）。
   - 返回 `{ ok: true, restoredCommitId, targetCommitId, previousCommitId, snapshotCommitId }`。

### 三、R2-A HTTP 契约规划

在 `docs/architecture/studio-http.md` 预先登记拟于 R2-A 落地的原片回收站与 Git 正向还原 HTTP 路由契约（本轮 R2-0 不修改 `apps/studio/`）。

## 影响与权衡

- **收益**：原片误删与历史误改均拥有可恢复的双保险安全底座，全过程严格复用项目 `.lock` 与 `git-service` 串行队列，不触碰 `lock.ts` 与 `deploy-vault.ts` 红线。
- **残余注意**：若 `git update-ref` 成功后 `git read-tree -m -u` 因极端文件系统冲突（例如新忽略文件恰好与目标提交历史文件同名）失败，函数返回明确错误且不回退或强删用户文件，待人工排查；`apps/studio/` 的路由与界面接线将在 R2-A 完成。
