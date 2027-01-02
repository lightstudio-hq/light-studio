/**
 * `psb mcp` 照片素材、导入补扫、联系表筛选与看片定级工具集（Track 1E）。
 */

import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { basename, extname, join, relative, resolve, sep } from 'node:path';

import { LIMITS } from '@psb/checks';
import {
  AssetSchema,
  effectiveAssetDimensions,
  normalizeFocalPoint,
  type Asset,
  type AssetFocalPoint,
  type AssetPickFlag,
  type AssetRating,
  type AssetRotation,
  type ParamItem,
  type Project,
  type ProjectV2,
  type Work,
} from '@psb/core-schema';
import {
  computeExpectedVariantHeight,
  createWorkerPool,
  extractAmbientColors,
  extractImageExif,
  generateContactSheet,
  hasActiveProtection,
  inspectVariant,
  pickPublicWebpVariant,
  planVariants,
  protectionParamsDigest,
  publicVariantFileName,
  readDirectoryDigest,
  readImageMeta,
  renderVariants,
  sha256File,
  type ContactSheetEntry,
  type ImageMeta,
} from '@psb/media';
import {
  ID_PATTERN,
  assetsIndexFilePath,
  canonicalJson,
  isPathWithinRoot,
  originalsDirPath,
  publicDirPath,
  readAiPolicy,
  reconcileReimportedAssetTrash,
  renameWithRetry,
  resolveSafeOriginalPath,
  rmWithRetry,
  unlinkWithRetry,
  writeAssetsIndex,
  writeTextAtomic,
} from '@psb/project-io';

import {
  commitChanges,
  createDiskRollbackTracker,
  ioFailureOf,
} from '../../commands/content-shared.js';
import {
  renderSingleAssetPublicVariants,
  resolveProjectAssetProtection,
} from '../../commands/media-protection.js';
import { loadBlockContent } from '../../project.js';
import {
  checkExpectedRevision,
  classifyWriteIntent,
  shouldStageProposal,
  stageProposal,
  validateProposalOverlay,
} from '../../proposal-engine.js';
import {
  assertNoServerRootOverride,
  effectiveDeps,
  errorResult,
  isRecord,
  isServerMode,
  okResult,
  pageAddressesOf,
  readSiteSnapshot,
  redactHostPath,
  richOkResult,
  runWithV2WriteLock,
  stripAssetGps,
  targetRootOf,
  type McpRuntimeContext,
  type McpToolCallResult,
  type McpToolEntry,
} from './shared.js';

function redactServerValue(value: unknown, ctx: McpRuntimeContext): unknown {
  if (!isServerMode(ctx) || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return redactHostPath(value, ctx);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactServerValue(item, ctx));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactServerValue(v, ctx);
    }
    return out;
  }
  return value;
}

function redactToolResult(result: McpToolCallResult, ctx: McpRuntimeContext): McpToolCallResult {
  if (!isServerMode(ctx)) {
    return result;
  }
  return {
    ...result,
    content: result.content.map((item) =>
      item.type === 'text' ? { ...item, text: redactHostPath(item.text, ctx) } : item,
    ),
    ...(result.structuredContent === undefined
      ? {}
      : { structuredContent: redactServerValue(result.structuredContent, ctx) }),
  };
}

const IMPORTABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.tiff',
  '.tif',
  '.heic',
  '.heif',
  '.dng',
  '.cr2',
  '.cr3',
  '.nef',
  '.arw',
  '.raf',
  '.orf',
  '.rw2',
]);

const FORMAT_MIME: Readonly<Record<ImageMeta['format'], Asset['mime']>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  tiff: 'image/tiff',
  heic: 'image/heic',
  dng: 'image/x-adobe-dng',
  cr2: 'image/x-canon-cr2',
  cr3: 'image/x-canon-cr3',
  nef: 'image/x-nikon-nef',
  arw: 'image/x-sony-arw',
  raf: 'image/x-fuji-raf',
  orf: 'image/x-olympus-orf',
  rw2: 'image/x-panasonic-rw2',
};

const FORMAT_EXTENSION: Readonly<Record<ImageMeta['format'], string>> = {
  jpeg: '.jpg',
  png: '.png',
  webp: '.webp',
  tiff: '.tif',
  heic: '.heic',
  dng: '.dng',
  cr2: '.cr2',
  cr3: '.cr3',
  nef: '.nef',
  arw: '.arw',
  raf: '.raf',
  orf: '.orf',
  rw2: '.rw2',
};

function buildUsageMap(
  works: readonly {
    readonly id: string;
    readonly kind: string;
    readonly assetId?: string | undefined;
    readonly members?: readonly string[] | undefined;
    readonly coverAssetId?: string | null | undefined;
    readonly sceneNotes?: Readonly<Record<string, string>> | undefined;
    readonly sceneNotesLocalized?:
      | Readonly<Record<string, Readonly<Record<string, string | undefined>> | undefined>>
      | undefined;
  }[],
): Map<string, { singleWorkId: string | null; seriesWorkIds: string[] }> {
  const usageMap = new Map<string, { singleWorkId: string | null; seriesWorkIds: string[] }>();
  for (const work of works) {
    if (work.kind === 'single' && typeof work.assetId === 'string') {
      const current = usageMap.get(work.assetId) ?? { singleWorkId: null, seriesWorkIds: [] };
      if (current.singleWorkId === null) {
        current.singleWorkId = work.id;
      }
      usageMap.set(work.assetId, current);
    } else if (work.kind === 'series' || work.members !== undefined) {
      const referencedAssetIds = new Set<string>(work.members ?? []);
      if (typeof work.coverAssetId === 'string') {
        referencedAssetIds.add(work.coverAssetId);
      }
      if (work.sceneNotes !== undefined) {
        for (const assetId of Object.keys(work.sceneNotes)) {
          referencedAssetIds.add(assetId);
        }
      }
      if (work.sceneNotesLocalized !== undefined) {
        for (const assetId of Object.keys(work.sceneNotesLocalized)) {
          referencedAssetIds.add(assetId);
        }
      }
      for (const assetId of referencedAssetIds) {
        const current = usageMap.get(assetId) ?? { singleWorkId: null, seriesWorkIds: [] };
        if (!current.seriesWorkIds.includes(work.id)) {
          current.seriesWorkIds.push(work.id);
        }
        usageMap.set(assetId, current);
      }
    }
  }
  return usageMap;
}

async function handleListAssetsAndWorks(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const rootGuard = assertNoServerRootOverride(ctx, args);
  if (rootGuard !== null) {
    return rootGuard;
  }
  const root = targetRootOf(ctx, args);
  const snap = await readSiteSnapshot(root);
  if (!snap.ok) {
    return errorResult('无法读取站点素材与作品', redactServerValue(snap.failure, ctx));
  }

  const kindFilter = typeof args['kind'] === 'string' ? args['kind'] : 'all';
  const orientationFilter = typeof args['orientation'] === 'string' ? args['orientation'] : 'all';
  const limit =
    typeof args['limit'] === 'number' && Number.isInteger(args['limit'])
      ? Math.min(Math.max(1, args['limit']), 500)
      : 200;
  const offset =
    typeof args['offset'] === 'number' && Number.isInteger(args['offset']) && args['offset'] >= 0
      ? args['offset']
      : 0;

  const usageMap = buildUsageMap(snap.works);

  const filteredAssets = snap.assets
    .map((asset) => {
      const clean = stripAssetGps(asset);
      const usage = usageMap.get(asset.id) ?? { singleWorkId: null, seriesWorkIds: [] };
      return {
        ...clean,
        usage,
      };
    })
    .filter((asset) => {
      if (orientationFilter !== 'all' && asset['orientation'] !== orientationFilter) {
        return false;
      }
      if (kindFilter === 'unassigned') {
        const u = asset.usage;
        return u.singleWorkId === null && u.seriesWorkIds.length === 0;
      }
      return true;
    });
  const assetItems = filteredAssets.slice(offset, offset + limit);

  const workCollections = new Map<string, string[]>();
  for (const col of snap.collections) {
    for (const workId of col.workIds) {
      const list = workCollections.get(workId) ?? [];
      list.push(col.id);
      workCollections.set(workId, list);
    }
  }

  const filteredWorks = snap.works.filter((work) => {
    if (kindFilter === 'single' || kindFilter === 'series') {
      return work.kind === kindFilter;
    }
    return kindFilter !== 'unassigned';
  });
  const workItems = filteredWorks.slice(offset, offset + limit).map((work) => ({
    id: work.id,
    kind: work.kind,
    title: work.title,
    ...(work.titleLocalized === undefined ? {} : { titleLocalized: work.titleLocalized }),
    text: work.text,
    customFields: work.customFields,
    addresses: pageAddressesOf(snap.project.addresses, work.id),
    withdrawn: work.withdrawn,
    createdAt: work.createdAt,
    collectionIds: workCollections.get(work.id) ?? [],
    ...(work.kind === 'single'
      ? { assetId: work.assetId }
      : {
          members: work.members,
          memberCount: work.members.length,
          coverAssetId: work.coverAssetId,
          sceneNotes: work.sceneNotes,
          ...(work.sceneNotesLocalized === undefined
            ? {}
            : { sceneNotesLocalized: work.sceneNotesLocalized }),
        }),
  }));

  const assetsTruncated = offset + assetItems.length < filteredAssets.length;
  const worksTruncated = offset + workItems.length < filteredWorks.length;

  return okResult({
    root: isServerMode(ctx) ? '.' : root,
    totalAssets: snap.assets.length,
    totalWorks: snap.works.length,
    filteredAssets: filteredAssets.length,
    filteredWorks: filteredWorks.length,
    offset,
    limit,
    truncated: assetsTruncated || worksTruncated,
    assetsTruncated,
    worksTruncated,
    assets: assetItems,
    works: workItems,
  });
}

async function handleQueryLibrary(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const rootGuard = assertNoServerRootOverride(ctx, args);
  if (rootGuard !== null) {
    return rootGuard;
  }
  const root = targetRootOf(ctx, args);
  const snap = await readSiteSnapshot(root);
  if (!snap.ok) {
    return errorResult('无法读取站点照片素材库', redactServerValue(snap.failure, ctx));
  }

  const kindFilter = typeof args['kind'] === 'string' ? args['kind'] : 'all';
  const orientationFilter = typeof args['orientation'] === 'string' ? args['orientation'] : 'all';
  const pickFlagFilter = typeof args['pickFlag'] === 'string' ? args['pickFlag'] : 'all';
  const minRating =
    typeof args['minRating'] === 'number' && Number.isFinite(args['minRating'])
      ? args['minRating']
      : undefined;
  const maxRating =
    typeof args['maxRating'] === 'number' && Number.isFinite(args['maxRating'])
      ? args['maxRating']
      : undefined;
  const cameraFilter =
    typeof args['camera'] === 'string' && args['camera'].trim().length > 0
      ? args['camera'].trim().toLowerCase()
      : undefined;
  const lensFilter =
    typeof args['lens'] === 'string' && args['lens'].trim().length > 0
      ? args['lens'].trim().toLowerCase()
      : undefined;
  const minWidth =
    typeof args['minWidth'] === 'number' && Number.isFinite(args['minWidth'])
      ? args['minWidth']
      : undefined;
  const capturedAfter =
    typeof args['capturedAfter'] === 'string' && args['capturedAfter'].trim().length > 0
      ? Date.parse(args['capturedAfter'])
      : undefined;
  const capturedBefore =
    typeof args['capturedBefore'] === 'string' && args['capturedBefore'].trim().length > 0
      ? Date.parse(args['capturedBefore'])
      : undefined;
  const assetIdSet = Array.isArray(args['assetIds'])
    ? new Set(args['assetIds'].filter((item): item is string => typeof item === 'string'))
    : undefined;

  const page =
    typeof args['page'] === 'number' && Number.isInteger(args['page']) && args['page'] >= 1
      ? args['page']
      : 1;
  const pageSize =
    typeof args['pageSize'] === 'number' && Number.isInteger(args['pageSize'])
      ? Math.min(16, Math.max(1, args['pageSize']))
      : 12;
  const includeContactSheet = args['includeContactSheet'] !== false;

  const usageMap = buildUsageMap(snap.works);

  const matched = snap.assets.filter((asset) => {
    if (assetIdSet !== undefined && !assetIdSet.has(asset.id)) {
      return false;
    }
    const clean = stripAssetGps(asset);
    const usage = usageMap.get(asset.id) ?? { singleWorkId: null, seriesWorkIds: [] };
    if (kindFilter === 'unassigned') {
      if (usage.singleWorkId !== null || usage.seriesWorkIds.length > 0) {
        return false;
      }
    } else if (kindFilter === 'single' && usage.singleWorkId === null) {
      return false;
    } else if (kindFilter === 'series' && usage.seriesWorkIds.length === 0) {
      return false;
    }
    if (orientationFilter !== 'all' && clean['orientation'] !== orientationFilter) {
      return false;
    }
    const rating = asset.rating ?? 0;
    if (minRating !== undefined && rating < minRating) {
      return false;
    }
    if (maxRating !== undefined && rating > maxRating) {
      return false;
    }
    const pickFlag = asset.pickFlag ?? 'unflagged';
    if (pickFlagFilter !== 'all' && pickFlag !== pickFlagFilter) {
      return false;
    }
    if (cameraFilter !== undefined) {
      const cam = asset.exif?.camera?.toLowerCase() ?? '';
      if (!cam.includes(cameraFilter)) {
        return false;
      }
    }
    if (lensFilter !== undefined) {
      const lens = asset.exif?.lens?.toLowerCase() ?? '';
      if (!lens.includes(lensFilter)) {
        return false;
      }
    }
    if (minWidth !== undefined) {
      const eff = effectiveAssetDimensions({
        width: asset.width,
        height: asset.height,
        rotation: asset.rotation,
      });
      if (eff.width < minWidth) {
        return false;
      }
    }
    if (
      (capturedAfter !== undefined && !Number.isNaN(capturedAfter)) ||
      (capturedBefore !== undefined && !Number.isNaN(capturedBefore))
    ) {
      const capStr = asset.exif?.capturedAt ?? null;
      if (capStr === null) {
        return false;
      }
      const capMs = Date.parse(capStr);
      if (Number.isNaN(capMs)) {
        return false;
      }
      if (capturedAfter !== undefined && !Number.isNaN(capturedAfter) && capMs < capturedAfter) {
        return false;
      }
      if (capturedBefore !== undefined && !Number.isNaN(capturedBefore) && capMs > capturedBefore) {
        return false;
      }
    }
    return true;
  });

  const totalMatched = matched.length;
  const totalPages = Math.max(1, Math.ceil(totalMatched / pageSize));
  const offset = (page - 1) * pageSize;
  const pagedAssets = matched.slice(offset, offset + pageSize);

  const assetItems = pagedAssets.map((asset) => {
    const clean = stripAssetGps(asset);
    const usage = usageMap.get(asset.id) ?? { singleWorkId: null, seriesWorkIds: [] };
    return {
      ...clean,
      rating: asset.rating ?? 0,
      pickFlag: asset.pickFlag ?? 'unflagged',
      rotation: asset.rotation ?? 0,
      focalPoint: asset.focalPoint ?? { x: 0.5, y: 0.5 },
      ...(asset.ambientColors === undefined ? {} : { ambientColors: asset.ambientColors }),
      usage,
    };
  });

  const publicDir = publicDirPath(root);
  const sheetEntries: ContactSheetEntry[] = [];
  const missingPublicWebpAssetIds: string[] = [];

  if (includeContactSheet && pagedAssets.length > 0) {
    for (const asset of pagedAssets) {
      const webpPath = await pickPublicWebpVariant(publicDir, asset.sha256, 480);
      if (webpPath === null) {
        missingPublicWebpAssetIds.push(asset.id);
        continue;
      }
      const eff = effectiveAssetDimensions({
        width: asset.width,
        height: asset.height,
        rotation: asset.rotation,
      });
      const aspect =
        eff.width === eff.height ? 'square' : eff.width > eff.height ? 'landscape' : 'portrait';
      sheetEntries.push({
        assetId: asset.id,
        sha256: asset.sha256,
        webpPath,
        aspect,
      });
    }
  }

  if (includeContactSheet && sheetEntries.length > 0) {
    const sheet = await generateContactSheet({
      publicDir,
      entries: sheetEntries,
      maxFrames: pageSize,
    });
    const payload = {
      root: isServerMode(ctx) ? '.' : root,
      totalAssets: snap.assets.length,
      totalMatched,
      page,
      pageSize,
      totalPages,
      assets: assetItems,
      contactSheet: {
        width: sheet.width,
        height: sheet.height,
        frameCount: sheet.cells.length,
        cells: sheet.cells,
        missingPublicWebpAssetIds,
      },
      ...(missingPublicWebpAssetIds.length > 0
        ? {
            contactSheetHint:
              `已为 ${String(sheet.cells.length)} 张照片合成联系表，另有 ${String(missingPublicWebpAssetIds.length)} 张缺少 assets/public/ 公开派生图。` +
              '可调用 psb_import_and_rescan(ensurePublicVariants: true) 为缺失素材只读生成公开派生图（不修改原片、不提交进 Git）。',
          }
        : {}),
    };
    return richOkResult(
      [
        { type: 'text', text: JSON.stringify(payload, null, 2) },
        { type: 'image', data: sheet.webpBase64, mimeType: 'image/webp' },
      ],
      payload,
    );
  }

  return okResult({
    root: isServerMode(ctx) ? '.' : root,
    totalAssets: snap.assets.length,
    totalMatched,
    page,
    pageSize,
    totalPages,
    assets: assetItems,
    contactSheet: null,
    missingPublicWebpAssetIds,
    ...(includeContactSheet && missingPublicWebpAssetIds.length > 0
      ? {
          contactSheetHint:
            `当前页有 ${String(missingPublicWebpAssetIds.length)} 张照片缺少 assets/public/ 公开缩略图（例如通过命令行 init --assets 导入后尚未生成公开派生图），因此无法合成联系表拼图。` +
            '可先调用 psb_import_and_rescan(ensurePublicVariants: true) 为缺失素材只读生成公开派生图（不修改原片、不提交进 Git），再重新调用 psb_query_library(includeContactSheet: true)。',
        }
      : {}),
  });
}

interface CuratePatchItem {
  readonly assetId: string;
  readonly rating?: AssetRating;
  readonly pickFlag?: AssetPickFlag;
  readonly rotation?: AssetRotation;
  readonly focalPoint?: AssetFocalPoint;
  readonly title?: string;
  readonly locationName?: Readonly<Record<string, string>>;
  readonly text?: Readonly<Record<string, string>>;
}

function parseCuratePatchFields(
  source: Record<string, unknown>,
):
  | { readonly ok: true; readonly patch: Omit<CuratePatchItem, 'assetId'> }
  | { readonly ok: false; readonly message: string } {
  let rating: AssetRating | undefined;
  if (source['rating'] !== undefined) {
    const r = source['rating'];
    if (typeof r !== 'number' || !Number.isInteger(r) || r < 0 || r > 5) {
      return { ok: false, message: 'rating 必须是 0–5 的整数' };
    }
    rating = r as AssetRating;
  }

  let pickFlag: AssetPickFlag | undefined;
  if (source['pickFlag'] !== undefined) {
    const p = source['pickFlag'];
    if (p !== 'unflagged' && p !== 'picked' && p !== 'rejected') {
      return { ok: false, message: 'pickFlag 必须是 unflagged | picked | rejected' };
    }
    pickFlag = p;
  }

  let rotation: AssetRotation | undefined;
  if (source['rotation'] !== undefined) {
    const rot = source['rotation'];
    if (rot !== 0 && rot !== 90 && rot !== 180 && rot !== 270) {
      return { ok: false, message: 'rotation 必须是 0 | 90 | 180 | 270' };
    }
    rotation = rot;
  }

  let focalPoint: AssetFocalPoint | undefined;
  if (source['focalPoint'] !== undefined) {
    if (!isRecord(source['focalPoint'])) {
      return { ok: false, message: 'focalPoint 必须是 { x, y } 对象' };
    }
    const x = source['focalPoint']['x'];
    const y = source['focalPoint']['y'];
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    ) {
      return { ok: false, message: 'focalPoint.x 与 focalPoint.y 必须是有限数值' };
    }
    focalPoint = normalizeFocalPoint({ x, y });
  }

  const title = typeof source['title'] === 'string' ? source['title'].slice(0, 200) : undefined;

  let locationName: Record<string, string> | undefined;
  if (source['locationName'] !== undefined) {
    if (
      !isRecord(source['locationName']) ||
      !Object.values(source['locationName']).every((v) => typeof v === 'string')
    ) {
      return { ok: false, message: 'locationName 必须是字符串映射' };
    }
    locationName = source['locationName'] as Record<string, string>;
  }

  let text: Record<string, string> | undefined;
  if (source['text'] !== undefined) {
    if (
      !isRecord(source['text']) ||
      !Object.values(source['text']).every((v) => typeof v === 'string')
    ) {
      return { ok: false, message: 'text 必须是字符串映射' };
    }
    text = source['text'] as Record<string, string>;
  }

  if (
    rating === undefined &&
    pickFlag === undefined &&
    rotation === undefined &&
    focalPoint === undefined &&
    title === undefined &&
    locationName === undefined &&
    text === undefined
  ) {
    return {
      ok: false,
      message:
        '至少需要提供 rating / pickFlag / rotation / focalPoint / title / locationName / text 之一',
    };
  }

  return {
    ok: true,
    patch: {
      ...(rating === undefined ? {} : { rating }),
      ...(pickFlag === undefined ? {} : { pickFlag }),
      ...(rotation === undefined ? {} : { rotation }),
      ...(focalPoint === undefined ? {} : { focalPoint }),
      ...(title === undefined ? {} : { title }),
      ...(locationName === undefined ? {} : { locationName }),
      ...(text === undefined ? {} : { text }),
    },
  };
}

function mergeLocalizedMap(
  existing: Readonly<Record<string, string | undefined>> | undefined,
  patch: Readonly<Record<string, string>>,
  dropEmpty: boolean,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (existing !== undefined) {
    for (const [locale, val] of Object.entries(existing)) {
      if (typeof val === 'string') {
        out[locale] = val;
      }
    }
  }
  for (const [locale, raw] of Object.entries(patch)) {
    const trimmed = raw.trim();
    if (dropEmpty && trimmed === '') {
      delete out[locale];
    } else {
      out[locale] = dropEmpty ? trimmed : raw;
    }
  }
  return out;
}

async function handleCurateMedia(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const rootGuard = assertNoServerRootOverride(ctx, args);
  if (rootGuard !== null) {
    return rootGuard;
  }
  const root = targetRootOf(ctx, args);
  const noCommit = args['noCommit'] === true;
  const dryRun = args['dryRun'] === true;
  const expectedRevision =
    typeof args['expectedRevision'] === 'string' ? args['expectedRevision'] : undefined;

  const patches: CuratePatchItem[] = [];
  if (Array.isArray(args['updates']) && args['updates'].length > 0) {
    for (const rawItem of args['updates']) {
      if (!isRecord(rawItem) || typeof rawItem['assetId'] !== 'string') {
        return errorResult('updates 每项必须是包含 assetId 的对象');
      }
      if (!ID_PATTERN.test(rawItem['assetId'])) {
        return errorResult(`无效的 assetId：${rawItem['assetId']}`);
      }
      const parsed = parseCuratePatchFields(rawItem);
      if (!parsed.ok) {
        return errorResult(parsed.message);
      }
      patches.push({ assetId: rawItem['assetId'], ...parsed.patch });
    }
  } else if (Array.isArray(args['assetIds']) && args['assetIds'].length > 0) {
    const parsed = parseCuratePatchFields(args);
    if (!parsed.ok) {
      return errorResult(parsed.message);
    }
    for (const rawId of args['assetIds']) {
      if (typeof rawId !== 'string' || !ID_PATTERN.test(rawId)) {
        return errorResult(`assetIds 包含无效 ULID：${String(rawId)}`);
      }
      patches.push({ assetId: rawId, ...parsed.patch });
    }
  } else {
    return errorResult('请传入 assetIds 数组或 updates 数组');
  }

  const deps = effectiveDeps(ctx.deps);
  const preRev = await checkExpectedRevision(root, expectedRevision);
  if (!preRev.ok) {
    return redactToolResult(errorResult('内容修订指纹冲突或项目不可读', preRev.failure), ctx);
  }
  const policyRes = await readAiPolicy(root, deps.now);
  const safetyTier = policyRes.ok ? policyRes.value.safetyTier : 'tiered';
  const intentSize = classifyWriteIntent('curate-media', patches.length);
  const shouldStage = shouldStageProposal(safetyTier, intentSize);

  if (dryRun || shouldStage) {
    const proposalItem = {
      id: `curate-${deps.newId()}`,
      title: `调整 ${String(patches.length)} 张照片信息`,
      operation: 'curate-media' as const,
      targetKind: 'asset' as const,
      targetId: patches[0]!.assetId,
      targetPath: 'content/assets.json',
      risk: patches.length >= 5 ? ('medium' as const) : ('low' as const),
      patch: { updates: patches },
      selectedByDefault: true,
    };
    if (dryRun) {
      const validated = await validateProposalOverlay(root, [proposalItem], deps);
      if (!validated.ok) {
        return redactToolResult(errorResult('试运行校验未通过', validated.failure), ctx);
      }
      return redactToolResult(
        okResult({
          dryRun: true,
          staged: false,
          wouldStage: shouldStage,
          safetyTier,
          intentSize,
          revision: preRev.currentRevision,
          overlay: validated.overlay,
          updatedCount: patches.length,
        }),
        ctx,
      );
    }
    const staged = await stageProposal(
      root,
      {
        title: `批量选片与构图调整 ${String(patches.length)} 张`,
        summary: `调整 ${String(patches.length)} 张照片的元数据`,
        items: [proposalItem],
        safetyTier,
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
      },
      deps,
    );
    if (!staged.ok) {
      return redactToolResult(errorResult('暂存提案未通过校验', staged.failure), ctx);
    }
    return redactToolResult(
      okResult({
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
      }),
      ctx,
    );
  }

  return redactToolResult(
    await runWithV2WriteLock(ctx, root, async (lockedDeps) => {
      const insidePolicyRes = await readAiPolicy(root, lockedDeps.now);
      const insideTier = insidePolicyRes.ok ? insidePolicyRes.value.safetyTier : 'tiered';
      if (shouldStageProposal(insideTier, intentSize)) {
        return {
          ok: false,
          failure: {
            errorKind: 'precondition',
            precondition: {
              reason: 'human-approval-required',
              path: '.studio/ai-policy.json',
              safetyTier: insideTier,
            },
          },
        };
      }
      const innerRev = await checkExpectedRevision(root, expectedRevision);
      if (!innerRev.ok) {
        return { ok: false, failure: innerRev.failure };
      }
      const loaded = await loadBlockContent(root, { includePages: false });
      if (!loaded.ok) {
        return { ok: false, failure: loaded.failure };
      }
      const nextAssets = [...loaded.value.assets];
      const indexById = new Map(nextAssets.map((asset, index) => [asset.id, index]));

      for (const patch of patches) {
        if (!indexById.has(patch.assetId)) {
          return {
            ok: false,
            failure: { reason: 'asset-not-found', assetId: patch.assetId },
          };
        }
      }

      const updatedIds: string[] = [];
      const rotatedIds = new Set<string>();

      for (const patch of patches) {
        const idx = indexById.get(patch.assetId)!;
        const current = nextAssets[idx]!;
        const prevRotation = current.rotation ?? 0;

        const candidateRecord: Record<string, unknown> = {
          ...current,
          ...(patch.rating === undefined ? {} : { rating: patch.rating }),
          ...(patch.pickFlag === undefined ? {} : { pickFlag: patch.pickFlag }),
          ...(patch.rotation === undefined ? {} : { rotation: patch.rotation }),
          ...(patch.focalPoint === undefined ? {} : { focalPoint: patch.focalPoint }),
          ...(patch.title === undefined ? {} : { title: patch.title }),
          ...(patch.text === undefined
            ? {}
            : { text: mergeLocalizedMap(current.text, patch.text, false) }),
        };

        if (patch.locationName !== undefined) {
          const mergedLoc = mergeLocalizedMap(current.locationName, patch.locationName, true);
          if (Object.keys(mergedLoc).length === 0) {
            delete candidateRecord['locationName'];
          } else {
            candidateRecord['locationName'] = mergedLoc;
          }
        }

        const validated = AssetSchema.safeParse(candidateRecord);
        if (!validated.success) {
          return { ok: false, failure: validated.error.issues };
        }

        if (canonicalJson(validated.data) !== canonicalJson(current)) {
          nextAssets[idx] = validated.data;
          if (!updatedIds.includes(validated.data.id)) {
            updatedIds.push(validated.data.id);
          }
          if ((validated.data.rotation ?? 0) !== prevRotation) {
            rotatedIds.add(validated.data.id);
          }
        }
      }

      const rollbackTracker = createDiskRollbackTracker();
      const variantFailures: Array<{ readonly assetId: string; readonly reason: string }> = [];
      if (updatedIds.length > 0) {
        // 旋转发生变化时同步重算双色氛围采样再落盘（P2-04）。
        for (const id of rotatedIds) {
          const idx = indexById.get(id)!;
          const asset = nextAssets[idx]!;
          const resolvedOriginal = await resolveSafeOriginalPath(root, asset.originalPath);
          if (!resolvedOriginal.ok) {
            continue;
          }
          const sampled = await extractAmbientColors(resolvedOriginal.realPath, {
            rotation: asset.rotation ?? 0,
          }).catch(() => undefined);
          if (sampled !== undefined) {
            nextAssets[idx] = { ...asset, ambientColors: sampled };
          }
        }
        try {
          await rollbackTracker.captureFile(assetsIndexFilePath(root));
          await writeAssetsIndex(root, nextAssets);
        } catch (error) {
          await rollbackTracker.rollback();
          return { ok: false, failure: ioFailureOf(error) };
        }
        for (const id of rotatedIds) {
          const asset = nextAssets[indexById.get(id)!]!;
          const variantDir = join(publicDirPath(root), asset.sha256);
          const existingNames = await readdir(variantDir).catch(() => [] as string[]);
          for (const name of existingNames) {
            await rollbackTracker.captureFile(join(variantDir, name)).catch(() => undefined);
          }
          try {
            await renderSingleAssetPublicVariants(
              root,
              loaded.value.project,
              asset,
              nextAssets,
              loaded.value.works,
            );
          } catch (error) {
            variantFailures.push({
              assetId: id,
              reason: error instanceof Error ? error.message : String(error),
            });
          }
          const afterNames = await readdir(variantDir).catch(() => [] as string[]);
          const beforeSet = new Set(existingNames);
          for (const name of afterNames) {
            if (!beforeSet.has(name)) {
              rollbackTracker.addUndo(async () => {
                await unlinkWithRetry(join(variantDir, name));
              });
            }
          }
        }
      }

      const committed = await commitChanges({
        root,
        command: 'content',
        summary: `curate ${updatedIds.length} assets`,
        details: { updatedCount: updatedIds.length },
        paths: ['content/assets.json'],
        noCommit,
      });
      if (!committed.ok) {
        await rollbackTracker.rollback();
        return { ok: false, failure: committed.failure };
      }

      return {
        ok: true,
        value: {
          updatedCount: updatedIds.length,
          updatedIds,
          assets: updatedIds.map((id) => {
            const asset = nextAssets[indexById.get(id)!]!;
            return {
              ...stripAssetGps(asset),
              rating: asset.rating ?? 0,
              pickFlag: asset.pickFlag ?? 'unflagged',
              rotation: asset.rotation ?? 0,
              focalPoint: asset.focalPoint ?? { x: 0.5, y: 0.5 },
              ...(asset.ambientColors === undefined ? {} : { ambientColors: asset.ambientColors }),
            };
          }),
          ...(variantFailures.length === 0 ? {} : { variantFailures }),
          ...(committed.commitId === null ? {} : { commit: committed.commitId }),
        },
      };
    }),
    ctx,
  );
}

const TITLE_GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function titleFromFileName(filePath: string): string {
  const base = basename(filePath, extname(filePath)).trim();
  const graphemes: string[] = [];
  for (const segment of TITLE_GRAPHEME_SEGMENTER.segment(base)) {
    if (graphemes.length >= LIMITS.titleMaxGraphemes) {
      break;
    }
    graphemes.push(segment.segment);
  }
  return graphemes.join('');
}

function toPosixPath(value: string): string {
  return sep === '/' ? value : value.split(sep).join('/');
}

async function copyNewOriginalWriteProtected(
  originalsDir: string,
  sha256: string,
  extension: string,
  sourcePath: string,
): Promise<
  | { readonly ok: true; readonly path: string; readonly bytes: number; readonly created: boolean }
  | { readonly ok: false; readonly reason: string }
> {
  await mkdir(originalsDir, { recursive: true });
  const targetPath = join(originalsDir, `${sha256}${extension}`);
  try {
    const existingStat = await lstat(targetPath);
    // 严格保护既有 assets/originals/ 原片：绝不覆盖，拒绝符号链接，并校验指纹一致性。
    if (existingStat.isSymbolicLink() || !existingStat.isFile()) {
      return { ok: false, reason: 'existing-original-not-file' };
    }
    const actualSha = await sha256File(targetPath);
    if (actualSha !== sha256) {
      return { ok: false, reason: 'existing-original-sha-mismatch' };
    }
    return { ok: true, path: targetPath, bytes: existingStat.size, created: false };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  // 使用 PID + 随机后缀的唯一临时路径，避免并发争抢 `.${sha256}.importing`（V-19）。
  const tempPath = join(
    originalsDir,
    `.${sha256}.${String(process.pid)}.${randomBytes(4).toString('hex')}.importing`,
  );
  try {
    await copyFile(sourcePath, tempPath);
    const copiedSha = await sha256File(tempPath);
    if (copiedSha !== sha256) {
      await unlinkWithRetry(tempPath).catch(() => undefined);
      return { ok: false, reason: 'source-changed-during-copy' };
    }
    await renameWithRetry(tempPath, targetPath);
    const landed = await stat(targetPath);
    return { ok: true, path: targetPath, bytes: landed.size, created: true };
  } catch (error) {
    await unlinkWithRetry(tempPath).catch(() => undefined);
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** 校验去重命中的既有素材原片在盘面上存在、非符号链接、大小与 SHA-256 完整匹配（P2-01）。 */
async function verifyIndexedOriginalForDedup(
  root: string,
  asset: Asset,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
  const resolved = await resolveSafeOriginalPath(root, asset.originalPath);
  if (!resolved.ok) {
    return {
      ok: false,
      reason:
        resolved.reason === 'missing'
          ? 'existing-original-missing'
          : `existing-original-${resolved.reason}`,
    };
  }
  try {
    const info = await stat(resolved.realPath);
    if (!info.isFile() || info.size !== asset.bytes) {
      return { ok: false, reason: 'existing-original-size-mismatch' };
    }
    const actualSha = await sha256File(resolved.realPath);
    if (actualSha !== asset.sha256) {
      return { ok: false, reason: 'existing-original-sha-mismatch' };
    }
    return { ok: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ok: false, reason: 'existing-original-missing' };
    }
    return {
      ok: false,
      reason: error instanceof Error ? error.message : 'existing-original-unreadable',
    };
  }
}

interface EnsurePublicVariantsSummary {
  readonly checked: number;
  readonly generated: number;
  readonly skippedExisting: number;
  readonly skippedMissingOriginal: number;
  readonly failed: number;
  readonly generatedAssetIds: readonly string[];
  readonly failedAssetIds: readonly string[];
}

async function hasAllFreshPublicVariants(
  root: string,
  project: Project | ProjectV2,
  asset: Asset,
  allAssets: readonly Asset[],
  works: readonly Work[],
): Promise<boolean> {
  const outDir = join(publicDirPath(root), asset.sha256);
  const rotation = asset.rotation ?? 0;
  const protection = await resolveProjectAssetProtection(root, project, asset, allAssets, works);
  const needsSidecar = rotation !== 0 || hasActiveProtection(protection);
  const actualDigest = await readDirectoryDigest(outDir);
  if (needsSidecar) {
    const expectedDigest = protectionParamsDigest(protection, rotation);
    if (actualDigest !== expectedDigest) {
      return false;
    }
  } else if (actualDigest !== null) {
    return false;
  }

  const effective = effectiveAssetDimensions({
    width: asset.width,
    height: asset.height,
    rotation,
  });
  const plan = planVariants({
    absPath: asset.originalPath,
    format: 'jpeg',
    width: effective.width,
    height: effective.height,
    storageWidth: effective.width,
    storageHeight: effective.height,
    orientation: 1,
    hasAlpha: false,
    space: undefined,
    hasExif: asset.exif !== null,
    bytes: asset.bytes,
  });
  const expectedDigest = needsSidecar ? protectionParamsDigest(protection, rotation) : undefined;
  for (const width of plan.widths) {
    const expectedHeight = computeExpectedVariantHeight(
      width,
      effective.width,
      effective.height,
      protection,
    );
    for (const format of plan.formats) {
      const filePath = join(outDir, publicVariantFileName(width, format));
      const freshness = await inspectVariant(filePath, {
        width,
        format,
        sourceWidth: asset.width,
        sourceHeight: asset.height,
        rotation,
        expectedHeight,
        ...(expectedDigest === undefined ? {} : { expectedDigest, actualDigest }),
      });
      if (!freshness.fresh) {
        return false;
      }
    }
  }
  return true;
}

async function ensureMissingPublicVariants(
  root: string,
  project: Project | ProjectV2,
  assets: readonly Asset[],
  works: readonly Work[],
): Promise<EnsurePublicVariantsSummary> {
  const pool = createWorkerPool();
  let checked = 0;
  let generated = 0;
  let skippedExisting = 0;
  let skippedMissingOriginal = 0;
  let failed = 0;
  const generatedAssetIds: string[] = [];
  const failedAssetIds: string[] = [];

  for (const asset of assets) {
    if (!asset.mime.startsWith('image/')) {
      continue;
    }
    checked += 1;
    try {
      // 检查全部规划宽度档位与双格式（WebP + AVIF）及保护摘要，确保旧版仅 480px WebP 资产可完整升级（V-18）。
      if (await hasAllFreshPublicVariants(root, project, asset, assets, works)) {
        skippedExisting += 1;
        continue;
      }
      const rendered = await renderSingleAssetPublicVariants(
        root,
        project,
        asset,
        assets,
        works,
        pool,
      );
      if (rendered.skipped) {
        skippedMissingOriginal += 1;
      } else if (rendered.cached) {
        skippedExisting += 1;
      } else {
        generated += 1;
        generatedAssetIds.push(asset.id);
      }
    } catch {
      failed += 1;
      failedAssetIds.push(asset.id);
    }
  }

  return {
    checked,
    generated,
    skippedExisting,
    skippedMissingOriginal,
    failed,
    generatedAssetIds,
    failedAssetIds,
  };
}

interface PrecomputedRescanEntry {
  readonly sha256: string;
  readonly originalPath: string;
  readonly exif: Asset['exif'];
  readonly params: Asset['params'];
}

async function handleImportAndRescan(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const rootGuard = assertNoServerRootOverride(ctx, args);
  if (rootGuard !== null) {
    return rootGuard;
  }
  if (isServerMode(ctx)) {
    const hasDirectory =
      args['directory'] !== undefined &&
      args['directory'] !== null &&
      (typeof args['directory'] !== 'string' || args['directory'].trim().length > 0);
    const hasFiles = args['files'] !== undefined && args['files'] !== null;
    if (hasDirectory || hasFiles) {
      return errorResult('服务端模式禁止指定服务器本地导入目录，请通过工作台分片上传');
    }
  }
  const root = targetRootOf(ctx, args);
  const directory =
    typeof args['directory'] === 'string' && args['directory'].trim().length > 0
      ? resolve(ctx.deps.cwd, args['directory'].trim())
      : undefined;
  const rescanExif = args['rescanExif'] === true;
  const ensurePublicVariants = args['ensurePublicVariants'] === true;
  const noCommit = args['noCommit'] === true;
  const explicitFiles = Array.isArray(args['files'])
    ? args['files'].filter((item): item is string => typeof item === 'string')
    : undefined;

  if (explicitFiles !== undefined && directory === undefined) {
    return errorResult('传入 files 时必须同时指定 directory 导入目录');
  }
  if (directory === undefined && !rescanExif && !ensurePublicVariants) {
    return errorResult(
      '请传入 directory 导入目录，或设置 rescanExif: true 补扫相机 EXIF，或设置 ensurePublicVariants: true 补齐公开派生图',
    );
  }

  const deps = effectiveDeps(ctx.deps);
  const policyRes = await readAiPolicy(root, deps.now);
  const safetyTier = policyRes.ok ? policyRes.value.safetyTier : 'tiered';

  if ((directory !== undefined || explicitFiles !== undefined) && safetyTier === 'staging') {
    return redactToolResult(
      errorResult(
        '全部暂存档位下禁止 AI 直接写入素材原片目录，请在工作台手动导入或由人类调整安全档位',
        {
          errorKind: 'precondition',
          precondition: {
            reason: 'human-approval-required',
            path: '.studio/ai-policy.json',
            safetyTier,
          },
        },
      ),
      ctx,
    );
  }

  // `auto` 档位不会触发提案暂存，直接进入写锁路径避免双次 `loadBlockContent` 与双次 EXIF 扫描（V-16 / P2-01）。
  let precomputedRescan: Map<string, PrecomputedRescanEntry> | undefined;
  if (directory === undefined && rescanExif && safetyTier !== 'auto') {
    const loaded = await loadBlockContent(root, { includePages: false });
    if (!loaded.ok) {
      return redactToolResult(errorResult('无法读取站点素材目录', loaded.failure), ctx);
    }
    let scanned = 0;
    const rescannedUpdates: Array<{
      readonly assetId: string;
      readonly exif: Asset['exif'];
      readonly params: Asset['params'];
    }> = [];
    precomputedRescan = new Map();
    for (const asset of loaded.value.assets) {
      if (asset.exif !== null && asset.exif.readOk) {
        continue;
      }
      scanned += 1;
      const resolvedOriginal = await resolveSafeOriginalPath(root, asset.originalPath);
      if (!resolvedOriginal.ok) {
        continue;
      }
      const extracted = await extractImageExif(resolvedOriginal.realPath);
      const manualParams = asset.params.filter((p) => p.source === 'manual');
      const manualKeys = new Set(manualParams.map((p) => p.key));
      const nextExifParams: ParamItem[] = extracted.params
        .filter((p) => !manualKeys.has(p.key))
        .map((p) => ({ ...p }));
      const nextExif = { ...extracted.exif, location: null };
      const nextParams = [...nextExifParams, ...manualParams];
      const parsed = AssetSchema.safeParse({
        ...asset,
        exif: nextExif,
        params: nextParams,
      });
      if (!parsed.success) {
        continue;
      }
      precomputedRescan.set(asset.id, {
        sha256: asset.sha256,
        originalPath: asset.originalPath,
        exif: parsed.data.exif,
        params: parsed.data.params,
      });
      if (canonicalJson(parsed.data) !== canonicalJson(asset)) {
        rescannedUpdates.push({
          assetId: asset.id,
          exif: parsed.data.exif,
          params: parsed.data.params,
        });
      }
    }
    if (rescannedUpdates.length === 0 && !ensurePublicVariants) {
      return redactToolResult(
        okResult({
          root: isServerMode(ctx) ? '.' : root,
          imported: [],
          skipped: [],
          rescanned: {
            scanned,
            updated: 0,
            updatedIds: [],
          },
          totalAssets: loaded.value.assets.length,
        }),
        ctx,
      );
    }
    if (rescannedUpdates.length > 0) {
      const intentSize = classifyWriteIntent('curate-media', rescannedUpdates.length);
      if (shouldStageProposal(safetyTier, intentSize)) {
        const staged = await stageProposal(
          root,
          {
            title: `补扫 ${String(rescannedUpdates.length)} 张照片相机参数`,
            summary: `EXIF 补扫结果（已剥离 GPS）`,
            items: [
              {
                id: `rescan-${deps.newId()}`,
                title: `补扫 ${String(rescannedUpdates.length)} 张照片 EXIF`,
                operation: 'curate-media',
                targetKind: 'asset',
                targetId: rescannedUpdates[0]!.assetId,
                targetPath: 'content/assets.json',
                risk: rescannedUpdates.length >= 5 ? 'medium' : 'low',
                patch: { updates: rescannedUpdates },
                selectedByDefault: true,
              },
            ],
            safetyTier,
          },
          deps,
        );
        if (!staged.ok) {
          return redactToolResult(errorResult('暂存补扫提案未通过校验', staged.failure), ctx);
        }
        // 不丢弃同时请求的 `ensurePublicVariants: true`：派生图属只读可重建缓存，可在暂存后安全补齐（P2-01）。
        let publicVariants: EnsurePublicVariantsSummary | undefined;
        if (ensurePublicVariants) {
          const variantRes = await runWithV2WriteLock(ctx, root, async () => {
            const latest = await loadBlockContent(root, { includePages: false });
            if (!latest.ok) {
              return { ok: false as const, failure: latest.failure };
            }
            const summary = await ensureMissingPublicVariants(
              root,
              latest.value.project,
              latest.value.assets,
              latest.value.works,
            );
            publicVariants = summary;
            return { ok: true as const, value: summary };
          });
          if (variantRes.isError) {
            return redactToolResult(variantRes, ctx);
          }
        }
        return redactToolResult(
          okResult({
            staged: true,
            safetyTier,
            intentSize,
            proposalId: staged.value.proposal.id,
            proposal: staged.value.proposal,
            overlay: staged.value.overlay,
            revision: staged.value.revision,
            rescanned: {
              scanned,
              updated: rescannedUpdates.length,
              updatedIds: rescannedUpdates.map((item) => item.assetId),
            },
            ...(publicVariants === undefined ? {} : { publicVariants }),
            event: {
              type: 'proposal.created',
              proposalId: staged.value.proposal.id,
              title: staged.value.proposal.title,
              itemCount: staged.value.proposal.items.length,
            },
          }),
          ctx,
        );
      }
    }
  }

  return redactToolResult(
    await runWithV2WriteLock(ctx, root, async (deps) => {
      const loaded = await loadBlockContent(root, { includePages: false });
      if (!loaded.ok) {
        return { ok: false, failure: loaded.failure };
      }

      const nextAssets: Asset[] = [...loaded.value.assets];
      const assetsBySha = new Map<string, Asset[]>();
      for (const asset of nextAssets) {
        const list = assetsBySha.get(asset.sha256);
        if (list === undefined) {
          assetsBySha.set(asset.sha256, [asset]);
        } else {
          list.push(asset);
        }
      }
      const imported: Array<{
        readonly assetId: string;
        readonly sha256: string;
        readonly originalPath: string;
      }> = [];
      const skipped: Array<{
        readonly path: string;
        readonly reason: string;
        readonly detail?: string;
      }> = [];
      const renderFailures: Array<{ readonly path: string; readonly reason: string }> = [];
      const batchCreatedOriginals: string[] = [];
      const batchCreatedPublicDirs: string[] = [];

      const rollbackBatchFiles = async (): Promise<void> => {
        for (const originalPath of batchCreatedOriginals) {
          await unlinkWithRetry(originalPath).catch(() => undefined);
        }
        for (const publicDirPathEntry of batchCreatedPublicDirs) {
          await rmWithRetry(publicDirPathEntry, { recursive: true, force: true }).catch(
            () => undefined,
          );
        }
      };

      if (directory !== undefined) {
        let candidatePaths: string[];
        if (explicitFiles !== undefined) {
          let realDirectory: string;
          try {
            realDirectory = await realpath(directory);
          } catch (error) {
            return { ok: false, failure: ioFailureOf(error) };
          }
          candidatePaths = [];
          for (const entry of explicitFiles) {
            const candidate = resolve(directory, entry);
            if (!isPathWithinRoot(directory, candidate)) {
              skipped.push({ path: entry, reason: 'outside-directory' });
              continue;
            }
            let realCandidate: string;
            try {
              realCandidate = await realpath(candidate);
            } catch {
              skipped.push({ path: entry, reason: 'missing' });
              continue;
            }
            if (!isPathWithinRoot(realDirectory, realCandidate)) {
              skipped.push({ path: entry, reason: 'outside-directory' });
              continue;
            }
            candidatePaths.push(realCandidate);
          }
        } else {
          let entries;
          try {
            entries = await readdir(directory, { withFileTypes: true });
          } catch (error) {
            return { ok: false, failure: ioFailureOf(error) };
          }
          candidatePaths = entries
            .filter(
              (entry) =>
                entry.isFile() && IMPORTABLE_EXTENSIONS.has(extname(entry.name).toLowerCase()),
            )
            .map((entry) => join(directory, entry.name))
            .sort();
        }

        // 先只读探测、校验已有原片完整性并完成去重，再按净新增数量判定安全策略（P2-01）。
        interface PreparedImportCandidate {
          readonly absSource: string;
          readonly meta: ImageMeta;
          readonly mime: Asset['mime'];
          readonly ext: string;
          readonly sha256: string;
        }
        const newCandidates: PreparedImportCandidate[] = [];
        const seenBatchSha = new Set<string>();

        for (const absSource of candidatePaths) {
          const info = await stat(absSource).catch(() => null);
          if (info === null || !info.isFile()) {
            skipped.push({ path: absSource, reason: 'missing' });
            continue;
          }
          const meta = await readImageMeta(absSource).catch(() => null);
          if (meta === null) {
            skipped.push({ path: absSource, reason: 'unsupported' });
            continue;
          }
          const mime = FORMAT_MIME[meta.format];
          const ext = FORMAT_EXTENSION[meta.format];
          if (mime === undefined || ext === undefined) {
            skipped.push({ path: absSource, reason: 'unsupported' });
            continue;
          }

          const sha256 = await sha256File(absSource);
          const existingGroup = assetsBySha.get(sha256);
          if (existingGroup !== undefined && existingGroup.length > 0) {
            // 重复命中前必须校验索引指向的磁盘原片仍然存在且字节完整（P2-01）。
            const verified = await verifyIndexedOriginalForDedup(root, existingGroup[0]!);
            if (!verified.ok) {
              skipped.push({ path: absSource, reason: verified.reason });
            } else {
              skipped.push({ path: absSource, reason: 'duplicate' });
            }
            continue;
          }
          if (seenBatchSha.has(sha256)) {
            skipped.push({ path: absSource, reason: 'duplicate' });
            continue;
          }
          seenBatchSha.add(sha256);
          newCandidates.push({ absSource, meta, mime, ext, sha256 });
        }

        if (newCandidates.length > 0) {
          const insidePolicyRes = await readAiPolicy(root, deps.now);
          const insideTier = insidePolicyRes.ok ? insidePolicyRes.value.safetyTier : 'tiered';
          const importIntentSize = classifyWriteIntent('import-media', newCandidates.length);
          if (insideTier === 'staging' || shouldStageProposal(insideTier, importIntentSize)) {
            return {
              ok: false,
              failure: {
                errorKind: 'precondition',
                precondition: {
                  reason: 'human-approval-required',
                  path: '.studio/ai-policy.json',
                  safetyTier: insideTier,
                  candidateCount: newCandidates.length,
                },
              },
            };
          }
        }

        const originalsDir = originalsDirPath(root);
        const publicDir = publicDirPath(root);
        const pool = createWorkerPool();

        for (const candidate of newCandidates) {
          const { absSource, meta, mime, ext, sha256 } = candidate;
          const copied = await copyNewOriginalWriteProtected(originalsDir, sha256, ext, absSource);
          if (!copied.ok) {
            skipped.push({ path: absSource, reason: copied.reason });
            continue;
          }

          // 严格剔除 GPS（extractImageExif 禁用 gps 并强制 location: null）
          const extracted = await extractImageExif(copied.path);
          const sanitizedExif = { ...extracted.exif, location: null };
          const ambientColors = await extractAmbientColors(copied.path).catch(() => undefined);

          const candidateAsset: Asset = {
            id: deps.newId(),
            sha256,
            bytes: copied.bytes,
            mime,
            width: meta.width,
            height: meta.height,
            originalPath: toPosixPath(relative(root, copied.path)),
            importedAt: deps.now().toISOString(),
            title: titleFromFileName(absSource),
            text: {},
            exif: sanitizedExif,
            params: [...extracted.params],
            ...(ambientColors === undefined ? {} : { ambientColors }),
          };

          const parsed = AssetSchema.safeParse(candidateAsset);
          if (!parsed.success) {
            // schema 校验失败时立即回收刚拷贝的原片，绝不遗留孤儿文件（P2-01）。
            if (copied.created) {
              await unlinkWithRetry(copied.path).catch(() => undefined);
            }
            skipped.push({ path: absSource, reason: 'schema-invalid' });
            continue;
          }

          // 生成全档位 WebP + AVIF 派生图（不再只生成单张 480px WebP，且绝不静默吞错，V-18）。
          const variantOutDir = join(publicDir, sha256);
          const publicDirExisted = existsSync(variantOutDir);
          try {
            const plan = planVariants(meta);
            const protection = await resolveProjectAssetProtection(
              root,
              loaded.value.project,
              parsed.data,
              nextAssets,
              loaded.value.works,
            );
            await renderVariants(
              {
                absPath: copied.path,
                sha256,
                outDir: variantOutDir,
                naming: 'public',
                ...(protection === undefined ? {} : { protection }),
              },
              plan,
              pool,
            );
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            if (copied.created) {
              await unlinkWithRetry(copied.path).catch(() => undefined);
            }
            if (!publicDirExisted) {
              await rmWithRetry(variantOutDir, { recursive: true, force: true }).catch(
                () => undefined,
              );
            }
            skipped.push({ path: absSource, reason: 'variant-render-failed', detail: reason });
            renderFailures.push({ path: absSource, reason });
            continue;
          }

          if (copied.created) {
            batchCreatedOriginals.push(copied.path);
          }
          if (!publicDirExisted) {
            batchCreatedPublicDirs.push(variantOutDir);
          }
          nextAssets.push(parsed.data);
          assetsBySha.set(sha256, [parsed.data]);
          imported.push({
            assetId: parsed.data.id,
            sha256,
            originalPath: parsed.data.originalPath,
          });
        }
      }

      let scanned = 0;
      const rescannedIds: string[] = [];

      if (rescanExif) {
        for (let i = 0; i < nextAssets.length; i += 1) {
          const asset = nextAssets[i]!;
          if (asset.exif !== null && asset.exif.readOk) {
            continue;
          }
          scanned += 1;
          const cached = precomputedRescan?.get(asset.id);
          let nextExif: Asset['exif'];
          let nextParams: Asset['params'];
          if (
            cached !== undefined &&
            cached.sha256 === asset.sha256 &&
            cached.originalPath === asset.originalPath
          ) {
            nextExif = cached.exif;
            nextParams = cached.params;
          } else {
            const resolvedOriginal = await resolveSafeOriginalPath(root, asset.originalPath);
            if (!resolvedOriginal.ok) {
              continue;
            }
            const extracted = await extractImageExif(resolvedOriginal.realPath);
            const manualParams = asset.params.filter((p) => p.source === 'manual');
            const manualKeys = new Set(manualParams.map((p) => p.key));
            const nextExifParams: ParamItem[] = extracted.params
              .filter((p) => !manualKeys.has(p.key))
              .map((p) => ({ ...p }));
            nextExif = { ...extracted.exif, location: null };
            nextParams = [...nextExifParams, ...manualParams];
          }
          const candidate: Asset = {
            ...asset,
            exif: nextExif,
            params: nextParams,
          };
          const parsed = AssetSchema.safeParse(candidate);
          if (!parsed.success) {
            continue;
          }
          if (canonicalJson(parsed.data) !== canonicalJson(asset)) {
            nextAssets[i] = parsed.data;
            rescannedIds.push(parsed.data.id);
          }
        }
      }

      if (
        imported.length === 0 &&
        renderFailures.length > 0 &&
        rescannedIds.length === 0 &&
        !ensurePublicVariants
      ) {
        return {
          ok: false,
          failure: {
            reason: 'variant-render-failed',
            failures: renderFailures,
            skipped: redactServerValue(skipped, ctx),
          },
        };
      }

      const indexChanged = imported.length > 0 || rescannedIds.length > 0;
      const assetsFile = assetsIndexFilePath(root);
      let previousAssetsIndexText: string | null = null;
      if (indexChanged) {
        try {
          previousAssetsIndexText = await readFile(assetsFile, 'utf8');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            await rollbackBatchFiles();
            return { ok: false, failure: ioFailureOf(error) };
          }
        }
        try {
          await writeAssetsIndex(root, nextAssets);
        } catch (error) {
          await rollbackBatchFiles();
          return { ok: false, failure: ioFailureOf(error) };
        }
      }

      const committed = indexChanged
        ? await commitChanges({
            root,
            command: 'content',
            summary: `import ${imported.length} rescan ${rescannedIds.length}`,
            details: { imported: imported.length, rescanned: rescannedIds.length },
            paths: ['content/assets.json'],
            noCommit,
          })
        : { ok: true as const, commitId: null };

      if (!committed.ok) {
        // 提交失败时完整回滚 `content/assets.json` 与本批新建原片及派生目录（P2-01）。
        if (previousAssetsIndexText === null) {
          await unlinkWithRetry(assetsFile).catch(() => undefined);
        } else {
          await writeTextAtomic(assetsFile, previousAssetsIndexText).catch(() => undefined);
        }
        await rollbackBatchFiles();
        return { ok: false, failure: committed.failure };
      }

      // 导入成功后对同 SHA-256 回收站僵尸条目完成对账清理（P2-01 / P2-03）。
      for (const item of imported) {
        await reconcileReimportedAssetTrash(root, item.sha256).catch(() => undefined);
      }

      const publicVariants = ensurePublicVariants
        ? await ensureMissingPublicVariants(
            root,
            loaded.value.project,
            nextAssets,
            loaded.value.works,
          )
        : undefined;

      return {
        ok: true,
        value: {
          root: isServerMode(ctx) ? '.' : root,
          imported,
          skipped: redactServerValue(skipped, ctx),
          rescanned: {
            scanned,
            updated: rescannedIds.length,
            updatedIds: rescannedIds,
          },
          ...(renderFailures.length === 0
            ? {}
            : { variantFailures: redactServerValue(renderFailures, ctx) }),
          ...(publicVariants === undefined ? {} : { publicVariants }),
          totalAssets: nextAssets.length,
          ...(committed.commitId === null ? {} : { commit: committed.commitId }),
        },
      };
    }),
    ctx,
  );
}

export const MEDIA_TOOL_ENTRIES: readonly McpToolEntry[] = [
  {
    definition: {
      name: 'psb_list_assets_and_works',
      description:
        '只读列出站内已导入照片素材（含宽高原尺寸、画幅方向、相机参数与不含任何 GPS 坐标的 EXIF 摘要）以及单图/组照作品目录和归属关系。推荐优先使用 psb_query_library 做量化筛片与联系表选图。',
      annotations: {
        title: '列出素材与作品目录',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          kind: {
            type: 'string',
            enum: ['all', 'single', 'series', 'unassigned'],
            description: '按作品形态过滤，unassigned 表示尚未做成作品的照片素材。',
          },
          orientation: {
            type: 'string',
            enum: ['all', 'landscape', 'portrait', 'square'],
            description: '按照片画幅方向过滤。',
          },
          offset: { type: 'integer', minimum: 0, description: '分页起始偏移（0 起）。' },
          limit: { type: 'integer', minimum: 1, maximum: 500 },
        },
        additionalProperties: false,
      },
    },
    handler: handleListAssetsAndWorks,
  },
  {
    definition: {
      name: 'psb_query_library',
      description:
        '按画幅、星级、旗标、相机/镜头、拍摄时间等量化条件分页检索照片库，并纯内存合成 12–16 格带 #01–#16 编号角标的 WebP 联系表（仅读派生图，严禁读取原片与 GPS）。',
      annotations: {
        title: '量化筛片与联系表视图',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          kind: { type: 'string', enum: ['all', 'single', 'series', 'unassigned'] },
          orientation: { type: 'string', enum: ['all', 'landscape', 'portrait', 'square'] },
          minRating: { type: 'integer', minimum: 0, maximum: 5 },
          maxRating: { type: 'integer', minimum: 0, maximum: 5 },
          pickFlag: { type: 'string', enum: ['all', 'unflagged', 'picked', 'rejected'] },
          camera: { type: 'string' },
          lens: { type: 'string' },
          minWidth: { type: 'integer', minimum: 1 },
          capturedAfter: { type: 'string' },
          capturedBefore: { type: 'string' },
          assetIds: { type: 'array', items: { type: 'string' } },
          page: { type: 'integer', minimum: 1 },
          pageSize: { type: 'integer', minimum: 1, maximum: 16 },
          includeContactSheet: { type: 'boolean' },
        },
        additionalProperties: false,
      },
    },
    handler: handleQueryLibrary,
  },
  {
    definition: {
      name: 'psb_curate_media',
      description:
        '在项目锁保护下批量更新照片的星级（rating）、选片标记（pickFlag）、无损旋转（rotation）、构图焦点（focalPoint）、标题与多语说明，保持原片只读并自动同步派生图。',
      annotations: {
        title: '批量选片与构图调整',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          assetIds: { type: 'array', items: { type: 'string' } },
          rating: { type: 'integer', minimum: 0, maximum: 5 },
          pickFlag: { type: 'string', enum: ['unflagged', 'picked', 'rejected'] },
          rotation: { type: 'integer', enum: [0, 90, 180, 270] },
          focalPoint: {
            type: 'object',
            properties: {
              x: { type: 'number', minimum: 0, maximum: 1 },
              y: { type: 'number', minimum: 0, maximum: 1 },
            },
            required: ['x', 'y'],
            additionalProperties: false,
          },
          title: { type: 'string' },
          locationName: { type: 'object', additionalProperties: { type: 'string' } },
          text: { type: 'object', additionalProperties: { type: 'string' } },
          updates: {
            type: 'array',
            items: {
              type: 'object',
              required: ['assetId'],
              properties: {
                assetId: { type: 'string' },
                rating: { type: 'integer', minimum: 0, maximum: 5 },
                pickFlag: { type: 'string', enum: ['unflagged', 'picked', 'rejected'] },
                rotation: { type: 'integer', enum: [0, 90, 180, 270] },
                focalPoint: {
                  type: 'object',
                  properties: {
                    x: { type: 'number', minimum: 0, maximum: 1 },
                    y: { type: 'number', minimum: 0, maximum: 1 },
                  },
                  required: ['x', 'y'],
                  additionalProperties: false,
                },
                title: { type: 'string' },
                locationName: { type: 'object', additionalProperties: { type: 'string' } },
                text: { type: 'object', additionalProperties: { type: 'string' } },
              },
              additionalProperties: false,
            },
          },
          expectedRevision: {
            type: 'string',
            description: 'If-Match 乐观并发修订指纹，不一致时拒绝写入或暂存。',
          },
          dryRun: { type: 'boolean', default: false },
          noCommit: { type: 'boolean' },
        },
        additionalProperties: false,
      },
    },
    handler: handleCurateMedia,
  },
  {
    definition: {
      name: 'psb_import_and_rescan',
      description:
        '从本地目录导入新照片并生成首档公开 WebP 派生图，或对缺参数老照片补扫相机 EXIF，或为既有素材补齐公开 WebP 派生图；强制剥离 GPS 坐标并对既有 assets/originals/ 原片保持严格写保护。',
      annotations: {
        title: '导入照片与 EXIF 补扫',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          directory: { type: 'string', description: '待导入的本地照片目录。' },
          files: { type: 'array', items: { type: 'string' } },
          rescanExif: {
            type: 'boolean',
            description: '是否同时对缺 EXIF 的既有资产只读补扫相机参数。',
          },
          ensurePublicVariants: {
            type: 'boolean',
            description:
              '是否为缺少公开派生图的既有素材补齐 assets/public/ 公开 WebP 派生图（原片只读、不改 content/assets.json、不提交进 Git）。',
          },
          noCommit: { type: 'boolean' },
        },
        additionalProperties: false,
      },
    },
    handler: handleImportAndRescan,
  },
];
