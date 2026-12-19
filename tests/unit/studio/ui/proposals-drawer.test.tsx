import { afterEach, describe, expect, it } from 'vitest';

import { setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import type {
  ProposalPreviewPayload,
  ProposalRecordView,
} from '../../../../apps/studio/src/ui/data/proposals-client.js';
import { ProposalsDrawer } from '../../../../apps/studio/src/ui/features/proposals/ProposalsDrawer.js';
import { getProposalsCopy } from '../../../../apps/studio/src/ui/features/proposals/proposals-copy.js';
import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';

const SAMPLE_PROPOSAL: ProposalRecordView = {
  version: 1,
  id: 'prop-1',
  status: 'pending',
  title: 'Refine homepage headline',
  summary: 'Shorten display copy for clarity',
  safetyTier: 'staging',
  createdAt: '2026-12-19T06:00:00.000Z',
  updatedAt: '2026-12-19T06:00:00.000Z',
  baseRevision: 'rev-1',
  items: [
    {
      id: 'item-1',
      operation: 'page.update',
      targetKind: 'page',
      targetId: '01ARZ3NDEKTSV4RRFFQ69G5P01',
      title: 'Home title',
      meta: 'Update title',
      risk: 'low',
      status: 'pending',
      selectedByDefault: true,
    },
  ],
};

const SAMPLE_PREVIEW: ProposalPreviewPayload = {
  proposalId: 'prop-1',
  pageId: '01ARZ3NDEKTSV4RRFFQ69G5P01',
  pageTitle: 'Home',
  beforeHtml: '<!doctype html><html><body>Before</body></html>',
  afterHtml: '<!doctype html><html><body>After</body></html>',
};

afterEach(() => {
  setUiLanguage('zh-CN');
});

describe('ProposalsDrawer 四语本地化与卷帘标签条（R2-B）', () => {
  it('四语词典零括号，且 en 与 ja 不含中文硬编码残留', () => {
    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      const copy = getProposalsCopy(locale);
      for (const value of Object.values(copy) as string[]) {
        expect(value.length).toBeGreaterThan(0);
        expect(value).not.toMatch(/[()（）]/u);
      }
    }
    const enCopy = getProposalsCopy('en');
    for (const value of Object.values(enCopy) as string[]) {
      expect(value).not.toMatch(/[\u4e00-\u9fff]/u);
    }
    expect(getProposalsCopy('ja').beforeTitle).toBe('変更前');
    expect(getProposalsCopy('ja').afterTitle).toBe('変更後');
  });

  it('卷帘模式下将改前/改后标签放入不遮挡预览头的独立标签条 psb-wipe-label-strip', () => {
    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      setUiLanguage(locale);
      const copy = getProposalsCopy(locale);
      const html = renderToStaticMarkup(
        createElement(ProposalsDrawer, {
          open: true,
          variant: 'inline',
          initialProposals: [SAMPLE_PROPOSAL],
          initialPreview: SAMPLE_PREVIEW,
        }),
      );
      expect(html).toContain('data-psb="proposals-drawer"');
      expect(html).toContain('class="psb-wipe-label-strip"');
      expect(html).toContain(copy.beforeTitle);
      expect(html).toContain(copy.afterTitle);
      expect(html).toContain(copy.applyBtn);
      expect(html).toContain(copy.discardBtn);
      expect(html).toContain(copy.modeWipe);
      expect(html).toContain(copy.modeSplit);
      // 标签条必须出现在 iframe 容器 psb-wipe-frame 之前，不浮在预览页眉上
      const stripIdx = html.indexOf('class="psb-wipe-label-strip"');
      const frameIdx = html.indexOf('class="psb-wipe-frame"');
      expect(stripIdx).toBeGreaterThan(-1);
      expect(frameIdx).toBeGreaterThan(stripIdx);
      if (locale === 'en') {
        expect(html).not.toMatch(/[\u4e00-\u9fff]/u);
      }
    }
  });
});
