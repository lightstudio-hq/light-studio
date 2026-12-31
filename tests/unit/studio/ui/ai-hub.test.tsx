/**
 * `#/ai`「AI 助手」界面、四语词典（ADR-0103 / ADR-0108）与摄影品味档案表单测试。
 */

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import {
  RuntimeProvider,
  type RuntimeContextValue,
} from '../../../../apps/studio/src/ui/data/runtime-context.js';
import { AiHubPage } from '../../../../apps/studio/src/ui/features/ai-hub/AiHubPage.js';
import {
  AI_HUB_CLIENT_IDS,
  getAiHubCopy,
  type AiHubSiteContext,
} from '../../../../apps/studio/src/ui/features/ai-hub/ai-hub-copy.js';
import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { createClientFixture } from './client-fixture.js';

const SITE_CTX: AiHubSiteContext = {
  siteName: '临水映像',
  projectRoot: 'C:/Users/demo/Pictures/linshui-site',
  assetCount: 18,
  workCount: 6,
  collectionCount: 3,
  pageCount: 4,
  styleFamilyId: 'swiss-editorial',
  locales: ['zh-CN', 'en'],
};

afterEach(() => {
  setUiLanguage('zh-CN');
});

describe('AiHub 四语词典与组件渲染', () => {
  it('四语（zh-CN / zh-TW / en / ja）均产出完整 3 档安全把关、4 个向导页签、11 端标签与动态绑定心愿且零括号', () => {
    expect(AI_HUB_CLIENT_IDS).toHaveLength(11);
    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      const copy = getAiHubCopy(locale);
      expect(copy.tiers.map((t) => t.id)).toEqual(['auto', 'tiered', 'staging']);
      expect(Object.keys(copy.tabs)).toEqual([
        'prompt',
        'desktop',
        'cli',
        'bundle',
        'remote',
        'tokens',
      ]);
      expect(Object.keys(copy.clientLabels)).toHaveLength(11);

      const wishes = copy.buildWishes(SITE_CTX);
      expect(wishes.length).toBeGreaterThanOrEqual(2);
      for (const wish of wishes) {
        expect(wish.title.length).toBeGreaterThan(0);
        expect(wish.prompt).toContain('临水映像');
      }
      expect(wishes[0]!.prompt).toContain('18');

      const uiTexts = [
        copy.navLabel,
        copy.pageTitle,
        copy.pageSubtitle,
        copy.pageSubtitleServer,
        copy.goPagesBtn,
        copy.safetyTitle,
        copy.tierRecommendedBadge,
        copy.wizardTitle,
        copy.promptGuide,
        copy.promptGuideServer,
        copy.desktopGuide,
        copy.desktopManualGuide,
        copy.cliGuide,
        copy.bundleGuide,
        copy.remoteGuide,
        copy.tokensGuide,
        copy.copyPromptBtn,
        copy.writeConfigBtn,
        copy.copyConfigBtn,
        copy.probeBtn,
        copy.downloadBundleBtn,
        copy.tasteTitle,
        copy.tasteSaveBtn,
        copy.bundleSummary,
        ...copy.quickStepsDesktop.flatMap((s) => [s.num, s.text]),
        ...copy.quickStepsServer.flatMap((s) => [s.num, s.text]),
        ...Object.values(copy.tabBadges),
        copy.remoteTransportLabel,
        copy.remoteOriginUnsetWarning,
        copy.remoteConnectorGuide,
        copy.tokenScopeLabel,
        copy.tokenScopeReadOnly,
        copy.tokenScopeReadWrite,
        copy.tokenExpiryLabel,
        copy.tokenExpiryNever,
        copy.tokenExpiry7d,
        copy.tokenExpiry30d,
        copy.tokenExpiry90d,
        copy.tokenExpiredBadge,
        copy.tokenExpiresPrefix,
        copy.tokenLimitError,
        copy.auditTitle,
        copy.auditFilterAria,
        copy.auditFilterAll,
        copy.auditFilterBlocked,
        copy.auditRefreshBtn,
        copy.auditLoading,
        copy.auditEmpty,
        copy.auditLoadError,
        copy.auditNoTokenLabel,
        copy.auditOutcomeOk,
        copy.auditOutcomeAuthFailed,
        copy.auditOutcomeAuthLocked,
        copy.auditOutcomeRateLimited,
        copy.auditOutcomeScopeDenied,
        copy.auditOutcomeInvalidSession,
        copy.auditOutcomePayloadTooLarge,
        copy.auditOutcomeInvalidRequest,
        copy.auditOutcomeRpcError,
        copy.auditOutcomeToolError,
        copy.auditOutcomeOther,
        copy.buildFallbackPromptRemote('https://example.com/api/mcp', copy.tiers[1]!.title),
        copy.buildFallbackPromptDesktop('psb mcp --follow-active', 'psb', copy.tiers[1]!.title),
        ...copy.tiers.flatMap((t) => [t.title, t.sub]),
        ...Object.values(copy.tabs),
        ...Object.values(copy.clientLabels),
      ];
      for (const text of uiTexts) {
        expect(text).not.toMatch(/[()（）]/u);
      }
      if (locale === 'en') {
        expect(
          copy.buildFallbackPromptRemote('https://example.com/api/mcp', copy.tiers[1]!.title),
        ).not.toMatch(/[\u4e00-\u9fff]/u);
        expect(
          copy.buildFallbackPromptDesktop('psb mcp --follow-active', 'psb', copy.tiers[1]!.title),
        ).not.toMatch(/[\u4e00-\u9fff]/u);
        expect(copy.remoteOriginUnsetWarning).not.toMatch(/[\u4e00-\u9fff]/u);
        expect(copy.remoteConnectorGuide).not.toMatch(/[\u4e00-\u9fff]/u);
        expect(copy.auditTitle).not.toMatch(/[\u4e00-\u9fff]/u);
        expect(copy.auditFilterAll).not.toMatch(/[\u4e00-\u9fff]/u);
        expect(copy.auditFilterBlocked).not.toMatch(/[\u4e00-\u9fff]/u);
        expect(copy.auditRefreshBtn).not.toMatch(/[\u4e00-\u9fff]/u);
        expect(copy.auditOutcomeScopeDenied).not.toMatch(/[\u4e00-\u9fff]/u);
      }
      if (locale === 'ja') {
        expect(
          copy.buildFallbackPromptRemote('https://example.com/api/mcp', copy.tiers[1]!.title),
        ).toContain('https://example.com/api/mcp');
        expect(
          copy.buildFallbackPromptDesktop('psb mcp --follow-active', 'psb', copy.tiers[1]!.title),
        ).toContain('psb mcp --follow-active');
      }
    }
  });

  it('桌面模式默认激活 AI 指令页签、渲染 3 档安全把关、4 向导页签与摄影品味档案表单（零括号、无 API Key 表单）', () => {
    setUiLanguage('zh-CN');
    const html = renderToStaticMarkup(
      createElement(AiHubPage, {
        client: createClientFixture(),
        siteContext: SITE_CTX,
      }),
    );

    expect(html).toContain('data-psb="ai-hub-page"');
    expect(html).toContain('data-psb="ai-tier-auto"');
    expect(html).toContain('data-psb="ai-tier-tiered"');
    expect(html).toContain('data-psb="ai-tier-staging"');
    expect(html).toContain('data-psb="ai-hub-steps"');
    expect(html).toContain('data-psb="ai-wizard-guide"');
    expect(html).toContain('class="psb-ai-method-strip"');
    expect(html).toContain('data-psb="ai-wizard-tab-prompt"');
    expect(html).toContain(
      'aria-selected="true" class="psb-ai-seg-btn psb-ai-seg-btn--active" data-psb="ai-wizard-tab-prompt"',
    );
    expect(html).toContain('data-psb="ai-wizard-tab-desktop"');
    expect(html).toContain('data-psb="ai-wizard-tab-cli"');
    expect(html).toContain('data-psb="ai-wizard-tab-bundle"');
    expect(html).toContain('data-psb="ai-copy-prompt-btn"');
    expect(html).toContain('data-psb="ai-probe-btn"');
    expect(html).toContain('data-psb="ai-hub-taste"');
    expect(html).toContain('data-psb="ai-taste-spacing"');
    expect(html).toContain('data-psb="ai-taste-tone"');
    expect(html).toContain('data-psb="ai-taste-voice"');
    expect(html).toContain('data-psb="ai-taste-watermark"');
    expect(html).toContain('data-psb="ai-taste-rules"');
    expect(html).toContain('data-psb="ai-taste-save-btn"');
    expect(html).toContain('临水映像');
    expect(html).not.toContain('ai-hub-server-notice');
    expect(html).not.toContain('data-psb="ai-hub-audit"');
    expect(html.replace(/<[^>]*>/gu, '')).not.toMatch(/[()（）]/u);
    expect(html).not.toMatch(/api[\s_-]*key/iu);
  });

  it('自托管 server 模式渲染温和服务器提示，且不显示自动写盘或本机连通检测按钮', () => {
    setUiLanguage('en');
    const serverRuntime: RuntimeContextValue = {
      runtimeMode: 'server',
      authMode: 'server-session',
      authenticated: true,
      initialized: true,
      onLogout: () => Promise.resolve(),
    };

    const html = renderToStaticMarkup(
      createElement(
        RuntimeProvider,
        { value: serverRuntime },
        createElement(AiHubPage, {
          client: createClientFixture({
            authStatus: {
              runtimeMode: 'server',
              authMode: 'server-session',
              initialized: true,
              authenticated: true,
              setupCodeRequired: false,
            },
          }),
          siteContext: SITE_CTX,
        }),
      ),
    );

    expect(html).not.toContain('data-psb="ai-hub-server-notice"');
    expect(html).toContain('remote AI client');
    expect(html).toContain('AI Assistant');
    expect(html).toContain('Taste Profile');
    expect(html).toContain('data-psb="ai-hub-audit"');
    expect(html).toContain('data-psb="ai-audit-filter-all"');
    expect(html).toContain('data-psb="ai-audit-filter-blocked"');
    expect(html).toContain('data-psb="ai-audit-refresh-btn"');
    expect(html).toContain('Remote Call Log');
    const auditStart = html.indexOf('data-psb="ai-hub-audit-slot"');
    const tasteStart = html.indexOf('data-psb="ai-hub-taste-slot"');
    expect(auditStart).toBeGreaterThan(-1);
    expect(tasteStart).toBeGreaterThan(auditStart);
    const auditSectionHtml = html.slice(auditStart, tasteStart);
    expect(auditSectionHtml).not.toMatch(/[()（）]/u);
    expect(auditSectionHtml).not.toMatch(/[\u4e00-\u9fff]/u);
    expect(html.replace(/<[^>]*>/gu, '')).not.toMatch(/[()（）]/u);
    expect(html).not.toContain('data-psb="ai-auto-apply-btn"');
    expect(html).not.toContain('data-psb="ai-probe-btn"');
  });

  it('readOnly=true 时禁用安全级别与偏好保存等写操作控件，保留只读导航', () => {
    setUiLanguage('zh-CN');
    const html = renderToStaticMarkup(
      createElement(AiHubPage, {
        client: createClientFixture(),
        readOnly: true,
        siteContext: SITE_CTX,
      }),
    );
    expect(html).toMatch(/data-psb="ai-tier-auto"[^>]*disabled=""/u);
    expect(html).toMatch(/data-psb="ai-taste-save-btn"[^>]*disabled=""/u);
    expect(html).not.toMatch(/data-psb="ai-jump-pages"[^>]*disabled=""/u);
  });

  it('PR 4B R2 防线：单选组 roving tabIndex 与 7 处异步动作同步防重锁', () => {
    setUiLanguage('zh-CN');
    const html = renderToStaticMarkup(
      createElement(AiHubPage, {
        client: createClientFixture(),
        siteContext: SITE_CTX,
      }),
    );
    expect(html).toMatch(/data-psb="ai-tier-tiered"[^>]*tabindex="0"/u);
    expect(html).toMatch(/data-psb="ai-tier-auto"[^>]*tabindex="-1"/u);
    expect(html).toMatch(/data-psb="ai-taste-spacing-airy"[^>]*tabindex="0"/u);
    expect(html).toMatch(/data-psb="ai-taste-spacing-dense"[^>]*tabindex="-1"/u);

    const src = fs.readFileSync(
      path.resolve(
        import.meta.dirname,
        '../../../../apps/studio/src/ui/features/ai-hub/AiHubPage.tsx',
      ),
      'utf8',
    );
    for (const refName of [
      'tierSavingRef',
      'applyBusyRef',
      'tokenBusyRef',
      'revokingTokenRef',
      'probeBusyRef',
      'bundleBusyRef',
      'tasteSavingRef',
    ]) {
      expect(src).toContain(refName);
    }
  });
});
