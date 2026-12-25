/**
 * 删除 = 移入回收区（ADR-0038；命令语义的参数权威是 ADR-0037 §2.3 ④⑥）。
 *
 * 三条硬规则在这里落地：
 * 1. **移入、不是销毁**（ADR-0038 §2.2）：work / page 按原相对路径 rename 进
 *    `.trash/content/<works|pages>/`；collection 是 `collections.json` 里的条目、
 *    无法整文件移动，以单实体快照落 `.trash/content/collections/<id>.json`
 *    （ADR-0038 §2.1）。被删实体在回收区里原样可读，人随时可以搬回。
 * 2. **前置引用拦截**（ADR-0037 §2.3 ④⑥）：作品仍被页面引用（模块 `fixed` 的
 *    `workIds`——页面引用作品只有这一条通道，`data-model.md` §6.3）、合集有子合集
 *    或仍被 `follow` 模块引用时**拒绝删除**，失败载荷里的引用清单就是牵连清单；
 *    解除引用后重试。成功路径上的引用处置按 ADR-0037 §2.3：work 从所属合集
 *    `workIds` 移除（`detached` 记录）；collection 成员原地保留（脱管，`detached`
 *    列出原 `workIds`）；page 同步移除 `project.json` 里指向它的导航条目——I-10
 *    规定 `navigation[].pageId` 必须存在，留着悬空条目会让下一次保存被拦。
 * 3. **地址保留**（ADR-0038 §2.4）：`project.addresses` 的条目一律不动，旧地址的
 *    落点由构建期按 `landing` 解析——页面 → 「此页已撤下」说明页（复用
 *    `build-output.md` §9 的 `withdrawn` 无去向语义）；作品 / 合集 → 回原归属
 *    （组照 / 父合集）。
 *
 * `manifest.json` 逐次追加一条 ADR-0038 §2.1 的字段集（`references` 一并记录，供
 * 人工取回与旧链接落点对账）；`commit` 由命令层提交后才有值，写路径一律留空串。
 *
 * **没有事务**（本批不做 `.txn` 链路）：动作顺序固定为「全部校验 → 补 `.gitignore`
 * → 主动作（rename / 写正本）→ 写 manifest」，中途 IO 失败可能留下「文件已进回收区
 * 而引用未清」的脏态——跑 `psb check` 可见，人工从回收区搬回即恢复。写 manifest 失败
 * 会向调用方抛出：回收区里的文件没有记录，等于丢了取回依据，不许静默。
 *
 * **调用方必须先持有 `.lock`**（AGENTS.md 红线 7）——本文件不检查锁状态。
 * 失败模型照 `errors.ts` 的分工：删除的拒绝（不存在 / 被引用 / 有子合集）在 CLI 层
 * 是 `errorKind: 'precondition'`（无诊断 code），所以这里返回可判别的 union，不伪造 code。
 */

import { mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { Asset } from '@psb/core-schema';

import { errorMessage, renameWithRetry, writeTextAtomic } from './atomic.js';
import { canonicalJson } from './canonical.js';
import { readFrontMatter } from './frontmatter.js';
import {
  GITIGNORE_FILE_NAME,
  collectionsFilePath,
  pagesDirPath,
  projectFilePath,
  trashContentEntityPath,
  trashManifestPath,
  worksDirPath,
} from './paths.js';
import { ID_PATTERN } from './project.js';
import { readProjectDocument, writeProject, writeProjectV2 } from './project-file.js';

/** 删除实体的类别（ADR-0038 manifest 的 `kind`；ADR-0118 扩展 `asset`）。 */
export type TrashKind = 'work' | 'collection' | 'page' | 'asset';

/**
 * 牵连清单（规划清单 §1.2「回收区路径 + 牵连清单」的可执行形状）。
 * 各类别只填相关子集，其余为空数组；数组一律去重升序，保证同一状态同一串。
 */
export interface TrashReferences {
  /** work：所属合集（成功删除时这些合集的 `workIds` 已同步移除）。 */
  readonly collectionIds: readonly string[];
  /** 引用页面：work 是 `fixed` 成员引用；collection 是 `follow` 来源；page 是目录项目标。 */
  readonly pageIds: readonly string[];
  /** collection：脱管的成员作品。 */
  readonly workIds: readonly string[];
  /** collection：子合集（有子合集时拒绝删除，成功路径恒为空）。 */
  readonly childCollectionIds: readonly string[];
  /** page：子页（`parentId` 指向被删页）。 */
  readonly childPageIds: readonly string[];
  /** page：被移除的导航槽（删除前在 `project.navigation` 里的下标）。 */
  readonly navigationSlots: readonly number[];
}

/**
 * 旧链接落点（ADR-0038 §2.4 的「写死」）：构建期按它给旧地址生成落点页。
 * `targetId` 是去向实体 id（组照作品 id 或父合集 id）；解析不出（无组照无合集 /
 * 根合集）为 `null`，与「回收区缺失退化为无去向」同一出口。
 */
export type TrashLanding =
  | { readonly kind: 'withdrawn-page' }
  | { readonly kind: 'origin'; readonly targetId: string | null };

/** 一次成功删除的完整记录：manifest 条目的来源，也是调用方信封与提交信息的素材。 */
export interface TrashRecord {
  readonly kind: TrashKind;
  readonly id: string;
  /** 从被删文件 / 条目读出的标题；不是参数、不由 AI 提供（ADR-0038 §2.3）。 */
  readonly title: string;
  readonly deletedAt: string;
  /** 原相对路径（POSIX）。 */
  readonly originalPath: string;
  /** 回收区相对路径（POSIX）。 */
  readonly trashPath: string;
  /** 产生这次删除的命令名（提交 subject 的 command 部分）。 */
  readonly command: string;
  /** 提交标题：`psb <command>: <标题>`（标题为空时用 id 兜底，保证 subject 非空）。 */
  readonly subject: string;
  /** 删除时被一并解除的引用：work 是所属合集 id；collection 是脱管成员 id；page 为空。 */
  readonly detached: readonly string[];
  readonly references: TrashReferences;
  readonly landing: TrashLanding;
  /**
   * 本次删除改动**进 Git** 的相对路径（POSIX），供调用方 stage。回收区路径不在其中：
   * `.trash/` 被 `.gitignore` 忽略（ADR-0038 §2.2），不进 Git。
   */
  readonly changedPaths: readonly string[];
}

/** 删除被拒的原因（机器键，无诊断 code——上层映射成 `errorKind: 'precondition'`）。 */
export type TrashFailureReason = 'not-found' | 'referenced-by-page' | 'has-children' | 'unreadable';

/** 删除结果。 */
export type TrashOutcome =
  | { readonly ok: true; readonly record: TrashRecord }
  | {
      readonly ok: false;
      readonly reason: TrashFailureReason;
      /** 相关路径（POSIX 相对项目根；`not-found` 由非法 id 触发时为空串）。 */
      readonly path: string;
      /** IO 异常的一行摘要（只进调试日志，不进用户文案）。 */
      readonly detail?: string;
      /**
       * 被引用 / 有子合集时的牵连清单（ADR-0037 §2.4.2：删除被拦时的顶层
       * `diagnostics[]` 就是牵连清单，命令层据此发既有诊断 code）。其余失败不带。
       */
      readonly references?: TrashReferences;
    };

/** 删除入参。`deletedAt` 由调用方注入（内核不看时钟，ADR-0008 同款口径）。 */
export interface TrashInput {
  readonly id: string;
  readonly deletedAt: string;
}

/** `.trash/manifest.json` 的一条（ADR-0038 §2.1 字段集 + `references`）。 */
export interface TrashManifestEntry {
  readonly deletedAt: string;
  readonly command: string;
  /** 产生这次删除的提交；写路径留空串，命令层提交后才有值。 */
  readonly commit: string;
  readonly kind: TrashKind;
  readonly id: string;
  readonly title: string;
  readonly originalPath: string;
  readonly trashPath: string;
  readonly detached: readonly string[];
  readonly references: TrashReferences;
  /** 仅 `kind === 'asset'`：移入回收区时的完整 `Asset` 快照，用于一键恢复（ADR-0118 / D-319）。 */
  readonly assetSnapshot?: Asset;
  /** 移入或探测回收区时源文件已缺失（ADR-0118 / ADR-0121）。 */
  readonly fileMissing?: boolean;
  /** 是否已从回收区恢复回项目（全四类实体共用，ADR-0118 / ADR-0121）。 */
  readonly restored?: boolean;
  /** 恢复时间（ISO 字符串，由调用方按需注入；ADR-0118 / ADR-0121）。 */
  readonly restoredAt?: string;
}

/** 判定一条回收区清单记录当前是否仍处于活动回收区中（未被恢复；ADR-0121 / D-323）。 */
export function isActiveTrashEntry(entry: TrashManifestEntry): boolean {
  return entry.restored !== true;
}

/** 删除命令名（提交 subject 与 manifest 的 `command`；页面删除不在命令面内，见手记）。 */
const COMMAND_BY_KIND: Readonly<Record<TrashKind, string>> = {
  work: 'content work delete',
  collection: 'content collection delete',
  page: 'content page delete',
  asset: 'content asset delete',
};

function toPosix(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/');
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

/** 牵连清单的空底座：只填给定子集，其余为空数组（删除被拦时回给命令层）。 */
function emptyReferencesExcept(fill: Partial<TrashReferences>): TrashReferences {
  return {
    collectionIds: fill.collectionIds ?? [],
    pageIds: fill.pageIds ?? [],
    workIds: fill.workIds ?? [],
    childCollectionIds: fill.childCollectionIds ?? [],
    childPageIds: fill.childPageIds ?? [],
    navigationSlots: fill.navigationSlots ?? [],
  };
}

/** frontmatter 里的 `title` 字段：缺失或不是字符串一律按空串（删除继续，不因标题丢而失败）。 */
function titleOfFrontmatter(front: unknown): string {
  if (typeof front !== 'object' || front === null || Array.isArray(front)) {
    return '';
  }
  const value = (front as Record<string, unknown>)['title'];
  return typeof value === 'string' ? value : '';
}

/** `psb <command>: <标题>`；被删文件没有标题时用 id 兜底——机器数据，不是文案。 */
function subjectOf(command: string, title: string, id: string): string {
  return `psb ${command}: ${title.trim() === '' ? id : title.trim()}`;
}

/** id 直接拼进文件路径：不是 ULID 一律按不存在处理（路径遍历在这里就死掉）。 */
function idIsShaped(id: string): boolean {
  return ID_PATTERN.test(id);
}

async function fileExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** 容错读目录下的 `.md` 文件名（升序）：目录不存在当没有。 */
async function listMarkdownFiles(dir: string): Promise<string[]> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return [];
  }
  return entries.filter((name) => name.endsWith('.md')).sort();
}

/**
 * 幂等补 `.gitignore` 的 `.trash/` 行（ADR-0038 §2.2：任何写入 `.trash/` 的命令都要补）。
 *
 * 已有该行（trim 后精确匹配）不动；没有就追加到末尾；文件不存在则新建只含该行的文件。
 * 返回是否写了盘（没写就不进 `changedPaths`）。**在主动作之前调用**：这一步失败时
 * 什么都还没删，可以把失败干净地报出去（补不上行的项目不该往 `.trash/` 里删东西，
 * 否则回收区会被提交进 Git）。
 */
export async function ensureTrashGitignoreLine(root: string): Promise<boolean> {
  const file = join(root, GITIGNORE_FILE_NAME);
  let content: string | null = null;
  try {
    content = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
  if (content !== null) {
    if (content.split(/\r?\n/u).some((line) => line.trim() === '.trash/')) {
      return false;
    }
    // 原文件可能没有尾换行：先收掉尾部空白再接，保证追加后恰好一行 `.trash/`。
    const head = content.trimEnd();
    await writeTextAtomic(file, head === '' ? '.trash/\n' : `${head}\n.trash/\n`);
    return true;
  }
  await writeTextAtomic(file, '.trash/\n');
  return true;
}

/**
 * 读 `.trash/manifest.json`。`null` = 文件损坏不可用——构建期按 ADR-0038 §2.4 退化为
 * 无去向、不报错；删除路径上遇到损坏则拒绝删除（见 `appendTrashManifest`）。
 */
export async function readTrashManifest(root: string): Promise<TrashManifestEntry[] | null> {
  let text: string;
  try {
    text = await readFile(trashManifestPath(root), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  try {
    const parsed: unknown = JSON.parse(text.replace(/^\uFEFF/u, ''));
    return Array.isArray(parsed) ? (parsed as TrashManifestEntry[]) : null;
  } catch {
    return null;
  }
}

/** 追加一条 manifest 记录。既有 manifest 损坏时**拒绝删除**：清空重写等于销毁取回依据。 */
async function appendTrashManifest(root: string, entry: TrashManifestEntry): Promise<void> {
  const existing = await readTrashManifest(root);
  if (existing === null) {
    throw new Error(`trash manifest is corrupt: ${trashManifestPath(root)}`);
  }
  await writeTextAtomic(trashManifestPath(root), canonicalJson([...existing, entry]));
}

function entryOf(record: TrashRecord): TrashManifestEntry {
  return {
    deletedAt: record.deletedAt,
    command: record.command,
    commit: '',
    kind: record.kind,
    id: record.id,
    title: record.title,
    originalPath: record.originalPath,
    trashPath: record.trashPath,
    detached: record.detached,
    references: record.references,
  };
}

function outcomeOf(
  kind: TrashKind,
  input: TrashInput,
  originalRelative: string,
  trashRelative: string,
  title: string,
  detached: readonly string[],
  references: TrashReferences,
  landing: TrashLanding,
  changedPaths: readonly string[],
): { readonly ok: true; readonly record: TrashRecord } {
  const command = COMMAND_BY_KIND[kind];
  return {
    ok: true,
    record: {
      kind,
      id: input.id,
      title,
      deletedAt: input.deletedAt,
      originalPath: originalRelative,
      trashPath: trashRelative,
      command,
      subject: subjectOf(command, title, input.id),
      detached,
      references,
      landing,
      changedPaths,
    },
  };
}

async function ensureManifestHealthy(root: string): Promise<TrashManifestEntry[]> {
  const existing = await readTrashManifest(root);
  if (existing === null) {
    throw new Error(`trash manifest is corrupt: ${trashManifestPath(root)}`);
  }
  return existing;
}

async function readOptionalFileUtf8(
  absPath: string,
): Promise<{ readonly existed: boolean; readonly content: string | null }> {
  try {
    return { existed: true, content: await readFile(absPath, 'utf8') };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { existed: false, content: null };
    }
    throw error;
  }
}

async function restoreOptionalFileUtf8(
  absPath: string,
  snapshot: { readonly existed: boolean; readonly content: string | null },
): Promise<void> {
  if (snapshot.existed && snapshot.content !== null) {
    await writeTextAtomic(absPath, snapshot.content).catch(() => undefined);
  }
}

/**
 * 删作品（ADR-0037 §2.3 ④）：文件移入 `.trash/content/works/`；仍被页面 `fixed`
 * 引用时拒绝（解除引用后重试）；成功时从所属合集 `workIds` 移除并记入 `detached`；
 * 地址条目保留。
 *
 * 落点（ADR-0038 §2.4）：单图作品的照片是某组照成员 → 回该组照（多个取文件名序
 * 第一个，规格未定，见手记）；否则回所属合集（多个取 `collections.json` 顺序第一个）；
 * 都没有 → `targetId: null`。
 */
export async function moveWorkToTrash(root: string, input: TrashInput): Promise<TrashOutcome> {
  if (!idIsShaped(input.id)) {
    return { ok: false, reason: 'not-found', path: '' };
  }
  const sourceFile = join(worksDirPath(root), `${input.id}.md`);
  const sourceRelative = toPosix(relative(root, sourceFile));
  if (!(await fileExists(sourceFile))) {
    return { ok: false, reason: 'not-found', path: sourceRelative };
  }

  let text: string;
  try {
    text = await readFile(sourceFile, 'utf8');
  } catch {
    return { ok: false, reason: 'unreadable', path: sourceRelative };
  }
  const front = readFrontMatter(text);
  const title = titleOfFrontmatter(front);

  // 实体形状从 frontmatter 现读、不跑 schema：坏文件也要能被删掉。
  const frontMap =
    typeof front === 'object' && front !== null && !Array.isArray(front)
      ? (front as Record<string, unknown>)
      : {};
  const workKind = frontMap['kind'] === 'series' ? 'series' : 'single';
  const assetId = typeof frontMap['assetId'] === 'string' ? frontMap['assetId'] : null;

  const pages = await scanPages(root);
  const referencingPageIds = sortedUnique(
    pages.filter((page) => page.fixedWorkIds.includes(input.id)).map((page) => page.id),
  );
  if (referencingPageIds.length > 0) {
    return {
      ok: false,
      reason: 'referenced-by-page',
      path: sourceRelative,
      references: emptyReferencesExcept({ pageIds: referencingPageIds }),
    };
  }

  const collectionsResult = await readCollections(root);
  if (!collectionsResult.ok) {
    return { ok: false, reason: 'unreadable', path: collectionsResult.path };
  }
  const owningCollections = collectionsResult.collections.filter((entry) =>
    entry.workIds.includes(input.id),
  );

  // —— 落点：组照成员优先（ADR-0038 §2.4），否则所属合集 ——
  let landingTargetId: string | null = null;
  if (workKind === 'single' && assetId !== null) {
    landingTargetId = await findSeriesOwningAsset(root, assetId);
  }
  if (landingTargetId === null && owningCollections.length > 0) {
    landingTargetId = owningCollections[0]?.id ?? null;
  }

  // —— 前置健康检查：先确认 manifest 未损坏，再动盘 ——
  await ensureManifestHealthy(root);
  const collectionsFile = collectionsFilePath(root);
  const prevCollections =
    owningCollections.length > 0 ? await readOptionalFileUtf8(collectionsFile) : null;

  const gitignoreChanged = await ensureTrashGitignoreLine(root);
  const changedPaths: string[] = [];
  if (gitignoreChanged) {
    changedPaths.push(GITIGNORE_FILE_NAME);
  }

  const trashDir = trashContentEntityPath(root, 'works');
  const targetFile = join(trashDir, `${input.id}.md`);
  try {
    await mkdir(trashDir, { recursive: true });
    await renameWithRetry(sourceFile, targetFile);
  } catch (error) {
    return { ok: false, reason: 'unreadable', path: sourceRelative, ...detail(error) };
  }
  changedPaths.push(sourceRelative);

  if (owningCollections.length > 0) {
    const owningIds = new Set(owningCollections.map((entry) => entry.id));
    // 重写以原条目为底（保留 order 等全部字段），只把本作品从 workIds 里摘掉。
    const remaining = collectionsResult.collections.map((entry) =>
      owningIds.has(entry.id)
        ? { ...entry.raw, workIds: entry.workIds.filter((workId) => workId !== input.id) }
        : entry.raw,
    );
    try {
      await writeTextAtomic(collectionsFile, canonicalJson(remaining));
    } catch (error) {
      await renameWithRetry(targetFile, sourceFile).catch(() => undefined);
      return {
        ok: false,
        reason: 'unreadable',
        path: toPosix(relative(root, collectionsFile)),
        ...detail(error),
      };
    }
    changedPaths.push(toPosix(relative(root, collectionsFile)));
  }

  const trashRelative = toPosix(relative(root, targetFile));
  const references: TrashReferences = {
    collectionIds: sortedUnique(owningCollections.map((entry) => entry.id)),
    pageIds: [],
    workIds: [],
    childCollectionIds: [],
    childPageIds: [],
    navigationSlots: [],
  };
  const outcome = outcomeOf(
    'work',
    input,
    sourceRelative,
    trashRelative,
    title,
    references.collectionIds,
    references,
    { kind: 'origin', targetId: landingTargetId },
    changedPaths,
  );
  try {
    await appendTrashManifest(root, entryOf(outcome.record));
  } catch (error) {
    if (prevCollections !== null) {
      await restoreOptionalFileUtf8(collectionsFile, prevCollections);
    }
    await renameWithRetry(targetFile, sourceFile).catch(() => undefined);
    throw error;
  }
  return { ok: true, record: outcome.record };
}

/**
 * 删合集（ADR-0037 §2.3 ⑥）：有子合集或仍被 `follow` 引用 → 拒绝；成功 = `collections.json`
 * 移除条目 + 单实体快照落 `.trash/content/collections/<id>.json`；成员作品原地保留，
 * `detached` 列出原 `workIds`；不级联（D-131）。落点回父合集（根合集为 `null`）。
 */
export async function moveCollectionToTrash(
  root: string,
  input: TrashInput,
): Promise<TrashOutcome> {
  if (!idIsShaped(input.id)) {
    return { ok: false, reason: 'not-found', path: '' };
  }
  const collectionsFile = collectionsFilePath(root);
  const collectionsRelative = toPosix(relative(root, collectionsFile));
  const collectionsResult = await readCollections(root);
  if (!collectionsResult.ok) {
    return { ok: false, reason: 'unreadable', path: collectionsResult.path };
  }
  const target = collectionsResult.collections.find((entry) => entry.id === input.id);
  if (target === undefined) {
    return { ok: false, reason: 'not-found', path: collectionsRelative };
  }

  const childCollectionIds = sortedUnique(
    collectionsResult.collections
      .filter((entry) => entry.parentId === input.id)
      .map((entry) => entry.id),
  );
  if (childCollectionIds.length > 0) {
    return {
      ok: false,
      reason: 'has-children',
      path: collectionsRelative,
      references: emptyReferencesExcept({ childCollectionIds }),
    };
  }

  const pages = await scanPages(root);
  const referencingPageIds = sortedUnique(
    pages.filter((page) => page.followCollectionIds.includes(input.id)).map((page) => page.id),
  );
  if (referencingPageIds.length > 0) {
    return {
      ok: false,
      reason: 'referenced-by-page',
      path: collectionsRelative,
      references: emptyReferencesExcept({ pageIds: referencingPageIds }),
    };
  }

  // —— 前置健康检查：先确认 manifest 未损坏，再动盘 ——
  await ensureManifestHealthy(root);
  const prevCollections = await readOptionalFileUtf8(collectionsFile);

  const gitignoreChanged = await ensureTrashGitignoreLine(root);
  const changedPaths: string[] = [];
  if (gitignoreChanged) {
    changedPaths.push(GITIGNORE_FILE_NAME);
  }

  const trashDir = trashContentEntityPath(root, 'collections');
  const snapshotFile = join(trashDir, `${input.id}.json`);
  const prevSnapshot = await readOptionalFileUtf8(snapshotFile);
  try {
    await mkdir(trashDir, { recursive: true });
    await writeTextAtomic(snapshotFile, canonicalJson(target.raw));
  } catch (error) {
    return { ok: false, reason: 'unreadable', path: collectionsRelative, ...detail(error) };
  }
  try {
    await writeTextAtomic(
      collectionsFile,
      canonicalJson(
        collectionsResult.collections
          .filter((entry) => entry.id !== input.id)
          .map((entry) => entry.raw),
      ),
    );
  } catch (error) {
    await restoreOptionalFileUtf8(snapshotFile, prevSnapshot);
    if (!prevSnapshot.existed) {
      const { unlink } = await import('node:fs/promises');
      await unlink(snapshotFile).catch(() => undefined);
    }
    return { ok: false, reason: 'unreadable', path: collectionsRelative, ...detail(error) };
  }
  changedPaths.push(collectionsRelative);

  const references: TrashReferences = {
    collectionIds: [],
    pageIds: [],
    workIds: sortedUnique(target.workIds),
    childCollectionIds: [],
    childPageIds: [],
    navigationSlots: [],
  };
  const outcome = outcomeOf(
    'collection',
    input,
    collectionsRelative,
    toPosix(relative(root, snapshotFile)),
    target.name,
    references.workIds,
    references,
    { kind: 'origin', targetId: target.parentId },
    changedPaths,
  );
  try {
    await appendTrashManifest(root, entryOf(outcome.record));
  } catch (error) {
    await restoreOptionalFileUtf8(collectionsFile, prevCollections);
    if (prevSnapshot.existed) {
      await restoreOptionalFileUtf8(snapshotFile, prevSnapshot);
    } else {
      const { unlink } = await import('node:fs/promises');
      await unlink(snapshotFile).catch(() => undefined);
    }
    throw error;
  }
  return { ok: true, record: outcome.record };
}

/**
 * 删页面：文件移入 `.trash/content/pages/`；`project.json` 里指向它的导航条目同步移除
 * （I-10 不允许悬空 `pageId`，被移除的槽位下标记进 `references.navigationSlots`）；
 * `project.addresses` 条目保留（ADR-0038 §2.4）。落点 = 「此页已撤下」说明页
 * （复用 `build-output.md` §9 的 `withdrawn` 语义，无去向按钮）。
 *
 * 命令面没有页面删除（ADR-0037），本函数是写路径层的能力（Studio / 后续批次消费）；
 * 前置拦截只有「不存在」。首页（`kind: 'home'`）不在写路径层拦——契约没有这条授权，
 * 是否拒绝属产品判断，见手记待拍板。
 */
export async function movePageToTrash(root: string, input: TrashInput): Promise<TrashOutcome> {
  if (!idIsShaped(input.id)) {
    return { ok: false, reason: 'not-found', path: '' };
  }
  const sourceFile = join(pagesDirPath(root), `${input.id}.md`);
  const sourceRelative = toPosix(relative(root, sourceFile));
  if (!(await fileExists(sourceFile))) {
    return { ok: false, reason: 'not-found', path: sourceRelative };
  }

  let text: string;
  try {
    text = await readFile(sourceFile, 'utf8');
  } catch {
    return { ok: false, reason: 'unreadable', path: sourceRelative };
  }
  const front = readFrontMatter(text);
  const title = titleOfFrontmatter(front);

  const pages = await scanPages(root);
  const referencingPageIds = sortedUnique(
    pages.filter((page) => page.catalogPageTargets.includes(input.id)).map((page) => page.id),
  );
  const childPageIds = sortedUnique(
    pages.filter((page) => page.parentId === input.id).map((page) => page.id),
  );

  // —— 导航条目要同步移除（I-10）；`project.json` 走既有读写，形状不合法就不动 ——
  const projectResult = await readProjectDocument(root);
  if (!projectResult.ok) {
    return {
      ok: false,
      reason: 'unreadable',
      path: toPosix(relative(root, projectFilePath(root))),
    };
  }
  const project = projectResult.value.value;
  const navigationSlots: number[] = [];
  project.navigation.forEach((entry, index) => {
    if (entry.pageId === input.id) {
      navigationSlots.push(index);
    }
  });

  // —— 前置健康检查：先确认 manifest 未损坏，再动盘 ——
  await ensureManifestHealthy(root);
  const projectFile = projectFilePath(root);
  const prevProject = navigationSlots.length > 0 ? await readOptionalFileUtf8(projectFile) : null;

  const gitignoreChanged = await ensureTrashGitignoreLine(root);
  const changedPaths: string[] = [];
  if (gitignoreChanged) {
    changedPaths.push(GITIGNORE_FILE_NAME);
  }

  const trashDir = trashContentEntityPath(root, 'pages');
  const targetFile = join(trashDir, `${input.id}.md`);
  try {
    await mkdir(trashDir, { recursive: true });
    await renameWithRetry(sourceFile, targetFile);
  } catch (error) {
    return { ok: false, reason: 'unreadable', path: sourceRelative, ...detail(error) };
  }
  changedPaths.push(sourceRelative);

  if (navigationSlots.length > 0) {
    try {
      const navigation = project.navigation.filter((entry) => entry.pageId !== input.id);
      if (project.schemaVersion === 2) await writeProjectV2(root, { ...project, navigation });
      else await writeProject(root, { ...project, navigation });
    } catch (error) {
      await renameWithRetry(targetFile, sourceFile).catch(() => undefined);
      return {
        ok: false,
        reason: 'unreadable',
        path: toPosix(relative(root, projectFile)),
        ...detail(error),
      };
    }
    changedPaths.push(toPosix(relative(root, projectFile)));
  }

  const references: TrashReferences = {
    collectionIds: [],
    pageIds: referencingPageIds,
    workIds: [],
    childCollectionIds: [],
    childPageIds,
    navigationSlots,
  };
  const outcome = outcomeOf(
    'page',
    input,
    sourceRelative,
    toPosix(relative(root, targetFile)),
    title,
    [],
    references,
    { kind: 'withdrawn-page' },
    changedPaths,
  );
  try {
    await appendTrashManifest(root, entryOf(outcome.record));
  } catch (error) {
    if (prevProject !== null) {
      await restoreOptionalFileUtf8(projectFile, prevProject);
    }
    await renameWithRetry(targetFile, sourceFile).catch(() => undefined);
    throw error;
  }
  return { ok: true, record: outcome.record };
}

/** —— 以下是与删除配套的只读扫描（牵连清单 / 落点共用一套读取） —— */

interface ScannedPage {
  readonly id: string;
  readonly parentId: string | null;
  /** 模块 `fixed` 模式引用的作品 id。 */
  readonly fixedWorkIds: readonly string[];
  /** 模块 `follow` 模式引用的合集 id。 */
  readonly followCollectionIds: readonly string[];
  /** 目录项目标指向的页面 id。 */
  readonly catalogPageTargets: readonly string[];
}

interface ScannedCollection {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly workIds: readonly string[];
  /**
   * 原条目（未挑拣）：快照与 `collections.json` 重写都以它为准——契约外的未知字段
   * 与 `order` 等不能因为一次删除而消失。
   */
  readonly raw: Record<string, unknown>;
}

/**
 * 容错扫页面：解析不了的文件跳过（它不参与牵连判定，也不拦删除——删除坏文件是正当
 * 需求，与 Studio 的容错读同口径，ADR-0023）。
 */
async function scanPages(root: string): Promise<ScannedPage[]> {
  const dir = pagesDirPath(root);
  const result: ScannedPage[] = [];
  for (const file of await listMarkdownFiles(dir)) {
    let text: string;
    try {
      text = await readFile(join(dir, file), 'utf8');
    } catch {
      continue;
    }
    const front = readFrontMatter(text);
    if (typeof front !== 'object' || front === null || Array.isArray(front)) {
      continue;
    }
    const map = front as Record<string, unknown>;
    const id = typeof map['id'] === 'string' ? map['id'] : file.slice(0, -'.md'.length);
    const modules = Array.isArray(map['modules']) ? map['modules'] : [];
    const fixedWorkIds: string[] = [];
    const followCollectionIds: string[] = [];
    const catalogPageTargets: string[] = [];
    const layout = map['layout'];
    if (typeof layout === 'object' && layout !== null && !Array.isArray(layout)) {
      const blocks = (layout as Record<string, unknown>)['blocks'];
      if (Array.isArray(blocks)) {
        for (const block of blocks) {
          if (typeof block !== 'object' || block === null || Array.isArray(block)) {
            continue;
          }
          const blockMap = block as Record<string, unknown>;
          const bindings = blockMap['bindings'];
          if (typeof bindings === 'object' && bindings !== null && !Array.isArray(bindings)) {
            for (const binding of Object.values(bindings as Record<string, unknown>)) {
              if (typeof binding !== 'object' || binding === null || Array.isArray(binding)) {
                continue;
              }
              const b = binding as Record<string, unknown>;
              if (b['type'] === 'collection' && typeof b['collectionId'] === 'string') {
                followCollectionIds.push(b['collectionId']);
              } else if (b['type'] === 'works' && Array.isArray(b['workIds'])) {
                fixedWorkIds.push(
                  ...b['workIds'].filter((wid): wid is string => typeof wid === 'string'),
                );
              } else if (b['type'] === 'entity-field' && typeof b['id'] === 'string') {
                if (b['entity'] === 'work') fixedWorkIds.push(b['id']);
                if (b['entity'] === 'page') catalogPageTargets.push(b['id']);
              } else if (b['type'] === 'links' && Array.isArray(b['entries'])) {
                for (const entry of b['entries']) {
                  if (typeof entry !== 'object' || entry === null) continue;
                  const target = (entry as Record<string, unknown>)['target'];
                  if (typeof target !== 'object' || target === null) continue;
                  const t = target as Record<string, unknown>;
                  if (t['type'] === 'work' && typeof t['workId'] === 'string') {
                    fixedWorkIds.push(t['workId']);
                  } else if (
                    (t['type'] === 'page' || t['type'] === 'block-anchor') &&
                    typeof t['pageId'] === 'string'
                  ) {
                    catalogPageTargets.push(t['pageId']);
                  }
                }
              }
            }
          }
          const blockLink = blockMap['blockLink'];
          if (typeof blockLink === 'object' && blockLink !== null && !Array.isArray(blockLink)) {
            const linkTarget = (blockLink as Record<string, unknown>)['target'];
            if (typeof linkTarget === 'object' && linkTarget !== null) {
              const t = linkTarget as Record<string, unknown>;
              if (t['type'] === 'work' && typeof t['workId'] === 'string') {
                fixedWorkIds.push(t['workId']);
              } else if (
                (t['type'] === 'page' || t['type'] === 'block-anchor') &&
                typeof t['pageId'] === 'string'
              ) {
                catalogPageTargets.push(t['pageId']);
              }
            }
          }
          if (
            blockMap['source'] === 'system' &&
            blockMap['blockId'] === 'system.legacy-module' &&
            typeof blockMap['legacyPayload'] === 'object' &&
            blockMap['legacyPayload'] !== null &&
            !Array.isArray(blockMap['legacyPayload'])
          ) {
            modules.push(blockMap['legacyPayload']);
          }
        }
      }
    }
    for (const module of modules) {
      if (typeof module !== 'object' || module === null) {
        continue;
      }
      const moduleMap = module as Record<string, unknown>;
      if (moduleMap['type'] === 'catalog') {
        const entries = Array.isArray(moduleMap['entries']) ? moduleMap['entries'] : [];
        for (const entry of entries) {
          if (typeof entry !== 'object' || entry === null) {
            continue;
          }
          const target = (entry as Record<string, unknown>)['target'];
          if (
            typeof target === 'object' &&
            target !== null &&
            (target as Record<string, unknown>)['kind'] === 'page' &&
            typeof (target as Record<string, unknown>)['pageId'] === 'string'
          ) {
            catalogPageTargets.push((target as Record<string, unknown>)['pageId'] as string);
          }
        }
        continue;
      }
      const source = moduleMap['source'];
      if (typeof source !== 'object' || source === null) {
        continue;
      }
      const sourceMap = source as Record<string, unknown>;
      if (sourceMap['mode'] === 'fixed' && Array.isArray(sourceMap['workIds'])) {
        fixedWorkIds.push(
          ...sourceMap['workIds'].filter((id): id is string => typeof id === 'string'),
        );
      }
      if (sourceMap['mode'] === 'follow' && typeof sourceMap['collectionId'] === 'string') {
        followCollectionIds.push(sourceMap['collectionId']);
      }
    }
    result.push({
      id,
      parentId: typeof map['parentId'] === 'string' ? map['parentId'] : null,
      fixedWorkIds,
      followCollectionIds,
      catalogPageTargets,
    });
  }
  return result;
}

/** 读 `collections.json`：文件不存在当空表；JSON 损坏按不可读拒绝（不清空、不猜）。 */
async function readCollections(
  root: string,
): Promise<{ ok: true; collections: ScannedCollection[] } | { ok: false; path: string }> {
  let text: string;
  try {
    text = await readFile(collectionsFilePath(root), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ok: true, collections: [] };
    }
    return { ok: false, path: toPosix(relative(root, collectionsFilePath(root))) };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/u, ''));
  } catch {
    return { ok: false, path: toPosix(relative(root, collectionsFilePath(root))) };
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, path: toPosix(relative(root, collectionsFilePath(root))) };
  }
  const collections: ScannedCollection[] = [];
  for (const entry of parsed) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const map = entry as Record<string, unknown>;
    if (typeof map['id'] !== 'string') {
      continue;
    }
    collections.push({
      id: map['id'],
      parentId: typeof map['parentId'] === 'string' ? map['parentId'] : null,
      name: typeof map['name'] === 'string' ? map['name'] : '',
      workIds: Array.isArray(map['workIds'])
        ? map['workIds'].filter((id): id is string => typeof id === 'string')
        : [],
      raw: map,
    });
  }
  return { ok: true, collections };
}

/**
 * 找包含该素材的组照（落点用，ADR-0038 §2.4「曾是组照成员则指向组照页」）：
 * 组照 `members` 是 asset id（`data-model.md` §5），与单图作品的 `assetId` 同一命名空间。
 * 多个命中取文件名序第一个（规格未定，见手记）。
 */
async function findSeriesOwningAsset(root: string, assetId: string): Promise<string | null> {
  const dir = worksDirPath(root);
  for (const file of await listMarkdownFiles(dir)) {
    let text: string;
    try {
      text = await readFile(join(dir, file), 'utf8');
    } catch {
      continue;
    }
    const front = readFrontMatter(text);
    if (typeof front !== 'object' || front === null || Array.isArray(front)) {
      continue;
    }
    const map = front as Record<string, unknown>;
    if (map['kind'] !== 'series' || !Array.isArray(map['members'])) {
      continue;
    }
    if (map['members'].includes(assetId)) {
      return typeof map['id'] === 'string' ? map['id'] : file.slice(0, -'.md'.length);
    }
  }
  return null;
}

/** IO 异常的一行摘要（只进调试，不进用户文案——AGENTS.md 红线 3）。 */
function detail(error: unknown): { readonly detail: string } {
  return { detail: errorMessage(error) };
}
