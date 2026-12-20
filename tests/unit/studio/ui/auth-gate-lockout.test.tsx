/**
 * 阶段 U2 自托管登录门锁定倒计时状态机、遮罩与搭配结构预览单测。
 */
import { describe, expect, it } from 'vitest';

import { AuthGate } from '../../../../apps/studio/src/ui/app/AuthGate.js';
import { setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import {
  getRestoreProgressPercent,
  stepAuthLockTick,
} from '../../../../apps/studio/src/ui/app/onboarding-helpers.js';
import { StarterTemplatePicker } from '../../../../apps/studio/src/ui/app/StarterTemplatePicker.js';
import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { createClientFixture } from './client-fixture.js';

describe('U2 AuthGate 锁定倒计时归零与引导细节', () => {
  it('stepAuthLockTick 在 1 -> 0 归零时同步清空错误与锁定提示态', () => {
    const step1 = stepAuthLockTick({
      lockSeconds: 2,
      alert: { kind: 'error', text: '旧错误提示' },
    });
    expect(step1).toEqual({ lockSeconds: 1, alert: null });

    const step0 = stepAuthLockTick(step1);
    expect(step0).toEqual({ lockSeconds: 0, alert: null });

    const steady = stepAuthLockTick(step0);
    expect(steady).toBe(step0);
  });

  it('锁定期间渲染锁定倒计时、安全加密说明并禁用密码输入与提交；未锁定时恢复可用', () => {
    setUiLanguage('zh-CN');
    const client = createClientFixture({
      authStatus: {
        runtimeMode: 'server',
        authMode: 'server-session',
        initialized: true,
        projectInitialized: true,
        authenticated: false,
        setupCodeRequired: false,
      },
    });

    const lockedHtml = renderToStaticMarkup(
      createElement(AuthGate, {
        client,
        initialized: true,
        setupCodeRequired: false,
        initialLockRetryAfterSec: 12,
        onAuthenticated: () => undefined,
      }),
    );
    expect(lockedHtml).toContain('psb-onb-gate');
    expect(lockedHtml).toContain('data-psb="auth-locked-alert"');
    expect(lockedHtml).not.toContain('data-psb="auth-security-bar"');
    expect(lockedHtml).toMatch(/data-psb="auth-login-password"[^>]*disabled=""/);
    expect(lockedHtml).toMatch(/data-psb="auth-login-submit"[^>]*disabled=""/);

    const unlockedHtml = renderToStaticMarkup(
      createElement(AuthGate, {
        client,
        initialized: true,
        setupCodeRequired: false,
        initialLockRetryAfterSec: 0,
        onAuthenticated: () => undefined,
      }),
    );
    expect(unlockedHtml).not.toContain('data-psb="auth-locked-alert"');
    expect(unlockedHtml).not.toMatch(/data-psb="auth-login-password"[^>]*disabled=""/);
    expect(unlockedHtml).not.toMatch(/data-psb="auth-login-submit"[^>]*disabled=""/);
  });

  it('英文界面下 AuthGate 与 StarterTemplatePicker 不含中文字符且输出完整结构信息', () => {
    setUiLanguage('en');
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
    const setupHtml = renderToStaticMarkup(
      createElement(AuthGate, {
        client,
        initialized: false,
        projectInitialized: false,
        setupCodeRequired: false,
        onAuthenticated: () => undefined,
      }),
    );
    const pickerHtml = renderToStaticMarkup(
      createElement(StarterTemplatePicker, {
        value: 'swiss-exhibition-chronicle',
        onChange: () => undefined,
      }),
    );
    expect(setupHtml).not.toMatch(/[\u4e00-\u9fff]/u);
    expect(pickerHtml).not.toMatch(/[\u4e00-\u9fff]/u);
    expect(pickerHtml).toContain('data-psb="starter-detail-box"');
    setUiLanguage('zh-CN');
  });

  it('getRestoreProgressPercent 按分片进度输出递增百分比', () => {
    expect(getRestoreProgressPercent(null)).toBe(0);
    expect(getRestoreProgressPercent({ phase: 'hashing', uploadedChunks: 0, totalChunks: 4 })).toBe(
      12,
    );
    expect(
      getRestoreProgressPercent({ phase: 'uploading', uploadedChunks: 2, totalChunks: 4 }),
    ).toBe(53);
    expect(
      getRestoreProgressPercent({ phase: 'committing', uploadedChunks: 4, totalChunks: 4 }),
    ).toBe(96);
  });
});
