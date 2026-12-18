/**
 * `psb mcp` 站点内容编辑域工具集（Track 1D 扩展）。
 */

import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import {
  CollectionSchema,
  PageV2Schema,
  ProjectV2Schema,
  SITE_BUTTON_KIT_IDS,
  SITE_FONT_PAIR_IDS,
  SITE_PALETTE_IDS,
  SITE_RADIUS_TIER_IDS,
  SITE_SCALE_PRESET_IDS,
  SiteThemeSchema,
  WorkSchema,
  type BlockInstance,
  type Collection,
  type PageV2,
  type ProjectV2,
  type Work,
} from '@psb/core-schema';
import {
  ID_PATTERN,
  canonicalJson,
  collectionsFilePath,
  readPageDocument,
  readProjectDocument,
  writeFrontMatter,
  writeProjectV2,
  writeTextAtomic,
} from '@psb/project-io';

import { commitChanges, ioFailureOf } from '../../commands/content-shared.js';
import { validateBlockPageDraft } from '../../page-draft.js';
import { loadBlockContent } from '../../project.js';
import type { KernelDeps } from '../../types.js';
import { type CatalogBlockSummary, loadAllCatalogSummaries } from '../catalog.js';
import {
  errorResult,
  isRecord,
  okResult,
  pageAddressesOf,
  readSiteSnapshot,
  runWithV2WriteLock,
  targetRootOf,
  type McpRuntimeContext,
  type McpToolCallResult,
  type McpToolEntry,
} from './shared.js';

async function handleListPagesAndCollections(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const snap = await readSiteSnapshot(root);
  if (!snap.ok) {
    return errorResult('无法读取页面与合集结构', snap.failure);
  }
  const project = snap.project;

  const pages = snap.pages.map((page) => ({
    id: page.id,
    kind: page.kind,
    title: page.title,
    intro: page.intro,
    parentId: page.parentId,
    order: page.order,
    inNavigation: project.navigation.some((item) => item.pageId === page.id),
    withdrawn: page.withdrawn,
    addresses: pageAddressesOf(project.addresses, page.id),
    ...('layout' in page
      ? {
          layoutMode: page.layout.mode,
          pageHeading: page.layout.pageHeading ?? 'auto',
          blocks: page.layout.blocks.map((block, index) => ({
            index,
            instanceId: block.instanceId,
            source: block.source,
            blockId: block.blockId,
            blockVersion: block.blockVersion,
            variantId: block.variantId,
            ...('family' in block && block.family !== undefined ? { family: block.family } : {}),
            bindingKeys: Object.keys(block.bindings),
          })),
        }
      : { modules: page.modules }),
  }));

  return okResult({
    root,
    navigation: project.navigation,
    addresses: project.addresses,
    pages,
    collections: snap.collections,
  });
}

async function handleCreateWork(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const rawAssets = args['assetIds'];
  if (
    !Array.isArray(rawAssets) ||
    rawAssets.length === 0 ||
    !rawAssets.every((id) => typeof id === 'string')
  ) {
    return errorResult('assetIds 必须是非空的素材 ULID 数组');
  }
  const assetIds = rawAssets;
  const title =
    typeof args['title'] === 'string' && args['title'].trim().length > 0
      ? args['title'].trim()
      : '未命名作品';
  const collectionId = typeof args['collectionId'] === 'string' ? args['collectionId'] : undefined;
  const coverAssetId =
    args['coverAssetId'] === null || typeof args['coverAssetId'] === 'string'
      ? args['coverAssetId']
      : null;
  const body = typeof args['body'] === 'string' ? args['body'] : '';
  const noCommit = args['noCommit'] === true;

  let textMap: Record<string, string> = {};
  if (args['text'] !== undefined) {
    if (
      !isRecord(args['text']) ||
      !Object.values(args['text']).every((v) => typeof v === 'string')
    ) {
      return errorResult('text 必须是 { 语言代码: 文案 } 字符串映射');
    }
    textMap = args['text'] as Record<string, string>;
  }

  return runWithV2WriteLock(ctx, root, async (deps) => {
    const loaded = await loadBlockContent(root, { includePages: false });
    if (!loaded.ok) {
      return { ok: false, failure: loaded.failure };
    }
    const knownAssets = new Set(loaded.value.assets.map((asset) => asset.id));
    const missingAssets = assetIds.filter((id) => !knownAssets.has(id));
    if (missingAssets.length > 0) {
      return { ok: false, failure: { reason: 'assets-not-found', missingAssets } };
    }
    if (coverAssetId !== null && !assetIds.includes(coverAssetId)) {
      return { ok: false, failure: { reason: 'cover-not-in-members', coverAssetId } };
    }
    if (
      collectionId !== undefined &&
      !loaded.value.collections.some((c) => c.id === collectionId)
    ) {
      return { ok: false, failure: { reason: 'collection-not-found', collectionId } };
    }

    const id = deps.newId();
    const candidate: Work =
      assetIds.length === 1
        ? {
            id,
            kind: 'single',
            title,
            text: textMap,
            customFields: [],
            createdAt: deps.now().toISOString(),
            withdrawn: false,
            assetId: assetIds[0]!,
          }
        : {
            id,
            kind: 'series',
            title,
            text: textMap,
            customFields: [],
            createdAt: deps.now().toISOString(),
            withdrawn: false,
            members: [...assetIds],
            coverAssetId,
            sceneNotes: {},
          };

    const parsed = WorkSchema.safeParse(candidate);
    if (!parsed.success) {
      return { ok: false, failure: parsed.error.issues };
    }

    const workRelative = `content/works/${id}.md`;
    const workPath = join(root, ...workRelative.split('/'));
    try {
      await writeTextAtomic(workPath, writeFrontMatter(parsed.data, body));
    } catch (error) {
      return { ok: false, failure: ioFailureOf(error) };
    }

    const touchedPaths = [workRelative];
    if (collectionId !== undefined) {
      const nextCollections = loaded.value.collections.map((entry) =>
        entry.id === collectionId
          ? {
              ...entry,
              workIds: entry.workIds.includes(id) ? entry.workIds : [...entry.workIds, id],
            }
          : entry,
      );
      try {
        await writeTextAtomic(collectionsFilePath(root), canonicalJson(nextCollections));
        touchedPaths.push('content/collections.json');
      } catch (error) {
        await rm(workPath, { force: true }).catch(() => undefined);
        return { ok: false, failure: ioFailureOf(error) };
      }
    }

    const committed = await commitChanges({
      root,
      command: 'content work create',
      summary: id,
      details: {
        kind: parsed.data.kind,
        assets: assetIds.join(','),
        ...(collectionId === undefined ? {} : { collection: collectionId }),
      },
      paths: touchedPaths,
      noCommit,
    });
    if (!committed.ok) {
      return { ok: false, failure: committed.failure };
    }

    return {
      ok: true,
      value: {
        id,
        kind: parsed.data.kind,
        title: parsed.data.title,
        path: workRelative,
        ...(collectionId === undefined ? {} : { collectionId }),
        ...(committed.commitId === null ? {} : { commit: committed.commitId }),
      },
    };
  });
}

function wouldCreateCollectionCycle(
  collections: readonly Collection[],
  collectionId: string,
  nextParentId: string | null,
): boolean {
  let cursor = nextParentId;
  const visited = new Set<string>([collectionId]);
  while (cursor !== null) {
    if (visited.has(cursor)) {
      return true;
    }
    visited.add(cursor);
    cursor = collections.find((entry) => entry.id === cursor)?.parentId ?? null;
  }
  return false;
}

async function handleManageCollection(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const action = args['action'];
  if (
    action !== 'create' &&
    action !== 'rename' &&
    action !== 'set_works' &&
    action !== 'add_works' &&
    action !== 'remove_works'
  ) {
    return errorResult('action 必须是 create | rename | set_works | add_works | remove_works');
  }
  const collectionId = typeof args['collectionId'] === 'string' ? args['collectionId'] : undefined;
  const name = typeof args['name'] === 'string' ? args['name'].trim() : undefined;
  const parentId =
    args['parentId'] === null
      ? null
      : typeof args['parentId'] === 'string'
        ? args['parentId']
        : undefined;
  const workIds = Array.isArray(args['workIds'])
    ? args['workIds'].filter((item): item is string => typeof item === 'string')
    : undefined;
  const noCommit = args['noCommit'] === true;

  if (action !== 'create' && collectionId === undefined) {
    return errorResult(`${action} 操作必须提供 collectionId`);
  }

  return runWithV2WriteLock(ctx, root, async (deps) => {
    const loaded = await loadBlockContent(root, { includePages: false });
    if (!loaded.ok) {
      return { ok: false, failure: loaded.failure };
    }
    const knownWorks = new Set(loaded.value.works.map((work) => work.id));
    if (workIds !== undefined) {
      const missingWorks = workIds.filter((id) => !knownWorks.has(id));
      if (missingWorks.length > 0) {
        return { ok: false, failure: { reason: 'works-not-found', missingWorks } };
      }
    }

    const current = [...loaded.value.collections];
    let targetId = collectionId ?? '';
    let nextCollections: Collection[];

    if (action === 'create') {
      const resolvedParentId = parentId ?? null;
      if (resolvedParentId !== null && !current.some((entry) => entry.id === resolvedParentId)) {
        return { ok: false, failure: { reason: 'parent-not-found', parentId: resolvedParentId } };
      }
      const siblings = current.filter((entry) => entry.parentId === resolvedParentId);
      const maxOrder = siblings.reduce((max, entry) => Math.max(max, entry.order), -1);
      targetId = deps.newId();
      const created: Collection = {
        id: targetId,
        parentId: resolvedParentId,
        name: name && name.length > 0 ? name : '未命名合集',
        order: maxOrder + 1,
        workIds: workIds ? [...new Set(workIds)] : [],
        withdrawn: false,
      };
      nextCollections = [...current, created];
    } else {
      const targetIndex = current.findIndex((entry) => entry.id === collectionId);
      if (targetIndex < 0) {
        return { ok: false, failure: { reason: 'collection-not-found', collectionId } };
      }
      const target = current[targetIndex]!;
      let updated: Collection = target;

      if (action === 'rename') {
        if (name === undefined || name.length === 0) {
          return { ok: false, failure: { reason: 'empty-name' } };
        }
        updated = { ...updated, name };
      } else if (action === 'set_works') {
        updated = { ...updated, workIds: [...new Set(workIds ?? [])] };
      } else if (action === 'add_works') {
        const merged = [...updated.workIds];
        for (const workId of workIds ?? []) {
          if (!merged.includes(workId)) {
            merged.push(workId);
          }
        }
        updated = { ...updated, workIds: merged };
      } else if (action === 'remove_works') {
        const removeSet = new Set(workIds ?? []);
        updated = { ...updated, workIds: updated.workIds.filter((id) => !removeSet.has(id)) };
      }

      if (parentId !== undefined) {
        if (
          (parentId !== null && !current.some((entry) => entry.id === parentId)) ||
          wouldCreateCollectionCycle(current, target.id, parentId)
        ) {
          return { ok: false, failure: { reason: 'invalid-parent', parentId } };
        }
        updated = { ...updated, parentId };
      }

      nextCollections = current.map((entry, idx) => (idx === targetIndex ? updated : entry));
    }

    const parsed = CollectionSchema.array().safeParse(nextCollections);
    if (!parsed.success) {
      return { ok: false, failure: parsed.error.issues };
    }

    try {
      await writeTextAtomic(collectionsFilePath(root), canonicalJson(parsed.data));
    } catch (error) {
      return { ok: false, failure: ioFailureOf(error) };
    }

    const committed = await commitChanges({
      root,
      command: action === 'create' ? 'content collection create' : 'link set',
      summary: targetId,
      details: { action, collection: targetId },
      paths: ['content/collections.json'],
      noCommit,
    });
    if (!committed.ok) {
      return { ok: false, failure: committed.failure };
    }

    return {
      ok: true,
      value: {
        action,
        collection: parsed.data.find((entry) => entry.id === targetId),
        ...(committed.commitId === null ? {} : { commit: committed.commitId }),
      },
    };
  });
}

function resolveBlockInputItem(
  raw: unknown,
  catalog: readonly CatalogBlockSummary[],
  defaultFamily: { readonly id: string; readonly version: string; readonly digest: string } | null,
  deps: KernelDeps,
):
  | { readonly ok: true; readonly block: BlockInstance }
  | { readonly ok: false; readonly reason: string } {
  if (!isRecord(raw)) {
    return { ok: false, reason: '板块项必须是对象' };
  }

  // 若已接近完整 BlockInstance，补齐 instanceId 后交由 Zod 严格检查。
  if (raw['source'] === 'system') {
    return {
      ok: true,
      block: {
        ...raw,
        instanceId: typeof raw['instanceId'] === 'string' ? raw['instanceId'] : deps.newId(),
      } as BlockInstance,
    };
  }

  const blockId = typeof raw['blockId'] === 'string' ? raw['blockId'] : '';
  if (blockId === '') {
    return { ok: false, reason: '缺少 blockId' };
  }

  const requestedOrigin =
    raw['source'] === 'project' || raw['origin'] === 'project' ? 'project' : 'design';
  const requestedFamilyId =
    isRecord(raw['family']) && typeof raw['family']['id'] === 'string'
      ? raw['family']['id']
      : typeof raw['familyId'] === 'string'
        ? raw['familyId']
        : defaultFamily?.id;

  const matchedEntry =
    catalog.find(
      (entry) =>
        entry.origin === requestedOrigin &&
        entry.blockId === blockId &&
        (requestedFamilyId === undefined || entry.family?.id === requestedFamilyId),
    ) ?? catalog.find((entry) => entry.origin === requestedOrigin && entry.blockId === blockId);

  const variantId =
    typeof raw['variantId'] === 'string'
      ? raw['variantId']
      : (matchedEntry?.variants[0]?.id ?? 'default');
  const variant =
    matchedEntry?.variants.find((item) => item.id === variantId) ?? matchedEntry?.variants[0];

  const blockVersion =
    typeof raw['blockVersion'] === 'string'
      ? raw['blockVersion']
      : (matchedEntry?.version ?? '1.0.0');

  const resolvedFamily =
    requestedOrigin === 'design'
      ? isRecord(raw['family'])
        ? raw['family']
        : (matchedEntry?.family ?? defaultFamily ?? undefined)
      : undefined;

  const userParams = isRecord(raw['params']) ? raw['params'] : {};
  const mergedParams = {
    ...(variant?.defaultParams ?? {}),
    ...userParams,
  };
  const bindings = isRecord(raw['bindings']) ? raw['bindings'] : {};

  const candidate: Record<string, unknown> = {
    source: requestedOrigin,
    instanceId: typeof raw['instanceId'] === 'string' ? raw['instanceId'] : deps.newId(),
    blockId,
    blockVersion,
    variantId: variant?.id ?? variantId,
    ...(resolvedFamily === undefined ? {} : { family: resolvedFamily }),
    params: mergedParams,
    bindings,
    ...(raw['fallbacks'] !== undefined ? { fallbacks: raw['fallbacks'] } : {}),
    ...(raw['surface'] !== undefined ? { surface: raw['surface'] } : {}),
    ...(raw['clickAction'] !== undefined ? { clickAction: raw['clickAction'] } : {}),
    ...(raw['blockLink'] !== undefined ? { blockLink: raw['blockLink'] } : {}),
  };

  return { ok: true, block: candidate as BlockInstance };
}

async function handleUpdatePageBlocks(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const pageId = typeof args['pageId'] === 'string' ? args['pageId'] : '';
  if (!ID_PATTERN.test(pageId)) {
    return errorResult(`pageId 必须是 26 位 ULID，收到：${String(args['pageId'])}`);
  }
  const operation = args['operation'];
  if (
    operation !== 'append' &&
    operation !== 'replace_all' &&
    operation !== 'replace_at' &&
    operation !== 'reorder' &&
    operation !== 'remove'
  ) {
    return errorResult('operation 必须是 append | replace_all | replace_at | reorder | remove');
  }
  const noCommit = args['noCommit'] === true;

  return runWithV2WriteLock(ctx, root, async (deps) => {
    const projectDoc = await readProjectDocument(root);
    if (!projectDoc.ok || projectDoc.value.kind !== 'v2') {
      return { ok: false, failure: { reason: 'not-v2-project' } };
    }
    let pageDoc;
    try {
      pageDoc = await readPageDocument(root, pageId);
    } catch {
      return { ok: false, failure: { reason: 'page-not-found', pageId } };
    }
    if (pageDoc.kind !== 'v2') {
      return { ok: false, failure: { reason: 'page-not-v2', pageId } };
    }

    const catalog = await loadAllCatalogSummaries({ root, deps });
    const defaultFamily = projectDoc.value.value.site.styleFamily;
    const currentBlocks = [...pageDoc.value.layout.blocks];

    const resolveBatch = (rawList: unknown): BlockInstance[] | { readonly error: string } => {
      if (!Array.isArray(rawList)) {
        return { error: 'blocks 必须是数组' };
      }
      const out: BlockInstance[] = [];
      for (const item of rawList) {
        const resolved = resolveBlockInputItem(item, catalog.blocks, defaultFamily, deps);
        if (!resolved.ok) {
          return { error: resolved.reason };
        }
        out.push(resolved.block);
      }
      return out;
    };

    let nextBlocks: BlockInstance[];
    if (operation === 'append') {
      const resolved = resolveBatch(args['blocks']);
      if (!Array.isArray(resolved)) {
        return { ok: false, failure: { reason: resolved.error } };
      }
      nextBlocks = [...currentBlocks, ...resolved];
    } else if (operation === 'replace_all') {
      const resolved = resolveBatch(args['blocks']);
      if (!Array.isArray(resolved)) {
        return { ok: false, failure: { reason: resolved.error } };
      }
      nextBlocks = resolved;
    } else if (operation === 'replace_at') {
      const index = args['index'];
      if (
        typeof index !== 'number' ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= currentBlocks.length
      ) {
        return { ok: false, failure: { reason: 'invalid-index', index } };
      }
      const resolved = resolveBatch(args['blocks']);
      if (!Array.isArray(resolved) || resolved.length !== 1) {
        return { ok: false, failure: { reason: 'replace_at 需要 blocks 恰好包含 1 项' } };
      }
      nextBlocks = currentBlocks.map((item, idx) => (idx === index ? resolved[0]! : item));
    } else if (operation === 'reorder') {
      const ordered = args['orderedInstanceIds'];
      if (!Array.isArray(ordered) || !ordered.every((item) => typeof item === 'string')) {
        return { ok: false, failure: { reason: 'reorder 需要 orderedInstanceIds 数组' } };
      }
      const byId = new Map(currentBlocks.map((block) => [block.instanceId, block]));
      if (
        ordered.length !== currentBlocks.length ||
        new Set(ordered).size !== currentBlocks.length
      ) {
        return {
          ok: false,
          failure: { reason: 'orderedInstanceIds 必须与当前页面板块集合完全一致' },
        };
      }
      const reordered: BlockInstance[] = [];
      for (const id of ordered) {
        const found = byId.get(id);
        if (found === undefined) {
          return { ok: false, failure: { reason: 'unknown-instance-id', instanceId: id } };
        }
        reordered.push(found);
      }
      nextBlocks = reordered;
    } else {
      const targetInstanceId =
        typeof args['instanceId'] === 'string' ? args['instanceId'] : undefined;
      const targetIndex =
        typeof args['index'] === 'number' && Number.isInteger(args['index'])
          ? args['index']
          : undefined;
      if (targetInstanceId !== undefined) {
        nextBlocks = currentBlocks.filter((block) => block.instanceId !== targetInstanceId);
        if (nextBlocks.length === currentBlocks.length) {
          return {
            ok: false,
            failure: { reason: 'instance-not-found', instanceId: targetInstanceId },
          };
        }
      } else if (
        targetIndex !== undefined &&
        targetIndex >= 0 &&
        targetIndex < currentBlocks.length
      ) {
        nextBlocks = currentBlocks.filter((_, idx) => idx !== targetIndex);
      } else {
        return { ok: false, failure: { reason: 'remove 需要有效的 instanceId 或 index' } };
      }
    }

    const pageHeading =
      args['pageHeading'] === 'auto' ||
      args['pageHeading'] === 'show' ||
      args['pageHeading'] === 'hide'
        ? args['pageHeading']
        : pageDoc.value.layout.pageHeading;

    const nextPage: PageV2 = {
      ...pageDoc.value,
      layout: {
        ...pageDoc.value.layout,
        blocks: nextBlocks,
        ...(pageHeading === undefined ? {} : { pageHeading }),
      },
    };

    const schemaCheck = PageV2Schema.safeParse(nextPage);
    if (!schemaCheck.success) {
      return {
        ok: false,
        failure: { reason: 'page-schema-invalid', issues: schemaCheck.error.issues },
      };
    }

    const draftCheck = await validateBlockPageDraft(root, schemaCheck.data, {
      toolVersion: deps.appVersion,
      ...(deps.productionStyleFamilyRoots === undefined
        ? {}
        : { productionStyleFamilyRoots: deps.productionStyleFamilyRoots }),
      ...(deps.runtimeVendorRoots === undefined
        ? {}
        : { runtimeVendorRoots: deps.runtimeVendorRoots }),
    });
    if (!draftCheck.ok) {
      return { ok: false, failure: draftCheck.failure };
    }

    const relativePath = `content/pages/${pageId}.md`;
    try {
      await writeTextAtomic(pageDoc.path, writeFrontMatter(schemaCheck.data, pageDoc.body));
    } catch (error) {
      return { ok: false, failure: ioFailureOf(error) };
    }

    const committed = await commitChanges({
      root,
      command: 'link set',
      summary: pageId,
      details: { page: pageId, operation, blocks: nextBlocks.length },
      paths: [relativePath],
      noCommit,
    });
    if (!committed.ok) {
      return { ok: false, failure: committed.failure };
    }

    return {
      ok: true,
      value: {
        pageId,
        path: relativePath,
        operation,
        blockCount: nextBlocks.length,
        blocks: nextBlocks.map((block, index) => ({
          index,
          instanceId: block.instanceId,
          blockId: block.blockId,
          variantId: block.variantId,
        })),
        warnings: draftCheck.diagnostics.filter((entry) => entry.severity !== 'error'),
        ...(committed.commitId === null ? {} : { commit: committed.commitId }),
      },
    };
  });
}

async function handleUpdateSiteTheme(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const noCommit = args['noCommit'] === true;

  const themePatch: Record<string, unknown> = {};
  for (const key of ['palette', 'fontPair', 'radiusTier', 'buttonKit', 'scalePreset'] as const) {
    if (args[key] !== undefined) {
      themePatch[key] = args[key];
    }
  }
  if (Object.keys(themePatch).length === 0) {
    return errorResult(
      '请至少传入一项主题设置（palette / fontPair / radiusTier / buttonKit / scalePreset）',
    );
  }
  const patchCheck = SiteThemeSchema.safeParse(themePatch);
  if (!patchCheck.success) {
    return errorResult('主题参数不合法', patchCheck.error.issues);
  }

  return runWithV2WriteLock(ctx, root, async () => {
    const projectDoc = await readProjectDocument(root);
    if (!projectDoc.ok || projectDoc.value.kind !== 'v2') {
      return { ok: false, failure: { reason: 'not-v2-project' } };
    }
    const current = projectDoc.value.value;
    const nextProjectCandidate: ProjectV2 = {
      ...current,
      site: {
        ...current.site,
        theme: {
          ...(current.site.theme ?? {}),
          ...patchCheck.data,
        },
      },
    };
    const parsedProject = ProjectV2Schema.safeParse(nextProjectCandidate);
    if (!parsedProject.success) {
      return { ok: false, failure: parsedProject.error.issues };
    }

    try {
      await writeProjectV2(root, parsedProject.data);
    } catch (error) {
      return { ok: false, failure: ioFailureOf(error) };
    }

    const committed = await commitChanges({
      root,
      command: 'link set',
      summary: 'site theme',
      details: Object.fromEntries(Object.entries(patchCheck.data).map(([k, v]) => [k, String(v)])),
      paths: ['project.json'],
      noCommit,
    });
    if (!committed.ok) {
      return { ok: false, failure: committed.failure };
    }

    return {
      ok: true,
      value: {
        theme: parsedProject.data.site.theme,
        ...(committed.commitId === null ? {} : { commit: committed.commitId }),
      },
    };
  });
}

export const CONTENT_TOOL_ENTRIES: readonly McpToolEntry[] = [
  {
    definition: {
      name: 'psb_list_pages_and_collections',
      description:
        '只读列出站内全部页面（含 v2 页面已挂载的板块列表与各语言地址）、顶部导航顺序以及完整合集层级树。',
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
    handler: handleListPagesAndCollections,
  },
  {
    definition: {
      name: 'psb_create_work',
      description:
        '从已导入的照片素材创建单图作品（1 张）或组照作品（多张），支持填写标题、多语文案、正文并可选归入指定合集，严格复用项目锁与 Git 提交。',
      inputSchema: {
        type: 'object',
        required: ['assetIds'],
        properties: {
          root: { type: 'string' },
          assetIds: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            description: '已导入的素材 ULID 列表；1 张建单图，2 张及以上建组照。',
          },
          title: { type: 'string', description: '作品标题（建议 20 字以内）。' },
          collectionId: { type: 'string', description: '可选：创建后自动加入该合集 ULID。' },
          coverAssetId: {
            type: 'string',
            nullable: true,
            description: '可选：组照封面素材 ULID。',
          },
          text: {
            type: 'object',
            additionalProperties: { type: 'string' },
            description: '可选：按语言键（如 zh-CN / en）填写的作品说明文案。',
          },
          body: { type: 'string', description: '可选：Markdown 正文。' },
          noCommit: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
    },
    handler: handleCreateWork,
  },
  {
    definition: {
      name: 'psb_manage_collection',
      description:
        '创建合集、重命名合集，或调整合集内的作品成员归属与顺序，严格校验树形无环与 schema 后原子落盘提交。',
      inputSchema: {
        type: 'object',
        required: ['action'],
        properties: {
          root: { type: 'string' },
          action: {
            type: 'string',
            enum: ['create', 'rename', 'set_works', 'add_works', 'remove_works'],
          },
          collectionId: { type: 'string', description: '除 create 外必填的合集 ULID。' },
          name: { type: 'string', description: 'create / rename 时的合集名称。' },
          parentId: {
            type: 'string',
            nullable: true,
            description: 'create 时的父合集 ULID（根为 null）。',
          },
          workIds: {
            type: 'array',
            items: { type: 'string' },
            description:
              'set_works / add_works / remove_works 或 create 初始成员的作品 ULID 列表。',
          },
          noCommit: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
    },
    handler: handleManageCollection,
  },
  {
    definition: {
      name: 'psb_update_page_blocks',
      description:
        '向指定 v2 页面追加、整页替换、局部替换、重排或移除板块；支持传入简写 official blockId 自动补齐版本/变体/默认参数，落盘前必过 PageV2Schema 与板块草稿校验。',
      inputSchema: {
        type: 'object',
        required: ['pageId', 'operation'],
        properties: {
          root: { type: 'string' },
          pageId: { type: 'string', description: '目标页面的 26 位 ULID。' },
          operation: {
            type: 'string',
            enum: ['append', 'replace_all', 'replace_at', 'reorder', 'remove'],
          },
          blocks: {
            type: 'array',
            items: { type: 'object' },
            description: 'append / replace_all / replace_at 时提供的板块配置数组。',
          },
          index: {
            type: 'integer',
            minimum: 0,
            description: 'replace_at 或按序号 remove 时的 0 起下标。',
          },
          instanceId: { type: 'string', description: 'remove 时指定移除的板块 instanceId。' },
          orderedInstanceIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'reorder 时提供的完整 instanceId 新顺序。',
          },
          pageHeading: { type: 'string', enum: ['auto', 'show', 'hide'] },
          noCommit: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
    },
    handler: handleUpdatePageBlocks,
  },
  {
    definition: {
      name: 'psb_update_site_theme',
      description:
        '更新 v2 站点的全站 5 项视觉主题配置：palette（色盘）、fontPair（字体搭配）、radiusTier（圆角档位）、buttonKit（按钮套件）、scalePreset（字号比例）。',
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          palette: { type: 'string', enum: [...SITE_PALETTE_IDS] },
          fontPair: { type: 'string', enum: [...SITE_FONT_PAIR_IDS] },
          radiusTier: { type: 'string', enum: [...SITE_RADIUS_TIER_IDS] },
          buttonKit: { type: 'string', enum: [...SITE_BUTTON_KIT_IDS] },
          scalePreset: { type: 'string', enum: [...SITE_SCALE_PRESET_IDS] },
          noCommit: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
    },
    handler: handleUpdateSiteTheme,
  },
];
