/**
 * 概览页单测（1:1 原型重构版 `#view-overview`）：
 * - `.overview-wrap` 双栏布局（`.overview-left` + `.overview-right` 时间线）；
 * - 4 格可点击 `.stat-strip`（页面 / 作品 / 合集 / 照片）；
 * - `.photo-contact-sheet` 接触印样无文件名/格式标签，点击触发灯箱，上限 12 张；
 * - 站点抬头不泄露内部版本号（v2）与模板内码，变更记录清洗哈希 / CLI 命令 / ULID 与内部路径。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { ProjectOverviewPage } from '../../../../apps/studio/src/ui/routes/ProjectOverviewPage.js';
import { formatCommitSummary } from '../../../../apps/studio/src/ui/routes/project-overview-model.js';
import { ImageStoreContext } from '../../../../apps/studio/src/ui/data/image-context.js';
import { createImageStore } from '../../../../apps/studio/src/ui/data/images.js';
import type {
  AssetSummaryView,
  CountsPayload,
  ProjectView,
} from '../../../../apps/studio/src/ui/data/types.js';

const PROJECT: ProjectView = {
  schemaVersion: 2,
  site: {
    name: '山海摄影集',
    author: '林晚',
    sourceLocale: 'zh-CN',
    locales: ['zh-CN', 'en'],
    preset: 'quiet-editorial',
    favicon: null,
    footer: {},
    basePath: '',
  },
  settings: { params: { enabled: true } },
  navigation: [],
  addresses: {},
};

const COUNTS: CountsPayload = { pages: 4, works: 6, collections: 2, assets: 9 };

const ASSETS: readonly AssetSummaryView[] = [
  {
    id: '01JD8Q2W3X4Y5Z6A7B8C9DA001',
    path: 'assets/originals/aa.jpg',
    mime: 'image/jpeg',
    width: 1600,
    height: 1200,
    sha256: 'a'.repeat(64),
    title: '夜雨站台',
  },
];

function renderWithImages(node: React.ReactElement): string {
  const store = createImageStore({
    assetImage: () => Promise.resolve(null),
    importThumb: () => Promise.resolve(null),
  });
  return renderToStaticMarkup(createElement(ImageStoreContext.Provider, { value: store }, node));
}

function expectedLocalDateTime(iso: string): string {
  const date = new Date(iso);
  const pad2 = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

afterEach(() => {
  setUiLanguage('zh-CN');
});

describe('ProjectOverviewPage（1:1 原型对齐）', () => {
  it('渲染 .overview-wrap、4 格 .stat-strip 与无文件名标签的 .photo-contact-sheet', () => {
    const html = renderWithImages(
      createElement(ProjectOverviewPage, {
        project: PROJECT,
        counts: COUNTS,
        assets: ASSETS,
      }),
    );

    expect(html).toContain('class="overview-wrap"');
    expect(html).toContain('data-psb="overview-page"');
    expect(html).toContain('<h1 class="overview-title">山海摄影集</h1>');
    expect(html).toContain('data-psb="overview-import"');
    expect(html).toContain('href="#/import"');
    expect(html).toContain('data-psb="overview-edit"');
    expect(html).toContain('href="#/pages"');

    // 4 格计数器：页面 / 作品 / 合集 / 照片
    expect(html).toContain('class="stat-strip"');
    expect(html).toContain('data-psb="overview-stat-pages"');
    expect(html).toContain('data-psb="overview-stat-works"');
    expect(html).toContain('data-psb="overview-stat-collections"');
    expect(html).toContain('data-psb="overview-stat-photos"');
    expect(html).toContain('>页面</span><span class="stat-num num">4</span>');
    expect(html).toContain('>作品</span><span class="stat-num num">6</span>');
    expect(html).toContain('>合集</span><span class="stat-num num">2</span>');
    expect(html).toContain('>照片</span><span class="stat-num num">9</span>');
    expect(html).toContain('href="#/media"');
    expect(html).toContain('href="#/collections"');
    expect(html).toContain('href="#/media?tab=library"');
    expect(html).toContain('data-psb="overview-viewall"');

    // 接触印样不渲染可见文件名标签或格式角标，点击打开灯箱，无障碍名称保留在按钮上
    expect(html).toContain('class="photo-contact-sheet"');
    expect(html).toContain('data-psb="overview-contact-sheet"');
    expect(html).toContain('data-psb="overview-sheet-tile"');
    expect(html).toContain('aria-label="预览 夜雨站台"');
    expect(html).not.toContain('href="#/media?selected=');
    expect(html).not.toContain('>夜雨站台<');
    expect(html).not.toContain('JPEG');

    // 不残留旧版布局类名
    expect(html).not.toContain('data-psb="page-header"');
    expect(html).not.toContain('data-psb="surface-card"');
    expect(html).not.toContain('data-psb="metric-card"');
    expect(html).not.toContain('psb-overview-');
  });

  it('接触印样最多展示 12 张；无照片时渲染空态与导入入口', () => {
    const manyAssets: AssetSummaryView[] = Array.from({ length: 15 }, (_, index) => ({
      id: `01JD8Q2W3X4Y5Z6A7B8C9DA0${String(index).padStart(2, '0')}`,
      path: `assets/originals/photo-${String(index)}.jpg`,
      mime: 'image/jpeg',
      width: 1200,
      height: 800,
      sha256: String(index % 10).repeat(64),
      title: `照片 ${String(index + 1)}`,
    }));
    const fullHtml = renderWithImages(
      createElement(ProjectOverviewPage, {
        project: PROJECT,
        counts: COUNTS,
        assets: manyAssets,
      }),
    );
    expect(fullHtml.match(/data-psb="overview-sheet-tile"/g)).toHaveLength(12);

    const emptyHtml = renderWithImages(
      createElement(ProjectOverviewPage, {
        project: PROJECT,
        counts: { pages: 1, works: 0, collections: 0, assets: 0 },
        assets: [],
      }),
    );
    expect(emptyHtml).toContain('data-psb="overview-empty"');
    expect(emptyHtml).toContain('data-psb="overview-empty-import"');
    expect(emptyHtml).toContain('href="#/import"');
    expect(emptyHtml).not.toContain('data-psb="overview-contact-sheet"');
    expect(emptyHtml).not.toContain('data-psb="overview-viewall"');
  });

  it('不露出工程版本号与模板内码；.overview-right 时间线展示清洗记录与三态', () => {
    const html = renderWithImages(
      createElement(ProjectOverviewPage, {
        project: PROJECT,
        counts: COUNTS,
        timeline: {
          status: 'ready',
          commits: [
            {
              id: 'deadbeef'.repeat(5),
              summary:
                'deadbeef - feat(studio): 保存作品 content/works/01JD8Q2W3X4Y5Z6A7B8C9DW001.md 标题',
              author: '林晚',
              date: '2026-12-08T19:40:00+08:00',
            },
          ],
        },
      }),
    );
    expect(html).toContain('data-psb="overview-toggle-changelog"');
    expect(html).toContain('data-psb="overview-close-changelog"');
    expect(html).toContain('overview-changelog-toggle-label');
    expect(html).toContain('aria-controls="overview-right-pane"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('class="overview-right"');
    expect(html).toContain('data-psb="overview-changelog-pane"');
    expect(html).toContain('data-psb="overview-timeline"');
    // 不露出工程 schemaVersion / 模板内码 / ULID / 文件路径
    expect(html).not.toContain('quiet-editorial');
    expect(html).not.toContain('schemaVersion');
    expect(html).not.toContain('v2');
    expect(html).toContain('保存作品 标题');
    expect(html).toContain(expectedLocalDateTime('2026-12-08T19:40:00+08:00'));
    expect(html).not.toContain('2026-12-08T19:40:00+08:00');
    expect(html).toContain('林晚');
    expect(html).not.toContain('content/works/');
    expect(html).not.toContain('01JD8Q2W3X4Y5Z6A7B8C9DW001');
    expect(
      formatCommitSummary('a1b2c3d · psb publish --force 01JD8Q2W3X4Y5Z6A7B8C9DW001 完成导出'),
    ).toBe('完成导出');

    const errorHtml = renderWithImages(
      createElement(ProjectOverviewPage, {
        project: PROJECT,
        counts: COUNTS,
        timeline: { status: 'error' },
      }),
    );
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain('暂时无法读取最近改动');

    const emptyTimelineHtml = renderWithImages(
      createElement(ProjectOverviewPage, {
        project: PROJECT,
        counts: COUNTS,
        timeline: { status: 'ready', commits: [] },
      }),
    );
    expect(emptyTimelineHtml).toContain('还没有改动记录');
  });

  it('英文界面下主区、接触印样按钮与右侧时间线统一使用英文文案', () => {
    setUiLanguage('en');
    const html = renderWithImages(
      createElement(ProjectOverviewPage, {
        project: PROJECT,
        counts: COUNTS,
        assets: ASSETS,
        timeline: { status: 'ready', commits: [] },
      }),
    );
    expect(html).toContain('aria-label="Preview 夜雨站台"');
    expect(html).toContain('Recent changes');
    expect(html).toContain('No change records yet');
    expect(html).not.toContain('预览 夜雨站台');
    expect(html).not.toContain('还没有改动记录');
  });
});
