import { describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import {
  DeploySyncSection,
  DeploySyncView,
} from '../../../../apps/studio/src/ui/features/publish/DeploySyncSection.js';
import { deploySyncCopy } from '../../../../apps/studio/src/ui/features/publish/deploy-sync-copy.js';
import {
  defaultDeploySecretInputs,
  defaultDeploySyncForm,
  formatSaveVaultError,
  formatSyncPhaseLabel,
  hasVaultSecretForPlatform,
  resolveDeployActionError,
  resolveTargetForRollback,
  vaultProfileKey,
  type DeploySyncViewProps,
} from '../../../../apps/studio/src/ui/features/publish/deploy-sync-state.js';
import { createClientFixture } from './client-fixture.js';

function baseViewProps(overrides: Partial<DeploySyncViewProps> = {}): DeploySyncViewProps {
  return {
    isDesktopAvailable: true,
    encryptionAvailable: true,
    readOnly: false,
    publishRunning: false,
    platform: 'cloudflare-pages',
    form: {
      ...defaultDeploySyncForm(),
      cfAccountId: 'acc-01',
      cfProjectName: 'light-demo',
    },
    secrets: defaultDeploySecretInputs(),
    vaultMaskedHint: '••••8a9f',
    editingSecret: false,
    vaultMessage: null,
    planning: false,
    syncing: false,
    syncProgress: null,
    preflight: null,
    plan: null,
    diffConfirmOpen: false,
    rollbackTarget: null,
    lastResult: null,
    actionError: null,
    overview: {
      targets: { schemaVersion: 1, targets: {} },
      ledger: {
        schemaVersion: 1,
        updatedAt: '2026-12-16T10:00:00.000Z',
        latest: null,
        history: [
          {
            id: 'h-cf',
            platform: 'cloudflare-pages',
            url: 'https://light-demo.pages.dev/',
            basePath: '',
            projectOrBucket: 'light-demo',
            publishedAt: '2026-12-16T10:00:00.000Z',
            verifyStatus: 'passed',
            remoteDeploymentId: 'dep-01',
          },
          {
            id: 'h-oss-missing',
            platform: 'alibaba-oss',
            url: 'https://gallery.example.com/',
            basePath: '',
            projectOrBucket: 'photo-bucket',
            publishedAt: '2026-12-16T09:00:00.000Z',
            verifyStatus: 'passed',
            snapshotId: 'snap-cleared',
          },
        ],
      },
      snapshots: {
        snapshots: [],
        totalBytes: 0,
      },
    },
    onSelectPlatform: () => undefined,
    onChangeForm: () => undefined,
    onChangeSecrets: () => undefined,
    onSaveTarget: () => undefined,
    onSaveSecret: () => undefined,
    onToggleEditSecret: () => undefined,
    onDeleteSecret: () => undefined,
    onCheckPlan: () => undefined,
    onOpenDiffConfirm: () => undefined,
    onCancelDiffConfirm: () => undefined,
    onConfirmSync: () => undefined,
    onOpenRollback: () => undefined,
    onCancelRollback: () => undefined,
    onConfirmRollback: () => undefined,
    onClearSnapshots: () => undefined,
    ...overrides,
  };
}

describe('DeploySyncSection 一键同步上线界面（第 2 期）', () => {
  it('展示脱敏保险箱尾号、三大平台字段、计划变动摘要，且阿里云缺少本地快照时禁用对应退回按钮', () => {
    const out = renderToStaticMarkup(createElement(DeploySyncView, baseViewProps()));
    const copy = deploySyncCopy('zh-CN');

    expect(out).toContain(copy.heading);
    expect(out).not.toContain(copy.rootDirLabel);
    expect(out).toContain('data-psb="publish-step-sync-item"');
    expect(out).toContain('data-step-state="done"');
    expect(out).toContain(copy.platformTabLabels['cloudflare-pages']);
    expect(out).toContain(copy.platformTabLabels['github-pages']);
    expect(out).toContain(copy.platformTabLabels['alibaba-oss']);
    expect(out).toContain('••••8a9f');
    expect(out).toContain('https://light-demo.pages.dev/');
    expect(out).toContain(copy.actions.snapshotMissingTip);

    // Cloudflare 记录有 remoteDeploymentId -> 按钮可点；OSS 快照已清理 -> disabled
    const cfBtnMatch = /<button[^>]*data-testid="deploy-rollback-h-cf"[^>]*>/u.exec(out);
    const ossBtnMatch = /<button[^>]*data-testid="deploy-rollback-h-oss-missing"[^>]*>/u.exec(out);
    expect(cfBtnMatch?.[0]).not.toContain('disabled');
    expect(ossBtnMatch?.[0]).toContain('disabled');
  });

  it('网页非桌面模式显示桌面专属提示，保险箱不可用时显示明文拦截告警', () => {
    const browserHtml = renderToStaticMarkup(
      createElement(DeploySyncView, baseViewProps({ isDesktopAvailable: false })),
    );
    expect(browserHtml).toContain(deploySyncCopy('zh-CN').desktopOnlyHint);
    expect(browserHtml).not.toContain('data-testid="deploy-vault-box"');

    const noEncHtml = renderToStaticMarkup(
      createElement(DeploySyncView, baseViewProps({ encryptionAvailable: false })),
    );
    expect(noEncHtml).toContain(deploySyncCopy('zh-CN').vaultUnavailableWarning);
  });

  it('自托管服务器模式（isServerMode=true）完全不渲染同步面板，vaultProfileKey 保持合法安全格式', () => {
    const client = createClientFixture();
    const serverRendered = renderToStaticMarkup(
      createElement(DeploySyncSection, {
        client,
        isServerMode: true,
        projectRoot: 'D:\\Photos\\My Site',
        readOnly: false,
        publishRunning: false,
      }),
    );
    expect(serverRendered).toBe('');

    const key = vaultProfileKey('D:\\Photos\\My Site', 'alibaba-oss');
    expect(key).toMatch(/^site-[a-f0-9]{8}:alibaba-oss$/u);
  });

  it('四语词典全部完整且无空串', () => {
    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      const c = deploySyncCopy(locale);
      expect(c.heading.trim().length).toBeGreaterThan(0);
      expect(c.diffDialog.safeDeleteNote.trim().length).toBeGreaterThan(0);
      expect(c.clearSnapshotsDialog.title.trim().length).toBeGreaterThan(0);
      expect(c.vault.targetSavedOk.trim().length).toBeGreaterThan(0);
      expect(c.errors.pollLost.trim().length).toBeGreaterThan(0);
      expect(c.phases.upload.trim().length).toBeGreaterThan(0);
    }
  });

  it('跨平台历史退回按钮按记录所属平台分别校验保险箱与目标配置，并正确渲染阶段名称与退回结果提示', () => {
    const copy = deploySyncCopy('zh-CN');
    const out = renderToStaticMarkup(
      createElement(
        DeploySyncView,
        baseViewProps({
          platform: 'github-pages',
          vaultMaskedHint: null,
          vaultHintsByPlatform: { 'cloudflare-pages': '••••cf99' },
          lastActionKind: 'rollback',
          lastResult: {
            ok: true,
            platform: 'cloudflare-pages',
            url: 'https://light-demo.pages.dev/',
            uploadedCount: 0,
            deletedCount: 0,
            skippedCount: 0,
          },
          overview: {
            targets: {
              schemaVersion: 1,
              targets: {
                'cloudflare-pages': {
                  platform: 'cloudflare-pages',
                  accountId: 'acc-01',
                  projectName: 'light-demo',
                  branch: 'main',
                  environment: 'production',
                },
              },
            },
            ledger: {
              schemaVersion: 1,
              updatedAt: '2026-12-16T10:00:00.000Z',
              latest: null,
              history: [
                {
                  id: 'h-cf',
                  platform: 'cloudflare-pages',
                  url: 'https://light-demo.pages.dev/',
                  basePath: '',
                  projectOrBucket: 'light-demo',
                  publishedAt: '2026-12-16T10:00:00.000Z',
                  verifyStatus: 'passed',
                  remoteDeploymentId: 'dep-01',
                },
                {
                  id: 'h-gh',
                  platform: 'github-pages',
                  url: 'https://user.github.io/demo/',
                  basePath: '',
                  projectOrBucket: 'user/demo',
                  publishedAt: '2026-12-16T09:30:00.000Z',
                  verifyStatus: 'passed',
                  commitSha: 'abc1234',
                },
              ],
            },
            snapshots: { snapshots: [], totalBytes: 0 },
          },
        }),
      ),
    );

    const cfBtn = /<button[^>]*data-testid="deploy-rollback-h-cf"[^>]*>/u.exec(out);
    const ghBtn = /<button[^>]*data-testid="deploy-rollback-h-gh"[^>]*>/u.exec(out);
    expect(cfBtn?.[0]).not.toContain('disabled');
    expect(ghBtn?.[0]).toContain('disabled');
    expect(out).toContain(copy.result.rollbackOk);
    expect(out).toContain('Cloudflare Pages');
    expect(out).toContain('GitHub Pages');

    expect(formatSyncPhaseLabel('deploy:upload', copy)).toBe(copy.phases.upload);
    expect(formatSaveVaultError('invalid-credentials', copy)).toBe(
      copy.vault.saveSecretErrors.invalidCredentials,
    );
    expect(
      resolveDeployActionError(
        {
          errorKind: 'precondition',
          precondition: { reason: 'deploy-plan-failed', path: 'Token 权限不足' },
        },
        copy.errors.planFailed,
        copy,
      ),
    ).toBe('Token 权限不足');
    expect(
      hasVaultSecretForPlatform(
        'cloudflare-pages',
        { 'cloudflare-pages': '••••' },
        'github-pages',
        null,
      ),
    ).toBe(true);
    expect(hasVaultSecretForPlatform('cloudflare-pages', undefined, 'github-pages', '••••')).toBe(
      false,
    );
    expect(
      resolveTargetForRollback('github-pages', null, { ...defaultDeploySyncForm(), ghOwner: 'u' }),
    ).toBeNull();
  });

  it('系统加密不可用时禁用历史退回按钮（AUD-141）', () => {
    const out = renderToStaticMarkup(
      createElement(
        DeploySyncView,
        baseViewProps({
          encryptionAvailable: false,
          vaultMaskedHint: '••••cf99',
          vaultHintsByPlatform: { 'cloudflare-pages': '••••cf99' },
          overview: {
            targets: {
              schemaVersion: 1,
              targets: {
                'cloudflare-pages': {
                  platform: 'cloudflare-pages',
                  accountId: 'acc-01',
                  projectName: 'light-demo',
                  branch: 'main',
                  environment: 'production',
                },
              },
            },
            ledger: {
              schemaVersion: 1,
              updatedAt: '2026-12-16T10:00:00.000Z',
              latest: null,
              history: [
                {
                  id: 'h-cf-noenc',
                  platform: 'cloudflare-pages',
                  url: 'https://light-demo.pages.dev/',
                  basePath: '',
                  projectOrBucket: 'light-demo',
                  publishedAt: '2026-12-16T10:00:00.000Z',
                  verifyStatus: 'passed',
                  remoteDeploymentId: 'dep-01',
                },
              ],
            },
            snapshots: { snapshots: [], totalBytes: 0 },
          },
        }),
      ),
    );
    expect(out).toMatch(/data-testid="deploy-rollback-h-cf-noenc"[^>]*disabled=""/u);
  });
});
