import { describe, expect, it } from 'vitest';

import {
  AspectRatioFrameIcon,
  DarkroomCompareIcon,
  EditorialStreamIcon,
  ExifBadgeIcon,
  ImportPhotoIcon,
  InlineAlert,
  JustifiedLayoutIcon,
  MasonryLayoutIcon,
  NavIcon,
  Toast,
  WatermarkFrameIcon,
  type NavIconName,
} from '../../../packages/ui-kit/src/index.js';
import { renderToStaticMarkup } from '../../../packages/ui-kit/src/test-ssr.js';

describe('Phosphor NavIcon active fill state (ADR-0123)', () => {
  const navNames: readonly NavIconName[] = [
    'project',
    'pages',
    'templates',
    'ai',
    'prototypes',
    'media',
    'collections',
    'import',
    'publish',
    'settings',
  ];

  it('未激活态与激活态输出不同 SVG 路径（regular ↔ fill）且携带 data-active', () => {
    for (const name of navNames) {
      const inactiveHtml = renderToStaticMarkup(NavIcon({ name, active: false }));
      const activeHtml = renderToStaticMarkup(NavIcon({ name, active: true }));

      expect(inactiveHtml).toContain('data-active="false"');
      expect(inactiveHtml).toContain(`data-icon="${name}"`);
      expect(inactiveHtml).toContain('aria-hidden="true"');
      expect(inactiveHtml).toContain('viewBox="0 0 256 256"');

      expect(activeHtml).toContain('data-active="true"');
      expect(activeHtml).toContain(`data-icon="${name}"`);
      expect(activeHtml).not.toBe(inactiveHtml);
    }
  });
});

describe('8 custom photography SVG icons (ADR-0123)', () => {
  const icons = [
    ['import-photo', ImportPhotoIcon],
    ['masonry-layout', MasonryLayoutIcon],
    ['justified-layout', JustifiedLayoutIcon],
    ['editorial-stream', EditorialStreamIcon],
    ['exif-badge', ExifBadgeIcon],
    ['aspect-ratio-frame', AspectRatioFrameIcon],
    ['darkroom-compare', DarkroomCompareIcon],
    ['watermark-frame', WatermarkFrameIcon],
  ] as const;

  it('全部 8 枚定制图标支持 SSR 渲染、256×256 视框、aria-hidden 与 duotone 变体', () => {
    for (const [key, Comp] of icons) {
      const regular = renderToStaticMarkup(Comp({ size: 20 }));
      const duotone = renderToStaticMarkup(Comp({ size: 36, weight: 'duotone' }));
      expect(regular).toContain(`data-icon="${key}"`);
      expect(regular).toContain('viewBox="0 0 256 256"');
      expect(regular).toContain('aria-hidden="true"');
      expect(regular).toContain('width="20"');
      expect(duotone).toContain('width="36"');
      expect(duotone).toMatch(/opacity="0\.(2|35)"/u);
    }
  });

  it('InlineAlert 与 Toast 内置对应语义图标且不破坏无焦点要求', () => {
    const alertHtml = renderToStaticMarkup(
      InlineAlert({ tone: 'warning', title: '提示', children: '注意检查' }),
    );
    expect(alertHtml).toContain('psb-inline-alert-icon');
    expect(alertHtml).toContain('data-icon="alert-triangle"');

    const toastHtml = renderToStaticMarkup(Toast({ tone: 'success', message: '已保存' }));
    expect(toastHtml).toContain('psb-toast-icon');
    expect(toastHtml).toContain('data-icon="check-circle"');
    expect(toastHtml).not.toContain('tabindex');
  });
});
