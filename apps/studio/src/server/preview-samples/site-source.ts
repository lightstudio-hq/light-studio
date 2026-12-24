import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type {
  Asset,
  AssetArtifactFile,
  Collection,
  FooterLinkItem,
  Localized,
  Work,
} from '@psb/core-schema';
import { sha256Hex } from '@psb/media';
import { readProjectDocument } from '@psb/project-io';
import { loadAssetFiles, loadContentTolerant } from '@psb/skill-cli';

import { readAssetImage } from '../media.js';
import type { PreviewSamplePack } from './catalog.js';

export interface PreviewOverlayMediaFile {
  readonly bytes: Uint8Array;
  readonly mime: string;
  readonly sha256: string;
}

export interface SitePreviewOverlay {
  readonly siteInfo: {
    readonly name: string;
    readonly author: string;
    readonly footer: Localized<string>;
    readonly footerLinks?: readonly FooterLinkItem[];
  };
  readonly assets: readonly Asset[];
  readonly assetFiles: Readonly<Record<string, readonly AssetArtifactFile[]>>;
  readonly mediaByPath: ReadonlyMap<string, PreviewOverlayMediaFile>;
  readonly works: readonly Work[];
  readonly collections: readonly Collection[];
  readonly preferredWorkIds: readonly string[];
  readonly preferredAssetIds: readonly string[];
  readonly preferredCollectionId: string;
  readonly detailWork: Work;
}

const SYNTHETIC_SITE_COLLECTION_ID = '01JPRVSITE00000000000CT001';
const PREFERRED_WIDTH_ORDER = new Map<number, number>([
  [960, 0],
  [480, 1],
  [1440, 2],
  [2160, 3],
]);

function mimeForFormat(format: AssetArtifactFile['format']): string {
  switch (format) {
    case 'webp':
      return 'image/webp';
    case 'avif':
      return 'image/avif';
    case 'jpeg':
      return 'image/jpeg';
  }
}

function formatForMime(mime: string): AssetArtifactFile['format'] | null {
  switch (mime.toLowerCase()) {
    case 'image/webp':
      return 'webp';
    case 'image/avif':
      return 'avif';
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpeg';
    default:
      return null;
  }
}

/**
 * 纯只读读取当前已打开 v2 项目的真实照片、作品与合集，并与内置样片包合并为叠加层：
 * - 零 `.lock`、零写盘、零外网请求；
 * - 用户尚未建站、项目为 v1、空站点或缺少可用作品/图片时返回 `null`，由调用方回退默认样片；
 * - 站点只有少量作品/照片时自动用内置样片补齐多余槽位，避免板块渲染破损空框。
 */
export async function loadSitePreviewOverlay(
  projectRoot: string | null,
  basePack: PreviewSamplePack,
): Promise<SitePreviewOverlay | null> {
  if (projectRoot === null) {
    return null;
  }

  const projectDoc = await readProjectDocument(projectRoot).catch(() => null);
  if (projectDoc === null || !projectDoc.ok || projectDoc.value.kind !== 'v2') {
    return null;
  }

  const content = await loadContentTolerant(projectRoot, { skipPages: true }).catch(() => null);
  if (content === null || content.value.assets.length === 0 || content.value.works.length === 0) {
    return null;
  }

  const diskAssetFiles = await loadAssetFiles(projectRoot, content.value.assets).catch(
    (): Readonly<Record<string, AssetArtifactFile[]>> => ({}),
  );

  const usableAssets: Asset[] = [];
  const siteAssetFiles: Record<string, AssetArtifactFile[]> = {};
  const siteMediaByPath = new Map<string, PreviewOverlayMediaFile>();

  for (const asset of content.value.assets) {
    const candidates = [...(diskAssetFiles[asset.id] ?? [])].sort((left, right) => {
      const leftRank = PREFERRED_WIDTH_ORDER.get(left.w) ?? 99;
      const rightRank = PREFERRED_WIDTH_ORDER.get(right.w) ?? 99;
      if (leftRank !== rightRank) return leftRank - rightRank;
      return left.w - right.w;
    });

    const loadedFiles: AssetArtifactFile[] = [];
    for (const candidate of candidates) {
      try {
        const bytes = new Uint8Array(await readFile(join(projectRoot, candidate.path)));
        const mediaPath = `assets/${asset.sha256.slice(0, 12)}-${String(candidate.w)}.${candidate.format}`;
        siteMediaByPath.set(mediaPath, {
          bytes,
          mime: mimeForFormat(candidate.format),
          sha256: candidate.sha256,
        });
        loadedFiles.push(candidate);
      } catch {
        // 忽略单个不可读档位，尝试下一个档位或回退原件
      }
    }

    if (loadedFiles.length === 0) {
      const fallback = await readAssetImage(projectRoot, asset.id, 960).catch(() => null);
      if (fallback !== null && fallback.ok) {
        const format = formatForMime(fallback.value.contentType);
        if (format !== null) {
          const bytes = new Uint8Array(fallback.value.bytes);
          const digest = sha256Hex(bytes);
          const mediaPath = `assets/${asset.sha256.slice(0, 12)}-960.${format}`;
          siteMediaByPath.set(mediaPath, {
            bytes,
            mime: fallback.value.contentType,
            sha256: digest,
          });
          loadedFiles.push({
            path: `assets/public/${asset.sha256}/960.${format}`,
            w: 960,
            format,
            bytes: bytes.byteLength,
            sha256: digest,
          });
        }
      }
    }

    if (loadedFiles.length > 0) {
      loadedFiles.sort((left, right) => left.w - right.w);
      siteAssetFiles[asset.id] = loadedFiles;
      usableAssets.push(asset);
    }
  }

  if (usableAssets.length === 0) {
    return null;
  }

  const usableAssetIds = new Set(usableAssets.map((asset) => asset.id));
  const usableWorks: Work[] = [];
  for (const work of content.value.works) {
    if (work.withdrawn) {
      continue;
    }
    if (work.kind === 'single') {
      if (usableAssetIds.has(work.assetId)) {
        usableWorks.push(work);
      }
      continue;
    }
    const members = work.members.filter((memberId) => usableAssetIds.has(memberId));
    if (members.length === 0) {
      continue;
    }
    const coverAssetId =
      work.coverAssetId !== null &&
      work.coverAssetId !== undefined &&
      usableAssetIds.has(work.coverAssetId)
        ? work.coverAssetId
        : members[0]!;
    usableWorks.push({
      ...work,
      members,
      coverAssetId,
    });
  }

  if (usableWorks.length === 0) {
    return null;
  }

  const usableWorkIds = new Set(usableWorks.map((work) => work.id));
  const siteCollections: Collection[] = [];
  for (const collection of content.value.collections) {
    if (collection.withdrawn) {
      continue;
    }
    const workIds = collection.workIds.filter((workId) => usableWorkIds.has(workId));
    if (workIds.length === 0) {
      continue;
    }
    siteCollections.push({ ...collection, workIds });
  }
  siteCollections.sort((left, right) => left.order - right.order);

  const syntheticCollection: Collection | null =
    siteCollections.length === 0
      ? {
          id: SYNTHETIC_SITE_COLLECTION_ID,
          parentId: null,
          name: projectDoc.value.value.site.name,
          order: 0,
          workIds: usableWorks.map((work) => work.id),
          withdrawn: false,
        }
      : null;

  const mergedMediaByPath = new Map<string, PreviewOverlayMediaFile>();
  for (const [path, file] of basePack.mediaByPath.entries()) {
    mergedMediaByPath.set(path, {
      bytes: file.bytes,
      mime: file.mime,
      sha256: file.sha256,
    });
  }
  for (const [path, file] of siteMediaByPath.entries()) {
    mergedMediaByPath.set(path, file);
  }

  const uniqueIds = (ids: readonly string[]): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of ids) {
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  };

  return {
    siteInfo: {
      name: projectDoc.value.value.site.name,
      author: projectDoc.value.value.site.author,
      footer: projectDoc.value.value.site.footer,
      ...(projectDoc.value.value.site.footerLinks === undefined
        ? {}
        : { footerLinks: projectDoc.value.value.site.footerLinks }),
    },
    assets: [...usableAssets, ...basePack.assets],
    assetFiles: { ...basePack.assetFiles, ...siteAssetFiles },
    mediaByPath: mergedMediaByPath,
    works: [...usableWorks, ...basePack.works],
    collections: [
      ...siteCollections,
      ...(syntheticCollection === null ? [] : [syntheticCollection]),
      ...basePack.collections,
    ],
    preferredWorkIds: uniqueIds([
      ...usableWorks.map((work) => work.id),
      ...basePack.singleWorks.map((work) => work.id),
    ]),
    preferredAssetIds: uniqueIds([
      ...usableAssets.map((asset) => asset.id),
      ...basePack.assets.map((asset) => asset.id),
    ]),
    preferredCollectionId:
      siteCollections[0]?.id ?? syntheticCollection?.id ?? basePack.collectionIds.all,
    detailWork:
      usableWorks.find((work) => work.kind === 'series') ??
      usableWorks[0] ??
      basePack.detailSeriesWork,
  };
}
