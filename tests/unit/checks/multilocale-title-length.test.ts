import { describe, expect, it } from 'vitest';

import { findRule, type CheckInput } from '../../../packages/checks/src/index.js';

function makeInput(overrides: Partial<CheckInput> = {}): CheckInput {
  return {
    project: {
      schemaVersion: 2,
      site: { sourceLocale: 'zh-CN', locales: ['zh-CN', 'en'], preset: 'editorial-black' },
      addresses: {},
    },
    works: [],
    pages: [],
    assets: [],
    collections: [],
    templates: { missing: [] },
    tokenNames: ['--ink'],
    external: {},
    ...overrides,
  };
}

describe('CHK-04 多语言实体标题长度校验（ADR-0117 / R2-B）', () => {
  const rule = findRule('CHK-04');
  if (rule === undefined) {
    throw new Error('CHK-04 rule missing');
  }

  it('复用冻结诊断码 work.title_too_long 检查非空 titleLocalized 与 nameLocalized，忽略空白项', () => {
    const tooLong = '一二三四五六七八九十一二三四五六七八九十多';
    const valid20 = '一二三四五六七八九十一二三四五六七八九十';

    const diags = rule.fn(
      makeInput({
        works: [
          {
            id: '01ARZ3NDEKTSV4RRFFQ69G5W01',
            kind: 'single',
            title: '短标题',
            titleLocalized: {
              'zh-CN': valid20,
              en: tooLong,
              ja: '   ',
            },
            assetId: '01ARZ3NDEKTSV4RRFFQ69G5A01',
          },
        ],
        pages: [
          {
            id: '01ARZ3NDEKTSV4RRFFQ69G5P01',
            kind: 'custom',
            parentId: null,
            title: '页面',
            titleLocalized: {
              en: tooLong,
              'zh-TW': valid20,
            },
            modules: [],
          },
        ],
        assets: [
          {
            id: '01ARZ3NDEKTSV4RRFFQ69G5A01',
            sha256: 'a'.repeat(64),
            width: 1000,
            height: 800,
            title: '原图',
            titleLocalized: {
              en: tooLong,
            },
            originalPath: 'assets/originals/a.jpg',
          },
        ],
        collections: [
          {
            id: '01ARZ3NDEKTSV4RRFFQ69G5C01',
            parentId: null,
            name: '合集',
            nameLocalized: {
              en: tooLong,
              ja: '   ',
            },
            workIds: [],
          },
        ],
      }),
    );

    expect(diags).toHaveLength(4);
    for (const diag of diags) {
      expect(diag.code).toBe('work.title_too_long');
      expect(diag.params?.['length']).toBe(21);
      expect(diag.params?.['max']).toBe(20);
    }
    expect(diags.map((d) => d.target.kind)).toEqual(['work', 'asset', 'collection', 'page']);
  });

  it('刚好 20 个字素（含 emoji 序列）与空值均不报错', () => {
    const diags = rule.fn(
      makeInput({
        works: [
          {
            id: '01ARZ3NDEKTSV4RRFFQ69G5W02',
            kind: 'single',
            title: '正常',
            titleLocalized: {
              en: '👨‍👩‍👧‍👦'.repeat(20),
              ja: '',
            },
            assetId: '01ARZ3NDEKTSV4RRFFQ69G5A02',
          },
        ],
      }),
    );
    expect(diags).toHaveLength(0);
  });

  it('sourceLocale 的 titleLocalized 与主值完全相同时不重复报两条 work.title_too_long', () => {
    const tooLong = '字'.repeat(21);
    const diags = rule.fn(
      makeInput({
        works: [
          {
            id: '01ARZ3NDEKTSV4RRFFQ69G5W03',
            kind: 'single',
            title: tooLong,
            titleLocalized: {
              'zh-CN': tooLong,
            },
            assetId: '01ARZ3NDEKTSV4RRFFQ69G5A03',
          },
        ],
      }),
    );
    expect(diags).toHaveLength(1);
    expect(diags[0]?.code).toBe('work.title_too_long');
  });
});
