/**
 * 自托管第一批 UI 测试（SSR 渲染 + 客户端分片上传与测试夹具闭环）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { AuthGate } from '../../../../apps/studio/src/ui/app/AuthGate.js';
import { setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import {
  resolveBackupRestoreFailureText,
  STARTER_TEMPLATE_IDS,
} from '../../../../apps/studio/src/ui/app/onboarding-helpers.js';
import { ServerOnboardingGate } from '../../../../apps/studio/src/ui/app/ServerOnboardingGate.js';
import { StarterTemplatePicker } from '../../../../apps/studio/src/ui/app/StarterTemplatePicker.js';
import { uploadAndRestoreBackup } from '../../../../apps/studio/src/ui/data/client.js';
import { createHttpClient } from '../../../../apps/studio/src/ui/data/client.js';
import { RuntimeProvider } from '../../../../apps/studio/src/ui/data/runtime-context.js';
import type { BackupRestoreProgress } from '../../../../apps/studio/src/ui/data/types.js';
import { SettingsPage } from '../../../../apps/studio/src/ui/routes/SettingsPage.js';
import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { createClientFixture } from './client-fixture.js';

describe('自托管第一批 UI：StarterTemplatePicker / AuthGate / ServerOnboardingGate / SettingsPage', () => {
  it('StarterTemplatePicker 在中英文下均完整渲染 6 套官方起步搭配，默认推荐瑞士编排画册', () => {
    setUiLanguage('zh-CN');
    const zhHtml = renderToStaticMarkup(
      createElement(StarterTemplatePicker, {
        value: 'swiss-editorial-portfolio',
        onChange: () => undefined,
      }),
    );
    for (const id of STARTER_TEMPLATE_IDS) {
      expect(zhHtml).toContain(`data-template="${id}"`);
    }
    expect(zhHtml).toContain('role="radiogroup"');
    expect(zhHtml).toContain('role="radio"');
    expect(zhHtml).toContain('data-template="swiss-editorial-portfolio"');
    expect(zhHtml).toContain('aria-checked="true"');
    expect(zhHtml).toContain('瑞士展陈编年');
    expect(zhHtml).toContain('柔弧藏书画册');

    setUiLanguage('en');
    const enHtml = renderToStaticMarkup(
      createElement(StarterTemplatePicker, {
        value: 'swiss-exhibition-chronicle',
        onChange: () => undefined,
      }),
    );
    expect(enHtml).toContain('Swiss Exhibition Chronicle');
    expect(enHtml).toContain('Soft Minimal Monograph');
    setUiLanguage('zh-CN');
  });

  it('AuthGate：projectInitialized === false 时渲染宽卡建站模式，否则保留紧凑设密卡', () => {
    const client = createClientFixture({
      authStatus: {
        runtimeMode: 'server',
        authMode: 'server-session',
        initialized: false,
        projectInitialized: false,
        authenticated: false,
        setupCodeRequired: true,
      },
    });

    const wideHtml = renderToStaticMarkup(
      createElement(AuthGate, {
        client,
        initialized: false,
        projectInitialized: false,
        setupCodeRequired: true,
        onAuthenticated: () => undefined,
      }),
    );
    expect(wideHtml).toContain('psb-auth-card--wide');
    expect(wideHtml).toContain('psb-segmented');
    expect(wideHtml).toContain('data-psb="auth-setup-mode-create"');
    expect(wideHtml).toContain('data-psb="auth-setup-mode-password-only"');
    expect(wideHtml).toContain('data-psb="auth-site-name"');
    expect(wideHtml).not.toContain('value="我的摄影站"');
    expect(wideHtml).not.toContain('林晚');
    expect(wideHtml).toContain('data-template="swiss-exhibition-chronicle"');

    const compactHtml = renderToStaticMarkup(
      createElement(AuthGate, {
        client,
        initialized: false,
        setupCodeRequired: false,
        onAuthenticated: () => undefined,
      }),
    );
    expect(compactHtml).not.toContain('psb-auth-card--wide');
    expect(compactHtml).not.toContain('data-psb="auth-site-name"');
  });

  it('ServerOnboardingGate 渲染退出按钮、建站/恢复双标签页与搭配选择器', () => {
    const client = createClientFixture({
      authStatus: {
        runtimeMode: 'server',
        authMode: 'server-session',
        initialized: true,
        projectInitialized: false,
        authenticated: true,
        setupCodeRequired: false,
      },
    });
    const html = renderToStaticMarkup(
      createElement(ServerOnboardingGate, {
        client,
        onProjectReady: () => undefined,
        onLogout: () => Promise.resolve(),
      }),
    );
    expect(html).toContain('data-psb="server-onboarding-gate"');
    expect(html).toContain('psb-segmented');
    expect(html).toContain('data-psb="onboarding-logout"');
    expect(html).toContain('data-psb="onboarding-tab-create"');
    expect(html).toContain('data-psb="onboarding-tab-restore"');
    expect(html).toContain('data-psb="onboarding-create-submit"');
    expect(html).not.toContain('value="我的摄影站"');
    expect(html).not.toContain('林晚');
    expect(html).toContain('data-template="soft-minimal-monograph"');
  });

  it('SettingsPage 在自托管模式下渲染配对恢复区且默认禁用恢复按钮，桌面模式隐藏', async () => {
    const client = createClientFixture({
      authStatus: {
        runtimeMode: 'server',
        authMode: 'server-session',
        initialized: true,
        projectInitialized: true,
        authenticated: true,
        setupCodeRequired: false,
      },
    });
    const stateRes = await client.state();
    expect(stateRes.ok).toBe(true);
    if (!stateRes.ok) {
      return;
    }

    const serverHtml = renderToStaticMarkup(
      createElement(RuntimeProvider, {
        value: {
          runtimeMode: 'server',
          authMode: 'server-session',
          authenticated: true,
          initialized: true,
          onLogout: () => Promise.resolve(),
        },
        children: createElement(SettingsPage, {
          site: stateRes.value.project.site,
          schemaVersion: stateRes.value.project.schemaVersion,
          onSave: () =>
            Promise.resolve({
              ok: true as const,
              value: { path: 'project.json', revision: 1, savedAt: '2026-10-18T00:00:00.000Z' },
            }),
          client,
        }),
      }),
    );
    expect(serverHtml).toContain('data-psb="settings-backup-card"');
    expect(serverHtml).toContain('data-psb="settings-restore-section"');
    expect(serverHtml).toContain('data-psb="settings-restore-file"');
    expect(serverHtml).toContain('data-psb="settings-restore-confirm"');
    expect(serverHtml).toMatch(/data-psb="settings-restore-btn"[^>]*disabled=""/);

    const desktopHtml = renderToStaticMarkup(
      createElement(RuntimeProvider, {
        value: {
          runtimeMode: 'desktop',
          authMode: 'desktop-token',
          authenticated: true,
          initialized: true,
          onLogout: () => Promise.resolve(),
        },
        children: createElement(SettingsPage, {
          site: stateRes.value.project.site,
          schemaVersion: stateRes.value.project.schemaVersion,
          onSave: () =>
            Promise.resolve({
              ok: true as const,
              value: { path: 'project.json', revision: 1, savedAt: '2026-10-18T00:00:00.000Z' },
            }),
          client,
        }),
      }),
    );
    expect(desktopHtml).not.toContain('data-psb="settings-restore-section"');
  });

  it('uploadAndRestoreBackup 与 createHttpClient 透传多片 PUT、credentials 与进度回调', async () => {
    const requests: Array<{
      url: string;
      method: string;
      contentType: string | null;
      bodyText?: string;
    }> = [];
    const fetchImpl: typeof fetch = (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      const bodyText = typeof init?.body === 'string' ? init.body : undefined;
      requests.push({
        url,
        method,
        contentType: headers.get('content-type'),
        ...(bodyText === undefined ? {} : { bodyText }),
      });

      if (url === '/api/backup/restore/init') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              value: { restoreId: 'r-99', chunkSize: 65_536, maxConcurrency: 2 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      if (url.startsWith('/api/backup/restore/r-99/chunk/')) {
        const index = Number(url.split('/').pop());
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, value: { index, bytes: 65_536 } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      if (url === '/api/backup/restore/r-99/commit') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              value: {
                siteName: '迁移恢复站',
                restoredFiles: 12,
                gitRestored: false,
                initializedGit: true,
                restoredAt: '2026-12-09T00:00:00.000Z',
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: false, errorKind: 'usage' }), { status: 404 }),
      );
    };

    const client = createHttpClient({ fetchImpl });
    const fakeArchive = new File([new Uint8Array(150_000)], 'site-backup.tar.gz', {
      type: 'application/gzip',
    });
    const events: BackupRestoreProgress[] = [];
    const res = await uploadAndRestoreBackup(client, fakeArchive, {
      confirmReplace: true,
      chunkSize: 65_536,
      onProgress: (p) => {
        events.push(p);
      },
    });

    expect(res).toEqual({
      ok: true,
      value: {
        siteName: '迁移恢复站',
        restoredFiles: 12,
        gitRestored: false,
        initializedGit: true,
        restoredAt: '2026-12-09T00:00:00.000Z',
      },
    });
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      'POST /api/backup/restore/init',
      'PUT /api/backup/restore/r-99/chunk/0',
      'PUT /api/backup/restore/r-99/chunk/1',
      'PUT /api/backup/restore/r-99/chunk/2',
      'POST /api/backup/restore/r-99/commit',
    ]);
    expect(requests[1]?.contentType).toBe('application/octet-stream');
    expect(JSON.parse(requests[4]?.bodyText ?? '{}')).toEqual({ confirmReplace: true });
    expect(events.some((e) => e.phase === 'uploading' && e.uploadedChunks === 3)).toBe(true);
    expect(events.at(-1)?.phase).toBe('committing');
  });

  it('client-fixture 覆盖空目录设密、后续建站与覆盖确认门状态流转', async () => {
    const client = createClientFixture({
      authStatus: {
        runtimeMode: 'server',
        authMode: 'server-session',
        initialized: false,
        projectInitialized: false,
        authenticated: false,
        setupCodeRequired: false,
      },
    });

    const setupOnly = await client.authSetup({ password: 'pw' });
    expect(setupOnly).toEqual({ ok: true, value: { authenticated: true } });
    const st1 = await client.authStatus();
    expect(st1.ok && st1.value.projectInitialized).toBe(false);

    const created = await client.initServerSite({
      name: '夹具新建站',
      author: '林青',
      siteTemplate: 'swiss-exhibition-chronicle',
    });
    expect(created).toMatchObject({ ok: true, value: { siteName: '夹具新建站' } });
    const st2 = await client.authStatus();
    expect(st2.ok && st2.value.projectInitialized).toBe(true);

    const dupInit = await client.initServerSite({ name: '重复' });
    expect(dupInit).toMatchObject({
      ok: false,
      precondition: { reason: 'project-already-initialized' },
    });

    const archive = new File([new Uint8Array(64)], 'fixture.tar.gz', { type: 'application/gzip' });
    const deniedReplace = await uploadAndRestoreBackup(client, archive, { confirmReplace: false });
    expect(deniedReplace).toMatchObject({
      ok: false,
      precondition: { reason: 'confirm-replace-required' },
    });

    const okReplace = await uploadAndRestoreBackup(client, archive, { confirmReplace: true });
    expect(okReplace).toMatchObject({ ok: true, value: { siteName: '夹具新建站' } });

    expect(
      resolveBackupRestoreFailureText(
        {
          ok: false,
          errorKind: 'precondition',
          precondition: { reason: 'invalid-archive-entry' },
        },
        { 'invalid-archive-entry': '包含危险路径' },
        '默认失败',
      ),
    ).toBe('包含危险路径');
  });

  it('PR 4B 安全防线：AuthGate 提交禁用全输入与 ServerOnboardingGate 清空文件重选修复', () => {
    const authSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../../../apps/studio/src/ui/app/AuthGate.tsx'),
      'utf8',
    );
    expect(authSrc).toContain('submittingRef');
    expect(authSrc).toContain('aliveRef');
    expect(authSrc).toMatch(/data-psb="auth-setup-code"[\s\S]*?disabled=\{submitting\}/u);
    expect(authSrc).toMatch(/data-psb="auth-setup-password"[\s\S]*?disabled=\{submitting\}/u);
    expect(authSrc).toMatch(/data-psb="auth-setup-confirm"[\s\S]*?disabled=\{submitting\}/u);

    const onbSrc = fs.readFileSync(
      path.resolve(
        import.meta.dirname,
        '../../../../apps/studio/src/ui/app/ServerOnboardingGate.tsx',
      ),
      'utf8',
    );
    expect(onbSrc).toContain('fileInputRef.current.value =');
    expect(onbSrc).toContain('event.currentTarget.contains(event.relatedTarget');
    expect(onbSrc).toContain('submittingRef');
  });
});
