import { catalogBlockForInstance } from './block-editor-model.js';
/**
 * 编辑态预览里的「点文字 → 选板块 → 聚焦文字输入框」桥（W16）。
 *
 * 只在 Studio 的编辑预览 iframe 内挂载：按 `data-block-instance` 分块，把已解析的
 * 文字值与 DOM 文本对上后打标记；空槽注入可键盘触发的占位片。正式产物不经过本文件，
 * 访客看到的 HTML 与链接行为完全不变。ADR-0059：预览只反映构建产物，这里不改内容。
 */
import { pickLocalizedText } from '@psb/i18n';
import type { Binding, PageLayout } from '@psb/core-schema';

import type { BindingOptions } from './BlockInspector.js';
import type { BlockManifestView } from './block-editor-model.js';

export interface PreviewEditTarget {
  readonly instanceId: string;
  readonly inputName: string;
  /** 空槽（尚未绑定）被点击：编辑器先初始化一个本地文字绑定再聚焦。 */
  readonly ensureText?: boolean;
}

export interface PreviewBridgeLabels {
  readonly editableHint: string;
  readonly emptySlot: string;
  readonly sourcePrefix: string;
  readonly sharedWarning: string;
}

export interface PreviewBridgeInput {
  readonly blocks: readonly PageLayout['blocks'][number][];
  readonly manifests: readonly BlockManifestView[];
  readonly locale: string;
  readonly sourceLocale: string;
  readonly options: Pick<BindingOptions, 'pageId' | 'pages' | 'works' | 'assets'>;
  readonly labels: PreviewBridgeLabels;
  readonly onPick: (target: PreviewEditTarget) => void;
}

export interface TextSlot {
  readonly instanceId: string;
  readonly inputName: string;
  readonly value: string;
  readonly source: string | undefined;
  readonly shared: boolean;
  readonly required: boolean;
}

function localized(
  value: Readonly<Record<string, string | undefined>>,
  locale: string,
  source: string,
): string {
  return pickLocalizedText(value, locale, {
    sourceLocale: source,
    allowEmpty: true,
    fallbackToFirst: false,
  });
}

function titleOf(
  entries: readonly { readonly id: string; readonly title?: string }[],
  id: string | undefined,
): string {
  const found = entries.find((entry) => entry.id === id);
  return found?.title ?? '';
}

function stripLightRichMarkup(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, '$1')
    .replace(/\*\*([^*]+)\*\*/gu, '$1')
    .replace(/\*([^*]+)\*/gu, '$1')
    .trim();
}

/** 解析一个绑定的当前文字、来源与是否共用；界面与预览桥共用同一口径。 */
export function resolveBindingText(
  binding: Binding | undefined,
  options: Pick<BindingOptions, 'pageId' | 'pages' | 'works' | 'assets'>,
  locale: string,
  sourceLocale: string,
): { readonly value: string; readonly source: string | undefined; readonly shared: boolean } {
  if (binding?.type === 'text')
    return {
      value: localized(binding.value, locale, sourceLocale),
      source: undefined,
      shared: false,
    };
  if (binding?.type === 'entity-field') {
    const id = binding.id ?? (binding.entity === 'page' ? options.pageId : undefined);
    const title =
      binding.entity === 'site'
        ? ''
        : binding.entity === 'page'
          ? titleOf(options.pages, id)
          : binding.entity === 'work'
            ? titleOf(options.works, id)
            : titleOf(options.assets, id);
    return {
      value: binding.field === 'title' ? title : '',
      source: `${binding.entity}${id === undefined || binding.entity === 'site' ? '' : ':' + id}.${binding.field}`,
      shared: true,
    };
  }
  return { value: '', source: undefined, shared: false };
}

/** 只暴露文字位；共用字段（entity-field）带来源说明，桥不替用户改共享内容。 */
export function describeTextSlots(input: PreviewBridgeInput): readonly TextSlot[] {
  const slots: TextSlot[] = [];
  for (const block of input.blocks) {
    if (block.source !== 'design' && block.source !== 'project') continue;
    const manifest = catalogBlockForInstance(input.manifests, block);
    if (manifest === undefined) continue;
    for (const contract of manifest.manifest.inputs) {
      if (contract.type !== 'text') continue;
      const resolved = resolveBindingText(
        block.bindings[contract.name],
        input.options,
        input.locale,
        input.sourceLocale,
      );
      slots.push({
        instanceId: block.instanceId,
        inputName: contract.name,
        value: resolved.value,
        source: resolved.source,
        shared: resolved.shared,
        required: contract.required,
      });
    }
  }
  return slots;
}

const TEXT_ELEMENTS = 'h1,h2,h3,h4,h5,h6,p,figcaption,span,strong,em,li,blockquote';

const activeBridgeCleanups = new WeakMap<Document, () => void>();

function asStylableElement(node: Element): HTMLElement | null {
  const candidate = node as Partial<HTMLElement>;
  if (
    candidate.style === undefined ||
    candidate.style === null ||
    typeof candidate.style.setProperty !== 'function'
  ) {
    return null;
  }
  return node as HTMLElement;
}

/**
 * 记住元素变更前的内联 CSSOM 属性，支持按状态覆写并在退出/清理时原样恢复（不注入 `<style>`，避开预览文档 CSP）。
 */
export class InlineStyleSession {
  private readonly savedByElement = new Map<
    HTMLElement,
    Map<string, { readonly value: string; readonly priority: string }>
  >();
  private readonly cleanups: (() => void)[] = [];

  set(element: Element, props: Readonly<Record<string, string | null>>): void {
    const htmlEl = asStylableElement(element);
    if (htmlEl === null) return;
    let saved = this.savedByElement.get(htmlEl);
    if (saved === undefined) {
      saved = new Map();
      this.savedByElement.set(htmlEl, saved);
    }
    for (const [prop, value] of Object.entries(props)) {
      if (!saved.has(prop)) {
        saved.set(prop, {
          value: htmlEl.style.getPropertyValue(prop),
          priority: htmlEl.style.getPropertyPriority(prop),
        });
      }
      if (value === null) {
        const orig = saved.get(prop);
        if (orig === undefined || orig.value === '') {
          htmlEl.style.removeProperty(prop);
        } else {
          htmlEl.style.setProperty(prop, orig.value, orig.priority);
        }
      } else {
        htmlEl.style.setProperty(prop, value);
      }
    }
  }

  on(target: EventTarget, event: string, handler: EventListener): void {
    target.addEventListener(event, handler);
    this.cleanups.push(() => target.removeEventListener(event, handler));
  }

  restore(): void {
    for (const cleanup of this.cleanups.splice(0)) {
      cleanup();
    }
    for (const [element, saved] of this.savedByElement.entries()) {
      for (const [prop, orig] of saved.entries()) {
        if (orig.value === '') {
          element.style.removeProperty(prop);
        } else {
          element.style.setProperty(prop, orig.value, orig.priority);
        }
      }
    }
    this.savedByElement.clear();
  }
}

/**
 * 挂载桥。返回清理函数；iframe 因重建而 reload 时由调用方重新挂载。
 * 幂等：重复挂载会先清掉上一轮标记、CSSOM 样式与占位片。
 */
export function mountPreviewTextBridge(
  frame: HTMLIFrameElement,
  input: PreviewBridgeInput,
): () => void {
  let doc: Document | null;
  try {
    doc = frame.contentDocument;
  } catch {
    return () => undefined;
  }
  // iframe 刚切换进 DOM 时 contentDocument 可能还没有 head/body；等 load 事件重挂。
  if (doc === null || doc.head === null || doc.body === null) return () => undefined;
  activeBridgeCleanups.get(doc)?.();

  const slots = describeTextSlots(input);
  const chips: Element[] = [];
  const traysByRoot = new Map<Element, HTMLElement>();
  const styleSession = new InlineStyleSession();

  const hasQuerySelectorAll = typeof doc.querySelectorAll === 'function';
  const clear = (): void => {
    styleSession.restore();
    if (hasQuerySelectorAll) {
      for (const element of doc.querySelectorAll('[data-psb-edit-input]')) {
        element.removeAttribute('data-psb-edit-input');
        element.removeAttribute('tabindex');
        element.removeAttribute('role');
        element.removeAttribute('aria-label');
        element.removeAttribute('title');
        element.classList.remove('psb-preview-editable');
      }
      for (const chip of doc.querySelectorAll('[data-psb-empty-slot]')) chip.remove();
      for (const tray of doc.querySelectorAll('[data-psb-empty-slot-tray]')) tray.remove();
    }
    chips.length = 0;
    traysByRoot.clear();
  };
  clear();

  const rootsByInstanceId = new Map<string, Element>();
  if (hasQuerySelectorAll) {
    for (const el of doc.querySelectorAll('[data-block-instance]')) {
      const id = el.getAttribute('data-block-instance');
      if (id !== null && !rootsByInstanceId.has(id)) {
        rootsByInstanceId.set(id, el);
      }
    }
  }

  for (const slot of slots) {
    const root = hasQuerySelectorAll
      ? (rootsByInstanceId.get(slot.instanceId) ?? null)
      : typeof doc.querySelector === 'function'
        ? doc.querySelector(
            `[data-block-instance="${slot.instanceId.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"')}"]`,
          )
        : null;
    if (root === null) continue;
    const hint =
      slot.source === undefined
        ? input.labels.editableHint
        : `${input.labels.sourcePrefix}${slot.source} · ${input.labels.editableHint}` +
          (slot.shared ? ` · ${input.labels.sharedWarning}` : '');
    if (slot.value.trim() === '') {
      let tray = traysByRoot.get(root);
      if (tray === undefined) {
        const computedPos = doc.defaultView?.getComputedStyle?.(root)?.position;
        if (computedPos === 'static') {
          styleSession.set(root, { position: 'relative' });
        }
        tray = doc.createElement('div');
        tray.dataset['psbEmptySlotTray'] = '1';
        styleSession.set(tray, {
          position: 'absolute',
          left: '12px',
          right: '12px',
          bottom: '12px',
          'z-index': '20',
          display: 'flex',
          'flex-wrap': 'wrap',
          gap: '6px',
          'max-width': 'calc(100% - 24px)',
          'box-sizing': 'border-box',
          'pointer-events': 'none',
        });
        root.appendChild(tray);
        traysByRoot.set(root, tray);
      }
      const chip = doc.createElement('button');
      chip.type = 'button';
      chip.className = 'psb-preview-empty-slot';
      chip.dataset['psbEmptySlot'] = '1';
      chip.dataset['psbEditInput'] = slot.inputName;
      chip.textContent = input.labels.emptySlot.replace('{name}', slot.inputName);
      chip.setAttribute('aria-label', hint);
      styleSession.set(chip, {
        display: 'inline-flex',
        'align-items': 'center',
        'max-width': '100%',
        'box-sizing': 'border-box',
        margin: '0',
        padding: '4px 10px',
        border: '1px dashed rgba(92,156,255,0.65)',
        'border-radius': '8px',
        background: 'rgba(19,22,29,0.92)',
        color: '#e6e8ed',
        font: '12px/1.35 sans-serif',
        cursor: 'pointer',
        'pointer-events': 'auto',
        'white-space': 'nowrap',
        overflow: 'hidden',
        'text-overflow': 'ellipsis',
      });
      tray.appendChild(chip);
      chips.push(chip);
      continue;
    }
    const rawTrimmed = slot.value.trim();
    const plainTrimmed = stripLightRichMarkup(slot.value);
    const target = Array.from(root.querySelectorAll(TEXT_ELEMENTS)).find((element) => {
      if (element.closest('a') !== null || element.hasAttribute('data-psb-edit-input')) {
        return false;
      }
      const domText = (element.textContent ?? '').trim();
      return domText === rawTrimmed || (plainTrimmed !== '' && domText === plainTrimmed);
    });
    if (target === undefined) continue;
    target.setAttribute('data-psb-edit-input', slot.inputName);
    target.setAttribute('tabindex', '0');
    target.setAttribute('role', 'button');
    target.setAttribute('aria-label', hint);
    target.setAttribute('title', hint);
    target.classList.add('psb-preview-editable');
    let hovered = false;
    let focused = false;
    const syncTargetStyle = (): void => {
      const active = hovered || focused;
      styleSession.set(target, {
        outline: active ? '2px solid #5c9cff' : '1px dashed rgba(92,156,255,0.72)',
        'outline-offset': '2px',
        cursor: 'text',
        transition: 'outline-color 120ms ease',
      });
    };
    syncTargetStyle();
    styleSession.on(target, 'mouseenter', () => {
      hovered = true;
      syncTargetStyle();
    });
    styleSession.on(target, 'mouseleave', () => {
      hovered = false;
      syncTargetStyle();
    });
    styleSession.on(target, 'focus', () => {
      focused = true;
      syncTargetStyle();
    });
    styleSession.on(target, 'blur', () => {
      focused = false;
      syncTargetStyle();
    });
  }

  const activate = (event: Event): void => {
    const target = event.target as Element | null;
    // iframe 是另一个 realm，不能用父窗口的 Element 做 instanceof。
    if (target === null || typeof target.closest !== 'function') return;
    const element = target.closest('[data-psb-edit-input]');
    if (element === null) return;
    const root = element.closest('[data-block-instance]');
    const instanceId = root?.getAttribute('data-block-instance');
    const inputName = element.getAttribute('data-psb-edit-input');
    if (instanceId === undefined || instanceId === null || inputName === null) return;
    event.preventDefault();
    event.stopPropagation();
    input.onPick({
      instanceId,
      inputName,
      ...(element.hasAttribute('data-psb-empty-slot') ? { ensureText: true } : {}),
    });
  };
  const onClick = (event: MouseEvent): void => activate(event);
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    activate(event);
  };
  doc.addEventListener('click', onClick);
  doc.addEventListener('keydown', onKeyDown);

  let cleaned = false;
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    if (activeBridgeCleanups.get(doc) === cleanup) {
      activeBridgeCleanups.delete(doc);
    }
    doc.removeEventListener('click', onClick);
    doc.removeEventListener('keydown', onKeyDown);
    clear();
  };
  activeBridgeCleanups.set(doc, cleanup);
  return cleanup;
}
