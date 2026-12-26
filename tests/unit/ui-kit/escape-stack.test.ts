import { describe, expect, it } from 'vitest';

import {
  ESCAPE_LAYER_PRIORITY,
  SegmentedControl,
  useEscapeLayer,
} from '../../../packages/ui-kit/src/index.js';
import { createElement, renderToStaticMarkup } from '../../../packages/ui-kit/src/test-ssr.js';

describe('ui-kit escape stack & SegmentedControl disabled (AUD-134 / AUD-136)', () => {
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
