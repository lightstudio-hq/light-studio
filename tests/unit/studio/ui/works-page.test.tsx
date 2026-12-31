/**
 * U-：作品列表（renderToStaticMarkup，纯 props 驱动）。
 *
 * 覆盖顶部工具条与 2 档分段切换、双下拉与搜索筛选、作品卡片列表与编辑入口，以及去素材库选片建作品主入口（#/media?tab=library）。
 */
import { describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { WorksView } from '../../../../apps/studio/src/ui/routes/WorksPage.js';
import type { WorksViewProps } from '../../../../apps/studio/src/ui/routes/WorksPage.js';
import { messages, setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import type {
  AssetSummaryView,
  AssetUsageView,
  WorkSummaryView,
} from '../../../../apps/studio/src/ui/data/types.js';
import { withImageStore } from './image-store-fixture.js';

const SINGLE = '01JD8Q2W3X4Y5Z6A7B8C9DW002';
const SERIES = '01JD8Q2W3X4Y5Z6A7B8C9DW001';
const ASSET_SINGLE = '01JD8Q2W3X4Y5Z6A7B8C9DA009';
const ASSET_IN_SERIES = '01JD8Q2W3X4Y5Z6A7B8C9DA001';

function asset(id: string, title: string): AssetSummaryView {
  return {
    id,
    path: `assets/originals/${id}.png`,
    mime: 'image/png',
    width: 8,
    height: 8,
    sha256: id.padEnd(64, '0').slice(0, 64),
    title,
  };
}

const WORKS: readonly WorkSummaryView[] = [
  { id: SERIES, kind: 'series', title: '山径八帧', badge: 'idle', coverAssetId: ASSET_IN_SERIES },
  { id: SINGLE, kind: 'single', title: '旷野独帧', badge: 'idle', coverAssetId: ASSET_SINGLE },
];

const ASSETS: readonly AssetSummaryView[] = [
  asset(ASSET_IN_SERIES, '山径 01'),
  asset(ASSET_SINGLE, '旷野'),
];

const USAGE: Readonly<Record<string, AssetUsageView>> = {
  [ASSET_IN_SERIES]: { singleWorkId: null, seriesWorkIds: [SERIES] },
  [ASSET_SINGLE]: { singleWorkId: SINGLE, seriesWorkIds: [] },
};

function props(overrides: Partial<WorksViewProps> = {}): WorksViewProps {
  return {
    works: WORKS,
    total: WORKS.length,
    assets: ASSETS,
    seriesCounts: { [SERIES]: 8 },
    usageByAssetId: USAGE,
    ...overrides,
  };
}

function render(next: WorksViewProps): string {
  return renderToStaticMarkup(withImageStore(createElement(WorksView, next)));
}

describe('作品列表：双下拉筛选与作品卡片列表', () => {
  it('默认列表视图：工具条提供分段切换、双下拉与去素材库选片入口，渲染卡片与编辑链接', () => {
    const html = render(props());
    expect(html).toContain('data-psb="media-tab-works"');
    expect(html).toContain('data-psb="media-tab-library"');
    expect(html).toContain('data-psb="works-filter-usage"');
    expect(html).toContain('data-psb="works-filter-kind"');
    expect(html).toContain('data-psb="works-search"');
    expect(html).toContain('data-psb="works-go-library"');
    expect(html).toContain('href="#/media?tab=library"');
    expect(html).not.toContain('href="#/import"');
    expect(html).toContain('data-psb="works-gallery"');
    expect(html.match(/data-psb="works-card"/g)).toHaveLength(2);
    expect(html).toContain('href="#/works/' + SINGLE + '"');
    expect(html).toContain('href="#/works/' + SERIES + '"');
    expect(html).toContain('旷野独帧');
    expect(html).toContain('山径八帧');
    expect(html).toContain(messages.works.kindSingle);
    expect(html).toContain('组照 · 8 张');
    expect(html).toContain('未入页面');
    expect(html.match(/data-psb="work-card-edit"/g)).toHaveLength(2);
    expect(html).toContain('打开编辑');
    expect(html).toContain('data-image="placeholder"');
  });

  it('卡片元数据：展示页面引用状态与已撤下徽章，不再使用旧 5 列表格', () => {
    const html = render(
      props({
        pageUsageCounts: { [SINGLE]: 1, [SERIES]: 0 },
        workWithdrawnById: { [SERIES]: true },
      }),
    );
    expect(html).not.toContain('psb-workbench-table');
    expect(html).toContain('被 1 个页面引用');
    expect(html).toContain('未入页面');
    expect(html).toContain('已撤下');
  });

  it('搜索与类型筛选：按单图/组照与关键词精确过滤，无匹配给重置提示', () => {
    const singleOnly = render(props({ initialKindFilter: 'single' }));
    expect(singleOnly).toContain('旷野独帧');
    expect(singleOnly).not.toContain('山径八帧');

    const seriesQuery = render(props({ initialQuery: '山径' }));
    expect(seriesQuery).toContain('山径八帧');
    expect(seriesQuery).not.toContain('旷野独帧');

    const emptyMatch = render(props({ initialQuery: '不存在的作品' }));
    expect(emptyMatch).toContain('没有匹配的作品');
    expect(emptyMatch).toContain('重置筛选');
  });

  it('空态主行动导向素材库选片建作品（#/media?tab=library）', () => {
    const html = render(props({ works: [], total: 0, seriesCounts: {}, usageByAssetId: {} }));
    expect(html).toContain(messages.works.emptyTitle);
    expect(html).toContain(messages.works.emptyDescription);
    expect(html).toContain('href="#/media?tab=library"');
    expect(html).not.toContain('href="#/import"');
    expect(html).not.toContain('psb-workbench-table');
    // V2-06：空态时顶栏入口自动降级，页面内严格只保留 1 个主按钮
    expect(html.match(/\bbtn-primary\b/g)).toHaveLength(1);
  });

  it('WorksView 切换 zh-CN/zh-TW/en/ja 四语渲染无英文回落', () => {
    try {
      setUiLanguage('zh-TW');
      const twDefaultHtml = render(props());
      expect(twDefaultHtml).toContain('去素材庫選片建作品');
      const twHtml = render(props({ onOpenCreateSeries: () => undefined }));
      expect(twHtml).toContain('新增組照');
      expect(twHtml).toContain('開啟編輯');

      setUiLanguage('en');
      const enHtml = render(props({ onOpenCreateSeries: () => undefined }));
      expect(enHtml).toContain('New series');
      expect(enHtml).toContain('Filter by usage');

      setUiLanguage('ja');
      const jaHtml = render(props({ onOpenCreateSeries: () => undefined }));
      expect(jaHtml).toContain('新規組写真');
      expect(jaHtml).toContain('編集を開く');
    } finally {
      setUiLanguage('zh-CN');
    }
  });
});
