/**
 * U-：hash 路由的解析与序列化（7 主入口 + 作品/页面详情 + 宿主页签/白板视图 + 旧地址兼容）。
 */
import { describe, expect, it } from 'vitest';

import {
  ROUTE_ORDER,
  mediaRouteHash,
  pageEditorHash,
  pagesBoardHash,
  parseHash,
  parseHashRoute,
  routeToHash,
  templateLibraryHash,
  workEditorHash,
} from '../../../../apps/studio/src/ui/app/router.js';

describe('parseHash', () => {
  it('空 hash 与根 hash 回默认入口 project', () => {
    expect(parseHash('')).toBe('project');
    expect(parseHash('#/')).toBe('project');
  });

  it('十个主入口都能解析，且顺序符合工作台导航定义', () => {
    expect(ROUTE_ORDER).toEqual([
      'project',
      'pages',
      'templates',
      'ai',
      'prototypes',
      'media',
      'collections',
      'import',
      'preview',
      'settings',
    ]);
    expect(parseHash('#/prototypes')).toBe('prototypes');
    expect(parseHashRoute('#/prototypes')).toEqual({
      page: 'prototypes',
      workId: null,
      pageId: null,
    });
    expect(parseHash('#/templates')).toBe('templates');
    expect(parseHashRoute('#/templates')).toEqual({
      page: 'templates',
      workId: null,
      pageId: null,
      templateTab: 'blocks',
    });
    expect(parseHashRoute('#/templates?tab=sites')).toEqual({
      page: 'templates',
      workId: null,
      pageId: null,
      templateTab: 'sites',
    });
    expect(parseHashRoute('#/templates?tab=pages')).toEqual({
      page: 'templates',
      workId: null,
      pageId: null,
      templateTab: 'pages',
    });
    expect(parseHashRoute('#/templates?tab=custom')).toEqual({
      page: 'templates',
      workId: null,
      pageId: null,
      templateTab: 'custom',
    });
    expect(parseHashRoute('#/templates?tab=unknown')).toEqual({
      page: 'templates',
      workId: null,
      pageId: null,
      templateTab: 'blocks',
    });
    expect(parseHash('#/ai')).toBe('ai');
    expect(parseHashRoute('#/ai')).toEqual({ page: 'ai', workId: null, pageId: null });
    for (const route of ROUTE_ORDER) {
      expect(parseHash(routeToHash(route))).toBe(route);
    }
  });

  it('未知段回 project；旧 works / library / navigation 收拢到新主入口', () => {
    expect(parseHash('#/nope')).toBe('project');
    expect(parseHash('#/works')).toBe('media');
    expect(parseHash('#/works/extra')).toBe('media');
    expect(parseHash('#/library')).toBe('media');
    expect(parseHash('#/navigation')).toBe('pages');
  });

  it('带查询串时取路径段', () => {
    expect(parseHash('#/preview?device=tablet')).toBe('preview');
  });
});

describe('parseHashRoute', () => {
  it('单段入口与默认子视图解析准确', () => {
    expect(parseHashRoute('#/media')).toEqual({
      page: 'media',
      workId: null,
      pageId: null,
      mediaTab: 'all',
    });
    expect(parseHashRoute('#/media?tab=library')).toEqual({
      page: 'media',
      workId: null,
      pageId: null,
      mediaTab: 'library',
    });
    expect(parseHashRoute('#/media?tab=works')).toEqual({
      page: 'media',
      workId: null,
      pageId: null,
      mediaTab: 'works',
    });
    expect(parseHashRoute('#/settings')).toEqual({ page: 'settings', workId: null, pageId: null });
    expect(parseHashRoute('#/pages')).toEqual({
      page: 'pages',
      workId: null,
      pageId: null,
      pageView: 'edit',
    });
    expect(parseHashRoute('#/pages?view=board')).toEqual({
      page: 'pages',
      workId: null,
      pageId: null,
      pageView: 'board',
    });
  });

  it('向后兼容旧路由：#/works / #/library / #/navigation', () => {
    expect(parseHashRoute('#/works')).toEqual({
      page: 'media',
      workId: null,
      pageId: null,
      mediaTab: 'works',
    });
    expect(parseHashRoute('#/library')).toEqual({
      page: 'media',
      workId: null,
      pageId: null,
      mediaTab: 'library',
    });
    expect(parseHashRoute('#/navigation')).toEqual({
      page: 'pages',
      workId: null,
      pageId: null,
      pageView: 'board',
    });
  });

  it('#/works/<id> 解析出作品详情路由（归属 media 主入口）', () => {
    const id = '01JD8Q2W3X4Y5Z6A7B8C9DW001';
    expect(parseHashRoute(`#/works/${id}`)).toEqual({
      page: 'media',
      workId: id,
      pageId: null,
      mediaTab: 'works',
    });
  });

  it('#/pages/<id> 解析出页面编辑路由', () => {
    const id = '01JD8Q2W3X4Y5Z6A7B8C9DP001';
    expect(parseHashRoute(`#/pages/${id}`)).toEqual({
      page: 'pages',
      workId: null,
      pageId: id,
      pageView: 'edit',
    });
  });

  it('带查询串时正确解析详情路由', () => {
    expect(parseHashRoute('#/works/01JD8Q2W3X4Y5Z6A7B8C9DW001?tab=body')).toEqual({
      page: 'media',
      workId: '01JD8Q2W3X4Y5Z6A7B8C9DW001',
      pageId: null,
      mediaTab: 'works',
    });
    expect(parseHashRoute('#/pages/01JD8Q2W3X4Y5Z6A7B8C9DP001?x=1')).toEqual({
      page: 'pages',
      workId: null,
      pageId: '01JD8Q2W3X4Y5Z6A7B8C9DP001',
      pageView: 'edit',
    });
  });

  it('尾斜杠空段折叠回列表；更深路径与未知首段都回 project', () => {
    expect(parseHashRoute('#/works/')).toEqual({
      page: 'media',
      workId: null,
      pageId: null,
      mediaTab: 'works',
    });
    expect(parseHashRoute('#/pages/')).toEqual({
      page: 'pages',
      workId: null,
      pageId: null,
      pageView: 'edit',
    });
    expect(parseHashRoute('#/works/a/b')).toEqual({ page: 'project', workId: null, pageId: null });
    expect(parseHashRoute('#/pages/a/b')).toEqual({ page: 'project', workId: null, pageId: null });
    expect(parseHashRoute('#/nope/x')).toEqual({ page: 'project', workId: null, pageId: null });
  });
});

describe('hash 构造助手', () => {
  it('生成 #/works/<id> 与 #/pages/<id> 并与 parseHashRoute 互逆', () => {
    const workId = '01JD8Q2W3X4Y5Z6A7B8C9DW002';
    const pageId = '01JD8Q2W3X4Y5Z6A7B8C9DP002';
    expect(workEditorHash(workId)).toBe(`#/works/${workId}`);
    expect(parseHashRoute(workEditorHash(workId)).workId).toBe(workId);
    expect(pageEditorHash(pageId)).toBe(`#/pages/${pageId}`);
    expect(parseHashRoute(pageEditorHash(pageId)).pageId).toBe(pageId);
  });

  it('mediaRouteHash 与 pagesBoardHash 互逆', () => {
    expect(mediaRouteHash()).toBe('#/media');
    expect(mediaRouteHash('works')).toBe('#/media?tab=works');
    expect(mediaRouteHash('library')).toBe('#/media?tab=library');
    expect(parseHashRoute(mediaRouteHash('library')).mediaTab).toBe('library');
    expect(pagesBoardHash()).toBe('#/pages?view=board');
    expect(parseHashRoute(pagesBoardHash()).pageView).toBe('board');
    expect(templateLibraryHash()).toBe('#/templates');
    expect(templateLibraryHash('sites')).toBe('#/templates?tab=sites');
    expect(parseHashRoute(templateLibraryHash('pages')).templateTab).toBe('pages');
  });
});

describe('routeToHash', () => {
  it('生成 #/ 前缀的链接地址并支持旧别名', () => {
    expect(routeToHash('media')).toBe('#/media');
    expect(routeToHash('works')).toBe('#/works');
    expect(routeToHash('settings')).toBe('#/settings');
  });

  it('主入口与 parseHash 互逆', () => {
    for (const route of ROUTE_ORDER) {
      expect(parseHash(routeToHash(route))).toBe(route);
    }
  });
});
