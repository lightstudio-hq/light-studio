/**
 * 阶段 3-1 新增 Base UI 1.9 控件与组件升级的 SSR / 元素树断言：
 * Select / Switch / Checkbox / Tabs / Tooltip / TooltipProvider、
 * Lightbox Portal 隔离修复与四级按钮语义、AppShell 40px 顶栏槽位。
 */
import { describe, expect, it } from 'vitest';

import {
  AppShell,
  Checkbox,
  Lightbox,
  Select,
  SideDialog,
  Switch,
  Tabs,
  Tooltip,
  TooltipProvider,
  WorkbenchTable,
} from '../../../packages/ui-kit/src/index.js';
import { createElement, renderToStaticMarkup } from '../../../packages/ui-kit/src/test-ssr.js';
import { findByPsb, findElement, invokeProp } from './helpers.js';

describe('阶段 3-1 Base UI 控件', () => {
  it('Select 在 SSR 下渲染触发器、分组选项、空值哨兵与占位文案', () => {
    const html = renderToStaticMarkup(
      createElement(Select, {
        label: '站点模板',
        value: 'portfolio',
        options: [
          { value: 'portfolio', label: '摄影作品集' },
          { value: 'blank', label: '空白站' },
        ],
      }),
    );
    expect(html).toContain('data-psb="select"');
    expect(html).toContain('data-variant="field"');
    expect(html).toContain('aria-label="站点模板"');
    expect(html).toContain('摄影作品集');

    const groupedHtml = renderToStaticMarkup(
      createElement(Select, {
        label: '细分品类',
        value: 'hero-split',
        variant: 'ghost',
        size: 'sm',
        dataTestId: 'fine-cat-select',
        ariaInvalid: true,
        options: [{ value: 'all', label: '全部品类' }],
        groups: [
          {
            label: '推荐分类',
            options: [{ value: 'hero-split', label: '分栏开场' }],
          },
        ],
      }),
    );
    expect(groupedHtml).toContain('data-variant="ghost"');
    expect(groupedHtml).toContain('data-size="sm"');
    expect(groupedHtml).toContain('data-testid="fine-cat-select"');
    expect(groupedHtml).toContain('aria-invalid="true"');
    expect(groupedHtml).toContain('分栏开场');

    const explicitEmptyHtml = renderToStaticMarkup(
      createElement(Select, {
        label: '合集',
        value: '',
        options: [
          { value: '', label: '请选择合集' },
          { value: 'col1', label: '风景' },
        ],
      }),
    );
    const explicitEmptyTrigger = explicitEmptyHtml.match(/<button[^>]*>[\s\S]*?<\/button>/u)?.[0];
    expect(explicitEmptyTrigger).toBeDefined();
    expect(explicitEmptyTrigger).toContain('请选择合集');
    expect(explicitEmptyTrigger).not.toContain('__psb_select_empty__');

    const resetPlaceholderHtml = renderToStaticMarkup(
      createElement(Select, {
        label: '批量归入',
        value: '',
        placeholder: '批量归入合集…',
        variant: 'pill',
        options: [{ value: 'col1', label: '风景' }],
      }),
    );
    expect(resetPlaceholderHtml).toContain('data-variant="pill"');
    expect(resetPlaceholderHtml).toContain('批量归入合集…');
  });

  it('Select 支持可选 icon：触发器渲染图标并兼容纯文本选项', () => {
    const iconEl = createElement('svg', { 'data-psb': 'custom-opt-icon', width: 12, height: 12 });
    const html = renderToStaticMarkup(
      createElement(Select, {
        label: '公开状态',
        value: 'public',
        options: [
          { value: 'public', label: '已公开', icon: iconEl },
          { value: 'hidden', label: '暂不公开' },
        ],
      }),
    );
    expect(html).toContain('psb-select-value-inner');
    expect(html).toContain('psb-select-option-icon');
    expect(html).toContain('data-psb="custom-opt-icon"');
    expect(html).toContain('已公开');
  });

  it('Switch 渲染开关与关联文字并触发 onCheckedChange', () => {
    const html = renderToStaticMarkup(createElement(Switch, { checked: true, label: '含子合集' }));
    expect(html).toContain('data-psb="switch"');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('含子合集');

    let nextValue: boolean | null = null;
    const tree = Switch({
      checked: false,
      label: '含子合集',
      onCheckedChange: (checked) => {
        nextValue = checked;
      },
    });
    const root = findByPsb(tree, 'switch');
    expect(root).toBeDefined();
    invokeProp(root!, 'onCheckedChange', true, {});
    expect(nextValue).toBe(true);
  });

  it('Checkbox 渲染复选框并支持不定态与回调', () => {
    const html = renderToStaticMarkup(
      createElement(Checkbox, { checked: true, label: '选择照片' }),
    );
    expect(html).toContain('data-psb="checkbox"');
    expect(html).toContain('role="checkbox"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('选择照片');

    const indet = renderToStaticMarkup(
      createElement(Checkbox, { checked: false, indeterminate: true, ariaLabel: '部分选中' }),
    );
    expect(indet).toContain('aria-checked="mixed"');
  });

  it('Tabs 支持下划线与分段变体及可选面板内容', () => {
    const html = renderToStaticMarkup(
      createElement(Tabs, {
        label: '检查器分区',
        variant: 'segmented',
        defaultValue: 'block',
        items: [
          { value: 'block', label: '板块属性', content: '属性区' },
          { value: 'page', label: '页面设置', content: '页面区' },
        ],
      }),
    );
    expect(html).toContain('data-psb="tabs"');
    expect(html).toContain('data-variant="segmented"');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('板块属性');
    expect(html).toContain('页面设置');
    expect(html).toContain('属性区');
  });

  it('Tooltip 使用 render 属性挂载触发器，disabled 时直接透传子元素', () => {
    const html = renderToStaticMarkup(
      createElement(TooltipProvider, {
        children: createElement(Tooltip, {
          content: '说明文字',
          children: createElement('button', { type: 'button' }, '图标按钮'),
        }),
      }),
    );
    expect(html).toContain('图标按钮');
    expect(html).not.toContain('<button type="button"><button');

    const disabledHtml = renderToStaticMarkup(
      createElement(Tooltip, {
        content: '说明文字',
        disabled: true,
        children: createElement('button', { type: 'button' }, '禁用提示'),
      }),
    );
    expect(disabledHtml).toBe('<button type="button">禁用提示</button>');
  });
});

describe('阶段 3-1 遮罩修复与四级按钮语义', () => {
  it('Lightbox Portal 携带主题与隔离类并升级关闭按钮为 subtle', () => {
    const tree = Lightbox({
      open: true,
      index: 0,
      items: [{ id: 'a1', title: '山径 01', imageUrl: '/img/01.png' }],
      label: '素材大图',
      closeLabel: '关闭灯箱',
      prevLabel: '上一张',
      nextLabel: '下一张',
      onClose: () => {},
      onIndexChange: () => {},
    });
    const portal = findElement(
      tree,
      (element) =>
        typeof element.props['className'] === 'string' &&
        element.props['className'].includes('psb-dialog-portal') &&
        element.props['className'].includes('psb-lightbox-portal'),
    );
    expect(portal).toBeDefined();
    expect(findByPsb(tree, 'lightbox-backdrop')).toBeDefined();
    const closeBtn = findByPsb(tree, 'lightbox-close');
    expect(String(closeBtn?.props['className'])).toContain('psb-button--subtle');
    expect(String(closeBtn?.props['className'])).not.toContain('psb-button--ghost');
  });

  it('SideDialog 与 WorkbenchTable 行操作按钮升级为 psb-button--subtle', () => {
    const dialogTree = SideDialog({
      open: true,
      onClose: () => {},
      title: '新建页面',
      children: '内容',
    });
    expect(String(findByPsb(dialogTree, 'side-dialog-close')?.props['className'])).toContain(
      'psb-button--subtle',
    );

    const tableTree = WorkbenchTable({
      columns: [{ key: 'title', label: '标题' }],
      rows: [{ id: 'r1', title: '首页' }],
      rowActions: [{ key: 'edit', label: '编辑', onSelect: () => {} }],
    });
    expect(String(findByPsb(tableTree, 'table-row-action')?.props['className'])).toContain(
      'psb-button--subtle',
    );
  });

  it('AppShell 支持 topbar 与 desktopShell 并隐藏冗余侧栏品牌块', () => {
    const html = renderToStaticMarkup(
      AppShell({
        desktopShell: true,
        topbar: createElement('div', null, '顶栏内容'),
        nav: '导航',
        main: '主区',
      }),
    );
    expect(html).toContain('data-topbar="true"');
    expect(html).toContain('data-desktop-shell="true"');
    expect(html).toContain('data-psb="topbar"');
    expect(html).toContain('顶栏内容');
    expect(html).toContain('data-has-brand="false"');
    expect(html).not.toContain('class="psb-brand"');
  });
});
