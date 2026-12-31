/**
 * 通用 `<Dialog>` 组件与 Video-10（V2-01..V2-10）`@psb/ui-kit` 基础契约断言。
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  Checkbox,
  ConfirmDialog,
  Dialog,
  Drawer,
  Lightbox,
  SaveDock,
  SegmentedControl,
  Select,
  SideDialog,
  Switch,
  TypeIcon,
} from '../../../packages/ui-kit/src/index.js';
import { createElement, renderToStaticMarkup } from '../../../packages/ui-kit/src/test-ssr.js';
import { findByPsb, findElement, invokeProp } from './helpers.js';

const repoRoot = join(import.meta.dirname, '..', '..', '..');

const CANONICAL_FONT_SIZES = new Set(['12px', '14px', '16px', '20px', '24px', '34px']);

describe('Dialog 通用模态框（V2-10）', () => {
  it('关闭时不渲染；开态输出 Portal 作用域、标题、CloseIcon(16px)、正文与主按钮居右底栏', () => {
    expect(
      renderToStaticMarkup(
        Dialog({ open: false, onClose: () => {}, title: '标题', children: '内容' }),
      ),
    ).toBe('');

    const tree = Dialog({
      open: true,
      onClose: () => {},
      title: '导出设置',
      description: '配置导出的画质与尺寸',
      size: 'lg',
      footerStart: '重置默认',
      footer: '确认导出',
      children: '表单主体',
    });

    const portal = findElement(
      tree,
      (element) => element.props['className'] === 'psb-dialog-portal',
    );
    expect(portal).toBeDefined();

    const popup = findByPsb(tree, 'dialog');
    expect(popup).toBeDefined();
    expect(popup?.props['data-size']).toBe('lg');

    const closeBtn = findByPsb(tree, 'dialog-close');
    expect(closeBtn).toBeDefined();
    expect(closeBtn?.props['aria-label']).toBe('Close');
    const closeIcon = findElement(closeBtn, (el) => el.props['size'] === 16);
    expect(closeIcon).toBeDefined();

    const footer = findByPsb(tree, 'dialog-footer');
    expect(footer).toBeDefined();
    expect(footer?.props['data-has-start']).toBe('true');
    expect(JSON.stringify(footer)).toContain('psb-dialog-footer-start');
    expect(JSON.stringify(footer)).toContain('psb-dialog-footer-end');
  });

  it('onOpenChange(false) 与关闭按钮归入 onClose；dismissible=false 时禁用关闭', () => {
    let closed = 0;
    const tree = Dialog({
      open: true,
      onClose: () => {
        closed += 1;
      },
      title: '详情',
      children: '内容',
    });
    const root = findElement(tree, (element) => 'onOpenChange' in element.props)!;
    invokeProp(root, 'onOpenChange', false, {});
    invokeProp(findByPsb(tree, 'dialog-close')!, 'onClick');
    expect(closed).toBe(2);

    let lockedClosed = 0;
    let canceled = false;
    const lockedTree = Dialog({
      open: true,
      dismissible: false,
      onClose: () => {
        lockedClosed += 1;
      },
      title: '处理中',
      children: '内容',
    });
    const lockedRoot = findElement(lockedTree, (element) => 'onOpenChange' in element.props)!;
    expect(lockedRoot.props['disablePointerDismissal']).toBe(true);
    invokeProp(lockedRoot, 'onOpenChange', false, {
      cancel: () => {
        canceled = true;
      },
    });
    invokeProp(findByPsb(lockedTree, 'dialog-close')!, 'onClick');
    expect(lockedClosed).toBe(0);
    expect(canceled).toBe(true);
    expect(findByPsb(lockedTree, 'dialog-close')?.props['disabled']).toBe(true);

    // ConfirmDialog pending=true 同步禁用点外关闭并 cancel onOpenChange
    let confirmCanceled = false;
    const pendingConfirm = ConfirmDialog({
      open: true,
      pending: true,
      title: '发布中',
      message: '请稍候',
      onConfirm: () => {},
      onCancel: () => {},
    });
    const confirmRoot = findElement(pendingConfirm, (element) => 'onOpenChange' in element.props)!;
    expect(confirmRoot.props['disablePointerDismissal']).toBe(true);
    invokeProp(confirmRoot, 'onOpenChange', false, {
      cancel: () => {
        confirmCanceled = true;
      },
    });
    expect(confirmCanceled).toBe(true);
  });

  it('跨组件 Esc 协调：已被内层 Select/Menu/Tooltip 消费（defaultPrevented）、IME keyCode=229 或存在更高层开态弹层时不误关父弹窗；锁定态拒关时消费 Esc 防穿透', () => {
    const mockPopups = (selectors: ReadonlySet<string>, fn: () => void): void => {
      const prevDoc = globalThis.document;
      const fakeDoc = {
        querySelector: (selector: string) => {
          for (const active of selectors) {
            if (selector.includes(active)) {
              return {};
            }
          }
          return null;
        },
      } as unknown as Document;
      Object.defineProperty(globalThis, 'document', {
        value: fakeDoc,
        configurable: true,
        writable: true,
      });
      try {
        fn();
      } finally {
        if (prevDoc === undefined) {
          Reflect.deleteProperty(globalThis, 'document');
        } else {
          Object.defineProperty(globalThis, 'document', {
            value: prevDoc,
            configurable: true,
            writable: true,
          });
        }
      }
    };

    // 1. 内层 Select / Tooltip / Menu 已 preventDefault() 的 Esc，四种 Base UI 弹层均不得关闭
    let closedCount = 0;
    const dialogRoot = findElement(
      Dialog({ open: true, onClose: () => (closedCount += 1), title: 'D', children: 'c' }),
      (el) => 'onOpenChange' in el.props,
    )!;
    const sideRoot = findElement(
      SideDialog({ open: true, onClose: () => (closedCount += 1), title: 'S', children: 'c' }),
      (el) => 'onOpenChange' in el.props,
    )!;
    const confirmRoot = findElement(
      ConfirmDialog({
        open: true,
        title: 'C',
        message: 'm',
        onConfirm: () => {},
        onCancel: () => (closedCount += 1),
      }),
      (el) => 'onOpenChange' in el.props,
    )!;
    const lightboxRoot = findElement(
      Lightbox({
        open: true,
        index: 0,
        items: [{ id: '1', title: 'T', imageUrl: '/a.jpg' }],
        label: 'L',
        closeLabel: '关闭',
        prevLabel: '上',
        nextLabel: '下',
        onIndexChange: () => {},
        onClose: () => (closedCount += 1),
      }),
      (el) => 'onOpenChange' in el.props,
    )!;

    for (const root of [dialogRoot, sideRoot, confirmRoot, lightboxRoot]) {
      let canceled = false;
      invokeProp(root, 'onOpenChange', false, {
        reason: 'escape-key',
        event: { defaultPrevented: true },
        cancel: () => {
          canceled = true;
        },
      });
      expect(canceled).toBe(true);

      // Windows/Electron IME keyCode=229 同样不得关闭弹窗，且必须放行 allowPropagation() 避免 Base UI useDismiss 吞掉 IME 事件
      let imeCanceled = false;
      let imeAllowedPropagation = false;
      invokeProp(root, 'onOpenChange', false, {
        reason: 'escape-key',
        event: { defaultPrevented: false, isComposing: false, keyCode: 229 },
        cancel: () => {
          imeCanceled = true;
        },
        allowPropagation: () => {
          imeAllowedPropagation = true;
        },
      });
      expect(imeCanceled).toBe(true);
      expect(imeAllowedPropagation).toBe(true);
    }
    expect(closedCount).toBe(0);

    // 2. 焦点不在内层弹层时，DOM 中存在开态 Select 弹层仍阻止父级 Dialog / SideDialog / ConfirmDialog / Lightbox 误关，且放行传播、不 preventDefault 让 Select 自己关闭
    mockPopups(new Set(['.psb-select-popup[data-open]']), () => {
      for (const root of [dialogRoot, sideRoot, confirmRoot, lightboxRoot]) {
        let canceled = false;
        let allowedPropagation = false;
        let prevented = false;
        invokeProp(root, 'onOpenChange', false, {
          reason: 'escape-key',
          event: {
            defaultPrevented: false,
            preventDefault: () => {
              prevented = true;
            },
          },
          cancel: () => {
            canceled = true;
          },
          allowPropagation: () => {
            allowedPropagation = true;
          },
        });
        expect(canceled).toBe(true);
        expect(allowedPropagation).toBe(true);
        expect(prevented).toBe(false);
      }
      expect(closedCount).toBe(0);
    });

    // 3. 兄弟 ConfirmDialog 开态时：下层 Dialog / SideDialog 让位，ConfirmDialog 自己正常关闭
    mockPopups(new Set(['[data-psb="confirm-dialog"][data-open]']), () => {
      let dialogCanceled = false;
      let sideCanceled = false;
      let confirmCanceled = false;
      invokeProp(dialogRoot, 'onOpenChange', false, {
        reason: 'escape-key',
        event: { defaultPrevented: false },
        cancel: () => {
          dialogCanceled = true;
        },
      });
      invokeProp(sideRoot, 'onOpenChange', false, {
        reason: 'escape-key',
        event: { defaultPrevented: false },
        cancel: () => {
          sideCanceled = true;
        },
      });
      invokeProp(confirmRoot, 'onOpenChange', false, {
        reason: 'escape-key',
        event: { defaultPrevented: false },
        cancel: () => {
          confirmCanceled = true;
        },
      });
      expect(dialogCanceled).toBe(true);
      expect(sideCanceled).toBe(true);
      expect(confirmCanceled).toBe(false);
      expect(closedCount).toBe(1);
    });

    // 4. dismissible=false 的 Dialog 与 pending=true 的 ConfirmDialog 拒关 Esc 时同时调用 preventDefault() 防下层穿透
    const lockedDialog = findElement(
      Dialog({
        open: true,
        dismissible: false,
        onClose: () => {},
        title: '锁定',
        children: 'c',
      }),
      (el) => 'onOpenChange' in el.props,
    )!;
    const lockedConfirm = findElement(
      ConfirmDialog({
        open: true,
        pending: true,
        title: '提交中',
        message: '请稍候',
        onConfirm: () => {},
        onCancel: () => {},
      }),
      (el) => 'onOpenChange' in el.props,
    )!;
    for (const lockedRoot of [lockedDialog, lockedConfirm]) {
      let canceled = false;
      let allowedPropagation = false;
      let prevented = false;
      invokeProp(lockedRoot, 'onOpenChange', false, {
        reason: 'escape-key',
        event: {
          defaultPrevented: false,
          preventDefault: () => {
            prevented = true;
          },
        },
        cancel: () => {
          canceled = true;
        },
        allowPropagation: () => {
          allowedPropagation = true;
        },
      });
      expect(canceled).toBe(true);
      expect(allowedPropagation).toBe(false);
      expect(prevented).toBe(true);
    }

    // 5. Base UI 关闭后仍驻留 DOM 的 .psb-select-popup[data-closed] / 祖先 [hidden][data-closed] / [data-ending-style] 不得阻断后续 Escape 关闭弹窗
    const makeFakeElement = (
      attrs: Readonly<Record<string, string>>,
      parent?: { hasAttribute: (name: string) => boolean; closest: (sel: string) => unknown },
    ) => {
      const el = {
        hasAttribute: (name: string) => Object.prototype.hasOwnProperty.call(attrs, name),
        closest: (selector: string): unknown => {
          const tokens = selector.split(',').map((s) => s.trim());
          const matchesSelf = tokens.some((tok) => {
            const m = /^\[([^\]]+)\]$/u.exec(tok);
            return m !== null && Object.prototype.hasOwnProperty.call(attrs, m[1]!);
          });
          if (matchesSelf) {
            return el;
          }
          return parent ? parent.closest(selector) : null;
        },
      };
      return el;
    };

    const withFakeQueryAll = (nodes: readonly unknown[], fn: () => void): void => {
      const prevDoc = globalThis.document;
      const fakeDoc = {
        querySelectorAll: () => nodes,
        querySelector: () => nodes[0] ?? null,
      } as unknown as Document;
      Object.defineProperty(globalThis, 'document', {
        value: fakeDoc,
        configurable: true,
        writable: true,
      });
      try {
        fn();
      } finally {
        if (prevDoc === undefined) {
          Reflect.deleteProperty(globalThis, 'document');
        } else {
          Object.defineProperty(globalThis, 'document', {
            value: prevDoc,
            configurable: true,
            writable: true,
          });
        }
      }
    };

    const closedPositioner = makeFakeElement({ 'data-closed': '', hidden: '' });
    const endingPositioner = makeFakeElement({ 'data-ending-style': '' });
    const closedSelectPopup = makeFakeElement({ 'data-closed': '' }, closedPositioner);
    const endingSelectPopup = makeFakeElement({ 'data-open': '', 'data-ending-style': '' });
    const endingAncestorPopup = makeFakeElement({ 'data-open': '' }, endingPositioner);
    const inertPopup = {
      hasAttribute: (name: string) => name === 'inert' || name === 'data-open',
    };
    const hiddenOpenPopup = makeFakeElement({ 'data-open': '' }, closedPositioner);
    const realOpenPositioner = makeFakeElement({ 'data-open': '' });
    const realOpenSelectPopup = makeFakeElement({ 'data-open': '' }, realOpenPositioner);

    // 仅存在已关闭 / 退场（自身或祖先）/ inert / 隐藏祖先内的 Select 弹层时，Escape 必须正常关闭 Dialog
    let closedAfterSelectCount = 0;
    const closeableDialogRoot = findElement(
      Dialog({
        open: true,
        onClose: () => {
          closedAfterSelectCount += 1;
        },
        title: '新建',
        children: '内容',
      }),
      (el) => 'onOpenChange' in el.props,
    )!;
    withFakeQueryAll(
      [closedSelectPopup, endingSelectPopup, endingAncestorPopup, inertPopup, hiddenOpenPopup],
      () => {
        let canceled = false;
        invokeProp(closeableDialogRoot, 'onOpenChange', false, {
          reason: 'escape-key',
          event: { defaultPrevented: false },
          cancel: () => {
            canceled = true;
          },
        });
        expect(canceled).toBe(false);
      },
    );
    expect(closedAfterSelectCount).toBe(1);

    // 当同时存在真正开态且可见的 Select 弹层时，仍正确让位不误关父弹窗
    withFakeQueryAll([closedSelectPopup, realOpenSelectPopup], () => {
      let canceled = false;
      invokeProp(closeableDialogRoot, 'onOpenChange', false, {
        reason: 'escape-key',
        event: { defaultPrevented: false },
        cancel: () => {
          canceled = true;
        },
      });
      expect(canceled).toBe(true);
    });
    expect(closedAfterSelectCount).toBe(1);

    // 祖先 display: none 或自身 visibility: hidden 的弹层同样不得阻断后续 Escape 关闭弹窗
    class FakeElement {
      readonly parentElement: FakeElement | null;
      readonly display: string;
      readonly visibility: string;
      constructor(display: string, visibility: string, parent: FakeElement | null = null) {
        this.display = display;
        this.visibility = visibility;
        this.parentElement = parent;
      }
      hasAttribute(): boolean {
        return false;
      }
      closest(): null {
        return null;
      }
    }
    const prevWindow = globalThis.window;
    const prevElement = globalThis.Element;
    Object.defineProperty(globalThis, 'Element', {
      value: FakeElement,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: {
        getComputedStyle: (node: FakeElement) => ({
          display: node.display,
          visibility: node.visibility,
        }),
      },
      configurable: true,
      writable: true,
    });
    try {
      const displayNoneAncestor = new FakeElement('none', 'visible');
      const popupUnderHiddenAncestor = new FakeElement('block', 'visible', displayNoneAncestor);
      const visibilityHiddenPopup = new FakeElement('block', 'hidden');
      const visiblePopup = new FakeElement('block', 'visible', new FakeElement('block', 'visible'));

      withFakeQueryAll([popupUnderHiddenAncestor, visibilityHiddenPopup], () => {
        let canceled = false;
        invokeProp(closeableDialogRoot, 'onOpenChange', false, {
          reason: 'escape-key',
          event: { defaultPrevented: false },
          cancel: () => {
            canceled = true;
          },
        });
        expect(canceled).toBe(false);
      });
      expect(closedAfterSelectCount).toBe(2);

      withFakeQueryAll([popupUnderHiddenAncestor, visiblePopup], () => {
        let canceled = false;
        invokeProp(closeableDialogRoot, 'onOpenChange', false, {
          reason: 'escape-key',
          event: { defaultPrevented: false },
          cancel: () => {
            canceled = true;
          },
        });
        expect(canceled).toBe(true);
      });
      expect(closedAfterSelectCount).toBe(2);
    } finally {
      if (prevWindow === undefined) {
        Reflect.deleteProperty(globalThis, 'window');
      } else {
        Object.defineProperty(globalThis, 'window', {
          value: prevWindow,
          configurable: true,
          writable: true,
        });
      }
      if (prevElement === undefined) {
        Reflect.deleteProperty(globalThis, 'Element');
      } else {
        Object.defineProperty(globalThis, 'Element', {
          value: prevElement,
          configurable: true,
          writable: true,
        });
      }
    }
  });
});

describe('Video-10（V2-01..V2-10）ui-kit 基础契约护栏', () => {
  it('V2-02：Checkbox 12px Phosphor 图标、Drawer/SideDialog 16px 关闭图标、Select 14px 偶数图标、TypeIcon 导出', () => {
    const checkedHtml = renderToStaticMarkup(
      createElement(Checkbox, { checked: true, label: '已选' }),
    );
    expect(checkedHtml).toContain('data-icon="check"');
    expect(checkedHtml).toContain('viewBox="0 0 256 256"');
    expect(checkedHtml).toContain('width="12"');

    const indetHtml = renderToStaticMarkup(
      createElement(Checkbox, { checked: false, indeterminate: true, ariaLabel: '部分选中' }),
    );
    expect(indetHtml).toContain('data-icon="minus"');
    expect(indetHtml).toContain('viewBox="0 0 256 256"');
    expect(indetHtml).toContain('width="12"');

    const drawerHtml = renderToStaticMarkup(
      createElement(Drawer, {
        open: true,
        title: '检查',
        closeLabel: '关闭',
        onClose: () => {},
        footer: '底部操作',
        children: '正文',
      }),
    );
    expect(drawerHtml).toContain('width="16"');
    expect(drawerHtml).toContain('height="16"');
    expect(drawerHtml).toContain('viewBox="0 0 256 256"');
    expect(drawerHtml).toContain('data-psb="drawer-footer"');

    const sideTree = SideDialog({
      open: true,
      onClose: () => {},
      title: '侧滑框',
      children: '内容',
    });
    const sideClose = findByPsb(sideTree, 'side-dialog-close');
    expect(findElement(sideClose, (el) => el.props['size'] === 16)).toBeDefined();

    const selectHtml = renderToStaticMarkup(
      createElement(Select, {
        label: '排序',
        value: 'date',
        options: [{ value: 'date', label: '按日期' }],
      }),
    );
    expect(selectHtml).toContain('width="14"');
    expect(selectHtml).toContain('height="14"');
    expect(selectHtml).not.toContain('width="13"');

    const typeIconHtml = renderToStaticMarkup(createElement(TypeIcon, { size: 16 }));
    expect(typeIconHtml).toContain('data-icon="type"');
    expect(typeIconHtml).toContain('viewBox="0 0 256 256"');
    expect(typeIconHtml).toContain('width="16"');
  });

  it('V2-05：SaveDock 已保存静息态不渲染绿点，改为中性对勾图标；未保存/保存中/失败保留状态点', () => {
    const savedHtml = renderToStaticMarkup(
      createElement(SaveDock, {
        state: 'saved',
        message: '已保存',
        saveLabel: '保存',
        onSave: () => {},
      }),
    );
    expect(savedHtml).not.toContain('psb-save-dock-dot');
    expect(savedHtml).toContain('psb-save-dock-check');
    expect(savedHtml).toContain('data-icon="check"');

    const dirtyHtml = renderToStaticMarkup(
      createElement(SaveDock, {
        state: 'dirty',
        message: '有未保存改动',
        saveLabel: '保存',
        onSave: () => {},
      }),
    );
    expect(dirtyHtml).toContain('psb-save-dock-dot');
    expect(dirtyHtml).not.toContain('psb-save-dock-check');
  });

  it('V2-10：SegmentedControl / Switch / Select 统一增强属性可无错渲染', () => {
    const segHtml = renderToStaticMarkup(
      createElement(SegmentedControl<'text' | 'logo'>, {
        label: '水印类型',
        value: 'text',
        size: 'sm',
        fullWidth: true,
        options: [
          { value: 'text', label: '文字', icon: createElement(TypeIcon, { size: 14 }) },
          { value: 'logo', label: '图片' },
        ],
        onChange: () => {},
      }),
    );
    expect(segHtml).toContain('data-size="sm"');
    expect(segHtml).toContain('data-full-width="true"');
    expect(segHtml).toContain('psb-segmented-option-icon');

    const swHtml = renderToStaticMarkup(
      createElement(Switch, {
        checked: false,
        ariaLabel: '开启保护',
        testId: 'prot-switch',
      }),
    );
    expect(swHtml).toContain('data-testid="prot-switch"');
    expect(swHtml).toContain('aria-label="开启保护"');

    const selHtml = renderToStaticMarkup(
      createElement(Select, {
        ariaLabel: '位置',
        invalid: true,
        testId: 'pos-select',
        options: [{ value: 'br', label: '右下角' }],
        value: 'br',
      }),
    );
    expect(selHtml).toContain('aria-invalid="true"');
    expect(selHtml).toContain('data-testid="pos-select"');
  });

  it('V2-01/V2-03/V2-05/V2-07：ui-kit CSS 严守六档字阶（零半像素）、稳定滚动槽位、零静态绿点与零装饰渐变', async () => {
    const cssFiles = [
      'packages/ui-kit/src/workbench-theme.css',
      'packages/ui-kit/src/styles/tokens-bridge.css',
      'packages/ui-kit/src/styles/layout.css',
      'packages/ui-kit/src/styles/base-controls.css',
      'packages/ui-kit/src/styles/fluid-motion.css',
      'packages/ui-kit/src/styles/overlay.css',
    ];
    const contents = await Promise.all(
      cssFiles.map(async (rel) => [rel, await readFile(join(repoRoot, rel), 'utf8')] as const),
    );
    const byPath = new Map(contents);

    const themeCss = byPath.get('packages/ui-kit/src/workbench-theme.css')!;
    expect(themeCss).toContain('--psb-text-xs: 12px;');
    expect(themeCss).toContain('--psb-text-sm: 14px;');
    expect(themeCss).toContain('--psb-text-md: 16px;');
    expect(themeCss).toContain('--psb-text-lg: 20px;');
    expect(themeCss).toContain('--psb-text-xl: 24px;');
    expect(themeCss).toContain('--psb-text-kpi: 34px;');

    // 100% 扫描 ui-kit CSS 的全部 font-size 声明与 --psb-text-* 像素定义，零半像素与零非标档位
    for (const [rel, css] of contents) {
      const fontSizeMatches = [...css.matchAll(/font-size:\s*([^;]+);/gu)];
      for (const match of fontSizeMatches) {
        const value = match[1]!.trim();
        const pxTokens = [...value.matchAll(/\d+(?:\.\d+)?px/gu)].map((m) => m[0]);
        for (const px of pxTokens) {
          expect(
            CANONICAL_FONT_SIZES.has(px),
            `off-scale font-size "${px}" in ${rel}: ${value}`,
          ).toBe(true);
        }
      }

      const tokenDefMatches = [...css.matchAll(/--psb-text-[a-z-]+:\s*(\d+(?:\.\d+)?px);/gu)];
      for (const match of tokenDefMatches) {
        expect(
          CANONICAL_FONT_SIZES.has(match[1]!),
          `off-scale type token "${match[0]}" in ${rel}`,
        ).toBe(true);
      }

      // V2-01：除 tokens-bridge.css 的功能性 mask-image 滚动边缘淡出外，零渐变与发光 text-shadow
      expect(css, `text-shadow found in ${rel}`).not.toContain('text-shadow');
      if (rel !== 'packages/ui-kit/src/styles/tokens-bridge.css') {
        expect(css, `unexpected gradient in ${rel}`).not.toMatch(
          /(?:linear|radial|conic)-gradient/u,
        );
      }
    }

    // V2-03：全部核心纵向滚动容器均声明 scrollbar-gutter: stable
    const layoutCss = byPath.get('packages/ui-kit/src/styles/layout.css')!;
    const overlayCss = byPath.get('packages/ui-kit/src/styles/overlay.css')!;
    const baseControlsCss = byPath.get('packages/ui-kit/src/styles/base-controls.css')!;
    const bridgeCss = byPath.get('packages/ui-kit/src/styles/tokens-bridge.css')!;

    expect(layoutCss).toContain('scrollbar-gutter: stable;');
    expect(overlayCss).toContain('scrollbar-gutter: stable;');
    expect(baseControlsCss).toContain('scrollbar-gutter: stable;');
    expect(bridgeCss).toContain('scrollbar-gutter: stable;');

    // V2-05：默认状态点为中性灰，静态 saved 态无绿点，保留专用 .psb-live-dot
    expect(layoutCss).toMatch(
      /\.psb-status-dot\s*\{[^}]*background-color:\s*var\(--psb-text-subtle\)/u,
    );
    expect(layoutCss).toContain('.psb-live-dot');
    expect(layoutCss).not.toMatch(
      /\.psb-save-dock\[data-state='saved'\]\s*\.psb-save-dock-dot\s*\{[^}]*--psb-success/u,
    );

    // Z-index 层级阶梯与无未定义 --psb-* 令牌 + Select 实底保护 + 禁用页签样式
    expect(overlayCss).toContain(".psb-dialog-backdrop[data-psb='dialog-backdrop']");
    expect(overlayCss).toContain('z-index: var(--psb-z-dialog, 500);');
    expect(baseControlsCss).toContain('z-index: var(--psb-z-select-popup, 1100);');
    expect(baseControlsCss).toContain('.psb-tabs-tab[data-disabled]');
    expect(layoutCss).toContain('button.psb-diagnosis-message');
    expect(overlayCss).toContain('z-index: var(--psb-z-tooltip);');
    expect(baseControlsCss).toMatch(/\.psb-select-popup\s*\{[^}]*--psb-surface-popover[^}]*\}/u);
    expect(baseControlsCss).not.toMatch(/\.psb-select-popup\s*\{[^}]*(?:--psb-glass-bg|blur\()/u);

    const definedVars = new Set<string>();
    const uiTokensCss = await readFile(join(repoRoot, 'packages/ui-tokens/src/tokens.css'), 'utf8');
    for (const css of [uiTokensCss, ...contents.map(([, c]) => c)]) {
      const stripped = css.replace(/\/\*[\s\S]*?\*\//gu, '');
      for (const m of stripped.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/gu)) {
        definedVars.add(m[1]!);
      }
    }
    for (const [rel, css] of contents) {
      const stripped = css.replace(/\/\*[\s\S]*?\*\//gu, '');
      for (const m of stripped.matchAll(/var\(\s*(--psb-[a-zA-Z0-9_-]+)/gu)) {
        expect(definedVars.has(m[1]!), `undefined CSS var ${m[1]!} in ${rel}`).toBe(true);
      }
      expect(stripped, `box-shadow transition found in ${rel}`).not.toMatch(
        /transition\s*:[^;]*box-shadow[^;]*;/su,
      );
      // 防止 Vite 8 LightningCSS 去重时把标准 backdrop-filter 删掉只留 -webkit-backdrop-filter
      expect(
        stripped,
        `standard backdrop-filter declared before -webkit-backdrop-filter in ${rel}`,
      ).not.toMatch(/(?<![-\w])backdrop-filter\s*:[^;{}]+;\s*-webkit-backdrop-filter\s*:/su);
    }
  });
});
