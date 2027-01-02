import { describe, expect, it } from 'vitest';

import { inspectCssScope, scopeCss } from '../../../packages/templates/src/scope-css.js';

const blockId = 'adapter-fixture';
const instanceId = 'instance-a';

describe('scopeCss', () => {
  it('收窄 html/body/:root、preflight 通用选择器和伪元素', () => {
    const result = scopeCss(
      `html, body, :root { color: black; }\n*, ::before, ::after { box-sizing: border-box; }`,
      { blockId, instanceId, resource: 'style.css' },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.css).toContain(':where([data-psb-instance="instance-a"])');
    expect(result.value.css).not.toMatch(/(^|[,\s])(?:html|body|:root)(?=[,\s{])/u);
    expect(result.value.css).toContain('*:where([data-psb-instance="instance-a"])');
    expect(result.value.css).toContain('::before');
    expect(result.value.css).toContain('::after');
  });

  it('保留 selector list、嵌套 :is()/:has() 与转义 utility selector', () => {
    const result = scopeCss(
      String.raw`.group:is(.active, :not(.disabled)):has(> .child), .w\:1\/2 { color: red; }`,
      { blockId, instanceId, resource: 'style.css' },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.css).toContain(':is(');
    expect(result.value.css).toContain(':has(');
    expect(result.value.css).toContain(String.raw`.w\:1\/2`);
    expect(result.value.css.match(/data-psb-instance/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('命名空间化 layer、keyframes、@property、自定义属性及 animation 引用', () => {
    const result = scopeCss(
      `@layer base, utilities;\n@property --progress { syntax: "<number>"; inherits: false; initial-value: 0; }\n@keyframes pulse { to { opacity: var(--progress, 1); } }\n@layer utilities { .item { --progress: 1; animation: pulse 1s linear; } }`,
      { blockId, instanceId, resource: 'style.css' },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.css).toContain('@layer instance-a-base, instance-a-utilities');
    expect(result.value.css).toContain('@property --instance-a-progress');
    expect(result.value.css).toContain('@keyframes instance-a-pulse');
    expect(result.value.css).toContain('--instance-a-progress: 1');
    expect(result.value.css).toContain('animation: instance-a-pulse 1s linear');
    expect(result.value.css).toContain('var(--instance-a-progress, 1)');
  });

  it('保留无 fallback 的外部自定义属性语义并命名空间其引用', () => {
    const result = scopeCss(
      '.shadow { --tw-shadow-colored: 0 1px 3px 0 var(--tw-shadow-color); }',
      { blockId, instanceId, resource: 'style.css' },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.css).toContain('--instance-a-tw-shadow-colored');
    expect(result.value.css).toContain('var(--instance-a-tw-shadow-color)');
  });

  it('合并 html/body 根节点时保持 body inherit 对 html 值的继承结果', () => {
    const result = scopeCss('html { line-height: 1.5; } body { line-height: inherit; }', {
      blockId,
      instanceId,
      resource: 'style.css',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.css.match(/line-height: 1\.5;/gu)).toHaveLength(2);
    expect(result.value.css).not.toContain('line-height: inherit');
  });

  it('无法唯一证明根级 inherit 等价时结构化拒收', () => {
    const unsupported = [
      'body { line-height: inherit; }',
      'html { line-height: 1.5; } :root { line-height: 1.4; } body { line-height: inherit; }',
      'html { line-height: 1.5; } @media (min-width: 40rem) { body { line-height: inherit; } }',
      'html { line-height: 1.5; } .copy, body { line-height: inherit; }',
      'html { font: 16px/1.5 sans-serif; } body { line-height: inherit; }',
      'html { line-height: 1.5; all: initial; } body { line-height: inherit; }',
      'html { line-height: calc(1em * 1.5); } body { line-height: inherit; }',
      'html { line-height: 1.5; } body { color: inherit; }',
    ];

    for (const css of unsupported) {
      const result = scopeCss(css, { blockId, instanceId, resource: 'style.css' });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.diagnostics[0]?.code).toBe('block.adaptation_unsupported');
    }
  });

  it('同一 layer 上下文中的明确 unitless 根行高可等价解析', () => {
    const result = scopeCss(
      '@layer base { html { line-height: 1.5; } body { line-height: inherit; } }',
      { blockId, instanceId, resource: 'style.css' },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.css).toContain('line-height: 1.5');
    expect(result.value.css).not.toContain('line-height: inherit');
  });

  it('命名空间化 URL fragment 与 ID selector，同时保留 viewport、rem、sticky 和 url 资产', () => {
    const result = scopeCss(
      `.photo { clip-path: url(#clip); width: 80vw; margin: 1rem; position: sticky; background: url("./photo.webp"); } #target { color: red; }`,
      {
        blockId,
        instanceId,
        resource: 'style.css',
        idMap: new Map([
          ['clip', 'instance-a--clip'],
          ['target', 'instance-a--target'],
        ]),
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.css).toContain('url(#instance-a--clip)');
    expect(result.value.css).toContain('#instance-a--target');
    expect(result.value.css).toContain('80vw');
    expect(result.value.css).toContain('1rem');
    expect(result.value.css).toContain('position: sticky');
    expect(result.value.css).toContain('./photo.webp');
  });

  it('拒绝无法安全隔离的 fixed、外部 @import、缺失 ID 引用和根 rem 尺度改写', () => {
    for (const [css, reason] of [
      ['.overlay { position: fixed; }', 'selector-global'],
      ['@import url("https://example.test/theme.css");', 'at-rule-unsupported'],
      ['.shape { clip-path: url(#absent); }', 'html-reference'],
      [':root { font-size: 62.5%; } .title { font-size: 1rem; }', 'selector-global'],
    ] as const) {
      const result = scopeCss(css, { blockId, instanceId, resource: 'style.css' });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.diagnostics[0]).toMatchObject({
        code: 'block.adaptation_unsupported',
        severity: 'error',
        params: { blockId, resource: 'style.css', reason },
        target: { kind: 'artifact' },
      });
    }
  });

  it('以 PostCSS 解析错误结构化拒收', () => {
    const result = scopeCss('.broken { color:', {
      blockId,
      instanceId,
      resource: 'style.css',
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.diagnostics[0]?.params.reason).toBe('css-parse');
    }
  });

  it('保留 :nth-of-type / :nth-child 等结构伪类参数，不误改写为非法选择器', () => {
    const css = [
      '.stage.is-live > figure:nth-of-type(2) { position: absolute; inset: 0; }',
      '.grid > li:nth-child(2n+1) { opacity: 0.9; }',
      '.row > div:not(.hidden) { display: block; }',
      ':is(.alpha, .beta) > span:first-child { color: red; }',
    ].join('\n');
    const result = scopeCss(css, { blockId, instanceId, resource: 'style.css' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.css).toContain(':nth-of-type(2)');
    expect(result.value.css).toContain(':nth-child(2n+1)');
    expect(result.value.css).not.toContain(':nth-of-type(2:where');
    expect(result.value.css).not.toContain(':nth-child(2n+1:where');
    expect(result.value.css).toContain(`:is(.alpha:where([data-psb-instance="${instanceId}"]),`);
    expect(result.value.css).toContain(`:not(.hidden:where([data-psb-instance="${instanceId}"]))`);
  });

  it('拦截反斜杠十六进制转义后的 position: fixed 与 @font-face', () => {
    const fixed = scopeCss('.overlay { p\\6f sition: f\\69 xed; }', {
      blockId,
      instanceId,
      resource: 'style.css',
    });
    expect(fixed.ok).toBe(false);

    const fontFace = inspectCssScope('@font-f\\61 ce { font-family: X; src: url("x.woff2"); }', {
      allowFontFace: false,
      instanceId,
    });
    expect(fontFace.ok).toBe(false);
  });

  it('B-5: 放行非 ID 的 aria-* 状态选择器与非锚点 href 选择器，同时继续隔离 IDREF 与 #fragment 选择器', () => {
    const css = [
      'button[aria-expanded="true"] { opacity: 1; }',
      'a[aria-current="page"] { font-weight: 600; }',
      '.panel[aria-hidden="true"] { display: none; }',
      '[role="tab"][aria-selected="true"] { color: var(--psb-accent); }',
      'a[href^="https://"]::after { content: " ↗"; }',
      'a[href^="mailto:"] { text-decoration: underline; }',
      '[aria-controls="panel-1"][aria-labelledby="title-1 desc-1"] { border: 1px solid currentColor; }',
      'a[href="#panel-1"] { color: inherit; }',
    ].join('\n');
    const idMap = new Map([
      ['panel-1', `${instanceId}--panel-1`],
      ['title-1', `${instanceId}--title-1`],
      ['desc-1', `${instanceId}--desc-1`],
    ]);

    const scoped = scopeCss(css, { blockId, instanceId, resource: 'style.css', idMap });
    expect(scoped.ok, scoped.ok ? '' : JSON.stringify(scoped.diagnostics)).toBe(true);
    if (!scoped.ok) return;
    expect(scoped.value.css).toContain('[aria-expanded="true"]');
    expect(scoped.value.css).toContain('[aria-current="page"]');
    expect(scoped.value.css).toContain('[aria-hidden="true"]');
    expect(scoped.value.css).toContain('[aria-selected="true"]');
    expect(scoped.value.css).toContain('[href^="https://"]');
    expect(scoped.value.css).toContain('[href^="mailto:"]');
    expect(scoped.value.css).toContain(`[aria-controls="${instanceId}--panel-1"]`);
    expect(scoped.value.css).toContain(
      `[aria-labelledby="${instanceId}--title-1 ${instanceId}--desc-1"]`,
    );
    expect(scoped.value.css).toContain(`[href="#${instanceId}--panel-1"]`);

    const inspected = inspectCssScope(
      'button[aria-expanded="true"] { opacity: 1; } a[href^="https://"] { color: inherit; }',
      { instanceId },
    );
    expect(inspected.ok).toBe(true);

    // 缺失的真实 IDREF 仍被拦截
    const missingIdRef = scopeCss('[aria-controls="missing-id"] { display: block; }', {
      blockId,
      instanceId,
      resource: 'style.css',
      idMap: new Map(),
    });
    expect(missingIdRef.ok).toBe(false);
    if (!missingIdRef.ok) {
      expect(missingIdRef.diagnostics[0]?.params.reason).toBe('html-reference');
    }

    const missingFragHref = scopeCss('a[href="#missing-id"] { color: red; }', {
      blockId,
      instanceId,
      resource: 'style.css',
      idMap: new Map(),
    });
    expect(missingFragHref.ok).toBe(false);
    if (!missingFragHref.ok) {
      expect(missingFragHref.diagnostics[0]?.params.reason).toBe('html-reference');
    }
  });
});
