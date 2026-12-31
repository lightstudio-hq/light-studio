/**
 * 全局快捷跳转命令面板（`Cmd/Ctrl+K`）：
 * - 检索全部工作台入口、页面、作品与合集；
 * - 支持方向键选择、回车跳转、Esc 关闭与四语界标；
 * - 跳转复用 hash 路由，自动触发 `BEFORE_ROUTE_CHANGE` 守卫。
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';
import {
  CloseIcon,
  CollectionIcon,
  ESCAPE_LAYER_PRIORITY,
  FileTextIcon,
  InboxIcon,
  NavIcon,
  PhotoIcon,
  SearchIcon,
  Tooltip,
  useEscapeLayer,
  useScrollEdgeFade,
  type NavIconName,
} from '@psb/ui-kit';

import { pickText, useUiLanguage } from '../app/messages.js';
import type { CollectionSummaryView, PageSummaryView, WorkSummaryView } from '../data/types.js';
import { useDialogFocus } from '../hooks/use-dialog-focus.js';
import {
  buildCommandPaletteItems,
  filterCommandPaletteItems,
  PALETTE_COPY,
  stepCommandPaletteIndex,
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
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const pointerDownInsideRef = useRef(false);
  const listboxId = useId();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [prevOpen, setPrevOpen] = useState(props.open);
  if (prevOpen !== props.open) {
    setPrevOpen(props.open);
    setQuery('');
    setActiveIndex(0);
  }
  useDialogFocus(dialogRef, props.open);

  const { onClose } = props;
  const handleClose = useCallback((): void => {
    setQuery('');
    setActiveIndex(0);
    onClose();
  }, [onClose]);

  useEscapeLayer(props.open, ESCAPE_LAYER_PRIORITY.modal, () => {
    handleClose();
    return true;
  });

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
  useScrollEdgeFade<HTMLUListElement>({
    axis: 'y',
    ref: listRef,
    disabled: !props.open || filtered.length === 0,
    layoutKey: `${filtered.length}:${lang}:${props.open ? '1' : '0'}`,
  });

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

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => stepCommandPaletteIndex(prev, 1, filtered.length));
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => stepCommandPaletteIndex(prev, -1, filtered.length));
      }
      return;
    }
    if (event.key === 'Enter') {
      if (event.target !== inputRef.current) {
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
        const startedInside = pointerDownInsideRef.current;
        pointerDownInsideRef.current = false;
        if (!startedInside && event.target === event.currentTarget) {
          handleClose();
        }
      }}
      onKeyDown={handleKeyDown}
      onPointerDown={(event) => {
        pointerDownInsideRef.current = event.target !== event.currentTarget;
      }}
      role="dialog"
    >
      <div className="psb-cmdk-panel" ref={dialogRef}>
        <div className="psb-cmdk-head">
          <SearchIcon className="psb-cmdk-search-icon" size={16} />
          <div className="psb-cmdk-input-wrap">
            <input
              aria-activedescendant={
                filtered.length > 0 ? `${listboxId}-opt-${String(effectiveIndex)}` : undefined
              }
              aria-autocomplete="list"
              aria-controls={filtered.length > 0 ? listboxId : undefined}
              aria-expanded={filtered.length > 0}
              aria-label={copy.placeholder}
              className="psb-cmdk-input"
              data-psb="command-palette-input"
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              placeholder={copy.placeholder}
              ref={inputRef}
              role="combobox"
              type="search"
              value={query}
            />
            {query.length > 0 ? (
              <button
                aria-label={copy.clearBtn}
                className="psb-cmdk-clear"
                data-psb="command-palette-clear"
                onClick={() => {
                  setQuery('');
                  setActiveIndex(0);
                  inputRef.current?.focus();
                }}
                type="button"
              >
                <CloseIcon size={14} />
              </button>
            ) : null}
          </div>
          <Tooltip content={copy.closeBtn}>
            <button
              aria-label={copy.closeBtn}
              className="psb-dialog-close psb-cmdk-close"
              data-psb="command-palette-close"
              onClick={handleClose}
              type="button"
            >
              <CloseIcon size={16} />
            </button>
          </Tooltip>
        </div>
        {filtered.length === 0 ? (
          <div className="psb-cmdk-empty" data-psb="command-palette-empty">
            {copy.empty}
          </div>
        ) : (
          <ul
            aria-label={copy.title}
            className="psb-cmdk-list psb-scroll-fade-y"
            data-psb="command-palette-list"
            id={listboxId}
            ref={listRef}
            role="listbox"
          >
            {filtered.map((item, idx) => (
              <li
                aria-selected={idx === effectiveIndex}
                className="psb-cmdk-item-btn"
                data-active={idx === effectiveIndex ? 'true' : 'false'}
                data-psb={`cmdk-item-${item.id}`}
                id={`${listboxId}-opt-${String(idx)}`}
                key={item.id}
                onClick={() => choose(item)}
                onMouseDown={(event) => event.preventDefault()}
                role="option"
              >
                <span className="psb-cmdk-item-main">
                  {renderPaletteItemIcon(item)}
                  <span>{item.label}</span>
                </span>
                <span className="psb-cmdk-kind">{copy.kindLabels[item.kind]}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
