/**
 * 项目目录与文件的位置。
 *
 * 唯一真源：docs/specs/project-layout.md §2（目录树）。这里只给出「名字」与
 * 「相对于项目根的路径构造函数」，不复制目录树注释——重述即分叉。
 *
 * 硬要求：**所有路径一律用 `path.join` 拼**，禁止字符串拼接（Windows 上
 * `/` 与 `\` 混用会让某些 API 认不出来，也会让「240 字符预算」算错）。
 */

import { join } from 'node:path';

/** 项目根标记文件：与 `.git/` 同级（`project-layout.md` §3、G2-01）。 */
export const PROJECT_FILE_NAME = 'project.json';

/** 项目级锁文件（`project-layout.md` §7、G2-10）。 */
export const LOCK_FILE_NAME = '.lock';

/** git 忽略清单（`project-layout.md` §2、§10：由工具生成，不手改）。 */
export const GITIGNORE_FILE_NAME = '.gitignore';

/** 项目根下的固定目录名（`project-layout.md` §2）。 */
export const CONTENT_DIR_NAME = 'content';
export const WORKS_DIR_NAME = 'works';
export const PAGES_DIR_NAME = 'pages';
export const ASSETS_DIR_NAME = 'assets';
export const ORIGINALS_DIR_NAME = 'originals';
export const PUBLIC_DIR_NAME = 'public';
export const DRAFTS_DIR_NAME = '.drafts';
export const STUDIO_DIR_NAME = '.studio';
export const AI_FOCUS_FILE_NAME = 'ai-focus.json';
export const AI_POLICY_FILE_NAME = 'ai-policy.json';
export const AI_PROTOTYPES_DIR_NAME = 'ai-prototypes';
export const MCP_TOKENS_FILE_NAME = 'mcp-tokens.json';
export const TXN_DIR_NAME = '.txn';
export const GIT_DIR_NAME = '.git';
/** 删除回收区目录（`project-layout.md` §2、ADR-0038 §2.1）。 */
export const TRASH_DIR_NAME = '.trash';
export const COMPOSITIONS_DIR_NAME = 'compositions';
export const MIGRATIONS_DIR_NAME = 'migrations';
export const BLOCKS_DIR_NAME = 'blocks';

/** `<root>/project.json`。 */
export function projectFilePath(root: string): string {
  return join(root, PROJECT_FILE_NAME);
}

/** `<root>/.lock`。 */
export function lockFilePath(root: string): string {
  return join(root, LOCK_FILE_NAME);
}

/** `<root>/.git`（是否真的存在由调用方判断，worktree 里它是个文件）。 */
export function gitDirPath(root: string): string {
  return join(root, GIT_DIR_NAME);
}

/** `<root>/content`。 */
export function contentDirPath(root: string): string {
  return join(root, CONTENT_DIR_NAME);
}

/** `<root>/content/works`。 */
export function worksDirPath(root: string): string {
  return join(root, CONTENT_DIR_NAME, WORKS_DIR_NAME);
}

/** `<root>/content/pages`。 */
export function pagesDirPath(root: string): string {
  return join(root, CONTENT_DIR_NAME, PAGES_DIR_NAME);
}

/** `<root>/content/assets.json`。 */
export function assetsIndexFilePath(root: string): string {
  return join(root, CONTENT_DIR_NAME, 'assets.json');
}

/** `<root>/content/collections.json`。 */
export function collectionsFilePath(root: string): string {
  return join(root, CONTENT_DIR_NAME, 'collections.json');
}

/** `<root>/assets`。 */
export function assetsDirPath(root: string): string {
  return join(root, ASSETS_DIR_NAME);
}

/** `<root>/assets/originals`。 */
export function originalsDirPath(root: string): string {
  return join(root, ASSETS_DIR_NAME, ORIGINALS_DIR_NAME);
}

/** `<root>/assets/public`。 */
export function publicDirPath(root: string): string {
  return join(root, ASSETS_DIR_NAME, PUBLIC_DIR_NAME);
}

/** `<root>/.drafts`。 */
export function draftsDirPath(root: string): string {
  return join(root, DRAFTS_DIR_NAME);
}

/** `<root>/.studio`。 */
export function studioDirPath(root: string): string {
  return join(root, STUDIO_DIR_NAME);
}

/** `<root>/.studio/ai-focus.json`。 */
export function aiFocusFilePath(root: string): string {
  return join(root, STUDIO_DIR_NAME, AI_FOCUS_FILE_NAME);
}

/** `<root>/.studio/ai-policy.json`。 */
export function aiPolicyFilePath(root: string): string {
  return join(root, STUDIO_DIR_NAME, AI_POLICY_FILE_NAME);
}

/** `<root>/.studio/ai-prototypes`。 */
export function aiPrototypesDirPath(root: string): string {
  return join(root, STUDIO_DIR_NAME, AI_PROTOTYPES_DIR_NAME);
}

/** `<root>/.studio/ai-prototypes/<protoId>`。 */
export function aiPrototypeDirPath(root: string, protoId: string): string {
  return join(root, STUDIO_DIR_NAME, AI_PROTOTYPES_DIR_NAME, protoId);
}

/** `<root>/.studio/mcp-tokens.json`。 */
export function mcpTokensFilePath(root: string): string {
  return join(root, STUDIO_DIR_NAME, MCP_TOKENS_FILE_NAME);
}

/** `<root>/.txn`。 */
export function txnDirPath(root: string): string {
  return join(root, TXN_DIR_NAME);
}

/** `<root>/compositions`：v2 用户组合配方。 */
export function compositionsDirPath(root: string): string {
  return join(root, COMPOSITIONS_DIR_NAME);
}

/** `<root>/compositions/<ULID>.json`。 */
export function compositionFilePath(root: string, id: string): string {
  return join(compositionsDirPath(root), `${id}.json`);
}

/** `<root>/blocks`：站点私有自定义板块目录（ADR-0093 / D-280，可选）。 */
export function blocksDirPath(root: string): string {
  return join(root, BLOCKS_DIR_NAME);
}

/** `<root>/blocks/<blockId>` 或 `<root>/blocks/<blockId>/<version>`。 */
export function projectBlockDirPath(root: string, blockId: string, version?: string): string {
  return version === undefined
    ? join(blocksDirPath(root), blockId)
    : join(blocksDirPath(root), blockId, version);
}

/** `<root>/migrations`：迁移审计记录。 */
export function migrationsDirPath(root: string): string {
  return join(root, MIGRATIONS_DIR_NAME);
}

/** `<root>/migrations/<migrationId>`。 */
export function migrationDirPath(root: string, migrationId: string): string {
  return join(migrationsDirPath(root), migrationId);
}

/** `<root>/migrations/<migrationId>/manifest.json`。 */
export function migrationManifestPath(root: string, migrationId: string): string {
  return join(migrationDirPath(root, migrationId), 'manifest.json');
}

/** `<root>/migrations/<migrationId>/preimage`：迁移前像，随用户项目 Git 历史保留（ADR-0079、project-layout §15）。 */
export function migrationPreimageDirPath(root: string, migrationId: string): string {
  return join(migrationDirPath(root, migrationId), 'preimage');
}

/** `<root>/.txn/<migrationId>/git-index`：专属迁移提交的临时 index（ADR-0079；`.txn/` 被 gitignore）。 */
export function txnGitIndexPath(root: string, migrationId: string): string {
  return join(txnDirPath(root), migrationId, 'git-index');
}

/** `<root>/.txn/<migrationId>/git-result.json`：专属迁移提交结果的缓存展示（ADR-0079；权威判定在仓库历史本身）。 */
export function txnGitResultPath(root: string, migrationId: string): string {
  return join(txnDirPath(root), migrationId, 'git-result.json');
}

/** `<root>/.trash`（删除回收区；是否已存在由调用方判断，ADR-0038 §2.1）。 */
export function trashDirPath(root: string): string {
  return join(root, TRASH_DIR_NAME);
}

/** `<root>/.trash/manifest.json`：逐次追加的删除记录（ADR-0038 §2.1）。 */
export function trashManifestPath(root: string): string {
  return join(root, TRASH_DIR_NAME, 'manifest.json');
}

/** `<root>/.trash/assets`：原片回收区目录（ADR-0118 / D-319）。 */
export function trashAssetsDirPath(root: string): string {
  return join(root, TRASH_DIR_NAME, ASSETS_DIR_NAME);
}

/**
 * 回收区里保留「原相对路径结构」的落点（ADR-0038 §2.1）：
 * work / page → `.trash/content/<works|pages>/<id>.md`，collection 快照 →
 * `.trash/content/collections/<id>.json`。
 */
export function trashContentEntityPath(
  root: string,
  kind: 'works' | 'pages' | 'collections',
): string {
  return join(root, TRASH_DIR_NAME, CONTENT_DIR_NAME, kind);
}
