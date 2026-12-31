import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { ProposalOperationKind } from '../../../../packages/project-io/src/index.js';

import { setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import type {
  ProposalPreviewPayload,
  ProposalRecordView,
} from '../../../../apps/studio/src/ui/data/proposals-client.js';
import { ProposalsDrawer } from '../../../../apps/studio/src/ui/features/proposals/ProposalsDrawer.js';
import {
  getProposalsCopy,
  operationTextOf,
} from '../../../../apps/studio/src/ui/features/proposals/proposals-copy.js';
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
      // C-06: 卷帘模式改前在左、改后在右
      const stripHtml = html.slice(stripIdx, frameIdx);
      expect(stripHtml.indexOf(copy.beforeTitle)).toBeLessThan(stripHtml.indexOf(copy.afterTitle));
      expect(html).toContain('data-psb="diff-wipe-before"');
      expect(html).toContain('data-psb="diff-wipe-after"');
      // D-10: 使用工作台统一复选框控件，不暴露裸原生 input checkbox
      expect(html).toContain('role="checkbox"');
      expect(html).not.toContain('type="checkbox"');
      // V2-10: 底部按钮次序为「左次要放弃，右主要应用」
      const discardIdx = html.indexOf('data-psb="proposal-discard-btn"');
      const applyIdx = html.indexOf('data-psb="proposal-apply-btn"');
      expect(discardIdx).toBeGreaterThan(-1);
      expect(applyIdx).toBeGreaterThan(discardIdx);
      if (locale === 'en') {
        expect(html).not.toMatch(/[\u4e00-\u9fff]/u);
      }
    }
  });

  it('纯非视觉提案默认进入清单视图并展示结构化详情字段', () => {
    const nonVisualProposals: readonly ProposalRecordView[] = [
      {
        version: 1,
        id: 'prop-curate',
        status: 'pending',
        title: 'Curate gallery selection',
        summary: 'Adjust rating and focal point for two photos',
        safetyTier: 'staging',
        createdAt: '2026-12-20T06:00:00.000Z',
        updatedAt: '2026-12-20T06:00:00.000Z',
        baseRevision: 'rev-2',
        items: [
          {
            id: 'item-curate',
            operation: 'curate-media',
            targetKind: 'asset',
            targetId: 'batch',
            title: 'Rate two photos',
            risk: 'low',
            patch: {
              updates: [
                {
                  assetId: '01ASSET001',
                  rating: 5,
                  pickFlag: 'picked',
                  focalPoint: { x: 0.42, y: 0.38 },
                },
              ],
            },
          },
          {
            id: 'item-publish',
            operation: 'publish-site',
            targetKind: 'project',
            targetId: 'dist',
            targetPath: 'dist',
            title: 'Publish release build',
            risk: 'medium',
            patch: {
              mode: 'publish',
              platform: 'cloudflare-pages',
              locales: ['zh-CN', 'en'],
              allowPartial: false,
              noCommit: true,
            },
          },
          {
            id: 'item-record',
            operation: 'record-deployment',
            targetKind: 'project',
            targetId: 'deployments',
            targetPath: '.studio/deployments.json',
            title: 'Record live URL',
            risk: 'low',
            patch: {
              platform: 'cloudflare-pages',
              url: 'https://photos.example.com',
              projectOrBucket: 'demo-gallery',
              verifyStatus: 'passed',
            },
          },
        ],
      },
    ];

    setUiLanguage('zh-CN');
    const zhHtml = renderToStaticMarkup(
      createElement(ProposalsDrawer, {
        open: true,
        variant: 'inline',
        initialProposals: nonVisualProposals,
      }),
    );
    expect(zhHtml).toContain('data-psb="diff-details-shell"');
    expect(zhHtml).toContain('data-psb="diff-mode-details"');
    expect(zhHtml).not.toContain('class="psb-wipe-label-strip"');
    expect(zhHtml).not.toContain('data-psb="diff-vp-desktop"');
    expect(zhHtml).toContain('01ASSET001');
    expect(zhHtml).toContain('0.42, 0.38');
    expect(zhHtml).toContain('cloudflare-pages');
    expect(zhHtml).toContain('https://photos.example.com');
    expect(zhHtml).toContain('demo-gallery');
    expect(zhHtml).not.toMatch(/[()（）]/u);

    setUiLanguage('en');
    const enHtml = renderToStaticMarkup(
      createElement(ProposalsDrawer, {
        open: true,
        variant: 'inline',
        initialProposals: nonVisualProposals,
      }),
    );
    expect(enHtml).toContain('data-psb="diff-details-shell"');
    expect(enHtml).not.toMatch(/[\u4e00-\u9fff]/u);
    expect(enHtml).not.toMatch(/[()（）]/u);
  });

  it('S-04: 所有非 custom 的 ProposalOperationKind 在四语下均有专属标签且 custom 落入通用标签', () => {
    const specificOps: readonly Exclude<ProposalOperationKind, 'custom'>[] = [
      'update-page-blocks',
      'upsert-page',
      'delete-page',
      'upsert-work',
      'delete-work',
      'upsert-collection',
      'delete-collection',
      'update-site-theme',
      'style-swap',
      'update-copy-i18n',
      'update-media-protection',
      'curate-media',
      'publish-site',
      'record-deployment',
      'promote-block',
    ];

    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      const copy = getProposalsCopy(locale);
      for (const op of specificOps) {
        const label = operationTextOf(op, copy);
        expect(label, `${locale}:${op}`).not.toBe(copy.opGenericChange);
        expect(label, `${locale}:${op}`).not.toMatch(/[()（）]/u);
        if (locale === 'en') {
          expect(label, `${locale}:${op}`).not.toMatch(/[\u4e00-\u9fff]/u);
        }
      }
      expect(operationTextOf('update-copy-i18n', copy)).toBe(copy.opUpdateCopy);
      expect(operationTextOf('delete-work', copy)).toBe(copy.opDeleteWork);
      expect(operationTextOf('delete-collection', copy)).toBe(copy.opDeleteCollection);
      expect(operationTextOf('delete-page', copy)).toBe(copy.opDeletePage);
      expect(operationTextOf('upsert-page', copy)).toBe(copy.opManagePage);
      expect(operationTextOf('custom', copy)).toBe(copy.opGenericChange);
    }
  });

  it('PR 4B 安全防线：防并发双提交、异常恢复与列表刷新勾选状态同步', () => {
    const drawerSrc = fs.readFileSync(
      path.resolve(
        import.meta.dirname,
        '../../../../apps/studio/src/ui/features/proposals/ProposalsDrawer.tsx',
      ),
      'utf8',
    );
    expect(drawerSrc).toContain('submittingRef');
    expect(drawerSrc).toContain('reconcileProposalSelection');
    expect(drawerSrc).toMatch(
      /handleApply[\s\S]*finally\s*\{[\s\S]*submittingRef\.current = false/u,
    );
    expect(drawerSrc).toMatch(
      /handleDiscard[\s\S]*finally\s*\{[\s\S]*submittingRef\.current = false/u,
    );
    expect(drawerSrc).toMatch(/useEscapeLayer[\s\S]*!submittingRef\.current/u);
    expect(drawerSrc).toMatch(/onProposalsChanged[\s\S]*!submittingRef\.current/u);
    expect(drawerSrc).toMatch(/disabled=\{submitting\}[\s\S]*data-psb="proposals-close"/u);
  });
});
