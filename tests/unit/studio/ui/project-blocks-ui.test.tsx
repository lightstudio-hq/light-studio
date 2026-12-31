/**
 * 工作台 UI：官方板块与本站自定义标签区分、坏自定义板块可读错误提示与原因文案测试（ADR-0093 / D-280、D-281）。
 */
import { describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { diagnosticMessage } from '../../../../apps/studio/src/ui/data/mapping.js';
import { BlockLibrary } from '../../../../apps/studio/src/ui/features/page-editor/BlockLibrary.js';
import { BlockInspector } from '../../../../apps/studio/src/ui/features/page-editor/BlockInspector.js';
import type { BlockManifestView } from '../../../../apps/studio/src/ui/features/page-editor/block-editor-model.js';

const OFFICIAL_BLOCK: BlockManifestView = {
  origin: 'official',
  blockId: 'folio-hero',
  version: '1.0.0',
  digest: 'a'.repeat(64),
  manifest: {
    id: 'folio-hero',
    version: '1.0.0',
    name: { 'zh-CN': '画册头图' },
    styleFamilyId: 'folio-paper',
    pageKinds: ['home'],
    category: 'hero',
    variants: [
      {
        id: 'default',
        name: {},
        paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
      },
    ],
    inputs: [],
  },
};

const CUSTOM_BLOCK: BlockManifestView = {
  origin: 'project',
  blockId: 'faq-accordion',
  version: '1.0.0',
  digest: 'b'.repeat(64),
  manifest: {
    id: 'faq-accordion',
    version: '1.0.0',
    name: { 'zh-CN': '折叠问答' },
    styleFamilyId: 'project',
    pageKinds: ['home'],
    category: 'section',
    variants: [
      {
        id: 'default',
        name: {},
        paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
      },
    ],
    inputs: [],
  },
};

describe('Studio UI origin labels and project custom block diagnostics', () => {
  it('distinguishes official blocks and site custom blocks while displaying plain-language errors', () => {
    const conflictDiagnostic = {
      code: 'block.invalid_manifest',
      severity: 'error' as const,
      params: { blockId: 'folio-hero', field: 'id', reason: 'official-name-conflict' },
      target: { kind: 'artifact', id: 'blocks/folio-hero/1.0.0/block.json' },
    };
    const scriptDiagnostic = {
      code: 'block.resource_invalid',
      severity: 'error' as const,
      params: {
        blockId: 'bad-net',
        resource: 'script.mjs',
        reason: 'script-forbidden-network',
      },
      target: { kind: 'artifact', id: 'blocks/bad-net/1.0.0/block.json' },
    };

    expect(diagnosticMessage(conflictDiagnostic)).toContain(
      '与官方板块重名，请更换一个新的板块名称',
    );
    expect(diagnosticMessage(scriptDiagnostic)).toContain(
      '脚本中包含联网请求接口（如 fetch / WebSocket），自定义板块禁止联网',
    );

    const libraryHtml = renderToStaticMarkup(
      createElement(BlockLibrary, {
        blocks: [OFFICIAL_BLOCK, CUSTOM_BLOCK],
        locale: 'zh-CN',
        projectBlockDiagnostics: [conflictDiagnostic, scriptDiagnostic],
        onInsert: () => undefined,
      }),
    );

    expect(libraryHtml).toContain('data-origin="official"');
    expect(libraryHtml).toContain('官方板块');
    expect(libraryHtml).toContain('data-origin="project"');
    expect(libraryHtml).toContain('本站自定义');
    expect(libraryHtml).toContain('data-testid="project-block-errors"');
    expect(libraryHtml).toContain('与官方板块重名，请更换一个新的板块名称');
    expect(libraryHtml).toContain(
      '脚本中包含联网请求接口（如 fetch / WebSocket），自定义板块禁止联网',
    );

    const inspectorHtml = renderToStaticMarkup(
      createElement(BlockInspector, {
        block: {
          source: 'project',
          instanceId: 'B1',
          blockId: 'faq-accordion',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: {},
        },
        manifest: CUSTOM_BLOCK,
        manifests: [OFFICIAL_BLOCK, CUSTOM_BLOCK],
        options: {
          pageId: 'P1',
          locale: 'zh-CN',
          pages: [],
          works: [],
          assets: [],
          collections: [],
          blocks: [],
        },
        onChange: () => undefined,
      }),
    );

    expect(inspectorHtml).toContain('本站自定义');
    expect(inspectorHtml).toContain('data-psb="inspector-replace-block"');
    expect(inspectorHtml).toContain('折叠问答 (本站自定义)');

    const officialInspectorHtml = renderToStaticMarkup(
      createElement(BlockInspector, {
        block: {
          source: 'design',
          instanceId: 'B2',
          blockId: 'folio-hero',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindings: {},
        },
        manifest: OFFICIAL_BLOCK,
        manifests: [OFFICIAL_BLOCK, CUSTOM_BLOCK],
        options: {
          pageId: 'P1',
          locale: 'zh-CN',
          pages: [],
          works: [],
          assets: [],
          collections: [],
          blocks: [],
        },
        onChange: () => undefined,
      }),
    );
    expect(officialInspectorHtml).toContain('>画册头图</span>');
    expect(officialInspectorHtml).not.toContain('画册头图 (官方板块)');
  });
});
