/**
 * 全局快捷跳转命令面板（`Cmd/Ctrl+K`）：
 * - 检索全部工作台入口、页面、作品与合集；
 * - 支持方向键选择、回车跳转、Esc 关闭与四语界标；
 * - 跳转复用 hash 路由，自动触发 `BEFORE_ROUTE_CHANGE` 守卫。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';

import { pickText, useUiLanguage, type Locale } from '../app/messages.js';
import { pageEditorHash, routeToHash, workEditorHash } from '../app/router.js';
import type { CollectionSummaryView, PageSummaryView, WorkSummaryView } from '../data/types.js';

export interface CommandPaletteItem {
  readonly id: string;
  readonly label: string;
  readonly kind: 'route' | 'page' | 'work' | 'collection';
  readonly hash: string;
}

interface PaletteCopy {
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
    readonly prototypes: string;
    readonly settings: string;
  }>;
}

const PALETTE_COPY: Readonly<Record<Locale, PaletteCopy>> = {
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

export interface CommandPaletteProps {
  readonly open: boolean;
  readonly pages: readonly PageSummaryView[];
  readonly works: readonly WorkSummaryView[];
  readonly collections: readonly CollectionSummaryView[];
  readonly onClose: () => void;
  readonly onNavigate: (hash: string) => void;
}

export function CommandPalette(props: CommandPaletteProps): ReactElement | null {
  const lang = useUiLanguage();
  const copy = pickText(PALETTE_COPY, lang);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const allItems = useMemo(
    () =>
      buildCommandPaletteItems({
        locale: lang,
        pages: props.pages,
        works: props.works,
        collections: props.collections,
      }),
    [lang, props.collections, props.pages, props.works],
  );
  const filtered = useMemo(() => filterCommandPaletteItems(allItems, query), [allItems, query]);

  useEffect(() => {
    if (!props.open) {
      return;
    }
    inputRef.current?.focus();
  }, [props.open]);

  const effectiveIndex = filtered.length === 0 ? 0 : Math.min(activeIndex, filtered.length - 1);

  if (!props.open) {
    return null;
  }

  const choose = (item: CommandPaletteItem): void => {
    setQuery('');
    setActiveIndex(0);
    props.onClose();
    props.onNavigate(item.hash);
  };

  const handleClose = (): void => {
    setQuery('');
    setActiveIndex(0);
    props.onClose();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      handleClose();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filtered.length);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      }
      return;
    }
    if (event.key === 'Enter') {
      const activeItem = filtered[effectiveIndex];
      if (activeItem !== undefined) {
        event.preventDefault();
        choose(activeItem);
      }
    }
  };

  return (
    <div
      aria-label={copy.title}
      aria-modal="true"
      className="psb-cmdk-backdrop"
      data-psb="command-palette"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          handleClose();
        }
      }}
      onKeyDown={handleKeyDown}
      role="dialog"
    >
      <div className="psb-cmdk-panel">
        <div className="psb-cmdk-head">
          <input
            aria-label={copy.placeholder}
            className="psb-cmdk-input"
            data-psb="command-palette-input"
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder={copy.placeholder}
            ref={inputRef}
            type="search"
            value={query}
          />
          <button
            className="btn btn-sm"
            data-psb="command-palette-close"
            onClick={handleClose}
            type="button"
          >
            {copy.closeBtn}
          </button>
        </div>
        {filtered.length === 0 ? (
          <div className="psb-cmdk-empty" data-psb="command-palette-empty">
            {copy.empty}
          </div>
        ) : (
          <ul className="psb-cmdk-list" data-psb="command-palette-list" role="listbox">
            {filtered.map((item, idx) => (
              <li key={item.id} role="option" aria-selected={idx === effectiveIndex}>
                <button
                  className="psb-cmdk-item-btn"
                  data-active={idx === effectiveIndex ? 'true' : 'false'}
                  data-psb={`cmdk-item-${item.id}`}
                  onClick={() => choose(item)}
                  type="button"
                >
                  <span>{item.label}</span>
                  <span className="psb-cmdk-kind">{copy.kindLabels[item.kind]}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
