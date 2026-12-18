/**
 * `psb mcp` 照片素材与作品目录域工具集（Track 1E 扩展）。
 */

import {
  errorResult,
  okResult,
  readSiteSnapshot,
  stripAssetGps,
  targetRootOf,
  type McpRuntimeContext,
  type McpToolCallResult,
  type McpToolEntry,
} from './shared.js';

async function handleListAssetsAndWorks(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const snap = await readSiteSnapshot(root);
  if (!snap.ok) {
    return errorResult('无法读取站点素材与作品', snap.failure);
  }

  const kindFilter = typeof args['kind'] === 'string' ? args['kind'] : 'all';
  const orientationFilter = typeof args['orientation'] === 'string' ? args['orientation'] : 'all';
  const limit =
    typeof args['limit'] === 'number' && Number.isInteger(args['limit'])
      ? Math.min(Math.max(1, args['limit']), 500)
      : 200;

  const usageMap = new Map<string, { singleWorkId: string | null; seriesWorkIds: string[] }>();
  for (const work of snap.works) {
    if (work.kind === 'single') {
      const current = usageMap.get(work.assetId) ?? { singleWorkId: null, seriesWorkIds: [] };
      if (current.singleWorkId === null) {
        current.singleWorkId = work.id;
      }
      usageMap.set(work.assetId, current);
    } else {
      for (const memberId of work.members) {
        const current = usageMap.get(memberId) ?? { singleWorkId: null, seriesWorkIds: [] };
        current.seriesWorkIds.push(work.id);
        usageMap.set(memberId, current);
      }
    }
  }

  const assetItems = snap.assets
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
    })
    .slice(0, limit);

  const workCollections = new Map<string, string[]>();
  for (const col of snap.collections) {
    for (const workId of col.workIds) {
      const list = workCollections.get(workId) ?? [];
      list.push(col.id);
      workCollections.set(workId, list);
    }
  }

  const workItems = snap.works
    .filter((work) => {
      if (kindFilter === 'single' || kindFilter === 'series') {
        return work.kind === kindFilter;
      }
      return kindFilter !== 'unassigned';
    })
    .map((work) => ({
      id: work.id,
      kind: work.kind,
      title: work.title,
      text: work.text,
      withdrawn: work.withdrawn,
      createdAt: work.createdAt,
      collectionIds: workCollections.get(work.id) ?? [],
      ...(work.kind === 'single'
        ? { assetId: work.assetId }
        : {
            members: work.members,
            memberCount: work.members.length,
            coverAssetId: work.coverAssetId,
          }),
    }))
    .slice(0, limit);

  return okResult({
    root,
    totalAssets: snap.assets.length,
    totalWorks: snap.works.length,
    assets: assetItems,
    works: workItems,
  });
}

export const MEDIA_TOOL_ENTRIES: readonly McpToolEntry[] = [
  {
    definition: {
      name: 'psb_list_assets_and_works',
      description:
        '只读列出站内已导入照片素材（含宽高原尺寸、画幅方向、相机参数与不含任何 GPS 坐标的 EXIF 摘要）以及单图/组照作品目录和归属关系。',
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
          limit: { type: 'integer', minimum: 1, maximum: 500 },
        },
        additionalProperties: false,
      },
    },
    handler: handleListAssetsAndWorks,
  },
];
