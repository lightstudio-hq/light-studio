/**
 * `#/ai`「AI 建站助手」界面与四语词典单测（ADR-0103 / D-304）。
 */

import { afterEach, describe, expect, it } from 'vitest';

import { setUiLanguage } from '../../../../apps/studio/src/ui/app/messages.js';
import {
  RuntimeProvider,
  type RuntimeContextValue,
} from '../../../../apps/studio/src/ui/data/runtime-context.js';
import { AiHubPage } from '../../../../apps/studio/src/ui/features/ai-hub/AiHubPage.js';
import {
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
  it('四语（zh-CN / zh-TW / en / ja）均产出完整 9 张动态绑定站点名的心愿卡片', () => {
    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      const copy = getAiHubCopy(locale);
      const wishes = copy.buildWishes(SITE_CTX);
      expect(wishes).toHaveLength(9);
      for (const wish of wishes) {
        expect(wish.title.length).toBeGreaterThan(0);
        expect(wish.prompt).toContain('临水映像');
      }
      expect(wishes.map((item) => item.id)).toContain('deploy-first-launch');
      expect(wishes.map((item) => item.id)).toContain('deploy-incremental-update');
      expect(wishes.map((item) => item.id)).toContain('deploy-troubleshoot');
      expect(wishes[0]!.prompt).toContain('18');
      expect(wishes[0]!.prompt).toContain(SITE_CTX.projectRoot);
    }
  });

  it('桌面模式渲染 5 个客户端标签、9 张心愿卡片与无 API Key 表单的简洁界面', () => {
    setUiLanguage('zh-CN');
    const html = renderToStaticMarkup(
      createElement(AiHubPage, {
        client: createClientFixture(),
        siteContext: SITE_CTX,
      }),
    );

    expect(html).toContain('data-psb="ai-hub-page"');
    expect(html).toContain('data-psb="ai-tab-claude-desktop"');
    expect(html).toContain('data-psb="ai-tab-cursor"');
    expect(html).toContain('data-psb="ai-tab-windsurf"');
    expect(html).toContain('data-psb="ai-tab-codex"');
    expect(html).toContain('data-psb="ai-tab-generic"');
    expect(html).toContain('data-psb="ai-hub-wishes"');
    expect(html).toContain('临水映像');
    expect(html).not.toContain('ai-hub-server-notice');
    expect(html).not.toMatch(/api[\s_-]*key/iu);

    const wishButtons = html.match(/data-psb="ai-wish-copy-[^"]+"/g) ?? [];
    expect(wishButtons).toHaveLength(9);
  });

  it('自托管 server 模式渲染温和服务器提示，且不显示自动写盘按钮', () => {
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

    expect(html).toContain('data-psb="ai-hub-server-notice"');
    expect(html).toContain('AI Site Assistant');
    expect(html).not.toContain('data-psb="ai-auto-apply-btn"');
  });
});
