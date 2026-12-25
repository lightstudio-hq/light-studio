import { describe, expect, it } from 'vitest';

import { namespaceHtml } from '../../../packages/templates/src/namespace-html.js';

const context = { blockId: 'adapter-fixture', resource: 'index.html' };

describe('namespaceHtml', () => {
  it('为 HTML/SVG id、for、ARIA 多值、片段链接与 url(#id) 保持绑定关系', () => {
    const result = namespaceHtml(
      `<h2 id="title">Title</h2><p id="help">Help</p><label for="field">Label</label><input id="field" aria-labelledby="title help" aria-describedby="help" aria-controls="panel"><section id="panel"><svg><defs><clipPath id="clip"><path d="M0 0"/></clipPath></defs><rect id="rect" clip-path="url(#clip)" style="mask:url(#clip)"/></svg></section><a href="#panel">Go</a>`,
      { ...context, instanceId: 'instance-a' },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.html).toContain('id="instance-a--title"');
    expect(result.value.html).toContain('for="instance-a--field"');
    expect(result.value.html).toContain('aria-labelledby="instance-a--title instance-a--help"');
    expect(result.value.html).toContain('aria-describedby="instance-a--help"');
    expect(result.value.html).toContain('aria-controls="instance-a--panel"');
    expect(result.value.html).toContain('href="#instance-a--panel"');
    expect(result.value.html).toContain('url(#instance-a--clip)');
    expect(result.value.html).toContain('data-psb-instance="instance-a"');
    expect(result.value.html).toContain('data-psb-instance="instance-a"');
    expect(result.value.html).not.toContain('<div data-psb-instance');
    expect(result.value.html).toContain('data-psb-root="instance-a"');
    expect(result.value.idMap.get('clip')).toBe('instance-a--clip');
  });

  it('同一源稿的两个实例得到互不冲突的标识', () => {
    const html = '<div id="gallery" aria-controls="items"><ul id="items"></ul></div>';
    const first = namespaceHtml(html, { ...context, instanceId: 'first' });
    const second = namespaceHtml(html, { ...context, instanceId: 'second' });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.value.html).toContain('id="first--gallery"');
    expect(second.value.html).toContain('id="second--gallery"');
    expect(first.value.html).toContain('aria-controls="first--items"');
    expect(second.value.html).toContain('aria-controls="second--items"');
  });

  it('拒绝重复 id 与无法解析的内部引用', () => {
    for (const html of [
      '<div id="same"></div><span id="same"></span>',
      '<button aria-controls="missing"></button>',
      '<a href="#missing">missing target</a>',
    ]) {
      const result = namespaceHtml(html, { ...context, instanceId: 'instance-a' });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.diagnostics[0]?.code).toBe('block.adaptation_unsupported');
      }
    }
  });

  it('移除可执行 script 与内联事件属性，不插入装饰 DOM', () => {
    const result = namespaceHtml(
      '<main onclick="run()"><script>throw new Error("must not run")</script><span>visible</span></main>',
      { ...context, instanceId: 'instance-a' },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.html).not.toContain('<script');
    expect(result.value.html).not.toContain('onclick');
    expect(result.value.html).toContain('<span data-psb-instance="instance-a">visible</span>');
    expect(result.value.html).toContain('<main');
    expect(result.value.html.match(/<div\b/g)).toBeNull();
    expect(result.value.html).toContain('data-psb-root="instance-a"');
    expect(result.value.html).not.toContain('data-psb-decoration');
  });

  it('一次移除多个相邻 on* 事件属性且不跳过后续属性', () => {
    const result = namespaceHtml(
      '<button id="act" onclick="a()" onmouseover="b()" onload="c()">ok</button>',
      { ...context, instanceId: 'instance-a' },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.html).not.toContain('onclick');
    expect(result.value.html).not.toContain('onmouseover');
    expect(result.value.html).not.toContain('onload');
    expect(result.value.html).toContain('id="instance-a--act"');
  });
});
