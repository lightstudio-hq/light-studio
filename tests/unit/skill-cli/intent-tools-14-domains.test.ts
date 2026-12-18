import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { Asset } from '../../../packages/core-schema/src/index.js';
import {
  MAX_TASTE_FILE_BYTES,
  type buildHeuristicTasteProfile,
  readTasteProfile,
  readTasteProfileOutcome,
  validateTasteProfileInput,
  writeTasteProfile,
} from '../../../packages/project-io/src/index.js';
import {
  MCP_RESOURCES,
  MCP_TOOLS,
  createMcpServer,
  type JsonRpcResponse,
} from '../../../packages/skill-cli/src/index.js';
import { sharp } from '../media/helpers/scratch.js';
import { api, initGitRepo, startServerOnV2Site, stopServer } from '../studio/server/helpers.js';
import { FIXED_NOW, REPO_ROOT, createV2Site, freshDir, makeDeps, removeDir } from './helpers.js';

const STYLE_FAMILY_ROOTS = [
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'soft-minimal'),
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'swiss-editorial'),
];
const RUNTIME_VENDOR_ROOTS = [join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors')];

const createdDirs: string[] = [];

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

async function makeTempV2Site(name: string): Promise<string> {
  const root = await createV2Site(name);
  createdDirs.push(root);
  return root;
}

function makeMcpCtxServer(root: string, nowFn: () => Date = () => FIXED_NOW) {
  const { deps } = makeDeps(root, {
    now: nowFn,
    productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
    runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
  });
  return createMcpServer({ root, quiet: true, deps });
}

interface McpContentBlock {
  readonly type: string;
  readonly text?: string;
  readonly data?: string;
  readonly mimeType?: string;
  readonly uri?: string;
}

async function readResource(
  server: ReturnType<typeof createMcpServer>,
  id: number,
  uri: string,
): Promise<{ readonly mimeType: string; readonly text: string; readonly data: unknown }> {
  const res = (await server.handleRequest({
    jsonrpc: '2.0',
    id,
    method: 'resources/read',
    params: { uri },
  })) as Extract<JsonRpcResponse, { result: unknown }>;
  const contents = (
    res.result as {
      readonly contents: readonly { readonly mimeType: string; readonly text: string }[];
    }
  ).contents;
  const first = contents[0]!;
  return {
    mimeType: first.mimeType,
    text: first.text,
    data: JSON.parse(first.text) as unknown,
  };
}

async function callMcp(
  server: ReturnType<typeof createMcpServer>,
  id: number,
  name: string,
  args: Record<string, unknown>,
): Promise<{
  readonly isError: boolean;
  readonly content: readonly McpContentBlock[];
  readonly json: Record<string, unknown>;
}> {
  const res = (await server.handleRequest({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  })) as Extract<JsonRpcResponse, { result: unknown }>;
  const result = res.result as {
    readonly isError?: boolean;
    readonly content: readonly McpContentBlock[];
  };
  const firstText = result.content.find((item) => item.type === 'text')?.text ?? '{}';
  return {
    isError: result.isError === true,
    content: result.content,
    json: JSON.parse(firstText) as Record<string, unknown>,
  };
}

function shaHex(seed: string): string {
  return createHash('sha256').update(seed).digest('hex');
}

interface SharpExifImage {
  withExif(exif: {
    readonly IFD0?: Readonly<Record<string, string>>;
    readonly IFD2?: Readonly<Record<string, string>>;
    readonly IFD3?: Readonly<Record<string, string>>;
  }): SharpExifImage;
  jpeg(): {
    toFile(path: string): Promise<unknown>;
    toBuffer(): Promise<Buffer>;
  };
}

function sharpWithExif(input: Parameters<typeof sharp>[0]): SharpExifImage {
  return sharp(input) as unknown as SharpExifImage;
}

describe('Track 1E: MCP 4 层发现、联系表选片、导入脱敏与站风偏好（14 域）', () => {
  it('注册了 7 个只读资源与全部 Track 1E 新工具，psb://catalog/taxonomy 小于 300 tokens', async () => {
    const root = await makeTempV2Site('mcp-resources-taxonomy');
    const server = makeMcpCtxServer(root);

    const uris = MCP_RESOURCES.map((r) => r.uri);
    expect(uris).toEqual(
      expect.arrayContaining([
        'psb://catalog/taxonomy',
        'psb://site/theme-tokens',
        'psb://site/taste-profile',
        'psb://studio/selection',
      ]),
    );

    const toolNames = MCP_TOOLS.map((t) => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        'psb_discover_blocks',
        'psb_inspect_block',
        'psb_query_library',
        'psb_curate_media',
        'psb_import_and_rescan',
        'psb_custom_block_studio',
      ]),
    );

    const taxonomy = await readResource(server, 1, 'psb://catalog/taxonomy');
    // 紧凑 L0 分类树 token 估算远低于 300 tokens
    const approxTokens = taxonomy.text
      .split(/[\s,:{}[\]"]+/u)
      .filter((tok) => tok.length > 0).length;
    expect(approxTokens).toBeLessThan(300);

    const parsed = taxonomy.data as {
      totalFamilies: number;
      totalBlocks: number;
      families: { id: string; blocks: number }[];
      categories: Record<string, number>;
    };
    expect(parsed.totalFamilies).toBe(2);
    expect(parsed.totalBlocks).toBe(597);
    expect(Object.keys(parsed.categories)).toHaveLength(23);
  });

  it('psb://site/theme-tokens、psb://site/taste-profile 与 psb://studio/selection（含 >2h stale 检测）按契约工作', async () => {
    const root = await makeTempV2Site('mcp-site-resources');
    const projectPath = join(root, 'project.json');
    const projectJson = JSON.parse(await readFile(projectPath, 'utf8')) as {
      site: Record<string, unknown>;
    };
    projectJson.site['theme'] = {
      palette: 'paper',
      fontPair: 'serif-editorial',
      radiusTier: 'sharp',
      buttonKit: 'minimal-rail',
      scalePreset: 'display',
    };
    await writeFile(projectPath, JSON.stringify(projectJson, null, 2), 'utf8');

    const server = makeMcpCtxServer(root, () => FIXED_NOW);

    // 1. theme-tokens
    const tokensRes = await readResource(server, 1, 'psb://site/theme-tokens');
    const tokensData = tokensRes.data as {
      resolved: { palette: string; fontPair: string; scalePreset: string; isLight: boolean };
      cssVariables: Record<string, string>;
    };
    expect(tokensData.resolved).toMatchObject({
      palette: 'paper',
      fontPair: 'serif-editorial',
      scalePreset: 'display',
      isLight: true,
    });
    expect(typeof tokensData.cssVariables['--psb-bg']).toBe('string');
    expect(typeof tokensData.cssVariables['--psb-ink']).toBe('string');
    expect(typeof tokensData.cssVariables['--psb-font-display']).toBe('string');

    // 2. taste-profile 未写入时返回确定性启发式草稿，写入后返回持久化内容
    const heuristicRes = await readResource(server, 2, 'psb://site/taste-profile');
    expect(heuristicRes.data).toMatchObject({
      version: 1,
      tone: 'paper',
      spacing: 'spacious',
      source: 'heuristic',
    });

    const saved = await writeTasteProfile(
      root,
      {
        spacing: 'airy',
        tone: 'carbon',
        voice: 'restraint',
        watermark: 'corner',
        rules: ['保持大面积暗部留白'],
        notes: '高反差黑白纪实为主',
        preferredFamilies: ['swiss-editorial'],
      },
      () => FIXED_NOW,
    );
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.bytes).toBeLessThanOrEqual(MAX_TASTE_FILE_BYTES);
    }

    const storedRes = await readResource(server, 3, 'psb://site/taste-profile');
    expect(storedRes.data).toMatchObject({
      version: 1,
      spacing: 'airy',
      tone: 'carbon',
      watermark: 'corner',
      notes: '高反差黑白纪实为主',
      source: 'manual',
    });

    // 3. psb://studio/selection 缺失 / 新鲜(<2h) / 陈旧(>2h)
    const missingFocus = await readResource(server, 4, 'psb://studio/selection');
    expect(missingFocus.data).toEqual({ selection: null, stale: false });

    await mkdir(join(root, '.studio'), { recursive: true });
    const freshUpdatedAt = new Date(FIXED_NOW.getTime() - 10 * 60 * 1000).toISOString();
    await writeFile(
      join(root, '.studio', 'ai-focus.json'),
      JSON.stringify({
        version: 1,
        targetKind: 'page',
        pageId: '01JD8Q2W3X4Y5Z6A7B8C9D0000',
        label: '首页',
        updatedAt: freshUpdatedAt,
      }),
      'utf8',
    );
    const freshFocus = await readResource(server, 5, 'psb://studio/selection');
    expect(freshFocus.data).toMatchObject({
      stale: false,
      selection: { targetKind: 'page', pageId: '01JD8Q2W3X4Y5Z6A7B8C9D0000' },
    });

    const staleUpdatedAt = new Date(
      FIXED_NOW.getTime() - (2 * 60 * 60 * 1000 + 5_000),
    ).toISOString();
    await writeFile(
      join(root, '.studio', 'ai-focus.json'),
      JSON.stringify({
        version: 1,
        targetKind: 'block',
        blockInstanceId: 'inst-1',
        updatedAt: staleUpdatedAt,
      }),
      'utf8',
    );
    const staleFocus = await readResource(server, 6, 'psb://studio/selection');
    expect(staleFocus.data).toMatchObject({
      stale: true,
      selection: { targetKind: 'block', blockInstanceId: 'inst-1' },
    });
  });

  it('psb_discover_blocks 返回 L1 Top 5–8 卡片与 resource_link，psb_inspect_block 返回 L2 契约与 <=640px 双底色 WebP ImageContent', async () => {
    const root = await makeTempV2Site('mcp-l1-l2-blocks');
    const server = makeMcpCtxServer(root);

    const discover = await callMcp(server, 1, 'psb_discover_blocks', {
      pageKind: 'home',
      category: 'hero',
      photoCount: 1,
      limit: 6,
    });
    expect(discover.isError).toBe(false);
    const items = discover.json['items'] as Array<{ blockId: string; familyId: string }>;
    expect(items.length).toBeGreaterThanOrEqual(5);
    expect(items.length).toBeLessThanOrEqual(8);
    expect(discover.json['totalOfficialBlocks']).toBe(597);

    const links = discover.content.filter((c) => c.type === 'resource_link');
    expect(links.map((l) => l.uri)).toEqual(
      expect.arrayContaining(['psb://catalog/taxonomy', 'psb://catalog/official-blocks']),
    );

    // 默认限制与上限夹紧（最大 8 张）
    const discoverDefault = await callMcp(server, 2, 'psb_discover_blocks', {});
    expect((discoverDefault.json['items'] as unknown[]).length).toBe(6);

    const inspect = await callMcp(server, 3, 'psb_inspect_block', {
      familyId: 'swiss-editorial',
      blockId: 'about-archive-index-wall',
    });
    expect(inspect.isError).toBe(false);
    expect(inspect.json['origin']).toBe('design');
    expect(inspect.json['previewTones']).toEqual(['dark', 'light']);
    expect((inspect.json['variants'] as unknown[]).length).toBeGreaterThanOrEqual(1);

    const images = inspect.content.filter((c) => c.type === 'image');
    expect(images).toHaveLength(2);
    for (const img of images) {
      expect(img.mimeType).toBe('image/webp');
      const meta = await sharp(Buffer.from(img.data!, 'base64')).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.width ?? 0).toBeLessThanOrEqual(640);
    }
  }, 60_000);

  it('psb_query_library 返回量化筛选结果、无 GPS 字段与联系表 WebP ImageContent；psb_curate_media 批量更新且原片只读', async () => {
    const root = await makeTempV2Site('mcp-query-curate');
    const assets: Asset[] = [];
    for (let i = 0; i < 12; i += 1) {
      const id = `01JD8Q2W3X4Y5Z6A7B8C9QA${String(i + 1).padStart(3, '0')}`;
      const sha = shaHex(id);
      const isPicked = i < 6;
      const w = i % 2 === 0 ? 1600 : 1000;
      const h = i % 2 === 0 ? 1000 : 1500;
      const origPath = join(root, 'assets', 'originals', `${sha}.jpg`);
      await mkdir(join(origPath, '..'), { recursive: true });
      await writeFile(origPath, `ORIGINAL-${id}`, 'utf8');

      const pubPath = join(root, 'assets', 'public', sha, '480.webp');
      await mkdir(join(pubPath, '..'), { recursive: true });
      const webpBuf = await sharp({
        create: {
          width: 480,
          height: i % 2 === 0 ? 300 : 720,
          channels: 3,
          background: { r: 30 + i * 15, g: 50 + i * 10, b: 90 },
        },
      })
        .webp({ quality: 80 })
        .toBuffer();
      await writeFile(pubPath, webpBuf);

      assets.push({
        id,
        sha256: sha,
        bytes: 1234,
        mime: 'image/jpeg',
        width: w,
        height: h,
        originalPath: `assets/originals/${sha}.jpg`,
        importedAt: FIXED_NOW.toISOString(),
        title: `样片-${i + 1}`,
        text: {},
        rating: isPicked ? 4 : 2,
        pickFlag: isPicked ? 'picked' : 'unflagged',
        exif: {
          capturedAt: '2026-10-18T12:00:00.000Z',
          camera: i < 6 ? 'LEICA M11' : 'RICOH GR III',
          lens: '35mm',
          focalLength: '35mm',
          aperture: 'f/2',
          shutter: '1/250s',
          iso: 100,
          location: null,
          readOk: true,
        },
        params: [],
      });
    }
    await writeFile(join(root, 'content', 'assets.json'), JSON.stringify(assets, null, 2), 'utf8');

    const server = makeMcpCtxServer(root);

    const queried = await callMcp(server, 1, 'psb_query_library', {
      minRating: 4,
      pickFlag: 'picked',
      camera: 'leica',
      pageSize: 12,
    });
    expect(queried.isError).toBe(false);
    expect(queried.json['totalMatched']).toBe(6);
    const cs = queried.json['contactSheet'] as { frameCount: number; cells: { badge: string }[] };
    expect(cs.frameCount).toBe(6);
    expect(cs.cells[0]?.badge).toBe('#01');
    expect(cs.cells[5]?.badge).toBe('#06');
    for (const item of queried.json['assets'] as Array<{ exif?: Record<string, unknown> }>) {
      expect(item.exif?.['location']).toBeUndefined();
    }

    const sheetImg = queried.content.find((c) => c.type === 'image');
    expect(sheetImg?.mimeType).toBe('image/webp');
    const sheetMeta = await sharp(Buffer.from(sheetImg!.data!, 'base64')).metadata();
    expect(sheetMeta.format).toBe('webp');

    const targetId = assets[6]!.id;
    const targetSha = assets[6]!.sha256;
    const origBytesBefore = await readFile(
      join(root, 'assets', 'originals', `${targetSha}.jpg`),
      'utf8',
    );

    const curated = await callMcp(server, 2, 'psb_curate_media', {
      updates: [
        {
          assetId: targetId,
          rating: 5,
          pickFlag: 'picked',
          rotation: 90,
          focalPoint: { x: 0.25, y: 0.75 },
          title: '精选主图',
          text: { zh: '暮色街角' },
        },
      ],
      noCommit: true,
    });
    expect(curated.isError).toBe(false);
    expect(curated.json['updatedCount']).toBe(1);

    const origBytesAfter = await readFile(
      join(root, 'assets', 'originals', `${targetSha}.jpg`),
      'utf8',
    );
    expect(origBytesAfter).toBe(origBytesBefore);

    const storedAssets = JSON.parse(
      await readFile(join(root, 'content', 'assets.json'), 'utf8'),
    ) as Asset[];
    const updated = storedAssets.find((a) => a.id === targetId);
    expect(updated).toMatchObject({
      rating: 5,
      pickFlag: 'picked',
      rotation: 90,
      focalPoint: { x: 0.25, y: 0.75 },
      title: '精选主图',
      text: { zh: '暮色街角' },
    });
  });

  it('psb_import_and_rescan 剥离 GPS 并保护既有 assets/originals/ 原片只读', async () => {
    const root = await makeTempV2Site('mcp-import-rescan');
    const importDir = await freshDir('mcp-import-src');
    createdDirs.push(importDir);

    // 1. 准备一张带相机 EXIF 与 GPS 坐标的 JPEG
    const gpsPhotoPath = join(importDir, 'tokyo-gps.jpg');
    await sharpWithExif({
      create: { width: 1200, height: 800, channels: 3, background: { r: 70, g: 95, b: 120 } },
    })
      .withExif({
        IFD0: { Make: 'NIKON', Model: 'Zf' },
        IFD2: { LensModel: 'NIKKOR Z 40mm f/2', ISOSpeedRatings: '200' },
        IFD3: {
          GPSLatitudeRef: 'N',
          GPSLatitude: '35/1 40/1 0/1',
          GPSLongitudeRef: 'E',
          GPSLongitude: '139/1 45/1 0/1',
        },
      })
      .jpeg()
      .toFile(gpsPhotoPath);

    // 2. 预置一条缺 EXIF 的老资产（原片已在 assets/originals/，验证补扫不改动原片）
    const existingBuf = await sharpWithExif({
      create: { width: 900, height: 600, channels: 3, background: { r: 120, g: 100, b: 80 } },
    })
      .withExif({
        IFD0: { Make: 'SONY', Model: 'A7CII' },
        IFD3: {
          GPSLatitudeRef: 'N',
          GPSLatitude: '31/1 14/1 0/1',
          GPSLongitudeRef: 'E',
          GPSLongitude: '121/1 28/1 0/1',
        },
      })
      .jpeg()
      .toBuffer();
    const existingSha = createHash('sha256').update(existingBuf).digest('hex');
    const existingOriginal = join(root, 'assets', 'originals', `${existingSha}.jpg`);
    await mkdir(join(existingOriginal, '..'), { recursive: true });
    await writeFile(existingOriginal, existingBuf);

    const existingId = '01JD8Q2W3X4Y5Z6A7B8C9EX001';
    const seedAssets: Asset[] = [
      {
        id: existingId,
        sha256: existingSha,
        bytes: existingBuf.byteLength,
        mime: 'image/jpeg',
        width: 900,
        height: 600,
        originalPath: `assets/originals/${existingSha}.jpg`,
        importedAt: FIXED_NOW.toISOString(),
        title: 'old-photo',
        text: {},
        exif: null,
        params: [],
      },
    ];
    await writeFile(
      join(root, 'content', 'assets.json'),
      JSON.stringify(seedAssets, null, 2),
      'utf8',
    );
    const existingStatBefore = await stat(existingOriginal);

    const server = makeMcpCtxServer(root);
    const result = await callMcp(server, 1, 'psb_import_and_rescan', {
      directory: importDir,
      rescanExif: true,
      noCommit: true,
    });
    expect(result.isError).toBe(false);
    expect((result.json['imported'] as unknown[]).length).toBe(1);
    expect(result.json['rescanned']).toMatchObject({
      updated: 1,
      updatedIds: [existingId],
    });

    const existingStatAfter = await stat(existingOriginal);
    expect(existingStatAfter.mtimeMs).toBe(existingStatBefore.mtimeMs);
    expect(await readFile(existingOriginal)).toEqual(existingBuf);

    // 重复导入同目录时既有原片保持只读且被判为 duplicate 跳过
    const dupResult = await callMcp(server, 2, 'psb_import_and_rescan', {
      directory: importDir,
      noCommit: true,
    });
    expect(dupResult.isError).toBe(false);
    expect(dupResult.json['imported']).toEqual([]);
    expect(dupResult.json['skipped']).toEqual(
      expect.arrayContaining([expect.objectContaining({ reason: 'duplicate' })]),
    );

    const storedAssets = JSON.parse(
      await readFile(join(root, 'content', 'assets.json'), 'utf8'),
    ) as Asset[];
    expect(storedAssets).toHaveLength(2);
    for (const asset of storedAssets) {
      expect(asset.exif?.readOk).toBe(true);
      expect(asset.exif?.location).toBeNull();
    }
  });

  it('psb_custom_block_studio 支持 list / read / audit，并返回精确 1-based 行列号', async () => {
    const root = await makeTempV2Site('mcp-custom-block-studio');
    const blockDir = join(root, 'blocks', 'custom-hero', '1.0.0');
    await mkdir(blockDir, { recursive: true });
    await writeFile(
      join(blockDir, 'block.json'),
      JSON.stringify(
        {
          manifestVersion: 1,
          renderContractVersion: 3,
          id: 'custom-hero',
          version: '1.0.0',
          category: 'hero',
          name: { 'zh-CN': '自定义头图', en: 'Custom Hero' },
          pageKinds: ['home'],
          inputs: [],
          variants: [
            {
              id: 'default',
              name: { 'zh-CN': '默认', en: 'Default' },
              files: {
                html: { path: 'index.html' },
                css: { path: 'style.css' },
                script: { path: 'script.mjs' },
              },
            },
          ],
        },
        null,
        2,
      ),
      'utf8',
    );
    await writeFile(join(blockDir, 'index.html'), '<section><h1>Hi</h1></section>', 'utf8');
    await writeFile(join(blockDir, 'style.css'), '.wrap { color: var(--psb-ink); }', 'utf8');
    await writeFile(
      join(blockDir, 'script.mjs'),
      'export function init({ root }) {\n  root.dataset.ready = "1";\n}',
      'utf8',
    );

    const server = makeMcpCtxServer(root);

    const listed = await callMcp(server, 1, 'psb_custom_block_studio', { action: 'list' });
    expect(listed.isError).toBe(false);
    expect(listed.json['blocks']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ blockId: 'custom-hero', hasScript: true }),
      ]),
    );

    const readRes = await callMcp(server, 2, 'psb_custom_block_studio', {
      action: 'read',
      blockId: 'custom-hero',
    });
    expect(readRes.isError).toBe(false);
    expect(readRes.json['files']).toMatchObject({
      html: '<section><h1>Hi</h1></section>',
    });

    const cleanAudit = await callMcp(server, 3, 'psb_custom_block_studio', {
      action: 'audit',
      blockId: 'custom-hero',
    });
    expect(cleanAudit.isError).toBe(false);
    expect(cleanAudit.json['passed']).toBe(true);

    const inlineAudit = await callMcp(server, 4, 'psb_custom_block_studio', {
      action: 'audit',
      css: [
        '.wrap { color: var(--psb-ink); }',
        '  @import url("x.css");',
        '@font-face { font-family: "F"; }',
        '.box {',
        '  position: fixed;',
        '}',
      ].join('\n'),
      script: ['export function init() {', '  fetch("/leak");', '}'].join('\n'),
    });
    expect(inlineAudit.isError).toBe(false);
    expect(inlineAudit.json['passed']).toBe(false);
    const cssAudit = inlineAudit.json['cssAudit'] as {
      ok: boolean;
      diagnostics: Array<{ reason: string; line: number; column: number }>;
    };
    expect(cssAudit.ok).toBe(false);
    expect(cssAudit.diagnostics).toContainEqual(
      expect.objectContaining({ reason: 'at-rule-import', line: 2, column: 3 }),
    );
    expect(cssAudit.diagnostics).toContainEqual(
      expect.objectContaining({ reason: 'at-rule-font-face', line: 3, column: 1 }),
    );
    expect(cssAudit.diagnostics).toContainEqual(
      expect.objectContaining({ reason: 'position-fixed', line: 5, column: 3 }),
    );
    const scriptAudit = inlineAudit.json['scriptAudit'] as {
      ok: boolean;
      violations: Array<{ reason: string; line: number; column: number }>;
    };
    expect(scriptAudit.ok).toBe(false);
    expect(scriptAudit.violations).toContainEqual(
      expect.objectContaining({ reason: 'script-forbidden-network', line: 2, column: 3 }),
    );
  });

  it('taste-profile.ts 强制 <= 4096 字节上限，且 Studio GET/POST /api/ai/taste 端到端闭环可用', async () => {
    const tasteUnitRoot = await makeTempV2Site('taste-limit-unit');
    const oversizedNotes = '站风约束'.repeat(1200); // > 4096 bytes
    const tooLarge = await writeTasteProfile(tasteUnitRoot, {
      spacing: 'airy',
      tone: 'carbon',
      voice: 'restraint',
      watermark: 'none',
      rules: [],
      notes: oversizedNotes,
    });
    expect(tooLarge).toMatchObject({ ok: false, reason: 'too-large' });

    const okSave = await writeTasteProfile(
      tasteUnitRoot,
      {
        spacing: 'dense',
        tone: 'warm-slate',
        voice: 'narrative',
        watermark: 'footer',
        rules: ['保留胶片颗粒与暗部层次'],
      },
      () => FIXED_NOW,
    );
    expect(okSave.ok).toBe(true);
    if (okSave.ok) {
      expect(okSave.bytes).toBeLessThanOrEqual(4096);
    }
    const readBack = await readTasteProfile(tasteUnitRoot);
    expect(readBack).toMatchObject({
      spacing: 'dense',
      tone: 'warm-slate',
      voice: 'narrative',
      watermark: 'footer',
    });

    // 若盘上出现 >4096 字节的 .studio/TASTE.md，readTasteProfileOutcome 明确拒收
    await writeFile(join(tasteUnitRoot, '.studio', 'TASTE.md'), 'x'.repeat(4097), 'utf8');
    const outcome = await readTasteProfileOutcome(tasteUnitRoot);
    expect(outcome).toMatchObject({ ok: false, reason: 'too-large' });

    // 严格输入校验：非法 preferredFamilies / source / >20 条 rules 必须拒收
    expect(
      validateTasteProfileInput({
        spacing: 'airy',
        tone: 'carbon',
        voice: 'restraint',
        watermark: 'none',
        rules: [],
        preferredFamilies: [123],
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateTasteProfileInput({
        spacing: 'airy',
        tone: 'carbon',
        voice: 'restraint',
        watermark: 'none',
        rules: [],
        source: 'auto-llm',
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateTasteProfileInput({
        spacing: 'airy',
        tone: 'carbon',
        voice: 'restraint',
        watermark: 'none',
        rules: Array.from({ length: 21 }, (_, idx) => `r-${idx}`),
      }),
    ).toMatchObject({ ok: false });

    // Studio Server GET / POST /api/ai/taste
    const { server, root } = await startServerOnV2Site('taste-routes');
    try {
      initGitRepo(root);
      const openRes = await api(server, 'POST', '/api/open', { body: { root } });
      expect(openRes.json()).toMatchObject({ ok: true });

      const getHeuristic = await api(server, 'GET', '/api/ai/taste');
      expect(getHeuristic.status).toBe(200);
      const heuristicBody = getHeuristic.json() as {
        ok: boolean;
        value: ReturnType<typeof buildHeuristicTasteProfile>;
      };
      expect(heuristicBody.ok).toBe(true);
      expect(heuristicBody.value.source).toBe('heuristic');

      const postValid = await api(server, 'POST', '/api/ai/taste', {
        body: {
          spacing: 'spacious',
          tone: 'paper',
          voice: 'minimal',
          watermark: 'corner',
          rules: ['每组作品保持统一横竖画幅节奏'],
          notes: '极简纸面展陈',
          preferredFamilies: ['soft-minimal'],
        },
      });
      expect(postValid.status).toBe(200);
      expect(postValid.json()).toMatchObject({
        ok: true,
        value: {
          spacing: 'spacious',
          tone: 'paper',
          voice: 'minimal',
          watermark: 'corner',
          notes: '极简纸面展陈',
          source: 'manual',
        },
      });

      const tasteFileBytes = (await stat(join(root, '.studio', 'TASTE.md'))).size;
      expect(tasteFileBytes).toBeLessThanOrEqual(4096);

      const getSaved = await api(server, 'GET', '/api/ai/taste');
      expect(getSaved.status).toBe(200);
      expect(getSaved.json()).toMatchObject({
        ok: true,
        value: {
          spacing: 'spacious',
          tone: 'paper',
          notes: '极简纸面展陈',
          source: 'manual',
        },
      });

      const postOversize = await api(server, 'POST', '/api/ai/taste', {
        body: {
          spacing: 'airy',
          tone: 'carbon',
          voice: 'restraint',
          watermark: 'none',
          rules: [],
          notes: oversizedNotes,
        },
      });
      expect(postOversize.json()).toMatchObject({
        ok: false,
        errorKind: 'usage',
      });

      // 当盘上 .studio/TASTE.md 损坏时，GET /api/ai/taste 明确返回 usage 失败而非静默回退
      await writeFile(join(root, '.studio', 'TASTE.md'), 'not-frontmatter', 'utf8');
      const getCorrupt = await api(server, 'GET', '/api/ai/taste');
      expect(getCorrupt.json()).toMatchObject({
        ok: false,
        errorKind: 'usage',
      });
    } finally {
      await stopServer(server, root);
    }
  });
});
