/**
 * ConfirmDialog 的专项断言（packages.md §5.11）。
 *
 * 已知边界：Base UI 1.9 的 Dialog.Popup 强制包在 Dialog.Portal 里，而 React 的
 * `renderToStaticMarkup` 会丢弃传送门内容——开态 markup 恒为空串。因此开态结构
 * 与回调接线用「直接调用组件函数」断言元素树（ConfirmDialog 自身不调 hooks，
 * 直接调用只创建元素、不执行 Base UI 的 hooks，见 helpers.ts 的说明）。
 */
import { describe, expect, it } from 'vitest';

import { ConfirmDialog } from '../../../packages/ui-kit/src/index.js';
import { renderToStaticMarkup } from '../../../packages/ui-kit/src/test-ssr.js';
import { findByPsb, findElement, invokeProp } from './helpers.js';

describe('ConfirmDialog', () => {
  it('关闭时不渲染任何内容', () => {
    const html = renderToStaticMarkup(
      ConfirmDialog({
        open: false,
        title: '删除作品',
        message: '确定要删除吗？',
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );
    expect(html).toBe('');
  });

  it('开启时 markup 为空是 Portal 的已知行为（钉住，防 Base UI 变更无感）', () => {
    const html = renderToStaticMarkup(
      ConfirmDialog({
        open: true,
        title: '删除作品',
        message: '确定要删除吗？',
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );
    expect(html).toBe('');
  });

  it('开态结构带标题与消息', () => {
    const tree = ConfirmDialog({
      open: true,
      title: '删除作品',
      message: '确定要删除吗？',
      onConfirm: () => {},
      onCancel: () => {},
    });
    expect(findByPsb(tree, 'confirm-dialog')).toBeDefined();
    expect(JSON.stringify(tree)).toContain('删除作品');
    expect(JSON.stringify(tree)).toContain('确定要删除吗？');
  });

  it('Portal 容器带主题作用域类，弹层在页面外也能拿到 --psb-* 角色', () => {
    const tree = ConfirmDialog({
      open: true,
      title: '删除作品',
      message: '确定要删除吗？',
      onConfirm: () => {},
      onCancel: () => {},
    });
    const portal = findElement(
      tree,
      (element) => element.props['className'] === 'psb-dialog-portal',
    );
    expect(portal).toBeDefined();
  });

  it('确认按钮只触发 onConfirm', () => {
    let confirmed = 0;
    let cancelled = 0;
    const tree = ConfirmDialog({
      open: true,
      title: '删除作品',
      message: '确定要删除吗？',
      onConfirm: () => {
        confirmed += 1;
      },
      onCancel: () => {
        cancelled += 1;
      },
    });
    invokeProp(findByPsb(tree, 'confirm-dialog-confirm')!, 'onClick');
    expect(confirmed).toBe(1);
    expect(cancelled).toBe(0);
  });

  it('取消按钮只触发 onCancel', () => {
    let confirmed = 0;
    let cancelled = 0;
    const tree = ConfirmDialog({
      open: true,
      title: '删除作品',
      message: '确定要删除吗？',
      onConfirm: () => {
        confirmed += 1;
      },
      onCancel: () => {
        cancelled += 1;
      },
    });
    invokeProp(findByPsb(tree, 'confirm-dialog-cancel')!, 'onClick');
    expect(cancelled).toBe(1);
    expect(confirmed).toBe(0);
  });

  it('Esc / 点背景经 onOpenChange(false) 归入取消', () => {
    let cancelled = 0;
    const tree = ConfirmDialog({
      open: true,
      title: '删除作品',
      message: '确定要删除吗？',
      onConfirm: () => {},
      onCancel: () => {
        cancelled += 1;
      },
    });
    // Dialog.Root 的关闭事件（Esc、点背景、Close 按钮）都走 onOpenChange。
    const root = findElement(tree, (element) => 'onOpenChange' in element.props);
    expect(root).toBeDefined();
    invokeProp(root!, 'onOpenChange', false, {});
    expect(cancelled).toBe(1);
  });

  it('未传按钮文案时使用英文兜底（Cancel / Confirm）', () => {
    const idleTree = ConfirmDialog({
      open: true,
      title: 'Delete work',
      message: 'Confirm action',
      onConfirm: () => {},
      onCancel: () => {},
    });
    expect(findByPsb(idleTree, 'confirm-dialog-cancel')!.props['children']).toBe('Cancel');
    expect(findByPsb(idleTree, 'confirm-dialog-confirm')!.props['children']).toBe('Confirm');

    const pendingTree = ConfirmDialog({
      open: true,
      title: 'Delete work',
      message: 'Confirm action',
      pending: true,
      onConfirm: () => {},
      onCancel: () => {},
    });
    expect(findByPsb(pendingTree, 'confirm-dialog-confirm')!.props['children']).toBe('Confirm');
  });

  it('自定义文案与 danger 变体落在确认按钮上', () => {
    const tree = ConfirmDialog({
      open: true,
      title: '删除页面',
      message: '删除后不可恢复',
      confirmLabel: '删除页面',
      cancelLabel: '保留',
      tone: 'danger',
      onConfirm: () => {},
      onCancel: () => {},
    });
    const confirm = findByPsb(tree, 'confirm-dialog-confirm')!;
    const cancel = findByPsb(tree, 'confirm-dialog-cancel')!;
    expect(confirm.props['children']).toBe('删除页面');
    expect(cancel.props['children']).toBe('保留');
    expect(String(confirm.props['className'])).toContain('psb-button--danger');
  });

  it('安全项（取消）排在确认之前，且确认按钮不抢默认焦点', () => {
    const tree = ConfirmDialog({
      open: true,
      title: '删除作品',
      message: '确定要删除吗？',
      onConfirm: () => {},
      onCancel: () => {},
    });
    const serialized = JSON.stringify(tree);
    expect(serialized.indexOf('confirm-dialog-cancel')).toBeLessThan(
      serialized.indexOf('confirm-dialog-confirm'),
    );
    expect(JSON.stringify(findByPsb(tree, 'confirm-dialog-cancel'))).not.toContain('autoFocus');
    expect(JSON.stringify(findByPsb(tree, 'confirm-dialog-confirm'))).not.toContain('autoFocus');
  });

  it('可选第三动作（未保存离开的「放弃改动」）：顺序在取消之后、确认之前，只触发自己', () => {
    let discarded = 0;
    let cancelled = 0;
    let confirmed = 0;
    const tree = ConfirmDialog({
      open: true,
      title: '有未保存的修改',
      message: '离开前要先保存吗？',
      alternateAction: {
        label: '放弃改动',
        onClick: () => {
          discarded += 1;
        },
      },
      onConfirm: () => {
        confirmed += 1;
      },
      onCancel: () => {
        cancelled += 1;
      },
    });
    const alternate = findByPsb(tree, 'confirm-dialog-alternate')!;
    expect(alternate.props['children']).toBe('放弃改动');
    invokeProp(alternate, 'onClick');
    expect(discarded).toBe(1);
    expect(confirmed).toBe(0);
    expect(cancelled).toBe(0);

    const serialized = JSON.stringify(tree);
    expect(serialized.indexOf('confirm-dialog-cancel')).toBeLessThan(
      serialized.indexOf('confirm-dialog-alternate'),
    );
    expect(serialized.indexOf('confirm-dialog-alternate')).toBeLessThan(
      serialized.indexOf('confirm-dialog-confirm'),
    );
  });

  it('pending 同时禁用第三动作', () => {
    const tree = ConfirmDialog({
      open: true,
      title: '有未保存的修改',
      message: '离开前要先保存吗？',
      pending: true,
      alternateAction: { label: '放弃改动', onClick: () => {} },
      onConfirm: () => {},
      onCancel: () => {},
    });
    expect(findByPsb(tree, 'confirm-dialog-alternate')!.props['disabled']).toBe(true);
  });

  it('children 渲染在描述之后；wide 与 confirmDisabled 落到弹层与确认按钮', () => {
    const tree = ConfirmDialog({
      open: true,
      wide: true,
      title: '变更预览',
      message: '确认后才会换版',
      confirmDisabled: true,
      children: '四块预览内容',
      onConfirm: () => {},
      onCancel: () => {},
    });
    expect(JSON.stringify(findByPsb(tree, 'confirm-dialog-body'))).toContain('四块预览内容');
    expect(findByPsb(tree, 'confirm-dialog')!.props['data-wide']).toBe('true');
    expect(findByPsb(tree, 'confirm-dialog-confirm')!.props['disabled']).toBe(true);
  });

  it('pending 禁用两个按钮并忽略关闭请求', () => {
    let cancelled = 0;
    const tree = ConfirmDialog({
      open: true,
      title: '发布站点',
      message: '发布不能撤回',
      pending: true,
      pendingLabel: '发布中…',
      onConfirm: () => {},
      onCancel: () => {
        cancelled += 1;
      },
    });
    const confirm = findByPsb(tree, 'confirm-dialog-confirm')!;
    const cancel = findByPsb(tree, 'confirm-dialog-cancel')!;
    expect(confirm.props['disabled']).toBe(true);
    expect(cancel.props['disabled']).toBe(true);
    expect(confirm.props['aria-busy']).toBe('true');
    expect(confirm.props['children']).toBe('发布中…');

    const root = findElement(tree, (element) => 'onOpenChange' in element.props);
    invokeProp(root!, 'onOpenChange', false, {});
    expect(cancelled).toBe(0);

    // 即使代码直接触发按钮 onClick，pending / disabled 护栏仍阻断回调
    let confirmedWhenPending = 0;
    let altWhenDisabled = 0;
    const guarded = ConfirmDialog({
      open: true,
      title: '发布站点',
      message: '发布不能撤回',
      pending: true,
      confirmDisabled: true,
      alternateAction: {
        label: '放弃',
        disabled: true,
        onClick: () => {
          altWhenDisabled += 1;
        },
      },
      onConfirm: () => {
        confirmedWhenPending += 1;
      },
      onCancel: () => {
        cancelled += 1;
      },
    });
    invokeProp(findByPsb(guarded, 'confirm-dialog-cancel')!, 'onClick');
    invokeProp(findByPsb(guarded, 'confirm-dialog-confirm')!, 'onClick');
    invokeProp(findByPsb(guarded, 'confirm-dialog-alternate')!, 'onClick');
    expect(cancelled).toBe(0);
    expect(confirmedWhenPending).toBe(0);
    expect(altWhenDisabled).toBe(0);
  });
});
