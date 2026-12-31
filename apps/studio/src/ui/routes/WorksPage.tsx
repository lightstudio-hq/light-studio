/**
 * 作品视图（1:1 对齐原型 2 列横向策展条目 + 单行 .sub-toolbar）：
 * - 拆除 PageHeader、SurfaceCard 与旧筛选胶囊；
 * - 顶部单行 `.sub-toolbar`（作品/素材库分段按钮 + 仅 2 个下拉筛选 + 搜索框 + 右侧 `+ 新建组照` 主按钮）；
 * - 2 列 `.works-list` + `.work-card`（左缩略图 + 右标题/副标题/类型计数/被页面引用标记/快捷打开编辑）；
 * - 保留焦点迁移、合集指派、删除保护与只读 `.lock` 保护。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, ReactElement } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckIcon,
  ChevronRightIcon,
  CloseIcon,
  CollectionIcon,
  ESCAPE_LAYER_PRIORITY,
  PhotoIcon,
  PlusIcon,
  SearchIcon,
  Select,
  TrashIcon,
  useEscapeLayer,
  useTablistKeyboard,
} from '@psb/ui-kit';

import { interpolate, messages, pickText, useUiLanguage } from '../app/messages.js';
import type { StudioLang } from '../app/messages.js';
import { neighborIdAfterDelete } from '../app/focus-after-delete.js';
import { mediaRouteHash, workEditorHash } from '../app/router.js';
import { countGraphemes, TITLE_LIMIT } from '../app/title.js';
import type { StudioClient } from '../data/client.js';
import type {
  AssetSummaryView,
  AssetUsageView,
  CollectionSummaryView,
  PageSummaryView,
  WorkSummaryView,
} from '../data/types.js';
import { fileNameOf, pickLocalizedText } from '../features/library/library-filter.js';
import { u3Copy } from '../features/library/u3-copy.js';
import { explainStudioFailure, useReadOnlyLock } from '../features/library/use-readonly-lock.js';
import { useSafeAssetImageUrl } from '../features/library/use-safe-image.js';
import { useRestoreOpenerFocus } from '../hooks/use-dialog-focus.js';
import { focalPointToObjectPosition } from '../features/media/media-adjustments-model.js';
import {
  collectPageReferencedWorks,
  readLocalizedMap,
} from '../features/media/media-unified-model.js';

export type WorksViewMode = 'gallery' | 'table';
export type WorksKindFilter = 'all' | 'single' | 'series';
export type WorksUsageFilter = 'all' | 'used' | 'unused';

interface WorksExtraText {
  readonly worksTab: string;
  readonly libraryTab: string;
  readonly usageFilterLabel: string;
  readonly usageAll: string;
  readonly usageUsed: string;
  readonly usageUnused: string;
  readonly typeFilterLabel: string;
  readonly typeAll: string;
  readonly searchPlaceholder: string;
  readonly newSeries: string;
  readonly selectFromLibrary: string;
  readonly noMatchTitle: string;
  readonly noMatchDescription: string;
  readonly resetFilter: string;
  readonly usedInPages: string;
  readonly notInPages: string;
  readonly hiddenTag: string;
  readonly openEdit: string;
  readonly addToCollection: string;
  readonly removeWork: string;
  readonly deleteProtectedHint: string;
  readonly deleteBlockedMsg: string;
  readonly addedToCollection: string;
  readonly workTrashed: string;
  readonly titleTooLong: string;
}

const WORKS_EXTRA_TEXT: Readonly<Record<StudioLang, WorksExtraText>> = {
  'zh-CN': {
    worksTab: '作品',
    libraryTab: '素材库',
    usageFilterLabel: '按引用状态筛选',
    usageAll: '全部状态',
    usageUsed: '已被引用',
    usageUnused: '未被引用',
    typeFilterLabel: '按作品类型筛选',
    typeAll: '全部类型',
    searchPlaceholder: '搜索作品标题…',
    newSeries: '+ 新建组照',
    selectFromLibrary: '去素材库选片建作品',
    noMatchTitle: '没有匹配的作品',
    noMatchDescription: '换个关键词，或重置两个下拉筛选再试。',
    resetFilter: '重置筛选',
    usedInPages: '被 {count} 个页面引用',
    notInPages: '未入页面',
    hiddenTag: '已撤下',
    openEdit: '打开编辑',
    addToCollection: '加入合集',
    removeWork: '移出作品',
    deleteProtectedHint: '该作品正被页面引用，请先到对应页面移除引用后再移出作品。',
    deleteBlockedMsg: '无法移出：作品仍被以下页面引用：',
    addedToCollection: '已加入合集「{name}」',
    workTrashed: '作品已移入项目回收区，照片原图安全保留。',
    titleTooLong: '标题不能超过 {limit} 个字。',
  },
  'zh-TW': {
    worksTab: '作品',
    libraryTab: '素材庫',
    usageFilterLabel: '依引用狀態篩選',
    usageAll: '全部狀態',
    usageUsed: '已被引用',
    usageUnused: '未被引用',
    typeFilterLabel: '依作品類型篩選',
    typeAll: '全部類型',
    searchPlaceholder: '搜尋作品標題…',
    newSeries: '+ 新增組照',
    selectFromLibrary: '去素材庫選片建作品',
    noMatchTitle: '沒有符合的作品',
    noMatchDescription: '換個關鍵字，或重設兩個下拉篩選再試。',
    resetFilter: '重設篩選',
    usedInPages: '被 {count} 個頁面引用',
    notInPages: '未入頁面',
    hiddenTag: '已撤下',
    openEdit: '開啟編輯',
    addToCollection: '加入合集',
    removeWork: '移出作品',
    deleteProtectedHint: '該作品正被頁面引用，請先到對應頁面移除引用後再移出作品。',
    deleteBlockedMsg: '無法移出：作品仍被以下頁面引用：',
    addedToCollection: '已加入合集「{name}」',
    workTrashed: '作品已移入專案回收站，照片原片安全保留。',
    titleTooLong: '標題不能超過 {limit} 個字。',
  },
  en: {
    worksTab: 'Works',
    libraryTab: 'Library',
    usageFilterLabel: 'Filter by usage',
    usageAll: 'All status',
    usageUsed: 'Referenced',
    usageUnused: 'Unreferenced',
    typeFilterLabel: 'Filter by kind',
    typeAll: 'All kinds',
    searchPlaceholder: 'Filter by work title…',
    newSeries: '+ New series',
    selectFromLibrary: 'Select photos in Library',
    noMatchTitle: 'No matching works',
    noMatchDescription: 'Try another keyword or reset both dropdown filters.',
    resetFilter: 'Reset filters',
    usedInPages: 'Used in {count} page(s)',
    notInPages: 'Not in pages',
    hiddenTag: 'Hidden',
    openEdit: 'Edit',
    addToCollection: 'Add to collection',
    removeWork: 'Remove work',
    deleteProtectedHint: 'Referenced by pages. Remove those page references first before removing.',
    deleteBlockedMsg: 'Cannot remove while referenced by:',
    addedToCollection: 'Added to collection “{name}”',
    workTrashed: 'Work moved to project trash; original photos remain untouched.',
    titleTooLong: 'Title must be {limit} characters or fewer.',
  },
  ja: {
    worksTab: '作品',
    libraryTab: 'ライブラリー',
    usageFilterLabel: '参照状態で絞り込み',
    usageAll: 'すべての状態',
    usageUsed: '参照中',
    usageUnused: '未参照',
    typeFilterLabel: '作品タイプで絞り込み',
    typeAll: 'すべての種類',
    searchPlaceholder: '作品タイトルを検索…',
    newSeries: '+ 新規組写真',
    selectFromLibrary: 'ライブラリーから写真を選ぶ',
    noMatchTitle: '一致する作品がありません',
    noMatchDescription: '検索キーワードを変えるか、フィルターをリセットしてください。',
    resetFilter: 'フィルターをリセット',
    usedInPages: '{count} ページで参照',
    notInPages: 'ページ未配置',
    hiddenTag: '取り下げ済み',
    openEdit: '編集を開く',
    addToCollection: 'コレクションに追加',
    removeWork: '作品を外す',
    deleteProtectedHint:
      'ページから参照されているため、先に対象ページで参照を外してから削除してください。',
    deleteBlockedMsg: '外せません：次のページから参照されています：',
    addedToCollection: 'コレクション「{name}」に追加しました',
    workTrashed: '作品をゴミ箱に移動しました。元写真は安全に保持されます。',
    titleTooLong: 'タイトルは {limit} 文字以内にしてください。',
  },
};

export interface WorksPageProps {
  readonly client: StudioClient;
  readonly works: readonly WorkSummaryView[];
  readonly total: number;
  readonly assets?: readonly AssetSummaryView[];
  readonly focusWorkId?: string | null | undefined;
  readonly onFocused?: () => void;
  readonly onChanged?: () => void;
  readonly onOpenWork?: (workId: string) => void;
}

interface LibraryIndex {
  readonly seriesCounts: Readonly<Record<string, number>>;
  readonly usageByAssetId: Readonly<Record<string, AssetUsageView>>;
}

const EMPTY_INDEX: LibraryIndex = { seriesCounts: {}, usageByAssetId: {} };

export function WorksPage(props: WorksPageProps): ReactElement {
  const { client, focusWorkId, onFocused, onChanged, onOpenWork } = props;
  const activeUiLang = useUiLanguage();
  const extraText = pickText(WORKS_EXTRA_TEXT, activeUiLang);
  const { locked: readOnly } = useReadOnlyLock(client);
  const [index, setIndex] = useState<LibraryIndex>(EMPTY_INDEX);
  const [collections, setCollections] = useState<readonly CollectionSummaryView[]>([]);
  const [pages, setPages] = useState<readonly PageSummaryView[]>([]);
  const [pageRefCounts, setPageRefCounts] = useState<Readonly<Record<string, number>>>({});
  const [workSubtitleById, setWorkSubtitleById] = useState<Readonly<Record<string, string>>>({});
  const [workSearchExtraById, setWorkSearchExtraById] = useState<Readonly<Record<string, string>>>(
    {},
  );
  const [workWithdrawnById, setWorkWithdrawnById] = useState<Readonly<Record<string, boolean>>>({});
  const [notice, setNotice] = useState<{
    readonly tone: 'ok' | 'error';
    readonly text: string;
  } | null>(null);
  const [createSeriesOpen, setCreateSeriesOpen] = useState(false);
  const [collectionModalWorkId, setCollectionModalWorkId] = useState<string | null>(null);
  const [deleteWorkId, setDeleteWorkId] = useState<string | null>(null);
  const [deleteBlockedPaths, setDeleteBlockedPaths] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [localFocusWorkId, setLocalFocusWorkId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const loadSeqRef = useRef(0);
  const aliveRef = useRef(true);
  const busyRef = useRef(false);
  const worksRef = useRef(props.works);
  useEffect(() => {
    worksRef.current = props.works;
  }, [props.works]);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const loadPageUsageAndMeta = useCallback(
    async (
      loadedPages: readonly PageSummaryView[],
      loadedCols: readonly CollectionSummaryView[],
      sourceLocale: string,
      loadedWorks: readonly WorkSummaryView[],
      seq: number,
    ): Promise<void> => {
      if (typeof client.getPageContent === 'function' && loadedPages.length > 0) {
        const pageContents = await Promise.all(
          loadedPages.map((p) => client.getPageContent(p.id).catch(() => null)),
        );
        if (!aliveRef.current || seq !== loadSeqRef.current) {
          return;
        }
        const colWorkSetMap = new Map<string, readonly string[]>(
          loadedCols.map((c) => [c.id, c.workIds]),
        );
        const counts: Record<string, number> = {};
        for (const res of pageContents) {
          if (res === null || !res.ok) {
            continue;
          }
          const refWorkIds = collectPageReferencedWorks(res.value.frontmatter, colWorkSetMap);
          for (const wId of refWorkIds) {
            counts[wId] = (counts[wId] ?? 0) + 1;
          }
        }
        setPageRefCounts(counts);
      } else if (aliveRef.current && seq === loadSeqRef.current) {
        setPageRefCounts({});
      }
      if (typeof client.getWorkContent === 'function' && loadedWorks.length > 0) {
        const workContents = await Promise.all(
          loadedWorks.map((w) => client.getWorkContent(w.id).catch(() => null)),
        );
        if (!aliveRef.current || seq !== loadSeqRef.current) {
          return;
        }
        const subs: Record<string, string> = {};
        const searchExtra: Record<string, string> = {};
        const hidden: Record<string, boolean> = {};
        workContents.forEach((res, idx) => {
          const work = loadedWorks[idx];
          if (res === null || !res.ok || work === undefined) {
            return;
          }
          const fm = res.value.frontmatter;
          if (fm['withdrawn'] === true) {
            hidden[work.id] = true;
          }
          const textMap = readLocalizedMap(fm['text']);
          const titleLocMap = readLocalizedMap(fm['titleLocalized']);
          const locText = pickLocalizedText(textMap, sourceLocale);
          const snippet = locText || res.value.body.trim().split('\n')[0] || '';
          if (snippet.length > 0) {
            subs[work.id] = snippet;
          }
          const extraText = [
            ...Object.values(titleLocMap),
            ...Object.values(textMap),
            res.value.body,
          ]
            .join(' ')
            .trim();
          if (extraText.length > 0) {
            searchExtra[work.id] = extraText;
          }
        });
        setWorkSubtitleById(subs);
        setWorkSearchExtraById(searchExtra);
        setWorkWithdrawnById(hidden);
      } else if (aliveRef.current && seq === loadSeqRef.current) {
        setWorkSubtitleById({});
        setWorkSearchExtraById({});
        setWorkWithdrawnById({});
      }
    },
    [client],
  );

  const refreshData = useCallback(async (): Promise<void> => {
    const seq = ++loadSeqRef.current;
    try {
      const [libRes, stateRes] = await Promise.all([client.library(), client.state()]);
      if (!aliveRef.current || seq !== loadSeqRef.current) {
        return;
      }
      if (libRes.ok) {
        const seriesCounts: Record<string, number> = {};
        libRes.value.series.forEach((entry) => {
          seriesCounts[entry.id] = entry.memberCount;
        });
        const usageByAssetId: Record<string, AssetUsageView> = {};
        libRes.value.assets.forEach((entry) => {
          usageByAssetId[entry.id] = entry.usage;
        });
        setIndex({ seriesCounts, usageByAssetId });
      }
      if (stateRes.ok) {
        const nextCols = stateRes.value.collections ?? [];
        const nextPages = stateRes.value.pages ?? [];
        const nextWorks = stateRes.value.works ?? worksRef.current;
        setCollections(nextCols);
        setPages(nextPages);
        await loadPageUsageAndMeta(
          nextPages,
          nextCols,
          stateRes.value.project.site.sourceLocale,
          nextWorks,
          seq,
        );
      }
    } catch {
      // 网络或接口异常时保持现有视图状态，避免未捕获异常。
    }
  }, [client, loadPageUsageAndMeta]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => (active ? refreshData() : undefined));
    return () => {
      active = false;
    };
  }, [refreshData, props.works]);

  const effectiveFocusWorkId = focusWorkId ?? localFocusWorkId;

  useEffect(() => {
    if (effectiveFocusWorkId === undefined || effectiveFocusWorkId === null) {
      return;
    }
    const root = rootRef.current;
    if (root === null) {
      return;
    }
    const target =
      root.querySelector<HTMLElement>(
        effectiveFocusWorkId === ''
          ? '[data-psb="empty-state-action"]'
          : `a[data-psb-id="${effectiveFocusWorkId}"]`,
      ) ?? null;
    if (target === null) {
      return;
    }
    target.focus();
    if (focusWorkId !== undefined && focusWorkId !== null) {
      onFocused?.();
      return;
    }
    queueMicrotask(() => {
      if (aliveRef.current) {
        setLocalFocusWorkId(null);
      }
    });
  }, [effectiveFocusWorkId, focusWorkId, props.works, onFocused]);

  const pageUsageCounts = useMemo(() => {
    if (Object.keys(pageRefCounts).length > 0 || pages.length === 0) {
      return pageRefCounts;
    }
    return pageRefCounts;
  }, [pageRefCounts, pages.length]);

  const collectionWorkIds = useMemo(() => {
    const set = new Set<string>();
    for (const col of collections) {
      for (const id of col.workIds) {
        set.add(id);
      }
    }
    return set;
  }, [collections]);

  const handleAssignCollection = async (workId: string, collectionId: string): Promise<void> => {
    if (readOnly || busy || busyRef.current) {
      return;
    }
    const col = collections.find((item) => item.id === collectionId);
    if (col === undefined) {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const nextIds = col.workIds.includes(workId) ? col.workIds : [...col.workIds, workId];
      const res = await client.saveCollection(collectionId, { workIds: nextIds });
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        setNotice({ tone: 'error', text: explainStudioFailure(res) });
        return;
      }
      setCollectionModalWorkId(null);
      setNotice({
        tone: 'ok',
        text: interpolate(extraText.addedToCollection, { name: col.name }),
      });
      await refreshData();
      onChanged?.();
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'error', text: explainStudioFailure({ ok: false, errorKind: 'env' }) });
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusy(false);
      }
    }
  };

  const handleConfirmDeleteWork = async (): Promise<void> => {
    if (readOnly || deleteWorkId === null || busy || busyRef.current) {
      return;
    }
    const deletingId = deleteWorkId;
    const neighborId = neighborIdAfterDelete(
      props.works.map((w) => w.id),
      deletingId,
    );
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await client.deleteWork(deletingId);
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        if (res.errorKind === 'precondition' && res.paths !== undefined && res.paths.length > 0) {
          setDeleteBlockedPaths(res.paths);
          return;
        }
        setNotice({ tone: 'error', text: explainStudioFailure(res) });
        setDeleteWorkId(null);
        setDeleteBlockedPaths([]);
        return;
      }
      setDeleteWorkId(null);
      setDeleteBlockedPaths([]);
      setLocalFocusWorkId(neighborId ?? '');
      setNotice({ tone: 'ok', text: extraText.workTrashed });
      await refreshData();
      onChanged?.();
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'error', text: explainStudioFailure({ ok: false, errorKind: 'env' }) });
        setDeleteWorkId(null);
        setDeleteBlockedPaths([]);
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusy(false);
      }
    }
  };

  const handleCreateSeries = async (title: string, memberIds: readonly string[]): Promise<void> => {
    const trimmed = title.trim();
    if (
      readOnly ||
      busy ||
      busyRef.current ||
      memberIds.length === 0 ||
      countGraphemes(trimmed) > TITLE_LIMIT
    ) {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const created = await client.createWork({
        kind: 'series',
        members: memberIds,
        coverAssetId: memberIds[0] ?? null,
      });
      if (!aliveRef.current) {
        return;
      }
      if (!created.ok) {
        setNotice({ tone: 'error', text: explainStudioFailure(created) });
        return;
      }
      let titleError: string | null = null;
      if (trimmed.length > 0) {
        const saveRes = await client.saveWork(created.value.id, { title: trimmed });
        if (!saveRes.ok) {
          titleError = explainStudioFailure(saveRes);
        }
      }
      if (!aliveRef.current) {
        return;
      }
      setCreateSeriesOpen(false);
      await refreshData();
      onChanged?.();
      if (titleError !== null) {
        setNotice({ tone: 'error', text: titleError });
        return;
      }
      onOpenWork?.(created.value.id);
    } catch {
      if (aliveRef.current) {
        setNotice({ tone: 'error', text: explainStudioFailure({ ok: false, errorKind: 'env' }) });
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusy(false);
      }
    }
  };

  return (
    <div ref={rootRef} style={{ display: 'contents' }}>
      <WorksView
        assets={props.assets ?? []}
        collectionWorkIds={collectionWorkIds}
        collectionsCount={collections.length}
        focusWorkId={effectiveFocusWorkId}
        notice={notice}
        onAssignToCollection={(workId) => setCollectionModalWorkId(workId)}
        onOpenCreateSeries={() => setCreateSeriesOpen(true)}
        onRequestDeleteWork={(workId) => {
          setDeleteBlockedPaths([]);
          setDeleteWorkId(workId);
        }}
        pageUsageCounts={pageUsageCounts}
        readOnly={readOnly}
        seriesCounts={index.seriesCounts}
        total={props.total}
        usageByAssetId={index.usageByAssetId}
        workSearchExtraById={workSearchExtraById}
        workSubtitleById={workSubtitleById}
        workWithdrawnById={workWithdrawnById}
        works={props.works}
      />

      {createSeriesOpen && typeof document !== 'undefined'
        ? createPortal(
            <WorksCreateSeriesModal
              assets={props.assets ?? []}
              busy={busy}
              onClose={() => setCreateSeriesOpen(false)}
              onSubmit={(title, ids) => void handleCreateSeries(title, ids)}
              readOnly={readOnly}
            />,
            document.body,
          )
        : null}

      {collectionModalWorkId !== null && typeof document !== 'undefined'
        ? createPortal(
            <WorksCollectionPickerModal
              busy={busy}
              collections={collections}
              onClose={() => setCollectionModalWorkId(null)}
              onConfirm={(collectionId) =>
                void handleAssignCollection(collectionModalWorkId, collectionId)
              }
              readOnly={readOnly}
            />,
            document.body,
          )
        : null}

      {deleteWorkId !== null && typeof document !== 'undefined'
        ? createPortal(
            <WorksDeleteModal
              blockedPaths={deleteBlockedPaths}
              busy={busy}
              onClose={() => {
                setDeleteWorkId(null);
                setDeleteBlockedPaths([]);
              }}
              onConfirm={() => void handleConfirmDeleteWork()}
              readOnly={readOnly}
            />,
            document.body,
          )
        : null}
    </div>
  );
}

export interface WorksViewProps {
  readonly works: readonly WorkSummaryView[];
  readonly total: number;
  readonly assets: readonly AssetSummaryView[];
  readonly seriesCounts: Readonly<Record<string, number>>;
  readonly usageByAssetId: Readonly<Record<string, AssetUsageView>>;
  readonly initialViewMode?: WorksViewMode;
  readonly initialKindFilter?: WorksKindFilter;
  readonly initialQuery?: string;
  readonly focusWorkId?: string | null | undefined;
  readonly readOnly?: boolean;
  readonly collectionsCount?: number;
  readonly collectionWorkIds?: ReadonlySet<string>;
  readonly pageUsageCounts?: Readonly<Record<string, number>>;
  readonly workSearchExtraById?: Readonly<Record<string, string>>;
  readonly workSubtitleById?: Readonly<Record<string, string>>;
  readonly workWithdrawnById?: Readonly<Record<string, boolean>>;
  readonly notice?: { readonly tone: 'ok' | 'error'; readonly text: string } | null;
  readonly onOpenCreateSeries?: () => void;
  readonly onAssignToCollection?: (workId: string) => void;
  readonly onRequestDeleteWork?: (workId: string) => void;
  readonly onNavigateToLibrary?: () => void;
}

export function WorksView(props: WorksViewProps): ReactElement {
  const [kindFilter, setKindFilter] = useState<WorksKindFilter>(props.initialKindFilter ?? 'all');
  const [usageFilter, setUsageFilter] = useState<WorksUsageFilter>('all');
  const [query, setQuery] = useState(props.initialQuery ?? '');
  const lang = useUiLanguage();
  const extra = pickText(WORKS_EXTRA_TEXT, lang);
  const copy = u3Copy(lang);
  const readOnly = props.readOnly ?? false;
  const hostTabsRef = useRef<HTMLDivElement>(null);
  useTablistKeyboard(hostTabsRef);
  const assetById = useMemo(
    () => new Map(props.assets.map((asset) => [asset.id, asset])),
    [props.assets],
  );
  const { assetByWork } = indexLibrary(props.assets, props.usageByAssetId);

  const needle = query.trim().toLowerCase();
  const filtered = props.works.filter((work) => {
    if (kindFilter !== 'all' && work.kind !== kindFilter) {
      return false;
    }
    if (usageFilter !== 'all') {
      const pageRefs = props.pageUsageCounts?.[work.id] ?? 0;
      const used = pageRefs > 0;
      if (usageFilter === 'used' && !used) {
        return false;
      }
      if (usageFilter === 'unused' && used) {
        return false;
      }
    }
    if (needle.length === 0) {
      return true;
    }
    const subtitle = props.workSubtitleById?.[work.id] ?? '';
    const extraSearch = props.workSearchExtraById?.[work.id] ?? '';
    const localizedTitles = Object.values(work.titleLocalized ?? {}).join(' ');
    return (
      work.title.toLowerCase().includes(needle) ||
      localizedTitles.toLowerCase().includes(needle) ||
      subtitle.toLowerCase().includes(needle) ||
      extraSearch.toLowerCase().includes(needle)
    );
  });

  const hasFilters = kindFilter !== 'all' || usageFilter !== 'all' || query.trim().length > 0;

  return (
    <div className="media-browse-pane" data-psb="media-page">
      <div className="media-sub-toolbar sub-toolbar">
        <div className="tb-cluster">
          <div
            className="media-seg-tabs"
            data-psb="media-host-tabs"
            ref={hostTabsRef}
            role="tablist"
          >
            <button
              aria-selected="true"
              className="media-seg-btn"
              data-psb="media-tab-works"
              role="tab"
              type="button"
            >
              <span>{extra.worksTab}</span>
              <span className="media-seg-cnt">{props.total}</span>
            </button>
            {props.onNavigateToLibrary !== undefined ? (
              <button
                aria-selected="false"
                className="media-seg-btn"
                data-psb="media-tab-library"
                onClick={props.onNavigateToLibrary}
                role="tab"
                type="button"
              >
                <span>{extra.libraryTab}</span>
                <span className="media-seg-cnt">{props.assets.length}</span>
              </button>
            ) : (
              <a
                aria-selected="false"
                className="media-seg-btn"
                data-psb="media-tab-library"
                href={mediaRouteHash('library')}
                role="tab"
              >
                <span>{extra.libraryTab}</span>
                <span className="media-seg-cnt">{props.assets.length}</span>
              </a>
            )}
          </div>

          <Select
            className="media-filter-select"
            dataPsb="works-filter-usage"
            label={extra.usageFilterLabel}
            onValueChange={(nextValue) => setUsageFilter(nextValue as WorksUsageFilter)}
            options={[
              { value: 'all', label: extra.usageAll },
              { value: 'used', label: extra.usageUsed },
              { value: 'unused', label: extra.usageUnused },
            ]}
            size="sm"
            value={usageFilter}
            variant="pill"
          />

          <Select
            className="media-filter-select"
            dataPsb="works-filter-kind"
            label={extra.typeFilterLabel}
            onValueChange={(nextValue) => setKindFilter(nextValue as WorksKindFilter)}
            options={[
              { value: 'all', label: extra.typeAll },
              { value: 'single', label: messages.works.kindSingle },
              { value: 'series', label: messages.works.kindSeries },
            ]}
            size="sm"
            value={kindFilter}
            variant="pill"
          />

          <span className="media-search-wrap">
            <span aria-hidden="true" className="media-search-icon">
              <SearchIcon size={14} />
            </span>
            <input
              aria-label={extra.searchPlaceholder}
              className="field-input media-search-input"
              data-psb="works-search"
              onChange={(event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)}
              placeholder={extra.searchPlaceholder}
              type="search"
              value={query}
            />
          </span>
        </div>

        <div className="tb-cluster">
          {props.onOpenCreateSeries !== undefined ? (
            <button
              className={props.works.length === 0 ? 'btn btn-sm' : 'btn btn-primary btn-sm'}
              data-psb="works-new-series"
              disabled={readOnly || props.assets.length === 0}
              onClick={props.onOpenCreateSeries}
              type="button"
            >
              <PlusIcon size={14} />
              <span>{copy.media.newSeries}</span>
            </button>
          ) : (
            <a
              className={props.works.length === 0 ? 'btn btn-sm' : 'btn btn-primary btn-sm'}
              data-psb="works-go-library"
              href={mediaRouteHash('library')}
            >
              <PlusIcon size={14} />
              <span>{extra.selectFromLibrary}</span>
            </a>
          )}
        </div>
      </div>

      {readOnly ? (
        <div className="media-readonly-banner" data-psb="works-readonly-banner" role="status">
          <span>{copy.common.readonlyBanner}</span>
        </div>
      ) : null}

      {props.notice !== undefined && props.notice !== null ? (
        <div className="media-notice-banner" data-tone={props.notice.tone} role="status">
          <span>{props.notice.text}</span>
        </div>
      ) : null}

      <div className="media-scroll-area" data-psb="works-page">
        {props.works.length === 0 ? (
          <div className="media-empty-state" data-psb="works-empty">
            <p className="media-empty-title">{messages.works.emptyTitle}</p>
            <p className="media-empty-desc">{messages.works.emptyDescription}</p>
            <a
              className="btn btn-primary"
              data-psb="empty-state-action"
              href={mediaRouteHash('library')}
            >
              <span>{extra.selectFromLibrary}</span>
            </a>
          </div>
        ) : filtered.length === 0 ? (
          <div className="media-empty-state" data-psb="works-no-match">
            <p className="media-empty-title">{extra.noMatchTitle}</p>
            <p className="media-empty-desc">{extra.noMatchDescription}</p>
            {hasFilters ? (
              <button
                className="btn btn-sm"
                onClick={() => {
                  setKindFilter('all');
                  setUsageFilter('all');
                  setQuery('');
                }}
                type="button"
              >
                {extra.resetFilter}
              </button>
            ) : null}
          </div>
        ) : (
          <ul className="works-list" data-psb="works-gallery">
            {filtered.map((work) => {
              const rawCoverId = work.coverAssetId;
              const coverValid =
                rawCoverId !== null && (assetById.size === 0 || assetById.has(rawCoverId));
              const fallbackAsset = assetByWork.get(work.id);
              const coverId = coverValid ? rawCoverId : (fallbackAsset?.id ?? null);
              const coverAsset = coverId !== null ? assetById.get(coverId) : undefined;
              const pageCount = props.pageUsageCounts?.[work.id] ?? 0;
              const title = work.title || copy.common.untitledWork;
              const subtitle = props.workSubtitleById?.[work.id] ?? '';
              const withdrawn = props.workWithdrawnById?.[work.id] ?? work.withdrawn ?? false;
              const kindText = kindLabel(work, props.seriesCounts);

              return (
                <li
                  className="work-card"
                  data-focused={props.focusWorkId === work.id ? 'true' : 'false'}
                  data-psb="works-card"
                  data-psb-id={work.id}
                  data-withdrawn={withdrawn ? 'true' : 'false'}
                  key={work.id}
                >
                  <div className="work-card-media">
                    <a
                      aria-label={title}
                      className="work-card-thumb-btn"
                      href={workEditorHash(work.id)}
                    >
                      <WorkThumb
                        assetId={coverId}
                        focalPoint={coverAsset?.focalPoint}
                        mime={coverAsset?.mime}
                      />
                    </a>
                    <span className="work-card-kind-mark">{kindText}</span>
                  </div>

                  <div className="work-card-body">
                    <div className="work-card-main">
                      <div className="work-card-head">
                        <h3 className="work-card-title">
                          <a
                            className="work-card-title-link"
                            data-psb-id={work.id}
                            href={workEditorHash(work.id)}
                          >
                            {title}
                          </a>
                        </h3>
                        {withdrawn ? (
                          <span className="work-card-pill" data-tone="hidden">
                            {extra.hiddenTag}
                          </span>
                        ) : null}
                      </div>

                      {subtitle.trim().length > 0 ? (
                        <p className="work-card-sub">{subtitle}</p>
                      ) : null}

                      <div className="work-card-meta">
                        <span className="work-card-pill">{kindText}</span>
                        <span
                          className="work-card-pill"
                          data-tone={pageCount > 0 ? 'used' : 'neutral'}
                        >
                          {pageCount > 0
                            ? interpolate(extra.usedInPages, { count: pageCount })
                            : extra.notInPages}
                        </span>
                      </div>
                    </div>

                    <div className="work-card-foot">
                      <a
                        className="btn btn-sm"
                        data-psb="work-card-edit"
                        href={workEditorHash(work.id)}
                      >
                        <span>{extra.openEdit}</span>
                        <ChevronRightIcon size={14} />
                      </a>
                      <div className="work-card-actions">
                        {props.onAssignToCollection !== undefined &&
                        (props.collectionsCount ?? 0) > 0 ? (
                          <button
                            aria-label={extra.addToCollection}
                            className="icon-btn icon-btn-sm"
                            disabled={readOnly}
                            onClick={() => props.onAssignToCollection?.(work.id)}
                            title={extra.addToCollection}
                            type="button"
                          >
                            <CollectionIcon size={14} />
                          </button>
                        ) : null}
                        {props.onRequestDeleteWork !== undefined ? (
                          <button
                            aria-label={extra.removeWork}
                            className="icon-btn icon-btn-sm"
                            disabled={readOnly}
                            onClick={() => props.onRequestDeleteWork?.(work.id)}
                            title={pageCount > 0 ? extra.deleteProtectedHint : extra.removeWork}
                            type="button"
                          >
                            <TrashIcon size={14} />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function indexLibrary(
  assets: readonly AssetSummaryView[],
  usageByAssetId: Readonly<Record<string, AssetUsageView>>,
): { readonly assetByWork: ReadonlyMap<string, AssetSummaryView> } {
  const assetByWork = new Map<string, AssetSummaryView>();
  for (const asset of assets) {
    const usage = usageByAssetId[asset.id];
    if (usage === undefined) {
      continue;
    }
    if (usage.singleWorkId !== null) {
      assetByWork.set(usage.singleWorkId, asset);
    }
    for (const seriesId of usage.seriesWorkIds) {
      if (!assetByWork.has(seriesId)) {
        assetByWork.set(seriesId, asset);
      }
    }
  }
  return { assetByWork };
}

function WorkThumb(props: {
  readonly assetId: string | null | undefined;
  readonly mime?: string | undefined;
  readonly focalPoint?: AssetSummaryView['focalPoint'];
}): ReactElement {
  const isVideo = props.mime?.startsWith('video/') ?? false;
  const url = useSafeAssetImageUrl(isVideo ? null : props.assetId, 480);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const ready =
    !isVideo &&
    props.assetId !== undefined &&
    props.assetId !== null &&
    url !== null &&
    failedUrl !== url;
  if (!ready) {
    return (
      <span className="work-card-placeholder" data-image="placeholder">
        <PhotoIcon size={24} />
      </span>
    );
  }
  return (
    <img
      alt=""
      loading="lazy"
      onError={() => setFailedUrl(url)}
      src={url}
      style={
        props.focalPoint === undefined
          ? undefined
          : { objectPosition: focalPointToObjectPosition(props.focalPoint) }
      }
    />
  );
}

function kindLabel(work: WorkSummaryView, seriesCounts: Readonly<Record<string, number>>): string {
  if (work.kind === 'single') {
    return messages.works.kindSingle;
  }
  const count = seriesCounts[work.id];
  return count === undefined
    ? messages.works.kindSeries
    : interpolate(messages.works.seriesCount, { count });
}

function WorksCreateSeriesModal(props: {
  readonly assets: readonly AssetSummaryView[];
  readonly busy: boolean;
  readonly readOnly?: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (title: string, memberIds: readonly string[]) => void;
}): ReactElement {
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const extra = pickText(WORKS_EXTRA_TEXT, lang);
  const readOnly = props.readOnly === true;
  const [title, setTitle] = useState('');
  const [picked, setPicked] = useState<readonly string[]>([]);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleGraphemes = countGraphemes(title);
  const titleOverLimit = titleGraphemes > TITLE_LIMIT;
  useRestoreOpenerFocus(true);
  useEscapeLayer(!props.busy, ESCAPE_LAYER_PRIORITY.modal, () => {
    props.onClose();
    return true;
  });

  useEffect(() => {
    const el = dialogRef.current;
    if (el !== null && !el.open && typeof el.showModal === 'function') {
      try {
        el.showModal();
      } catch {
        el.setAttribute('open', '');
      }
    }
  }, []);

  const toggleAsset = (id: string): void => {
    if (readOnly || props.busy) {
      return;
    }
    setPicked((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  return (
    <dialog
      aria-label={copy.media.createSeriesTitle}
      className="modal-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!props.busy) {
          props.onClose();
        }
      }}
      ref={dialogRef}
    >
      <div className="col-modal-head">
        <h3>{copy.media.createSeriesTitle}</h3>
        <button
          aria-label={copy.common.close}
          className="icon-btn icon-btn-sm"
          disabled={props.busy}
          onClick={props.onClose}
          type="button"
        >
          <CloseIcon size={16} />
        </button>
      </div>
      <div className="media-modal-body">
        <label className="ed-field">
          <span className="ed-field-label">
            <span>{copy.media.createSeriesNameLabel}</span>
            <span className="ed-field-count" data-over={titleOverLimit ? 'true' : 'false'}>
              {`${titleGraphemes} / ${TITLE_LIMIT}`}
            </span>
          </span>
          <input
            aria-invalid={titleOverLimit ? 'true' : undefined}
            className="field-input"
            disabled={readOnly || props.busy}
            onChange={(event: ChangeEvent<HTMLInputElement>) => setTitle(event.target.value)}
            placeholder={copy.media.createSeriesNamePlaceholder}
            value={title}
          />
        </label>
        {titleOverLimit ? (
          <p className="ed-status-text" data-tone="error" role="alert">
            {interpolate(extra.titleTooLong, { limit: TITLE_LIMIT })}
          </p>
        ) : null}
        <ul className="media-picker-list">
          {props.assets.map((asset) => {
            const isPicked = picked.includes(asset.id);
            return (
              <li key={asset.id}>
                <button
                  aria-pressed={isPicked}
                  className="media-picker-tile"
                  data-picked={isPicked ? 'true' : 'false'}
                  disabled={readOnly || props.busy}
                  onClick={() => toggleAsset(asset.id)}
                  title={asset.title || fileNameOf(asset.path)}
                  type="button"
                >
                  <PickerThumb asset={asset} />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="media-modal-foot">
        <button className="btn btn-sm" disabled={props.busy} onClick={props.onClose} type="button">
          {copy.common.cancel}
        </button>
        <button
          className="btn btn-primary btn-sm"
          disabled={readOnly || props.busy || picked.length === 0 || titleOverLimit}
          onClick={() => props.onSubmit(title, picked)}
          type="button"
        >
          <CheckIcon size={14} />
          <span>{props.busy ? copy.common.saving : copy.media.createSeriesSubmit}</span>
        </button>
      </div>
    </dialog>
  );
}

function PickerThumb(props: { readonly asset: AssetSummaryView }): ReactElement {
  const isVideo = props.asset.mime.startsWith('video/');
  const url = useSafeAssetImageUrl(isVideo ? null : props.asset.id, 480);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (url === null || failedUrl === url) {
    return (
      <span className="media-card-placeholder">
        <PhotoIcon size={20} />
      </span>
    );
  }
  return (
    <img
      alt={props.asset.title || fileNameOf(props.asset.path)}
      onError={() => setFailedUrl(url)}
      src={url}
      style={
        props.asset.focalPoint === undefined
          ? undefined
          : { objectPosition: focalPointToObjectPosition(props.asset.focalPoint) }
      }
    />
  );
}

function WorksCollectionPickerModal(props: {
  readonly collections: readonly CollectionSummaryView[];
  readonly busy: boolean;
  readonly readOnly?: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (collectionId: string) => void;
}): ReactElement {
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const readOnly = props.readOnly === true;
  const [selectedId, setSelectedId] = useState(props.collections[0]?.id ?? '');
  const dialogRef = useRef<HTMLDialogElement>(null);
  useRestoreOpenerFocus(true);
  useEscapeLayer(!props.busy, ESCAPE_LAYER_PRIORITY.modal, () => {
    props.onClose();
    return true;
  });

  useEffect(() => {
    const el = dialogRef.current;
    if (el !== null && !el.open && typeof el.showModal === 'function') {
      try {
        el.showModal();
      } catch {
        el.setAttribute('open', '');
      }
    }
  }, []);

  return (
    <dialog
      aria-label={copy.media.addCollectionModalTitle}
      className="modal-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!props.busy) {
          props.onClose();
        }
      }}
      ref={dialogRef}
    >
      <div className="col-modal-head">
        <h3>{copy.media.addCollectionModalTitle}</h3>
        <button
          aria-label={copy.common.close}
          className="icon-btn icon-btn-sm"
          disabled={props.busy}
          onClick={props.onClose}
          type="button"
        >
          <CloseIcon size={16} />
        </button>
      </div>
      <div className="media-modal-body">
        <ul className="media-collection-list">
          {props.collections.map((col) => (
            <li key={col.id}>
              <button
                className="media-collection-option"
                data-selected={selectedId === col.id ? 'true' : 'false'}
                disabled={readOnly || props.busy}
                onClick={() => setSelectedId(col.id)}
                type="button"
              >
                <span>{col.name}</span>
                <span className="media-card-tag">{col.workIds.length}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="media-modal-foot">
        <button className="btn btn-sm" disabled={props.busy} onClick={props.onClose} type="button">
          {copy.common.cancel}
        </button>
        <button
          className="btn btn-primary btn-sm"
          disabled={readOnly || props.busy || selectedId.length === 0}
          onClick={() => props.onConfirm(selectedId)}
          type="button"
        >
          {props.busy ? copy.common.saving : copy.media.addCollectionConfirm}
        </button>
      </div>
    </dialog>
  );
}

function WorksDeleteModal(props: {
  readonly blockedPaths: readonly string[];
  readonly busy: boolean;
  readonly readOnly?: boolean;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}): ReactElement {
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const extra = pickText(WORKS_EXTRA_TEXT, lang);
  const readOnly = props.readOnly === true;
  const dialogRef = useRef<HTMLDialogElement>(null);
  useRestoreOpenerFocus(true);
  useEscapeLayer(!props.busy, ESCAPE_LAYER_PRIORITY.modal, () => {
    props.onClose();
    return true;
  });

  useEffect(() => {
    const el = dialogRef.current;
    if (el !== null && !el.open && typeof el.showModal === 'function') {
      try {
        el.showModal();
      } catch {
        el.setAttribute('open', '');
      }
    }
  }, []);

  return (
    <dialog
      aria-label={copy.media.deleteWorkConfirmTitle}
      className="modal-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!props.busy) {
          props.onClose();
        }
      }}
      ref={dialogRef}
    >
      <div className="col-modal-head">
        <h3>{copy.media.deleteWorkConfirmTitle}</h3>
        <button
          aria-label={copy.common.close}
          className="icon-btn icon-btn-sm"
          disabled={props.busy}
          onClick={props.onClose}
          type="button"
        >
          <CloseIcon size={16} />
        </button>
      </div>
      <div className="media-modal-body">
        <p className="media-empty-desc">{copy.media.deleteWorkConfirmMsg}</p>
        {props.blockedPaths.length > 0 ? (
          <div className="media-notice-banner" data-tone="error" role="alert">
            <span>
              {extra.deleteBlockedMsg} {props.blockedPaths.join(' · ')}
            </span>
          </div>
        ) : null}
      </div>
      <div className="media-modal-foot">
        <button className="btn btn-sm" disabled={props.busy} onClick={props.onClose} type="button">
          {copy.common.cancel}
        </button>
        <button
          className="btn btn-danger btn-sm"
          disabled={readOnly || props.busy}
          onClick={props.onConfirm}
          type="button"
        >
          {props.busy ? copy.common.saving : copy.media.deleteWorkConfirmYes}
        </button>
      </div>
    </dialog>
  );
}
