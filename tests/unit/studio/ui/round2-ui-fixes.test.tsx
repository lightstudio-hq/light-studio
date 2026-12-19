/**
 * Round 2 Slice 5 回归测试：CSS 令牌有效性、弹窗焦点管理、四语漏翻修复与关键状态竞态守卫。
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { errorKindLabels, setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import { BlockEditorView } from '../../../../apps/studio/src/ui/features/page-editor/BlockEditorView.js';
import { deploySyncCopy } from '../../../../apps/studio/src/ui/features/publish/deploy-sync-copy.js';
import { DeploySyncView } from '../../../../apps/studio/src/ui/features/publish/DeploySyncSection.js';
import {
  defaultDeploySecretInputs,
  defaultDeploySyncForm,
} from '../../../../apps/studio/src/ui/features/publish/deploy-sync-state.js';
import { ProposalsDrawer } from '../../../../apps/studio/src/ui/features/proposals/ProposalsDrawer.js';
import { formatCommitSummary } from '../../../../apps/studio/src/ui/routes/project-overview-model.js';
import { DEFAULT_MEDIA_PROTECTION } from '../../../../apps/studio/src/ui/components/media-protection-model.js';
import { MediaProtectionSection } from '../../../../apps/studio/src/ui/components/MediaProtectionSection.js';
import { matchCullingShortcut } from '../../../../apps/studio/src/ui/features/media/culling-model.js';
import { createClientFixture } from './client-fixture.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '../../../../');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

afterEach(() => {
  setUiLanguage('zh-CN');
});

describe('Round 2 Studio UI CSS tokens & focus hooks', () => {
  it('culling-protection.css and template-library.css use real --psb-* tokens without undefined legacy aliases', () => {
    const cullingCss = readRepoFile('apps/studio/src/ui/styles/culling-protection.css');
    expect(cullingCss).not.toContain('var(--surface-1');
    expect(cullingCss).not.toContain('var(--surface-2');
    expect(cullingCss).toContain('var(--psb-surface-raised');
    expect(cullingCss).toContain('var(--psb-surface');
    expect(cullingCss).toMatch(/\.psb-cull-bar\s*\{[^}]*color:\s*var\(--psb-text/s);
    expect(cullingCss).toMatch(/\.psb-batch-modal-card\s*\{[^}]*color:\s*var\(--psb-text/s);

    const templateCss = readRepoFile('apps/studio/src/ui/styles/template-library.css');
    expect(templateCss).not.toContain('--psb-on-accent');
    expect(templateCss).not.toContain('--psb-surface-hover');
    expect(templateCss).toContain('var(--psb-accent-ink, #ffffff)');
    expect(templateCss).toContain('var(--psb-hover-subtle');
  });

  it('ProposalsDrawer renders aria-modal="true" in drawer mode', () => {
    const html = renderToStaticMarkup(
      createElement(ProposalsDrawer, {
        open: true,
        variant: 'drawer',
        initialProposals: [],
        onClose: () => undefined,
      }),
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
  });
});

describe('Round 2 Studio UI i18n fixes', () => {
  it('deploySyncCopy defines localized cfAccountIdPlaceholder across all 4 locales', () => {
    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      const copy = deploySyncCopy(locale);
      expect(copy.fields.cfAccountIdPlaceholder.trim().length).toBeGreaterThan(0);
    }
    expect(deploySyncCopy('zh-CN').fields.cfAccountIdPlaceholder).not.toBe('e.g. 9f2a...');
    expect(deploySyncCopy('ja').fields.cfAccountIdPlaceholder).not.toBe('e.g. 9f2a...');

    setUiLanguage('en');
    const html = renderToStaticMarkup(
      createElement(DeploySyncView, {
        actionError: null,
        clearSnapshotsConfirmOpen: false,
        diffConfirmOpen: false,
        editingSecret: false,
        encryptionAvailable: true,
        form: defaultDeploySyncForm(),
        isDesktopAvailable: true,
        lastActionKind: 'sync',
        lastResult: null,
        overview: null,
        plan: null,
        planning: false,
        platform: 'cloudflare-pages',
        preflight: null,
        publishRunning: false,
        readOnly: false,
        rollbackTarget: null,
        secrets: defaultDeploySecretInputs(),
        stepBaseReady: true,
        syncProgress: null,
        syncing: false,
        targetSavedNotice: null,
        vaultMaskedHint: null,
        vaultMessage: null,
        onCancelClearSnapshotsConfirm: () => undefined,
        onCancelDiffConfirm: () => undefined,
        onCancelRollback: () => undefined,
        onChangeForm: () => undefined,
        onChangeSecrets: () => undefined,
        onCheckPlan: () => undefined,
        onClearSnapshots: () => undefined,
        onConfirmRollback: () => undefined,
        onConfirmSync: () => undefined,
        onDeleteSecret: () => undefined,
        onOpenClearSnapshotsConfirm: () => undefined,
        onOpenDiffConfirm: () => undefined,
        onOpenRollback: () => undefined,
        onSaveSecret: () => undefined,
        onSaveTarget: () => undefined,
        onSelectPlatform: () => undefined,
        onToggleEditSecret: () => undefined,
      }),
    );
    expect(html).not.toContain('e.g. 9f2a...');
    expect(html).toContain(deploySyncCopy('en').fields.cfAccountIdPlaceholder);
    expect(html).not.toContain('</strong>：');
  });

  it('BlockEditorView renders localized errorKind label instead of raw code', () => {
    setUiLanguage('zh-CN');
    const draft = {
      title: '首页',
      intro: '',
      introLocales: {},
      withdrawn: false,
      modules: [],
      layout: {
        blocks: [],
        chrome: { nav: 'auto' as const, footer: 'auto' as const },
        pageHeading: { mode: 'auto' as const },
      },
    };
    const html = renderToStaticMarkup(
      createElement(BlockEditorView, {
        client: createClientFixture(),
        state: {
          status: 'ready',
          draft,
          saved: draft,
          saving: false,
          outcome: { kind: 'failed', errorKind: 'precondition' },
        },
        options: {
          pageId: 'P1',
          locale: 'zh-CN',
          pages: [
            {
              id: 'P1',
              kind: 'home',
              title: '首页',
              intro: {},
              parentId: null,
              order: 0,
              inNavigation: true,
              withdrawn: false,
            },
          ],
          works: [],
          collections: [],
          assets: [],
        },
        blocks: [],
        compositions: [],
        catalogStatus: 'ready',
        onDraftChange: () => undefined,
        onSave: () => undefined,
        onBuild: () => undefined,
      } as never),
    );
    expect(html).toContain(errorKindLabels.precondition);
    expect(html).not.toContain('(precondition)');
  });

  it('MediaProtectionSection localizes watermark logo alt text and extracted helpers work', () => {
    setUiLanguage('zh-CN');
    const html = renderToStaticMarkup(
      createElement(MediaProtectionSection, {
        disabled: false,
        siteAuthor: 'Tester',
        sampleAsset: null,
        pngAssets: [],
        reapplying: false,
        reapplySummary: null,
        reapplyError: null,
        onSaveAndReapply: () => undefined,
        value: {
          ...DEFAULT_MEDIA_PROTECTION,
          watermark: {
            enabled: true,
            mode: 'logo',
            text: '',
            position: 'bottom-right',
            opacity: 0.45,
            scale: 0.16,
            margin: 0.03,
            logoAssetId: null,
            logoPath: null,
          },
        },
        onChange: () => undefined,
      }),
    );
    expect(html).not.toContain('alt="Watermark logo"');
    expect(formatCommitSummary('a1b2c3d feat(ui): 修复标题')).toBe('修复标题');
    expect(matchCullingShortcut({ key: 'p' })).toEqual({ pickFlag: 'picked' });
  });
});

describe('Round 2 Studio UI race and lifecycle guards', () => {
  it('verifies auto-save error halt, rollback reset, unmount/seq guards, and refreshTick deps', () => {
    const inspector = readRepoFile('apps/studio/src/ui/features/media/MediaInspectorPane.tsx');
    expect(inspector).toContain("savedNotice === 'error'");
    expect(inspector).toContain('prev === snapTitleDraft ? null : prev');
    expect(inspector).toContain('if (!aliveRef.current)');

    const publishPanel = readRepoFile('apps/studio/src/ui/features/publish/PublishPanel.tsx');
    expect(
      (publishPanel.match(/setRollbackState\(initialRollbackState\)/g) ?? []).length,
    ).toBeGreaterThanOrEqual(3);

    const deploySync = readRepoFile('apps/studio/src/ui/features/publish/DeploySyncSection.tsx');
    expect(deploySync).toContain('planSeqRef');
    expect(deploySync).toContain('aliveRef.current = false');

    const importPage = readRepoFile('apps/studio/src/ui/features/import/ImportPage.tsx');
    expect(importPage).toContain('removedIdsRef');
    expect(importPage).toContain('scanSeqRef');
    expect(importPage).toContain('scanFilterRef');

    const proposals = readRepoFile('apps/studio/src/ui/features/proposals/ProposalsDrawer.tsx');
    expect(proposals).toContain('resolvedPreviewKey !== previewRequestKey');
    expect(proposals).toContain('copyRef.current');

    const preview = readRepoFile('apps/studio/src/ui/routes/PreviewPage.tsx');
    expect(preview).toMatch(
      /\[\s*activeLocale,\s*buildId,\s*props\.build\.status,\s*props\.client,\s*props\.locale,\s*refreshTick,\s*subAddress,?\s*\]/,
    );
  });
});
