/**
 * 工作台板块库 5 大类 + 细分品类智能筛选、真实深浅缩略图安全通道与实时预览弹窗验证（Slice B1-5）。
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  enMessages,
  jaMessages,
  setUiLanguage,
  zhCNMessages,
  zhTWMessages,
} from '../../../../apps/studio/src/ui/app/messages.js';
import { createHttpClient } from '../../../../apps/studio/src/ui/data/client.js';
import type { StudioClient } from '../../../../apps/studio/src/ui/data/client.js';
import { BlockEditorView } from '../../../../apps/studio/src/ui/features/page-editor/BlockEditorView.js';
import type { BlockManifestView } from '../../../../apps/studio/src/ui/features/page-editor/block-editor-model.js';
import {
  FINE_CATEGORY_TO_MAJOR,
  MAJOR_BLOCK_CATEGORIES,
  blockMatchesSearchQuery,
  buildBlockPreviewUrl,
  buildFineCategoryOptions,
  buildFineCategorySelectOptions,
  classifyBlockMajorCategory,
  countMajorBlockCategories,
  fineCategoryDisplayLabel,
  normalizeBlockFineCategory,
  normalizeBlockPreviewLocale,
  resolveSitePreviewTone,
} from '../../../../apps/studio/src/ui/features/page-editor/block-catalog-filter.js';
import {
  acquireBlockThumbUrl,
  blockThumbCacheKey,
  blockThumbRequestFor,
  buildBlockThumbPath,
  clearBlockThumbCache,
  fetchBlockThumbBlob,
  releaseBlockThumbUrl,
} from '../../../../apps/studio/src/ui/features/page-editor/block-thumb-cache.js';
import type { PageDraft } from '../../../../apps/studio/src/ui/features/page-editor/page-editor-model.js';
import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { createClientFixture } from './client-fixture.js';

const repoRoot = join(import.meta.dirname, '..', '..', '..', '..');
const styleFamiliesRoot = join(repoRoot, 'apps', 'site-runtime', 'style-families');

function makeBlock(input: {
  blockId: string;
  familyId?: string;
  category?: string;
  origin?: 'official' | 'project';
  zhName?: string;
  enName?: string;
  variants?: readonly { readonly id: string; readonly name: Readonly<Record<string, string>> }[];
}): BlockManifestView {
  const familyId = input.familyId ?? 'swiss-editorial';
  const origin = input.origin ?? 'official';
  const manifestBase = {
    id: input.blockId,
    version: '1.0.0',
    styleFamilyId: familyId,
    pageKinds: ['home', 'gallery', 'about', 'detail-preset', 'custom'] as (
      'home' | 'gallery' | 'about' | 'detail-preset' | 'custom'
    )[],
    name: {
      'zh-CN': input.zhName ?? input.blockId,
      en: input.enName ?? input.blockId,
    },
    inputs: [],
    variants: input.variants ?? [{ id: 'default', name: { 'zh-CN': '默认', en: 'Default' } }],
  };
  return {
    origin,
    ...(origin === 'official'
      ? { family: { id: familyId, version: '1.0.0', digest: `sha256:${familyId}` } }
      : {}),
    blockId: input.blockId,
    version: '1.0.0',
    digest: `sha256:${input.blockId}`,
    manifest:
      input.category === undefined ? manifestBase : { ...manifestBase, category: input.category },
  };
}

function makeReadyDraft(title = '测试页'): PageDraft {
  return {
    title,
    intro: '',
    introLocales: { 'zh-CN': '' },
    withdrawn: false,
    modules: [],
    layout: {
      mode: 'blocks',
      pageHeading: 'auto',
      chrome: {
        navigation: 'auto',
        footer: 'auto',
      },
      blocks: [],
    },
  };
}

afterEach(() => {
  setUiLanguage('zh-CN');
  clearBlockThumbCache();
  vi.restoreAllMocks();
});

describe('全量 587 板块 5 大类归类与 4 语覆盖校验', () => {
  it('swiss-editorial 与 soft-minimal 全部真实板块的 category 100% 命中映射表与四语字典', async () => {
    const families = ['swiss-editorial', 'soft-minimal'] as const;
    const loadedBlocks: BlockManifestView[] = [];

    for (const familyId of families) {
      const blocksDir = join(styleFamiliesRoot, familyId, 'blocks');
      const blockDirs = await readdir(blocksDir, { withFileTypes: true });
      for (const entry of blockDirs) {
        if (!entry.isDirectory()) continue;
        const versionEntries = await readdir(join(blocksDir, entry.name), { withFileTypes: true });
        const versionDir = versionEntries.find((v) => v.isDirectory())?.name ?? '1.0.0';
        const manifestRaw = await readFile(
          join(blocksDir, entry.name, versionDir, 'block.json'),
          'utf8',
        );
        const parsed = JSON.parse(manifestRaw) as {
          id: string;
          version: string;
          styleFamilyId: string;
          category?: string;
          name: Record<string, string>;
        };
        const fine = (parsed.category ?? '').trim().toLowerCase();
        expect(
          FINE_CATEGORY_TO_MAJOR[fine],
          `${familyId}/${parsed.id} category "${fine}" missing in FINE_CATEGORY_TO_MAJOR`,
        ).toBeDefined();
        expect(
          zhCNMessages.blockPicker.fineCategories[
            fine as keyof typeof zhCNMessages.blockPicker.fineCategories
          ],
          `zh-CN missing fine category "${fine}"`,
        ).toBeDefined();
        expect(
          zhTWMessages.blockPicker.fineCategories[
            fine as keyof typeof zhTWMessages.blockPicker.fineCategories
          ],
          `zh-TW missing fine category "${fine}"`,
        ).toBeDefined();
        expect(
          enMessages.blockPicker.fineCategories[
            fine as keyof typeof enMessages.blockPicker.fineCategories
          ],
          `en missing fine category "${fine}"`,
        ).toBeDefined();
        expect(
          jaMessages.blockPicker.fineCategories[
            fine as keyof typeof jaMessages.blockPicker.fineCategories
          ],
          `ja missing fine category "${fine}"`,
        ).toBeDefined();

        loadedBlocks.push(
          makeBlock({
            blockId: parsed.id,
            familyId,
            category: fine,
            zhName: parsed.name['zh-CN'] ?? parsed.id,
            enName: parsed.name['en'] ?? parsed.id,
          }),
        );
      }
    }

    expect(loadedBlocks.length).toBeGreaterThanOrEqual(580);
    const counts = countMajorBlockCategories(loadedBlocks);
    expect(counts.all).toBe(loadedBlocks.length);
    expect(counts.opening + counts.gallery + counts.narrative + counts.detail).toBe(
      loadedBlocks.length,
    );
    expect(counts.opening).toBeGreaterThan(0);
    expect(counts.gallery).toBeGreaterThan(0);
    expect(counts.narrative).toBeGreaterThan(0);
    expect(counts.detail).toBeGreaterThan(0);
  });
});

describe('细分品类动态收窄、页面类型智能排序与全语种检索', () => {
  const sampleBlocks: readonly BlockManifestView[] = [
    makeBlock({
      blockId: 'hero-01',
      category: 'hero',
      zhName: '暗房开幕',
      enName: 'Darkroom Hero',
    }),
    makeBlock({
      blockId: 'waterfall-01',
      familyId: 'soft-minimal',
      category: 'waterfall',
      zhName: '柔弧瀑布流',
      enName: 'Soft Waterfall',
    }),
    makeBlock({
      blockId: 'scroll-01',
      category: 'scroll-story',
      zhName: '胶片卷轴叙事',
      enName: 'Film Scroll Story',
    }),
    makeBlock({
      blockId: 'detail-01',
      category: 'detail',
      zhName: '双栏作品详情',
      enName: 'Split Work Detail',
    }),
    makeBlock({
      blockId: 'about-01',
      category: 'about',
      zhName: '摄影师简历',
      enName: 'Photographer Bio',
    }),
    makeBlock({
      blockId: 'custom-qa',
      origin: 'project',
      familyId: 'project',
      category: 'custom-faq',
      zhName: '常见问题折叠',
      enName: 'Custom FAQ',
    }),
  ];

  it('按大类动态收窄细分品类并精准统计数量', () => {
    const allOpts = buildFineCategoryOptions(
      sampleBlocks,
      'all',
      'custom',
      zhCNMessages.blockPicker.fineCategories,
    );
    expect(allOpts.map((o) => o.id)).toContain('waterfall');
    expect(allOpts.map((o) => o.id)).toContain('scroll-story');
    expect(allOpts.map((o) => o.id)).toContain('custom-faq');

    const narrativeOpts = buildFineCategoryOptions(
      sampleBlocks,
      'narrative',
      'custom',
      zhCNMessages.blockPicker.fineCategories,
    );
    expect(narrativeOpts).toHaveLength(1);
    expect(narrativeOpts[0]?.id).toBe('scroll-story');
    expect(narrativeOpts[0]?.count).toBe(1);
    expect(narrativeOpts[0]?.label).toBe('滚动叙事');
  });

  it('编辑 detail-preset / about / home 页面时把兼容细分品类置顶并标 recommended', () => {
    const detailOpts = buildFineCategoryOptions(
      sampleBlocks,
      'all',
      'detail-preset',
      zhCNMessages.blockPicker.fineCategories,
    );
    expect(detailOpts[0]?.id).toBe('detail');
    expect(detailOpts[0]?.recommended).toBe(true);

    const aboutOpts = buildFineCategoryOptions(
      sampleBlocks,
      'all',
      'about',
      zhCNMessages.blockPicker.fineCategories,
    );
    expect(aboutOpts[0]?.id).toBe('about');
    expect(aboutOpts[0]?.recommended).toBe(true);

    const homeOpts = buildFineCategoryOptions(
      sampleBlocks,
      'all',
      'home',
      zhCNMessages.blockPicker.fineCategories,
    );
    expect(homeOpts[0]?.id).toBe('hero');
    expect(homeOpts[0]?.recommended).toBe(true);
  });

  it('未知自定义品类与空品类安全回落且不报错', () => {
    const unknownBlock = makeBlock({ blockId: 'custom-misc', origin: 'project' });
    expect(normalizeBlockFineCategory(unknownBlock)).toBe('other');
    expect(classifyBlockMajorCategory(unknownBlock)).toBe('gallery');
    expect(fineCategoryDisplayLabel('other', zhCNMessages.blockPicker.fineCategories)).toBe(
      '其他板块',
    );
    expect(fineCategoryDisplayLabel('custom-faq', zhCNMessages.blockPicker.fineCategories)).toBe(
      'custom-faq',
    );
  });

  it('关键词搜索同时命中中文名、英文名、细分品类中文名、原英文 slug 与板块 ID', () => {
    const fine = zhCNMessages.blockPicker.fineCategories;
    const major = zhCNMessages.blockPicker.majorCategories;
    const target = sampleBlocks[1]!; // waterfall-01

    expect(blockMatchesSearchQuery(target, '柔弧瀑布流', fine, major)).toBe(true);
    expect(blockMatchesSearchQuery(target, 'soft waterfall', fine, major)).toBe(true);
    expect(blockMatchesSearchQuery(target, '瀑布流', fine, major)).toBe(true);
    expect(blockMatchesSearchQuery(target, 'waterfall', fine, major)).toBe(true);
    expect(blockMatchesSearchQuery(target, 'waterfall-01', fine, major)).toBe(true);
    expect(blockMatchesSearchQuery(target, '画廊与图文', fine, major)).toBe(true);
    expect(blockMatchesSearchQuery(target, 'scroll-story', fine, major)).toBe(false);
  });
});

describe('深浅配色映射、鉴权安全缩略图缓存与实时预览 URL', () => {
  it('resolveSitePreviewTone 将 paper/pure 映射为 light，darkroom/cinema/缺省映射为 dark', () => {
    expect(resolveSitePreviewTone('paper')).toBe('light');
    expect(resolveSitePreviewTone('pure')).toBe('light');
    expect(resolveSitePreviewTone('darkroom')).toBe('dark');
    expect(resolveSitePreviewTone('cinema')).toBe('dark');
    expect(resolveSitePreviewTone(undefined)).toBe('dark');
  });

  it('buildBlockPreviewUrl 严格符合 /api/blocks/preview 契约且绝不携带 token', () => {
    const block = makeBlock({
      blockId: 'se-hero-01',
      familyId: 'swiss-editorial',
      category: 'hero',
      variants: [
        { id: 'default', name: { 'zh-CN': '默认' } },
        { id: 'split', name: { 'zh-CN': '双栏' } },
      ],
    });
    const url = buildBlockPreviewUrl(block, {
      variantId: 'split',
      tone: 'light',
      locale: 'zh-CN',
      buttonKit: 'sm-kit-03',
    });
    expect(url).toBe(
      '/api/blocks/preview/swiss-editorial/se-hero-01/1.0.0?variant=split&tone=light&locale=zh-CN&buttonKit=sm-kit-03&origin=official',
    );
    expect(url).not.toContain('token');

    const projectBlock = makeBlock({
      blockId: 'my-card',
      origin: 'project',
      familyId: 'project',
      category: 'about',
    });
    const projectUrl = buildBlockPreviewUrl(projectBlock, {
      tone: 'dark',
      locale: 'en',
    });
    expect(projectUrl).toBe(
      '/api/blocks/preview/project/my-card/1.0.0?tone=dark&locale=en&origin=project',
    );
  });

  it('normalizeBlockPreviewLocale 与 buildBlockPreviewUrl 将任意 BCP-47 语言归一化为四语之一避免 400', () => {
    expect(normalizeBlockPreviewLocale('en-US')).toBe('en');
    expect(normalizeBlockPreviewLocale('EN-gb')).toBe('en');
    expect(normalizeBlockPreviewLocale('zh-HK')).toBe('zh-TW');
    expect(normalizeBlockPreviewLocale('zh-Hant-TW')).toBe('zh-TW');
    expect(normalizeBlockPreviewLocale('zh-Hans')).toBe('zh-CN');
    expect(normalizeBlockPreviewLocale('ja-JP')).toBe('ja');
    expect(normalizeBlockPreviewLocale('fr')).toBe('zh-CN');
    expect(normalizeBlockPreviewLocale('')).toBe('zh-CN');

    const block = makeBlock({
      blockId: 'se-hero-01',
      familyId: 'swiss-editorial',
      category: 'hero',
    });
    expect(buildBlockPreviewUrl(block, { tone: 'dark', locale: 'en-US' })).toContain('locale=en');
    expect(buildBlockPreviewUrl(block, { tone: 'dark', locale: 'zh-HK' })).toContain(
      'locale=zh-TW',
    );
    expect(buildBlockPreviewUrl(block, { tone: 'dark', locale: 'ja-JP' })).toContain('locale=ja');
    expect(buildBlockPreviewUrl(block, { tone: 'dark', locale: 'fr' })).toContain('locale=zh-CN');
  });

  it('createHttpClient.blockThumb 通过请求头带 x-psb-token 取二进制，404 返回 null', async () => {
    const calls: Array<{ url: string; token: string | null }> = [];
    const mockFetch: typeof fetch = (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      calls.push({ url, token: headers.get('x-psb-token') });
      if (url.includes('missing')) {
        return Promise.resolve(new Response(null, { status: 404 }));
      }
      return Promise.resolve(
        new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { 'content-type': 'image/webp' },
        }),
      );
    };

    const client = createHttpClient({ fetchImpl: mockFetch, token: 'secret-tok' });
    const blob = await client.blockThumb?.({
      familyId: 'swiss-editorial',
      blockId: 'se-hero-01',
      version: '1.0.0',
      tone: 'dark',
      origin: 'official',
    });
    expect(blob).not.toBeNull();
    expect(blob?.size).toBe(4);
    expect(calls[0]?.url).toBe(
      '/api/blocks/thumb/swiss-editorial/se-hero-01/1.0.0?tone=dark&origin=official',
    );
    expect(calls[0]?.url).not.toContain('secret-tok');
    expect(calls[0]?.token).toBe('secret-tok');

    const missing = await client.blockThumb?.({
      familyId: 'swiss-editorial',
      blockId: 'missing',
      version: '1.0.0',
      tone: 'light',
      origin: 'official',
    });
    expect(missing).toBeNull();
  });

  it('acquireBlockThumbUrl 对并发请求去重、创建 ObjectURL 并在清理时 revokeObjectURL', async () => {
    const created: string[] = [];
    const revoked: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:psb-thumb-${String(created.length + 1)}`;
      created.push(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
      revoked.push(url);
    });

    const blockThumb = vi.fn(() =>
      Promise.resolve(new Blob([new Uint8Array([9, 8, 7])], { type: 'image/webp' })),
    );
    const mockClient = { blockThumb } as unknown as StudioClient;
    const req = blockThumbRequestFor(
      makeBlock({ blockId: 'se-01', familyId: 'swiss-editorial', category: 'hero' }),
      'dark',
    );

    const [u1, u2] = await Promise.all([
      acquireBlockThumbUrl(mockClient, req),
      acquireBlockThumbUrl(mockClient, req),
    ]);
    expect(u1).toBe('blob:psb-thumb-1');
    expect(u2).toBe('blob:psb-thumb-1');
    expect(blockThumb).toHaveBeenCalledTimes(1);

    const key = blockThumbCacheKey(req);
    releaseBlockThumbUrl(key);
    releaseBlockThumbUrl(key);
    clearBlockThumbCache();
    expect(revoked).toEqual(['blob:psb-thumb-1']);
  });

  it('fetchBlockThumbBlob 在无 client 时通过同源 fetch 回退且 404 返回 null', async () => {
    const req = {
      familyId: 'soft-minimal',
      blockId: 'sm-01',
      version: '1.0.0',
      tone: 'light' as const,
      origin: 'official' as const,
    };
    expect(buildBlockThumbPath(req)).toBe(
      '/api/blocks/thumb/soft-minimal/sm-01/1.0.0?tone=light&origin=official',
    );
    const notFoundFetch: typeof fetch = () => Promise.resolve(new Response(null, { status: 404 }));
    await expect(fetchBlockThumbBlob(undefined, req, notFoundFetch)).resolves.toBeNull();
  });

  it('clearBlockThumbCache 使在途请求失效且失败 null 缓存过期后可重试', async () => {
    clearBlockThumbCache();
    vi.useFakeTimers();
    const created: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:epoch-${String(created.length + 1)}`;
      created.push(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    let resolveSlow!: (blob: Blob | null) => void;
    const slowPromise = new Promise<Blob | null>((resolve) => {
      resolveSlow = resolve;
    });
    const req = blockThumbRequestFor(
      makeBlock({ blockId: 'se-epoch', familyId: 'swiss-editorial', category: 'hero' }),
      'dark',
    );
    const slowClient = { blockThumb: vi.fn(() => slowPromise) } as unknown as StudioClient;
    const inFlight = acquireBlockThumbUrl(slowClient, req);
    clearBlockThumbCache();
    resolveSlow(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }));
    await expect(inFlight).resolves.toBeNull();
    expect(created).toHaveLength(0);

    const flaky = vi
      .fn<() => Promise<Blob | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(new Blob([new Uint8Array([4, 5, 6])], { type: 'image/webp' }));
    const flakyClient = { blockThumb: flaky } as unknown as StudioClient;
    await expect(acquireBlockThumbUrl(flakyClient, req)).resolves.toBeNull();
    expect(flaky).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(16_000);
    await expect(acquireBlockThumbUrl(flakyClient, req)).resolves.toBe('blob:epoch-1');
    expect(flaky).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
    clearBlockThumbCache();
  });

  it('失败 null 条目不占用引用计数，过期重试转正后不会被前序 null 消费者误释放', async () => {
    clearBlockThumbCache();
    vi.useFakeTimers();
    const created: string[] = [];
    const revoked: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:retry-${String(created.length + 1)}`;
      created.push(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
      revoked.push(String(url));
    });

    const flaky = vi
      .fn<() => Promise<Blob | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(new Blob([new Uint8Array([7, 8, 9])], { type: 'image/webp' }));
    const client = { blockThumb: flaky } as unknown as StudioClient;
    const req = blockThumbRequestFor(
      makeBlock({ blockId: 'se-retry-ref', familyId: 'swiss-editorial', category: 'hero' }),
      'dark',
    );
    const key = blockThumbCacheKey(req);

    // 首次失败返回 null，即使多次命中也不持有 ObjectURL 引用
    await expect(acquireBlockThumbUrl(client, req)).resolves.toBeNull();
    await expect(acquireBlockThumbUrl(client, req)).resolves.toBeNull();
    expect(flaky).toHaveBeenCalledTimes(1);

    // 超过失败缓存 TTL 后重试拿到真实 blob URL（refCount = 1）
    vi.advanceTimersByTime(16_000);
    await expect(acquireBlockThumbUrl(client, req)).resolves.toBe('blob:retry-1');
    expect(flaky).toHaveBeenCalledTimes(2);

    // 填充足够多空闲条目触发 LRU 检查：正在持有的 blob:retry-1 不得被回收
    const fillClient = {
      blockThumb: vi.fn(() =>
        Promise.resolve(new Blob([new Uint8Array([1])], { type: 'image/webp' })),
      ),
    } as unknown as StudioClient;
    for (let i = 0; i < 165; i += 1) {
      const fillReq = blockThumbRequestFor(
        makeBlock({
          blockId: `se-fill-${String(i)}`,
          familyId: 'swiss-editorial',
          category: 'hero',
        }),
        'dark',
      );
      await acquireBlockThumbUrl(fillClient, fillReq);
      releaseBlockThumbUrl(blockThumbCacheKey(fillReq));
    }
    expect(revoked).not.toContain('blob:retry-1');

    // 真正释放后清理才会回收 blob:retry-1
    releaseBlockThumbUrl(key);
    clearBlockThumbCache();
    expect(revoked).toContain('blob:retry-1');
    vi.useRealTimers();
  });

  it('超过 160 张并发持有时不会在待唤醒消费者的 refCount 递增前提前回收其新生成的 blob URL', async () => {
    clearBlockThumbCache();
    const created: string[] = [];
    const revoked: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:cap-${String(created.length + 1)}`;
      created.push(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
      revoked.push(String(url));
    });

    const instantClient = {
      blockThumb: vi.fn(() =>
        Promise.resolve(new Blob([new Uint8Array([1, 2])], { type: 'image/webp' })),
      ),
    } as unknown as StudioClient;

    // 先挂载并持有 160 张活跃缩略图（全部 refCount = 1，缓存已满）
    const activeKeys: string[] = [];
    for (let i = 0; i < 160; i += 1) {
      const req = blockThumbRequestFor(
        makeBlock({
          blockId: `se-mounted-${String(i)}`,
          familyId: 'swiss-editorial',
          category: 'hero',
        }),
        'dark',
      );
      await acquireBlockThumbUrl(instantClient, req);
      activeKeys.push(blockThumbCacheKey(req));
    }

    // 紧接着并发加载第 161、162 张缩略图：两者在同一微任务批先后写入缓存并递增 refCount，
    // 第 161 张触发 LRU 检查时不得提前吊销正在等待唤醒的第 162 张 blob URL
    let resolve161!: (blob: Blob | null) => void;
    let resolve162!: (blob: Blob | null) => void;
    const req161 = blockThumbRequestFor(
      makeBlock({ blockId: 'se-mounted-161', familyId: 'swiss-editorial', category: 'hero' }),
      'dark',
    );
    const req162 = blockThumbRequestFor(
      makeBlock({ blockId: 'se-mounted-162', familyId: 'swiss-editorial', category: 'hero' }),
      'dark',
    );
    const p161 = acquireBlockThumbUrl(
      {
        blockThumb: () => new Promise<Blob | null>((r) => (resolve161 = r)),
      } as unknown as StudioClient,
      req161,
    );
    const p162 = acquireBlockThumbUrl(
      {
        blockThumb: () => new Promise<Blob | null>((r) => (resolve162 = r)),
      } as unknown as StudioClient,
      req162,
    );

    resolve161(new Blob([new Uint8Array([3])], { type: 'image/webp' }));
    resolve162(new Blob([new Uint8Array([4])], { type: 'image/webp' }));
    const [url161, url162] = await Promise.all([p161, p162]);

    expect(url161).not.toBeNull();
    expect(url162).not.toBeNull();
    expect(revoked).not.toContain(url161);
    expect(revoked).not.toContain(url162);

    for (const k of activeKeys) releaseBlockThumbUrl(k);
    releaseBlockThumbUrl(blockThumbCacheKey(req161));
    releaseBlockThumbUrl(blockThumbCacheKey(req162));
    clearBlockThumbCache();
  });
});

describe('BlockEditorView SSR 渲染 5 大类胶囊、细分下拉与深浅缩略图容器', () => {
  it('渲染 5 大类胶囊、细分品类下拉与本地化品类标签，并在 paper 配色下输出 light 缩略图口径', () => {
    const blocks: readonly BlockManifestView[] = [
      makeBlock({
        blockId: 'se-hero-01',
        category: 'hero',
        zhName: '暗房开幕',
        enName: 'Darkroom Hero',
      }),
      makeBlock({
        blockId: 'sm-wf-01',
        familyId: 'soft-minimal',
        category: 'waterfall',
        zhName: '瀑布流画廊',
      }),
      makeBlock({ blockId: 'se-sc-01', category: 'scroll-story', zhName: '胶片卷轴' }),
      makeBlock({ blockId: 'se-dt-01', category: 'detail', zhName: '单品详情' }),
    ];
    const draft = makeReadyDraft();
    const html = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: { status: 'ready', draft, saved: draft, saving: false, outcome: null },
        client: createClientFixture(),
        options: {
          pageId: 'page-home',
          locale: 'zh-CN',
          pages: [
            {
              id: 'page-home',
              kind: 'home',
              title: '首页',
              intro: {},
              inNavigation: true,
              order: 0,
              parentId: null,
              withdrawn: false,
            },
          ],
          works: [],
          collections: [],
          assets: [],
        },
        blocks,
        compositions: [],
        catalogStatus: 'ready',
        siteTheme: { palette: 'paper', buttonKit: 'sm-kit-01' },
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
      }),
    );

    expect(html).toContain('data-psb="block-major-categories"');
    for (const major of MAJOR_BLOCK_CATEGORIES) {
      expect(html).toContain(`data-psb="block-major-${major}"`);
      expect(html).toContain(zhCNMessages.blockPicker.majorCategories[major]);
    }
    expect(html).toContain('data-psb="block-fine-category"');
    expect(html).toContain(zhCNMessages.blockPicker.fineCategories.hero);
    expect(html).toContain(zhCNMessages.blockPicker.fineCategories.waterfall);
    expect(html).toContain(zhCNMessages.blockPicker.fineCategories['scroll-story']);
    expect(html).toContain(zhCNMessages.blockPicker.fineCategories.detail);
    expect(html).toContain('data-tone="light"');
    // SSR 无浏览器 fetch 时优雅展示回落线框 SVG
    expect(html).toContain('psb-block-schematic');
    // 首页应把推荐品类归入推荐分组（@psb/ui-kit <Select> BaseSelect.GroupLabel）
    const fineOpts = buildFineCategoryOptions(
      blocks,
      'all',
      'home',
      zhCNMessages.blockPicker.fineCategories,
    );
    const selectOpts = buildFineCategorySelectOptions(fineOpts, blocks.length, {
      allLabel: zhCNMessages.blockPicker.fineCategoryAll,
      recommendedGroup: zhCNMessages.blockPicker.fineCategoryRecommended,
      otherGroup: zhCNMessages.blockPicker.fineCategoryLabel,
    });
    expect(
      selectOpts.some((opt) => opt.group === zhCNMessages.blockPicker.fineCategoryRecommended),
    ).toBe(true);
    expect(selectOpts.some((opt) => opt.group === zhCNMessages.blockPicker.fineCategoryLabel)).toBe(
      true,
    );
  });

  it('在 darkroom 配色与 en 语种下渲染 dark 缩略图口径且零中日文泄漏', () => {
    setUiLanguage('en');
    const blocks: readonly BlockManifestView[] = [
      makeBlock({
        blockId: 'se-hero-01',
        category: 'hero',
        zhName: '暗房开幕',
        enName: 'Darkroom Hero',
      }),
      makeBlock({
        blockId: 'se-dt-01',
        category: 'detail',
        zhName: '作品详情',
        enName: 'Work Detail',
      }),
    ];
    const draft = makeReadyDraft('Work Detail');
    const html = renderToStaticMarkup(
      createElement(BlockEditorView, {
        state: { status: 'ready', draft, saved: draft, saving: false, outcome: null },
        client: createClientFixture(),
        options: {
          pageId: 'page-detail',
          locale: 'en',
          pages: [
            {
              id: 'page-detail',
              kind: 'detail-preset',
              title: 'Detail',
              intro: {},
              inNavigation: false,
              order: 1,
              parentId: null,
              withdrawn: false,
            },
          ],
          works: [],
          collections: [],
          assets: [],
        },
        blocks,
        compositions: [],
        catalogStatus: 'ready',
        siteTheme: { palette: 'darkroom', buttonKit: 'minimal-rail' },
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
      }),
    );

    expect(html).toContain('data-tone="dark"');
    expect(html).toContain(enMessages.blockPicker.majorCategories.opening);
    expect(html).toContain('Detail &amp; About');
    expect(html).toContain(enMessages.blockPicker.fineCategories.detail);
    const enFineOpts = buildFineCategoryOptions(
      blocks,
      'all',
      'detail-preset',
      enMessages.blockPicker.fineCategories,
    );
    const enSelectOpts = buildFineCategorySelectOptions(enFineOpts, blocks.length, {
      allLabel: enMessages.blockPicker.fineCategoryAll,
      recommendedGroup: enMessages.blockPicker.fineCategoryRecommended,
      otherGroup: enMessages.blockPicker.fineCategoryLabel,
    });
    expect(
      enSelectOpts.some((opt) => opt.group === enMessages.blockPicker.fineCategoryRecommended),
    ).toBe(true);
    expect(html).not.toMatch(/[\u4e00-\u9fff\u3040-\u30ff]/u);
  });
});
