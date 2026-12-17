import { mkdir, readFile, readdir, unlink } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import {
  BlockSlugSchema,
  CollectionSchema,
  PageV2Schema,
  ProjectV2Schema,
  RESERVED_ADDRESSES,
  SiteThemeSchema,
  checkAddressFormat,
  graphemeCount,
  type Binding,
  type BlockInputContract,
  type Collection,
  type DesignBlockInstance,
  type PageKind,
  type PageV2,
  type Params,
  type ProjectV2,
  type SiteTheme,
  type StyleFamilyReference,
} from '@psb/core-schema';
import {
  PROJECT_FILE_NAME,
  canonicalJson,
  collectionsFilePath,
  pagesDirPath,
  projectFilePath,
  readFrontMatter,
  readFrontMatterBody,
  readProjectDocument,
  writeFrontMatter,
  writeTextAtomic,
} from '@psb/project-io';
import { resolveLocale, type Locale } from '@psb/i18n';
import {
  SITE_TEMPLATE_RECIPES,
  assembleSiteTemplate,
  loadContentTolerant,
  validateBlockPageDraft,
  validateParamsValue,
  withWriteLock,
} from '@psb/skill-cli';

import {
  readProductionCatalog,
  type StudioCatalogBlock,
  type StudioCatalogFamily,
} from './catalog.js';
import {
  failureOf,
  ioFailure,
  preconditionFailure,
  schemaFailure,
  usageFailureOf,
} from './state.js';
import type { StudioFailure } from './types.js';

export type StyleSwapMode = 'theme-only' | 'remap-blocks' | 'rebuild-starter';

export interface StyleSwapDeps {
  readonly appVersion: string;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly onFilesWritten: (paths: readonly string[]) => void;
  readonly bumpRevision: () => void;
  readonly productionStyleFamilyRoots: readonly string[];
  readonly runtimeVendorRoots: readonly string[];
}

export type StyleSwapRequest =
  | { readonly mode: 'theme-only'; readonly theme: Record<string, unknown> }
  | {
      readonly mode: 'remap-blocks';
      readonly targetFamilyId: string;
      readonly theme?: Record<string, unknown>;
    }
  | { readonly mode: 'rebuild-starter'; readonly starterTemplateId: string };

export interface KeptBlockRecord {
  readonly pageId: string;
  readonly pageTitle: string;
  readonly blockId: string;
  readonly reason: string;
}

export type StyleSwapPayload =
  | {
      readonly snapshotId: string;
      readonly mode: 'theme-only';
      readonly fromFamilyId: string | null;
      readonly toFamilyId: string | null;
      readonly theme: SiteTheme;
    }
  | {
      readonly snapshotId: string;
      readonly mode: 'remap-blocks';
      readonly fromFamilyId: string | null;
      readonly toFamilyId: string;
      readonly updatedPageIds: readonly string[];
      readonly remappedCount: number;
      readonly keptCount: number;
      readonly keptBlocks: readonly KeptBlockRecord[];
    }
  | {
      readonly snapshotId: string;
      readonly mode: 'rebuild-starter';
      readonly fromFamilyId: string | null;
      readonly toFamilyId: string | null;
      readonly starterTemplateId: string;
      readonly createdPageIds: readonly string[];
      readonly archivedPageIds: readonly string[];
    };

export type StyleSwapSnapshotSummaryPayload =
  | { readonly available: false }
  | {
      readonly available: true;
      readonly snapshotId: string;
      readonly createdAt: string;
      readonly mode: StyleSwapMode;
      readonly fromFamilyId: string | null;
      readonly toFamilyId: string | null;
      readonly starterTemplateId: string | null;
    };

export interface StyleSwapRestorePayload {
  readonly restoredSnapshotId: string;
  readonly mode: StyleSwapMode;
  readonly restoredPageCount: number;
}

interface StoredStyleSwapSnapshot {
  readonly snapshotId: string;
  readonly createdAt: string;
  readonly mode: StyleSwapMode;
  readonly fromFamilyId: string | null;
  readonly toFamilyId: string | null;
  readonly starterTemplateId: string | null;
  readonly projectJson: string;
  readonly collectionsJson: string | null;
  readonly pages: Readonly<Record<string, string>>;
}

interface DiskChange {
  readonly path: string;
  readonly before: string | null;
  readonly next: string | null;
}

type SwapResult<T> = { readonly ok: true; readonly value: T } | StudioFailure;

const SNAPSHOT_DIR_NAME = '.studio';
const SNAPSHOT_FILE_NAME = 'last-style-swap.json';
const RESERVED_LOWER = new Set(RESERVED_ADDRESSES.map((word) => word.toLowerCase()));

const DEFAULT_HOME_TITLES: Readonly<Record<Locale, string>> = {
  'zh-CN': '首页',
  'zh-TW': '首頁',
  en: 'Home',
  ja: 'ホーム',
};

function toPosix(filePath: string): string {
  return sep === '/' ? filePath : filePath.split(sep).join('/');
}

function snapshotFilePath(root: string): string {
  return join(root, SNAPSHOT_DIR_NAME, SNAPSHOT_FILE_NAME);
}

function notFoundFailure(path: string): StudioFailure {
  return failureOf({
    errorKind: 'precondition',
    precondition: { reason: 'not-found', path },
  });
}

async function readOptionalText(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

interface ParsedPageFile {
  readonly fileName: string;
  readonly filePath: string;
  readonly relativePath: string;
  readonly rawText: string;
  readonly page: PageV2;
  readonly body: string;
}

async function readAllV2Pages(root: string): Promise<SwapResult<readonly ParsedPageFile[]>> {
  const dir = pagesDirPath(root);
  let names: string[];
  try {
    names = (await readdir(dir)).filter((name) => name.toLowerCase().endsWith('.md')).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ok: true, value: [] };
    }
    return ioFailure(error);
  }

  const out: ParsedPageFile[] = [];
  for (const fileName of names) {
    const filePath = join(dir, fileName);
    const relativePath = toPosix(relative(root, filePath));
    let rawText: string;
    try {
      rawText = await readFile(filePath, 'utf8');
    } catch (error) {
      return ioFailure(error);
    }
    const front = readFrontMatter(rawText);
    if (typeof front !== 'object' || front === null || Array.isArray(front)) {
      return schemaFailure(relativePath, {
        issues: [{ code: 'schema.invalid', path: ['frontmatter'] }],
      });
    }
    if (!('layout' in front)) {
      return preconditionFailure('invalid-state', relativePath);
    }
    const parsed = PageV2Schema.safeParse(front);
    if (!parsed.success) {
      return schemaFailure(relativePath, parsed.error);
    }
    out.push({
      fileName,
      filePath,
      relativePath,
      rawText,
      page: parsed.data,
      body: readFrontMatterBody(rawText),
    });
  }
  return { ok: true, value: out };
}

async function commitFileBatch(changes: readonly DiskChange[]): Promise<void> {
  const applied: DiskChange[] = [];
  try {
    for (const change of changes) {
      if (change.next === change.before) {
        continue;
      }
      if (change.next === null) {
        await unlink(change.path);
      } else {
        await writeTextAtomic(change.path, change.next);
      }
      applied.push(change);
    }
  } catch (error) {
    const rollbackErrors: unknown[] = [];
    for (const change of [...applied].reverse()) {
      try {
        if (change.before === null) {
          await unlink(change.path).catch((unlinkErr: unknown) => {
            if ((unlinkErr as NodeJS.ErrnoException).code !== 'ENOENT') {
              throw unlinkErr;
            }
          });
        } else {
          await writeTextAtomic(change.path, change.before);
        }
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    if (rollbackErrors.length > 0) {
      throw new AggregateError([error, ...rollbackErrors], 'style-swap write & rollback failed', {
        cause: error,
      });
    }
    throw error;
  }
}

function cleanThemePatch(
  rawTheme: Record<string, unknown>,
):
  | { readonly ok: true; readonly patch: SiteTheme }
  | { readonly ok: false; readonly failure: StudioFailure } {
  const cleaned = Object.fromEntries(
    Object.entries(rawTheme).filter(([, value]) => value !== undefined),
  );
  const parsed = SiteThemeSchema.safeParse(cleaned);
  if (!parsed.success) {
    return { ok: false, failure: schemaFailure(PROJECT_FILE_NAME, parsed.error) };
  }
  return { ok: true, patch: parsed.data };
}

async function buildSnapshot(
  root: string,
  meta: {
    readonly snapshotId: string;
    readonly createdAt: string;
    readonly mode: StyleSwapMode;
    readonly fromFamilyId: string | null;
    readonly toFamilyId: string | null;
    readonly starterTemplateId: string | null;
  },
  projectJson: string,
  collectionsJson: string | null,
  pages: readonly ParsedPageFile[],
): Promise<{ readonly text: string; readonly change: DiskChange }> {
  const pagesMap: Record<string, string> = {};
  for (const item of pages) {
    pagesMap[item.fileName] = item.rawText;
  }
  const snapshot: StoredStyleSwapSnapshot = {
    ...meta,
    projectJson,
    collectionsJson,
    pages: pagesMap,
  };
  const snapPath = snapshotFilePath(root);
  await mkdir(join(root, SNAPSHOT_DIR_NAME), { recursive: true });
  const before = await readOptionalText(snapPath);
  const next = JSON.stringify(snapshot, null, 2) + '\n';
  return {
    text: next,
    change: { path: snapPath, before, next },
  };
}

function majorCategoryOf(category: string | undefined): string {
  switch (category) {
    case 'hero':
    case 'opening':
      return 'opening';
    case 'gallery':
    case 'waterfall':
    case 'pure-photo':
      return 'gallery';
    case 'editorial-text':
    case 'editorial-utility':
    case 'editorial-layout':
    case 'titles':
      return 'editorial';
    default:
      return category ?? 'other';
  }
}

function isCompatibleBinding(contract: BlockInputContract, binding: Binding): boolean {
  if (contract.type === 'collection' || contract.type === 'works') {
    return binding.type === 'collection' || binding.type === 'works';
  }
  if (contract.type === 'context') {
    if (binding.type !== 'current-work') {
      return false;
    }
    const allowedFields = contract.fields;
    return allowedFields === undefined
      ? true
      : binding.fields.every((field) => allowedFields.includes(field));
  }
  if (contract.type === 'text') {
    if (binding.type === 'text') {
      return true;
    }
    if (binding.type === 'entity-field') {
      return contract.fields === undefined || contract.fields.includes(binding.field);
    }
    return false;
  }
  return contract.type === binding.type;
}

function isMeaningfulBinding(binding: Binding): boolean {
  switch (binding.type) {
    case 'works':
      return binding.workIds.length > 0;
    case 'collection':
      return true;
    case 'assets':
      return binding.assetIds.length > 0;
    case 'links':
      return binding.entries.length > 0;
    case 'text':
      return Object.values(binding.value).some((val) => val.trim().length > 0);
    case 'entity-field':
    case 'current-work':
      return true;
  }
}

const INPUT_NAME_SYNONYMS: readonly (readonly string[])[] = [
  ['title', 'heading'],
  ['subtitle', 'kicker', 'subheading'],
  ['body', 'statement', 'intro', 'preface', 'note', 'chronicle', 'details'],
  ['works', 'featured', 'previews', 'plates'],
  ['actions', 'cta', 'links', 'channels', 'chapters'],
  ['portrait', 'avatar', 'cover', 'hero', 'image'],
  ['qr', 'qrcodes'],
];

function semanticAffinity(sourceName: string, targetName: string): number {
  if (sourceName === targetName) return 10;
  for (const group of INPUT_NAME_SYNONYMS) {
    if (group.includes(sourceName) && group.includes(targetName)) {
      return 5;
    }
  }
  return 0;
}

interface CandidateMapping {
  readonly block: StudioCatalogBlock;
  readonly bindings: Record<string, Binding>;
  readonly params: Params;
  readonly score: number;
}

function sanitizeParamsForVariant(
  sourceParams: Params,
  paramsSchema: StudioCatalogBlock['manifest']['variants'][number]['paramsSchema'],
): Params {
  if (paramsSchema === undefined) {
    return {};
  }
  if (validateParamsValue(paramsSchema, sourceParams)) {
    return sourceParams;
  }
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(sourceParams)) {
    const trial = { ...kept, [key]: value };
    if (validateParamsValue(paramsSchema, trial)) {
      kept[key] = value;
    }
  }
  return validateParamsValue(paramsSchema, kept) ? (kept as Params) : {};
}

function evaluateRemapCandidate(
  candidate: StudioCatalogBlock,
  sourceBlock: DesignBlockInstance,
  sourceCategory: string | undefined,
  sourceLocale: string,
): CandidateMapping | null {
  const targetVariant = candidate.manifest.variants[0];
  if (targetVariant === undefined) {
    return null;
  }

  const targetInputs = candidate.manifest.inputs;
  const targetByName = new Map(targetInputs.map((input) => [input.name, input] as const));
  const usedTargetNames = new Set<string>();
  const mappedBindings: Record<string, Binding> = {};
  let exactNameMatches = 0;
  let totalMatched = 0;

  const unplacedSource: Array<readonly [string, Binding]> = [];

  // 1. 优先精确同名匹配
  for (const [sourceName, binding] of Object.entries(sourceBlock.bindings)) {
    const exactTarget = targetByName.get(sourceName);
    if (exactTarget !== undefined && isCompatibleBinding(exactTarget, binding)) {
      mappedBindings[sourceName] = binding;
      usedTargetNames.add(sourceName);
      exactNameMatches += 1;
      totalMatched += 1;
    } else {
      unplacedSource.push([sourceName, binding]);
    }
  }

  // 2. 跨名字兼容映射：先把有实质内容的用户绑定安放进目标块兼容槽位
  for (const [sourceName, binding] of unplacedSource) {
    const meaningful = isMeaningfulBinding(binding);
    const compatibleTargets = targetInputs
      .filter((input) => !usedTargetNames.has(input.name) && isCompatibleBinding(input, binding))
      .sort((a, b) => {
        const diff = semanticAffinity(sourceName, b.name) - semanticAffinity(sourceName, a.name);
        if (diff !== 0) return diff;
        if (a.required !== b.required) return a.required ? -1 : 1;
        return a.name.localeCompare(b.name, 'en');
      });

    const chosen = compatibleTargets[0];
    if (chosen !== undefined) {
      mappedBindings[chosen.name] = binding;
      usedTargetNames.add(chosen.name);
      totalMatched += 1;
    } else if (meaningful) {
      // 用户已绑定的非空内容在目标板块找不到兼容槽位 → 不选用该候选
      return null;
    }
  }

  // 3. 补全目标板块剩余 required 输入（仅允许空 text / links，不允许无中生有造 works/assets/collection/context）
  let syntheticRequired = 0;
  for (const targetInput of targetInputs) {
    if (!targetInput.required || usedTargetNames.has(targetInput.name)) {
      continue;
    }
    if (targetInput.type === 'text') {
      mappedBindings[targetInput.name] = {
        type: 'text',
        value: { [sourceLocale]: '' },
        ...(targetInput.richText === true ? { format: 'rich' as const } : {}),
      };
      usedTargetNames.add(targetInput.name);
      syntheticRequired += 1;
    } else if (targetInput.type === 'links') {
      mappedBindings[targetInput.name] = { type: 'links', entries: [] };
      usedTargetNames.add(targetInput.name);
      syntheticRequired += 1;
    } else {
      return null;
    }
  }

  const targetCategory = candidate.manifest.category;
  const categoryTier =
    sourceCategory !== undefined && targetCategory === sourceCategory
      ? 3000
      : sourceCategory !== undefined &&
          majorCategoryOf(sourceCategory) === majorCategoryOf(targetCategory)
        ? 2000
        : 1000;

  const score = categoryTier + exactNameMatches * 50 + totalMatched * 10 - syntheticRequired * 2;

  return {
    block: candidate,
    bindings: mappedBindings,
    params: sanitizeParamsForVariant(sourceBlock.params, targetVariant.paramsSchema),
    score,
  };
}

function findBestRemapCandidate(
  pageKind: PageKind,
  sourceBlock: DesignBlockInstance,
  sourceManifest: StudioCatalogBlock['manifest'] | undefined,
  targetFamily: StudioCatalogFamily,
  sourceLocale: string,
): CandidateMapping | null {
  let best: CandidateMapping | null = null;
  for (const candidate of targetFamily.blocks) {
    if (!candidate.manifest.pageKinds.includes(pageKind)) {
      continue;
    }
    const evaluated = evaluateRemapCandidate(
      candidate,
      sourceBlock,
      sourceManifest?.category,
      sourceLocale,
    );
    if (evaluated === null) {
      continue;
    }
    if (
      best === null ||
      evaluated.score > best.score ||
      (evaluated.score === best.score &&
        evaluated.block.blockId.localeCompare(best.block.blockId, 'en') < 0)
    ) {
      best = evaluated;
    }
  }
  return best;
}

function topologicalOrderPages(pages: readonly ParsedPageFile[]): readonly ParsedPageFile[] {
  const byId = new Map(pages.map((item) => [item.page.id, item] as const));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: ParsedPageFile[] = [];

  const visit = (item: ParsedPageFile): void => {
    if (visited.has(item.page.id) || visiting.has(item.page.id)) {
      return;
    }
    visiting.add(item.page.id);
    if (item.page.parentId !== null) {
      const parent = byId.get(item.page.parentId);
      if (parent !== undefined) {
        visit(parent);
      }
    }
    visiting.delete(item.page.id);
    visited.add(item.page.id);
    ordered.push(item);
  };

  for (const item of pages) {
    visit(item);
  }
  return ordered;
}

function buildSafeArchivedSlug(
  desiredSlug: string,
  parentSlug: string | undefined,
  usedSlugs: ReadonlySet<string>,
): string {
  const sanitizeSegment = (raw: string): string => {
    const cleaned = raw
      .toLowerCase()
      .replace(/[^a-z0-9-]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .replace(/-{2,}/gu, '-');
    return cleaned === '' ? 'page' : cleaned;
  };

  const prefix = parentSlug !== undefined ? `${parentSlug}/` : '';
  const leafRaw =
    parentSlug !== undefined && desiredSlug.startsWith(prefix)
      ? desiredSlug.slice(prefix.length)
      : (desiredSlug.split('/').at(-1) ?? desiredSlug);
  const leaf = sanitizeSegment(leafRaw);

  const fitWithSuffix = (suffix: string): string => {
    const maxLeafLen = Math.max(1, 60 - graphemeCount(prefix) - graphemeCount(suffix));
    let trimmedLeaf = leaf.slice(0, maxLeafLen).replace(/-+$/gu, '');
    if (trimmedLeaf === '') {
      trimmedLeaf = 'p';
    }
    return `${prefix}${trimmedLeaf}${suffix}`;
  };

  const isAcceptable = (candidate: string): boolean =>
    !usedSlugs.has(candidate) &&
    !RESERVED_LOWER.has(candidate.toLowerCase()) &&
    graphemeCount(candidate) <= 60 &&
    checkAddressFormat(candidate);

  if (isAcceptable(desiredSlug)) {
    return desiredSlug;
  }

  const firstArchive = fitWithSuffix('-archive');
  if (isAcceptable(firstArchive)) {
    return firstArchive;
  }

  for (let counter = 2; counter < 1000; counter += 1) {
    const candidate = fitWithSuffix(`-archive-${String(counter)}`);
    if (isAcceptable(candidate)) {
      return candidate;
    }
  }
  return fitWithSuffix(`-${String(Date.now()).slice(-6)}`);
}

/**
 * 执行三层渐进式换肤/换风格/换整站起手模板（`POST /api/site/style-swap`）。
 */
export async function executeStyleSwap(
  root: string | null,
  request: StyleSwapRequest,
  deps: StyleSwapDeps,
): Promise<SwapResult<StyleSwapPayload>> {
  if (root === null) {
    return preconditionFailure('not-a-project');
  }

  const outcome = await withWriteLock(
    root,
    { appVersion: deps.appVersion },
    { waitSeconds: 0, purpose: 'block-project' },
    async (): Promise<SwapResult<StyleSwapPayload>> => {
      let projectDoc: Awaited<ReturnType<typeof readProjectDocument>>;
      try {
        projectDoc = await readProjectDocument(root);
      } catch (error) {
        return ioFailure(error);
      }
      if (!projectDoc.ok || projectDoc.value.kind !== 'v2') {
        return preconditionFailure('invalid-state', PROJECT_FILE_NAME);
      }
      const currentProject = projectDoc.value.value;
      const projectRawText = projectDoc.value.rawText;
      const fromFamilyId = currentProject.site.styleFamily?.id ?? null;
      const snapshotId = deps.newId();
      const createdAt = deps.now().toISOString();

      if (request.mode === 'theme-only') {
        const cleaned = cleanThemePatch(request.theme);
        if (!cleaned.ok) {
          return cleaned.failure;
        }
        const pagesRes = await readAllV2Pages(root);
        if (!pagesRes.ok) {
          return pagesRes;
        }
        const collectionsRaw = await readOptionalText(collectionsFilePath(root)).catch(() => null);
        const mergedTheme: SiteTheme = {
          ...(currentProject.site.theme ?? {}),
          ...cleaned.patch,
        };
        const candidateProject = {
          ...currentProject,
          site: {
            ...currentProject.site,
            theme: mergedTheme,
          },
        };
        const parsedProject = ProjectV2Schema.safeParse(candidateProject);
        if (!parsedProject.success) {
          return schemaFailure(PROJECT_FILE_NAME, parsedProject.error);
        }

        try {
          const snapshot = await buildSnapshot(
            root,
            {
              snapshotId,
              createdAt,
              mode: 'theme-only',
              fromFamilyId,
              toFamilyId: fromFamilyId,
              starterTemplateId: null,
            },
            projectRawText,
            collectionsRaw,
            pagesRes.value,
          );
          await commitFileBatch([
            snapshot.change,
            {
              path: projectFilePath(root),
              before: projectRawText,
              next: canonicalJson(parsedProject.data),
            },
          ]);
        } catch (error) {
          return ioFailure(error);
        }

        deps.onFilesWritten([PROJECT_FILE_NAME]);
        deps.bumpRevision();
        return {
          ok: true,
          value: {
            snapshotId,
            mode: 'theme-only',
            fromFamilyId,
            toFamilyId: fromFamilyId,
            theme: parsedProject.data.site.theme ?? {},
          },
        };
      }

      if (request.mode === 'remap-blocks') {
        if (!BlockSlugSchema.safeParse(request.targetFamilyId).success) {
          return usageFailureOf('targetFamilyId', 'BlockSlug', request.targetFamilyId);
        }
        let themePatch: SiteTheme | undefined;
        if (request.theme !== undefined) {
          const cleaned = cleanThemePatch(request.theme);
          if (!cleaned.ok) {
            return cleaned.failure;
          }
          themePatch = cleaned.patch;
        }

        const catalog = await readProductionCatalog(deps.productionStyleFamilyRoots);
        if (!catalog.ok) {
          return catalog;
        }
        const targetFamily = catalog.value.families.find(
          (family) => family.id === request.targetFamilyId,
        );
        if (targetFamily === undefined) {
          return notFoundFailure(request.targetFamilyId);
        }
        const targetFamilyRef: StyleFamilyReference = {
          id: targetFamily.id,
          version: targetFamily.version,
          digest: targetFamily.digest,
        };

        const pagesRes = await readAllV2Pages(root);
        if (!pagesRes.ok) {
          return pagesRes;
        }
        const collectionsRaw = await readOptionalText(collectionsFilePath(root)).catch(() => null);

        const nextTheme =
          themePatch === undefined
            ? currentProject.site.theme
            : { ...(currentProject.site.theme ?? {}), ...themePatch };

        const parsedProject = ProjectV2Schema.safeParse({
          ...currentProject,
          site: {
            ...currentProject.site,
            styleFamily: targetFamilyRef,
            ...(nextTheme === undefined ? {} : { theme: nextTheme }),
          },
        });
        if (!parsedProject.success) {
          return schemaFailure(PROJECT_FILE_NAME, parsedProject.error);
        }

        const sourceBlockLookup = new Map<string, StudioCatalogBlock['manifest']>();
        for (const fam of catalog.value.families) {
          for (const block of fam.blocks) {
            sourceBlockLookup.set(`${fam.id}@${block.blockId}@${block.version}`, block.manifest);
          }
        }

        let remappedCount = 0;
        let keptCount = 0;
        const keptBlocks: KeptBlockRecord[] = [];
        const updatedPageIds: string[] = [];
        const pageChanges: DiskChange[] = [];

        for (const parsedPage of pagesRes.value) {
          let pageModified = false;
          const nextBlocks = parsedPage.page.layout.blocks.map((block) => {
            if (block.source !== 'design') {
              return block;
            }
            const effectiveSourceRef = block.family ?? currentProject.site.styleFamily;
            if (
              effectiveSourceRef !== null &&
              effectiveSourceRef.digest === targetFamilyRef.digest &&
              targetFamily.blocks.some(
                (candidate) =>
                  candidate.blockId === block.blockId &&
                  candidate.version === block.blockVersion &&
                  candidate.manifest.pageKinds.includes(parsedPage.page.kind),
              )
            ) {
              // 该块已在目标风格族中
              if (block.family?.digest !== targetFamilyRef.digest) {
                pageModified = true;
                return { ...block, family: targetFamilyRef };
              }
              return block;
            }

            const sourceManifest =
              effectiveSourceRef === null
                ? undefined
                : sourceBlockLookup.get(
                    `${effectiveSourceRef.id}@${block.blockId}@${block.blockVersion}`,
                  );

            const match = findBestRemapCandidate(
              parsedPage.page.kind,
              block,
              sourceManifest,
              targetFamily,
              currentProject.site.sourceLocale,
            );

            if (match !== null) {
              remappedCount += 1;
              pageModified = true;
              const remapped: DesignBlockInstance = {
                source: 'design',
                instanceId: block.instanceId,
                family: targetFamilyRef,
                blockId: match.block.blockId,
                blockVersion: match.block.version,
                variantId: match.block.manifest.variants[0]!.id,
                params: match.params,
                bindings: match.bindings,
                ...(block.surface === undefined ? {} : { surface: block.surface }),
                ...(block.clickAction === undefined ? {} : { clickAction: block.clickAction }),
                ...(block.blockLink === undefined ? {} : { blockLink: block.blockLink }),
              };
              return remapped;
            }

            // 目标风格族找不到兼容替代块：保留原块并显式固定 family 引用，绝不静默丢弃用户内容
            keptCount += 1;
            keptBlocks.push({
              pageId: parsedPage.page.id,
              pageTitle: parsedPage.page.title,
              blockId: block.blockId,
              reason: 'no-compatible-block',
            });
            if (effectiveSourceRef !== null && block.family === undefined) {
              pageModified = true;
              return { ...block, family: effectiveSourceRef };
            }
            return block;
          });

          if (pageModified) {
            const candidatePage = {
              ...parsedPage.page,
              layout: {
                ...parsedPage.page.layout,
                blocks: nextBlocks,
              },
            };
            const validatedPage = PageV2Schema.safeParse(candidatePage);
            if (!validatedPage.success) {
              return schemaFailure(parsedPage.relativePath, validatedPage.error);
            }
            const draftValidation = await validateBlockPageDraft(root, validatedPage.data, {
              toolVersion: deps.appVersion,
              productionStyleFamilyRoots: deps.productionStyleFamilyRoots,
              runtimeVendorRoots: deps.runtimeVendorRoots,
            });
            if (!draftValidation.ok) {
              return failureOf(draftValidation.failure);
            }
            updatedPageIds.push(parsedPage.page.id);
            pageChanges.push({
              path: parsedPage.filePath,
              before: parsedPage.rawText,
              next: writeFrontMatter(validatedPage.data, parsedPage.body),
            });
          }
        }

        try {
          const snapshot = await buildSnapshot(
            root,
            {
              snapshotId,
              createdAt,
              mode: 'remap-blocks',
              fromFamilyId,
              toFamilyId: targetFamily.id,
              starterTemplateId: null,
            },
            projectRawText,
            collectionsRaw,
            pagesRes.value,
          );
          await commitFileBatch([
            snapshot.change,
            ...pageChanges,
            {
              path: projectFilePath(root),
              before: projectRawText,
              next: canonicalJson(parsedProject.data),
            },
          ]);
        } catch (error) {
          return ioFailure(error);
        }

        const writtenPaths = [
          PROJECT_FILE_NAME,
          ...pageChanges.map((change) => toPosix(relative(root, change.path))),
        ];
        deps.onFilesWritten(writtenPaths);
        deps.bumpRevision();

        return {
          ok: true,
          value: {
            snapshotId,
            mode: 'remap-blocks',
            fromFamilyId,
            toFamilyId: targetFamily.id,
            updatedPageIds,
            remappedCount,
            keptCount,
            keptBlocks,
          },
        };
      }

      // mode === 'rebuild-starter'
      if (
        !BlockSlugSchema.safeParse(request.starterTemplateId).success ||
        !SITE_TEMPLATE_RECIPES.some((recipe) => recipe.id === request.starterTemplateId)
      ) {
        return usageFailureOf(
          'starterTemplateId',
          SITE_TEMPLATE_RECIPES.map((recipe) => recipe.id).join(' | '),
          request.starterTemplateId,
        );
      }

      const pagesRes = await readAllV2Pages(root);
      if (!pagesRes.ok) {
        return pagesRes;
      }
      const collectionsRaw = await readOptionalText(collectionsFilePath(root)).catch(() => null);
      const content = await loadContentTolerant(root, { skipPages: true }).catch(() => null);
      if (content === null) {
        return preconditionFailure('invalid-state', 'content');
      }

      const existingPages = pagesRes.value;
      const existingCollections = content.value.collections;
      const activeWorks = content.value.works.filter((work) => !work.withdrawn);
      const activeCollections = existingCollections.filter((collection) => !collection.withdrawn);

      const homeId = deps.newId();
      const baseAddresses: Record<string, Record<string, string>> = {};
      for (const loc of currentProject.site.locales) {
        baseAddresses[loc] = { [homeId]: 'index' };
      }

      const baseProject: ProjectV2 = {
        schemaVersion: 2,
        site: {
          ...currentProject.site,
          styleFamily: null,
        },
        settings: currentProject.settings,
        navigation: [],
        addresses: baseAddresses,
      };

      const titleLocale = resolveLocale(currentProject.site.sourceLocale, 'en');
      const intro: Record<string, string> = {};
      for (const loc of currentProject.site.locales) {
        intro[loc] = '';
      }
      const baseHome: PageV2 = {
        id: homeId,
        kind: 'home',
        parentId: null,
        title: DEFAULT_HOME_TITLES[titleLocale],
        intro,
        inNavigation: false,
        order: 0,
        withdrawn: false,
        layout: {
          mode: 'blocks',
          blocks: [],
          chrome: { navigation: 'neutral', footer: 'neutral' },
        },
      };

      const skeleton = await assembleSiteTemplate(
        request.starterTemplateId,
        baseProject,
        baseHome,
        deps.productionStyleFamilyRoots,
        deps.newId,
      );
      if (skeleton === null) {
        return preconditionFailure('invalid-state', request.starterTemplateId);
      }

      // 1. 保留现有用户合集（仅在用户原本 0 个合集时采用 starter 初始合集）；智能绑定现有合集与作品
      let adoptedCollections: readonly Collection[] | null = null;
      const collectionPool = [...activeCollections].sort((a, b) => {
        if (a.workIds.length > 0 !== b.workIds.length > 0) {
          return a.workIds.length > 0 ? -1 : 1;
        }
        return a.order - b.order;
      });
      const collectionRemap = new Map<string, string>();
      if (existingCollections.length > 0) {
        if (collectionPool.length > 0) {
          skeleton.collections.forEach((starterCol, idx) => {
            collectionRemap.set(starterCol.id, collectionPool[idx % collectionPool.length]!.id);
          });
        }
      } else if (skeleton.collections.length > 0) {
        adoptedCollections =
          activeWorks.length === 0
            ? skeleton.collections
            : skeleton.collections.map((col, idx) =>
                idx === 0
                  ? { ...col, workIds: activeWorks.map((work) => work.id) }
                  : {
                      ...col,
                      workIds:
                        activeWorks.length > 1 ? [activeWorks[idx % activeWorks.length]!.id] : [],
                    },
              );
      }

      const workIdsToSeed = activeWorks.slice(0, 8).map((work) => work.id);
      const createdPages: PageV2[] = skeleton.pages.map((starterPage) => {
        const updatedBlocks = starterPage.layout.blocks.map((block) => {
          if (block.source !== 'design') {
            return block;
          }
          const nextBindings: Record<string, Binding> = {};
          for (const [inputName, binding] of Object.entries(block.bindings)) {
            if (binding.type === 'collection') {
              const remappedId = collectionRemap.get(binding.collectionId);
              nextBindings[inputName] =
                remappedId !== undefined ? { ...binding, collectionId: remappedId } : binding;
            } else if (
              binding.type === 'works' &&
              binding.workIds.length === 0 &&
              workIdsToSeed.length > 0
            ) {
              nextBindings[inputName] = { ...binding, workIds: workIdsToSeed };
            } else {
              nextBindings[inputName] = binding;
            }
          }
          return { ...block, bindings: nextBindings };
        });
        return PageV2Schema.parse({
          ...starterPage,
          layout: {
            ...starterPage.layout,
            blocks: updatedBlocks,
          },
        });
      });

      // 2. 安全归档旧页面（withdrawn: true, inNavigation: false, home/detail-preset -> custom），并消解全部语言地址碰撞
      const existingPageIdSet = new Set(existingPages.map((item) => item.page.id));
      const archivedPages: Array<{
        readonly filePath: string;
        readonly before: string;
        readonly next: string;
        readonly id: string;
      }> = [];
      for (const oldItem of existingPages) {
        const archivedKind: PageKind =
          oldItem.page.kind === 'home' || oldItem.page.kind === 'detail-preset'
            ? 'custom'
            : oldItem.page.kind;
        const nextPage = PageV2Schema.parse({
          ...oldItem.page,
          kind: archivedKind,
          withdrawn: true,
          inNavigation: false,
        });
        archivedPages.push({
          id: nextPage.id,
          filePath: oldItem.filePath,
          before: oldItem.rawText,
          next: writeFrontMatter(nextPage, oldItem.body),
        });
      }

      const topoOldPages = topologicalOrderPages(existingPages);
      const nextAddresses: Record<string, Record<string, string>> = {};
      for (const locale of currentProject.site.locales) {
        const localeMap: Record<string, string> = {};
        const usedSlugs = new Set<string>();

        // 保留全部非页面实体（如作品）地址，优先填入新 starter 页面地址
        for (const [entityId, slug] of Object.entries(currentProject.addresses[locale] ?? {})) {
          if (!existingPageIdSet.has(entityId)) {
            localeMap[entityId] = slug;
            usedSlugs.add(slug);
          }
        }
        for (const [starterPageId, slug] of Object.entries(
          skeleton.project.addresses[locale] ?? {},
        )) {
          localeMap[starterPageId] = slug;
          usedSlugs.add(slug);
        }

        const renamedParents = new Map<
          string,
          { readonly oldSlug: string; readonly newSlug: string }
        >();
        for (const oldItem of topoOldPages) {
          const originalSlug = currentProject.addresses[locale]?.[oldItem.page.id];
          if (originalSlug === undefined) {
            continue;
          }
          let candidateInput = originalSlug;
          let parentSlug: string | undefined;
          if (oldItem.page.parentId !== null) {
            parentSlug = localeMap[oldItem.page.parentId];
            const parentRename = renamedParents.get(oldItem.page.parentId);
            if (
              parentRename !== undefined &&
              candidateInput.startsWith(`${parentRename.oldSlug}/`)
            ) {
              candidateInput = `${parentRename.newSlug}/${candidateInput.slice(parentRename.oldSlug.length + 1)}`;
            }
          }
          const resolvedSlug = buildSafeArchivedSlug(candidateInput, parentSlug, usedSlugs);
          localeMap[oldItem.page.id] = resolvedSlug;
          usedSlugs.add(resolvedSlug);
          if (resolvedSlug !== originalSlug) {
            renamedParents.set(oldItem.page.id, { oldSlug: originalSlug, newSlug: resolvedSlug });
          }
        }

        nextAddresses[locale] = localeMap;
      }

      const parsedProject = ProjectV2Schema.safeParse({
        ...skeleton.project,
        addresses: nextAddresses,
      });
      if (!parsedProject.success) {
        return schemaFailure(PROJECT_FILE_NAME, parsedProject.error);
      }

      if (adoptedCollections !== null) {
        const parsedCols = CollectionSchema.array().safeParse(adoptedCollections);
        if (!parsedCols.success) {
          return schemaFailure('content/collections.json', parsedCols.error);
        }
      }

      const pagesDir = pagesDirPath(root);
      const newPageChanges: DiskChange[] = createdPages.map((page) => ({
        path: join(pagesDir, `${page.id}.md`),
        before: null,
        next: writeFrontMatter(page, ''),
      }));
      const archivedChanges: DiskChange[] = archivedPages.map((item) => ({
        path: item.filePath,
        before: item.before,
        next: item.next,
      }));
      const extraChanges: DiskChange[] = [];
      if (adoptedCollections !== null) {
        extraChanges.push({
          path: collectionsFilePath(root),
          before: collectionsRaw,
          next: canonicalJson(adoptedCollections),
        });
      }

      try {
        const snapshot = await buildSnapshot(
          root,
          {
            snapshotId,
            createdAt,
            mode: 'rebuild-starter',
            fromFamilyId,
            toFamilyId: parsedProject.data.site.styleFamily?.id ?? null,
            starterTemplateId: request.starterTemplateId,
          },
          projectRawText,
          collectionsRaw,
          existingPages,
        );
        await commitFileBatch([
          snapshot.change,
          ...archivedChanges,
          ...newPageChanges,
          ...extraChanges,
          {
            path: projectFilePath(root),
            before: projectRawText,
            next: canonicalJson(parsedProject.data),
          },
        ]);
      } catch (error) {
        return ioFailure(error);
      }

      const writtenPaths = [
        PROJECT_FILE_NAME,
        ...archivedChanges.map((change) => toPosix(relative(root, change.path))),
        ...newPageChanges.map((change) => toPosix(relative(root, change.path))),
        ...extraChanges.map((change) => toPosix(relative(root, change.path))),
      ];
      deps.onFilesWritten(writtenPaths);
      deps.bumpRevision();

      return {
        ok: true,
        value: {
          snapshotId,
          mode: 'rebuild-starter',
          fromFamilyId,
          toFamilyId: parsedProject.data.site.styleFamily?.id ?? null,
          starterTemplateId: request.starterTemplateId,
          createdPageIds: createdPages.map((page) => page.id),
          archivedPageIds: archivedPages.map((item) => item.id),
        },
      };
    },
  );

  return outcome.ok ? outcome.value : failureOf(outcome.failure);
}

function parseSnapshotJson(raw: string): StoredStyleSwapSnapshot | null {
  try {
    const parsed = JSON.parse(raw) as Partial<StoredStyleSwapSnapshot>;
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof parsed.snapshotId !== 'string' ||
      typeof parsed.createdAt !== 'string' ||
      (parsed.mode !== 'theme-only' &&
        parsed.mode !== 'remap-blocks' &&
        parsed.mode !== 'rebuild-starter') ||
      typeof parsed.projectJson !== 'string' ||
      (parsed.collectionsJson !== null && typeof parsed.collectionsJson !== 'string') ||
      typeof parsed.pages !== 'object' ||
      parsed.pages === null ||
      Array.isArray(parsed.pages)
    ) {
      return null;
    }
    for (const [key, val] of Object.entries(parsed.pages)) {
      if (
        !key.endsWith('.md') ||
        key.includes('/') ||
        key.includes('\\') ||
        typeof val !== 'string'
      ) {
        return null;
      }
    }
    return {
      snapshotId: parsed.snapshotId,
      createdAt: parsed.createdAt,
      mode: parsed.mode,
      fromFamilyId: typeof parsed.fromFamilyId === 'string' ? parsed.fromFamilyId : null,
      toFamilyId: typeof parsed.toFamilyId === 'string' ? parsed.toFamilyId : null,
      starterTemplateId:
        typeof parsed.starterTemplateId === 'string' ? parsed.starterTemplateId : null,
      projectJson: parsed.projectJson,
      collectionsJson: parsed.collectionsJson,
      pages: parsed.pages,
    };
  } catch {
    return null;
  }
}

/**
 * 只读读取最近一次样式切换快照摘要（`GET /api/site/style-swap/snapshot`）。
 */
export async function readStyleSwapSnapshotSummary(
  root: string | null,
): Promise<SwapResult<StyleSwapSnapshotSummaryPayload>> {
  if (root === null) {
    return preconditionFailure('not-a-project');
  }
  const raw = await readOptionalText(snapshotFilePath(root)).catch(() => null);
  if (raw === null) {
    return { ok: true, value: { available: false } };
  }
  const parsed = parseSnapshotJson(raw);
  if (parsed === null) {
    return { ok: true, value: { available: false } };
  }
  return {
    ok: true,
    value: {
      available: true,
      snapshotId: parsed.snapshotId,
      createdAt: parsed.createdAt,
      mode: parsed.mode,
      fromFamilyId: parsed.fromFamilyId,
      toFamilyId: parsed.toFamilyId,
      starterTemplateId: parsed.starterTemplateId,
    },
  };
}

/**
 * 恢复至最近一次样式切换前状态（`POST /api/site/style-swap/restore`）。
 */
export async function restoreStyleSwapSnapshot(
  root: string | null,
  deps: Pick<StyleSwapDeps, 'appVersion' | 'onFilesWritten' | 'bumpRevision'>,
): Promise<SwapResult<StyleSwapRestorePayload>> {
  if (root === null) {
    return preconditionFailure('not-a-project');
  }

  const outcome = await withWriteLock(
    root,
    { appVersion: deps.appVersion },
    { waitSeconds: 0, purpose: 'block-project' },
    async (): Promise<SwapResult<StyleSwapRestorePayload>> => {
      let projectDoc: Awaited<ReturnType<typeof readProjectDocument>>;
      try {
        projectDoc = await readProjectDocument(root);
      } catch (error) {
        return ioFailure(error);
      }
      if (!projectDoc.ok || projectDoc.value.kind !== 'v2') {
        return preconditionFailure('invalid-state', PROJECT_FILE_NAME);
      }

      const snapPath = snapshotFilePath(root);
      const snapRel = `${SNAPSHOT_DIR_NAME}/${SNAPSHOT_FILE_NAME}`;
      let snapRaw: string | null;
      try {
        snapRaw = await readOptionalText(snapPath);
      } catch (error) {
        return ioFailure(error);
      }
      if (snapRaw === null) {
        return notFoundFailure(snapRel);
      }
      const snapshot = parseSnapshotJson(snapRaw);
      if (snapshot === null) {
        return preconditionFailure('invalid-state', snapRel);
      }

      const pagesDir = pagesDirPath(root);
      let currentPageFiles: string[];
      try {
        currentPageFiles = (await readdir(pagesDir))
          .filter((name) => name.toLowerCase().endsWith('.md'))
          .sort();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          currentPageFiles = [];
        } else {
          return ioFailure(error);
        }
      }

      const changes: DiskChange[] = [];
      const writtenRelPaths: string[] = [PROJECT_FILE_NAME];

      // 1. 删除快照之后新建的页面文件
      for (const currentName of currentPageFiles) {
        if (!Object.prototype.hasOwnProperty.call(snapshot.pages, currentName)) {
          const fullPath = join(pagesDir, currentName);
          const beforeText = await readOptionalText(fullPath);
          changes.push({ path: fullPath, before: beforeText, next: null });
          writtenRelPaths.push(toPosix(relative(root, fullPath)));
        }
      }

      // 2. 逐字节恢复快照保存的所有页面文件
      for (const [fileName, savedText] of Object.entries(snapshot.pages)) {
        const fullPath = join(pagesDir, fileName);
        const beforeText = await readOptionalText(fullPath);
        changes.push({ path: fullPath, before: beforeText, next: savedText });
        writtenRelPaths.push(toPosix(relative(root, fullPath)));
      }

      // 3. 恢复或清理 collections.json
      const colPath = collectionsFilePath(root);
      const currentCols = await readOptionalText(colPath);
      if (snapshot.collectionsJson !== null) {
        changes.push({ path: colPath, before: currentCols, next: snapshot.collectionsJson });
        writtenRelPaths.push('content/collections.json');
      } else if (currentCols !== null) {
        changes.push({ path: colPath, before: currentCols, next: null });
        writtenRelPaths.push('content/collections.json');
      }

      // 4. 逐字节恢复 project.json，并移除快照文件
      changes.push({
        path: projectFilePath(root),
        before: projectDoc.value.rawText,
        next: snapshot.projectJson,
      });
      changes.push({
        path: snapPath,
        before: snapRaw,
        next: null,
      });

      try {
        await commitFileBatch(changes);
      } catch (error) {
        return ioFailure(error);
      }

      deps.onFilesWritten(writtenRelPaths);
      deps.bumpRevision();

      return {
        ok: true,
        value: {
          restoredSnapshotId: snapshot.snapshotId,
          mode: snapshot.mode,
          restoredPageCount: Object.keys(snapshot.pages).length,
        },
      };
    },
  );

  return outcome.ok ? outcome.value : failureOf(outcome.failure);
}
