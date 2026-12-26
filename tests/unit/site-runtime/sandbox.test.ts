import { describe, expect, it } from 'vitest';

import { runRendererScript } from '../../../packages/site-runtime/src/index.js';

/** 每条诊断都必须能定位到模板：`templateId` 是 code 表里的必填参数（D-076）。 */
const TEMPLATE_ID = 'tpl-sandbox';

describe('runRendererScript / §12 正常执行', () => {
  it('调用 render(data) 并返回字符串片段', async () => {
    const script = 'function render(data) { return "<p>" + data.title + "</p>"; }';

    const result = await runRendererScript(script, { title: '雪' }, { templateId: TEMPLATE_ID });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value).toBe('<p>雪</p>');
  });

  it('沙箱里没有 console 这类宿主能力', async () => {
    const script = 'function render() { return typeof console; }';

    const result = await runRendererScript(script, {}, { templateId: TEMPLATE_ID });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value).toBe('undefined');
  });
});

describe('runRendererScript / §12 超时', () => {
  it('死循环脚本 → template.renderer_timeout，带 ms 与 scope', async () => {
    const script = 'function render() { while (true) {} }';

    const result = await runRendererScript(script, {}, { templateId: TEMPLATE_ID, timeoutMs: 20 });

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.diagnostics[0]?.code).toBe('template.renderer_timeout');
    expect(result.diagnostics[0]?.params).toMatchObject({
      templateId: TEMPLATE_ID,
      ms: 20,
      scope: 'renderer',
    });
  });
});

describe('runRendererScript / §12 逃逸与非法返回', () => {
  it.each([
    ['require("fs")', 'function render() { return require("fs"); }', 'require('],
    ['process', 'function render() { return process.version; }', 'process'],
    ['globalThis', 'function render() { return globalThis; }', 'globalThis'],
    ['fetch', 'function render() { return fetch("/"); }', 'fetch'],
    ['constructor', 'function render() { return ({}).constructor; }', 'constructor'],
    ['Promise', 'function render() { return Promise.reject(1); }', 'Promise'],
    ['async', 'async function render() { return ""; }', 'async'],
    ['WebAssembly', 'function render() { return WebAssembly; }', 'WebAssembly'],
    ['Reflect', 'function render() { return Reflect; }', 'Reflect'],
    ['Proxy', 'function render() { return Proxy; }', 'Proxy'],
  ])('%s → template.renderer_escape', async (_name, script, capability) => {
    const result = await runRendererScript(script, {}, { templateId: TEMPLATE_ID });

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.diagnostics[0]?.code).toBe('template.renderer_escape');
    expect(result.diagnostics[0]?.params).toMatchObject({ templateId: TEMPLATE_ID, capability });
  });

  it('脚本语法错误 → renderer_invalid，reason=syntax', async () => {
    const result = await runRendererScript('function render( {', {}, { templateId: TEMPLATE_ID });

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.diagnostics[0]?.code).toBe('template.renderer_invalid');
    expect(result.diagnostics[0]?.params).toMatchObject({
      templateId: TEMPLATE_ID,
      reason: 'syntax',
    });
  });

  it('脚本没有定义 render → 失败而不是静默成功', async () => {
    const result = await runRendererScript('var anything = 1;', {}, { templateId: TEMPLATE_ID });

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.diagnostics[0]?.code).toBe('template.renderer_invalid');
    expect(result.diagnostics[0]?.params).toMatchObject({
      templateId: TEMPLATE_ID,
      reason: 'render.missing',
    });
  });

  it('render 返回非字符串 → 失败（§12 输出必须是字符串片段）', async () => {
    const result = await runRendererScript(
      'function render() { return 42; }',
      {},
      {
        templateId: TEMPLATE_ID,
      },
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.diagnostics[0]?.code).toBe('template.renderer_invalid');
    expect(result.diagnostics[0]?.params).toMatchObject({
      templateId: TEMPLATE_ID,
      reason: 'render.return',
    });
  });

  it('数据不可 JSON 化 → renderer_invalid，reason=data.not-serializable', async () => {
    const result = await runRendererScript(
      'function render() { return ""; }',
      { big: 1n },
      {
        templateId: TEMPLATE_ID,
      },
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.diagnostics[0]?.params).toMatchObject({
      templateId: TEMPLATE_ID,
      reason: 'data.not-serializable',
    });
  });
});
