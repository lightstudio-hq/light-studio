import { describe, expect, it } from 'vitest';

import {
  ESCAPE_LAYER_PRIORITY,
  SegmentedControl,
  dispatchTopEscape,
  forwardIframeEscape,
  hasActiveEscapeLayers,
  registerEscapeLayer,
  useEscapeLayer,
} from '../../../packages/ui-kit/src/index.js';
import { createElement, renderToStaticMarkup } from '../../../packages/ui-kit/src/test-ssr.js';

describe('ui-kit escape stack & SegmentedControl disabled (AUD-134 / AUD-136 / A-12)', () => {
  it('exposes monotonic ESCAPE_LAYER_PRIORITY tiers', () => {
    expect(ESCAPE_LAYER_PRIORITY.editorBase).toBeLessThan(ESCAPE_LAYER_PRIORITY.editorDrawer);
    expect(ESCAPE_LAYER_PRIORITY.editorDrawer).toBeLessThan(ESCAPE_LAYER_PRIORITY.editorMenu);
    expect(ESCAPE_LAYER_PRIORITY.editorMenu).toBeLessThan(ESCAPE_LAYER_PRIORITY.drawer);
    expect(ESCAPE_LAYER_PRIORITY.drawer).toBeLessThan(ESCAPE_LAYER_PRIORITY.overlay);
    expect(ESCAPE_LAYER_PRIORITY.overlay).toBeLessThan(ESCAPE_LAYER_PRIORITY.modal);
  });

  it('useEscapeLayer is SSR-safe when rendered to static markup', () => {
    function Sample(): null {
      useEscapeLayer(true, ESCAPE_LAYER_PRIORITY.modal, () => true);
      return null;
    }
    expect(() => renderToStaticMarkup(createElement(Sample))).not.toThrow();
  });

  it('dispatchTopEscape returns false when empty and forwardIframeEscape safely handles null / cross-origin', () => {
    expect(hasActiveEscapeLayers()).toBe(false);
    expect(dispatchTopEscape()).toBe(false);

    const noopCleanup = forwardIframeEscape(null);
    expect(() => noopCleanup()).not.toThrow();

    const crossOriginMock = {
      get contentWindow(): Window | null {
        throw new DOMException('Blocked cross-origin access', 'SecurityError');
      },
    } as unknown as HTMLIFrameElement;
    const crossOriginCleanup = forwardIframeEscape(crossOriginMock);
    expect(() => crossOriginCleanup()).not.toThrow();

    let registeredHandler: ((event: KeyboardEvent) => void) | null = null;
    let removed = false;
    const sameOriginMock = {
      contentWindow: {
        addEventListener: (_type: string, fn: (event: KeyboardEvent) => void) => {
          registeredHandler = fn;
        },
        removeEventListener: (_type: string, fn: (event: KeyboardEvent) => void) => {
          if (fn === registeredHandler) {
            removed = true;
          }
        },
      },
    } as unknown as HTMLIFrameElement;
    const cleanup = forwardIframeEscape(sameOriginMock);
    expect(registeredHandler).not.toBeNull();
    expect(() =>
      registeredHandler?.({
        key: 'Escape',
        defaultPrevented: false,
        preventDefault: () => undefined,
        stopPropagation: () => undefined,
      } as KeyboardEvent),
    ).not.toThrow();
    cleanup();
    expect(removed).toBe(true);
  });

  it('registerEscapeLayer / dispatchTopEscape enforces priority, LIFO, re-registration, fall-through, in-callback unregister, exception safety, and IME/defaultPrevented guards', () => {
    const calls: string[] = [];
    const unregDrawer = registerEscapeLayer(ESCAPE_LAYER_PRIORITY.drawer, () => {
      calls.push('drawer');
      return true;
    });
    const unregModal1 = registerEscapeLayer(ESCAPE_LAYER_PRIORITY.modal, () => {
      calls.push('modal-1');
      return true;
    });
    const unregModal2 = registerEscapeLayer(ESCAPE_LAYER_PRIORITY.modal, () => {
      calls.push('modal-2');
      return true;
    });

    try {
      expect(hasActiveEscapeLayers()).toBe(true);
      // Same priority: LIFO (modal-2 before modal-1)
      expect(dispatchTopEscape()).toBe(true);
      expect(calls).toEqual(['modal-2']);

      // Re-registering modal-1 moves it above modal-2
      unregModal1();
      const unregModal1Again = registerEscapeLayer(ESCAPE_LAYER_PRIORITY.modal, () => {
        calls.push('modal-1-re');
        return true;
      });
      try {
        expect(dispatchTopEscape()).toBe(true);
        expect(calls).toEqual(['modal-2', 'modal-1-re']);
      } finally {
        unregModal1Again();
      }

      // Guard defaultPrevented and IME isComposing / keyCode 229
      expect(
        dispatchTopEscape({
          key: 'Escape',
          defaultPrevented: true,
          isComposing: false,
          preventDefault: () => undefined,
        } as KeyboardEvent),
      ).toBe(false);
      expect(
        dispatchTopEscape({
          key: 'Escape',
          defaultPrevented: false,
          isComposing: true,
          preventDefault: () => undefined,
        } as KeyboardEvent),
      ).toBe(false);
      expect(
        dispatchTopEscape({
          key: 'Escape',
          defaultPrevented: false,
          isComposing: false,
          keyCode: 229,
          preventDefault: () => undefined,
        } as KeyboardEvent),
      ).toBe(false);
      expect(calls).toEqual(['modal-2', 'modal-1-re']);
    } finally {
      unregModal2();
      unregModal1();
      unregDrawer();
    }
    expect(hasActiveEscapeLayers()).toBe(false);

    // Fall-through when top returns false + unregister inside callback
    const flow: string[] = [];
    let unregMiddle: () => void = () => undefined;
    const unregBase = registerEscapeLayer(ESCAPE_LAYER_PRIORITY.drawer, () => {
      flow.push('base');
      return true;
    });
    unregMiddle = registerEscapeLayer(ESCAPE_LAYER_PRIORITY.overlay, () => {
      flow.push('middle-should-be-skipped');
      return true;
    });
    const unregTop = registerEscapeLayer(ESCAPE_LAYER_PRIORITY.modal, () => {
      flow.push('top-declines');
      unregMiddle();
      return false;
    });
    try {
      expect(dispatchTopEscape()).toBe(true);
      expect(flow).toEqual(['top-declines', 'base']);
    } finally {
      unregTop();
      unregMiddle();
      unregBase();
    }

    // Handler throwing an exception does not corrupt stack for remaining layers
    const afterThrow: string[] = [];
    const unregSafe = registerEscapeLayer(ESCAPE_LAYER_PRIORITY.drawer, () => {
      afterThrow.push('safe');
      return true;
    });
    const unregBoom = registerEscapeLayer(ESCAPE_LAYER_PRIORITY.modal, () => {
      throw new Error('escape handler boom');
    });
    try {
      expect(() => dispatchTopEscape()).toThrow('escape handler boom');
      expect(hasActiveEscapeLayers()).toBe(true);
      unregBoom();
      expect(dispatchTopEscape()).toBe(true);
      expect(afterThrow).toEqual(['safe']);
    } finally {
      unregBoom();
      unregSafe();
    }
    expect(hasActiveEscapeLayers()).toBe(false);

    // forwardIframeEscape ignores IME composing Escape events
    const iframeHandlers: ((event: KeyboardEvent) => void)[] = [];
    const iframeMock = {
      contentWindow: {
        addEventListener: (_type: string, fn: (event: KeyboardEvent) => void) => {
          iframeHandlers.push(fn);
        },
        removeEventListener: () => undefined,
      },
    } as unknown as HTMLIFrameElement;
    let iframeHit = 0;
    const unregLayer = registerEscapeLayer(ESCAPE_LAYER_PRIORITY.modal, () => {
      iframeHit += 1;
      return true;
    });
    const cleanupIframe = forwardIframeEscape(iframeMock);
    try {
      const iframeHandler = iframeHandlers[0];
      expect(iframeHandler).toBeDefined();
      let stopped = false;
      iframeHandler?.({
        key: 'Escape',
        defaultPrevented: false,
        isComposing: true,
        preventDefault: () => undefined,
        stopPropagation: () => {
          stopped = true;
        },
      } as KeyboardEvent);
      expect(iframeHit).toBe(0);
      expect(stopped).toBe(false);

      iframeHandler?.({
        key: 'Escape',
        defaultPrevented: false,
        isComposing: false,
        preventDefault: () => undefined,
        stopPropagation: () => {
          stopped = true;
        },
      } as KeyboardEvent);
      expect(iframeHit).toBe(1);
      expect(stopped).toBe(true);
    } finally {
      cleanupIframe();
      unregLayer();
    }
    expect(hasActiveEscapeLayers()).toBe(false);
  });

  it('SegmentedControl propagates disabled to all option buttons', () => {
    const html = renderToStaticMarkup(
      createElement(SegmentedControl<'a' | 'b'>, {
        label: 'Mode',
        value: 'a',
        disabled: true,
        options: [
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ],
        onChange: () => undefined,
      }),
    );
    expect((html.match(/disabled=""/gu) ?? []).length).toBe(2);
  });
});
