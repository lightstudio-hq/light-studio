import { blockCatalogKey } from './block-editor-model.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { InlineAlert, Select } from '@psb/ui-kit';
import type { StudioClient } from '../../data/client.js';
import type { AppDiagnostic, BlockPreviewTone } from '../../data/types.js';
import { pickText, useUiLanguage, type Locale } from '../../app/messages.js';
import { diagnosticMessage } from '../../data/mapping.js';
import {
  DevicePreviewModal,
  type DevicePreviewAction,
  type DevicePreviewTarget,
} from '../template-library/DevicePreviewModal.js';
import { resolveBlockItemKey } from '../template-library/template-filters.js';
import { getTemplateLibraryCopy } from '../template-library/template-library-messages.js';
import {
  loadTemplatePrefs,
  recordRecentId,
  saveTemplatePrefs,
  toggleFavoriteId,
  type TemplateLibraryPrefs,
} from '../template-library/template-prefs.js';
import type { BlockManifestView } from './block-editor-model.js';
import { blockText, localizedName } from './block-editor-messages.js';
import { boardText, formatBoardMsg } from './board-messages.js';
import { BlockThumbImage } from './BlockThumbImage.js';

type OriginFilter = 'all' | 'swiss-editorial' | 'soft-minimal' | 'legacy-official' | 'project';

interface LibraryLocaleCopy {
  readonly searchAria: string;
  readonly searchPlaceholder: string;
  readonly familyFilterAria: string;
  readonly preview: string;
}

const LIBRARY_TEXT: Readonly<Record<Locale, LibraryLocaleCopy>> = {
  'zh-CN': {
    searchAria: '搜索板块',
    searchPlaceholder: '按名称或分类搜索…',
    familyFilterAria: '风格来源筛选',
    preview: '预览',
  },
  'zh-TW': {
    searchAria: '搜尋板塊',
    searchPlaceholder: '依名稱或分類搜尋…',
    familyFilterAria: '風格來源篩選',
    preview: '預覽',
  },
  en: {
    searchAria: 'Search blocks',
    searchPlaceholder: 'Search blocks…',
    familyFilterAria: 'Style family filter',
    preview: 'Preview',
  },
  ja: {
    searchAria: 'ブロックを検索',
    searchPlaceholder: '名前やカテゴリーで検索…',
    familyFilterAria: 'スタイルファミリーで絞り込み',
    preview: 'プレビュー',
  },
};

const LIBRARY_BATCH_SIZE = 24;
const SEARCH_DEBOUNCE_MS = 160;

function blockOriginGroup(block: BlockManifestView): Exclude<OriginFilter, 'all'> {
  if (block.origin === 'project') {
    return 'project';
  }
  const familyId = block.family?.id ?? block.manifest.styleFamilyId;
  if (familyId === 'swiss-editorial') {
    return 'swiss-editorial';
  }
  if (familyId === 'soft-minimal') {
    return 'soft-minimal';
  }
  return 'legacy-official';
}

function renderBlockSchematicSvg(block: BlockManifestView): ReactElement {
  const cat = (block.manifest.category ?? '').toLowerCase();
  const id = block.blockId.toLowerCase();
  const accent = 'var(--psb-accent)';
  const ink = 'var(--psb-text)';
  const muted = 'var(--psb-line-strong, var(--psb-line))';
  const fillSoft = 'var(--psb-surface-raised)';

  if (
    cat.includes('hero') ||
    id.includes('hero') ||
    id.includes('opening') ||
    id.includes('cover')
  ) {
    return (
      <svg aria-hidden="true" viewBox="0 0 120 56" fill="none" className="psb-block-schematic">
        <rect x="4" y="4" width="112" height="48" rx="3" fill={fillSoft} stroke={muted} />
        <rect x="14" y="16" width="52" height="7" rx="1.5" fill={ink} />
        <rect x="14" y="27" width="38" height="3.5" rx="1" fill={muted} />
        <rect x="14" y="36" width="22" height="6" rx="2" fill={accent} />
        <rect x="74" y="12" width="34" height="32" rx="2" stroke={muted} strokeWidth="1.2" />
      </svg>
    );
  }
  if (
    cat.includes('gallery') ||
    cat.includes('grid') ||
    id.includes('grid') ||
    id.includes('strip')
  ) {
    return (
      <svg aria-hidden="true" viewBox="0 0 120 56" fill="none" className="psb-block-schematic">
        <rect x="6" y="8" width="32" height="38" rx="2" fill={fillSoft} stroke={muted} />
        <rect x="44" y="8" width="32" height="38" rx="2" fill={fillSoft} stroke={muted} />
        <rect x="82" y="8" width="32" height="38" rx="2" fill={fillSoft} stroke={accent} />
        <rect x="6" y="49" width="24" height="2.5" rx="1" fill={muted} />
        <rect x="44" y="49" width="24" height="2.5" rx="1" fill={muted} />
      </svg>
    );
  }
  if (
    cat.includes('contact') ||
    cat.includes('footer') ||
    id.includes('contact') ||
    id.includes('links')
  ) {
    return (
      <svg aria-hidden="true" viewBox="0 0 120 56" fill="none" className="psb-block-schematic">
        <rect x="8" y="12" width="44" height="5" rx="1" fill={ink} />
        <rect x="8" y="22" width="60" height="3" rx="1" fill={muted} />
        <rect x="8" y="32" width="28" height="10" rx="2" fill={accent} />
        <rect x="42" y="32" width="28" height="10" rx="2" stroke={muted} />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 120 56" fill="none" className="psb-block-schematic">
      <rect x="8" y="10" width="36" height="5" rx="1" fill={accent} />
      <rect x="8" y="20" width="104" height="10" rx="2" fill={fillSoft} stroke={muted} />
      <rect x="8" y="35" width="76" height="3" rx="1" fill={muted} />
      <rect x="8" y="42" width="52" height="3" rx="1" fill={muted} />
    </svg>
  );
}

export function BlockLibrary(props: {
  readonly blocks: readonly BlockManifestView[];
  readonly locale: string;
  readonly disabled?: boolean;
  readonly selectedBlockTitle?: string | null;
  readonly projectBlockDiagnostics?: readonly AppDiagnostic[];
  readonly client?: StudioClient;
  readonly tone?: BlockPreviewTone;
  readonly onInsert: (block: BlockManifestView, variantId?: string) => void;
  readonly onReplace?: (block: BlockManifestView, variantId: string) => void;
}): ReactElement {
  const lang = useUiLanguage();
  const text = blockText(lang);
  const bt = boardText(lang);
  const lt = pickText(LIBRARY_TEXT, lang);
  const tlCopy = getTemplateLibraryCopy(lang);
  const disabled = props.disabled === true;

  const [category, setCategory] = useState('');
  const [rawQuery, setRawQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [originFilter, setOriginFilter] = useState<OriginFilter>('all');
  const [visibleCount, setVisibleCount] = useState(LIBRARY_BATCH_SIZE);
  const [previewTarget, setPreviewTarget] = useState<DevicePreviewTarget | null>(null);
  const [prefs, setPrefs] = useState<TemplateLibraryPrefs>(() => loadTemplatePrefs());

  const handleToggleFavorite = useCallback((itemKey: string): void => {
    setPrefs((prev) => {
      const next = toggleFavoriteId(prev, itemKey);
      saveTemplatePrefs(next);
      return next;
    });
  }, []);

  const handleRecordRecent = useCallback((itemKey: string): void => {
    setPrefs((prev) => {
      const next = recordRecentId(prev, itemKey);
      saveTemplatePrefs(next);
      return next;
    });
  }, []);

  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // 160ms 搜索防抖，防止 587+ 套板块输入时每键重排卡顿（始终通过定时器回调更新）
  useEffect(() => {
    const trimmed = rawQuery.trim().toLowerCase();
    const timer = window.setTimeout(
      () => setDebouncedQuery(trimmed),
      trimmed === '' ? 0 : SEARCH_DEBOUNCE_MS,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [rawQuery]);

  const categories = useMemo(
    () =>
      [
        ...new Set(
          props.blocks.flatMap((block) =>
            block.manifest.category === undefined ? [] : [block.manifest.category],
          ),
        ),
      ].sort(),
    [props.blocks],
  );

  const availableGroups = useMemo(
    () => new Set(props.blocks.map(blockOriginGroup)),
    [props.blocks],
  );

  const effectiveCategory = category !== '' && categories.includes(category) ? category : '';
  const effectiveOriginFilter: OriginFilter =
    originFilter === 'all' || availableGroups.has(originFilter) ? originFilter : 'all';

  const matchedBlocks = useMemo(() => {
    return props.blocks.filter((block) => {
      if (effectiveCategory !== '' && block.manifest.category !== effectiveCategory) {
        return false;
      }
      if (effectiveOriginFilter !== 'all' && blockOriginGroup(block) !== effectiveOriginFilter) {
        return false;
      }
      if (debouncedQuery === '') {
        return true;
      }
      const name = localizedName(block.manifest.name, lang).toLowerCase();
      const cat = (block.manifest.category ?? '').toLowerCase();
      return (
        name.includes(debouncedQuery) ||
        cat.includes(debouncedQuery) ||
        block.blockId.toLowerCase().includes(debouncedQuery)
      );
    });
  }, [props.blocks, lang, effectiveCategory, effectiveOriginFilter, debouncedQuery]);

  const visibleBlocks = useMemo(
    () => matchedBlocks.slice(0, visibleCount),
    [matchedBlocks, visibleCount],
  );
  const remainingCount = Math.max(0, matchedBlocks.length - visibleBlocks.length);

  // 视口懒加载哨兵：滚到底部自动再渲染下一批 24 套
  useEffect(() => {
    if (remainingCount === 0 || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const el = sentinelRef.current;
    if (el === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((cur) => cur + LIBRARY_BATCH_SIZE);
        }
      },
      { rootMargin: '120px' },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [remainingCount, visibleBlocks.length]);

  const projectBlockDiagnostics = props.projectBlockDiagnostics ?? [];
  const groupLabels: Record<OriginFilter, string> = {
    all: bt.familyFilterAll,
    'swiss-editorial': bt.familyFilterSwiss,
    'soft-minimal': bt.familyFilterSoft,
    'legacy-official': bt.familyFilterLegacy,
    project: bt.familyFilterCustom,
  };

  const filterButtons: OriginFilter[] = (
    ['all', 'swiss-editorial', 'soft-minimal', 'legacy-official', 'project'] as const
  ).filter((key) => key === 'all' || availableGroups.has(key));

  const openPreview = (block: BlockManifestView): void => {
    const group = blockOriginGroup(block);
    setPreviewTarget({
      kind: 'block',
      block,
      initialVariantId: block.manifest.variants[0]?.id ?? 'default',
      itemKey: resolveBlockItemKey(block),
      title: localizedName(block.manifest.name, lang),
      subtitle: groupLabels[group],
    });
  };

  const previewActions: readonly DevicePreviewAction[] = (() => {
    if (previewTarget === null || previewTarget.kind !== 'block') return [];
    const actions: DevicePreviewAction[] = [];
    if (
      props.onReplace !== undefined &&
      props.selectedBlockTitle !== undefined &&
      props.selectedBlockTitle !== null
    ) {
      actions.push({
        id: 'replace',
        label: bt.replaceCurrentBlock,
        dataPsb: 'block-preview-replace',
        disabled,
        onClick: (ctx) => {
          const chosenVar =
            ctx.variantId ?? previewTarget.block.manifest.variants[0]?.id ?? 'default';
          props.onReplace?.(previewTarget.block, chosenVar);
          handleRecordRecent(previewTarget.itemKey);
          setPreviewTarget(null);
        },
      });
    }
    actions.push({
      id: 'insert',
      label: bt.insertIntoPage,
      primary: true,
      dataPsb: 'block-preview-insert',
      disabled,
      onClick: (ctx) => {
        const chosenVar =
          ctx.variantId ?? previewTarget.block.manifest.variants[0]?.id ?? 'default';
        props.onInsert(previewTarget.block, chosenVar);
        handleRecordRecent(previewTarget.itemKey);
        setPreviewTarget(null);
      },
    });
    return actions;
  })();

  return (
    <section aria-label={text.library} className="psb-block-library" data-psb="block-library">
      <div className="psb-block-library-head">
        <h2>{text.library}</h2>
        {matchedBlocks.length > 0 ? (
          <span className="psb-block-library-count">
            {formatBoardMsg(bt.blockMatchCount, { count: matchedBlocks.length })}
          </span>
        ) : null}
      </div>

      {projectBlockDiagnostics.length === 0 ? null : (
        <div className="psb-project-block-errors" data-testid="project-block-errors">
          <InlineAlert title={text.projectBlockErrorsTitle} tone="warning">
            <ul>
              {projectBlockDiagnostics.map((item, index) => (
                <li key={index}>{diagnosticMessage(item)}</li>
              ))}
            </ul>
          </InlineAlert>
        </div>
      )}

      {props.blocks.length === 0 ? null : (
        <div className="psb-block-library-filters">
          <input
            aria-label={lt.searchAria}
            className="psb-input psb-block-library-search"
            onChange={(event) => {
              setRawQuery(event.target.value);
              setVisibleCount(LIBRARY_BATCH_SIZE);
            }}
            placeholder={lt.searchPlaceholder}
            type="search"
            value={rawQuery}
          />
          {filterButtons.length > 2 ? (
            <div
              className="psb-block-library-origins"
              role="group"
              aria-label={lt.familyFilterAria}
            >
              {filterButtons.map((group) => (
                <button
                  aria-pressed={effectiveOriginFilter === group}
                  className="psb-button psb-button--subtle psb-button--sm"
                  key={group}
                  onClick={() => {
                    setOriginFilter(group);
                    setVisibleCount(LIBRARY_BATCH_SIZE);
                  }}
                  type="button"
                >
                  {groupLabels[group]}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}

      {categories.length < 2 ? null : (
        <div className="psb-block-library-cat">
          <span>{text.category}</span>
          <Select
            ariaLabel={text.category}
            onValueChange={(next) => {
              setCategory(next === '__all__' ? '' : next);
              setVisibleCount(LIBRARY_BATCH_SIZE);
            }}
            options={[
              { value: '__all__', label: text.all },
              ...categories.map((entry) => ({ value: entry, label: entry })),
            ]}
            size="sm"
            value={effectiveCategory === '' ? '__all__' : effectiveCategory}
          />
        </div>
      )}

      {matchedBlocks.length === 0 ? (
        <p role="status">{text.emptyLibrary}</p>
      ) : (
        <>
          <ul className="psb-block-library-grid">
            {visibleBlocks.map((block) => {
              const origin = block.origin === 'project' ? 'project' : 'official';
              const group = blockOriginGroup(block);
              const originLabel =
                origin === 'project'
                  ? text.originProject
                  : group === 'swiss-editorial' || group === 'soft-minimal'
                    ? `${text.originOfficial} · ${groupLabels[group]}`
                    : text.originOfficial;
              const name = localizedName(block.manifest.name, lang);
              return (
                <li
                  className="psb-block-library-card"
                  data-origin={origin}
                  key={blockCatalogKey(block)}
                >
                  <button
                    className="psb-block-card-preview-trigger"
                    onClick={() => openPreview(block)}
                    title={bt.previewBlock}
                    type="button"
                  >
                    <BlockThumbImage
                      block={block}
                      client={props.client}
                      fallback={renderBlockSchematicSvg(block)}
                      tone={props.tone ?? 'dark'}
                      variantId={block.manifest.variants[0]?.id}
                    />
                  </button>
                  <div className="psb-block-library-card-meta">
                    <span className="psb-block-library-name" title={name}>
                      {name}
                    </span>
                    <span className="psb-block-origin" data-origin={origin}>
                      {originLabel}
                    </span>
                  </div>
                  <div className="psb-block-library-card-actions">
                    <button
                      aria-label={name}
                      className="psb-button psb-button--secondary psb-button--sm"
                      disabled={disabled}
                      onClick={() => {
                        props.onInsert(block);
                        handleRecordRecent(resolveBlockItemKey(block));
                      }}
                      type="button"
                    >
                      + {text.add}
                    </button>
                    <button
                      className="psb-button psb-button--subtle psb-button--sm"
                      onClick={() => openPreview(block)}
                      type="button"
                    >
                      {lt.preview}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>

          {remainingCount > 0 ? (
            <div className="psb-block-library-more" ref={sentinelRef}>
              <button
                className="psb-button psb-button--secondary psb-button--sm"
                data-psb="block-library-load-more"
                onClick={() => setVisibleCount((cur) => cur + LIBRARY_BATCH_SIZE)}
                type="button"
              >
                {formatBoardMsg(bt.loadMoreBlocks, { count: remainingCount })}
              </button>
            </div>
          ) : null}
        </>
      )}

      <DevicePreviewModal
        open={previewTarget !== null}
        target={previewTarget}
        tone={props.tone ?? 'dark'}
        locale={props.locale}
        isFavorite={
          previewTarget !== null && previewTarget.kind !== 'starter'
            ? prefs.favoriteIds.includes(previewTarget.itemKey)
            : false
        }
        onToggleFavorite={handleToggleFavorite}
        copy={tlCopy}
        onClose={() => setPreviewTarget(null)}
        primaryActions={previewActions}
      />
    </section>
  );
}
