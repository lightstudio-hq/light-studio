import { describe, expect, it } from 'vitest';

import {
  BindingSchema,
  LinkTargetSchema,
  PageCompositionSchema,
  PageV2Schema,
  ProjectV2Schema,
  isSafeExternalUrl,
} from '../../../packages/core-schema/src/index.js';

const pageId = '01ARZ3NDEKTSV4RRFFQ69G5FAZ';
const instanceId = '01ARZ3NDEKTSV4RRFFQ69G5FB0';
const digest = 'a'.repeat(64);

const designBlock = {
  source: 'design' as const,
  instanceId,
  blockId: 'waterfall',
  blockVersion: '1.0.0',
  variantId: 'default',
  params: { columns: 3, showHeading: true },
  bindings: {
    works: { type: 'works' as const, workIds: [pageId] },
  },
};

const page = {
  id: pageId,
  kind: 'gallery' as const,
  parentId: null,
  title: '作品',
  intro: { zh: '精选' },
  inNavigation: true,
  order: 0,
  withdrawn: false,
  layout: {
    mode: 'blocks' as const,
    blocks: [designBlock],
    chrome: { navigation: 'neutral' as const, footer: 'auto' as const },
  },
};

describe('W16 block/page schema', () => {
  it('accepts an ordered design block instance and typed binding', () => {
    expect(BindingSchema.safeParse(designBlock.bindings.works).success).toBe(true);
    expect(PageV2Schema.safeParse(page).success).toBe(true);
  });

  it('rejects legacy modules or layoutId mixed into a v2 page', () => {
    expect(PageV2Schema.safeParse({ ...page, modules: [] }).success).toBe(false);
    expect(PageV2Schema.safeParse({ ...page, layoutId: 'old-layout' }).success).toBe(false);
  });

  it('keeps v2 project style family instead of the old preset field', () => {
    const project = {
      schemaVersion: 2 as const,
      site: {
        name: '摄影集',
        author: '张三',
        sourceLocale: 'zh',
        locales: ['zh'],
        styleFamily: { id: 'black-gold', version: '1.0.0', digest },
        favicon: null,
        footer: { zh: '© 2026' },
        basePath: '',
      },
      settings: { params: { enabled: true } },
      navigation: [],
      addresses: { zh: {} },
    };
    expect(ProjectV2Schema.safeParse(project).success).toBe(true);
    expect(
      ProjectV2Schema.safeParse({ ...project, site: { ...project.site, preset: 'editorial' } })
        .success,
    ).toBe(false);
  });

  it('accepts a composition recipe without real content ids', () => {
    expect(
      PageCompositionSchema.safeParse({
        schemaVersion: 1,
        id: pageId,
        version: '1.0.0',
        styleFamilyId: 'black-gold',
        name: { zh: '作品列表' },
        preview: 'previews/gallery.png',
        pageKinds: ['gallery'],
        entries: [
          {
            key: 'works',
            blockId: 'waterfall',
            blockVersion: '1.0.0',
            variantId: 'default',
            params: {},
            bindingSlots: {
              works: { type: 'works', required: true, label: { zh: '选择作品' } },
            },
          },
        ],
        chrome: { navigation: 'neutral', footer: 'auto' },
      }).success,
    ).toBe(true);
  });

  it('allows only https/http/mailto/tel external link targets and rejects unsafe schemes or control chars', () => {
    for (const url of [
      'https://example.com/portfolio?page=1',
      'HTTPS://EXAMPLE.ORG/work',
      'http://localhost:8080/demo',
      'mailto:studio@example.com',
      'MAILTO:contact@example.org?subject=Booking',
      'tel:+86-138-0000-0000',
      'tel:(010)12345678',
    ]) {
      expect(isSafeExternalUrl(url), url).toBe(true);
      expect(LinkTargetSchema.safeParse({ type: 'external', url }).success, url).toBe(true);
    }

    for (const bad of [
      '',
      '   ',
      ' https://example.com',
      'https://example.com/with space',
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      'vbscript:msgbox(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///C:/Windows/win.ini',
      'blob:https://example.com/123',
      'ftp://example.com/file',
      '//example.com/cdn',
      'about-contact',
      'mailto:',
      'mailto:not-an-email',
      'tel:abc',
      'tel:',
      'https://beian.mps.gov.cn/#/query/webSearch?code=',
      'https://beian.mps.gov.cn/#/query/webSearch?code=abc',
    ]) {
      expect(isSafeExternalUrl(bad), bad).toBe(false);
      expect(LinkTargetSchema.safeParse({ type: 'external', url: bad }).success, bad).toBe(false);
    }
    expect(
      isSafeExternalUrl('https://beian.mps.gov.cn/#/query/webSearch?code=11010002000001'),
    ).toBe(true);
    expect(isSafeExternalUrl('https://beian.mps.gov.cn/')).toBe(true);
  });
});
