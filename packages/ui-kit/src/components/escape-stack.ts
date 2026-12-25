import { useEffect, useRef } from 'react';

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

let nextId = 1;
let nextSeq = 1;
const entries: EscapeEntry[] = [];
let listenerAttached = false;

function handleWindowKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented || entries.length === 0) {
    return;
  }
  let top = entries[0]!;
  for (let i = 1; i < entries.length; i += 1) {
    const candidate = entries[i]!;
    if (
      candidate.priority > top.priority ||
      (candidate.priority === top.priority && candidate.seq > top.seq)
    ) {
      top = candidate;
    }
  }
  const handled = top.handlerRef.current(event);
  if (handled !== false) {
    event.preventDefault();
  }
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
  useEffect(() => {
    handlerRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    if (!active) {
      return;
    }
    const entry: EscapeEntry = {
      id: nextId++,
      seq: nextSeq++,
      priority,
      handlerRef,
    };
    entries.push(entry);
    syncListener();
    return () => {
      const idx = entries.findIndex((item) => item.id === entry.id);
      if (idx >= 0) {
        entries.splice(idx, 1);
      }
      syncListener();
    };
  }, [active, priority]);
}
