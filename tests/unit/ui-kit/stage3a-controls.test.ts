/**
 * 阶段 3-1 新增 Base UI 1.9 控件与组件升级的 SSR / 元素树断言：
 * Select / Switch / Checkbox / Tabs / Tooltip / TooltipProvider、
 * Lightbox Portal 隔离修复与四级按钮语义、AppShell 40px 顶栏槽位。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  AppShell,
  AspectRatioFrameIcon,
  Checkbox,
  DEFAULT_ICON_STROKE_WIDTH,
  DEFAULT_TOOLTIP_CLOSE_DELAY,
  DEFAULT_TOOLTIP_DELAY,
  DEFAULT_TOOLTIP_TIMEOUT,
  DarkroomCompareIcon,
  EditorialStreamIcon,
  ExifBadgeIcon,
  ImportPhotoIcon,
  JustifiedLayoutIcon,
  Lightbox,
  MasonryLayoutIcon,
  NavAddIcon,
  NavIcon,
  NavRemoveIcon,
  ResetIcon,
  Select,
  SideDialog,
  Switch,
  Tabs,
  Tooltip,
  TooltipProvider,
  TypeIcon,
  WatermarkFrameIcon,
  WorkbenchTable,
  normalizeEvenIconSize,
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

  it('Select 透传 ariaHidden / tabIndex、使用英文默认占位，并标记弹层供焦点陷阱识别', () => {
    const html = renderToStaticMarkup(
      createElement(Select, {
        label: 'Mirror',
        value: '',
        ariaHidden: true,
        tabIndex: -1,
        options: [{ value: 'a', label: 'Option A' }],
      }),
    );
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('Select…');

    const source = readFileSync(
      resolve(import.meta.dirname, '../../../packages/ui-kit/src/components/select.tsx'),
      'utf8',
    );
    expect(source).toMatch(/<BaseSelect\.Popup[\s\S]*?data-psb-select-popup="true"/u);
  });

  it('Select 支持内联 option.group 分组、空字符串选项主文字色、未知值回退与 value=null 回退 placeholder', () => {
    const nullWithDefaultHtml = renderToStaticMarkup(
      createElement(Select, {
        label: '批量归入',
        placeholder: '移入合集…',
        value: null,
        defaultValue: 'c1',
        options: [
          { value: 'c1', label: '山野合集', group: '常用' },
          { value: 'c2', label: '河岸子集', group: '其他' },
        ],
      }),
    );
    // value=null 即使传了 defaultValue 也必须显示 placeholder，不回落到 defaultValue
    expect(nullWithDefaultHtml).toContain('移入合集…');
    expect(nullWithDefaultHtml).not.toContain('山野合集');

    // 显式空字符串选项匹配时渲染其 label 并挂 psb-select-value-label 避免被 placeholder 变淡
    const emptyOptHtml = renderToStaticMarkup(
      createElement(Select, {
        label: '筛选分类',
        placeholder: '请选择…',
        value: '',
        options: [
          { value: '', label: '全部分类' },
          { value: 'a', label: '人像' },
        ],
      }),
    );
    expect(emptyOptHtml).toContain('psb-select-value-label');
    expect(emptyOptHtml).toContain('全部分类');
    expect(emptyOptHtml).not.toContain('请选择…');

    // value="" 且无空字符串选项时回退 placeholder；未知非空值回退显示原值不崩
    const emptyFallbackHtml = renderToStaticMarkup(
      createElement(Select, {
        label: '筛选分类',
        placeholder: '请选择…',
        value: '',
        options: [{ value: 'a', label: '人像' }],
      }),
    );
    expect(emptyFallbackHtml).toContain('请选择…');

    const orphanHtml = renderToStaticMarkup(
      createElement(Select, {
        label: '模板',
        placeholder: '请选择…',
        value: 'deleted-template',
        options: [{ value: 'a', label: '模板 A', disabled: true }],
      }),
    );
    expect(orphanHtml).toContain('deleted-template');

    // 内联 option.group 与空白分组名兼容渲染（不产生异常）
    const inlineGroupedHtml = renderToStaticMarkup(
      createElement(Select, {
        label: '细分品类',
        value: 'hero',
        options: [
          { value: 'all', label: '全部分类', group: '   ' },
          { value: 'hero', label: '开场', group: '推荐品类' },
          { value: 'detail', label: '作品详情', group: '细分品类', disabled: true },
        ],
      }),
    );
    expect(inlineGroupedHtml).toContain('开场');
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

    // 非受控未传 defaultValue 时，SSR 首帧自动选中首个可用页签并渲染对应面板（跳过禁用首项）
    const uncontrolledHtml = renderToStaticMarkup(
      createElement(Tabs, {
        label: '属性',
        items: [
          { value: 'locked', label: '禁用项', content: '禁用面板', disabled: true },
          { value: 'general', label: '常规', content: '常规面板' },
          { value: 'advanced', label: '高级', content: '高级面板' },
        ],
      }),
    );
    expect(uncontrolledHtml).toContain('aria-selected="true"');
    expect(uncontrolledHtml).toContain('常规面板');
    expect(uncontrolledHtml).not.toContain('禁用面板');
  });

  it('Tooltip 使用 render 属性挂载触发器，disabled 或空文案时直接透传子元素', () => {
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

    const emptyContentHtml = renderToStaticMarkup(
      createElement(Tooltip, {
        content: '   ',
        children: createElement('button', { type: 'button' }, '空提示'),
      }),
    );
    expect(emptyContentHtml).toBe('<button type="button">空提示</button>');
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

describe('D-17 摄影定制图标、语义别名与偶数像素归一 + A-17 Tooltip 组延迟契约', () => {
  it('8 枚零依赖摄影定制 SVG 图标均按 256×256 视框输出并支持 weight/duotone/fill', () => {
    const customIcons = [
      ['import-photo', ImportPhotoIcon],
      ['masonry-layout', MasonryLayoutIcon],
      ['justified-layout', JustifiedLayoutIcon],
      ['editorial-stream', EditorialStreamIcon],
      ['exif-badge', ExifBadgeIcon],
      ['aspect-ratio-frame', AspectRatioFrameIcon],
      ['darkroom-compare', DarkroomCompareIcon],
      ['watermark-frame', WatermarkFrameIcon],
    ] as const;

    for (const [key, Icon] of customIcons) {
      const html = renderToStaticMarkup(createElement(Icon, { size: 16, weight: 'duotone' }));
      expect(html).toContain(`data-icon="${key}"`);
      expect(html).toContain('viewBox="0 0 256 256"');
      expect(html).toContain('width="16"');
      expect(html).toContain('height="16"');
      expect(html).toContain('aria-hidden="true"');
    }
  });

  it('语义图标别名（ResetIcon/NavAddIcon/NavRemoveIcon/TypeIcon）与奇数像素自动归一至偶数像素生效', () => {
    expect(DEFAULT_ICON_STROKE_WIDTH).toBe(1.5);
    expect(normalizeEvenIconSize(11)).toBe(12);
    expect(normalizeEvenIconSize(13)).toBe(14);
    expect(normalizeEvenIconSize(15)).toBe(16);
    expect(normalizeEvenIconSize(17)).toBe(18);
    expect(normalizeEvenIconSize(16)).toBe(16);
    expect(normalizeEvenIconSize(0.2)).toBe(16);
    expect(normalizeEvenIconSize(Number.NaN)).toBe(16);

    const resetHtml = renderToStaticMarkup(createElement(ResetIcon, { size: 13 }));
    expect(resetHtml).toContain('data-icon="reset"');
    expect(resetHtml).toContain('width="14"');

    const navAddHtml = renderToStaticMarkup(createElement(NavAddIcon, { size: 15 }));
    expect(navAddHtml).toContain('data-icon="nav-add"');
    expect(navAddHtml).toContain('width="16"');

    const navRemoveHtml = renderToStaticMarkup(createElement(NavRemoveIcon));
    expect(navRemoveHtml).toContain('data-icon="nav-remove"');
    expect(navRemoveHtml).toContain('width="16"');

    const typeHtml = renderToStaticMarkup(createElement(TypeIcon, { size: 15 }));
    expect(typeHtml).toContain('data-icon="type"');
    expect(typeHtml).toContain('width="16"');

    const navIconHtml = renderToStaticMarkup(createElement(NavIcon, { name: 'media', size: 15 }));
    expect(navIconHtml).toContain('width="16"');
    expect(navIconHtml).toContain('height="16"');
  });

  it('TooltipProvider 保持 300ms 首次延迟与 400ms 同组 0ms 接续窗口', () => {
    expect(DEFAULT_TOOLTIP_DELAY).toBe(300);
    expect(DEFAULT_TOOLTIP_CLOSE_DELAY).toBe(80);
    expect(DEFAULT_TOOLTIP_TIMEOUT).toBe(400);

    const tree = TooltipProvider({ children: '内容' });
    expect(tree.props).toMatchObject({
      delay: 300,
      closeDelay: 80,
      timeout: 400,
    });
  });
});
