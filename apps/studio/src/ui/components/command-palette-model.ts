/**
 * 全局快捷跳转命令面板纯模型与四语文案（拆分自组件文件以保持热更新规范）。
 */
import { pickText, type Locale } from '../app/messages.js';
import { pageEditorHash, routeToHash, workEditorHash } from '../app/router.js';
import type { CollectionSummaryView, PageSummaryView, WorkSummaryView } from '../data/types.js';

export interface CommandPaletteItem {
  readonly id: string;
  readonly label: string;
  readonly kind: 'route' | 'page' | 'work' | 'collection';
  readonly hash: string;
}

export interface PaletteCopy {
  readonly title: string;
  readonly placeholder: string;
  readonly closeBtn: string;
  readonly empty: string;
  readonly kindLabels: Readonly<Record<CommandPaletteItem['kind'], string>>;
  readonly routes: Readonly<{
    readonly project: string;
    readonly pages: string;
    readonly media: string;
    readonly collections: string;
    readonly templates: string;
    readonly import: string;
    readonly preview: string;
    readonly ai: string;
    readonly proposals: string;
    readonly prototypes: string;
    readonly settings: string;
  }>;
}

export const PALETTE_COPY: Readonly<Record<Locale, PaletteCopy>> = {
  'zh-CN': {
    title: '快捷跳转',
    placeholder: '搜索入口、页面、作品或合集…',
    closeBtn: '关闭',
    empty: '无匹配结果',
    kindLabels: {
      route: '入口',
      page: '页面',
      work: '作品',
      collection: '合集',
    },
    routes: {
      project: '项目总览',
      pages: '页面与板块',
      media: '照片与作品',
      collections: '合集树',
      templates: '模板库',
      import: '导入照片',
      preview: '预览与发布',
      ai: 'AI 助手',
      proposals: '提案箱',
      prototypes: '原型工坊',
      settings: '设置',
    },
  },
  'zh-TW': {
    title: '快速跳轉',
    placeholder: '搜尋入口、頁面、作品或合集…',
    closeBtn: '關閉',
    empty: '無相符結果',
    kindLabels: {
      route: '入口',
      page: '頁面',
      work: '作品',
      collection: '合集',
    },
    routes: {
      project: '專案總覽',
      pages: '頁面與板塊',
      media: '照片與作品',
      collections: '合集樹',
      templates: '範本庫',
      import: '匯入照片',
      preview: '預覽與發佈',
      ai: 'AI 助手',
      proposals: '提案箱',
      prototypes: '原型工坊',
      settings: '設定',
    },
  },
  en: {
    title: 'Quick Jump',
    placeholder: 'Search views, pages, works, or collections…',
    closeBtn: 'Close',
    empty: 'No matching items',
    kindLabels: {
      route: 'View',
      page: 'Page',
      work: 'Work',
      collection: 'Collection',
    },
    routes: {
      project: 'Overview',
      pages: 'Pages & Layout',
      media: 'Photos & Works',
      collections: 'Collections',
      templates: 'Templates',
      import: 'Import Photos',
      preview: 'Preview & Publish',
      ai: 'AI Hub',
      proposals: 'Inbox',
      prototypes: 'Prototype Lab',
      settings: 'Settings',
    },
  },
  ja: {
    title: 'クイック移動',
    placeholder: '画面・ページ・作品・コレクションを検索…',
    closeBtn: '閉じる',
    empty: '一致する項目はありません',
    kindLabels: {
      route: '画面',
      page: 'ページ',
      work: '作品',
      collection: 'コレクション',
    },
    routes: {
      project: '概要',
      pages: 'ページとブロック',
      media: '写真と作品',
      collections: 'コレクション',
      templates: 'テンプレート',
      import: '写真取り込み',
      preview: 'プレビューと公開',
      ai: 'AI アシスタント',
      proposals: '提案箱',
      prototypes: 'プロトタイプ工房',
      settings: '設定',
    },
  },
};

export function buildCommandPaletteItems(input: {
  readonly locale: Locale;
  readonly pages: readonly PageSummaryView[];
  readonly works: readonly WorkSummaryView[];
  readonly collections: readonly CollectionSummaryView[];
  readonly includeProposals?: boolean;
}): CommandPaletteItem[] {
  const copy = pickText(PALETTE_COPY, input.locale);
  const items: CommandPaletteItem[] = [
    {
      id: 'route:project',
      label: copy.routes.project,
      kind: 'route',
      hash: routeToHash('project'),
    },
    { id: 'route:pages', label: copy.routes.pages, kind: 'route', hash: routeToHash('pages') },
    { id: 'route:media', label: copy.routes.media, kind: 'route', hash: routeToHash('media') },
    {
      id: 'route:collections',
      label: copy.routes.collections,
      kind: 'route',
      hash: routeToHash('collections'),
    },
    {
      id: 'route:templates',
      label: copy.routes.templates,
      kind: 'route',
      hash: routeToHash('templates'),
    },
    { id: 'route:import', label: copy.routes.import, kind: 'route', hash: routeToHash('import') },
    {
      id: 'route:preview',
      label: copy.routes.preview,
      kind: 'route',
      hash: routeToHash('preview'),
    },
    { id: 'route:ai', label: copy.routes.ai, kind: 'route', hash: routeToHash('ai') },
    ...(input.includeProposals === true
      ? [
          {
            id: 'action:proposals',
            label: copy.routes.proposals,
            kind: 'route' as const,
            hash: '',
          },
        ]
      : []),
    {
      id: 'route:prototypes',
      label: copy.routes.prototypes,
      kind: 'route',
      hash: routeToHash('prototypes'),
    },
    {
      id: 'route:settings',
      label: copy.routes.settings,
      kind: 'route',
      hash: routeToHash('settings'),
    },
  ];
  for (const page of input.pages) {
    items.push({
      id: `page:${page.id}`,
      label: page.title.trim().length > 0 ? page.title : page.id,
      kind: 'page',
      hash: pageEditorHash(page.id),
    });
  }
  for (const work of input.works) {
    items.push({
      id: `work:${work.id}`,
      label: work.title.trim().length > 0 ? work.title : work.id,
      kind: 'work',
      hash: workEditorHash(work.id),
    });
  }
  for (const col of input.collections) {
    items.push({
      id: `collection:${col.id}`,
      label: col.name.trim().length > 0 ? col.name : col.id,
      kind: 'collection',
      hash: routeToHash('collections'),
    });
  }
  return items;
}

export function filterCommandPaletteItems(
  items: readonly CommandPaletteItem[],
  query: string,
): CommandPaletteItem[] {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) {
    return items.slice(0, 40);
  }
  return items
    .filter(
      (item) =>
        item.label.toLowerCase().includes(normalized) || item.id.toLowerCase().includes(normalized),
    )
    .slice(0, 40);
}
