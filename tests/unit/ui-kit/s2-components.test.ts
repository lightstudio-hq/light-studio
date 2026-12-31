/**
 * S2 新增展示件：MetricCard / Steps / AssetCard / Lightbox / ImportQueueRow 扩展。
 *
 * 约定同 ui-kit 其它单测：SSR 只断言结构与文案；灯箱的键盘与焦点回收
 * 由 e2e 证明，这里锁住纯导航函数与关闭态不渲染。Base UI 的 Popup 在
 * Portal 里，`renderToStaticMarkup` 会丢弃传送门内容（见 confirm-dialog）。
 * 测试目录解析不到 react（pnpm 严格 node_modules），统一用 ui-kit 的
 * `test-ssr` 转发；带 hooks 的组件必须经 `createElement` 交给渲染器。
 */
import { describe, expect, it } from 'vitest';

import {
  AssetCard,
  Badge,
  ImportQueueRow,
  lightboxIndex,
  Lightbox,
  MetricCard,
  Steps,
} from '../../../packages/ui-kit/src/index.js';
import { createElement, renderToStaticMarkup } from '../../../packages/ui-kit/src/test-ssr.js';
import { findByPsb, invokeProp } from './helpers.js';

describe('MetricCard', () => {
  it('标签、数值与提示齐全；没有提示时不渲染空节点', () => {
    const html = renderToStaticMarkup(
      createElement(MetricCard, { hint: '本机项目内', label: '作品', value: 12 }),
    );
    expect(html).toContain('data-psb="metric-card"');
    expect(html).toContain('作品');
    expect(html).toContain('12');
    expect(html).toContain('本机项目内');

    const bare = renderToStaticMarkup(createElement(MetricCard, { label: '页面', value: 3 }));
    expect(bare).not.toContain('psb-metric-card-hint');
  });
});

describe('Steps', () => {
  it('三项步骤按 current 标记 done / current / todo，并给当前项 aria-current', () => {
    const html = renderToStaticMarkup(
      createElement(Steps, {
        current: 1,
        items: [
          { label: '选择目录' },
          { label: '扫描照片', description: '只读扫描，不改盘上文件' },
          { label: '导入项目' },
        ],
      }),
    );
    expect(html).toContain('data-psb="steps"');
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('data-state="done"');
    expect(html).toContain('data-state="current"');
    expect(html).toContain('data-state="todo"');
    expect(html).toContain('只读扫描，不改盘上文件');
  });
});

describe('AssetCard', () => {
  it('有图时渲染 img 与 4:3 媒体位；标题与元信息可见', () => {
    const html = renderToStaticMarkup(
      createElement(AssetCard, {
        fallbackLabel: 'ridge-01.png',
        imageUrl: 'blob:ridge',
        meta: '1200×800',
        title: '山径 01',
      }),
    );
    expect(html).toContain('data-psb="asset-card"');
    expect(html).toContain('data-image="ready"');
    expect(html).toContain('src="blob:ridge"');
    expect(html).toContain('alt="山径 01"');
    expect(html).toContain('1200×800');
  });

  it('无图时显示文件名占位，不伪造图片', () => {
    const html = renderToStaticMarkup(
      createElement(AssetCard, {
        fallbackLabel: 'ridge-01.png',
        imageUrl: null,
        title: '山径 01',
      }),
    );
    expect(html).toContain('data-image="placeholder"');
    expect(html).not.toContain('<img');
    expect(html).toContain('ridge-01.png');

    // 空字符串或空白 URL 同样回退占位，绝不输出破损 <img src="">
    const blankUrlHtml = renderToStaticMarkup(
      createElement(AssetCard, {
        fallbackLabel: 'ridge-01.png',
        imageUrl: '   ',
        title: '山径 01',
      }),
    );
    expect(blankUrlHtml).toContain('data-image="placeholder"');
    expect(blankUrlHtml).not.toContain('<img');
  });

  it('视频只显示类型图标，不请求首帧', () => {
    const html = renderToStaticMarkup(
      createElement(AssetCard, {
        fallbackLabel: 'clip.mp4',
        kind: 'video',
        title: '街景短片',
      }),
    );
    expect(html).toContain('data-kind="video"');
    expect(html).toContain('data-psb="asset-card-video"');
    expect(html).not.toContain('<img');
  });

  it('选中显示金框角标与勾选态；勾选框有可访问名', () => {
    const html = renderToStaticMarkup(
      createElement(AssetCard, {
        fallbackLabel: 'ridge-01.png',
        onSelect: () => {},
        selected: true,
        selectionLabel: '选择「山径 01」',
        title: '山径 01',
      }),
    );
    expect(html).toContain('data-psb="asset-card-corner"');
    expect(html).toContain('data-selected="true"');
    expect(html).toContain('checked=""');
    expect(html).toContain('aria-label="选择「山径 01」"');
  });
});

describe('Badge 在 S2 的复用面', () => {
  it('warning / success 变体写进 data-tone，不拼内联颜色', () => {
    expect(
      renderToStaticMarkup(createElement(Badge, { tone: 'warning', children: '待检查' })),
    ).toContain('data-tone="warning"');
    expect(
      renderToStaticMarkup(createElement(Badge, { tone: 'success', children: '就绪' })),
    ).toContain('data-tone="success"');
  });
});

describe('Lightbox', () => {
  it('lightboxIndex 在首尾循环，空列表与非有限输入安全回 0', () => {
    expect(lightboxIndex(0, -1, 3)).toBe(2);
    expect(lightboxIndex(2, 1, 3)).toBe(0);
    expect(lightboxIndex(1, 1, 3)).toBe(2);
    expect(lightboxIndex(0, 1, 0)).toBe(0);
    expect(lightboxIndex(Number.NaN, 1, 3)).toBe(1);
    expect(lightboxIndex(1, Number.POSITIVE_INFINITY, 3)).toBe(1);
    expect(lightboxIndex(1, 1, Number.NaN)).toBe(0);
  });

  it('越界/非整数/NaN 下标安全钳位计数与导航，且忽略修饰键组合（Alt+ArrowLeft 等）', () => {
    const moved: number[] = [];
    const items = [
      { id: '1', title: '图一', imageUrl: '/1.jpg' },
      { id: '2', title: '图二', imageUrl: '/2.jpg' },
    ];
    const overTree = Lightbox({
      open: true,
      index: 5,
      items,
      label: '大图',
      closeLabel: '关闭',
      prevLabel: '上一张',
      nextLabel: '下一张',
      onClose: () => {},
      onIndexChange: (next) => {
        moved.push(next);
      },
    });
    expect(findByPsb(overTree, 'lightbox-counter')?.props['children']).toEqual([2, ' / ', 2]);
    invokeProp(findByPsb(overTree, 'lightbox-next')!, 'onClick');
    expect(moved).toEqual([0]);

    const nanTree = Lightbox({
      open: true,
      index: Number.NaN,
      items,
      label: '大图',
      closeLabel: '关闭',
      prevLabel: '上一张',
      nextLabel: '下一张',
      onClose: () => {},
      onIndexChange: (next) => {
        moved.push(next);
      },
    });
    expect(nanTree).not.toBeNull();
    expect(findByPsb(nanTree, 'lightbox-counter')?.props['children']).toEqual([1, ' / ', 2]);

    const popup = findByPsb(nanTree, 'lightbox')!;
    let prevented = false;
    invokeProp(popup, 'onKeyDown', {
      key: 'ArrowLeft',
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      defaultPrevented: false,
      preventDefault: () => {
        prevented = true;
      },
    });
    expect(prevented).toBe(false);
    expect(moved).toEqual([0]);

    invokeProp(popup, 'onKeyDown', {
      key: 'ArrowRight',
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      defaultPrevented: false,
      preventDefault: () => {
        prevented = true;
      },
    });
    expect(prevented).toBe(true);
    expect(moved).toEqual([0, 1]);

    // 空字符串或空白 imageUrl 同样渲染回退文案，不渲染破损 <img src="">
    const blankImgTree = Lightbox({
      open: true,
      index: 0,
      items: [{ id: 'b1', title: '无图项', imageUrl: '   ' }],
      label: '大图',
      closeLabel: '关闭',
      prevLabel: '上一张',
      nextLabel: '下一张',
      failedLabel: '图片加载失败',
      onClose: () => {},
      onIndexChange: () => {},
    });
    expect(findByPsb(blankImgTree, 'lightbox-image')).toBeUndefined();
    expect(JSON.stringify(blankImgTree)).toContain('图片加载失败');
  });

  it('关闭时不渲染；开态标记被 Portal 丢弃（已知行为，钉住）', () => {
    const closed = renderToStaticMarkup(
      createElement(Lightbox, {
        closeLabel: '关闭',
        index: 0,
        items: [],
        label: '素材大图',
        nextLabel: '下一张',
        onClose: () => {},
        onIndexChange: () => {},
        open: false,
        prevLabel: '上一张',
      }),
    );
    expect(closed).toBe('');
  });
});

describe('ImportQueueRow 扩展', () => {
  it('65×65 缩略图、状态文案与详情一起出现', () => {
    const html = renderToStaticMarkup(
      createElement(ImportQueueRow, {
        detail: '1920×1080 · 2.4 MB',
        name: 'ridge-01.png',
        status: 'pending',
        statusLabel: '待导入',
        thumbnailUrl: 'blob:thumb',
      }),
    );
    expect(html).toContain('data-psb="import-queue-row"');
    expect(html).toContain('src="blob:thumb"');
    expect(html).toContain('待导入');
    expect(html).toContain('1920×1080 · 2.4 MB');
    expect(html).toContain('data-psb="import-queue-thumb"');
  });

  it('重复项用 skipped 状态与失败原因，不显示成进行中', () => {
    const html = renderToStaticMarkup(
      createElement(ImportQueueRow, {
        error: '与已有素材相同',
        name: 'ridge-02.png',
        status: 'skipped',
        statusLabel: '跳过',
      }),
    );
    expect(html).toContain('data-status="skipped"');
    expect(html).toContain('与已有素材相同');
    expect(html).not.toContain('<progress');
    expect(html).not.toContain('<img');
  });
});
