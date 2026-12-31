/**
 * S1 P0 基础组件的 SSR 断言（任务书 §S1 / 规划 §4.7）。
 *
 * 渲染统一走 `renderToStaticMarkup`；SaveDock 的快捷键判定是纯函数，
 * 直接测边界，文档级事件接线由 S3 的编辑页 e2e 覆盖。
 */
import { describe, expect, it } from 'vitest';

import {
  Badge,
  InlineAlert,
  PageHeader,
  SaveDock,
  Skeleton,
  SurfaceCard,
  isSaveShortcut,
} from '../../../packages/ui-kit/src/index.js';
import { createElement, renderToStaticMarkup } from '../../../packages/ui-kit/src/test-ssr.js';

describe('PageHeader', () => {
  it('渲染 h1 标题、描述与动作槽', () => {
    const html = renderToStaticMarkup(
      PageHeader({
        title: '项目总览',
        description: '最近的作品与接下来的动作',
        actions: '新建作品',
      }),
    );
    expect(html).toContain('data-psb="page-header"');
    expect(html).toContain('<h1');
    expect(html).toContain('项目总览');
    expect(html).toContain('最近的作品与接下来的动作');
    expect(html).toContain('data-psb="page-header-actions"');
    expect(html).toContain('新建作品');
  });

  it('没有描述与动作时不渲染空槽', () => {
    const html = renderToStaticMarkup(PageHeader({ title: '设置' }));
    expect(html).not.toContain('psb-page-header-description');
    expect(html).not.toContain('data-psb="page-header-actions"');
  });

  it('面包屑：末项标 aria-current，前项是链接并带分隔符；缺省不渲染', () => {
    const html = renderToStaticMarkup(
      PageHeader({
        title: '编辑作品',
        breadcrumb: [{ label: '作品', href: '#/works' }, { label: '河岸速写' }],
      }),
    );
    expect(html).toContain('data-psb="page-breadcrumbs"');
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain('href="#/works"');
    expect(html).toContain('>作品</a>');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('psb-breadcrumbs-separator');

    const plain = renderToStaticMarkup(PageHeader({ title: '作品' }));
    expect(plain).not.toContain('data-psb="page-breadcrumbs"');
  });
});

describe('SurfaceCard', () => {
  it('渲染标题、描述、动作、内容与页脚', () => {
    const html = renderToStaticMarkup(
      SurfaceCard({
        title: '最近作品',
        description: '按更新时间排序',
        actions: '查看全部',
        children: '卡片内容',
        footer: '卡片页脚',
      }),
    );
    expect(html).toContain('data-psb="surface-card"');
    expect(html).toContain('data-psb="surface-card-title"');
    expect(html).toContain('最近作品');
    expect(html).toContain('按更新时间排序');
    expect(html).toContain('data-psb="surface-card-actions"');
    expect(html).toContain('data-psb="surface-card-body"');
    expect(html).toContain('卡片内容');
    expect(html).toContain('data-psb="surface-card-footer"');
    expect(html).toContain('卡片页脚');
  });

  it('无标题时不渲染头部，flush 透传到 data 钩子', () => {
    const plain = renderToStaticMarkup(SurfaceCard({ children: '只有内容' }));
    expect(plain).not.toContain('data-psb="surface-card-header"');
    const flush = renderToStaticMarkup(SurfaceCard({ children: '表格', flush: true }));
    expect(flush).toContain('data-flush="true"');
  });
});

describe('Badge', () => {
  it('缺省 neutral，五种语义色都落在 data-tone', () => {
    const plain = renderToStaticMarkup(Badge({ children: '草稿' }));
    expect(plain).toContain('data-psb="badge"');
    expect(plain).toContain('data-tone="neutral"');
    expect(plain).toContain('草稿');

    for (const tone of ['gold', 'success', 'warning', 'danger', 'info'] as const) {
      const html = renderToStaticMarkup(Badge({ tone, children: tone }));
      expect(html).toContain(`data-tone="${tone}"`);
    }
  });
});

describe('InlineAlert', () => {
  it('info 缺省用 role=status，标题与正文分槽', () => {
    const html = renderToStaticMarkup(
      InlineAlert({ title: '提示', children: '还有 2 张照片未分类' }),
    );
    expect(html).toContain('data-psb="inline-alert"');
    expect(html).toContain('data-tone="info"');
    expect(html).toContain('role="status"');
    expect(html).toContain('data-psb="inline-alert-title"');
    expect(html).toContain('提示');
    expect(html).toContain('还有 2 张照片未分类');
  });

  it('danger 改用 role=alert，动作槽与显式 role 生效', () => {
    const danger = renderToStaticMarkup(InlineAlert({ tone: 'danger', children: '预检未通过' }));
    expect(danger).toContain('role="alert"');

    const status = renderToStaticMarkup(
      InlineAlert({ tone: 'danger', role: 'status', children: '只读', action: '重试' }),
    );
    expect(status).toContain('role="status"');
    expect(status).toContain('data-psb="inline-alert-action"');
    expect(status).toContain('重试');
  });
});

describe('Skeleton', () => {
  it('行骨架缺省三行，带状态语义与可访问名', () => {
    const html = renderToStaticMarkup(Skeleton({ label: '正在读取作品' }));
    expect(html).toContain('data-psb="skeleton"');
    expect(html).toContain('data-variant="line"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-label="正在读取作品"');
    const lines = html.match(/data-psb="skeleton-line"/g) ?? [];
    expect(lines).toHaveLength(3);
  });

  it('卡片与网格变体按数量渲染占位块', () => {
    const card = renderToStaticMarkup(Skeleton({ label: '加载', variant: 'card', lines: 2 }));
    expect(card).toContain('data-psb="skeleton-block"');
    expect((card.match(/data-psb="skeleton-line"/g) ?? []).length).toBe(2);

    const grid = renderToStaticMarkup(Skeleton({ label: '加载', variant: 'grid', items: 4 }));
    expect((grid.match(/data-psb="skeleton-tile"/g) ?? []).length).toBe(4);
  });
});

describe('SaveDock', () => {
  const states = ['dirty', 'saving', 'saved', 'failed'] as const;

  it('四种状态都落在 data-state，状态文案在 role=status 内', () => {
    for (const state of states) {
      const html = renderToStaticMarkup(
        createElement(SaveDock, {
          state,
          message: `状态：${state}`,
          saveLabel: '保存',
          onSave: () => {},
        }),
      );
      expect(html).toContain('data-psb="save-dock"');
      expect(html).toContain(`data-state="${state}"`);
      expect(html).toContain('data-psb="save-dock-status"');
      expect(html).toContain('role="status"');
      expect(html).toContain(`状态：${state}`);
      expect(html).toContain('data-psb="save-dock-save"');
      if (state === 'saved') {
        expect(html).toContain('psb-save-dock-check');
        expect(html).not.toContain('psb-save-dock-dot');
      } else {
        expect(html).toContain('psb-save-dock-dot');
      }
    }
  });

  it('保存中禁用主按钮并标 aria-busy', () => {
    const html = renderToStaticMarkup(
      createElement(SaveDock, {
        state: 'saving',
        message: '保存中…',
        saveLabel: '保存',
        onSave: () => {},
      }),
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/data-psb="save-dock-save"[^>]*disabled/);
  });

  it('失败时展开错误摘要，次操作排在主按钮之前', () => {
    const html = renderToStaticMarkup(
      createElement(SaveDock, {
        state: 'failed',
        message: '保存失败',
        error: 'WRITE_FAILED：无法写入作品文件',
        saveLabel: '重试',
        onSave: () => {},
        actions: '保存并预览',
      }),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('WRITE_FAILED：无法写入作品文件');
    expect(html.indexOf('保存并预览')).toBeLessThan(html.indexOf('data-psb="save-dock-save"'));
  });

  it('Ctrl/Cmd+S 判定排除裸 s、Alt 与 Shift 组合', () => {
    const base = {
      key: 's',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    };
    expect(isSaveShortcut(base)).toBe(false);
    expect(isSaveShortcut({ ...base, ctrlKey: true })).toBe(true);
    expect(isSaveShortcut({ ...base, metaKey: true })).toBe(true);
    expect(isSaveShortcut({ ...base, key: 'S', ctrlKey: true })).toBe(true);
    expect(isSaveShortcut({ ...base, ctrlKey: true, shiftKey: true })).toBe(false);
    expect(isSaveShortcut({ ...base, ctrlKey: true, altKey: true })).toBe(false);
    expect(isSaveShortcut({ ...base, key: 'k', ctrlKey: true })).toBe(false);
  });
});
