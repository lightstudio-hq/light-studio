/**
 * `psb mcp` 站点内容编辑与领域意图工具集（Track 1D 扩展）。
 *
 * - 完整保留 5 个既有工具（`psb_list_pages_and_collections`、`psb_create_work`、
 *   `psb_manage_collection`、`psb_update_page_blocks`、`psb_update_site_theme`）向后兼容；
 * - 为全部写工具接入可选 `expectedRevision`（`If-Match`）与 `dryRun`，并联动 `proposal-engine.ts`
 *   按安全档位（`auto` / `tiered` / `staging`）直写或暂存提案；
 * - 补齐 5 个覆盖作品/合集、页面/导航、板块编排/换风格、多语文案与水印防盗的领域意图工具。
 */

import { join } from 'node:path';

import {
  CollectionSchema,
  LocaleSwitcherModeSchema,
  MediaProtectionSettingsSchema,
  NavigationItemSchema,
  PageHeadingModeSchema,
  PageKindSchema,
  PageV2Schema,
  ProjectV2Schema,
  SITE_BUTTON_KIT_IDS,
  SITE_FONT_PAIR_IDS,
  SITE_PALETTE_IDS,
  SITE_RADIUS_TIER_IDS,
  SITE_SCALE_PRESET_IDS,
  SiteFooterLinksSchema,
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
  computeContentRevision,
  readAiPolicy,
  readPageDocument,
  readPageDocuments,
  readProjectDocument,
  writeFrontMatter,
  writeProjectV2,
  writeTextAtomic,
  type ProposalItem,
  type ProposalOperationKind,
} from '@psb/project-io';

import { ensureProjectProtectedVariants } from '../../commands/media-protection.js';
import { commitChanges, ioFailureOf } from '../../commands/content-shared.js';
import { preconditionError } from '../../errors.js';
import { validateBlockPageDraft } from '../../page-draft.js';
import { loadBlockContent } from '../../project.js';
import {
  checkExpectedRevision,
  classifyWriteIntent,
  commitMemorySiteStateToDisk,
  shouldStageProposal,
  stageProposal,
  validateProposalOverlay,
} from '../../proposal-engine.js';
import type { KernelDeps } from '../../types.js';
import { type CatalogBlockSummary, loadAllCatalogSummaries } from '../catalog.js';
import { buildElicitationPayload } from '../elicitation.js';
import {
  effectiveDeps,
  errorResult,
  isRecord,
  okResult,
  pageAddressesOf,
  readSiteSnapshot,
  runWithV2WriteLock,
  schemaValidationErrorResult,
  targetRootOf,
  type McpRuntimeContext,
  type McpToolCallResult,
  type McpToolEntry,
} from './shared.js';

async function routeProposalItems(options: {
  readonly ctx: McpRuntimeContext;
  readonly root: string;
  readonly title: string;
  readonly summary: string;
  readonly operation: ProposalOperationKind | (string & {});
  readonly entityCount: number;
  readonly subOp?: string;
  readonly mode?: string;
  readonly items: readonly ProposalItem[];
  readonly expectedRevision?: string;
  readonly dryRun: boolean;
  readonly noCommit: boolean;
  readonly commitCommand: string;
  readonly commitSummary: string;
  readonly commitDetails?: Readonly<Record<string, string | number>>;
  readonly afterDirectApply?: (
    deps: KernelDeps,
  ) => Promise<
    | { readonly ok: true; readonly extra?: Readonly<Record<string, unknown>> }
    | { readonly ok: false; readonly failure: Record<string, unknown> }
  >;
}): Promise<McpToolCallResult> {
  const deps = effectiveDeps(options.ctx.deps);

  const preRev = await checkExpectedRevision(options.root, options.expectedRevision);
  if (!preRev.ok) {
    return errorResult('内容修订指纹冲突或项目不可读', preRev.failure);
  }

  const policyRes = await readAiPolicy(options.root, deps.now);
  const safetyTier = policyRes.ok ? policyRes.value.safetyTier : 'tiered';
  const intentSize = classifyWriteIntent(options.operation, options.entityCount, {
    ...(options.subOp === undefined ? {} : { subOp: options.subOp }),
    ...(options.mode === undefined ? {} : { mode: options.mode }),
  });
  const stage = shouldStageProposal(safetyTier, intentSize);

  if (options.dryRun) {
    const validated = await validateProposalOverlay(options.root, options.items, deps);
    if (!validated.ok) {
      return errorResult('试运行校验未通过', validated.failure);
    }
    return okResult({
      dryRun: true,
      staged: false,
      wouldStage: stage,
      safetyTier,
      intentSize,
      revision: preRev.currentRevision,
      overlay: validated.overlay,
      items: options.items.map((item) => ({
        id: item.id,
        title: item.title,
        operation: item.operation,
        targetKind: item.targetKind,
        targetId: item.targetId,
        risk: item.risk,
      })),
    });
  }

  if (stage) {
    const staged = await stageProposal(
      options.root,
      {
        title: options.title,
        summary: options.summary,
        items: options.items,
        safetyTier,
        ...(options.expectedRevision === undefined
          ? {}
          : { expectedRevision: options.expectedRevision }),
      },
      deps,
    );
    if (!staged.ok) {
      return errorResult('暂存提案未通过校验', staged.failure);
    }
    return okResult({
      staged: true,
      safetyTier,
      intentSize,
      proposalId: staged.value.proposal.id,
      proposal: staged.value.proposal,
      overlay: staged.value.overlay,
      revision: staged.value.revision,
      event: {
        type: 'proposal.created',
        proposalId: staged.value.proposal.id,
        title: staged.value.proposal.title,
        itemCount: staged.value.proposal.items.length,
      },
    });
  }

  return runWithV2WriteLock(options.ctx, options.root, async (lockedDeps) => {
    const revInside = await checkExpectedRevision(options.root, options.expectedRevision);
    if (!revInside.ok) {
      return { ok: false, failure: revInside.failure };
    }
    const validated = await validateProposalOverlay(options.root, options.items, lockedDeps);
    if (!validated.ok) {
      return { ok: false, failure: validated.failure };
    }
    const written = await commitMemorySiteStateToDisk(options.root, validated.state, lockedDeps);
    if (!written.ok) {
      return written;
    }
    const committed = await commitChanges({
      root: options.root,
      command: options.commitCommand,
      summary: options.commitSummary,
      ...(options.commitDetails === undefined ? {} : { details: options.commitDetails }),
      paths: written.touchedPaths,
      noCommit: options.noCommit,
    });
    if (!committed.ok) {
      return { ok: false, failure: committed.failure };
    }
    let afterExtra: Readonly<Record<string, unknown>> | undefined;
    if (options.afterDirectApply !== undefined) {
      const afterOutcome = await options.afterDirectApply(lockedDeps);
      if (!afterOutcome.ok) {
        return {
          ok: false,
          failure: {
            ...afterOutcome.failure,
            commitId: committed.commitId,
            touchedPaths: written.touchedPaths,
          },
        };
      }
      afterExtra = afterOutcome.extra;
    }
    const nextRev = await computeContentRevision(options.root, lockedDeps.now);
    return {
      ok: true,
      value: {
        staged: false,
        ...(afterExtra === undefined ? {} : afterExtra),
        safetyTier,
        intentSize,
        touchedPaths: written.touchedPaths,
        revision: nextRev.ok ? nextRev.value.revision : revInside.currentRevision,
        overlay: validated.overlay,
        ...(committed.commitId === null ? {} : { commit: committed.commitId }),
      },
    };
  });
}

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
  const rev = await computeContentRevision(root, ctx.deps.now);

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
    ...(rev.ok ? { currentRevision: rev.value.revision } : {}),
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
  const dryRun = args['dryRun'] === true;
  const expectedRevision =
    typeof args['expectedRevision'] === 'string' ? args['expectedRevision'] : undefined;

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

  const deps = effectiveDeps(ctx.deps);
  const preRev = await checkExpectedRevision(root, expectedRevision);
  if (!preRev.ok) {
    return errorResult('内容修订指纹冲突或项目不可读', preRev.failure);
  }
  const policyRes = await readAiPolicy(root, deps.now);
  const safetyTier = policyRes.ok ? policyRes.value.safetyTier : 'tiered';
  const shouldStage = shouldStageProposal(safetyTier, classifyWriteIntent('upsert-work', 1));

  if (dryRun || shouldStage) {
    const loaded = await loadBlockContent(root, { includePages: false });
    if (!loaded.ok) {
      return errorResult('无法加载项目内容', loaded.failure);
    }
    const knownAssets = new Set(loaded.value.assets.map((asset) => asset.id));
    const missingAssets = assetIds.filter((id) => !knownAssets.has(id));
    if (missingAssets.length > 0) {
      return errorResult('操作未通过校验，未写入任何文件', {
        reason: 'assets-not-found',
        missingAssets,
      });
    }
    if (coverAssetId !== null && !assetIds.includes(coverAssetId)) {
      return errorResult('操作未通过校验，未写入任何文件', {
        reason: 'cover-not-in-members',
        coverAssetId,
      });
    }
    if (
      collectionId !== undefined &&
      !loaded.value.collections.some((c) => c.id === collectionId)
    ) {
      return errorResult('操作未通过校验，未写入任何文件', {
        reason: 'collection-not-found',
        collectionId,
      });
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
      return schemaValidationErrorResult('作品校验失败', parsed.error.issues);
    }

    const item: ProposalItem = {
      id: deps.newId(),
      title: `创建作品 ${parsed.data.title}`,
      meta: parsed.data.kind === 'series' ? '组照' : '单图',
      operation: 'upsert-work',
      targetKind: 'work',
      targetId: id,
      targetPath: `content/works/${id}.md`,
      risk: 'low',
      after: parsed.data,
      patch: {
        work: parsed.data,
        body,
        ...(collectionId === undefined ? {} : { collectionId }),
      },
      selectedByDefault: true,
    };

    return routeProposalItems({
      ctx,
      root,
      title: `创建作品 ${parsed.data.title}`,
      summary: `新增${parsed.data.kind === 'series' ? '组照' : '单图'}作品`,
      operation: 'upsert-work',
      entityCount: 1,
      items: [item],
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
      dryRun,
      noCommit,
      commitCommand: 'content work create',
      commitSummary: id,
    });
  }

  return runWithV2WriteLock(ctx, root, async (lockedDeps) => {
    const revInside = await checkExpectedRevision(root, expectedRevision);
    if (!revInside.ok) {
      return { ok: false, failure: revInside.failure };
    }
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

    const id = lockedDeps.newId();
    const candidate: Work =
      assetIds.length === 1
        ? {
            id,
            kind: 'single',
            title,
            text: textMap,
            customFields: [],
            createdAt: lockedDeps.now().toISOString(),
            withdrawn: false,
            assetId: assetIds[0]!,
          }
        : {
            id,
            kind: 'series',
            title,
            text: textMap,
            customFields: [],
            createdAt: lockedDeps.now().toISOString(),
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
        const { rm } = await import('node:fs/promises');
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
  const dryRun = args['dryRun'] === true;
  const expectedRevision =
    typeof args['expectedRevision'] === 'string' ? args['expectedRevision'] : undefined;

  if (action !== 'create' && collectionId === undefined) {
    return errorResult(`${action} 操作必须提供 collectionId`);
  }

  const deps = effectiveDeps(ctx.deps);
  const preRev = await checkExpectedRevision(root, expectedRevision);
  if (!preRev.ok) {
    return errorResult('内容修订指纹冲突或项目不可读', preRev.failure);
  }
  const policyRes = await readAiPolicy(root, deps.now);
  const safetyTier = policyRes.ok ? policyRes.value.safetyTier : 'tiered';
  const shouldStage = shouldStageProposal(safetyTier, classifyWriteIntent('upsert-collection', 1));

  if (dryRun || shouldStage) {
    const loaded = await loadBlockContent(root, { includePages: false });
    if (!loaded.ok) {
      return errorResult('无法加载项目内容', loaded.failure);
    }
    const knownWorks = new Set(loaded.value.works.map((work) => work.id));
    if (workIds !== undefined) {
      const missingWorks = workIds.filter((id) => !knownWorks.has(id));
      if (missingWorks.length > 0) {
        return errorResult('操作未通过校验，未写入任何文件', {
          reason: 'works-not-found',
          missingWorks,
        });
      }
    }

    const current = [...loaded.value.collections];
    let targetId = collectionId ?? '';
    let nextCollection: Collection;

    if (action === 'create') {
      const resolvedParentId = parentId ?? null;
      if (resolvedParentId !== null && !current.some((entry) => entry.id === resolvedParentId)) {
        return errorResult('父合集不存在', {
          reason: 'parent-not-found',
          parentId: resolvedParentId,
        });
      }
      const siblings = current.filter((entry) => entry.parentId === resolvedParentId);
      const maxOrder = siblings.reduce((max, entry) => Math.max(max, entry.order), -1);
      targetId = deps.newId();
      nextCollection = {
        id: targetId,
        parentId: resolvedParentId,
        name: name && name.length > 0 ? name : '未命名合集',
        order: maxOrder + 1,
        workIds: workIds ? [...new Set(workIds)] : [],
        withdrawn: false,
      };
    } else {
      const target = current.find((entry) => entry.id === collectionId);
      if (target === undefined) {
        return errorResult('合集不存在', { reason: 'collection-not-found', collectionId });
      }
      let updated: Collection = target;
      if (action === 'rename') {
        if (name === undefined || name.length === 0) {
          return errorResult('合集名称不能为空', { reason: 'empty-name' });
        }
        updated = { ...updated, name };
      } else if (action === 'set_works') {
        updated = { ...updated, workIds: [...new Set(workIds ?? [])] };
      } else if (action === 'add_works') {
        const merged = [...updated.workIds];
        for (const workId of workIds ?? []) {
          if (!merged.includes(workId)) merged.push(workId);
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
          return errorResult('父合集设置不合法', { reason: 'invalid-parent', parentId });
        }
        updated = { ...updated, parentId };
      }
      nextCollection = updated;
    }

    const item: ProposalItem = {
      id: deps.newId(),
      title:
        action === 'create' ? `创建合集 ${nextCollection.name}` : `更新合集 ${nextCollection.name}`,
      meta: '合集管理',
      operation: 'upsert-collection',
      targetKind: 'collection',
      targetId,
      targetPath: 'content/collections.json',
      risk: 'low',
      after: nextCollection,
      patch: { collection: nextCollection },
      selectedByDefault: true,
    };

    return routeProposalItems({
      ctx,
      root,
      title: item.title,
      summary: `合集 ${action}`,
      operation: 'upsert-collection',
      entityCount: 1,
      items: [item],
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
      dryRun,
      noCommit,
      commitCommand: action === 'create' ? 'content collection create' : 'link set',
      commitSummary: targetId,
    });
  }

  return runWithV2WriteLock(ctx, root, async (lockedDeps) => {
    const revInside = await checkExpectedRevision(root, expectedRevision);
    if (!revInside.ok) {
      return { ok: false, failure: revInside.failure };
    }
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
      targetId = lockedDeps.newId();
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
  const explicitFamilyId =
    isRecord(raw['family']) &&
    typeof raw['family']['id'] === 'string' &&
    raw['family']['id'].trim() !== ''
      ? raw['family']['id'].trim()
      : typeof raw['familyId'] === 'string' && raw['familyId'].trim() !== ''
        ? raw['familyId'].trim()
        : undefined;
  const preferredFamilyId = explicitFamilyId ?? defaultFamily?.id;

  const matchedEntry =
    requestedOrigin === 'design' && explicitFamilyId !== undefined
      ? catalog.find(
          (entry) =>
            entry.origin === requestedOrigin &&
            entry.blockId === blockId &&
            entry.family?.id === explicitFamilyId,
        )
      : (catalog.find(
          (entry) =>
            entry.origin === requestedOrigin &&
            entry.blockId === blockId &&
            (preferredFamilyId === undefined || entry.family?.id === preferredFamilyId),
        ) ??
        catalog.find((entry) => entry.origin === requestedOrigin && entry.blockId === blockId));

  if (
    requestedOrigin === 'design' &&
    explicitFamilyId !== undefined &&
    matchedEntry === undefined
  ) {
    return {
      ok: false,
      reason: `在风格族 ${explicitFamilyId} 中找不到板块：${blockId}`,
    };
  }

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

async function computeNextPageFromBlockOp(
  root: string,
  pageId: string,
  operation: 'append' | 'replace_all' | 'replace_at' | 'reorder' | 'remove',
  args: Record<string, unknown>,
  deps: KernelDeps,
): Promise<
  | {
      readonly ok: true;
      readonly before: PageV2;
      readonly after: PageV2;
      readonly body: string;
      readonly path: string;
    }
  | { readonly ok: false; readonly failure: unknown }
> {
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
    if (ordered.length !== currentBlocks.length || new Set(ordered).size !== currentBlocks.length) {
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

  return {
    ok: true,
    before: pageDoc.value,
    after: schemaCheck.data,
    body: pageDoc.body,
    path: pageDoc.path,
  };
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
  const dryRun = args['dryRun'] === true;
  const expectedRevision =
    typeof args['expectedRevision'] === 'string' ? args['expectedRevision'] : undefined;

  const deps = effectiveDeps(ctx.deps);
  const preRev = await checkExpectedRevision(root, expectedRevision);
  if (!preRev.ok) {
    return errorResult('内容修订指纹冲突或项目不可读', preRev.failure);
  }
  const policyRes = await readAiPolicy(root, deps.now);
  const safetyTier = policyRes.ok ? policyRes.value.safetyTier : 'tiered';
  const blockInputCount = Array.isArray(args['blocks']) ? args['blocks'].length : 1;
  const shouldStage = shouldStageProposal(
    safetyTier,
    classifyWriteIntent('update-page-blocks', blockInputCount, { subOp: operation }),
  );

  if (dryRun || shouldStage) {
    const computed = await computeNextPageFromBlockOp(root, pageId, operation, args, deps);
    if (!computed.ok) {
      return errorResult('操作未通过校验，未写入任何文件', computed.failure);
    }
    const opLabels: Record<typeof operation, string> = {
      append: '追加页面板块',
      replace_all: '整页板块重排',
      replace_at: '替换局部板块',
      reorder: '重排板块顺序',
      remove: '移除页面板块',
    };
    const item: ProposalItem = {
      id: deps.newId(),
      title: `${opLabels[operation]} · ${computed.after.title}`,
      meta: computed.after.title,
      operation: 'update-page-blocks',
      targetKind: 'page',
      targetId: pageId,
      targetPath: `content/pages/${pageId}.md`,
      risk: operation === 'replace_all' || operation === 'remove' ? 'medium' : 'low',
      before: computed.before,
      after: computed.after,
      patch: {
        blocks: computed.after.layout.blocks,
        ...(computed.after.layout.pageHeading === undefined
          ? {}
          : { pageHeading: computed.after.layout.pageHeading }),
      },
      selectedByDefault: true,
    };

    return routeProposalItems({
      ctx,
      root,
      title: `${computed.after.title}板块调整`,
      summary: opLabels[operation],
      operation: 'update-page-blocks',
      entityCount: blockInputCount,
      subOp: operation,
      items: [item],
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
      dryRun,
      noCommit,
      commitCommand: 'link set',
      commitSummary: pageId,
    });
  }

  return runWithV2WriteLock(ctx, root, async (lockedDeps) => {
    const revInside = await checkExpectedRevision(root, expectedRevision);
    if (!revInside.ok) {
      return { ok: false, failure: revInside.failure };
    }
    const computed = await computeNextPageFromBlockOp(root, pageId, operation, args, lockedDeps);
    if (!computed.ok) {
      return { ok: false, failure: computed.failure };
    }

    const draftCheck = await validateBlockPageDraft(root, computed.after, {
      toolVersion: lockedDeps.appVersion,
      ...(lockedDeps.productionStyleFamilyRoots === undefined
        ? {}
        : { productionStyleFamilyRoots: lockedDeps.productionStyleFamilyRoots }),
      ...(lockedDeps.runtimeVendorRoots === undefined
        ? {}
        : { runtimeVendorRoots: lockedDeps.runtimeVendorRoots }),
    });
    if (!draftCheck.ok) {
      return { ok: false, failure: draftCheck.failure };
    }

    const relativePath = `content/pages/${pageId}.md`;
    try {
      await writeTextAtomic(computed.path, writeFrontMatter(computed.after, computed.body));
    } catch (error) {
      return { ok: false, failure: ioFailureOf(error) };
    }

    const committed = await commitChanges({
      root,
      command: 'link set',
      summary: pageId,
      details: { page: pageId, operation, blocks: computed.after.layout.blocks.length },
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
        blockCount: computed.after.layout.blocks.length,
        blocks: computed.after.layout.blocks.map((block, index) => ({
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
  const dryRun = args['dryRun'] === true;
  const expectedRevision =
    typeof args['expectedRevision'] === 'string' ? args['expectedRevision'] : undefined;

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
    return schemaValidationErrorResult('主题参数不合法', patchCheck.error.issues);
  }

  const deps = effectiveDeps(ctx.deps);
  const preRev = await checkExpectedRevision(root, expectedRevision);
  if (!preRev.ok) {
    return errorResult('内容修订指纹冲突或项目不可读', preRev.failure);
  }
  const policyRes = await readAiPolicy(root, deps.now);
  const safetyTier = policyRes.ok ? policyRes.value.safetyTier : 'tiered';
  const shouldStage = shouldStageProposal(safetyTier, classifyWriteIntent('update-site-theme', 1));

  if (dryRun || shouldStage) {
    const projectDoc = await readProjectDocument(root);
    if (!projectDoc.ok || projectDoc.value.kind !== 'v2') {
      return errorResult('仅支持 v2 站点', { reason: 'not-v2-project' });
    }
    const item: ProposalItem = {
      id: deps.newId(),
      title: '更新全站视觉主题',
      meta: Object.keys(patchCheck.data).join(', '),
      operation: 'update-site-theme',
      targetKind: 'project',
      targetId: 'project',
      targetPath: 'project.json',
      risk: 'low',
      before: projectDoc.value.value.site.theme ?? {},
      after: { ...(projectDoc.value.value.site.theme ?? {}), ...patchCheck.data },
      patch: { theme: patchCheck.data },
      selectedByDefault: true,
    };

    return routeProposalItems({
      ctx,
      root,
      title: '更新全站视觉主题',
      summary: '站点主题参数调整',
      operation: 'update-site-theme',
      entityCount: 1,
      items: [item],
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
      dryRun,
      noCommit,
      commitCommand: 'link set',
      commitSummary: 'site theme',
    });
  }

  return runWithV2WriteLock(ctx, root, async () => {
    const revInside = await checkExpectedRevision(root, expectedRevision);
    if (!revInside.ok) {
      return { ok: false, failure: revInside.failure };
    }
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

// ===== Track 1D 领域意图工具（5 个合并意图入口）=====

function copyStringMap(src: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(src)) {
    if (typeof v === 'string') {
      out[k] = v;
    }
  }
  return out;
}

async function handleUpsertWorksAndCollections(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const deps = effectiveDeps(ctx.deps);
  const dryRun = args['dryRun'] === true;
  const noCommit = args['noCommit'] === true;
  const expectedRevision =
    typeof args['expectedRevision'] === 'string' ? args['expectedRevision'] : undefined;

  const loaded = await loadBlockContent(root, { includePages: false });
  if (!loaded.ok) {
    return errorResult('无法加载项目内容', loaded.failure);
  }
  const knownAssets = new Set(loaded.value.assets.map((a) => a.id));
  const workMap = new Map(loaded.value.works.map((w) => [w.id, w]));
  const workingCollections = [...loaded.value.collections];

  const rawWorks = Array.isArray(args['works']) ? args['works'] : [];
  const rawCollections = Array.isArray(args['collections']) ? args['collections'] : [];
  const deleteWorkIds = Array.isArray(args['deleteWorkIds'])
    ? args['deleteWorkIds'].filter((id): id is string => typeof id === 'string')
    : [];
  const deleteCollectionIds = Array.isArray(args['deleteCollectionIds'])
    ? args['deleteCollectionIds'].filter((id): id is string => typeof id === 'string')
    : [];

  if (
    rawWorks.length === 0 &&
    rawCollections.length === 0 &&
    deleteWorkIds.length === 0 &&
    deleteCollectionIds.length === 0
  ) {
    return errorResult('请至少提供 works、collections、deleteWorkIds 或 deleteCollectionIds 之一');
  }

  const items: ProposalItem[] = [];

  for (const raw of rawWorks) {
    if (!isRecord(raw)) {
      return errorResult('works 成员必须是对象');
    }
    const existingId = typeof raw['id'] === 'string' ? raw['id'] : undefined;
    const existing = existingId !== undefined ? workMap.get(existingId) : undefined;
    if (existingId !== undefined && existing === undefined) {
      return errorResult(`找不到要更新的作品：${existingId}`);
    }
    const workId = existing?.id ?? deps.newId();
    const assetIds = Array.isArray(raw['assetIds'])
      ? raw['assetIds'].filter((id): id is string => typeof id === 'string')
      : existing !== undefined
        ? existing.kind === 'single'
          ? [existing.assetId]
          : existing.members
        : [];
    if (assetIds.length === 0) {
      return errorResult('新建作品必须提供非空 assetIds');
    }
    const missingAsset = assetIds.find((id) => !knownAssets.has(id));
    if (missingAsset !== undefined) {
      return errorResult(`素材不存在：${missingAsset}`);
    }
    const title =
      typeof raw['title'] === 'string' && raw['title'].trim() !== ''
        ? raw['title'].trim()
        : (existing?.title ?? '未命名作品');
    const text: Record<string, string> =
      existing?.text === undefined ? {} : copyStringMap(existing.text);
    if (raw['text'] !== undefined) {
      if (!isRecord(raw['text'])) {
        return errorResult('作品 text 必须是语言到字符串的映射对象');
      }
      for (const [loc, val] of Object.entries(raw['text'])) {
        if (typeof val !== 'string') {
          return errorResult(`作品 text.${loc} 必须是字符串`);
        }
        text[loc] = val;
      }
    }
    let mergedTitleLocalized: Record<string, string> | undefined =
      existing?.titleLocalized === undefined ? undefined : copyStringMap(existing.titleLocalized);
    if (raw['titleLocalized'] !== undefined) {
      if (!isRecord(raw['titleLocalized'])) {
        return errorResult('作品 titleLocalized 必须是语言到字符串的映射对象');
      }
      mergedTitleLocalized = { ...(mergedTitleLocalized ?? {}) };
      for (const [loc, val] of Object.entries(raw['titleLocalized'])) {
        if (typeof val !== 'string') {
          return errorResult(`作品 titleLocalized.${loc} 必须是字符串`);
        }
        mergedTitleLocalized[loc] = val;
      }
    }
    let mergedSceneNotesLocalized: Record<string, Record<string, string>> | undefined =
      existing?.kind === 'series' && existing.sceneNotesLocalized !== undefined
        ? Object.fromEntries(
            Object.entries(existing.sceneNotesLocalized).map(([aid, map]) => [
              aid,
              map === undefined ? {} : copyStringMap(map),
            ]),
          )
        : undefined;
    if (raw['sceneNotesLocalized'] !== undefined) {
      if (!isRecord(raw['sceneNotesLocalized'])) {
        return errorResult('作品 sceneNotesLocalized 必须是素材 ID 到多语言对象的映射');
      }
      mergedSceneNotesLocalized = { ...(mergedSceneNotesLocalized ?? {}) };
      for (const [aid, locMap] of Object.entries(raw['sceneNotesLocalized'])) {
        if (!isRecord(locMap)) {
          return errorResult(`作品 sceneNotesLocalized.${aid} 必须是语言到字符串的映射对象`);
        }
        const nextLocMap: Record<string, string> = { ...(mergedSceneNotesLocalized[aid] ?? {}) };
        for (const [loc, val] of Object.entries(locMap)) {
          if (typeof val !== 'string') {
            return errorResult(`作品 sceneNotesLocalized.${aid}.${loc} 必须是字符串`);
          }
          nextLocMap[loc] = val;
        }
        mergedSceneNotesLocalized[aid] = nextLocMap;
      }
    }
    const withdrawn =
      typeof raw['withdrawn'] === 'boolean' ? raw['withdrawn'] : (existing?.withdrawn ?? false);
    const coverAssetId =
      raw['coverAssetId'] === null || typeof raw['coverAssetId'] === 'string'
        ? raw['coverAssetId']
        : existing?.kind === 'series'
          ? existing.coverAssetId
          : null;

    const nextWork: Work =
      assetIds.length === 1
        ? {
            id: workId,
            kind: 'single',
            title,
            ...(mergedTitleLocalized === undefined || Object.keys(mergedTitleLocalized).length === 0
              ? {}
              : { titleLocalized: mergedTitleLocalized }),
            text,
            customFields: existing?.customFields ?? [],
            createdAt: existing?.createdAt ?? deps.now().toISOString(),
            withdrawn,
            assetId: assetIds[0]!,
          }
        : {
            id: workId,
            kind: 'series',
            title,
            ...(mergedTitleLocalized === undefined || Object.keys(mergedTitleLocalized).length === 0
              ? {}
              : { titleLocalized: mergedTitleLocalized }),
            text,
            customFields: existing?.customFields ?? [],
            createdAt: existing?.createdAt ?? deps.now().toISOString(),
            withdrawn,
            members: [...assetIds],
            coverAssetId,
            sceneNotes: existing?.kind === 'series' ? existing.sceneNotes : {},
            ...(mergedSceneNotesLocalized === undefined ||
            Object.keys(mergedSceneNotesLocalized).length === 0
              ? {}
              : { sceneNotesLocalized: mergedSceneNotesLocalized }),
          };

    const parsed = WorkSchema.safeParse(nextWork);
    if (!parsed.success) {
      return schemaValidationErrorResult('作品校验失败', parsed.error.issues);
    }
    workMap.set(workId, parsed.data);
    const body = typeof raw['body'] === 'string' ? raw['body'] : undefined;
    const collectionId = typeof raw['collectionId'] === 'string' ? raw['collectionId'] : undefined;

    items.push({
      id: deps.newId(),
      title: `${existing ? '更新' : '创建'}作品 ${parsed.data.title}`,
      meta: parsed.data.kind === 'series' ? '组照' : '单图',
      operation: 'upsert-work',
      targetKind: 'work',
      targetId: workId,
      targetPath: `content/works/${workId}.md`,
      risk: 'low',
      ...(existing === undefined ? {} : { before: existing }),
      after: parsed.data,
      patch: {
        work: parsed.data,
        ...(body === undefined ? {} : { body }),
        ...(collectionId === undefined ? {} : { collectionId }),
      },
      selectedByDefault: true,
    });
  }

  for (const raw of rawCollections) {
    if (!isRecord(raw)) {
      return errorResult('collections 成员必须是对象');
    }
    const existingId = typeof raw['id'] === 'string' ? raw['id'] : undefined;
    const existingIdx =
      existingId !== undefined ? workingCollections.findIndex((c) => c.id === existingId) : -1;
    const existing = existingIdx >= 0 ? workingCollections[existingIdx] : undefined;
    if (existingId !== undefined && existing === undefined) {
      return errorResult(`找不到要更新的合集：${existingId}`);
    }
    const colId = existing?.id ?? deps.newId();
    const parentId =
      raw['parentId'] === null
        ? null
        : typeof raw['parentId'] === 'string'
          ? raw['parentId']
          : (existing?.parentId ?? null);
    if (
      parentId !== null &&
      !workingCollections.some((c) => c.id === parentId) &&
      parentId !== colId
    ) {
      return errorResult(`父合集不存在：${parentId}`);
    }
    if (existing !== undefined && wouldCreateCollectionCycle(workingCollections, colId, parentId)) {
      return errorResult(`合集父级设置会形成环：${colId}`);
    }
    const nextWorkIds = Array.isArray(raw['workIds'])
      ? [...new Set(raw['workIds'].filter((id): id is string => typeof id === 'string'))]
      : (existing?.workIds ?? []);
    let mergedNameLocalized: Record<string, string> | undefined =
      existing?.nameLocalized === undefined ? undefined : copyStringMap(existing.nameLocalized);
    if (raw['nameLocalized'] !== undefined) {
      if (!isRecord(raw['nameLocalized'])) {
        return errorResult('合集 nameLocalized 必须是语言到字符串的映射对象');
      }
      mergedNameLocalized = { ...(mergedNameLocalized ?? {}) };
      for (const [loc, val] of Object.entries(raw['nameLocalized'])) {
        if (typeof val !== 'string') {
          return errorResult(`合集 nameLocalized.${loc} 必须是字符串`);
        }
        mergedNameLocalized[loc] = val;
      }
    }
    const nextCol: Collection = {
      id: colId,
      parentId,
      name:
        typeof raw['name'] === 'string' && raw['name'].trim() !== ''
          ? raw['name'].trim()
          : (existing?.name ?? '未命名合集'),
      ...(mergedNameLocalized === undefined || Object.keys(mergedNameLocalized).length === 0
        ? {}
        : { nameLocalized: mergedNameLocalized }),
      order:
        typeof raw['order'] === 'number' && Number.isInteger(raw['order'])
          ? raw['order']
          : (existing?.order ?? workingCollections.length),
      workIds: nextWorkIds,
      withdrawn:
        typeof raw['withdrawn'] === 'boolean' ? raw['withdrawn'] : (existing?.withdrawn ?? false),
    };
    const parsedCol = CollectionSchema.safeParse(nextCol);
    if (!parsedCol.success) {
      return schemaValidationErrorResult('合集校验失败', parsedCol.error.issues);
    }
    if (existingIdx >= 0) {
      workingCollections[existingIdx] = parsedCol.data;
    } else {
      workingCollections.push(parsedCol.data);
    }

    items.push({
      id: deps.newId(),
      title: `${existing ? '更新' : '创建'}合集 ${parsedCol.data.name}`,
      meta: '合集',
      operation: 'upsert-collection',
      targetKind: 'collection',
      targetId: colId,
      targetPath: 'content/collections.json',
      risk: 'low',
      ...(existing === undefined ? {} : { before: existing }),
      after: parsedCol.data,
      patch: { collection: parsedCol.data },
      selectedByDefault: true,
    });
  }

  for (const workId of deleteWorkIds) {
    if (!ID_PATTERN.test(workId)) {
      return errorResult(`非法的作品 ID：${workId}`);
    }
    const existing = workMap.get(workId);
    if (existing === undefined) {
      return errorResult(
        `找不到待删除的作品：${workId}`,
        preconditionError('not-found', `content/works/${workId}.md`),
      );
    }
    items.push({
      id: deps.newId(),
      title: `删除作品 ${existing.title}`,
      meta: '移入回收区',
      operation: 'delete-work',
      targetKind: 'work',
      targetId: workId,
      targetPath: `content/works/${workId}.md`,
      risk: 'high',
      before: existing,
      selectedByDefault: true,
    });
  }

  for (const colId of deleteCollectionIds) {
    if (!ID_PATTERN.test(colId)) {
      return errorResult(`非法的合集 ID：${colId}`);
    }
    const existing = workingCollections.find((c) => c.id === colId);
    if (existing === undefined) {
      return errorResult(
        `找不到待删除的合集：${colId}`,
        preconditionError('not-found', 'content/collections.json'),
      );
    }
    items.push({
      id: deps.newId(),
      title: `删除合集 ${existing.name}`,
      meta: '移入回收区',
      operation: 'delete-collection',
      targetKind: 'collection',
      targetId: colId,
      targetPath: 'content/collections.json',
      risk: 'high',
      before: existing,
      selectedByDefault: true,
    });
  }

  const primaryOp: ProposalOperationKind =
    deleteWorkIds.length > 0
      ? 'delete-work'
      : deleteCollectionIds.length > 0
        ? 'delete-collection'
        : rawWorks.length > 0
          ? 'upsert-work'
          : 'upsert-collection';

  return routeProposalItems({
    ctx,
    root,
    title: `作品与合集变更 ${items.length} 项`,
    summary: '批量作品与合集维护',
    operation: primaryOp,
    entityCount: items.length,
    items,
    ...(expectedRevision === undefined ? {} : { expectedRevision }),
    dryRun,
    noCommit,
    commitCommand: 'content upsert',
    commitSummary: `${items.length}-items`,
  });
}

async function handleManagePagesAndNav(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const deps = effectiveDeps(ctx.deps);
  const action = args['action'];
  const dryRun = args['dryRun'] === true;
  const noCommit = args['noCommit'] === true;
  const expectedRevision =
    typeof args['expectedRevision'] === 'string' ? args['expectedRevision'] : undefined;

  const projectDoc = await readProjectDocument(root);
  if (!projectDoc.ok || projectDoc.value.kind !== 'v2') {
    return errorResult('仅支持 v2 站点', { reason: 'not-v2-project' });
  }
  const project = projectDoc.value.value;
  const pageDocs = await readPageDocuments(root);
  const v2Pages = new Map<string, { page: PageV2; body: string }>();
  for (const doc of pageDocs) {
    if (doc.kind === 'v2') {
      v2Pages.set(doc.value.id, { page: doc.value, body: doc.body });
    }
  }

  const items: ProposalItem[] = [];
  let primaryOp: ProposalOperationKind = 'upsert-page';

  if (action === 'create_page') {
    const kindParsed = PageKindSchema.safeParse(args['kind'] ?? 'custom');
    if (!kindParsed.success || kindParsed.data === 'home') {
      return errorResult('新建页面 kind 必须是 about | gallery | custom | detail-preset');
    }
    const pageId = deps.newId();
    const title =
      typeof args['title'] === 'string' && args['title'].trim() !== ''
        ? args['title'].trim()
        : '新建页面';
    const parentId = typeof args['parentId'] === 'string' ? args['parentId'] : null;
    const order =
      typeof args['order'] === 'number' && Number.isInteger(args['order'])
        ? args['order']
        : v2Pages.size;
    const inNavigation = args['inNavigation'] === true;
    const intro: Record<string, string> = {};
    if (args['intro'] !== undefined) {
      if (!isRecord(args['intro'])) {
        return errorResult('页面 intro 必须是语言到字符串的映射对象');
      }
      for (const [loc, val] of Object.entries(args['intro'])) {
        if (typeof val !== 'string') {
          return errorResult(`页面 intro.${loc} 必须是字符串`);
        }
        intro[loc] = val;
      }
    }
    const body = typeof args['body'] === 'string' ? args['body'] : '';

    const page: PageV2 = {
      id: pageId,
      kind: kindParsed.data,
      parentId,
      title,
      intro,
      inNavigation,
      order,
      withdrawn: false,
      layout: {
        mode: 'blocks',
        blocks: [],
        chrome: { navigation: 'auto', footer: 'auto' },
      },
    };
    const slugInput = isRecord(args['addresses']) ? args['addresses'] : undefined;
    const addressesPatch: Record<string, string> = {};
    for (const locale of project.site.locales) {
      const provided =
        slugInput && typeof slugInput[locale] === 'string' ? slugInput[locale] : undefined;
      addressesPatch[locale] = provided ?? `page-${pageId.slice(-6).toLowerCase()}`;
    }
    const nextNavigation = inNavigation
      ? [
          ...project.navigation,
          {
            pageId,
            label: { [project.site.sourceLocale]: title },
            order: project.navigation.length,
          },
        ]
      : undefined;

    items.push({
      id: deps.newId(),
      title: `新建页面 ${title}`,
      meta: kindParsed.data,
      operation: 'upsert-page',
      targetKind: 'page',
      targetId: pageId,
      targetPath: `content/pages/${pageId}.md`,
      risk: 'low',
      after: page,
      patch: {
        page,
        body,
        addresses: addressesPatch,
        ...(nextNavigation === undefined ? {} : { navigation: nextNavigation }),
      },
      selectedByDefault: true,
    });
  } else if (action === 'update_page' || action === 'update_address') {
    const pageId = typeof args['pageId'] === 'string' ? args['pageId'] : '';
    const existing = v2Pages.get(pageId);
    if (existing === undefined) {
      return errorResult(`找不到页面：${pageId}`);
    }
    const nextIntro: Record<string, string> = copyStringMap(existing.page.intro);
    if (args['intro'] !== undefined) {
      if (!isRecord(args['intro'])) {
        return errorResult('页面 intro 必须是语言到字符串的映射对象');
      }
      for (const [loc, val] of Object.entries(args['intro'])) {
        if (typeof val !== 'string') {
          return errorResult(`页面 intro.${loc} 必须是字符串`);
        }
        nextIntro[loc] = val;
      }
    }
    const nextPage: PageV2 = {
      ...existing.page,
      ...(typeof args['title'] === 'string' && args['title'].trim() !== ''
        ? { title: args['title'].trim() }
        : {}),
      ...(args['intro'] === undefined ? {} : { intro: nextIntro }),
      ...(args['parentId'] === null || typeof args['parentId'] === 'string'
        ? { parentId: args['parentId'] }
        : {}),
      ...(typeof args['order'] === 'number' && Number.isInteger(args['order'])
        ? { order: args['order'] }
        : {}),
      ...(typeof args['withdrawn'] === 'boolean' ? { withdrawn: args['withdrawn'] } : {}),
      ...(typeof args['inNavigation'] === 'boolean' ? { inNavigation: args['inNavigation'] } : {}),
    };
    const body = typeof args['body'] === 'string' ? args['body'] : existing.body;
    const addressesPatch = isRecord(args['addresses']) ? args['addresses'] : undefined;
    items.push({
      id: deps.newId(),
      title: `更新页面 ${nextPage.title}`,
      meta: action === 'update_address' ? '地址调整' : '页面设置',
      operation: 'upsert-page',
      targetKind: 'page',
      targetId: pageId,
      targetPath: `content/pages/${pageId}.md`,
      risk: 'low',
      before: existing.page,
      after: nextPage,
      patch: {
        page: nextPage,
        body,
        ...(addressesPatch === undefined ? {} : { addresses: addressesPatch }),
      },
      selectedByDefault: true,
    });
  } else if (action === 'delete_page') {
    const pageId = typeof args['pageId'] === 'string' ? args['pageId'] : '';
    const existing = v2Pages.get(pageId);
    if (existing === undefined) {
      return errorResult(`找不到页面：${pageId}`);
    }
    if (existing.page.kind === 'home') {
      return errorResult(
        '首页受保护，不允许删除',
        preconditionError('invalid-state', `content/pages/${pageId}.md`),
      );
    }
    primaryOp = 'delete-page';
    items.push({
      id: deps.newId(),
      title: `删除页面 ${existing.page.title}`,
      meta: '移入回收区',
      operation: 'delete-page',
      targetKind: 'page',
      targetId: pageId,
      targetPath: `content/pages/${pageId}.md`,
      risk: 'high',
      before: existing.page,
      selectedByDefault: true,
    });
  } else if (action === 'set_navigation') {
    const navParsed = NavigationItemSchema.array().safeParse(args['navigation']);
    if (!navParsed.success) {
      return schemaValidationErrorResult('navigation 参数不合法', navParsed.error.issues);
    }
    const orders = navParsed.data.map((n) => n.order);
    if (new Set(orders).size !== orders.length) {
      return errorResult('导航槽位 order 不允许重复');
    }
    for (const nav of navParsed.data) {
      if (!v2Pages.has(nav.pageId)) {
        return errorResult(`导航指向的页面不存在：${nav.pageId}`);
      }
    }
    primaryOp = 'update-copy-i18n';
    items.push({
      id: deps.newId(),
      title: '更新顶部导航顺序与文案',
      meta: `${navParsed.data.length} 项`,
      operation: 'update-copy-i18n',
      targetKind: 'project',
      targetId: 'project',
      targetPath: 'project.json',
      risk: 'low',
      before: project.navigation,
      after: navParsed.data,
      patch: { navigation: navParsed.data },
      selectedByDefault: true,
    });
  } else {
    return errorResult(
      'action 必须是 create_page | update_page | delete_page | update_address | set_navigation',
    );
  }

  return routeProposalItems({
    ctx,
    root,
    title: items[0]?.title ?? '页面与导航更新',
    summary: `页面与导航操作 ${String(action)}`,
    operation: primaryOp,
    entityCount: items.length,
    items,
    ...(expectedRevision === undefined ? {} : { expectedRevision }),
    dryRun,
    noCommit,
    commitCommand: 'content page',
    commitSummary: String(action),
  });
}

async function handleComposePageBlocks(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const deps = effectiveDeps(ctx.deps);
  const operation = args['operation'];

  if (operation === 'elicit_layout') {
    const title =
      typeof args['elicitationTitle'] === 'string' ? args['elicitationTitle'] : '选择页面版式';
    const prompt =
      typeof args['elicitationPrompt'] === 'string'
        ? args['elicitationPrompt']
        : '请确认期望的板块布局方案：';
    const rawOpts = Array.isArray(args['elicitationOptions']) ? args['elicitationOptions'] : [];
    const options = rawOpts.filter(isRecord).map((opt, idx) => ({
      id: typeof opt['id'] === 'string' ? opt['id'] : `opt-${idx + 1}`,
      label: typeof opt['label'] === 'string' ? opt['label'] : `方案 ${idx + 1}`,
      ...(typeof opt['description'] === 'string' ? { description: opt['description'] } : {}),
    }));
    if (options.length === 0) {
      return errorResult('elicit_layout 需要提供非空 elicitationOptions');
    }
    const payload = buildElicitationPayload(
      {
        title,
        prompt,
        fieldName: 'layoutChoice',
        options,
        ...(typeof args['defaultOptionId'] === 'string'
          ? { defaultOptionId: args['defaultOptionId'] }
          : {}),
      },
      ctx.supportsElicitation === true,
    );
    return okResult(payload);
  }

  const dryRun = args['dryRun'] === true;
  const noCommit = args['noCommit'] === true;
  const expectedRevision =
    typeof args['expectedRevision'] === 'string' ? args['expectedRevision'] : undefined;

  if (operation === 'patch_params') {
    const pageId = typeof args['pageId'] === 'string' ? args['pageId'] : '';
    const instanceId = typeof args['instanceId'] === 'string' ? args['instanceId'] : '';
    if (!ID_PATTERN.test(pageId) || !ID_PATTERN.test(instanceId)) {
      return errorResult('patch_params 需要有效的 pageId 与 instanceId');
    }
    const pageDoc = await readPageDocument(root, pageId).catch(() => null);
    if (pageDoc === null || pageDoc.kind !== 'v2') {
      return errorResult(`找不到 v2 页面：${pageId}`);
    }
    const targetBlock = pageDoc.value.layout.blocks.find((b) => b.instanceId === instanceId);
    if (targetBlock === undefined) {
      return errorResult(`页面中找不到板块实例：${instanceId}`);
    }
    const paramsPatch = isRecord(args['params']) ? args['params'] : {};
    const bindingsPatch = isRecord(args['bindings']) ? args['bindings'] : undefined;
    const pageHeading = PageHeadingModeSchema.safeParse(args['pageHeading']);
    const nextBlock: BlockInstance =
      targetBlock.source === 'system'
        ? targetBlock
        : ({
            ...targetBlock,
            params: { ...targetBlock.params, ...paramsPatch },
            ...(bindingsPatch === undefined
              ? {}
              : {
                  bindings: {
                    ...targetBlock.bindings,
                    ...bindingsPatch,
                  } as BlockInstance['bindings'],
                }),
            ...(args['surface'] !== undefined
              ? { surface: args['surface'] as typeof targetBlock.surface }
              : {}),
            ...(args['clickAction'] !== undefined
              ? { clickAction: args['clickAction'] as typeof targetBlock.clickAction }
              : {}),
            ...(args['blockLink'] !== undefined
              ? { blockLink: args['blockLink'] as typeof targetBlock.blockLink }
              : {}),
          } as BlockInstance);
    const nextPage: PageV2 = {
      ...pageDoc.value,
      layout: {
        ...pageDoc.value.layout,
        blocks: pageDoc.value.layout.blocks.map((b) =>
          b.instanceId === instanceId ? nextBlock : b,
        ),
        ...(pageHeading.success ? { pageHeading: pageHeading.data } : {}),
      },
    };
    const item: ProposalItem = {
      id: deps.newId(),
      title: `微调板块参数 · ${targetBlock.blockId}`,
      meta: pageDoc.value.title,
      operation: 'update-page-blocks',
      targetKind: 'page',
      targetId: pageId,
      targetPath: `content/pages/${pageId}.md`,
      risk: 'low',
      before: targetBlock,
      after: nextPage,
      patch: {
        blockInstanceId: instanceId,
        params: paramsPatch,
        ...(bindingsPatch === undefined ? {} : { bindings: bindingsPatch }),
      },
      selectedByDefault: true,
    };

    return routeProposalItems({
      ctx,
      root,
      title: item.title,
      summary: '局部参数微调',
      operation: 'update-page-blocks',
      entityCount: 1,
      subOp: 'patch_params',
      items: [item],
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
      dryRun,
      noCommit,
      commitCommand: 'link set',
      commitSummary: pageId,
    });
  }

  if (
    operation === 'append' ||
    operation === 'replace_all' ||
    operation === 'replace_at' ||
    operation === 'reorder' ||
    operation === 'remove'
  ) {
    return handleUpdatePageBlocks(ctx, args);
  }

  return errorResult(
    'operation 必须是 append | replace_all | replace_at | reorder | remove | patch_params | elicit_layout',
  );
}

async function handleUpdateCopyAndI18n(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const deps = effectiveDeps(ctx.deps);
  const dryRun = args['dryRun'] === true;
  const noCommit = args['noCommit'] === true;
  const expectedRevision =
    typeof args['expectedRevision'] === 'string' ? args['expectedRevision'] : undefined;

  const rawUpdates = Array.isArray(args['updates']) ? args['updates'] : [];
  if (rawUpdates.length === 0) {
    return errorResult('updates 必须是非空数组');
  }

  const projectDoc = await readProjectDocument(root);
  if (!projectDoc.ok || projectDoc.value.kind !== 'v2') {
    return errorResult('仅支持 v2 站点', { reason: 'not-v2-project' });
  }
  const loaded = await loadBlockContent(root, { includePages: false });
  if (!loaded.ok) {
    return errorResult('读取站点内容失败', loaded.failure);
  }
  const pageDocs = await readPageDocuments(root);
  const existingPageIds = new Set<string>();
  for (const doc of pageDocs) {
    if (doc.kind === 'v2') {
      existingPageIds.add(doc.value.id);
    }
  }
  const existingWorkIds = new Set(loaded.value.works.map((work) => work.id));
  const existingCollectionIds = new Set(loaded.value.collections.map((col) => col.id));

  const items: ProposalItem[] = [];
  for (const raw of rawUpdates) {
    if (!isRecord(raw)) {
      return errorResult('updates 每一项必须是对象');
    }
    const targetKind = raw['targetKind'];
    if (
      targetKind !== 'project' &&
      targetKind !== 'page' &&
      targetKind !== 'work' &&
      targetKind !== 'collection'
    ) {
      return errorResult('targetKind 必须是 project | page | work | collection');
    }
    const targetId =
      targetKind === 'project'
        ? 'project'
        : typeof raw['targetId'] === 'string'
          ? raw['targetId']
          : '';
    if (targetKind !== 'project' && !ID_PATTERN.test(targetId)) {
      return errorResult(`${targetKind} 目标需要合法的 26 位 ULID targetId`);
    }
    if (targetKind === 'page' && !existingPageIds.has(targetId)) {
      return errorResult(
        `找不到目标页面：${targetId}`,
        preconditionError('not-found', `content/pages/${targetId}.md`),
      );
    }
    if (targetKind === 'work' && !existingWorkIds.has(targetId)) {
      return errorResult(
        `找不到目标作品：${targetId}`,
        preconditionError('not-found', `content/works/${targetId}.md`),
      );
    }
    if (targetKind === 'collection' && !existingCollectionIds.has(targetId)) {
      return errorResult(
        `找不到目标合集：${targetId}`,
        preconditionError('not-found', 'content/collections.json'),
      );
    }
    if (raw['localeSwitcher'] !== undefined) {
      const modeCheck = LocaleSwitcherModeSchema.safeParse(raw['localeSwitcher']);
      if (!modeCheck.success) {
        return schemaValidationErrorResult('localeSwitcher 参数不合法', modeCheck.error.issues);
      }
    }
    if (raw['footerLinks'] !== undefined) {
      if (targetKind !== 'project') {
        return schemaValidationErrorResult('footerLinks 仅支持 targetKind=project', [
          { code: 'custom', path: ['updates', 'footerLinks'], message: 'project-only' },
        ]);
      }
      const linksCheck = SiteFooterLinksSchema.safeParse(raw['footerLinks']);
      if (!linksCheck.success) {
        return schemaValidationErrorResult('footerLinks 参数不合法', linksCheck.error.issues);
      }
    }

    const patch: Record<string, unknown> = {};
    for (const key of [
      'name',
      'author',
      'footer',
      'footerLinks',
      'title',
      'intro',
      'text',
      'body',
      'localeSwitcher',
      'navigation',
      'blockText',
    ] as const) {
      if (raw[key] !== undefined) {
        patch[key] = raw[key];
      }
    }

    items.push({
      id: deps.newId(),
      title: `更新多语文案 · ${targetKind}`,
      meta: targetId === 'project' ? '站点全局' : targetId,
      operation: 'update-copy-i18n',
      targetKind,
      targetId,
      risk: 'low',
      patch,
      selectedByDefault: true,
    });
  }

  return routeProposalItems({
    ctx,
    root,
    title: `多语文案更新 ${items.length} 项`,
    summary: '多语文案与标题调整',
    operation: 'update-copy-i18n',
    entityCount: items.length,
    items,
    ...(expectedRevision === undefined ? {} : { expectedRevision }),
    dryRun,
    noCommit,
    commitCommand: 'content copy',
    commitSummary: `${items.length}-updates`,
  });
}

async function handleStyleAndProtection(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const deps = effectiveDeps(ctx.deps);
  const dryRun = args['dryRun'] === true;
  const noCommit = args['noCommit'] === true;
  const expectedRevision =
    typeof args['expectedRevision'] === 'string' ? args['expectedRevision'] : undefined;
  const reapplyProtection = args['reapplyProtection'] === true;

  const projectDoc = await readProjectDocument(root);
  if (!projectDoc.ok || projectDoc.value.kind !== 'v2') {
    return errorResult('仅支持 v2 站点', { reason: 'not-v2-project' });
  }
  const currentProject = projectDoc.value.value;
  const items: ProposalItem[] = [];

  if (isRecord(args['theme'])) {
    const themeCheck = SiteThemeSchema.safeParse(args['theme']);
    if (!themeCheck.success) {
      return schemaValidationErrorResult('theme 参数不合法', themeCheck.error.issues);
    }
    items.push({
      id: deps.newId(),
      title: '更新全站主题配色',
      meta: Object.keys(themeCheck.data).join(', '),
      operation: 'update-site-theme',
      targetKind: 'project',
      targetId: 'project',
      targetPath: 'project.json',
      risk: 'low',
      before: currentProject.site.theme ?? {},
      after: { ...(currentProject.site.theme ?? {}), ...themeCheck.data },
      patch: { theme: themeCheck.data },
      selectedByDefault: true,
    });
  }

  const protectionPatch: Record<string, unknown> = {};
  if (isRecord(args['mediaProtection'])) {
    const mpCheck = MediaProtectionSettingsSchema.safeParse(args['mediaProtection']);
    if (!mpCheck.success) {
      return schemaValidationErrorResult('mediaProtection 参数不合法', mpCheck.error.issues);
    }
    protectionPatch['mediaProtection'] = mpCheck.data;
  }
  if (typeof args['defaultLightbox'] === 'boolean') {
    protectionPatch['defaultLightbox'] = args['defaultLightbox'];
  }
  if (args['localeSwitcher'] !== undefined) {
    const lsCheck = LocaleSwitcherModeSchema.safeParse(args['localeSwitcher']);
    if (!lsCheck.success) {
      return schemaValidationErrorResult('localeSwitcher 参数不合法', lsCheck.error.issues);
    }
    protectionPatch['localeSwitcher'] = lsCheck.data;
  }
  if (typeof args['paramsEnabled'] === 'boolean') {
    protectionPatch['params'] = { enabled: args['paramsEnabled'] };
  }

  if (Object.keys(protectionPatch).length > 0) {
    items.push({
      id: deps.newId(),
      title: '更新版权水印与访客保护设置',
      meta: Object.keys(protectionPatch).join(', '),
      operation: 'update-media-protection',
      targetKind: 'project',
      targetId: 'project',
      targetPath: 'project.json',
      risk: 'medium',
      before: currentProject.settings,
      patch: protectionPatch,
      selectedByDefault: true,
    });
  }

  if (items.length === 0) {
    return errorResult(
      '请至少提供 theme、mediaProtection、defaultLightbox、localeSwitcher 或 paramsEnabled 之一',
    );
  }

  const primaryOp: ProposalOperationKind =
    'mediaProtection' in protectionPatch ? 'update-media-protection' : 'update-site-theme';

  return routeProposalItems({
    ctx,
    root,
    title: '视觉风格与版权保护调整',
    summary: items.map((i) => i.title).join(' + '),
    operation: primaryOp,
    entityCount: items.length,
    items,
    ...(expectedRevision === undefined ? {} : { expectedRevision }),
    dryRun,
    noCommit,
    commitCommand: 'link set',
    commitSummary: 'style protection',
    ...(reapplyProtection
      ? {
          afterDirectApply: async () => {
            const refreshedDoc = await readProjectDocument(root);
            const loaded = await loadBlockContent(root, { includePages: false });
            if (!refreshedDoc.ok || refreshedDoc.value.kind !== 'v2' || !loaded.ok) {
              return {
                ok: false,
                failure: {
                  reason: 'protection-reapply-failed',
                  error: '保护设置已保存，但重新加载站点数据失败，未能重算水印/保护变体',
                },
              };
            }
            const summary = await ensureProjectProtectedVariants(
              root,
              refreshedDoc.value.value,
              loaded.value.assets,
              loaded.value.works,
            );
            if (summary.failed > 0) {
              return {
                ok: false,
                failure: {
                  reason: 'protection-reapply-failed',
                  summary,
                },
              };
            }
            return { ok: true, extra: { protectionReapply: summary } };
          },
        }
      : {}),
  });
}

export const CONTENT_TOOL_ENTRIES: readonly McpToolEntry[] = [
  {
    definition: {
      name: 'psb_list_pages_and_collections',
      description:
        '只读列出站内全部页面（含 v2 页面已挂载的板块列表与各语言地址）、顶部导航顺序以及完整合集层级树。',
      annotations: { readOnlyHint: true },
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
        '从已导入的照片素材创建单图作品（1 张）或组照作品（多张），支持填写标题、多语文案、正文并可选归入指定合集，严格复用项目锁与安全把关策略。批量或统一编辑推荐优先使用 psb_upsert_works_and_collections。',
      annotations: {
        title: '创建摄影作品',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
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
          expectedRevision: { type: 'string', description: '可选：If-Match 内容修订指纹。' },
          dryRun: { type: 'boolean', default: false },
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
        '创建合集、重命名合集，或调整合集内的作品成员归属与顺序，严格校验树形无环与 schema 后按安全策略直写或暂存。批量或统一编辑推荐优先使用 psb_upsert_works_and_collections。',
      annotations: {
        title: '管理合集与成员',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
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
          expectedRevision: { type: 'string', description: '可选：If-Match 内容修订指纹。' },
          dryRun: { type: 'boolean', default: false },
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
        '向指定 v2 页面追加、整页替换、局部替换、重排或移除板块；支持传入简写 official blockId 自动补齐版本/变体/默认参数，按安全策略直写或生成待审提案。推荐优先使用 psb_compose_page_blocks（含局部微调与选项追问）。',
      annotations: {
        title: '更新页面板块',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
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
          expectedRevision: { type: 'string', description: '可选：If-Match 内容修订指纹。' },
          dryRun: { type: 'boolean', default: false },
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
        '更新 v2 站点的全站 5 项视觉主题配置：palette（色盘）、fontPair（字体搭配）、radiusTier（圆角档位）、buttonKit（按钮套件）、scalePreset（字号比例）。推荐优先使用 psb_style_and_protection 统一调整外观与版权保护。',
      annotations: {
        title: '更新全站主题',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          palette: { type: 'string', enum: [...SITE_PALETTE_IDS] },
          fontPair: { type: 'string', enum: [...SITE_FONT_PAIR_IDS] },
          radiusTier: { type: 'string', enum: [...SITE_RADIUS_TIER_IDS] },
          buttonKit: { type: 'string', enum: [...SITE_BUTTON_KIT_IDS] },
          scalePreset: { type: 'string', enum: [...SITE_SCALE_PRESET_IDS] },
          expectedRevision: { type: 'string', description: '可选：If-Match 内容修订指纹。' },
          dryRun: { type: 'boolean', default: false },
          noCommit: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
    },
    handler: handleUpdateSiteTheme,
  },
  {
    definition: {
      name: 'psb_upsert_works_and_collections',
      description:
        '批量创建、更新或移入回收区管理作品与合集；支持 If-Match 修订指纹、dryRun 内存预检与安全档位自动分流。',
      annotations: {
        title: '批量编辑作品与合集',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          works: { type: 'array', items: { type: 'object' } },
          collections: { type: 'array', items: { type: 'object' } },
          deleteWorkIds: { type: 'array', items: { type: 'string' } },
          deleteCollectionIds: { type: 'array', items: { type: 'string' } },
          expectedRevision: { type: 'string' },
          dryRun: { type: 'boolean', default: false },
          noCommit: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
    },
    handler: handleUpsertWorksAndCollections,
  },
  {
    definition: {
      name: 'psb_manage_pages_and_nav',
      description:
        '创建、更新、删除非首页页面，修改多语页面地址或调整顶部导航顺序，受安全把关与 If-Match 并发守卫保护。',
      annotations: {
        title: '管理页面与导航',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        required: ['action'],
        properties: {
          root: { type: 'string' },
          action: {
            type: 'string',
            enum: ['create_page', 'update_page', 'delete_page', 'update_address', 'set_navigation'],
          },
          pageId: { type: 'string' },
          kind: { type: 'string', enum: ['about', 'gallery', 'custom', 'detail-preset'] },
          title: { type: 'string' },
          intro: { type: 'object', additionalProperties: { type: 'string' } },
          body: { type: 'string' },
          parentId: { type: 'string', nullable: true },
          order: { type: 'integer' },
          withdrawn: { type: 'boolean' },
          inNavigation: { type: 'boolean' },
          addresses: { type: 'object', additionalProperties: { type: 'string' } },
          navigation: { type: 'array', items: { type: 'object' } },
          expectedRevision: { type: 'string' },
          dryRun: { type: 'boolean', default: false },
          noCommit: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
    },
    handler: handleManagePagesAndNav,
  },
  {
    definition: {
      name: 'psb_compose_page_blocks',
      description:
        '页面板块组合与局部微调意图工具：支持局部参数微调（patch_params）、板块编排（append/replace_all/replace_at/reorder/remove）以及发起结构化选项追问（elicit_layout）。',
      annotations: {
        title: '页面板块组合与微调',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        required: ['operation'],
        properties: {
          root: { type: 'string' },
          pageId: { type: 'string' },
          operation: {
            type: 'string',
            enum: [
              'append',
              'replace_all',
              'replace_at',
              'reorder',
              'remove',
              'patch_params',
              'elicit_layout',
            ],
          },
          blocks: { type: 'array', items: { type: 'object' } },
          index: { type: 'integer', minimum: 0 },
          instanceId: { type: 'string' },
          orderedInstanceIds: { type: 'array', items: { type: 'string' } },
          params: { type: 'object' },
          bindings: { type: 'object' },
          surface: { type: 'object' },
          clickAction: { type: 'string' },
          blockLink: { type: 'object' },
          pageHeading: { type: 'string', enum: ['auto', 'show', 'hide'] },
          elicitationTitle: { type: 'string' },
          elicitationPrompt: { type: 'string' },
          elicitationOptions: { type: 'array', items: { type: 'object' } },
          defaultOptionId: { type: 'string' },
          expectedRevision: { type: 'string' },
          dryRun: { type: 'boolean', default: false },
          noCommit: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
    },
    handler: handleComposePageBlocks,
  },
  {
    definition: {
      name: 'psb_update_copy_and_i18n',
      description:
        '批量或单点更新站点（含页脚文字与页脚附加链接）、页面、作品、合集及板块的多语文案与语言切换器显示模式。',
      annotations: {
        title: '更新多语文案与语言切换',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        required: ['updates'],
        properties: {
          root: { type: 'string' },
          updates: { type: 'array', items: { type: 'object' }, minItems: 1 },
          expectedRevision: { type: 'string' },
          dryRun: { type: 'boolean', default: false },
          noCommit: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
    },
    handler: handleUpdateCopyAndI18n,
  },
  {
    definition: {
      name: 'psb_style_and_protection',
      description:
        '统一更新站点主题外观、全局灯箱、语言切换器以及无损水印/EXIF 底框/防盗保护配置。',
      annotations: {
        title: '更新风格外观与版权保护',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          theme: { type: 'object' },
          mediaProtection: { type: 'object' },
          defaultLightbox: { type: 'boolean' },
          localeSwitcher: {
            type: 'string',
            enum: ['header-dropdown', 'header-inline', 'footer', 'hidden'],
          },
          paramsEnabled: { type: 'boolean' },
          reapplyProtection: { type: 'boolean', default: false },
          expectedRevision: { type: 'string' },
          dryRun: { type: 'boolean', default: false },
          noCommit: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
    },
    handler: handleStyleAndProtection,
  },
];
