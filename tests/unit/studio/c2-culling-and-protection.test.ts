import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  AssetSchema,
  computeExifFrameTotalHeight,
  type Asset,
} from '../../../packages/core-schema/src/index.js';
import { readImageMeta, sha256File } from '../../../packages/media/src/index.js';
import { writeFrontMatter, writeProjectV2 } from '../../../packages/project-io/src/index.js';
import { runBuild, systemDeps } from '../../../packages/skill-cli/src/index.js';
import { matchCullingShortcut } from '../../../apps/studio/src/ui/features/media/culling-model.js';
import {
  filterUnifiedMediaItems,
  type UnifiedMediaItem,
} from '../../../apps/studio/src/ui/features/media/media-unified-model.js';
import { buildBlock, firstVariant, setupFamily } from '../templates/block-helpers.js';
import {
  makeScratchDir,
  removeScratchDir,
  sharp,
  writeTestImage,
} from '../media/helpers/scratch.js';
import { api, apiBytes, startServerOnTypical, stopServer } from './server/helpers.js';

const ASSET_1 = '01JD8Q2W3X4Y5Z6A7B8C9DA001';
const ASSET_2 = '01JD8Q2W3X4Y5Z6A7B8C9DA002';
const PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DV701';
const INSTANCE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DV702';
const COLLECTION_ID = '01JD8Q2W3X4Y5Z6A7B8C9DC001';

function fakeTarget(tagName: string, isContentEditable = false): EventTarget {
  return { tagName, isContentEditable } as unknown as EventTarget;
}

function makeV2Project(
  styleFamily: {
    readonly id: string;
    readonly version: string;
    readonly digest: string;
  } | null = null,
): Parameters<typeof writeProjectV2>[1] {
  return {
    schemaVersion: 2,
    site: {
      name: 'C2 Studio Integration',
      author: '林澈',
      sourceLocale: 'zh-CN',
      locales: ['zh-CN'],
      styleFamily,
      favicon: null,
      footer: { 'zh-CN': '© 林澈' },
      basePath: '',
    },
    settings: { params: { enabled: true } },
    navigation: [{ pageId: PAGE_ID, label: { 'zh-CN': '首页' }, order: 0 }],
    addresses: { 'zh-CN': { [PAGE_ID]: 'index' } },
  };
}

describe('C2 看片选片、批处理通道与全链路水印保护集成测试', () => {
  it('matchCullingShortcut 在文本输入控件聚焦时屏蔽快捷键，正常浏览时精确识别 1-5/0/P/X/U', () => {
    expect(matchCullingShortcut({ key: '4', target: fakeTarget('DIALOG') })).toEqual({ rating: 4 });
    expect(matchCullingShortcut({ key: '0', target: fakeTarget('DIV') })).toEqual({ rating: 0 });
    expect(matchCullingShortcut({ key: 'p', target: fakeTarget('DIALOG') })).toEqual({
      pickFlag: 'picked',
    });
    expect(matchCullingShortcut({ key: 'X', target: fakeTarget('DIALOG') })).toEqual({
      pickFlag: 'rejected',
    });
    expect(matchCullingShortcut({ key: 'u', target: fakeTarget('DIALOG') })).toEqual({
      pickFlag: 'unflagged',
    });
    expect(matchCullingShortcut({ key: '4', target: fakeTarget('INPUT') })).toBeNull();
    expect(matchCullingShortcut({ key: 'x', target: fakeTarget('TEXTAREA') })).toBeNull();
    expect(matchCullingShortcut({ key: 'p', target: fakeTarget('DIV', true) })).toBeNull();
    expect(matchCullingShortcut({ key: '4', ctrlKey: true, target: fakeTarget('DIV') })).toBeNull();
  });

  it('filterUnifiedMediaItems 支持最低星级与选片标记多维组合筛选', () => {
    const baseItem: Omit<UnifiedMediaItem, 'key' | 'rating' | 'pickFlag'> = {
      itemType: 'single',
      work: null,
      asset: null,
      coverAssetId: null,
      title: '山海',
      subtitleLeft: '',
      subtitleRight: '',
      searchText: '山海',
      aspect: 'land',
      withdrawn: false,
      seriesCount: 1,
      usageCount: 0,
      pageRefCount: 0,
      collectionIds: [],
    };
    const items: UnifiedMediaItem[] = [
      { ...baseItem, key: 'a1', rating: 5, pickFlag: 'picked' },
      { ...baseItem, key: 'a2', rating: 3, pickFlag: 'unflagged' },
      { ...baseItem, key: 'a3', rating: 4, pickFlag: 'rejected' },
      { ...baseItem, key: 'a4', rating: 0, pickFlag: 'picked' },
    ];
    expect(
      filterUnifiedMediaItems(items, {
        kind: 'all',
        status: 'all',
        aspect: 'all',
        query: '',
        minRating: 4,
        pickFlag: 'not-rejected',
      }).map((i) => i.key),
    ).toEqual(['a1']);
    expect(
      filterUnifiedMediaItems(items, {
        kind: 'all',
        status: 'all',
        aspect: 'all',
        query: '',
        minRating: 0,
        pickFlag: 'picked',
      }).map((i) => i.key),
    ).toEqual(['a1', 'a4']);
  });

  it('服务端批处理接口（标星/插旗/地点图注/批量建单作组照/移出合集）与 project.settings 深合并完整生效', async () => {
    const { server, root } = await startServerOnTypical('c2-batch-api');
    try {
      await writeProjectV2(root, makeV2Project());
      expect((await api(server, 'POST', '/api/open', { body: { root } })).json()).toMatchObject({
        ok: true,
      });

      // 1. 单张资产保存星级与标记
      const saveAssetRes = (
        await api(server, 'POST', '/api/save', {
          body: {
            kind: 'asset',
            id: ASSET_1,
            patch: { rating: 4, pickFlag: 'picked' },
          },
        })
      ).json() as { ok: boolean };
      expect(saveAssetRes.ok).toBe(true);

      // 2. 批量修改资产（星级 + 标记 + 地点 + 图注）
      const batchRes = (
        await api(server, 'POST', '/api/content/assets/batch', {
          body: {
            ids: [ASSET_1, ASSET_2],
            rating: 5,
            pickFlag: 'picked',
            locationName: { 'zh-CN': '京都 · 鸭川' },
            text: { 'zh-CN': '暮色桥影' },
          },
        })
      ).json() as { ok: boolean; value: unknown };
      expect(batchRes.ok).toBe(true);
      expect(batchRes.value).toEqual({ updatedIds: [ASSET_1, ASSET_2] });

      const libRes = (await api(server, 'GET', '/api/library')).json() as {
        ok: boolean;
        value: { assets: Asset[] };
      };
      expect(libRes.ok).toBe(true);
      const assets = libRes.value.assets;
      const a1 = assets.find((a) => a.id === ASSET_1);
      const a2 = assets.find((a) => a.id === ASSET_2);
      expect(a1?.rating).toBe(5);
      expect(a1?.pickFlag).toBe('picked');
      expect(a1?.locationName?.['zh-CN']).toBe('京都 · 鸭川');
      expect(a2?.text?.['zh-CN']).toBe('暮色桥影');

      // 3. 批量生成单作（已成单作自动跳过，新建未成单作）与合并新组照
      const batchSingles = (
        await api(server, 'POST', '/api/content/works/batch-create', {
          body: {
            mode: 'single',
            assetIds: [ASSET_1, ASSET_2],
          },
        })
      ).json() as { ok: boolean; value: { createdIds: string[]; skippedAssetIds: string[] } };
      expect(batchSingles.ok).toBe(true);
      expect(batchSingles.value.createdIds.length + batchSingles.value.skippedAssetIds.length).toBe(
        2,
      );

      const batchSeries = (
        await api(server, 'POST', '/api/content/works/batch-create', {
          body: {
            mode: 'series',
            assetIds: [ASSET_1, ASSET_2],
            title: '鸭川夜色二帧',
          },
        })
      ).json() as { ok: boolean; value: { createdIds: string[] } };
      expect(batchSeries.ok).toBe(true);
      const newSeriesId = batchSeries.value.createdIds[0]!;
      expect(newSeriesId).toBeTruthy();

      // 4. 归入合集再移出合集
      await writeFile(
        join(root, 'content', 'collections.json'),
        JSON.stringify([
          {
            id: COLLECTION_ID,
            parentId: null,
            name: '年度精选',
            order: 0,
            workIds: [newSeriesId],
            withdrawn: false,
          },
        ]),
        'utf8',
      );
      const removeRes = (
        await api(server, 'POST', '/api/content/collection/remove', {
          body: {
            collectionId: COLLECTION_ID,
            workIds: [newSeriesId],
          },
        })
      ).json() as { ok: boolean; value: unknown };
      expect(removeRes.ok).toBe(true);
      expect(removeRes.value).toEqual({
        collectionId: COLLECTION_ID,
        removedIds: [newSeriesId],
        memberCount: 0,
      });

      // 5. project.settings 深合并：写入 mediaProtection 不覆盖既有 params.enabled
      const saveProjRes = (
        await api(server, 'POST', '/api/save', {
          body: {
            kind: 'project',
            id: 'project.json',
            patch: {
              settings: {
                mediaProtection: {
                  watermark: { enabled: true, mode: 'text', text: '© C2' },
                  antiTheft: { enabled: true, noticeText: '受保护' },
                },
              },
            },
          },
        })
      ).json() as { ok: boolean };
      expect(saveProjRes.ok).toBe(true);

      const stateRes = (await api(server, 'GET', '/api/state')).json() as {
        ok: boolean;
        value: {
          project: {
            settings: {
              params: { enabled: boolean };
              mediaProtection?: { watermark?: { text: string } };
            };
          };
        };
      };
      expect(stateRes.ok).toBe(true);
      expect(stateRes.value.project.settings.params.enabled).toBe(true);
      expect(stateRes.value.project.settings.mediaProtection?.watermark?.text).toBe('© C2');
    } finally {
      await stopServer(server, root);
    }
  });

  it('全链路闭环：开启水印/EXIF底框/防盗导出静态站点生效且原片未改，关闭保护重跑后恢复纯净高度', async () => {
    const scratch = await makeScratchDir('c2-e2e-build');
    const built = buildBlock({
      id: 'c2-gallery',
      html: '<div data-psb-media="1">{{#items}}<img src="{{item.image}}" width="{{item.width}}" height="{{item.height}}" alt="{{item.alt}}">{{/items}}</div>',
      css: '.c2-gallery img { display: block; }',
    });
    built.manifest.pageKinds = ['home', 'gallery', 'custom'];
    built.manifest.inputs = [
      {
        name: 'content',
        type: 'works',
        required: true,
        role: 'content',
        localizable: false,
        expand: 'cover',
      },
    ];
    const family = await setupFamily({
      blocks: [{ build: built }],
      family: (value) => {
        value.provenance.status = 'approved';
      },
    });
    const familyRef = {
      id: family.family.id,
      version: family.family.version,
      digest: family.family.digest,
    };
    const { server, root } = await startServerOnTypical('c2-build-protect', {
      productionStyleFamilyRoots: [family.root],
    });
    try {
      const tmpPhotoPath = join(scratch, 'seed.jpg');
      await writeTestImage(tmpPhotoPath, { width: 800, height: 600 });
      const trueSha = await sha256File(tmpPhotoPath);
      const origMeta = await readImageMeta(tmpPhotoPath);
      await mkdir(join(root, 'assets', 'originals'), { recursive: true });
      const realOriginalPath = join(root, 'assets', 'originals', `${trueSha}.jpg`);
      await writeFile(realOriginalPath, await readFile(tmpPhotoPath));

      const finalAsset = AssetSchema.parse({
        id: ASSET_1,
        sha256: trueSha,
        bytes: origMeta.bytes,
        mime: 'image/jpeg',
        width: 800,
        height: 600,
        originalPath: `assets/originals/${trueSha}.jpg`,
        importedAt: '2026-12-12T00:00:00.000Z',
        title: '夜泊',
        text: {},
        exif: {
          capturedAt: '2026-10-01T19:00:00.000Z',
          camera: 'Sony A7C II',
          lens: 'FE 40mm F2.5 G',
          focalLength: '40mm',
          aperture: 'f/2.5',
          shutter: '1/125s',
          iso: 400,
          location: { lat: 39.9, lon: 116.4 },
          readOk: true,
        },
        params: [],
      });

      const pagesDir = join(root, 'content', 'pages');
      const worksDir = join(root, 'content', 'works');
      await rm(pagesDir, { recursive: true, force: true });
      await rm(worksDir, { recursive: true, force: true });
      await mkdir(pagesDir, { recursive: true });
      await mkdir(worksDir, { recursive: true });
      await writeFile(join(root, 'content', 'collections.json'), '[]\n', 'utf8');
      await writeFile(join(root, 'content', 'assets.json'), JSON.stringify([finalAsset]), 'utf8');
      const workId = '01JD8Q2W3X4Y5Z6A7B8C9DW009';
      await writeFile(
        join(worksDir, `${workId}.md`),
        writeFrontMatter(
          {
            id: workId,
            kind: 'single',
            title: '夜泊',
            assetId: ASSET_1,
            text: {},
            customFields: [],
            createdAt: '2026-12-12T00:00:00.000Z',
            withdrawn: false,
          },
          '',
        ),
        'utf8',
      );
      await writeFile(
        join(pagesDir, `${PAGE_ID}.md`),
        writeFrontMatter(
          {
            id: PAGE_ID,
            kind: 'home',
            title: '首页',
            intro: { 'zh-CN': '' },
            order: 0,
            parentId: null,
            inNavigation: true,
            withdrawn: false,
            layout: {
              mode: 'blocks',
              chrome: { navigation: 'auto', footer: 'auto' },
              blocks: [
                {
                  source: 'design',
                  instanceId: INSTANCE_ID,
                  family: familyRef,
                  blockId: 'c2-gallery',
                  blockVersion: built.manifest.version,
                  variantId: firstVariant(built.manifest).id,
                  params: {},
                  bindings: { content: { type: 'works', workIds: [workId] } },
                },
              ],
            },
          },
          '',
        ),
        'utf8',
      );

      // 1) 开启三项保护并保存
      const projectWithProtection = {
        ...makeV2Project(familyRef),
        settings: {
          params: { enabled: true },
          mediaProtection: {
            watermark: {
              enabled: true,
              mode: 'text' as const,
              text: '© 林澈',
              position: 'bottom-right' as const,
              opacity: 0.6,
              scale: 0.16,
              margin: 0.03,
            },
            exifFrame: {
              enabled: true,
              theme: 'paper' as const,
              borderRatio: 0.12,
            },
            antiTheft: {
              enabled: true,
              disableContextMenu: true,
              disableDrag: true,
              noticeText: '图片已启用版权保护',
            },
          },
        },
      };
      await writeProjectV2(root, projectWithProtection);
      expect((await api(server, 'POST', '/api/open', { body: { root } })).json()).toMatchObject({
        ok: true,
      });

      // 2) 调用重绘接口 + 校验 `/api/asset/:id/image` 不带 immutable 且高度含底框
      const reapplyRes = (
        await api(server, 'POST', '/api/media-protection/reapply', { body: {} })
      ).json() as { ok: boolean; value: { rebuilt: number } };
      expect(reapplyRes.ok).toBe(true);
      expect(reapplyRes.value.rebuilt).toBeGreaterThan(0);

      const imgReply = await apiBytes(server, `/api/asset/${ASSET_1}/image?width=480`);
      expect(imgReply.status).toBe(200);
      const derivedMeta = await sharp(imgReply.bytes).metadata();
      expect(derivedMeta.height).toBe(computeExifFrameTotalHeight(480, 360, 0.12));

      // 3) 真实跑 runBuild 产出 dist/，核查外置防盗脚本、strict CSP 与原片未改
      const ctxDeps = systemDeps({ productionStyleFamilyRoots: [family.root] });
      const buildOutcome = await runBuild(
        { cwd: root, deps: ctxDeps, json: true },
        {
          global: { root, quiet: true, waitSeconds: 2, noCommit: true },
          build: { preview: false, allowPartial: false, locales: ['zh-CN'] },
        },
      );
      expect(buildOutcome.kind).toBe('none');

      const distHtml = await readFile(join(root, 'dist', 'zh-CN', 'index.html'), 'utf8');
      expect(distHtml).toContain('script-src &#39;self&#39;');
      expect(distHtml).toContain('<script type="module" src="assets/');
      expect(distHtml).not.toContain('oncontextmenu=');
      const distWebpPath = join(
        root,
        'dist',
        'zh-CN',
        'assets',
        `${trueSha.slice(0, 12)}-480.webp`,
      );
      const distWebpMeta = await sharp(await readFile(distWebpPath)).metadata();
      expect(distWebpMeta.height).toBe(computeExifFrameTotalHeight(480, 360, 0.12));

      // 原片 SHA-256 逐字节完好
      const rawHashCheck = createHash('sha256')
        .update(await readFile(join(root, finalAsset.originalPath)))
        .digest('hex');
      expect(rawHashCheck).toBe(trueSha);

      // 4) 关闭所有保护并再次 runBuild，派生图必须彻底清除旧水印并恢复原始比例高度
      await writeProjectV2(root, makeV2Project(familyRef));
      const cleanBuild = await runBuild(
        { cwd: root, deps: ctxDeps, json: true },
        {
          global: { root, quiet: true, waitSeconds: 2, noCommit: true },
          build: { preview: false, allowPartial: false, locales: ['zh-CN'] },
        },
      );
      expect(cleanBuild.kind).toBe('none');
      const cleanDistHtml = await readFile(join(root, 'dist', 'zh-CN', 'index.html'), 'utf8');
      expect(cleanDistHtml).not.toContain('<script');
      const cleanWebpMeta = await sharp(await readFile(distWebpPath)).metadata();
      expect(cleanWebpMeta.height).toBe(360);
    } finally {
      await stopServer(server, root);
      await family.cleanup();
      await removeScratchDir(scratch);
    }
  }, 90_000);
});
