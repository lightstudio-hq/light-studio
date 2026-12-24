/**
 * 全局快捷跳转命令面板（`Cmd/Ctrl+K`）：
 * - 检索全部工作台入口、页面、作品与合集；
 * - 支持方向键选择、回车跳转、Esc 关闭与四语界标；
 * - 跳转复用 hash 路由，自动触发 `BEFORE_ROUTE_CHANGE` 守卫。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';
import {
  CloseIcon,
  CollectionIcon,
  FileTextIcon,
  InboxIcon,
  NavIcon,
  PhotoIcon,
  SearchIcon,
  type NavIconName,
} from '@psb/ui-kit';

import { pickText, useUiLanguage } from '../app/messages.js';
import type { CollectionSummaryView, PageSummaryView, WorkSummaryView } from '../data/types.js';
import {
  buildCommandPaletteItems,
  filterCommandPaletteItems,
  PALETTE_COPY,
  type CommandPaletteItem,
} from './command-palette-model.js';

export interface CommandPaletteProps {
  readonly open: boolean;
  readonly pages: readonly PageSummaryView[];
  readonly works: readonly WorkSummaryView[];
  readonly collections: readonly CollectionSummaryView[];
  readonly onClose: () => void;
  readonly onNavigate: (hash: string) => void;
  readonly onOpenProposals?: () => void;
}

const ROUTE_NAV_ICONS: Readonly<Record<string, NavIconName>> = {
  '#/project': 'project',
  '#/pages': 'pages',
  '#/pages/board': 'navigation',
  '#/templates': 'templates',
  '#/ai': 'ai',
  '#/prototypes': 'prototypes',
  '#/media': 'media',
  '#/collections': 'collections',
  '#/import': 'import',
  '#/preview': 'publish',
  '#/publish': 'publish',
  '#/settings': 'settings',
};

function renderPaletteItemIcon(item: CommandPaletteItem): ReactElement {
  if (item.id === 'action:proposals') {
    return <InboxIcon size={16} />;
  }
  switch (item.kind) {
    case 'page':
      return <FileTextIcon size={16} />;
    case 'work':
      return <PhotoIcon size={16} />;
    case 'collection':
      return <CollectionIcon size={16} />;
    case 'route': {
      const navName = ROUTE_NAV_ICONS[item.hash];
      if (navName !== undefined) {
        return <NavIcon name={navName} size={16} />;
      }
      return <NavIcon name="project" size={16} />;
    }
    default:
      return <InboxIcon size={16} />;
  }
}

export function CommandPalette(props: CommandPaletteProps): ReactElement | null {
  const lang = useUiLanguage();
  const copy = pickText(PALETTE_COPY, lang);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const prevOpenRef = useRef(false);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const includeProposals = props.onOpenProposals !== undefined;
  const allItems = useMemo(
    () =>
      buildCommandPaletteItems({
        locale: lang,
        pages: props.pages,
        works: props.works,
        collections: props.collections,
        includeProposals,
      }),
    [includeProposals, lang, props.collections, props.pages, props.works],
  );
  const filtered = useMemo(() => filterCommandPaletteItems(allItems, query), [allItems, query]);
  const effectiveIndex = filtered.length === 0 ? 0 : Math.min(activeIndex, filtered.length - 1);

  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = props.open;
    if (props.open && !wasOpen) {
      returnFocusRef.current =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setQuery('');
      setActiveIndex(0);
      inputRef.current?.focus();
    } else if (!props.open && wasOpen) {
      setQuery('');
      setActiveIndex(0);
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (target !== null && target.isConnected) {
        target.focus();
      }
    }
  }, [props.open]);

  useEffect(() => {
    if (!props.open) {
      return;
    }
    const listEl = listRef.current;
    if (listEl === null) {
      return;
    }
    const activeBtn = listEl.querySelector<HTMLElement>('[data-active="true"]');
    if (activeBtn !== null && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ block: 'nearest' });
    }
  }, [effectiveIndex, filtered.length, props.open]);

  if (!props.open) {
    return null;
  }

  const choose = (item: CommandPaletteItem): void => {
    setQuery('');
    setActiveIndex(0);
    props.onClose();
    if (item.id === 'action:proposals') {
      props.onOpenProposals?.();
      return;
    }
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
      if (event.nativeEvent.isComposing || event.target !== inputRef.current) {
        return;
      }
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
          <SearchIcon className="psb-cmdk-search-icon" size={16} />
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
            className="btn btn-sm btn-with-icon"
            data-psb="command-palette-close"
            onClick={handleClose}
            type="button"
          >
            <CloseIcon size={14} />
            <span>{copy.closeBtn}</span>
          </button>
        </div>
        {filtered.length === 0 ? (
          <div className="psb-cmdk-empty" data-psb="command-palette-empty">
            {copy.empty}
          </div>
        ) : (
          <ul
            className="psb-cmdk-list"
            data-psb="command-palette-list"
            ref={listRef}
            role="listbox"
          >
            {filtered.map((item, idx) => (
              <li key={item.id} role="option" aria-selected={idx === effectiveIndex}>
                <button
                  className="psb-cmdk-item-btn"
                  data-active={idx === effectiveIndex ? 'true' : 'false'}
                  data-psb={`cmdk-item-${item.id}`}
                  onClick={() => choose(item)}
                  type="button"
                >
                  <span className="psb-cmdk-item-main">
                    {renderPaletteItemIcon(item)}
                    <span>{item.label}</span>
                  </span>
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
