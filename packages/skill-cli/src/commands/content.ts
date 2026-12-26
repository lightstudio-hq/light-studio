/**
 * `psb content` 的八个动作（ADR-0037 §2.3 ①–⑥⑪⑫，skill-commands.md §2.1）。
 *
 * 四条硬规则贯穿本文件：
 * 1. **零文本**（ADR-0037 §2.2）：参数只收 id / 枚举 / 数字 / 路径；CLI 补的缺省只有占位
 *    （新作品「未命名作品」、新合集「未命名合集」），绝不产出会印在站上的文案；
 * 2. **复用 `@psb/project-io` 的写路径**（ADR-0032 判据 2）：删除走 `moveWorkToTrash` /
 *    `moveCollectionToTrash`，撤下/取回三类实体走 `setPageWithdrawn` /
 *    `setWorkWithdrawn` / `setCollectionWithdrawn`（ADR-0041 §2.2 / D-179），文件写走
 *    `writeTextAtomic` / `writeFrontMatter`，`project.json` 走 `readProject` /
 *    `writeProject`——不另写一套；
 * 3. **参数错一律退出码 2**（`usage` / `precondition`）；引用断链用既有诊断 code + 退出码 1
 *    （`work.missing` / `collection.delete_blocked_by_page` / `collection.has_children`）；
 * 4. **写入动作取 `.lock`**（§4.2 顺序：版本门 → 项目根 → 锁），读命令一个字节都不写。
 */

import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import {
  CollectionSchema,
  WorkSchema,
  type Asset,
  type Collection,
  type Page,
  type PageV2,
  type Work,
} from '@psb/core-schema';
import {
  canonicalJson,
  collectionsFilePath,
  isProjectRoot,
  moveCollectionToTrash,
  moveWorkToTrash,
  pagesDirPath,
  readFrontMatter,
  readPageDocuments,
  readSchemaVersion,
  readTrashManifest,
  setPageWithdrawn,
  setCollectionWithdrawn,
  setWorkWithdrawn,
  trashManifestPath,
  writeFrontMatter,
  writeTextAtomic,
  type TrashRecord,
} from '@psb/project-io';

import type { ContentArgs, GlobalArgs } from '../args.js';
import {
  envError,
  internalError,
  preconditionError,
  schemaError,
  usageError,
  versionError,
  type CliFailure,
} from '../errors.js';
import { withWriteLock } from '../lock.js';
import { collectBlockReferences } from '@psb/compose';
import { checkBlockDeletion } from '@psb/checks';
import {
  loadBlockContent,
  loadBlockContentTolerant,
  loadContentTolerant,
  loadLayers,
  loadLayersTolerant,
  readBlockProject,
  versionGate,
} from '../project.js';
import {
  cliSourceWriteGate,
  collectionBlockedByPageDiagnostic,
  collectionHasChildrenDiagnostic,
  commitChanges,
  ioFailureOf,
  pendingHistoryGate,
  workMissingDiagnostics,
} from './content-shared.js';
import { failed, succeeded, type CommandContext, type CommandOutcome } from '../types.js';

/** 目录卡的条目（ADR-0037 §2.3 ①：`{ id, kind, title, ownership, status, path }`）。 */
export interface ContentListItem {
  readonly id: string;
  /** `work` = 单图，`series` = 组照；与 `--type` 的四值枚举同集。 */
  readonly kind: 'work' | 'series' | 'collection' | 'page';
  readonly title: string;
  /** work：所属合集 id 列表；collection：父合集 id（根为 null）；page：父页 id。 */
  readonly ownership: readonly string[] | string | null;
  /** `withdrawn` 是三类实体共用的状态字段（ADR-0041 / D-179）；`hidden` 预留未用。 */
  readonly status: 'normal' | 'withdrawn' | 'hidden';
  /** 相对项目根的 POSIX 路径。 */
  readonly path: string;
}

/** ① 坏文件条目（不产诊断 code，`reason` 是机器 key）。 */
export interface ContentBrokenItem {
  readonly path: string;
  readonly reason: string;
}

export async function runContent(
  ctx: CommandContext,
  input: { readonly global: GlobalArgs; readonly content: ContentArgs },
): Promise<CommandOutcome> {
  switch (input.content.action) {
    case 'list':
      return runList(ctx, input.global, input.content.list);
    case 'show':
      return runShow(ctx, input.global, input.content.show);
    case 'work create':
      return runWorkCreate(ctx, input.global, input.content.workCreate);
    case 'work delete':
      return runWorkDelete(ctx, input.global, input.content.workDelete);
    case 'collection create':
      return runCollectionCreate(ctx, input.global, input.content.collectionCreate);
    case 'collection delete':
      return runCollectionDelete(ctx, input.global, input.content.collectionDelete);
    case 'hide':
      return runHideOrRestore(ctx, input.global, input.content.hide, true);
    case 'restore':
      return runHideOrRestore(ctx, input.global, input.content.restore, false);
  }
}

/** 人读进度只走 stderr，且 `--quiet` 关闭（§3.2）。 */
function note(ctx: CommandContext, global: GlobalArgs, text: string): void {
  if (!global.quiet) {
    ctx.deps.stderr(`psb: ${text}\n`);
  }
}

type GateResult =
  | { readonly ok: true; readonly block: boolean }
  | { readonly ok: false; readonly failure: CliFailure };

/**
 * 读命令的共同前置：版本门（§4.2 第 1 步对读写都生效）。
 *
 * W16 F1-02 起 v2 可读：按 `block` 标记走 v2 读盘层；v1 保持原路径；
 * 版本高于 2 仍退出码 6（`supported` 写本命令支持的 2，不抬高全局常量）。
 */
async function readGate(root: string): Promise<GateResult> {
  const found = await readSchemaVersion(root);
  if (found !== null && found > 2) {
    return { ok: false, failure: versionError({ found, supported: 2 }) };
  }
  if (!(await isProjectRoot(root))) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }
  return { ok: true, block: found === 2 };
}

/**
 * 写命令的共同前置：v1 走原 `versionGate`；v2 只接受合法 `project.json`（缺 `site.styleFamily`
 * 等形状问题在取锁前返回 schema 失败）。未知版本（>2）与 v1 一样不写盘。
 */
async function writeGate(root: string): Promise<GateResult> {
  const found = await readSchemaVersion(root);
  if (found !== null && found > 2) {
    return { ok: false, failure: versionError({ found, supported: 2 }) };
  }
  if (found === 2) {
    const project = await readBlockProject(root);
    if (!project.ok) {
      return { ok: false, failure: project.failure };
    }
  } else {
    const gate = await versionGate(root);
    if (gate !== null) {
      return { ok: false, failure: gate };
    }
  }
  if (!(await isProjectRoot(root))) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }
  return { ok: true, block: found === 2 };
}

/** v1 `Page` 与 v2 `PageV2` 在目录卡里只用到这四个字段。 */
interface ContentListPage {
  readonly id: string;
  readonly title: string;
  readonly parentId: string | null;
  readonly withdrawn: boolean;
}

interface ContentListSource {
  readonly works: readonly Work[];
  readonly collections: readonly Collection[];
  readonly pages: readonly ContentListPage[];
}

/** 目录卡条目构造：v1 / v2 同形，只有页面来源不同。 */
function buildContentList(source: ContentListSource): ContentListItem[] {
  const owningCollections = new Map<string, string[]>();
  for (const collection of source.collections) {
    for (const workId of collection.workIds) {
      const list = owningCollections.get(workId);
      if (list === undefined) {
        owningCollections.set(workId, [collection.id]);
      } else {
        list.push(collection.id);
      }
    }
  }

  const all: ContentListItem[] = [];
  for (const work of source.works) {
    all.push({
      id: work.id,
      kind: work.kind === 'series' ? 'series' : 'work',
      title: work.title,
      ownership: owningCollections.get(work.id) ?? [],
      status: work.withdrawn ? 'withdrawn' : 'normal',
      path: `content/works/${work.id}.md`,
    });
  }
  for (const collection of source.collections) {
    all.push({
      id: collection.id,
      kind: 'collection',
      title: collection.name,
      ownership: collection.parentId,
      status: collection.withdrawn ? 'withdrawn' : 'normal',
      path: 'content/collections.json',
    });
  }
  for (const page of source.pages) {
    all.push({
      id: page.id,
      kind: 'page',
      title: page.title,
      ownership: page.parentId,
      status: page.withdrawn ? 'withdrawn' : 'normal',
      path: `content/pages/${page.id}.md`,
    });
  }
  return all;
}

/**
 *
 * 容错读盘（ADR-0023 口径）：坏文件跳过、列在 `broken` 末尾并计数，不让一个好文件
 * 拖垮整张目录。游标是**不透明**的分页偏移：仅原样回传给下一页，格式不进契约。
 */
async function runList(
  ctx: CommandContext,
  global: GlobalArgs,
  args: ContentArgs['list'],
): Promise<CommandOutcome> {
  if (args === undefined) {
    return failed(internalError('content.list.args'));
  }
  const root = global.root;
  const gate = await readGate(root);
  if (!gate.ok) {
    return failed(gate.failure);
  }
  const loaded = gate.block ? await loadBlockContentTolerant(root) : await loadLayersTolerant(root);
  if (!loaded.ok) {
    return failed(loaded.failure);
  }
  const layers = 'layers' in loaded ? loaded.layers : loaded.value;
  const { issues } = loaded;

  const all = buildContentList(layers);

  const items = args.type === undefined ? all : all.filter((item) => item.kind === args.type);

  // 游标 = 已跳过的条数（十进制串）。不透明指的是「调用方不得解释它」，不是「可以乱填」。
  let offset = 0;
  if (args.cursor !== undefined) {
    if (!/^\d+$/u.test(args.cursor)) {
      return failed(
        usageError({ arg: '--cursor', expected: '上一次返回的 nextCursor', received: args.cursor }),
      );
    }
    offset = Number.parseInt(args.cursor, 10);
  }
  const page = items.slice(offset, offset + args.limit);
  const nextOffset = offset + args.limit;
  const nextCursor = nextOffset < items.length ? String(nextOffset) : undefined;

  const broken: ContentBrokenItem[] = issues.map((issue) => ({
    path: issue.sourceFile,
    reason: 'schema',
  }));

  note(
    ctx,
    global,
    `content list：${page.length}/${items.length} 项${broken.length > 0 ? `，${broken.length} 个坏文件` : ''}`,
  );
  return succeeded({
    items: page,
    broken,
    brokenCount: broken.length,
    ...(nextCursor === undefined ? {} : { nextCursor }),
  });
}

/** `content show` 的 `--type` 四值枚举。 */
type ShowType = NonNullable<ContentArgs['show']>['type'];

/** v1 / v2 内容层只共用这三个字段的查找，避免把两套页面类型拉进同一个联合。 */
function findContentEntity(
  layers: {
    readonly works: readonly Work[];
    readonly collections: readonly Collection[];
    readonly pages: readonly { readonly id: string }[];
  },
  type: ShowType,
  id: string,
): Work | Collection | { readonly id: string } | undefined {
  if (type === 'work') {
    return layers.works.find((work) => work.id === id && work.kind === 'single');
  }
  if (type === 'series') {
    return layers.works.find((work) => work.id === id && work.kind === 'series');
  }
  if (type === 'collection') {
    return layers.collections.find((collection) => collection.id === id);
  }
  return layers.pages.find((page) => page.id === id);
}

/** v1 引用通道：页面模块的 `catalog` / `fixed` / `follow`。 */
function collectV1ReferencedBy(
  pages: readonly Page[],
  type: ShowType,
  id: string,
): { pageId: string; moduleIndex: number }[] {
  const referencedBy: { pageId: string; moduleIndex: number }[] = [];
  for (const page of pages) {
    page.modules.forEach((module, moduleIndex) => {
      const hit =
        module.type === 'catalog'
          ? type === 'page' &&
            module.entries.some(
              (entry) => entry.target.kind === 'page' && entry.target.pageId === id,
            )
          : module.source.mode === 'fixed'
            ? (type === 'work' || type === 'series') && module.source.workIds.includes(id)
            : type === 'collection' && module.source.collectionId === id;
      if (hit) {
        referencedBy.push({ pageId: page.id, moduleIndex });
      }
    });
  }
  return referencedBy;
}

/**
 * v2 引用通道：`collectBlockReferences` 的 bindings / legacy-module，`moduleIndex` 取
 * block 在 `page.layout.blocks` 里的下标，保持既有输出形状；同页同块只报一次。
 */
function collectV2ReferencedBy(
  pages: readonly PageV2[],
  type: ShowType,
  id: string,
): { pageId: string; moduleIndex: number }[] {
  const expected = type === 'series' ? 'work' : type;
  const blockIndex = new Map(
    pages.map((page) => [
      page.id,
      new Map(page.layout.blocks.map((block, index) => [block.instanceId, index])),
    ]),
  );
  const seen = new Set<string>();
  const referencedBy: { pageId: string; moduleIndex: number }[] = [];
  for (const reference of collectBlockReferences(pages)) {
    if (reference.kind !== expected || reference.entityId !== id) {
      continue;
    }
    const moduleIndex = blockIndex.get(reference.pageId)?.get(reference.instanceId);
    if (moduleIndex === undefined) {
      continue;
    }
    const key = `${reference.pageId}:${String(moduleIndex)}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    referencedBy.push({ pageId: reference.pageId, moduleIndex });
  }
  return referencedBy;
}

/**
 * ② `content show`：单实体完整 JSON + 源文件路径 + 引用它的页面（只读）。
 *
 * 引用通道与删除拦截同源：work 是页面模块 `fixed` 的 `workIds`（data-model.md §6.3
 * 页面引用作品的唯一通道）；collection 是 `follow`；page 是目录项 `target.kind='page'`。
 */
async function runShow(
  ctx: CommandContext,
  global: GlobalArgs,
  args: ContentArgs['show'],
): Promise<CommandOutcome> {
  if (args === undefined) {
    return failed(internalError('content.show.args'));
  }
  const root = global.root;
  const gate = await readGate(root);
  if (!gate.ok) {
    return failed(gate.failure);
  }
  const loaded = gate.block ? await loadBlockContentTolerant(root) : await loadLayersTolerant(root);
  if (!loaded.ok) {
    return failed(loaded.failure);
  }
  const layers = 'layers' in loaded ? loaded.layers : loaded.value;

  const sourcePathOf =
    args.type === 'collection'
      ? 'content/collections.json'
      : `content/${args.type === 'page' ? 'pages' : 'works'}/${args.id}.md`;

  const entity: unknown = findContentEntity(layers, args.type, args.id);

  if (entity === undefined) {
    return failed(preconditionError('not-found', sourcePathOf));
  }

  const referencedBy = gate.block
    ? collectV2ReferencedBy(layers.pages as readonly PageV2[], args.type, args.id)
    : collectV1ReferencedBy(layers.pages as readonly Page[], args.type, args.id);

  note(ctx, global, `content show：${sourcePathOf}，被 ${referencedBy.length} 个页面引用`);
  return succeeded({ entity, sourcePath: sourcePathOf, referencedBy });
}

/**
 * ③ `content work create`：由素材 id 建作品骨架（写入命令，取锁 + 一次提交）。
 *
 * 1 个素材 = `single`，多个 = `series`（顺序即参数顺序）。缺省标题「未命名作品」是
 * ADR-0037 §2.2 明文允许的占位，不是文案。集合关系落 `collections.json` 的 `workIds`。
 */
async function runWorkCreate(
  ctx: CommandContext,
  global: GlobalArgs,
  args: ContentArgs['workCreate'],
): Promise<CommandOutcome> {
  if (args === undefined) {
    return failed(internalError('content.workCreate.args'));
  }
  // 收进 const：TS 的收窄不跨异步闭包持久；`assets` 在类型上是可选（解析层已保证有值），
  // 闭包里再守一次，既满足编译器也不改变契约行为。
  const params = args;
  const root = global.root;
  const gate = await writeGate(root);
  if (!gate.ok) {
    return failed(gate.failure);
  }

  const locked = await withWriteLock(
    root,
    {
      appVersion: ctx.deps.appVersion,
      ...(global.session === undefined ? {} : { sessionId: global.session }),
    },
    {
      waitSeconds: global.waitSeconds,
      ...(gate.block ? { purpose: 'block-project' as const } : {}),
    },
    async () => {
      const sourceGate = await cliSourceWriteGate(root);
      if (sourceGate !== null) {
        return { failure: sourceGate };
      }
      // 待对齐状态必须先验证遗留、再自愈；冲突时在任何文件写入之前阻断。
      const pendingGate = await pendingHistoryGate(root);
      if (pendingGate !== null) {
        return { failure: pendingGate };
      }
      let collections: readonly Collection[];
      let assetRecords: readonly Asset[];
      if (gate.block) {
        // 作品骨架与页面无关：v2 只严格校验 project / works / collections / assets。
        const loaded = await loadBlockContent(root, { includePages: false });
        if (!loaded.ok) {
          return { failure: loaded.failure };
        }
        collections = loaded.value.collections;
        assetRecords = loaded.value.assets;
      } else {
        const loaded = await loadLayers(root);
        if (!loaded.ok) {
          return { failure: loaded.failure };
        }
        collections = loaded.value.collections;
        assetRecords = loaded.value.assets;
      }
      const collection = collections.find((entry) => entry.id === params.collection);
      if (collection === undefined) {
        return {
          failure: preconditionError('not-found', 'content/collections.json'),
        };
      }
      const knownAssets = new Set(assetRecords.map((asset) => asset.id));
      const assets = params.assets ?? [];
      const missing = assets.filter((assetId) => !knownAssets.has(assetId));
      if (missing.length > 0) {
        return { failure: preconditionError('not-found', 'content/assets.json') };
      }

      const id = ctx.deps.newId();
      // `withdrawn: false`：新建作品不撤下（ADR-0041 / D-179 的字段进骨架，缺省同 schema default）。
      const work: Work =
        assets.length === 1
          ? {
              id,
              kind: 'single',
              title: '未命名作品',
              text: {},
              customFields: [],
              createdAt: ctx.deps.now().toISOString(),
              withdrawn: false,
              assetId: assets[0] ?? id,
            }
          : {
              id,
              kind: 'series',
              title: '未命名作品',
              text: {},
              customFields: [],
              createdAt: ctx.deps.now().toISOString(),
              withdrawn: false,
              members: [...assets],
              coverAssetId: null,
              sceneNotes: {},
            };
      const parsed = WorkSchema.safeParse(work);
      if (!parsed.success) {
        return { failure: internalError('content.workCreate.skeleton') };
      }

      const workRelative = `content/works/${id}.md`;
      try {
        await writeTextAtomic(
          join(root, ...workRelative.split('/')),
          writeFrontMatter(parsed.data, ''),
        );
      } catch (error) {
        return { failure: ioFailureOf(error) };
      }

      try {
        const updated = await appendWorkToCollection(root, params.collection, id);
        if (!updated.ok) {
          // 第二步失败：删掉刚写的作品文件，避免留下“孤儿作品 / 半条关系”。
          await rm(join(root, ...workRelative.split('/')), { force: true }).catch(() => undefined);
          return { failure: updated.failure };
        }
      } catch (error) {
        await rm(join(root, ...workRelative.split('/')), { force: true }).catch(() => undefined);
        return { failure: ioFailureOf(error) };
      }

      const committed = await commitChanges({
        root,
        command: 'content work create',
        summary: id,
        details: {
          collection: params.collection,
          kind: work.kind,
          assets: assets.join(','),
        },
        paths: [workRelative, 'content/collections.json'],
        noCommit: global.noCommit,
      });
      if (!committed.ok) {
        return { failure: committed.failure };
      }
      note(ctx, global, `content work create：${workRelative}（${work.kind}）`);
      return {
        value: {
          id,
          path: workRelative,
          collectionId: params.collection,
          ...(committed.commitId === null ? {} : { commit: committed.commitId }),
        },
      };
    },
  );

  if (!locked.ok) {
    return failed(locked.failure);
  }
  return 'failure' in locked.value ? failed(locked.value.failure) : succeeded(locked.value.value);
}

/** 把新作品 id 追加进目标合集的 `workIds`（以原条目为底，不丢 order 等契约外字段）。 */
async function appendWorkToCollection(
  root: string,
  collectionId: string,
  workId: string,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly failure: CliFailure }> {
  const file = collectionsFilePath(root);
  const entries = await readRawCollections(file);
  if (entries === null) {
    return { ok: false, failure: preconditionError('not-found', 'content/collections.json') };
  }
  const next = entries.map((entry) =>
    entry['id'] === collectionId
      ? {
          ...entry,
          workIds: [
            ...(Array.isArray(entry['workIds']) ? (entry['workIds'] as string[]) : []),
            workId,
          ],
        }
      : entry,
  );
  await writeTextAtomic(file, canonicalJson(next));
  return { ok: true };
}

/** 读 `collections.json` 的原始条目；文件不存在回 null（新项目还没有合集文件）。 */
async function readRawCollections(file: string): Promise<Record<string, unknown>[] | null> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const parsed: unknown = JSON.parse(text.replace(/^\uFEFF/u, ''));
  if (!Array.isArray(parsed)) {
    return null;
  }
  // 返修 Stage A（P2 防御层）：非对象条目不再静默剔除——遇到 null / 标量条目按
  // 「不是合法数组」回 null（→ 上游 schemaError / not-found），让「静默过滤坏条目」
  // 从机制上不可达。v2 写入口在调用本函数前已过严格读盘，此处只是双保险。
  const entries: Record<string, unknown>[] = [];
  for (const entry of parsed) {
    if (typeof entry !== 'object' || entry === null) {
      return null;
    }
    entries.push(entry as Record<string, unknown>);
  }
  return entries;
}

/**
 * ④ `content work delete`：移入回收区（ADR-0038），被页面引用时拒绝（退出码 1），
 * 拦截时的 `diagnostics[]` 就是牵连清单（`work.missing`）。
 */
async function runWorkDelete(
  ctx: CommandContext,
  global: GlobalArgs,
  args: ContentArgs['workDelete'],
): Promise<CommandOutcome> {
  if (args === undefined) {
    return failed(internalError('content.workDelete.args'));
  }
  return runTrashCommand(ctx, global, args.id, 'work');
}

/** ⑥ `content collection delete`：同款；有子合集或被 follow 引用时拒绝（不级联，D-131）。 */
async function runCollectionDelete(
  ctx: CommandContext,
  global: GlobalArgs,
  args: ContentArgs['collectionDelete'],
): Promise<CommandOutcome> {
  if (args === undefined) {
    return failed(internalError('content.collectionDelete.args'));
  }
  return runTrashCommand(ctx, global, args.id, 'collection');
}

/** ④⑥ 共用的「取锁 → project-io 回收区写路径 → 一次提交 → 回填 manifest 的 commit」。 */
async function runTrashCommand(
  ctx: CommandContext,
  global: GlobalArgs,
  id: string,
  kind: 'work' | 'collection',
): Promise<CommandOutcome> {
  const root = global.root;
  const gate = await writeGate(root);
  if (!gate.ok) {
    return failed(gate.failure);
  }
  if (gate.block) {
    const pages = (await readPageDocuments(root)).flatMap((page) =>
      page.kind === 'v2' ? [page.value] : [],
    );
    const content = await loadContentTolerant(root, { skipPages: true });
    if (content.issues.length > 0) return failed(schemaError(content.issues));
    const diagnostics = checkBlockDeletion(
      { pages, works: content.value.works, collections: content.value.collections },
      collectBlockReferences(pages),
      { kind, id },
    );
    if (diagnostics.length > 0) return failed({ errorKind: 'diagnostics', diagnostics });
  }

  const locked = await withWriteLock(
    root,
    {
      appVersion: ctx.deps.appVersion,
      ...(global.session === undefined ? {} : { sessionId: global.session }),
    },
    {
      waitSeconds: global.waitSeconds,
      ...(gate.block ? { purpose: 'block-project' as const } : {}),
    },
    async () => {
      const sourceGate = await cliSourceWriteGate(root);
      if (sourceGate !== null) {
        return { failure: sourceGate };
      }
      const input = { id, deletedAt: ctx.deps.now().toISOString() };
      const outcome =
        kind === 'work'
          ? await moveWorkToTrash(root, input)
          : await moveCollectionToTrash(root, input);
      if (!outcome.ok) {
        return { failure: trashFailure(id, kind, outcome) };
      }
      const record = outcome.record;
      const committed = await commitChanges({
        root,
        command: record.command,
        summary: record.title.trim() === '' ? record.id : record.title,
        details: { trashPath: record.trashPath },
        paths: record.changedPaths,
        noCommit: global.noCommit,
      });
      if (!committed.ok) {
        return { failure: committed.failure };
      }
      // `manifest.json` 的 `commit` 字段由命令层提交后回填（trash.ts 留空串的原因）；
      // `.trash/` 不进 Git，回填不会弄脏工作区。回填失败只进 stderr，不推翻删除。
      if (committed.commitId !== null) {
        await patchTrashManifestCommit(root, record, committed.commitId).catch((error: unknown) => {
          note(
            ctx,
            global,
            `manifest 回填 commit 失败：${error instanceof Error ? error.message : String(error)}`,
          );
        });
      }
      note(ctx, global, `content ${kind} delete：${record.originalPath} → ${record.trashPath}`);
      return {
        value:
          kind === 'work'
            ? { trashPath: record.trashPath, title: record.title, detached: record.detached }
            : { trashPath: record.trashPath, name: record.title, detached: record.detached },
      };
    },
  );

  if (!locked.ok) {
    return failed(locked.failure);
  }
  return 'failure' in locked.value ? failed(locked.value.failure) : succeeded(locked.value.value);
}

/** project-io 的删除失败 → 契约失败（参数错 2 / 断链 1 带既有 code，ADR-0037 §2.4.2）。 */
function trashFailure(
  id: string,
  kind: 'work' | 'collection',
  outcome: Exclude<Awaited<ReturnType<typeof moveWorkToTrash>>, { ok: true }>,
): CliFailure {
  switch (outcome.reason) {
    case 'not-found':
      return preconditionError('not-found', outcome.path);
    case 'referenced-by-page': {
      const pageIds = outcome.references?.pageIds ?? [];
      // work 被 fixed 引用 → work.missing；collection 被 follow 引用 → delete_blocked_by_page。
      const diagnostics =
        kind === 'work'
          ? workMissingDiagnostics(id, pageIds)
          : [collectionBlockedByPageDiagnostic(id, pageIds)];
      return { errorKind: 'diagnostics', diagnostics };
    }
    case 'has-children':
      return {
        errorKind: 'diagnostics',
        diagnostics: [
          collectionHasChildrenDiagnostic(id, outcome.references?.childCollectionIds ?? []),
        ],
      };
    case 'unreadable':
      // 读失败分两档：带 detail（真 IO）→ env/4；不带（JSON 损坏等状态问题）→ invalid-state/2。
      return outcome.detail === undefined
        ? preconditionError('invalid-state', outcome.path)
        : envError({ reason: 'io-error', stderrTail: `${outcome.path}: ${outcome.detail}` });
  }
}

/** 提交成功后回填 `.trash/manifest.json` 最后一条匹配记录的 `commit`（ADR-0038 §2.1）。 */
async function patchTrashManifestCommit(
  root: string,
  record: TrashRecord,
  commitId: string,
): Promise<void> {
  const manifest = await readTrashManifest(root);
  if (manifest === null) {
    return;
  }
  for (let index = manifest.length - 1; index >= 0; index -= 1) {
    const entry = manifest[index];
    if (
      entry !== undefined &&
      entry.kind === record.kind &&
      entry.id === record.id &&
      entry.deletedAt === record.deletedAt &&
      entry.commit === ''
    ) {
      manifest[index] = { ...entry, commit: commitId };
      break;
    }
  }
  await writeTextAtomic(trashManifestPath(root), canonicalJson(manifest));
}

/**
 * ⑤ `content collection create`：建合集骨架，缺省名「未命名合集」（ADR-0037 §2.2
 * 唯一允许的 CLI 补缺省）。`order` 取同级条数（追加语义；重名不违反 schema）。
 */
async function runCollectionCreate(
  ctx: CommandContext,
  global: GlobalArgs,
  args: ContentArgs['collectionCreate'],
): Promise<CommandOutcome> {
  if (args === undefined) {
    return failed(internalError('content.collectionCreate.args'));
  }
  const root = global.root;
  const gate = await writeGate(root);
  if (!gate.ok) {
    return failed(gate.failure);
  }

  const locked = await withWriteLock(
    root,
    {
      appVersion: ctx.deps.appVersion,
      ...(global.session === undefined ? {} : { sessionId: global.session }),
    },
    {
      waitSeconds: global.waitSeconds,
      ...(gate.block ? { purpose: 'block-project' as const } : {}),
    },
    async () => {
      const sourceGate = await cliSourceWriteGate(root);
      if (sourceGate !== null) {
        return { failure: sourceGate };
      }
      // 与 work create 同口径：残留删除/用户暂存冲突时，集合文件一个字节都不写。
      const pendingGate = await pendingHistoryGate(root);
      if (pendingGate !== null) {
        return { failure: pendingGate };
      }
      if (gate.block) {
        // 返修 Stage A（P1）：v2 与 `work create`（:471）同源同口径的严格读盘——
        // collections.json / works / assets 过不了 zod 一律 schemaError 拒写（退出 2），
        // 保留源文件字节、不产生提交，绝不进入下面的覆盖写（ADR-0083 拒写矩阵）。
        // 此前这里直接读原始条目，数组里的 null / 非对象条目被静默过滤后照常落盘。
        const strict = await loadBlockContent(root, { includePages: false });
        if (!strict.ok) {
          return { failure: strict.failure };
        }
      }
      const file = collectionsFilePath(root);
      let entries: Record<string, unknown>[];
      try {
        const read = await readRawCollections(file);
        if (read === null) {
          return {
            failure: schemaError([
              {
                path: 'collections.json',
                expected: 'JSON 数组',
                received: '无法解析',
                sourceFile: 'content/collections.json',
              },
            ]),
          };
        }
        entries = read;
      } catch (error) {
        return { failure: ioFailureOf(error) };
      }

      if (args.parent !== undefined && !entries.some((entry) => entry['id'] === args.parent)) {
        return { failure: preconditionError('not-found', 'content/collections.json') };
      }

      const id = ctx.deps.newId();
      const entry = {
        id,
        parentId: args.parent ?? null,
        name: '未命名合集',
        order: entries.filter((item) => item['parentId'] === (args.parent ?? null)).length,
        workIds: [],
      };
      const parsed = CollectionSchema.safeParse(entry);
      if (!parsed.success) {
        return { failure: internalError('content.collectionCreate.entry') };
      }

      try {
        await writeTextAtomic(file, canonicalJson([...entries, entry]));
      } catch (error) {
        return { failure: ioFailureOf(error) };
      }

      const committed = await commitChanges({
        root,
        command: 'content collection create',
        summary: id,
        ...(args.parent === undefined ? {} : { details: { parent: args.parent } }),
        paths: ['content/collections.json'],
        noCommit: global.noCommit,
      });
      if (!committed.ok) {
        return { failure: committed.failure };
      }
      note(ctx, global, `content collection create：${id}（content/collections.json）`);
      return {
        value: {
          id,
          path: 'content/collections.json',
          parentId: args.parent ?? null,
          ...(committed.commitId === null ? {} : { commit: committed.commitId }),
        },
      };
    },
  );

  if (!locked.ok) {
    return failed(locked.failure);
  }
  return 'failure' in locked.value ? failed(locked.value.failure) : succeeded(locked.value.value);
}

/**
 * ⑪⑫ `content hide` / `content restore`（撤下 / 取回）。
 *
 * 三类实体同一套翻转（ADR-0041 §2.2 / D-179 的字段授权 + 站长 2026-10-21 拍板⑥）：
 * page → `setPageWithdrawn`、work → `setWorkWithdrawn`、collection →
 * `setCollectionWithdrawn`。语义（ADR-0037 ⑪⑫）：站点不出现、文件保留、地址保留；
 * 信封 `{ id, type, status }`。首页（`kind:'home'`）一律 usage 拒绝（退出码 2，同
 * skill-commands.md §5.4「首页不可排除」口径）；`restore` 不做回收区取回
 * （ADR-0038 §2.6）。
 */
async function runHideOrRestore(
  ctx: CommandContext,
  global: GlobalArgs,
  args: ContentArgs['hide'],
  hide: boolean,
): Promise<CommandOutcome> {
  if (args === undefined) {
    return failed(internalError('content.hideRestore.args'));
  }
  const root = global.root;
  const gate = await writeGate(root);
  if (!gate.ok) {
    return failed(gate.failure);
  }

  if (args.type === 'page') {
    // 首页不可撤下（usage、退出码 2）：要在取锁前读文件才知道 kind——只读，不构成写前置。
    const pageFile = join(pagesDirPath(root), `${args.id}.md`);
    let front: unknown;
    try {
      const text = await readFile(pageFile, 'utf8');
      front = readFrontMatter(text);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return failed(preconditionError('not-found', `content/pages/${args.id}.md`));
      }
      return failed(
        envError({
          reason: 'io-error',
          stderrTail: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    const kind =
      typeof front === 'object' && front !== null && !Array.isArray(front)
        ? (front as Record<string, unknown>)['kind']
        : undefined;
    if (kind === 'home') {
      return failed(
        usageError({ arg: '--id', expected: '非首页（kind: home 不可撤下）', received: args.id }),
      );
    }
  }

  const locked = await withWriteLock(
    root,
    {
      appVersion: ctx.deps.appVersion,
      ...(global.session === undefined ? {} : { sessionId: global.session }),
    },
    {
      waitSeconds: global.waitSeconds,
      ...(gate.block ? { purpose: 'block-project' as const } : {}),
    },
    async () => {
      const sourceGate = await cliSourceWriteGate(root);
      if (sourceGate !== null) {
        return { failure: sourceGate };
      }
      const outcome =
        args.type === 'work'
          ? await setWorkWithdrawn(root, args.id, hide)
          : args.type === 'collection'
            ? await setCollectionWithdrawn(root, args.id, hide)
            : await setPageWithdrawn(root, args.id, hide);
      if (!outcome.ok) {
        return { failure: withdrawnFailure(outcome) };
      }
      const changedPath =
        args.type === 'collection'
          ? 'content/collections.json'
          : `content/${args.type === 'work' ? 'works' : 'pages'}/${args.id}.md`;
      const committed = await commitChanges({
        root,
        command: hide ? 'content hide' : 'content restore',
        summary: args.id,
        details: { type: args.type },
        paths: [changedPath],
        noCommit: global.noCommit,
      });
      if (!committed.ok) {
        return { failure: committed.failure };
      }
      note(ctx, global, `content ${hide ? 'hide' : 'restore'}：${changedPath}`);
      return {
        value: { id: args.id, type: args.type, status: hide ? 'hidden' : 'normal' },
      };
    },
  );

  if (!locked.ok) {
    return failed(locked.failure);
  }
  return 'failure' in locked.value ? failed(locked.value.failure) : succeeded(locked.value.value);
}

/** 撤下写路径的失败映射（三类实体同一形状）：参数错 2，不产诊断 code（红线 3/4）。 */
function withdrawnFailure(outcome: {
  readonly reason: 'not-found' | 'unreadable';
  readonly path: string;
  readonly detail?: string;
}): CliFailure {
  return outcome.reason === 'not-found'
    ? preconditionError('not-found', outcome.path)
    : // frontmatter / JSON 解析不了 / 写盘失败：前者是项目状态问题（invalid-state），
      // 后者带 detail 时按 IO 处理（§3.4）。
      outcome.detail === undefined
      ? preconditionError('invalid-state', outcome.path)
      : envError({
          reason: 'io-error',
          stderrTail: `${outcome.path}: ${outcome.detail}`,
        });
}
