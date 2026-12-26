import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProjectV2Schema } from '../../../../packages/core-schema/src/index.js';
import { writeProjectV2 } from '../../../../packages/project-io/src/index.js';
import {
  cleanFooterLinksForSave,
  sameFooterLinks,
  validateFooterLinks,
} from '../../../../apps/studio/src/ui/components/site-footer-links-model.js';
import { api, startServerOnTypical, stopServer } from './helpers.js';

function makeV2Project() {
  return ProjectV2Schema.parse({
    schemaVersion: 2,
    site: {
      name: 'Footer Links Studio Test',
      author: 'Owner',
      sourceLocale: 'zh-CN',
      locales: ['zh-CN', 'en'],
      styleFamily: null,
      favicon: null,
      footer: { 'zh-CN': '© 2026 光影工坊' },
      basePath: '',
    },
    settings: { params: { enabled: true } },
    navigation: [],
    addresses: { 'zh-CN': {}, en: {} },
  });
}

describe('ADR-0122 Studio server site.footerLinks persistence & UI model helpers', () => {
  it('saves, normalizes, preserves across plain footer edits, clears, and validates site.footerLinks', async () => {
    const { server, root } = await startServerOnTypical('adr122-footer-links');
    try {
      await writeProjectV2(root, makeV2Project());
      expect((await api(server, 'POST', '/api/open', { body: { root } })).json()).toMatchObject({
        ok: true,
      });

      // 1. Save ICP + MPS links (with blank secondary locale & icon:'none' normalized cleanly)
      const saveLinks = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'project',
          id: 'project.json',
          patch: {
            site: {
              footerLinks: [
                {
                  label: { 'zh-CN': '  京ICP备2026000001号-1  ', en: '   ' },
                  url: '  https://beian.miit.gov.cn/  ',
                  icon: 'none',
                },
                {
                  label: { 'zh-CN': '京公网安备 11010002000001号' },
                  url: 'https://beian.mps.gov.cn/#/query/webSearch?code=11010002000001',
                  icon: 'police-badge',
                },
              ],
            },
          },
        },
      });
      expect(saveLinks.json()).toMatchObject({ ok: true });

      const diskAfterSave = ProjectV2Schema.parse(
        JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as unknown,
      );
      expect(diskAfterSave.site.footerLinks).toEqual([
        {
          label: { 'zh-CN': '京ICP备2026000001号-1' },
          url: 'https://beian.miit.gov.cn/',
        },
        {
          label: { 'zh-CN': '京公网安备 11010002000001号' },
          url: 'https://beian.mps.gov.cn/#/query/webSearch?code=11010002000001',
          icon: 'police-badge',
        },
      ]);

      // Projected in GET /api/state
      const stateAfter = (await api(server, 'GET', '/api/state')).json() as {
        value: { project: { site: { footerLinks?: unknown[] } } };
      };
      expect(stateAfter.value.project.site.footerLinks).toHaveLength(2);

      // 2. Updating plain site.footer text without footerLinks MUST preserve existing footerLinks
      const savePlainFooter = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'project',
          id: 'project.json',
          patch: {
            site: {
              footer: { 'zh-CN': '© 2026 光影工坊 · 已更新' },
            },
          },
        },
      });
      expect(savePlainFooter.json()).toMatchObject({ ok: true });
      const diskAfterFooterEdit = ProjectV2Schema.parse(
        JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as unknown,
      );
      expect(diskAfterFooterEdit.site.footerLinks).toHaveLength(2);

      // 3. Rejects unsafe URL with schema failure without corrupting saved links
      const badUrlRes = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'project',
          id: 'project.json',
          patch: {
            site: {
              footerLinks: [{ label: { 'zh-CN': 'Evil' }, url: 'javascript:alert(1)' }],
            },
          },
        },
      });
      expect(badUrlRes.json()).toMatchObject({ ok: false, errorKind: 'schema' });
      const diskAfterReject = ProjectV2Schema.parse(
        JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as unknown,
      );
      expect(diskAfterReject.site.footerLinks).toHaveLength(2);

      // 4. Clearing with [] removes the optional footerLinks key cleanly
      const clearRes = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'project',
          id: 'project.json',
          patch: { site: { footerLinks: [] } },
        },
      });
      expect(clearRes.json()).toMatchObject({ ok: true });
      const rawCleared = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as {
        site: Record<string, unknown>;
      };
      expect('footerLinks' in rawCleared.site).toBe(false);
    } finally {
      await stopServer(server, root);
    }
  });

  it('rejects site.footerLinks write on v1 projects with precondition/invalid-state', async () => {
    const { server, root } = await startServerOnTypical('adr122-v1-reject');
    try {
      expect((await api(server, 'POST', '/api/open', { body: { root } })).json()).toMatchObject({
        ok: true,
      });
      const res = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'project',
          id: 'project.json',
          patch: {
            site: {
              footerLinks: [{ label: { 'zh-CN': 'ICP' }, url: 'https://beian.miit.gov.cn/' }],
            },
          },
        },
      });
      expect(res.json()).toMatchObject({
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'invalid-state' },
      });
    } finally {
      await stopServer(server, root);
    }
  });

  it('validates and normalizes drafts accurately in SiteFooterLinksEditor helpers', () => {
    const a = [
      {
        label: { 'zh-CN': ' 京ICP备2026号 ', en: '  ' },
        url: ' https://beian.miit.gov.cn/ ',
        icon: 'none' as const,
      },
    ];
    const b = [{ label: { 'zh-CN': '京ICP备2026号' }, url: 'https://beian.miit.gov.cn/' }];
    expect(sameFooterLinks(a, b)).toBe(true);
    expect(cleanFooterLinksForSave(a)).toEqual(b);

    const invalid = validateFooterLinks([
      { label: { 'zh-CN': '   ' }, url: 'javascript:alert(1)' },
    ]);
    expect(invalid.hasError).toBe(true);
    expect(invalid.rowErrors[0]).toEqual({
      labelMissing: true,
      labelTooLong: false,
      urlInvalid: true,
    });
  });
});
