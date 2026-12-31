import { useEffect, useLayoutEffect, useRef } from 'react';

export const ESCAPE_LAYER_PRIORITY = {
  editorBase: 10,
  editorDrawer: 15,
  editorMenu: 18,
  drawer: 20,
  overlay: 30,
  modal: 40,
} as const;

export type EscapeLayerPriority =
  (typeof ESCAPE_LAYER_PRIORITY)[keyof typeof ESCAPE_LAYER_PRIORITY];

export type EscapeHandler = (event: KeyboardEvent) => boolean | void;

interface EscapeEntry {
  readonly id: number;
  readonly seq: number;
  readonly priority: number;
  readonly handlerRef: { current: EscapeHandler };
}

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

let nextId = 1;
let nextSeq = 1;
const entries: EscapeEntry[] = [];
let listenerAttached = false;

function isIgnoredEscapeEvent(event?: KeyboardEvent): boolean {
  if (event === undefined) {
    return false;
  }
  return event.defaultPrevented || event.isComposing === true || event.keyCode === 229;
}

function snapshotSortedEntries(): EscapeEntry[] {
  return [...entries].sort((a, b) => {
    if (b.priority !== a.priority) {
      return b.priority - a.priority;
    }
    return b.seq - a.seq;
  });
}

/** 是否有已注册的活跃 Esc 浮层。 */
export function hasActiveEscapeLayers(): boolean {
  return entries.length > 0;
}

/**
 * 注册一层 Esc 处理器并返回幂等注销函数（同优先级后入优先，支持在回调内安全注销或重注册）。
 */
export function registerEscapeLayer(priority: number, onEscape: EscapeHandler): () => void {
  const entry: EscapeEntry = {
    id: nextId++,
    seq: nextSeq++,
    priority,
    handlerRef: { current: onEscape },
  };
  entries.push(entry);
  syncListener();
  let removed = false;
  return () => {
    if (removed) {
      return;
    }
    removed = true;
    const idx = entries.findIndex((item) => item.id === entry.id);
    if (idx >= 0) {
      entries.splice(idx, 1);
    }
    syncListener();
  };
}

/**
 * 按优先级降序（同级后入优先）触发活跃 Esc 浮层关闭回调；
 * 顶层返回 `false` 时自动向下一层顺延，已 `defaultPrevented` 或 IME 组字中直接忽略。
 */
export function dispatchTopEscape(event?: KeyboardEvent): boolean {
  if (isIgnoredEscapeEvent(event) || entries.length === 0) {
    return false;
  }
  const effectiveEvent =
    event ??
    (typeof KeyboardEvent !== 'undefined'
      ? new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
      : ({
          key: 'Escape',
          defaultPrevented: false,
          isComposing: false,
          preventDefault: () => undefined,
        } as KeyboardEvent));

  const snapshot = snapshotSortedEntries();
  try {
    for (let i = 0; i < snapshot.length; i += 1) {
      const candidate = snapshot[i]!;
      // 若前一层回调已经同步注销了该层，跳过不重复调用
      if (!entries.includes(candidate)) {
        continue;
      }
      const handled = candidate.handlerRef.current(effectiveEvent);
      if (handled !== false) {
        event?.preventDefault();
        return true;
      }
      if (isIgnoredEscapeEvent(effectiveEvent)) {
        return true;
      }
    }
    return false;
  } finally {
    syncListener();
  }
}

/**
 * 为同源或 `srcdoc` 预览 iframe 绑定 Escape 键转发到全局 `escape-stack` 顶层；
 * 跨域 iframe 自动静默跳过不抛异常，返回清理函数。
 */
export function forwardIframeEscape(iframe: HTMLIFrameElement | null | undefined): () => void {
  if (iframe === null || iframe === undefined) {
    return () => undefined;
  }
  try {
    const targetWindow = iframe.contentWindow;
    if (targetWindow === null) {
      return () => undefined;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || isIgnoredEscapeEvent(event)) {
        return;
      }
      if (dispatchTopEscape(event)) {
        event.stopPropagation();
      }
    };
    targetWindow.addEventListener('keydown', onKeyDown);
    return () => {
      try {
        targetWindow.removeEventListener('keydown', onKeyDown);
      } catch {
        // iframe 已销毁或导航到跨域地址时安全忽略
      }
    };
  } catch {
    return () => undefined;
  }
}

function handleWindowKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || isIgnoredEscapeEvent(event) || entries.length === 0) {
    return;
  }
  dispatchTopEscape(event);
}

function syncListener(): void {
  if (typeof window === 'undefined') {
    return;
  }
  if (entries.length > 0 && !listenerAttached) {
    window.addEventListener('keydown', handleWindowKeyDown);
    listenerAttached = true;
  } else if (entries.length === 0 && listenerAttached) {
    window.removeEventListener('keydown', handleWindowKeyDown);
    listenerAttached = false;
  }
}

export function useEscapeLayer(active: boolean, priority: number, onEscape: EscapeHandler): void {
  const handlerRef = useRef<EscapeHandler>(onEscape);
  useIsomorphicLayoutEffect(() => {
    handlerRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    if (!active) {
      return undefined;
    }
    return registerEscapeLayer(priority, (event) => handlerRef.current(event));
  }, [active, priority]);
}
