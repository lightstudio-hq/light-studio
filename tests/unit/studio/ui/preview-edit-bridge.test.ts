/** 预览点字桥的纯判定层：同页同类板块按 instanceId 分开，共用文字带来源。 */
import { describe, expect, it } from 'vitest';

import {
  describeTextSlots,
  mountPreviewTextBridge,
  resolveBindingText,
} from '../../../../apps/studio/src/ui/features/page-editor/preview-edit-bridge.js';
import type { PreviewBridgeInput } from '../../../../apps/studio/src/ui/features/page-editor/preview-edit-bridge.js';

const options = {
  pageId: '01JD8Q2W3X4Y5Z6A7B8C9D0E3H',
  pages: [{ id: '01JD8Q2W3X4Y5Z6A7B8C9D0E3H', title: '当前页' }],
  works: [{ id: 'W1', title: '共用作品' }],
  assets: [],
} as unknown as PreviewBridgeInput['options'];

function input(blocks: PreviewBridgeInput['blocks']): PreviewBridgeInput {
  return {
    blocks,
    manifests: [
      {
        blockId: 'hero',
        version: '1.0.0',
        digest: 'x',
        manifest: {
          id: 'hero',
          version: '1.0.0',
          styleFamilyId: 'f',
          pageKinds: ['home'],
          name: {},
          inputs: [
            { name: 'copy', type: 'text', required: true, role: 'content', localizable: true },
            {
              name: 'subtitle',
              type: 'text',
              required: false,
              role: 'decoration',
              localizable: true,
            },
          ],
          variants: [],
        },
      },
    ],
    locale: 'zh-CN',
    sourceLocale: 'zh-CN',
    options,
    labels: {
      editableHint: '点击编辑',
      emptySlot: '未填写：{name}',
      sourcePrefix: '来源：',
      sharedWarning: '共用内容',
    },
    onPick: () => undefined,
  };
}

const block = (instanceId: string, copy: string) =>
  ({
    source: 'design',
    instanceId,
    blockId: 'hero',
    blockVersion: '1.0.0',
    variantId: 'default',
    params: {},
    bindings: { copy: { type: 'text', value: { 'zh-CN': copy } } },
  }) as unknown as PreviewBridgeInput['blocks'][number];

describe('describeTextSlots', () => {
  it('两个同类板块按各自 instanceId 返回自己的文字位', () => {
    const slots = describeTextSlots(input([block('I1', '第一块'), block('I2', '第二块')]));
    expect(slots).toHaveLength(4);
    expect(slots.map((slot) => [slot.instanceId, slot.inputName, slot.value])).toEqual([
      ['I1', 'copy', '第一块'],
      ['I1', 'subtitle', ''],
      ['I2', 'copy', '第二块'],
      ['I2', 'subtitle', ''],
    ]);
    expect(
      slots.find((slot) => slot.inputName === 'copy' && slot.value === '第二块')?.required,
    ).toBe(true);
  });

  it('entity-field 带来源且标为共用，不把共享字段当本板块文字', () => {
    const shared = resolveBindingText(
      { type: 'entity-field', entity: 'work', id: 'W1', field: 'title' },
      options,
      'zh-CN',
      'zh-CN',
    );
    expect(shared).toEqual({
      value: '共用作品',
      source: 'work:W1.title',
      shared: true,
    });
  });

  it('text 绑定按 BCP-47 同源回退解析并保留显式留空语义', () => {
    const base = input([
      {
        source: 'design',
        instanceId: 'I_BCP',
        blockId: 'hero',
        blockVersion: '1.0.0',
        variantId: 'default',
        params: {},
        bindings: {
          copy: {
            type: 'text',
            value: { 'en-US': 'Hero EN-US', 'ja-JP': 'ヒーロー', 'zh-Hant': '臺灣正體' },
          },
          subtitle: {
            type: 'text',
            value: { en: '', 'zh-CN': '源副标题' },
          },
        },
      } as unknown as PreviewBridgeInput['blocks'][number],
    ]);

    const enSlots = describeTextSlots({ ...base, locale: 'en' });
    expect(enSlots.find((s) => s.inputName === 'copy')?.value).toBe('Hero EN-US');
    expect(enSlots.find((s) => s.inputName === 'subtitle')?.value).toBe('');

    const jaSlots = describeTextSlots({ ...base, locale: 'ja' });
    expect(jaSlots.find((s) => s.inputName === 'copy')?.value).toBe('ヒーロー');

    const twSlots = describeTextSlots({ ...base, locale: 'zh-TW' });
    expect(twSlots.find((s) => s.inputName === 'copy')?.value).toBe('臺灣正體');
  });
});

describe('mountPreviewTextBridge CSSOM (CSP safe)', () => {
  it('uses CSSOM properties instead of injecting <style> and restores styles on cleanup', () => {
    function createFakeStyle(initial: Record<string, string> = {}) {
      const store = new Map<string, string>(Object.entries(initial));
      return {
        getPropertyValue: (name: string) => store.get(name) ?? '',
        getPropertyPriority: () => '',
        setProperty: (name: string, val: string) => {
          store.set(name, val);
        },
        removeProperty: (name: string) => {
          const prev = store.get(name) ?? '';
          store.delete(name);
          return prev;
        },
      };
    }

    function createFakeNode(
      tagName: string,
      textContent = '',
      initialStyle: Record<string, string> = {},
    ) {
      const attrs = new Map<string, string>();
      const classes = new Set<string>();
      const listeners = new Map<string, Set<(ev?: unknown) => void>>();
      const children: unknown[] = [];
      return {
        tagName,
        textContent,
        dataset: {} as Record<string, string>,
        style: createFakeStyle(initialStyle),
        classList: {
          add: (c: string) => classes.add(c),
          remove: (c: string) => classes.delete(c),
          contains: (c: string) => classes.has(c),
        },
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        getAttribute: (k: string) => attrs.get(k) ?? null,
        removeAttribute: (k: string) => attrs.delete(k),
        hasAttribute: (k: string) => attrs.has(k),
        closest: () => null,
        appendChild: (node: unknown) => children.push(node),
        remove: () => undefined,
        addEventListener: (ev: string, fn: (ev?: unknown) => void) => {
          if (!listeners.has(ev)) listeners.set(ev, new Set());
          listeners.get(ev)!.add(fn);
        },
        removeEventListener: (ev: string, fn: (ev?: unknown) => void) => {
          listeners.get(ev)?.delete(fn);
        },
        dispatch: (ev: string) => {
          for (const fn of listeners.get(ev) ?? []) fn();
        },
        listeners,
        children,
      };
    }

    const heading = createFakeNode('H1', '第一块', { cursor: 'default' });
    let activeTray: ReturnType<typeof createFakeNode> | null = null;
    const section = {
      ...createFakeNode('SECTION'),
      querySelectorAll: (selector: string) => (selector.includes('h1') ? [heading] : []),
      appendChild: (node: unknown) => {
        section.children.push(node);
        const fake = node as ReturnType<typeof createFakeNode>;
        if (fake.dataset['psbEmptySlotTray'] === '1') {
          activeTray = fake;
          const origRemove = fake.remove;
          fake.remove = () => {
            activeTray = null;
            origRemove();
          };
        }
      },
    };
    section.setAttribute('data-block-instance', 'I1');
    const createdTags: string[] = [];
    const docListeners = new Map<string, Set<EventListener>>();
    const doc = {
      head: {
        appendChild: () => {
          throw new Error('Should not append <style> to head');
        },
      },
      body: {},
      createElement: (tag: string) => {
        createdTags.push(tag);
        if (tag.toLowerCase() === 'style') {
          throw new Error('Must not create <style> element');
        }
        return createFakeNode(tag.toUpperCase());
      },
      querySelector: (sel: string) => (sel === '[data-block-instance="I1"]' ? section : null),
      querySelectorAll: (sel: string) => {
        if (sel === '[data-block-instance]') {
          return [section];
        }
        if (sel === '[data-psb-edit-input]') {
          return heading.hasAttribute('data-psb-edit-input') ? [heading] : [];
        }
        if (sel === '[data-psb-empty-slot-tray]') {
          return activeTray !== null ? [activeTray] : [];
        }
        return [];
      },
      addEventListener: (ev: string, fn: EventListener) => {
        if (!docListeners.has(ev)) docListeners.set(ev, new Set());
        docListeners.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: EventListener) => {
        docListeners.get(ev)?.delete(fn);
      },
    };

    const cleanup = mountPreviewTextBridge(
      { contentDocument: doc } as unknown as HTMLIFrameElement,
      input([block('I1', '第一块')]),
    );

    expect(createdTags).not.toContain('style');
    expect(heading.classList.contains('psb-preview-editable')).toBe(true);
    expect(heading.style.getPropertyValue('cursor')).toBe('text');
    expect(heading.style.getPropertyValue('outline')).toContain('dashed');
    expect(activeTray).not.toBeNull();
    expect(activeTray!.style.getPropertyValue('position')).toBe('absolute');
    expect(activeTray!.children).toHaveLength(1);

    heading.dispatch('mouseenter');
    expect(heading.style.getPropertyValue('outline')).toBe('2px solid #5c9cff');
    heading.dispatch('mouseleave');
    expect(heading.style.getPropertyValue('outline')).toContain('dashed');

    cleanup();
    expect(activeTray).toBeNull();
    expect(heading.classList.contains('psb-preview-editable')).toBe(false);
    expect(heading.style.getPropertyValue('cursor')).toBe('default');
    expect(heading.style.getPropertyValue('outline')).toBe('');
    expect(heading.listeners.get('mouseenter')?.size ?? 0).toBe(0);
  });
});
