/**
 * @psb/ui-kit 布局与反馈组件的 SSR 渲染断言（packages.md §5.11）。
 *
 * 渲染统一走 `renderToStaticMarkup`（React 服务端渲染），不启 DOM、
 * 不用白名单之外的测试库；交互与回调接线见各自组件的专项测试文件。
 */
import { describe, expect, it } from 'vitest';

import {
  AppShell,
  Badge,
  DeviceFrame,
  EmptyState,
  FieldGroup,
  ImportQueueRow,
  PreviewFrame,
  ReadOnlyBanner,
  SplitPane,
  StatusBadge,
  ThemeProvider,
  Toast,
  Toolbar,
  WorkbenchTable,
  normalizeThemeName,
  readStoredTheme,
  type StatusState,
} from '../../../packages/ui-kit/src/index.js';
import { renderToStaticMarkup } from '../../../packages/ui-kit/src/test-ssr.js';
import { findByPsb, findElement, invokeProp } from './helpers.js';

describe('ThemeProvider', () => {
  it('默认渲染暗色主题并支持显式切换浅色，SSR 下可安全读取默认主题', () => {
    expect(readStoredTheme()).toBe('dark');
    expect(normalizeThemeName('light')).toBe('light');
    expect(normalizeThemeName('unknown')).toBe('dark');

    const darkHtml = renderToStaticMarkup(ThemeProvider({ children: '内容' }));
    expect(darkHtml).toContain('data-psb="theme-provider"');
    expect(darkHtml).toContain('data-theme="dark"');
    expect(darkHtml).toContain('内容');

    const lightHtml = renderToStaticMarkup(ThemeProvider({ theme: 'light', children: '浅色内容' }));
    expect(lightHtml).toContain('data-theme="light"');
    expect(lightHtml).toContain('浅色内容');
  });
});

describe('AppShell', () => {
  it('渲染侧栏导航与主区，未给 aside 时不渲染抽屉，支持折叠侧栏与桌面顶栏标志', () => {
    const html = renderToStaticMarkup(
      AppShell({ nav: '导航', main: '主区', sidebarCollapsed: true, desktopShell: true }),
    );
    expect(html).toContain('data-psb="app-shell"');
    expect(html).toContain('data-sidebar-collapsed="true"');
    expect(html).toContain('data-desktop-shell="true"');
    expect(html).toContain('data-psb="sidebar"');
    expect(html).toContain('导航');
    expect(html).toContain('主区');
    expect(html).not.toContain('data-psb="drawer"');
  });

  it('提供 aside 时渲染抽屉与内容，并缺省使用英文兜底文案', () => {
    const html = renderToStaticMarkup(AppShell({ nav: '导航', main: '主区', aside: '右栏' }));
    expect(html).toContain('data-psb="drawer"');
    expect(html).toContain('右栏');
    expect(html).toContain('Checks');
    expect(html).toContain('aria-label="Close"');
  });

  it('首个停靠点是跳过导航链接（默认英文兜底），主区可编程聚焦', () => {
    const html = renderToStaticMarkup(AppShell({ nav: '导航', main: '主区' }));
    expect(html).toContain('Skip to main content');
    expect(html).toContain('href="#psb-main-content"');
    expect(html.indexOf('psb-skip-link')).toBeLessThan(html.indexOf('data-psb="sidebar"'));
    expect(html).toContain('id="psb-main-content"');
    expect(html).toContain('tabindex="-1"');
  });
});

describe('Toast', () => {
  it('是 polite 状态区，不进入 Tab 顺序', () => {
    const html = renderToStaticMarkup(
      Toast({ message: '已复制：templates/user-xx/template.json' }),
    );
    expect(html).toContain('data-psb="toast"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('已复制：templates/user-xx/template.json');
    expect(html).not.toContain('tabindex');
    expect(html).not.toContain('<button');
  });

  it('没有消息时不渲染', () => {
    expect(renderToStaticMarkup(Toast({ message: null }))).toBe('');
  });
});

describe('SplitPane', () => {
  it('ratio 落在栅格列宽上，缺省 0.5', () => {
    const html = renderToStaticMarkup(SplitPane({ left: '左', right: '右', ratio: 0.3 }));
    expect(html).toContain('data-psb="split-pane"');
    expect(html).toContain('grid-template-columns:0.3fr');
    const fallback = renderToStaticMarkup(SplitPane({ left: '左', right: '右' }));
    expect(fallback).toContain('grid-template-columns:0.5fr');
  });
});

describe('Toolbar', () => {
  it('渲染 role=toolbar 的工具条容器（Base UI 行为基元）', () => {
    const html = renderToStaticMarkup(Toolbar({ children: '按钮' }));
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('data-psb="toolbar"');
    expect(html).toContain('按钮');
  });
});

describe('StatusBadge', () => {
  const states: readonly StatusState[] = [
    'idle',
    'dirty',
    'saved',
    'checked',
    'fresh',
    'stale',
    'failed',
  ];

  it('七种状态都落到 data-state', () => {
    for (const state of states) {
      const html = renderToStaticMarkup(StatusBadge({ state, label: '状态' }));
      expect(html).toContain(`data-state="${state}"`);
      expect(html).toContain('状态');
    }
  });

  it('复用 Badge 视觉，语义状态映射到 tone', () => {
    const tones: readonly (readonly [StatusState, string])[] = [
      ['idle', 'neutral'],
      ['dirty', 'warning'],
      ['saved', 'success'],
      ['checked', 'success'],
      ['fresh', 'success'],
      ['stale', 'warning'],
      ['failed', 'danger'],
    ];
    for (const [state, tone] of tones) {
      const html = renderToStaticMarkup(StatusBadge({ state, label: '状态' }));
      expect(html).toContain('psb-badge');
      expect(html).toContain(`data-tone="${tone}"`);
    }
  });
});

describe('DeviceFrame', () => {
  it('缺省 desktop，传入 tablet 落在 data-device', () => {
    const html = renderToStaticMarkup(DeviceFrame({ children: '画面' }));
    expect(html).toContain('data-device="desktop"');
    const tablet = renderToStaticMarkup(DeviceFrame({ children: '画面', device: 'tablet' }));
    expect(tablet).toContain('data-device="tablet"');
  });
});

describe('PreviewFrame', () => {
  it('iframe 的 src 与 kind 是调用方给的值', () => {
    const html = renderToStaticMarkup(
      PreviewFrame({ src: 'http://127.0.0.1:8642/preview/zh-CN/', kind: 'preview' }),
    );
    expect(html).toContain('src="http://127.0.0.1:8642/preview/zh-CN/"');
    expect(html).toContain('data-kind="preview"');
    expect(html).toContain('data-device="desktop"');
    expect(html).toContain('title="Site preview"');
  });

  it('published 产物与平板设备都透传', () => {
    const html = renderToStaticMarkup(
      PreviewFrame({ src: 'http://127.0.0.1:8642/zh-CN/', kind: 'published', device: 'tablet' }),
    );
    expect(html).toContain('data-kind="published"');
    expect(html).toContain('data-device="tablet"');
  });
});

describe('EmptyState', () => {
  it('渲染标题、描述与可选操作', () => {
    const html = renderToStaticMarkup(
      EmptyState({ title: '还没有照片', description: '先导入一组作品', action: '导入照片' }),
    );
    expect(html).toContain('还没有照片');
    expect(html).toContain('先导入一组作品');
    expect(html).toContain('导入照片');
  });

  it('图标、动作槽与紧凑变体都有钩子', () => {
    const html = renderToStaticMarkup(
      EmptyState({
        title: '还没有页面',
        description: '先建一个首页',
        icon: '页面图标',
        action: '新建页面',
        compact: true,
      }),
    );
    expect(html).toContain('data-compact="true"');
    expect(html).toContain('data-psb="empty-state-icon"');
    expect(html).toContain('页面图标');
    expect(html).toContain('data-psb="empty-state-action"');
    expect(html).toContain('新建页面');
    const plain = renderToStaticMarkup(EmptyState({ title: '空', description: '无' }));
    expect(plain).not.toContain('data-compact');
    expect(plain).not.toContain('data-psb="empty-state-icon"');
  });
});

describe('ReadOnlyBanner', () => {
  it('以 role=status 播报只读原因，视觉走 InlineAlert 警告变体', () => {
    const html = renderToStaticMarkup(ReadOnlyBanner({ reason: '项目被另一个会话锁定' }));
    expect(html).toContain('role="status"');
    expect(html).toContain('data-psb="inline-alert"');
    expect(html).toContain('data-tone="warning"');
    expect(html).toContain('项目被另一个会话锁定');
  });
});

describe('ImportQueueRow', () => {
  it('状态落在 data-status，进度落在原生 progress', () => {
    const html = renderToStaticMarkup(
      ImportQueueRow({ name: 'IMG_0001.jpg', status: 'running', progress: 0.4 }),
    );
    expect(html).toContain('data-status="running"');
    expect(html).toContain('IMG_0001.jpg');
    expect(html).toContain('value="0.4"');
    const pending = renderToStaticMarkup(
      ImportQueueRow({ name: 'IMG_0002.jpg', status: 'pending' }),
    );
    expect(pending).toContain('data-status="pending"');
    expect(pending).toContain('value="0"');
  });
});

describe('FieldGroup', () => {
  it('渲染 label 与子控件', () => {
    const html = renderToStaticMarkup(FieldGroup({ label: '站点地址', children: '输入框占位' }));
    expect(html).toContain('站点地址');
    expect(html).toContain('<label');
    expect(html).toContain('输入框占位');
  });

  it('给出 error 时渲染 role=alert 的错误位', () => {
    const html = renderToStaticMarkup(
      FieldGroup({ label: '站点地址', error: '地址已被占用', children: '输入框占位' }),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('地址已被占用');
  });

  it('没有 error 时不渲染错误位', () => {
    const html = renderToStaticMarkup(FieldGroup({ label: '站点地址', children: '输入框占位' }));
    expect(html).not.toContain('role="alert"');
  });

  it('给出 htmlFor 时 label 用 for 关联同 id 的原生控件', () => {
    const html = renderToStaticMarkup(
      FieldGroup({
        label: '标题',
        htmlFor: 'work-editor-title',
        children: '输入框占位',
      }),
    );
    expect(html).toContain('for="work-editor-title"');
  });

  it('hint 走 Field.Description，required 带标记与钩子', () => {
    const html = renderToStaticMarkup(
      FieldGroup({
        label: '站点地址',
        hint: '用于公开站路径，保存后不可随意更改',
        required: true,
        requiredLabel: '必填',
        children: '输入框占位',
      }),
    );
    expect(html).toContain('data-psb="field-group-hint"');
    expect(html).toContain('用于公开站路径，保存后不可随意更改');
    expect(html).toContain('data-required="true"');
    expect(html).toContain('必填');

    const hintless = renderToStaticMarkup(
      FieldGroup({ label: '站点地址', children: '输入框占位' }),
    );
    expect(hintless).not.toContain('data-psb="field-group-hint"');
    expect(hintless).not.toContain('data-required');
  });
});

describe('WorkbenchTable', () => {
  it('渲染列头与行数据，缺格补空', () => {
    const html = renderToStaticMarkup(
      WorkbenchTable({
        columns: [
          { key: 'name', label: '作品' },
          { key: 'missing', label: '缺失列' },
        ],
        rows: [{ id: 'w-1', name: '海边' }],
      }),
    );
    expect(html).toContain('作品');
    expect(html).toContain('缺失列');
    expect(html).toContain('海边');
    expect(html).toContain('<td></td>');
  });

  it('单元格可放节点，行操作回传行 id', () => {
    let acted = '';
    const tree = WorkbenchTable({
      columns: [{ key: 'name', label: '作品' }],
      rows: [
        {
          id: 'w-1',
          cells: { name: Badge({ tone: 'gold', children: '海边' }) },
        },
      ],
      rowActions: [
        {
          key: 'edit',
          label: '编辑',
          onSelect: (rowId) => {
            acted = rowId;
          },
        },
      ],
      actionsLabel: '操作',
    });
    const html = renderToStaticMarkup(tree);
    expect(html).toContain('data-psb="badge"');
    expect(html).toContain('data-tone="gold"');
    expect(html).toContain('操作');
    const action = findByPsb(tree, 'table-row-action');
    expect(action).toBeDefined();
    invokeProp(action!, 'onClick');
    expect(acted).toBe('w-1');
  });

  it('选择列回传勾选状态，全选在表头', () => {
    const toggled: (readonly [string, boolean])[] = [];
    let toggledAll: boolean | null = null;
    const tree = WorkbenchTable({
      columns: [{ key: 'name', label: '作品' }],
      rows: [
        { id: 'w-1', cells: { name: '海边' }, selected: true },
        { id: 'w-2', cells: { name: '山谷' } },
      ],
      selection: {
        selectedIds: ['w-1'],
        onToggle: (id, selected) => {
          toggled.push([id, selected]);
        },
        onToggleAll: (selected) => {
          toggledAll = selected;
        },
        rowLabel: '选择作品',
        allLabel: '全选作品',
      },
    });
    const html = renderToStaticMarkup(tree);
    expect(html).toContain('data-psb="table-select-all"');
    expect(html).toContain('data-psb="table-select-row"');
    expect(html).toContain('aria-label="选择作品"');
    expect(html).toContain('aria-label="全选作品"');
    expect(html).toContain('aria-checked="mixed"');

    const rowBox = findElement(tree, (element) => element.props['dataPsb'] === 'table-select-row');
    expect(rowBox).toBeDefined();
    invokeProp(rowBox!, 'onCheckedChange', false);
    expect(toggled).toEqual([['w-1', false]]);

    const allBox = findElement(tree, (element) => element.props['dataPsb'] === 'table-select-all');
    expect(allBox).toBeDefined();
    invokeProp(allBox!, 'onCheckedChange', true);
    expect(toggledAll).toBe(true);
  });

  it('空态占满整行并计入选择 / 操作列', () => {
    const html = renderToStaticMarkup(
      WorkbenchTable({
        columns: [{ key: 'name', label: '作品' }],
        rows: [],
        rowActions: [{ key: 'edit', label: '编辑', onSelect: () => {} }],
        actionsLabel: '操作',
        selection: {
          selectedIds: [],
          onToggle: () => {},
          rowLabel: '选择作品',
          allLabel: '全选作品',
        },
        empty: EmptyState({ title: '还没有作品', description: '先导入照片', compact: true }),
      }),
    );
    expect(html).toContain('data-psb="workbench-table-empty"');
    expect(html).toContain('还没有作品');
    // React 服务端渲染保留 JSX 的 colSpan 大写，HTML 属性名不区分大小写。
    expect(html.toLowerCase()).toContain('colspan="3"');
  });
});
