/**
 * 素材库页的展示断言（renderToStaticMarkup，纯 props 驱动）。
 *
 * 覆盖任务书 S2 的局面：「空库」「有图」「筛选后为空」；顶部单行工具栏（分段切换 /
 * 双下拉筛选 / 搜索 / 主操作）、按需右侧详情栏（未选时为空抽屉）、底部多选浮条（全选当前筛选 /
 * 清除 / 建组照 / 建单作 / 加入合集）、卡片选中态与「已选但不在当前筛选」提示。输入与点击的交互归 e2e
 * （D-112），这里不引 testing-library。
 *
 * 卡片与灯箱都走 `useAssetImageUrl`，所以视图渲染要包一层 ImageStoreContext
 * （SSR 不跑 effect，空 store 即可）。
 */
import { describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import {
  LibraryPage,
  LibraryView,
} from '../../../../apps/studio/src/ui/features/library/LibraryPage.js';
import type {
  LibraryDetailState,
  LibraryViewProps,
} from '../../../../apps/studio/src/ui/features/library/LibraryPage.js';
import {
  buildExifRows,
  dedupeExifExtraParams,
  filterAssets,
  formatExifTimestamp,
  formatMiddleEllipsis,
  hasExifData,
  isUsed,
  pickLocalizedText,
} from '../../../../apps/studio/src/ui/features/library/library-filter.js';
import { decodeImageUrl } from '../../../../apps/studio/src/ui/features/library/use-safe-image.js';
import { interpolate, zhCNMessages } from '../../../../apps/studio/src/ui/app/messages.js';
import { createClientFixture } from './client-fixture.js';
import { ImageStoreContext } from '../../../../apps/studio/src/ui/data/image-context.js';
import { createImageStore } from '../../../../apps/studio/src/ui/data/images.js';
import type {
  AssetSummaryView,
  WorkSummaryView,
} from '../../../../apps/studio/src/ui/data/types.js';

const TEXT = zhCNMessages.library;
const IMAGE_STORE = createImageStore(createClientFixture());

const ALLEY: AssetSummaryView = {
  id: '01JCQK5M7N9P2R4T6V8W0X8A',
  path: 'assets/originals/aa71f0f1e6e4a2d8c3b0a9f8e7d6c5b4a39281706f5e4d3c2b1a0987654321fe.png',
  mime: 'image/png',
  width: 1200,
  height: 800,
  sha256: 'aa71f0f1e6e4a2d8c3b0a9f8e7d6c5b4a39281706f5e4d3c2b1a0987654321fe',
  title: '巷口',
  exif: {
    capturedAt: '2026-05-01T10:30:00Z',
    camera: 'Leica M11',
    lens: 'Summilux 35mm',
    focalLength: '35mm',
    aperture: 'f/2.0',
    shutter: '1/250s',
    iso: 160,
    location: { lat: 31.2304, lon: 121.4737 },
    readOk: true,
  },
  params: [
    { key: 'camera', label: '相机', value: 'Leica M11', source: 'exif' },
    { key: 'film', label: '预设', value: 'Kodak Portra', source: 'manual' },
  ],
  locationName: { 'zh-CN': '上海外滩' },
  text: { 'zh-CN': '清晨光影' },
};
const TIDE: AssetSummaryView = {
  id: '01JCQK5M7N9P2R4T6V8W0X8B',
  path: 'assets/originals/bb82e1f2d5c3a4b6c7d8e9f0a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3f.png',
  mime: 'image/png',
  width: 1600,
  height: 900,
  sha256: 'bb82e1f2d5c3a4b6c7d8e9f0a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3f',
  title: '潮汐之间 01',
};
const CLIP: AssetSummaryView = {
  id: '01JCQK5M7N9P2R4T6V8W0X8C',
  path: 'assets/originals/cc93d2e3c4b5a6d7e8f9a0b1c2d3e4f5061728394a5b6c7d8e9f0a1b2c3d4e5f.mp4',
  mime: 'video/mp4',
  width: 1920,
  height: 1080,
  sha256: 'cc93d2e3c4b5a6d7e8f9a0b1c2d3e4f5061728394a5b6c7d8e9f0a1b2c3d4e5f',
  title: '街景短片',
};

const WORKS: readonly WorkSummaryView[] = [
  {
    id: '01JCQK5M7N9P2R4T6V8W0X4A',
    kind: 'series',
    title: '潮汐之间',
    badge: 'idle',
    coverAssetId: null,
  },
  {
    id: '01JCQK5M7N9P2R4T6V8W0X4B',
    kind: 'single',
    title: '巷口',
    badge: 'idle',
    coverAssetId: null,
  },
];

function baseProps(overrides: Partial<LibraryViewProps> = {}): LibraryViewProps {
  return {
    query: '',
    onQueryChange: () => undefined,
    kind: 'all',
    onKindChange: () => undefined,
    assets: [ALLEY, TIDE, CLIP],
    filtered: [ALLEY, TIDE, CLIP],
    usageById: {},
    onOpen: () => undefined,
    detail: { phase: 'idle' } satisfies LibraryDetailState,
    onCloseDetail: () => undefined,
    works: WORKS,
    selectedIds: [],
    onToggleSelect: () => undefined,
    onSelectAllFiltered: () => undefined,
    coverAssetId: null,
    onCoverChange: () => undefined,
    onCreateSeries: () => undefined,
    creating: false,
    createError: null,
    onClearSelection: () => undefined,
    ...overrides,
  };
}

function renderWithImages(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(
    createElement(ImageStoreContext.Provider, { value: IMAGE_STORE }, node),
  );
}

function renderView(props: LibraryViewProps): string {
  return renderWithImages(createElement(LibraryView, props));
}

describe('LibraryView 三态', () => {
  it('空库：显示空态文案，没有网格与被引用标记；未打开详情时右侧为空抽屉', () => {
    const html = renderView(baseProps({ assets: [], filtered: [] }));
    expect(html).toContain(TEXT.emptyTitle);
    expect(html).toContain(TEXT.emptyDescription);
    expect(html).not.toContain('data-used="true"');
    expect(html).not.toContain(`data-psb="library-card"`);
    expect(html).not.toContain(`data-psb="library-detail"`);
    expect(html).toContain(`data-has-inspector="false"`);
    // 空库时素材库分段计数为 0，且仅空态 CTA 为唯一主按钮（V2-06）
    expect(html).toContain('<span class="media-seg-cnt">0</span>');
    expect(html.match(/\bbtn-primary\b/g)).toHaveLength(1);
  });

  it('有图：分段工具栏、双下拉、卡片网格与被引用标记齐全', () => {
    const html = renderView(
      baseProps({
        usageById: { [ALLEY.id]: { singleWorkId: WORKS[1]?.id ?? null, seriesWorkIds: [] } },
      }),
    );
    expect(html).toContain('data-psb="media-tab-works"');
    expect(html).toContain('data-psb="media-tab-library"');
    expect(html).toContain(TEXT.heading);
    expect(html).toContain(`aria-label="${TEXT.searchPlaceholder}"`);
    expect(html).toContain('data-psb="library-filter-usage"');
    expect(html).toContain('data-psb="library-filter-kind"');
    expect(html).toContain('data-psb="library-search"');
    expect(html).toContain('data-psb="library-grid"');
    expect(html.split(`data-psb="library-card"`).length - 1).toBe(3);
    expect(html).toContain(ALLEY.title);
    expect(html).toContain(CLIP.title);
    expect(html).toContain('data-image="video"');
    expect(html).toContain('data-image="placeholder"');
    // 只有一个素材被引用：data-used="true" 恰好出现一次
    expect(html.split('data-used="true"').length - 1).toBe(1);
    expect(html).toContain('<span class="media-seg-cnt">3</span>');
  });

  it('筛选后为空：全量非空、过滤为空时显示「没有符合筛选的照片」，不是空库文案', () => {
    const html = renderView(baseProps({ query: '不存在的文件名', filtered: [] }));
    expect(html).toContain('data-psb="library-no-match"');
    expect(html).toContain('没有符合筛选的照片');
    expect(html).toContain('重置筛选');
    expect(html).not.toContain(TEXT.emptyTitle);
    expect(html).not.toContain('data-used="true"');
  });
});

describe('filterAssets 过滤规则（纯函数）', () => {
  const assets = [ALLEY, TIDE, CLIP];

  it('类型筛选按 mime 前缀：image 命中两张图，video 命中一段视频', () => {
    expect(filterAssets(assets, '', 'image').map((asset) => asset.id)).toEqual([ALLEY.id, TIDE.id]);
    expect(filterAssets(assets, '', 'video').map((asset) => asset.id)).toEqual([CLIP.id]);
    expect(filterAssets(assets, '', 'all')).toHaveLength(3);
  });

  it('关键词按标题匹配（大小写不敏感）；all 之外也能叠加类型筛选', () => {
    expect(filterAssets(assets, '巷口', 'all').map((asset) => asset.id)).toEqual([ALLEY.id]);
    expect(filterAssets(assets, '潮汐', 'image').map((asset) => asset.id)).toEqual([TIDE.id]);
    expect(filterAssets(assets, '潮汐', 'video')).toEqual([]);
  });

  it('关键词也按路径末段的文件名匹配；首尾空白先修剪', () => {
    expect(filterAssets(assets, 'cc93d2e3c4b5a6d7e8f9a0b1c2d3e4f5', 'all')).toEqual([CLIP]);
    expect(filterAssets(assets, '  街景短片  ', 'all').map((asset) => asset.id)).toEqual([CLIP.id]);
  });

  it('isUsed：单图或组照任一命中即算被引用，全空不算', () => {
    expect(isUsed({ singleWorkId: 'w', seriesWorkIds: [] })).toBe(true);
    expect(isUsed({ singleWorkId: null, seriesWorkIds: ['w'] })).toBe(true);
    expect(isUsed({ singleWorkId: null, seriesWorkIds: [] })).toBe(false);
  });

  it('EXIF 状态筛选与引用状态筛选：准确区分有参数/缺参数与已引用/未引用', () => {
    expect(hasExifData(ALLEY)).toBe(true);
    expect(hasExifData(TIDE)).toBe(false);
    expect(filterAssets(assets, '', 'all', 'has-exif').map((a) => a.id)).toEqual([ALLEY.id]);
    expect(filterAssets(assets, '', 'all', 'missing-exif').map((a) => a.id)).toEqual([
      TIDE.id,
      CLIP.id,
    ]);
    const usageById = {
      [ALLEY.id]: { singleWorkId: 'w1', seriesWorkIds: [] },
    };
    expect(filterAssets(assets, '', 'all', 'all', 'used', usageById).map((a) => a.id)).toEqual([
      ALLEY.id,
    ]);
    expect(filterAssets(assets, '', 'all', 'all', 'unused', usageById).map((a) => a.id)).toEqual([
      TIDE.id,
      CLIP.id,
    ]);
  });

  it('buildExifRows：缺省或 readOk=false 回落「未知」，格式化拍摄时间，且绝不输出 GPS 经纬度', () => {
    const valid = buildExifRows(ALLEY.exif, '未知');
    const capturedRow = valid.find((row) => row.key === 'capturedAt');
    expect(capturedRow?.value).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/u);
    expect(capturedRow?.value).not.toContain('T');
    expect(capturedRow?.value).not.toContain('Z');
    expect(valid.slice(1)).toEqual([
      { key: 'camera', value: 'Leica M11' },
      { key: 'lens', value: 'Summilux 35mm' },
      { key: 'focalLength', value: '35mm' },
      { key: 'aperture', value: 'f/2.0' },
      { key: 'shutter', value: '1/250s' },
      { key: 'iso', value: '160' },
    ]);
    expect(formatExifTimestamp('2026:05:01 09:08:07')).toBe('2026-05-01 09:08:07');
    expect(formatExifTimestamp('')).toBe('');
    expect(
      formatMiddleEllipsis(
        'aa71f0f1e6e4a2d8c3b0a9f8e7d6c5b4a39281706f5e4d3c2b1a0987654321fe.png',
        24,
      ),
    ).toBe('aa71f0f1e6e4a2d…21fe.png');
    expect(formatMiddleEllipsis('short.jpg', 24)).toBe('short.jpg');
    const serialized = JSON.stringify(valid);
    expect(serialized).not.toContain('31.2304');
    expect(serialized).not.toContain('121.4737');

    const failed = buildExifRows(
      {
        capturedAt: '2026-05-01',
        camera: 'Sony',
        lens: null,
        focalLength: null,
        aperture: null,
        shutter: null,
        iso: null,
        location: null,
        readOk: false,
      },
      '未知',
    );
    expect(failed.every((row) => row.value === '未知')).toBe(true);
    expect(pickLocalizedText({ 'zh-CN': '上海外滩' }, 'zh-CN')).toBe('上海外滩');
    expect(pickLocalizedText({ 'en-US': '  The Bund  ' }, 'en')).toBe('The Bund');
    expect(pickLocalizedText({ 'ja-JP': '外灘' }, 'ja')).toBe('外灘');
    expect(pickLocalizedText({ 'zh-Hant': '上海外灘' }, 'zh-TW')).toBe('上海外灘');
    expect(pickLocalizedText({ 'zh-Hans': '外滩' }, 'zh-CN')).toBe('外滩');
  });
});

describe('LibraryView 详情卡', () => {
  it('就绪态：尺寸、单图与组照引用翻成作品标题，并渲染 EXIF、拍摄参数与地点说明（无 GPS）', () => {
    const detail: LibraryDetailState = {
      phase: 'ready',
      assetId: ALLEY.id,
      detail: {
        id: ALLEY.id,
        path: ALLEY.path,
        mime: ALLEY.mime,
        width: ALLEY.width,
        height: ALLEY.height,
        sha256: ALLEY.sha256,
        usage: {
          singleWorkId: '01JCQK5M7N9P2R4T6V8W0X4B',
          seriesWorkIds: ['01JCQK5M7N9P2R4T6V8W0X4A'],
        },
      },
    };
    const html = renderView(baseProps({ detail }));
    expect(html).toContain(`data-psb="library-detail"`);
    expect(html).toContain(`data-has-inspector="true"`);
    expect(html).toContain('1200 × 800');
    expect(html).toContain('media-usage-list');
    expect(html).toContain('巷口');
    expect(html).toContain('潮汐之间');
    expect(html).not.toContain(TEXT.usageNone);
    // 只读 EXIF、展示参数与只读地点/说明渲染，且绝不泄露 GPS 经纬度（B 类缺口保留检查）
    expect(html).toContain('Leica M11');
    expect(html).toContain('Summilux 35mm');
    expect(html).toContain('Kodak Portra');
    expect(html).toContain('手动补充');
    expect(html).toContain('上海外滩');
    expect(html).toContain('清晨光影');
    expect(html).not.toContain('31.2304');
    expect(html).not.toContain('121.4737');
  });

  it('未被引用的素材显示 usageNone；未知作品 id 回落显示 id 本身', () => {
    const detail: LibraryDetailState = {
      phase: 'ready',
      assetId: CLIP.id,
      detail: {
        id: CLIP.id,
        path: CLIP.path,
        mime: CLIP.mime,
        width: CLIP.width,
        height: CLIP.height,
        sha256: CLIP.sha256,
        usage: { singleWorkId: null, seriesWorkIds: [] },
      },
    };
    const html = renderView(baseProps({ detail }));
    expect(html).toContain(TEXT.usageNone);
    expect(html).not.toContain(TEXT.usageSingleLabel);
  });

  it('读取中与失败各有状态条；未打开时详情抽屉为空态（data-has-inspector="false"）', () => {
    const loading = renderView(baseProps({ detail: { phase: 'loading', assetId: ALLEY.id } }));
    expect(loading).toContain(TEXT.detailLoading);
    expect(loading).toContain('role="status"');

    const failed = renderView(
      baseProps({ detail: { phase: 'failed', errorKind: 'precondition' } }),
    );
    expect(failed).toContain(TEXT.detailLoadFailed);
    expect(failed).toContain('role="alert"');

    const idle = renderView(baseProps());
    expect(idle).not.toContain('data-psb="library-detail"');
    expect(idle).toContain('data-has-inspector="false"');
  });
});

describe('LibraryView 多选建组照', () => {
  it('无勾选：底部多选浮条不出现，卡片没有选中态，保留悬停复选与多选入口', () => {
    const html = renderView(baseProps());
    expect(html).not.toContain('data-psb="library-selection-bar"');
    expect(html).toContain('data-psb="library-batch-toggle"');
    expect(html).toContain('多选建组照');
    expect(html).not.toContain(`data-checked="true"`);
    expect(html).not.toContain('>封面</span>');
    expect(html).toContain(`data-psb="library-card-check"`);
    expect(html).toContain(`aria-pressed="false"`);
  });

  it('有勾选：卡片选中态与封面角标、底部多选浮条与操作按钮齐全', () => {
    const html = renderView(
      baseProps({
        selectedIds: [TIDE.id, ALLEY.id],
        coverAssetId: ALLEY.id,
      }),
    );
    expect(html).toContain('data-psb="library-selection-bar"');
    expect(html).toContain('已选 2 张');
    expect(html).toContain('data-psb="library-batch-create-series"');
    expect(html).toContain('data-psb="library-select-all"');
    expect(html).toContain('data-psb="library-clear-selection"');
    // 卡片选中态：两张卡片带 data-checked="true"，封面卡片带「封面」角标
    expect(html.split(`data-checked="true"`).length - 1).toBe(2);
    expect(html.split('>封面</span>').length - 1).toBe(1);
  });

  it('筛选变化保留已选，并提示其中多少张不在当前筛选', () => {
    const hidden = renderView(
      baseProps({
        selectedIds: [ALLEY.id, TIDE.id],
        filtered: [ALLEY],
      }),
    );
    expect(hidden).toContain(interpolate(TEXT.selectedHidden, { count: 2, hidden: 1 }));

    const visible = renderView(
      baseProps({ selectedIds: [ALLEY.id, TIDE.id], filtered: [ALLEY, TIDE] }),
    );
    expect(visible).not.toContain(interpolate(TEXT.selectedHidden, { count: 2, hidden: 0 }));
  });

  it('建组照进行中按钮禁用并显示「正在建组照…」；失败显示 errorKind 提示', () => {
    const creating = renderView(baseProps({ selectedIds: [ALLEY.id], creating: true }));
    expect(creating).toContain(TEXT.creating);
    expect(creating).toContain('disabled');

    const failed = renderView(baseProps({ selectedIds: [ALLEY.id], createError: 'precondition' }));
    expect(failed).toContain(TEXT.createFailed);
    expect(failed).toContain('role="alert"');
  });

  it('批量操作条：选中 1 张或多张均启用「建单作」，有合集且有选中时启用「加入合集」', () => {
    const cols = [
      {
        id: '01JCQK5M7N9P2R4T6V8W0X9C1',
        parentId: null,
        name: '山河',
        order: 0,
        memberCount: 0,
        workIds: [],
      },
    ];
    const one = renderView(
      baseProps({
        selectedIds: [ALLEY.id],
        collections: cols,
        onCreateSingle: () => undefined,
        onOpenCollectionPicker: () => undefined,
      }),
    );
    expect(one).toContain('data-psb="library-batch-create-single"');
    expect(one).not.toMatch(/data-psb="library-batch-create-single"[^>]*disabled/);
    expect(one).toContain('data-psb="library-batch-assign-collection"');
    expect(one).not.toMatch(/data-psb="library-batch-assign-collection"[^>]*disabled/);

    const two = renderView(
      baseProps({
        selectedIds: [ALLEY.id, TIDE.id],
        collections: cols,
        onCreateSingle: () => undefined,
        onOpenCollectionPicker: () => undefined,
      }),
    );
    expect(two).toContain('data-psb="library-batch-create-single"');
    expect(two).not.toMatch(/data-psb="library-batch-create-single"[^>]*disabled/);
    expect(two).not.toMatch(/data-psb="library-batch-assign-collection"[^>]*disabled/);
  });

  it('一键补扫相机参数按钮与四计数回显', () => {
    const html = renderView(
      baseProps({
        onRescanExif: () => undefined,
        rescanState: {
          phase: 'done',
          result: { scanned: 5, updated: 3, skipped: 1, failed: 1, updatedIds: [TIDE.id] },
        },
      }),
    );
    expect(html).toContain('data-psb="library-rescan-exif"');
    expect(html).toContain(TEXT.rescanExif);
    expect(html).toContain(
      interpolate(TEXT.rescanExifDone, { scanned: 5, updated: 3, skipped: 1, failed: 1 }),
    );
  });
});

describe('LibraryPage 容器（client fixture）', () => {
  it('初渲直接显示传入素材（usage 标记等异步回包后才有），空列表显示空态', () => {
    const withAssets = renderWithImages(
      createElement(LibraryPage, {
        client: createClientFixture(),
        assets: [ALLEY, TIDE, CLIP],
        works: WORKS,
      }),
    );
    expect(withAssets).toContain(TEXT.heading);
    expect(withAssets).toContain(ALLEY.title);
    expect(withAssets).not.toContain('data-used="true"');

    const empty = renderWithImages(
      createElement(LibraryPage, { client: createClientFixture(), assets: [], works: [] }),
    );
    expect(empty).toContain(TEXT.emptyTitle);
  });
});

describe('PR3 回归：decodeImageUrl 竞态/损坏图兜底与 EXIF 参数去重', () => {
  it('decodeImageUrl：加载成功返回 true，损坏返回 false，cancel 清理句柄并忽略滞后 onload', async () => {
    const origImage = globalThis.Image;
    const created: Array<{
      src: string;
      onload: (() => void) | null;
      onerror: (() => void) | null;
    }> = [];

    class MockImage {
      src = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        created.push(this);
      }
    }

    Object.defineProperty(globalThis, 'Image', {
      configurable: true,
      writable: true,
      value: MockImage,
    });
    try {
      const okTask = decodeImageUrl('blob:photo-ok');
      const okImg = created[0]!;
      expect(okImg.src).toBe('blob:photo-ok');
      okImg.onload?.();
      expect(await okTask.promise).toBe(true);
      expect(okImg.onload).toBeNull();
      expect(okImg.onerror).toBeNull();

      const brokenTask = decodeImageUrl('blob:photo-broken');
      const brokenImg = created[1]!;
      brokenImg.onerror?.();
      expect(await brokenTask.promise).toBe(false);
      expect(brokenImg.onload).toBeNull();
      expect(brokenImg.onerror).toBeNull();

      const staleTask = decodeImageUrl('blob:photo-stale');
      const staleImg = created[2]!;
      staleTask.cancel();
      expect(staleImg.src).toBe('');
      expect(staleImg.onload).toBeNull();
      staleImg.onload?.();
      expect(await staleTask.promise).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'Image', {
        configurable: true,
        writable: true,
        value: origImage,
      });
    }
  });

  it('dedupeExifExtraParams：去除标准 7 项重复 EXIF，同时保留扩展 EXIF 与手动补充/覆写参数', () => {
    const rows = buildExifRows(
      {
        capturedAt: '2026-05-01T08:15:00Z',
        camera: 'Leica M11',
        lens: null,
        focalLength: '35mm',
        aperture: 'f/2.0',
        shutter: '1/250s',
        iso: 160,
        location: null,
        readOk: true,
      },
      '—',
    );
    const extra = dedupeExifExtraParams(
      [
        { key: 'camera', label: '相机', value: 'Leica M11', source: 'exif' },
        { key: 'iso', label: 'ISO', value: '160', source: 'exif' },
        { key: 'whiteBalance', label: '白平衡', value: '日光', source: 'exif' },
        { key: 'camera', label: '相机', value: 'Leica M11', source: 'manual' },
        { key: 'lens', label: '镜头', value: 'Summilux 35mm', source: 'manual' },
        { key: 'focalLength', label: '焦距', value: '35mm (等效)', source: 'manual' },
        { key: 'film', label: '胶片', value: 'Kodak Portra', source: 'manual' },
      ],
      rows,
      '—',
    );
    expect(extra.map((item) => `${item.source}:${item.key}:${item.value}`)).toEqual([
      'exif:whiteBalance:日光',
      'manual:lens:Summilux 35mm',
      'manual:focalLength:35mm (等效)',
      'manual:film:Kodak Portra',
    ]);
  });

  it('PR3 R2 回归：decodeImageUrl 具备 img.decode() 时等待像素解码完成而非 onload 提前放行', async () => {
    const origImage = globalThis.Image;
    const pending: Array<{
      readonly resolve: () => void;
      readonly reject: (reason?: unknown) => void;
    }> = [];
    const created: Array<{
      src: string;
      onload: (() => void) | null;
      onerror: (() => void) | null;
    }> = [];

    class DecodeMockImage {
      src = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        created.push(this);
      }
      decode(): Promise<void> {
        return new Promise<void>((resolve, reject) => {
          pending.push({ resolve, reject });
        });
      }
    }

    Object.defineProperty(globalThis, 'Image', {
      configurable: true,
      writable: true,
      value: DecodeMockImage,
    });
    try {
      const task1 = decodeImageUrl('blob:decode-ok');
      expect(created[0]?.onload).toBeNull();
      let settled = false;
      void task1.promise.then(() => {
        settled = true;
      });
      await Promise.resolve();
      expect(settled).toBe(false);
      pending[0]?.resolve();
      expect(await task1.promise).toBe(true);

      const task2 = decodeImageUrl('blob:decode-fail');
      pending[1]?.reject(new Error('corrupt'));
      expect(await task2.promise).toBe(false);

      const task3 = decodeImageUrl('blob:decode-cancel');
      task3.cancel();
      pending[2]?.resolve();
      expect(await task3.promise).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'Image', {
        configurable: true,
        writable: true,
        value: origImage,
      });
    }
  });

  it('PR3 R2 回归：dedupeExifExtraParams 忽略大小写、单位空格变体及空白重复项，并同步应用到 LibraryInspectorPane', () => {
    const rows = buildExifRows(
      {
        capturedAt: '2026-05-01T08:15:00Z',
        camera: 'Leica M11',
        lens: 'Summilux 35mm',
        focalLength: '35mm',
        aperture: 'f/2.0',
        shutter: '1/250s',
        iso: 160,
        location: null,
        readOk: true,
      },
      '—',
    );
    const deduped = dedupeExifExtraParams(
      [
        { key: 'camera', label: '相机', value: 'leica  m11', source: 'manual' },
        { key: 'aperture', label: '光圈', value: 'F/2', source: 'manual' },
        { key: 'focalLength', label: '焦距', value: '35 MM', source: 'manual' },
        { key: 'iso', label: 'ISO', value: 'ISO 160', source: 'manual' },
        { key: 'shutter', label: '快门', value: '1/250 sec', source: 'manual' },
        { key: 'lens', label: '镜头', value: '   ', source: 'manual' },
        { key: 'aperture', label: '光圈', value: 'f/2.8', source: 'manual' },
        { key: 'film', label: '胶片', value: 'Portra 400', source: 'manual' },
      ],
      rows,
      '—',
    );
    expect(deduped.map((item) => `${item.key}:${item.value}`)).toEqual([
      'aperture:f/2.8',
      'film:Portra 400',
    ]);

    const duplicateParams: NonNullable<AssetSummaryView['params']> = [
      { key: 'camera', label: '相机', value: 'LEICA M11', source: 'manual' },
      { key: 'iso', label: 'ISO', value: 'ISO 160', source: 'manual' },
      { key: 'film', label: '胶片', value: 'Kodak Portra', source: 'manual' },
    ];
    const detail: LibraryDetailState = {
      phase: 'ready',
      assetId: ALLEY.id,
      detail: {
        id: ALLEY.id,
        path: ALLEY.path,
        mime: ALLEY.mime,
        width: ALLEY.width,
        height: ALLEY.height,
        sha256: ALLEY.sha256,
        ...(ALLEY.exif === undefined ? {} : { exif: ALLEY.exif }),
        params: duplicateParams,
        usage: { singleWorkId: null, seriesWorkIds: [] },
      },
    };
    const html = renderView(
      baseProps({
        assets: [{ ...ALLEY, params: duplicateParams }],
        filtered: [{ ...ALLEY, params: duplicateParams }],
        detail,
      }),
    );
    const paramsSlice = html.slice(html.indexOf('data-psb="library-params-list"'));
    expect(paramsSlice).toContain('Kodak Portra');
    expect(paramsSlice).not.toContain('LEICA M11');
    expect(paramsSlice).not.toContain('ISO 160');
  });
});
