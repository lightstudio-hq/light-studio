/**
 * AI 写入安全档位判定、零写盘覆盖层校验、If-Match 并发守卫与提案选择性采纳引擎（ADR-0111 / Track 1D）。
 *
 * - `classifyWriteIntent(op, entityCount)`：区分 `'small'` 与 `'large'` 写入影响面；
 * - `shouldStageProposal(tier, size)`：按 `'auto' | 'tiered' | 'staging'` 决定直写或入箱；
 * - `validateProposalOverlay(root, items, deps)`：纯内存叠加 + `@psb/compose` + `@psb/validation` 校验；
 * - `applyProposal(...)`：持 `.lock` + `If-Match` 修订指纹核对 + 应用选中条目 + `@psb/git-service` 单意图提交；
 * - `discardProposal(...)`：仅标记提案为 `'discarded'`，零修改正式项目文件。
 */

import { lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  AssetSchema,
  CollectionSchema,
  DIAGNOSTIC_CODES,
  PageV2Schema,
  ProjectV2Schema,
  WorkSchema,
  type Asset,
  type BlockInstance,
  type BlockResourceView,
  type Collection,
  type Diagnostic,
  type PageV2,
  type ProjectV2,
  type Work,
} from '@psb/core-schema';
import { createBlockSourceSnapshot, resolvePageBlocks } from '@psb/compose';
import { sha256Hex } from '@psb/media';
import {
  ID_PATTERN,
  PROJECT_FILE_NAME,
  blocksDirPath,
  canonicalJson,
  collectionsFilePath,
  computeContentRevision,
  createProjectBlocksReader,
  isPathWithinRoot,
  moveCollectionToTrash,
  movePageToTrash,
  moveWorkToTrash,
  pagesDirPath,
  projectBlockDirPath,
  readAiPolicy,
  readFrontMatterBody,
  readPageDocuments,
  readProjectDocument,
  readProposal,
  readPrototype,
  renameWithRetry,
  worksDirPath,
  writeAssetsIndex,
  writeFrontMatter,
  writeProjectV2,
  writeProposal,
  writePrototypeFiles,
  writeTextAtomic,
  type ProposalItem,
  type ProposalOperationKind,
  type ProposalOverlaySummary,
  type ProposalRecord,
  type SafetyTier,
} from '@psb/project-io';
import {
  blockResourceView,
  loadBlock,
  loadProjectBlock,
  loadStyleFamily,
  projectBlockResourceView,
  validateRelativePath,
  type ResourceSource,
} from '@psb/templates';
import { aggregateDiagnostics, countDiagnostics, createDiagnostic } from '@psb/validation';

import {
  collectOfficialBlockIds,
  createNodeResourceSource,
  loadBlockSource,
} from './block-source.js';
import { runBuild } from './commands/build.js';
import { runCheck } from './commands/check.js';
import {
  cliSourceWriteGate,
  commitChanges,
  ioFailureOf,
  pendingHistoryGate,
} from './commands/content-shared.js';
import { renderSingleAssetPublicVariants } from './commands/media-protection.js';
import { runPublish } from './commands/publish.js';
import {
  recordDeployLedgerEntry,
  validateDeployLedgerEntryInput,
  type RecordDeployEntryInput,
} from './deploy-ledger.js';
import { preconditionError, schemaError, usageError, type CliFailure } from './errors.js';
import { withWriteLock } from './lock.js';
import { loadBlockContent } from './project.js';
import type { StagedBlockFilesPayload } from './prototype/types.js';
import type { KernelDeps } from './types.js';

export type WriteIntentSize = 'small' | 'large';

const ALWAYS_LARGE_OPERATIONS = new Set<string>([
  'delete-work',
  'delete-collection',
  'delete-page',
  'style-swap',
  'remap-blocks',
  'rebuild-starter',
  'promote-block',
  'enable-custom-block',
  'publish-site',
  'deploy',
  'replace_all',
  'reorder',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 评估写操作影响面：
 * - `small`：单条作品/页面文案或 i18n 更新、素材筛选整理、单块局部参数/单点微调、仅改主题色盘字体；
 * - `large`：整页板块替换或重排、批量 `>= 5` 实体、跨风格族重映射、删除作品/合集/页面、启用自定义板块、部署。
 */
export function classifyWriteIntent(
  op: ProposalOperationKind | (string & {}),
  entityCount = 1,
  options?: { readonly subOp?: string; readonly mode?: string },
): WriteIntentSize {
  if (entityCount >= 5) {
    return 'large';
  }
  if (op === 'publish-site' && options?.subOp === 'build') {
    return 'small';
  }
  if (ALWAYS_LARGE_OPERATIONS.has(op)) {
    return 'large';
  }
  if (options?.mode === 'remap-blocks' || options?.mode === 'rebuild-starter') {
    return 'large';
  }
  if (options?.subOp !== undefined && ALWAYS_LARGE_OPERATIONS.has(options.subOp)) {
    return 'large';
  }
  if (op === 'update-page-blocks' || op === 'compose-page-blocks') {
    if (
      (options?.subOp === 'replace_at' ||
        options?.subOp === 'patch_params' ||
        options?.subOp === 'tweak-block-params') &&
      entityCount <= 1
    ) {
      return 'small';
    }
    if (options?.subOp === 'append' && entityCount <= 1) {
      return 'small';
    }
    return 'large';
  }
  return 'small';
}

/** 根据安全档位与影响面决定是否暂存为提案。 */
export function shouldStageProposal(tier: SafetyTier, size: WriteIntentSize): boolean {
  if (tier === 'auto') {
    return false;
  }
  if (tier === 'staging') {
    return true;
  }
  return size === 'large';
}

export interface RevisionCheckResult {
  readonly ok: boolean;
  readonly currentRevision: string;
  readonly conflictFailure?: CliFailure;
}

export function revisionConflictFailure(
  expectedRevision: string,
  currentRevision: string,
  path = PROJECT_FILE_NAME,
): CliFailure & { readonly expectedRevision: string; readonly currentRevision: string } {
  return {
    errorKind: 'precondition',
    precondition: { reason: 'revision-conflict', path },
    expectedRevision,
    currentRevision,
  };
}

export async function checkExpectedRevision(
  root: string,
  expectedRevision?: string,
): Promise<
  | { readonly ok: true; readonly currentRevision: string }
  | { readonly ok: false; readonly failure: CliFailure }
> {
  const revResult = await computeContentRevision(root);
  if (!revResult.ok) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }
  const currentRevision = revResult.value.revision;
  if (expectedRevision !== undefined && expectedRevision !== currentRevision) {
    return {
      ok: false,
      failure: revisionConflictFailure(expectedRevision, currentRevision),
    };
  }
  return { ok: true, currentRevision };
}

export interface StagedProjectBlockEntry {
  readonly blockId: string;
  readonly version: string;
  readonly files: StagedBlockFilesPayload;
  readonly protoId?: string;
  readonly targetPath: string;
}

export interface StagedPrototypeUpdate {
  readonly protoId: string;
  readonly blockId: string;
  readonly version: string;
}

export interface PendingPublishAction {
  readonly itemId?: string;
  readonly mode: 'build' | 'publish';
  readonly locales: readonly string[];
  readonly allowPartial: boolean;
  readonly noCommit: boolean;
  readonly platform?: string;
}

export interface MemorySiteState {
  project: ProjectV2;
  readonly pages: Map<string, { page: PageV2; body: string }>;
  readonly works: Map<string, { work: Work; body: string }>;
  collections: Collection[];
  assets: Asset[];
  readonly deletedPageIds: Set<string>;
  readonly deletedWorkIds: Set<string>;
  readonly deletedCollectionIds: Set<string>;
  readonly touchedPageIds: Set<string>;
  readonly touchedWorkIds: Set<string>;
  readonly rotatedAssetIds: Set<string>;
  readonly stagedBlocks: Map<string, StagedProjectBlockEntry>;
  readonly stagedProtoUpdates: Map<string, StagedPrototypeUpdate>;
  readonly pendingPublishes: PendingPublishAction[];
  readonly pendingDeployRecords: RecordDeployEntryInput[];
  touchedProject: boolean;
  touchedCollections: boolean;
  touchedAssets: boolean;
}

class ProposalInvalidPatchError extends Error {
  constructor(
    readonly arg: string,
    readonly expected: string,
    readonly received: string,
  ) {
    super(`invalid proposal patch for ${arg}`);
  }
}

function mergeAssetLocalizedPatch(
  existing: Readonly<Record<string, string | undefined>> | undefined,
  incoming: unknown,
  dropEmpty: boolean,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (existing !== undefined) {
    for (const [k, v] of Object.entries(existing)) {
      if (typeof v === 'string') {
        out[k] = v;
      }
    }
  }
  if (isRecord(incoming)) {
    for (const [loc, val] of Object.entries(incoming)) {
      if (typeof val !== 'string') continue;
      const trimmed = val.trim();
      if (dropEmpty && trimmed === '') {
        delete out[loc];
      } else {
        out[loc] = dropEmpty ? trimmed : val;
      }
    }
  }
  return out;
}

export interface OverlayValidationOutput {
  readonly ok: true;
  readonly overlay: ProposalOverlaySummary;
  readonly diagnostics: readonly Diagnostic[];
  readonly state: MemorySiteState;
}

export interface OverlayValidationFailure {
  readonly ok: false;
  readonly failure: CliFailure;
  readonly overlay: ProposalOverlaySummary;
}

function applyLocalizedPatch(
  existing: Readonly<Record<string, string | undefined>> | undefined,
  incoming: unknown,
): Record<string, string> {
  const base: Record<string, string> = {};
  if (existing !== undefined) {
    for (const [k, v] of Object.entries(existing)) {
      if (typeof v === 'string') {
        base[k] = v;
      }
    }
  }
  if (isRecord(incoming)) {
    for (const [loc, val] of Object.entries(incoming)) {
      if (typeof val === 'string') {
        base[loc] = val;
      }
    }
  }
  return base;
}

async function readCurrentMemoryState(
  root: string,
): Promise<
  | { readonly ok: true; readonly state: MemorySiteState }
  | { readonly ok: false; readonly failure: CliFailure }
> {
  const projectDoc = await readProjectDocument(root);
  if (!projectDoc.ok) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }
  if (projectDoc.value.kind !== 'v2') {
    return { ok: false, failure: preconditionError('invalid-state', PROJECT_FILE_NAME) };
  }

  const content = await loadBlockContent(root, { includePages: false });
  if (!content.ok) {
    return { ok: false, failure: content.failure };
  }

  const pageDocs = await readPageDocuments(root);
  const pages = new Map<string, { page: PageV2; body: string }>();
  for (const doc of pageDocs) {
    if (doc.kind === 'v2') {
      pages.set(doc.value.id, { page: structuredClone(doc.value), body: doc.body });
    }
  }

  const works = new Map<string, { work: Work; body: string }>();
  for (const work of content.value.works) {
    let body: string;
    try {
      const raw = await readFile(join(worksDirPath(root), `${work.id}.md`), 'utf8');
      body = readFrontMatterBody(raw);
    } catch {
      body = '';
    }
    works.set(work.id, { work: structuredClone(work), body });
  }

  return {
    ok: true,
    state: {
      project: structuredClone(projectDoc.value.value),
      pages,
      works,
      collections: structuredClone([...content.value.collections]),
      assets: structuredClone([...content.value.assets]),
      deletedPageIds: new Set(),
      deletedWorkIds: new Set(),
      deletedCollectionIds: new Set(),
      touchedPageIds: new Set(),
      touchedWorkIds: new Set(),
      rotatedAssetIds: new Set(),
      stagedBlocks: new Map(),
      stagedProtoUpdates: new Map(),
      pendingPublishes: [],
      pendingDeployRecords: [],
      touchedProject: false,
      touchedCollections: false,
      touchedAssets: false,
    },
  };
}

export class ProposalTargetNotFoundError extends Error {
  constructor(
    readonly targetKind: string,
    readonly targetId: string,
    readonly targetPath: string,
  ) {
    super(`Missing proposal target: ${targetKind} ${targetId} (${targetPath})`);
    this.name = 'ProposalTargetNotFoundError';
  }
}

function applyItemToMemoryState(state: MemorySiteState, item: ProposalItem): void {
  const patch = item.patch;

  switch (item.operation) {
    case 'update-page-blocks': {
      const entry = state.pages.get(item.targetId);
      if (entry === undefined) {
        if (isRecord(item.after)) {
          const parsed = PageV2Schema.safeParse(item.after);
          if (parsed.success) {
            state.pages.set(item.targetId, {
              page: structuredClone(parsed.data),
              body: typeof patch?.['body'] === 'string' ? patch['body'] : '',
            });
            state.touchedPageIds.add(item.targetId);
            return;
          }
        }
        throw new ProposalTargetNotFoundError(
          'page',
          item.targetId,
          `content/pages/${item.targetId}.md`,
        );
      }
      if (isRecord(item.after) && 'layout' in item.after && 'kind' in item.after) {
        entry.page = structuredClone(item.after) as unknown as PageV2;
      } else if (isRecord(item.after) && Array.isArray(item.after['blocks'])) {
        entry.page = {
          ...entry.page,
          layout: {
            ...entry.page.layout,
            blocks: structuredClone(item.after['blocks']) as BlockInstance[],
            ...(typeof item.after['pageHeading'] === 'string'
              ? { pageHeading: item.after['pageHeading'] as PageV2['layout']['pageHeading'] }
              : {}),
          },
        };
      } else if (patch !== undefined) {
        if (isRecord(patch['layout'])) {
          entry.page = {
            ...entry.page,
            layout: structuredClone(patch['layout']) as unknown as PageV2['layout'],
          };
        } else if (Array.isArray(patch['blocks'])) {
          entry.page = {
            ...entry.page,
            layout: {
              ...entry.page.layout,
              blocks: structuredClone(patch['blocks']) as BlockInstance[],
              ...(typeof patch['pageHeading'] === 'string'
                ? { pageHeading: patch['pageHeading'] as PageV2['layout']['pageHeading'] }
                : {}),
              ...(isRecord(patch['chrome'])
                ? { chrome: patch['chrome'] as unknown as PageV2['layout']['chrome'] }
                : {}),
            },
          };
        } else if (typeof patch['blockInstanceId'] === 'string') {
          const instanceId = patch['blockInstanceId'];
          entry.page = {
            ...entry.page,
            layout: {
              ...entry.page.layout,
              blocks: entry.page.layout.blocks.map((block) => {
                if (block.instanceId !== instanceId || block.source === 'system') {
                  return block;
                }
                const nextParams = isRecord(patch['params'])
                  ? { ...block.params, ...patch['params'] }
                  : block.params;
                const nextBindings = isRecord(patch['bindings'])
                  ? { ...block.bindings, ...patch['bindings'] }
                  : block.bindings;
                return {
                  ...block,
                  params: nextParams as typeof block.params,
                  bindings: nextBindings as typeof block.bindings,
                  ...(patch['surface'] !== undefined
                    ? { surface: patch['surface'] as typeof block.surface }
                    : {}),
                  ...(patch['clickAction'] !== undefined
                    ? { clickAction: patch['clickAction'] as typeof block.clickAction }
                    : {}),
                  ...(patch['blockLink'] !== undefined
                    ? { blockLink: patch['blockLink'] as typeof block.blockLink }
                    : {}),
                };
              }),
            },
          };
        }
        if (typeof patch['body'] === 'string') {
          entry.body = patch['body'];
        }
      }
      state.touchedPageIds.add(item.targetId);
      return;
    }

    case 'upsert-page': {
      const existing = state.pages.get(item.targetId);
      const sourcePage = isRecord(item.after)
        ? (item.after as unknown as PageV2)
        : isRecord(patch?.['page'])
          ? (patch['page'] as unknown as PageV2)
          : existing?.page;
      if (sourcePage !== undefined) {
        const nextBody =
          typeof patch?.['body'] === 'string' ? patch['body'] : (existing?.body ?? '');
        state.pages.set(item.targetId, { page: structuredClone(sourcePage), body: nextBody });
        state.deletedPageIds.delete(item.targetId);
        state.touchedPageIds.add(item.targetId);
      }
      if (isRecord(patch?.['addresses'])) {
        const nextAddresses: Record<string, Record<string, string>> = {
          ...state.project.addresses,
        };
        for (const [locale, slug] of Object.entries(patch['addresses'])) {
          if (typeof slug === 'string') {
            nextAddresses[locale] = { ...(nextAddresses[locale] ?? {}), [item.targetId]: slug };
          }
        }
        state.project = { ...state.project, addresses: nextAddresses };
        state.touchedProject = true;
      }
      if (Array.isArray(patch?.['navigation'])) {
        state.project = {
          ...state.project,
          navigation: structuredClone(patch['navigation']) as ProjectV2['navigation'],
        };
        state.touchedProject = true;
      }
      return;
    }

    case 'delete-page': {
      if (!state.pages.has(item.targetId)) {
        throw new ProposalTargetNotFoundError(
          'page',
          item.targetId,
          `content/pages/${item.targetId}.md`,
        );
      }
      state.pages.delete(item.targetId);
      state.touchedPageIds.delete(item.targetId);
      state.deletedPageIds.add(item.targetId);
      const nextNav = state.project.navigation.filter((nav) => nav.pageId !== item.targetId);
      if (nextNav.length !== state.project.navigation.length) {
        state.project = { ...state.project, navigation: nextNav };
        state.touchedProject = true;
      }
      return;
    }

    case 'upsert-work': {
      const existing = state.works.get(item.targetId);
      const sourceWork = isRecord(item.after)
        ? (item.after as unknown as Work)
        : isRecord(patch?.['work'])
          ? (patch['work'] as unknown as Work)
          : existing?.work;
      if (sourceWork !== undefined) {
        const nextBody =
          typeof patch?.['body'] === 'string' ? patch['body'] : (existing?.body ?? '');
        state.works.set(item.targetId, { work: structuredClone(sourceWork), body: nextBody });
        state.deletedWorkIds.delete(item.targetId);
        state.touchedWorkIds.add(item.targetId);
      }
      if (typeof patch?.['collectionId'] === 'string') {
        const colId = patch['collectionId'];
        state.collections = state.collections.map((col) =>
          col.id === colId && !col.workIds.includes(item.targetId)
            ? { ...col, workIds: [...col.workIds, item.targetId] }
            : col,
        );
        state.touchedCollections = true;
      }
      return;
    }

    case 'delete-work': {
      if (!state.works.has(item.targetId)) {
        throw new ProposalTargetNotFoundError(
          'work',
          item.targetId,
          `content/works/${item.targetId}.md`,
        );
      }
      state.works.delete(item.targetId);
      state.touchedWorkIds.delete(item.targetId);
      state.deletedWorkIds.add(item.targetId);
      let changed = false;
      state.collections = state.collections.map((col) => {
        if (!col.workIds.includes(item.targetId)) {
          return col;
        }
        changed = true;
        return { ...col, workIds: col.workIds.filter((id) => id !== item.targetId) };
      });
      if (changed) {
        state.touchedCollections = true;
      }
      return;
    }

    case 'upsert-collection': {
      if (Array.isArray(item.after)) {
        state.collections = structuredClone(item.after) as Collection[];
        state.touchedCollections = true;
        return;
      }
      if (Array.isArray(patch?.['collections'])) {
        state.collections = structuredClone(patch['collections']) as Collection[];
        state.touchedCollections = true;
        return;
      }
      const nextCol = isRecord(item.after)
        ? (item.after as unknown as Collection)
        : isRecord(patch?.['collection'])
          ? (patch['collection'] as unknown as Collection)
          : undefined;
      if (nextCol !== undefined) {
        const idx = state.collections.findIndex((c) => c.id === nextCol.id);
        if (idx >= 0) {
          state.collections = state.collections.map((c, i) =>
            i === idx ? structuredClone(nextCol) : c,
          );
        } else {
          state.collections = [...state.collections, structuredClone(nextCol)];
        }
        state.deletedCollectionIds.delete(nextCol.id);
        state.touchedCollections = true;
      }
      return;
    }

    case 'delete-collection': {
      if (!state.collections.some((c) => c.id === item.targetId)) {
        throw new ProposalTargetNotFoundError(
          'collection',
          item.targetId,
          'content/collections.json',
        );
      }
      const beforeLen = state.collections.length;
      state.collections = state.collections.filter((c) => c.id !== item.targetId);
      state.deletedCollectionIds.add(item.targetId);
      if (state.collections.length !== beforeLen) {
        state.touchedCollections = true;
      }
      return;
    }

    case 'update-site-theme': {
      const rawTheme = isRecord(item.after)
        ? 'site' in item.after && isRecord(item.after['site'])
          ? (item.after['site']['theme'] as Record<string, unknown> | undefined)
          : item.after
        : isRecord(patch?.['theme'])
          ? patch['theme']
          : patch;
      if (isRecord(rawTheme)) {
        state.project = {
          ...state.project,
          site: {
            ...state.project.site,
            theme: {
              ...(state.project.site.theme ?? {}),
              ...(rawTheme as NonNullable<ProjectV2['site']['theme']>),
            },
          },
        };
        state.touchedProject = true;
      }
      return;
    }

    case 'style-swap': {
      if (isRecord(item.after) && 'schemaVersion' in item.after && 'site' in item.after) {
        state.project = structuredClone(item.after) as unknown as ProjectV2;
        state.touchedProject = true;
      }
      if (patch !== undefined) {
        if (isRecord(patch['project'])) {
          state.project = structuredClone(patch['project']) as unknown as ProjectV2;
          state.touchedProject = true;
        }
        if (isRecord(patch['theme'])) {
          state.project = {
            ...state.project,
            site: {
              ...state.project.site,
              theme: {
                ...(state.project.site.theme ?? {}),
                ...(patch['theme'] as NonNullable<ProjectV2['site']['theme']>),
              },
            },
          };
          state.touchedProject = true;
        }
        if (Array.isArray(patch['pages'])) {
          for (const rawPage of patch['pages']) {
            if (isRecord(rawPage) && typeof rawPage['id'] === 'string') {
              const pageId = rawPage['id'];
              const existing = state.pages.get(pageId);
              state.pages.set(pageId, {
                page: structuredClone(rawPage) as unknown as PageV2,
                body: existing?.body ?? '',
              });
              state.touchedPageIds.add(pageId);
            }
          }
        }
        if (Array.isArray(patch['collections'])) {
          state.collections = structuredClone(patch['collections']) as Collection[];
          state.touchedCollections = true;
        }
      }
      return;
    }

    case 'update-copy-i18n': {
      if (item.targetKind === 'project') {
        const nextSite = { ...state.project.site };
        if (typeof patch?.['name'] === 'string') {
          nextSite.name = patch['name'];
        }
        if (typeof patch?.['author'] === 'string') {
          nextSite.author = patch['author'];
        }
        if (isRecord(patch?.['footer'])) {
          const mergedFooter = applyLocalizedPatch(nextSite.footer, patch['footer']);
          for (const [loc, val] of Object.entries(patch['footer'])) {
            if (typeof val === 'string' && val.trim() === '') {
              delete mergedFooter[loc];
            }
          }
          nextSite.footer = mergedFooter;
        }
        if (Array.isArray(patch?.['footerLinks'])) {
          if (patch['footerLinks'].length === 0) {
            delete nextSite.footerLinks;
          } else {
            nextSite.footerLinks = patch['footerLinks'].map((entry: unknown) => {
              if (!isRecord(entry) || !isRecord(entry['label'])) {
                return structuredClone(entry);
              }
              const rawLabel = entry['label'];
              if (Object.values(rawLabel).some((val) => typeof val !== 'string')) {
                return structuredClone(entry);
              }
              const normalizedLabel: Record<string, string> = {};
              for (const [loc, val] of Object.entries(rawLabel)) {
                const trimmed = (val as string).trim();
                if (trimmed !== '') {
                  normalizedLabel[loc] = trimmed;
                }
              }
              const normalizedEntry: Record<string, unknown> = {
                ...structuredClone(entry),
                label: normalizedLabel,
                ...(typeof entry['url'] === 'string' ? { url: entry['url'].trim() } : {}),
              };
              if (normalizedEntry['icon'] === undefined || normalizedEntry['icon'] === 'none') {
                delete normalizedEntry['icon'];
              }
              return normalizedEntry;
            }) as ProjectV2['site']['footerLinks'];
          }
        }
        const nextSettings = { ...state.project.settings };
        if (typeof patch?.['localeSwitcher'] === 'string') {
          nextSettings.localeSwitcher = patch['localeSwitcher'] as NonNullable<
            ProjectV2['settings']['localeSwitcher']
          >;
        }
        let nextNav = state.project.navigation;
        if (Array.isArray(patch?.['navigation'])) {
          nextNav = structuredClone(patch['navigation']) as ProjectV2['navigation'];
        }
        state.project = {
          ...state.project,
          site: nextSite,
          settings: nextSettings,
          navigation: nextNav,
        };
        state.touchedProject = true;
        return;
      }

      if (item.targetKind === 'page') {
        const entry = state.pages.get(item.targetId);
        if (entry === undefined) {
          throw new ProposalTargetNotFoundError(
            'page',
            item.targetId,
            `content/pages/${item.targetId}.md`,
          );
        }
        let nextPage = { ...entry.page };
        if (typeof patch?.['title'] === 'string') {
          nextPage = { ...nextPage, title: patch['title'] };
        }
        if (isRecord(patch?.['intro'])) {
          nextPage = { ...nextPage, intro: applyLocalizedPatch(nextPage.intro, patch['intro']) };
        }
        if (
          isRecord(patch?.['blockText']) &&
          typeof patch['blockText']['instanceId'] === 'string'
        ) {
          const targetInst = patch['blockText']['instanceId'];
          const inputName =
            typeof patch['blockText']['inputName'] === 'string'
              ? patch['blockText']['inputName']
              : 'text';
          const valuePatch = patch['blockText']['value'];
          nextPage = {
            ...nextPage,
            layout: {
              ...nextPage.layout,
              blocks: nextPage.layout.blocks.map((block): BlockInstance => {
                if (block.instanceId !== targetInst || block.source === 'system') {
                  return block;
                }
                const prevBinding = block.bindings[inputName];
                const prevVal =
                  prevBinding?.type === 'text' ? prevBinding.value : ({} as Record<string, string>);
                return {
                  ...block,
                  bindings: {
                    ...block.bindings,
                    [inputName]: {
                      type: 'text' as const,
                      value: applyLocalizedPatch(prevVal, valuePatch),
                      ...(prevBinding?.type === 'text' && prevBinding.format !== undefined
                        ? { format: prevBinding.format }
                        : {}),
                    },
                  },
                };
              }),
            },
          };
        }
        if (typeof patch?.['body'] === 'string') {
          entry.body = patch['body'];
        }
        entry.page = nextPage;
        state.touchedPageIds.add(item.targetId);
        return;
      }

      if (item.targetKind === 'work') {
        const entry = state.works.get(item.targetId);
        if (entry === undefined) {
          throw new ProposalTargetNotFoundError(
            'work',
            item.targetId,
            `content/works/${item.targetId}.md`,
          );
        }
        let nextWork = { ...entry.work };
        if (typeof patch?.['title'] === 'string') {
          nextWork = { ...nextWork, title: patch['title'] };
        }
        if (isRecord(patch?.['text'])) {
          nextWork = { ...nextWork, text: applyLocalizedPatch(nextWork.text, patch['text']) };
        }
        if (typeof patch?.['body'] === 'string') {
          entry.body = patch['body'];
        }
        entry.work = nextWork;
        state.touchedWorkIds.add(item.targetId);
        return;
      }

      if (item.targetKind === 'collection') {
        if (!state.collections.some((col) => col.id === item.targetId)) {
          throw new ProposalTargetNotFoundError(
            'collection',
            item.targetId,
            'content/collections.json',
          );
        }
        if (typeof patch?.['name'] === 'string') {
          state.collections = state.collections.map((col) =>
            col.id === item.targetId ? { ...col, name: patch['name'] as string } : col,
          );
          state.touchedCollections = true;
        }
      }
      return;
    }

    case 'update-media-protection': {
      const nextSettings = { ...state.project.settings };
      if (isRecord(patch?.['mediaProtection'])) {
        nextSettings.mediaProtection = {
          ...(nextSettings.mediaProtection ?? {}),
          ...(patch['mediaProtection'] as NonNullable<ProjectV2['settings']['mediaProtection']>),
        };
      } else if (isRecord(item.after)) {
        nextSettings.mediaProtection = item.after;
      }
      if (typeof patch?.['defaultLightbox'] === 'boolean') {
        nextSettings.defaultLightbox = patch['defaultLightbox'];
      }
      if (typeof patch?.['localeSwitcher'] === 'string') {
        nextSettings.localeSwitcher = patch['localeSwitcher'] as NonNullable<
          ProjectV2['settings']['localeSwitcher']
        >;
      }
      if (isRecord(patch?.['params']) && typeof patch['params']['enabled'] === 'boolean') {
        nextSettings.params = { enabled: patch['params']['enabled'] };
      }
      state.project = { ...state.project, settings: nextSettings };
      state.touchedProject = true;
      return;
    }

    case 'promote-block': {
      if (patch !== undefined) {
        const blockId = typeof patch['blockId'] === 'string' ? patch['blockId'] : undefined;
        const version = typeof patch['version'] === 'string' ? patch['version'] : undefined;
        const protoId = typeof patch['protoId'] === 'string' ? patch['protoId'] : undefined;
        const rawBlockFiles = isRecord(patch['blockFiles']) ? patch['blockFiles'] : undefined;
        if (
          blockId !== undefined &&
          version !== undefined &&
          rawBlockFiles !== undefined &&
          typeof rawBlockFiles['block.json'] === 'string' &&
          typeof rawBlockFiles['index.html'] === 'string' &&
          typeof rawBlockFiles['style.css'] === 'string'
        ) {
          const files: StagedBlockFilesPayload = {
            'block.json': rawBlockFiles['block.json'],
            'index.html': rawBlockFiles['index.html'],
            'style.css': rawBlockFiles['style.css'],
            ...(typeof rawBlockFiles['script.mjs'] === 'string'
              ? { 'script.mjs': rawBlockFiles['script.mjs'] }
              : {}),
            ...(typeof rawBlockFiles['thumb-dark.webp'] === 'string'
              ? { 'thumb-dark.webp': rawBlockFiles['thumb-dark.webp'] }
              : {}),
            ...(typeof rawBlockFiles['thumb-light.webp'] === 'string'
              ? { 'thumb-light.webp': rawBlockFiles['thumb-light.webp'] }
              : {}),
          };
          state.stagedBlocks.set(`${blockId}@${version}`, {
            blockId,
            version,
            files,
            ...(protoId === undefined ? {} : { protoId }),
            targetPath: item.targetPath ?? `blocks/${blockId}/${version}/block.json`,
          });
          if (protoId !== undefined) {
            state.stagedProtoUpdates.set(protoId, { protoId, blockId, version });
          }
        }
        if (isRecord(patch['project'])) {
          state.project = structuredClone(patch['project']) as unknown as ProjectV2;
          state.touchedProject = true;
        }
        if (isRecord(patch['page']) && typeof patch['page']['id'] === 'string') {
          const pageId = patch['page']['id'];
          const existing = state.pages.get(pageId);
          state.pages.set(pageId, {
            page: structuredClone(patch['page']) as unknown as PageV2,
            body: typeof patch['body'] === 'string' ? patch['body'] : (existing?.body ?? ''),
          });
          state.touchedPageIds.add(pageId);
        }
      }
      return;
    }

    case 'curate-media': {
      const updates = Array.isArray(patch?.['updates'])
        ? patch['updates'].filter(isRecord)
        : patch !== undefined && typeof patch['assetId'] === 'string'
          ? [patch]
          : [];
      if (updates.length === 0) {
        throw new ProposalInvalidPatchError('curate-media.updates', 'non-empty array', 'empty');
      }
      const indexById = new Map(state.assets.map((asset, idx) => [asset.id, idx]));
      for (const update of updates) {
        const assetId = typeof update['assetId'] === 'string' ? update['assetId'] : '';
        const idx = indexById.get(assetId);
        if (idx === undefined) {
          throw new ProposalTargetNotFoundError('asset', assetId, 'content/assets.json');
        }
        const current = state.assets[idx]!;
        const prevRotation = current.rotation ?? 0;
        const candidate: Record<string, unknown> = {
          ...current,
          ...(update['rating'] === undefined ? {} : { rating: update['rating'] }),
          ...(update['pickFlag'] === undefined ? {} : { pickFlag: update['pickFlag'] }),
          ...(update['rotation'] === undefined ? {} : { rotation: update['rotation'] }),
          ...(update['focalPoint'] === undefined ? {} : { focalPoint: update['focalPoint'] }),
          ...(update['title'] === undefined ? {} : { title: update['title'] }),
          ...(update['exif'] === undefined ? {} : { exif: update['exif'] }),
          ...(update['params'] === undefined ? {} : { params: update['params'] }),
          ...(update['text'] === undefined
            ? {}
            : { text: mergeAssetLocalizedPatch(current.text, update['text'], false) }),
        };
        if (update['locationName'] !== undefined) {
          const mergedLoc = mergeAssetLocalizedPatch(
            current.locationName,
            update['locationName'],
            true,
          );
          if (Object.keys(mergedLoc).length === 0) {
            delete candidate['locationName'];
          } else {
            candidate['locationName'] = mergedLoc;
          }
        }
        const parsed = AssetSchema.safeParse(candidate);
        if (!parsed.success) {
          throw new ProposalInvalidPatchError(
            'curate-media',
            'valid Asset',
            parsed.error.issues.map((i) => i.message).join('; '),
          );
        }
        if (canonicalJson(parsed.data) !== canonicalJson(current)) {
          state.assets[idx] = parsed.data;
          state.touchedAssets = true;
          if ((parsed.data.rotation ?? 0) !== prevRotation) {
            state.rotatedAssetIds.add(parsed.data.id);
          }
        }
      }
      return;
    }

    case 'publish-site': {
      const mode = patch?.['mode'];
      if (mode !== 'build' && mode !== 'publish') {
        throw new ProposalInvalidPatchError('publish-site.mode', 'build | publish', String(mode));
      }
      const locales = Array.isArray(patch?.['locales'])
        ? patch['locales'].filter((entry): entry is string => typeof entry === 'string')
        : [];
      const allowPartial = patch?.['allowPartial'] === true;
      const noCommit = patch?.['noCommit'] === true;
      const platform = typeof patch?.['platform'] === 'string' ? patch['platform'] : undefined;
      state.pendingPublishes.push({
        itemId: item.id,
        mode,
        locales,
        allowPartial,
        noCommit,
        ...(platform === undefined ? {} : { platform }),
      });
      return;
    }

    case 'record-deployment': {
      if (patch === undefined) {
        throw new ProposalInvalidPatchError('record-deployment', 'object', 'undefined');
      }
      const candidate = patch as unknown as RecordDeployEntryInput;
      const checked = validateDeployLedgerEntryInput(candidate);
      if (!checked.ok) {
        throw new ProposalInvalidPatchError(
          'record-deployment',
          'valid deploy entry',
          checked.error,
        );
      }
      state.pendingDeployRecords.push(candidate);
      return;
    }

    case 'custom': {
      if (patch !== undefined) {
        if (isRecord(patch['project'])) {
          state.project = structuredClone(patch['project']) as unknown as ProjectV2;
          state.touchedProject = true;
        }
        if (isRecord(patch['page']) && typeof patch['page']['id'] === 'string') {
          const pageId = patch['page']['id'];
          const existing = state.pages.get(pageId);
          state.pages.set(pageId, {
            page: structuredClone(patch['page']) as unknown as PageV2,
            body: typeof patch['body'] === 'string' ? patch['body'] : (existing?.body ?? ''),
          });
          state.touchedPageIds.add(pageId);
        }
      }
      return;
    }
  }
}

export function applyProposalItemsToMemoryState(
  state: MemorySiteState,
  items: readonly ProposalItem[],
): void {
  for (const item of items) {
    applyItemToMemoryState(state, item);
  }
}

export function createMemoryProjectBlocksReader(
  entries: readonly StagedProjectBlockEntry[],
): ResourceSource {
  const fileMap = new Map<string, Uint8Array>();
  const dirMap = new Map<string, Set<string>>();
  const encoder = new TextEncoder();

  const addFile = (rel: string, bytes: Uint8Array): void => {
    fileMap.set(rel, bytes);
    const parts = rel.split('/');
    for (let i = 0; i < parts.length - 1; i += 1) {
      const parent = parts.slice(0, i).join('/');
      const child = parts[i] ?? '';
      let set = dirMap.get(parent);
      if (set === undefined) {
        set = new Set();
        dirMap.set(parent, set);
      }
      if (child !== '') {
        set.add(child);
      }
    }
    const dir = parts.slice(0, -1).join('/');
    let leafSet = dirMap.get(dir);
    if (leafSet === undefined) {
      leafSet = new Set();
      dirMap.set(dir, leafSet);
    }
    const leaf = parts[parts.length - 1];
    if (leaf !== undefined && leaf !== '') {
      leafSet.add(leaf);
    }
  };

  for (const entry of entries) {
    const prefix = `${entry.blockId}/${entry.version}`;
    addFile(`${prefix}/block.json`, encoder.encode(entry.files['block.json']));
    addFile(`${prefix}/index.html`, encoder.encode(entry.files['index.html']));
    addFile(`${prefix}/style.css`, encoder.encode(entry.files['style.css']));
    if (entry.files['script.mjs'] !== undefined) {
      addFile(`${prefix}/script.mjs`, encoder.encode(entry.files['script.mjs']));
    }
    if (entry.files['thumb-dark.webp'] !== undefined) {
      addFile(
        `${prefix}/thumb-dark.webp`,
        new Uint8Array(Buffer.from(entry.files['thumb-dark.webp'], 'base64')),
      );
    }
    if (entry.files['thumb-light.webp'] !== undefined) {
      addFile(
        `${prefix}/thumb-light.webp`,
        new Uint8Array(Buffer.from(entry.files['thumb-light.webp'], 'base64')),
      );
    }
  }

  return {
    rootPath(): Promise<string> {
      return Promise.resolve('/__mem_blocks__');
    },
    readFile(relPath: string): Promise<Uint8Array | null> {
      return Promise.resolve(fileMap.get(relPath) ?? null);
    },
    statFile(relPath: string): Promise<'file' | 'directory' | 'other' | null> {
      if (fileMap.has(relPath)) return Promise.resolve('file');
      const key = relPath.replace(/^\/+|\/+$/gu, '');
      if (dirMap.has(key)) return Promise.resolve('directory');
      return Promise.resolve(null);
    },
    listDir(relPath: string): Promise<string[] | null> {
      const key = relPath.replace(/^\/+|\/+$/gu, '');
      const set = dirMap.get(key);
      return Promise.resolve(set === undefined ? null : [...set].sort());
    },
    realpath(relPath: string): Promise<string | null> {
      const normalized = relPath.replace(/^\/+|\/+$/gu, '');
      if (fileMap.has(normalized) || dirMap.has(normalized)) {
        return Promise.resolve(`/__mem_blocks__/${normalized}`);
      }
      return Promise.resolve(null);
    },
  };
}

export async function writeStagedBlockFilesToDisk(
  root: string,
  blockId: string,
  version: string,
  files: StagedBlockFilesPayload,
): Promise<readonly string[]> {
  const projectReal = await realpath(root);
  const blocksRoot = blocksDirPath(projectReal);
  const existingBlocks = await lstat(blocksRoot).catch(() => null);
  if (existingBlocks === null) {
    await mkdir(blocksRoot, { recursive: true });
  }
  const blocksReal = await realpath(blocksRoot);
  if (!isPathWithinRoot(projectReal, blocksReal)) {
    throw new Error('escape');
  }

  const blockDir = projectBlockDirPath(projectReal, blockId);
  const existingBlockDir = await lstat(blockDir).catch(() => null);
  if (existingBlockDir === null) {
    await mkdir(blockDir, { recursive: true });
  }
  const blockReal = await realpath(blockDir);
  if (!isPathWithinRoot(blocksReal, blockReal)) {
    throw new Error('escape');
  }

  const versionDir = projectBlockDirPath(projectReal, blockId, version);
  const existingVersionDir = await lstat(versionDir).catch(() => null);
  if (existingVersionDir === null) {
    await mkdir(versionDir, { recursive: true });
  }
  const versionReal = await realpath(versionDir);
  if (!isPathWithinRoot(blocksReal, versionReal)) {
    throw new Error('escape');
  }

  const writtenRelPaths: string[] = [];
  const textEntries: Array<readonly [string, string]> = [
    ['block.json', files['block.json']],
    ['index.html', files['index.html']],
    ['style.css', files['style.css']],
  ];
  if (files['script.mjs'] !== undefined) {
    textEntries.push(['script.mjs', files['script.mjs']]);
  }

  for (const [name, content] of textEntries) {
    if (validateRelativePath(name) !== null) {
      throw new Error('invalid-path');
    }
    const targetPath = join(versionReal, name);
    const info = await lstat(targetPath).catch(() => null);
    if (info !== null && info.isSymbolicLink()) {
      throw new Error('escape');
    }
    await writeTextAtomic(targetPath, content);
    writtenRelPaths.push(`blocks/${blockId}/${version}/${name}`);
  }

  const binaryEntries: Array<readonly [string, string]> = [];
  if (files['thumb-dark.webp'] !== undefined) {
    binaryEntries.push(['thumb-dark.webp', files['thumb-dark.webp']]);
  }
  if (files['thumb-light.webp'] !== undefined) {
    binaryEntries.push(['thumb-light.webp', files['thumb-light.webp']]);
  }

  for (const [name, base64] of binaryEntries) {
    if (validateRelativePath(name) !== null) {
      throw new Error('invalid-path');
    }
    const targetPath = join(versionReal, name);
    const info = await lstat(targetPath).catch(() => null);
    if (info !== null && info.isSymbolicLink()) {
      throw new Error('escape');
    }
    const tmp = join(versionReal, `.${name}.${process.pid}.tmp`);
    try {
      await writeFile(tmp, Buffer.from(base64, 'base64'));
      await renameWithRetry(tmp, targetPath);
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
    writtenRelPaths.push(`blocks/${blockId}/${version}/${name}`);
  }

  return writtenRelPaths;
}

async function collectMissingResourcesForPages(
  root: string,
  pages: readonly PageV2[],
  project: ProjectV2,
  existingResources: readonly BlockResourceView[],
  deps: KernelDeps,
  stagedBlocks?: ReadonlyMap<string, StagedProjectBlockEntry>,
): Promise<{
  readonly resources: BlockResourceView[];
  readonly diagnostics: Diagnostic[];
}> {
  const resources = [...existingResources];
  const seen = new Set(
    resources.map(
      (r) => `${r.origin}:${r.styleFamilyId ?? ''}:${r.blockId}:${r.blockVersion}:${r.variantId}`,
    ),
  );
  const diagnostics: Diagnostic[] = [];

  const familyRoots = deps.productionStyleFamilyRoots ?? [];
  const familyByKey = new Map<string, string>();
  for (const candidate of familyRoots) {
    const loaded = await loadStyleFamily(createNodeResourceSource(candidate));
    if (loaded.ok && loaded.value.provenance.status === 'approved') {
      familyByKey.set(
        `${loaded.value.id}/${loaded.value.version}/${loaded.value.digest}`,
        candidate,
      );
    }
  }
  const officialBlockIds = await collectOfficialBlockIds(familyRoots);

  for (const page of pages) {
    if (page.withdrawn) {
      continue;
    }
    for (const block of page.layout.blocks) {
      if (block.source === 'design') {
        const ref = block.family ?? project.site.styleFamily;
        if (ref === null) {
          continue;
        }
        const key = `official:${ref.id}:${block.blockId}:${block.blockVersion}:${block.variantId}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        const famRoot = familyByKey.get(`${ref.id}/${ref.version}/${ref.digest}`);
        if (famRoot === undefined) {
          continue;
        }
        const loaded = await loadBlock(createNodeResourceSource(famRoot), {
          blockId: block.blockId,
          version: block.blockVersion,
          variantId: block.variantId,
        });
        if (!loaded.ok) {
          diagnostics.push(...loaded.diagnostics);
          continue;
        }
        resources.push(
          blockResourceView(loaded.value, {
            admission: 'production-approved',
            familyDigest: ref.digest,
            adapterVersion: loaded.value.manifest.provenance.adapted?.adapterVersion ?? 'native',
          }),
        );
      } else if (block.source === 'project') {
        const key = `project::${block.blockId}:${block.blockVersion}:${block.variantId}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        const stagedEntry = stagedBlocks?.get(`${block.blockId}@${block.blockVersion}`);
        const reader =
          stagedEntry !== undefined
            ? createMemoryProjectBlocksReader([stagedEntry])
            : createProjectBlocksReader(root);
        const loaded = await loadProjectBlock(
          reader,
          {
            blockId: block.blockId,
            version: block.blockVersion,
            variantId: block.variantId,
          },
          { officialBlockIds },
        );
        if (!loaded.ok) {
          diagnostics.push(...loaded.diagnostics);
          continue;
        }
        resources.push(projectBlockResourceView(loaded.value));
      }
    }
  }

  return { resources, diagnostics };
}

/**
 * 纯内存零写盘覆盖层校验与编排：
 * 读取磁盘基线 -> 内存应用变更 -> Zod 校验 -> `@psb/compose` (`resolvePageBlocks`) + `@psb/validation` 诊断门。
 */
export async function validateProposalOverlay(
  root: string,
  items: readonly ProposalItem[],
  deps: KernelDeps,
): Promise<OverlayValidationOutput | OverlayValidationFailure> {
  const loadedState = await readCurrentMemoryState(root);
  if (!loadedState.ok) {
    return {
      ok: false,
      failure: loadedState.failure,
      overlay: { passed: false, errorCount: 1, warningCount: 0 },
    };
  }

  const state = loadedState.state;
  try {
    applyProposalItemsToMemoryState(state, items);
  } catch (error) {
    if (error instanceof ProposalTargetNotFoundError) {
      return {
        ok: false,
        failure: preconditionError('not-found', error.targetPath),
        overlay: { passed: false, errorCount: 1, warningCount: 0 },
      };
    }
    if (error instanceof ProposalInvalidPatchError) {
      return {
        ok: false,
        failure: usageError({
          arg: error.arg,
          expected: error.expected,
          received: error.received,
        }),
        overlay: { passed: false, errorCount: 1, warningCount: 0 },
      };
    }
    throw error;
  }

  const schemaIssues: Array<{
    path: string;
    expected: string;
    received: string;
    sourceFile: string;
  }> = [];
  const projectCheck = ProjectV2Schema.safeParse(state.project);
  if (!projectCheck.success) {
    for (const issue of projectCheck.error.issues) {
      schemaIssues.push({
        path: issue.path.join('.'),
        expected: 'valid ProjectV2',
        received: issue.message,
        sourceFile: PROJECT_FILE_NAME,
      });
    }
  } else {
    state.project = projectCheck.data;
  }

  const collectionsCheck = CollectionSchema.array().safeParse(state.collections);
  if (!collectionsCheck.success) {
    for (const issue of collectionsCheck.error.issues) {
      schemaIssues.push({
        path: issue.path.join('.'),
        expected: 'valid Collection[]',
        received: issue.message,
        sourceFile: 'content/collections.json',
      });
    }
  } else {
    state.collections = collectionsCheck.data;
  }

  if (state.touchedAssets) {
    const assetsCheck = AssetSchema.array().safeParse(state.assets);
    if (!assetsCheck.success) {
      for (const issue of assetsCheck.error.issues) {
        schemaIssues.push({
          path: issue.path.join('.'),
          expected: 'valid Asset[]',
          received: issue.message,
          sourceFile: 'content/assets.json',
        });
      }
    } else {
      state.assets = assetsCheck.data;
    }
  }

  for (const [workId, entry] of state.works) {
    const workCheck = WorkSchema.safeParse(entry.work);
    if (!workCheck.success) {
      for (const issue of workCheck.error.issues) {
        schemaIssues.push({
          path: issue.path.join('.'),
          expected: 'valid Work',
          received: issue.message,
          sourceFile: `content/works/${workId}.md`,
        });
      }
    } else {
      entry.work = workCheck.data;
    }
  }

  for (const [pageId, entry] of state.pages) {
    const pageCheck = PageV2Schema.safeParse(entry.page);
    if (!pageCheck.success) {
      for (const issue of pageCheck.error.issues) {
        schemaIssues.push({
          path: issue.path.join('.'),
          expected: 'valid PageV2',
          received: issue.message,
          sourceFile: `content/pages/${pageId}.md`,
        });
      }
    } else {
      entry.page = pageCheck.data;
    }
  }

  if (schemaIssues.length > 0) {
    return {
      ok: false,
      failure: schemaError(schemaIssues),
      overlay: {
        passed: false,
        errorCount: schemaIssues.length,
        warningCount: 0,
      },
    };
  }

  const baseSource = await loadBlockSource(root, {
    toolVersion: deps.appVersion,
    ...(deps.productionStyleFamilyRoots === undefined
      ? {}
      : { productionStyleFamilyRoots: deps.productionStyleFamilyRoots }),
    ...(deps.runtimeVendorRoots === undefined
      ? {}
      : { runtimeVendorRoots: deps.runtimeVendorRoots }),
  });

  if (!baseSource.ok) {
    return {
      ok: false,
      failure: baseSource.failure,
      overlay: { passed: false, errorCount: 1, warningCount: 0 },
    };
  }

  const overlayPages = [...state.pages.values()].map((entry) => entry.page);
  const overlayWorks = [...state.works.values()].map((entry) => entry.work);

  const needsFullRelationScan =
    state.deletedWorkIds.size > 0 ||
    state.deletedCollectionIds.size > 0 ||
    state.deletedPageIds.size > 0 ||
    state.touchedCollections ||
    state.touchedWorkIds.size > 0 ||
    state.touchedProject;

  const pagesToResolve =
    !needsFullRelationScan && state.touchedPageIds.size > 0
      ? overlayPages.filter((p) => state.touchedPageIds.has(p.id) && !p.withdrawn)
      : overlayPages.filter((p) => !p.withdrawn);

  const collected = await collectMissingResourcesForPages(
    root,
    pagesToResolve,
    state.project,
    baseSource.snapshot.resources,
    deps,
    state.stagedBlocks,
  );

  const rawDiagnostics: Diagnostic[] = [...baseSource.diagnostics, ...collected.diagnostics];

  // 对尚未挂载到页面的 promote-block 暂存文件同样执行内存载入与校验（摘要、CSS 隔离、JS 静态守卫、官方 ID 冲突）
  if (state.stagedBlocks.size > 0) {
    const officialBlockIds = await collectOfficialBlockIds(deps.productionStyleFamilyRoots ?? []);
    const stagedReader = createMemoryProjectBlocksReader([...state.stagedBlocks.values()]);
    for (const stagedEntry of state.stagedBlocks.values()) {
      const stagedLoad = await loadProjectBlock(
        stagedReader,
        { blockId: stagedEntry.blockId, version: stagedEntry.version },
        { officialBlockIds },
      );
      if (!stagedLoad.ok) {
        rawDiagnostics.push(...stagedLoad.diagnostics);
      }
    }
  }

  const overlaySnapshot = createBlockSourceSnapshot({
    ...baseSource.snapshot,
    project: state.project,
    pages: overlayPages,
    works: overlayWorks,
    collections: state.collections,
    assets: state.assets,
    resources: collected.resources,
  });
  const localesToCheck =
    state.project.site.locales.length > 0
      ? state.project.site.locales
      : [state.project.site.sourceLocale];
  const activeWorks = overlayWorks.filter((work) => !work.withdrawn);
  for (const page of pagesToResolve) {
    if (page.kind === 'detail-preset') {
      if (activeWorks.length > 0) {
        for (const work of activeWorks) {
          for (const locale of localesToCheck) {
            const resolved = resolvePageBlocks(page, overlaySnapshot, {
              locale,
              purpose: 'production',
              sha256Hex,
              currentWorkId: work.id,
            });
            rawDiagnostics.push(...resolved.diagnostics);
          }
        }
      } else if (state.touchedPageIds.has(page.id)) {
        for (const locale of localesToCheck) {
          const resolved = resolvePageBlocks(page, overlaySnapshot, {
            locale,
            purpose: 'production',
            sha256Hex,
          });
          rawDiagnostics.push(
            ...resolved.diagnostics.filter(
              (d) => !(d.code === 'block.binding_missing' && d.params['kind'] === 'current-work'),
            ),
          );
        }
      }
      continue;
    }
    for (const locale of localesToCheck) {
      const resolved = resolvePageBlocks(page, overlaySnapshot, {
        locale,
        purpose: 'production',
        sha256Hex,
      });
      rawDiagnostics.push(...resolved.diagnostics);
    }
  }

  // 关系级完整性校核（覆盖跨页引用删除与合集父子悬空）
  const remainingWorkIds = new Set(overlayWorks.map((w) => w.id));
  const remainingCollectionIds = new Set(state.collections.map((c) => c.id));
  const remainingPageIds = new Set(overlayPages.map((p) => p.id));

  for (const page of overlayPages) {
    for (const block of page.layout.blocks) {
      if (block.source === 'system') continue;
      for (const [inputName, binding] of Object.entries(block.bindings)) {
        if (binding.type === 'works') {
          for (const wId of binding.workIds) {
            if (!remainingWorkIds.has(wId)) {
              rawDiagnostics.push(
                createDiagnostic({
                  code: 'work.missing',
                  params: {
                    workId: wId,
                    field: `content/pages/${page.id}.md#block.${block.instanceId}.${inputName}`,
                  },
                  target: { kind: 'work', id: wId },
                }),
              );
            }
          }
        } else if (binding.type === 'collection') {
          if (!remainingCollectionIds.has(binding.collectionId)) {
            rawDiagnostics.push(
              createDiagnostic({
                code: 'collection.delete_blocked_by_page',
                params: {
                  collectionId: binding.collectionId,
                  count: 1,
                  ids: page.id,
                },
                target: { kind: 'collection', id: binding.collectionId },
              }),
            );
          }
        } else if (binding.type === 'entity-field' && binding.id !== undefined) {
          if (binding.entity === 'work' && !remainingWorkIds.has(binding.id)) {
            rawDiagnostics.push(
              createDiagnostic({
                code: 'work.missing',
                params: {
                  workId: binding.id,
                  field: `content/pages/${page.id}.md#block.${block.instanceId}.${inputName}`,
                },
                target: { kind: 'work', id: binding.id },
              }),
            );
          }
        } else if (binding.type === 'links') {
          for (const entry of binding.entries) {
            if (entry.target.type === 'work' && !remainingWorkIds.has(entry.target.workId)) {
              rawDiagnostics.push(
                createDiagnostic({
                  code: 'work.missing',
                  params: {
                    workId: entry.target.workId,
                    field: `content/pages/${page.id}.md#block.${block.instanceId}.${inputName}`,
                  },
                  target: { kind: 'work', id: entry.target.workId },
                }),
              );
            }
          }
        }
      }
    }
  }

  for (const deletedColId of state.deletedCollectionIds) {
    const childIds = state.collections
      .filter((col) => col.parentId === deletedColId)
      .map((col) => col.id);
    if (childIds.length > 0) {
      rawDiagnostics.push(
        createDiagnostic({
          code: 'collection.has_children',
          params: {
            collectionId: deletedColId,
            count: childIds.length,
            ids: childIds.join(','),
          },
          target: { kind: 'collection', id: deletedColId },
        }),
      );
    }
  }

  state.project.navigation.forEach((navItem, navIndex) => {
    if (!remainingPageIds.has(navItem.pageId)) {
      rawDiagnostics.push(
        createDiagnostic({
          code: 'page.nav_missing_page',
          params: { navIndex, pageId: navItem.pageId },
          target: { kind: 'project', id: PROJECT_FILE_NAME },
        }),
      );
    }
  });

  const diagnostics = aggregateDiagnostics(rawDiagnostics);
  const counts = countDiagnostics(diagnostics);
  const categories = new Map(DIAGNOSTIC_CODES.map((entry) => [entry.code, entry.category]));
  const blockingErrors = diagnostics.filter(
    (entry) =>
      entry.severity === 'error' &&
      ['save', 'relation', 'source'].includes(categories.get(entry.code) ?? ''),
  );

  const previewPageIds =
    state.touchedPageIds.size > 0
      ? [...state.touchedPageIds].filter((id) => state.pages.has(id))
      : overlayPages.filter((p) => p.kind === 'home').map((p) => p.id);

  const overlay: ProposalOverlaySummary = {
    passed: blockingErrors.length === 0,
    errorCount: blockingErrors.length,
    warningCount: counts.warning,
    ...(previewPageIds.length > 0 ? { previewPageIds } : {}),
  };

  if (blockingErrors.length > 0) {
    return {
      ok: false,
      failure: { errorKind: 'diagnostics', diagnostics: blockingErrors },
      overlay,
    };
  }

  const hasContentOverlay =
    state.touchedProject ||
    state.touchedCollections ||
    state.touchedAssets ||
    state.touchedPageIds.size > 0 ||
    state.touchedWorkIds.size > 0 ||
    state.deletedPageIds.size > 0 ||
    state.deletedWorkIds.size > 0 ||
    state.deletedCollectionIds.size > 0 ||
    state.stagedBlocks.size > 0;
  if (!hasContentOverlay && state.pendingPublishes.some((entry) => entry.mode === 'publish')) {
    const checkOutcome = await runCheck(
      { cwd: root, deps, json: true },
      {
        global: { root, waitSeconds: 0, noCommit: false, quiet: true },
        check: { levels: ['publish'], only: [], assertWritable: false },
      },
    );
    if (
      checkOutcome.failure !== undefined &&
      (checkOutcome.failure.errorKind !== 'diagnostics' ||
        (checkOutcome.failure.diagnostics ?? []).some((diag) => diag.severity === 'error'))
    ) {
      const diagCount = checkOutcome.failure.diagnostics?.length ?? 1;
      return {
        ok: false,
        failure: checkOutcome.failure,
        overlay: {
          ...overlay,
          passed: false,
          errorCount: diagCount,
        },
      };
    }
  }

  return {
    ok: true,
    overlay,
    diagnostics,
    state,
  };
}

export interface StageProposalInput {
  readonly title: string;
  readonly summary?: string;
  readonly items: readonly ProposalItem[];
  readonly safetyTier?: SafetyTier;
  readonly expectedRevision?: string;
  readonly createdBy?: { readonly clientName?: string; readonly sessionId?: string };
}

export interface StageProposalResult {
  readonly proposal: ProposalRecord;
  readonly overlay: ProposalOverlaySummary;
  readonly revision: string;
}

/** 将候选变更打包校验并暂存至 `.studio/ai-proposals/<id>.json`（零修改正式文件）。 */
export async function stageProposal(
  root: string,
  input: StageProposalInput,
  deps: KernelDeps,
): Promise<
  | { readonly ok: true; readonly value: StageProposalResult }
  | { readonly ok: false; readonly failure: CliFailure }
> {
  const revCheck = await checkExpectedRevision(root, input.expectedRevision);
  if (!revCheck.ok) {
    return revCheck;
  }
  const policyRes = await readAiPolicy(root, deps.now);
  const effectiveTier = input.safetyTier ?? (policyRes.ok ? policyRes.value.safetyTier : 'tiered');

  const validated = await validateProposalOverlay(root, input.items, deps);
  if (!validated.ok) {
    return { ok: false, failure: validated.failure };
  }

  const nowIso = deps.now().toISOString();
  const id = deps.newId();
  const record: ProposalRecord = {
    version: 1,
    id,
    title: input.title,
    ...(input.summary === undefined ? {} : { summary: input.summary }),
    status: 'pending',
    safetyTier: effectiveTier,
    baseRevision: revCheck.currentRevision,
    createdAt: nowIso,
    updatedAt: nowIso,
    ...(input.createdBy === undefined ? {} : { createdBy: input.createdBy }),
    items: input.items.map((item) => ({
      ...item,
      selectedByDefault: item.selectedByDefault ?? true,
      status: item.status ?? 'pending',
    })),
    overlay: validated.overlay,
  };

  const written = await writeProposal(root, record);
  if (!written.ok) {
    return { ok: false, failure: preconditionError('invalid-state', id) };
  }
  return {
    ok: true,
    value: {
      proposal: written.value,
      overlay: validated.overlay,
      revision: revCheck.currentRevision,
    },
  };
}

/** 把已通过校验的 `MemorySiteState` 原子写入磁盘，并返回受影响的 POSIX 相对路径列表。 */
export async function commitMemorySiteStateToDisk(
  root: string,
  state: MemorySiteState,
  deps: KernelDeps,
): Promise<
  | { readonly ok: true; readonly touchedPaths: readonly string[] }
  | { readonly ok: false; readonly failure: CliFailure }
> {
  const touched = new Set<string>();
  const nowIso = deps.now().toISOString();
  const undoActions: Array<() => Promise<void>> = [];

  const captureFileUndo = async (absPath: string): Promise<void> => {
    let previous: Buffer | null = null;
    try {
      previous = await readFile(absPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') {
        throw error;
      }
    }
    undoActions.push(async () => {
      if (previous === null) {
        await rm(absPath, { force: true });
      } else {
        await writeFile(absPath, previous);
      }
    });
  };

  const runUndo = async (): Promise<readonly string[]> => {
    const errors: string[] = [];
    for (let i = undoActions.length - 1; i >= 0; i -= 1) {
      try {
        await undoActions[i]!();
      } catch (undoErr) {
        errors.push(undoErr instanceof Error ? undoErr.message : String(undoErr));
      }
    }
    return errors;
  };

  // 1. 先写入更新文件（作品 / 合集 / 页面 / project.json），解除旧引用后再执行删除进回收区
  try {
    for (const workId of state.touchedWorkIds) {
      const entry = state.works.get(workId);
      if (entry === undefined) continue;
      const rel = `content/works/${workId}.md`;
      const abs = join(worksDirPath(root), `${workId}.md`);
      await captureFileUndo(abs);
      await writeTextAtomic(abs, writeFrontMatter(entry.work, entry.body));
      touched.add(rel);
    }

    if (state.touchedCollections) {
      const abs = collectionsFilePath(root);
      await captureFileUndo(abs);
      await writeTextAtomic(abs, canonicalJson(state.collections));
      touched.add('content/collections.json');
    }

    if (state.touchedAssets) {
      await captureFileUndo(join(root, 'content', 'assets.json'));
      await writeAssetsIndex(root, state.assets);
      touched.add('content/assets.json');
      const allWorks = [...state.works.values()].map((entry) => entry.work);
      for (const assetId of state.rotatedAssetIds) {
        const asset = state.assets.find((item) => item.id === assetId);
        if (asset !== undefined) {
          await renderSingleAssetPublicVariants(
            root,
            state.project,
            asset,
            state.assets,
            allWorks,
          ).catch(() => undefined);
        }
      }
    }

    for (const pageId of state.touchedPageIds) {
      const entry = state.pages.get(pageId);
      if (entry === undefined) continue;
      const rel = `content/pages/${pageId}.md`;
      const abs = join(pagesDirPath(root), `${pageId}.md`);
      await captureFileUndo(abs);
      await writeTextAtomic(abs, writeFrontMatter(entry.page, entry.body));
      touched.add(rel);
    }

    if (state.touchedProject) {
      await captureFileUndo(join(root, PROJECT_FILE_NAME));
      await writeProjectV2(root, state.project);
      touched.add(PROJECT_FILE_NAME);
    }

    for (const stagedEntry of state.stagedBlocks.values()) {
      const targetDir = projectBlockDirPath(root, stagedEntry.blockId, stagedEntry.version);
      for (const [name, content] of Object.entries(stagedEntry.files)) {
        if (content !== undefined) {
          await captureFileUndo(join(targetDir, name));
        }
      }
      const writtenBlockPaths = await writeStagedBlockFilesToDisk(
        root,
        stagedEntry.blockId,
        stagedEntry.version,
        stagedEntry.files,
      );
      for (const rel of writtenBlockPaths) {
        touched.add(rel);
      }
    }

    for (const protoUpdate of state.stagedProtoUpdates.values()) {
      const existingProto = await readPrototype(root, protoUpdate.protoId).catch(() => null);
      if (existingProto !== null) {
        const prevManifest = existingProto.manifest;
        undoActions.push(async () => {
          await writePrototypeFiles(root, protoUpdate.protoId, { manifest: prevManifest });
        });
        await writePrototypeFiles(root, protoUpdate.protoId, {
          manifest: {
            ...existingProto.manifest,
            status: 'promoted',
            promotedBlockId: protoUpdate.blockId,
            promotedVersion: protoUpdate.version,
            updatedAt: nowIso,
          },
        });
      }
    }
  } catch (error) {
    const rollbackErrors = await runUndo();
    if (rollbackErrors.length > 0) {
      const baseMsg = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        failure: ioFailureOf(
          new Error(`${baseMsg}; rollback failed: ${rollbackErrors.join('; ')}`),
        ),
      };
    }
    return { ok: false, failure: ioFailureOf(error) };
  }

  // 2. 再执行删除（经 project-io `.trash/` 写路径保证牵连与 .gitignore 正确）
  const movedTrashIds: string[] = [];
  for (const workId of state.deletedWorkIds) {
    const res = await moveWorkToTrash(root, { id: workId, deletedAt: nowIso });
    if (!res.ok) {
      const rollbackErrors = await runUndo();
      const suffix =
        movedTrashIds.length > 0 || rollbackErrors.length > 0
          ? ` (movedTrash=${movedTrashIds.join(',')}; rollbackErrors=${rollbackErrors.join('; ')})`
          : '';
      return {
        ok: false,
        failure: preconditionError('invalid-state', `content/works/${workId}.md${suffix}`),
      };
    }
    movedTrashIds.push(workId);
    for (const p of res.record.changedPaths) touched.add(p);
    touched.add(res.record.originalPath);
  }
  for (const colId of state.deletedCollectionIds) {
    const res = await moveCollectionToTrash(root, { id: colId, deletedAt: nowIso });
    if (!res.ok) {
      const rollbackErrors = await runUndo();
      const suffix =
        movedTrashIds.length > 0 || rollbackErrors.length > 0
          ? ` (movedTrash=${movedTrashIds.join(',')}; rollbackErrors=${rollbackErrors.join('; ')})`
          : '';
      return {
        ok: false,
        failure: preconditionError('invalid-state', `content/collections.json${suffix}`),
      };
    }
    movedTrashIds.push(colId);
    for (const p of res.record.changedPaths) touched.add(p);
  }
  for (const pageId of state.deletedPageIds) {
    const res = await movePageToTrash(root, { id: pageId, deletedAt: nowIso });
    if (!res.ok) {
      const rollbackErrors = await runUndo();
      const suffix =
        movedTrashIds.length > 0 || rollbackErrors.length > 0
          ? ` (movedTrash=${movedTrashIds.join(',')}; rollbackErrors=${rollbackErrors.join('; ')})`
          : '';
      return {
        ok: false,
        failure: preconditionError('invalid-state', `content/pages/${pageId}.md${suffix}`),
      };
    }
    movedTrashIds.push(pageId);
    for (const p of res.record.changedPaths) touched.add(p);
    touched.add(res.record.originalPath);
  }

  for (const entry of state.pendingDeployRecords) {
    const recorded = await recordDeployLedgerEntry(root, entry, {
      now: deps.now,
      newId: deps.newId,
    });
    if (!recorded.ok) {
      const rollbackErrors = await runUndo();
      const suffix =
        movedTrashIds.length > 0 || rollbackErrors.length > 0
          ? ` (movedTrash=${movedTrashIds.join(',')}; rollbackErrors=${rollbackErrors.join('; ')})`
          : '';
      return {
        ok: false,
        failure: preconditionError('invalid-state', `.studio/deployments.json${suffix}`),
      };
    }
  }

  return { ok: true, touchedPaths: [...touched].sort() };
}

function deterministicCommitSummary(proposalId: string, itemCount: number): string {
  const uuidLike = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu;
  const tsLike = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}|\b\d{2}:\d{2}:\d{2}\b/u;
  if (uuidLike.test(proposalId) || tsLike.test(proposalId) || proposalId.trim() === '') {
    return `proposal-${String(itemCount)}-items`;
  }
  return proposalId.trim();
}

export interface ApplyProposalOptions {
  readonly expectedRevision?: string;
  readonly noCommit?: boolean;
  readonly sessionId?: string;
  readonly requireAutoTier?: boolean;
}

const NON_SOURCE_MUTATING_OPERATIONS: ReadonlySet<ProposalOperationKind> = new Set([
  'publish-site',
  'record-deployment',
]);

export interface ApplyProposalResult {
  readonly proposal: ProposalRecord;
  readonly commitId: string | null;
  readonly revision: string;
  readonly touchedPaths: readonly string[];
  readonly publishResults?: readonly Readonly<Record<string, unknown>>[];
  readonly rebasedFromRevision?: string;
}

/**
 * 采纳暂存提案：
 * 1. 获取 `.lock`（尊重活跃会话锁）；
 * 2. 校验 `If-Match` 修订指纹（同时防陈旧提案覆盖后续改动）；
 * 3. 纯内存零写盘复核选中条目；
 * 4. 原子落盘选中条目并通过 `@psb/git-service`（`formatCommitMessage`）单意图提交；
 * 5. 更新提案状态为 `'applied'` 或 `'partially-applied'`。
 */
export async function applyProposal(
  root: string,
  proposalId: string,
  selectedItemIds: readonly string[] | undefined,
  deps: KernelDeps,
  options: ApplyProposalOptions = {},
): Promise<
  | { readonly ok: true; readonly value: ApplyProposalResult }
  | { readonly ok: false; readonly failure: CliFailure }
> {
  const initialRead = await readProposal(root, proposalId);
  if (!initialRead.ok) {
    return {
      ok: false,
      failure: usageError({
        arg: 'proposalId',
        expected: 'valid proposal id',
        received: proposalId,
      }),
    };
  }
  if (initialRead.value === null) {
    return {
      ok: false,
      failure: preconditionError('not-found', `.studio/ai-proposals/${proposalId}.json`),
    };
  }
  if (initialRead.value.status === 'applied' || initialRead.value.status === 'discarded') {
    return {
      ok: false,
      failure: preconditionError('invalid-state', `.studio/ai-proposals/${proposalId}.json`),
    };
  }

  type DeferredPublishPayload = {
    readonly proposal: ProposalRecord;
    readonly allAppliedIds: ReadonlySet<string>;
    readonly nextStatus: ProposalRecord['status'];
    readonly commitId: string | null;
    readonly currentRevision: string;
    readonly rebasedFromRevision?: string;
    readonly touchedPaths: readonly string[];
    readonly pendingPublishes: readonly PendingPublishAction[];
  };

  const locked = await withWriteLock(
    root,
    {
      appVersion: deps.appVersion,
      ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
    },
    { waitSeconds: 0, purpose: 'block-project' },
    async (): Promise<
      | { readonly ok: true; readonly value: ApplyProposalResult }
      | { readonly ok: true; readonly deferred: DeferredPublishPayload }
      | { readonly ok: false; readonly failure: CliFailure }
    > => {
      const sourceGate = await cliSourceWriteGate(root);
      if (sourceGate !== null) {
        return { ok: false, failure: sourceGate };
      }
      const pendingGate = await pendingHistoryGate(root);
      if (pendingGate !== null) {
        return { ok: false, failure: pendingGate };
      }
      if (options.requireAutoTier === true) {
        const policy = await readAiPolicy(root, deps.now);
        if (!policy.ok || policy.value.safetyTier !== 'auto') {
          return {
            ok: false,
            failure: {
              errorKind: 'precondition',
              precondition: {
                reason: 'human-approval-required',
                path: '.studio/ai-policy.json',
              },
            },
          };
        }
      }

      const freshRead = await readProposal(root, proposalId);
      if (!freshRead.ok || freshRead.value === null) {
        return {
          ok: false,
          failure: preconditionError('not-found', `.studio/ai-proposals/${proposalId}.json`),
        };
      }
      const proposal = freshRead.value;
      if (proposal.status === 'applied' || proposal.status === 'discarded') {
        return {
          ok: false,
          failure: preconditionError('invalid-state', `.studio/ai-proposals/${proposalId}.json`),
        };
      }

      const requestedIds =
        selectedItemIds !== undefined
          ? selectedItemIds
          : proposal.items
              .filter((item) => item.selectedByDefault !== false && item.status !== 'applied')
              .map((item) => item.id);
      const selectedSet = new Set(requestedIds);
      const selectedItems = proposal.items.filter(
        (item) =>
          selectedSet.has(item.id) && item.status !== 'applied' && item.status !== 'discarded',
      );

      const revRes = await computeContentRevision(root, deps.now);
      if (!revRes.ok) {
        return { ok: false, failure: preconditionError('not-a-project', root) };
      }
      const currentRevision = revRes.value.revision;
      const isNonSourceOnly =
        selectedItems.length > 0 &&
        selectedItems.every((item) => NON_SOURCE_MUTATING_OPERATIONS.has(item.operation));
      const expected = options.expectedRevision ?? proposal.baseRevision;
      const allowRebasedNonSource =
        isNonSourceOnly &&
        (options.expectedRevision === undefined ||
          options.expectedRevision === proposal.baseRevision);
      if (expected !== currentRevision && !allowRebasedNonSource) {
        return {
          ok: false,
          failure: revisionConflictFailure(expected, currentRevision),
        };
      }
      const rebasedFromRevision =
        proposal.baseRevision !== currentRevision && allowRebasedNonSource
          ? proposal.baseRevision
          : undefined;

      if (selectedItems.length === 0) {
        return {
          ok: false,
          failure: usageError({
            arg: 'itemIds',
            expected: 'at least one pending proposal item id',
            received: JSON.stringify(requestedIds),
          }),
        };
      }

      const validated = await validateProposalOverlay(root, selectedItems, deps);
      if (!validated.ok) {
        return { ok: false, failure: validated.failure };
      }

      const written = await commitMemorySiteStateToDisk(root, validated.state, deps);
      if (!written.ok) {
        return written;
      }

      const allAppliedIds = new Set<string>([
        ...(proposal.appliedItemIds ?? []),
        ...selectedItems.map((item) => item.id),
      ]);
      const nextStatus: ProposalRecord['status'] =
        allAppliedIds.size >= proposal.items.length ? 'applied' : 'partially-applied';

      const committed =
        written.touchedPaths.length > 0
          ? await commitChanges({
              root,
              command: 'ai proposal apply',
              summary: deterministicCommitSummary(proposal.id, selectedItems.length),
              details: {
                proposal: ID_PATTERN.test(proposal.id)
                  ? proposal.id
                  : deterministicCommitSummary(proposal.id, selectedItems.length),
                items: selectedItems.length,
                status: nextStatus,
              },
              paths: written.touchedPaths,
              noCommit: options.noCommit === true,
            })
          : { ok: true as const, commitId: null };
      if (!committed.ok) {
        return { ok: false, failure: committed.failure };
      }

      if (validated.state.pendingPublishes.length > 0) {
        return {
          ok: true,
          deferred: {
            proposal,
            allAppliedIds,
            nextStatus,
            commitId: committed.commitId,
            currentRevision,
            ...(rebasedFromRevision === undefined ? {} : { rebasedFromRevision }),
            touchedPaths: written.touchedPaths,
            pendingPublishes: validated.state.pendingPublishes,
          },
        };
      }

      const nextRev = await computeContentRevision(root, deps.now);
      const resolvedRevision = nextRev.ok ? nextRev.value.revision : currentRevision;

      const updatedItems: ProposalItem[] = proposal.items.map((item) => {
        if (allAppliedIds.has(item.id)) {
          return { ...item, status: 'applied' };
        }
        if (item.status === 'discarded') {
          return item;
        }
        return {
          ...item,
          status: nextStatus === 'partially-applied' ? 'pending' : 'skipped',
        };
      });

      const updatedProposal: ProposalRecord = {
        ...proposal,
        status: nextStatus,
        ...(nextStatus === 'partially-applied' || rebasedFromRevision !== undefined
          ? { baseRevision: resolvedRevision }
          : {}),
        updatedAt: deps.now().toISOString(),
        items: updatedItems,
        appliedItemIds: [...allAppliedIds],
        ...(committed.commitId === null ? {} : { commitId: committed.commitId }),
      };

      const savedProposal = await writeProposal(root, updatedProposal);
      if (!savedProposal.ok) {
        return {
          ok: false,
          failure: preconditionError('invalid-state', `.studio/ai-proposals/${proposalId}.json`),
        };
      }

      return {
        ok: true,
        value: {
          proposal: savedProposal.value,
          commitId: committed.commitId,
          revision: resolvedRevision,
          touchedPaths: written.touchedPaths,
          ...(rebasedFromRevision === undefined ? {} : { rebasedFromRevision }),
        },
      };
    },
  );

  if (!locked.ok) {
    return { ok: false, failure: locked.failure };
  }
  if (!locked.value.ok) {
    return locked.value;
  }
  if (!('deferred' in locked.value)) {
    return locked.value;
  }

  // 非会话锁已释放，此时调用 runBuild / runPublish 不会与 applyProposal 自身的 process 锁死锁；
  // 若外部传入了 sessionId，session 锁仍保持持有，runBuild / runPublish 会按同一 sessionId 重入。
  const { deferred } = locked.value;
  const cmdCtx = { cwd: root, deps, json: true };
  const publishResults: Record<string, unknown>[] = [];
  for (let idx = 0; idx < deferred.pendingPublishes.length; idx += 1) {
    const action = deferred.pendingPublishes[idx]!;
    const global = {
      root,
      waitSeconds: 0,
      noCommit: options.noCommit === true || action.noCommit,
      quiet: true,
      ...(options.sessionId === undefined ? {} : { session: options.sessionId }),
    };
    const outcome =
      action.mode === 'build'
        ? await runBuild(cmdCtx, {
            global,
            build: {
              locales: [...action.locales],
              preview: false,
              allowPartial: action.allowPartial,
            },
          })
        : await runPublish(cmdCtx, {
            global,
            publish: {
              locales: [...action.locales],
              excludes: [],
            },
          });
    if (outcome.failure !== undefined) {
      const pendingItemIds = new Set(
        deferred.pendingPublishes
          .slice(idx)
          .map((pending) => pending.itemId)
          .filter((itemId): itemId is string => itemId !== undefined),
      );
      const committedIds = new Set(
        [...deferred.allAppliedIds].filter((itemId) => !pendingItemIds.has(itemId)),
      );
      const partialStatus: ProposalRecord['status'] =
        committedIds.size > 0 ? 'partially-applied' : deferred.proposal.status;
      await withWriteLock(
        root,
        {
          appVersion: deps.appVersion,
          ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
        },
        { waitSeconds: 0, purpose: 'block-project' },
        async () => {
          const revRes = await computeContentRevision(root, deps.now);
          const resolvedRev = revRes.ok ? revRes.value.revision : deferred.currentRevision;
          const partialItems: ProposalItem[] = deferred.proposal.items.map((item) => {
            if (committedIds.has(item.id)) {
              return { ...item, status: 'applied' };
            }
            if (item.status === 'discarded') {
              return item;
            }
            return { ...item, status: 'pending' };
          });
          const partialProposal: ProposalRecord = {
            ...deferred.proposal,
            status: partialStatus,
            baseRevision: resolvedRev,
            updatedAt: deps.now().toISOString(),
            items: partialItems,
            appliedItemIds: [...committedIds],
            ...(deferred.commitId === null ? {} : { commitId: deferred.commitId }),
          };
          await writeProposal(root, partialProposal);
        },
      );
      return { ok: false, failure: outcome.failure };
    }
    publishResults.push({
      mode: action.mode,
      ...(isRecord(outcome.value) ? outcome.value : {}),
    });
  }

  const nextRev = await computeContentRevision(root, deps.now);
  const resolvedRevision = nextRev.ok ? nextRev.value.revision : deferred.currentRevision;
  const updatedItems: ProposalItem[] = deferred.proposal.items.map((item) => {
    if (deferred.allAppliedIds.has(item.id)) {
      return { ...item, status: 'applied' };
    }
    if (item.status === 'discarded') {
      return item;
    }
    return {
      ...item,
      status: deferred.nextStatus === 'partially-applied' ? 'pending' : 'skipped',
    };
  });

  const updatedProposal: ProposalRecord = {
    ...deferred.proposal,
    status: deferred.nextStatus,
    ...(deferred.nextStatus === 'partially-applied' || deferred.rebasedFromRevision !== undefined
      ? { baseRevision: resolvedRevision }
      : {}),
    updatedAt: deps.now().toISOString(),
    items: updatedItems,
    appliedItemIds: [...deferred.allAppliedIds],
    ...(deferred.commitId === null ? {} : { commitId: deferred.commitId }),
  };

  const savedProposal = await writeProposal(root, updatedProposal);
  if (!savedProposal.ok) {
    return {
      ok: false,
      failure: preconditionError('invalid-state', `.studio/ai-proposals/${proposalId}.json`),
    };
  }

  return {
    ok: true,
    value: {
      proposal: savedProposal.value,
      commitId: deferred.commitId,
      revision: resolvedRevision,
      touchedPaths: deferred.touchedPaths,
      publishResults,
      ...(deferred.rebasedFromRevision === undefined
        ? {}
        : { rebasedFromRevision: deferred.rebasedFromRevision }),
    },
  };
}

/** 丢弃暂存提案：仅标记 `'discarded'`，绝不触碰任何正式文件。 */
export async function discardProposal(
  root: string,
  proposalId: string,
  deps: KernelDeps,
  options: { readonly sessionId?: string } = {},
): Promise<
  | { readonly ok: true; readonly value: { readonly proposal: ProposalRecord } }
  | { readonly ok: false; readonly failure: CliFailure }
> {
  const locked = await withWriteLock(
    root,
    {
      appVersion: deps.appVersion,
      ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
    },
    { waitSeconds: 0, purpose: 'block-project' },
    async (): Promise<
      | { readonly ok: true; readonly value: { readonly proposal: ProposalRecord } }
      | { readonly ok: false; readonly failure: CliFailure }
    > => {
      const read = await readProposal(root, proposalId);
      if (!read.ok) {
        return {
          ok: false,
          failure: usageError({
            arg: 'proposalId',
            expected: 'valid proposal id',
            received: proposalId,
          }),
        };
      }
      if (read.value === null) {
        return {
          ok: false,
          failure: preconditionError('not-found', `.studio/ai-proposals/${proposalId}.json`),
        };
      }
      const proposal = read.value;
      if (proposal.status === 'applied') {
        return {
          ok: false,
          failure: preconditionError('invalid-state', `.studio/ai-proposals/${proposalId}.json`),
        };
      }
      const updated: ProposalRecord = {
        ...proposal,
        status: 'discarded',
        updatedAt: deps.now().toISOString(),
        items: proposal.items.map((item) => ({
          ...item,
          status: item.status === 'applied' ? 'applied' : 'discarded',
        })),
      };
      const saved = await writeProposal(root, updated);
      if (!saved.ok) {
        return {
          ok: false,
          failure: preconditionError('invalid-state', `.studio/ai-proposals/${proposalId}.json`),
        };
      }
      return { ok: true, value: { proposal: saved.value } };
    },
  );
  if (!locked.ok) {
    return { ok: false, failure: locked.failure };
  }
  return locked.value;
}
