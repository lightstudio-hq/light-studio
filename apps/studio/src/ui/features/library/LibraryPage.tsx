/**
 * 素材库视图（1:1 对齐原型 5 列底片印样网格 + 单行筛选工具栏 + 原型原生灯箱）：
 * - 顶层 `.media-browse-pane[data-psb="media-page"]` + 单行 `.sub-toolbar`（视图切换 + 仅 2 个下拉筛选 + 搜索 + 主操作）；
 * - 5 列 `.library-grid` + `.media-card`（悬停复选支持批量建组照，无多余边框与长描述）；
 * - 原生 `.lightbox-dialog` 查看大图 / 键盘左右切换 / 只读 EXIF（绝不输出 GPS 经纬度）/ 建单作 / 补扫 EXIF；
 * - 保留真实 `useSafeAssetImageUrl`、只读 `.lock` 保护与可编辑文字地点/图注详情。
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, KeyboardEvent, MouseEvent, ReactElement } from 'react';
import { createPortal } from 'react-dom';
import {
  ApertureIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  CollectionIcon,
  ESCAPE_LAYER_PRIORITY,
  FolderIcon,
  ImportIcon,
  PhotoIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  Select,
  TrashIcon,
  ZoomInIcon,
  formatDimensions,
  useEscapeLayer,
  useTablistKeyboard,
} from '@psb/ui-kit';

import {
  errorKindLabels,
  interpolate,
  messages,
  pickText,
  useUiLanguage,
} from '../../app/messages.js';
import type { StudioLang } from '../../app/messages.js';
import { mediaRouteHash, routeToHash, workEditorHash } from '../../app/router.js';
import type { StudioClient } from '../../data/client.js';
import { ImageStoreContext } from '../../data/image-context.js';
import { useRuntimeContext } from '../../data/runtime-context.js';
import type {
  ApiResult,
  AssetDetailPayload,
  AssetSummaryView,
  AssetUsageView,
  CollectionSummaryView,
  ErrorKind,
  RescanExifPayload,
  SavePayload,
  WorkSummaryView,
} from '../../data/types.js';
import { useRestoreOpenerFocus } from '../../hooks/use-dialog-focus.js';
import {
  buildExifRows,
  dedupeExifExtraParams,
  fileNameOf,
  filterAssets,
  isUsed,
  pickLocalizedText,
} from './library-filter.js';
import type {
  ExifDisplayFieldKey,
  LibraryExifFilter,
  LibraryKindFilter,
  LibraryUsageFilter,
} from './library-filter.js';
import '../../styles/culling-protection.css';
import { u3Copy } from './u3-copy.js';
import { CullingToolbar, type CullingPatch } from '../media/CullingControls.js';
import {
  isTextInputTarget,
  matchCullingShortcut,
  useAutoAdvancePreference,
} from '../media/culling-model.js';
import { useReadOnlyLock } from './use-readonly-lock.js';
import {
  usePreloadAssetImages,
  useRetainedAssetImageUrl,
  useSafeAssetImageUrl,
} from './use-safe-image.js';

export type LibraryDetailState =
  | Readonly<{ phase: 'idle' }>
  | Readonly<{ phase: 'loading'; assetId: string }>
  | Readonly<{ phase: 'ready'; assetId: string; detail: AssetDetailPayload }>
  | Readonly<{ phase: 'failed'; errorKind: ErrorKind }>;

export type LibraryRescanState =
  | Readonly<{ phase: 'idle' }>
  | Readonly<{ phase: 'running' }>
  | Readonly<{ phase: 'done'; result: RescanExifPayload }>
  | Readonly<{ phase: 'failed'; errorKind: ErrorKind }>;

interface LibraryExtraText {
  readonly worksTab: string;
  readonly libraryTab: string;
  readonly usageFilterLabel: string;
  readonly usageAll: string;
  readonly usageUsed: string;
  readonly usageUnused: string;
  readonly kindFilterLabel: string;
  readonly kindAll: string;
  readonly kindPhoto: string;
  readonly kindVideo: string;
  readonly batchCreateSeries: string;
  readonly batchExit: string;
  readonly batchSelectedCount: string;
  readonly createSingle: string;
  readonly creatingSingle: string;
  readonly editSingle: string;
  readonly assignCollection: string;
  readonly pickerTitle: string;
  readonly pickerEmpty: string;
  readonly pickerConfirm: string;
  readonly pickerAssigning: string;
  readonly pickerDone: string;
  readonly pickerFailed: string;
  readonly pickerHint: string;
  readonly pickerCollectionCount: string;
  readonly paramsHeading: string;
  readonly paramSourceExif: string;
  readonly paramSourceManual: string;
  readonly tagUsedSingle: string;
  readonly tagUsedSeries: string;
  readonly tagUnused: string;
  readonly videoBadge: string;
  readonly previewUnavailable: string;
  readonly coverBadge: string;
  readonly setAsCover: string;
  readonly rawDeleteNote: string;
  readonly deleteUnusedBtn: string;
  readonly lightboxAria: string;
  readonly lightboxPrev: string;
  readonly lightboxNext: string;
  readonly selectPhoto: string;
  readonly unselectPhoto: string;
  readonly noMatchTitle: string;
  readonly noMatchDesc: string;
  readonly clearFilters: string;
}

const EXTRA_TEXT: Readonly<Record<StudioLang, LibraryExtraText>> = {
  'zh-CN': {
    worksTab: '作品',
    libraryTab: '素材库',
    usageFilterLabel: '按引用状态筛选',
    usageAll: '全部状态',
    usageUsed: '已被引用',
    usageUnused: '未被引用',
    kindFilterLabel: '按媒体类型筛选',
    kindAll: '全部类型',
    kindPhoto: '照片',
    kindVideo: '视频',
    batchCreateSeries: '多选建组照',
    batchExit: '取消多选',
    batchSelectedCount: '已选 {count} 张',
    createSingle: '建单作',
    creatingSingle: '正在建作品…',
    editSingle: '编辑单图作品',
    assignCollection: '加入合集',
    pickerTitle: '把选中的照片加入合集',
    pickerEmpty: '还没有合集，请先前往「合集」创建',
    pickerConfirm: '加入所选合集',
    pickerAssigning: '正在加入…',
    pickerDone: '已将 {count} 件单图作品加入「{name}」',
    pickerFailed: '加入合集失败',
    pickerHint: '会为所选 {count} 张照片自动匹配或建立单图作品并加入合集',
    pickerCollectionCount: '{count} 件作品',
    paramsHeading: '拍摄参数',
    paramSourceExif: '相机记录',
    paramSourceManual: '手动补充',
    tagUsedSingle: '单图',
    tagUsedSeries: '组照 · {count}',
    tagUnused: '未入作',
    videoBadge: '视频',
    previewUnavailable: '无法预览',
    coverBadge: '封面',
    setAsCover: '设为组照封面',
    rawDeleteNote: '原始照片文件请在项目文件夹内管理，这里仅支持移出展出作品。',
    deleteUnusedBtn: '删除未引用照片',
    lightboxAria: '照片大图预览',
    lightboxPrev: '上一张',
    lightboxNext: '下一张',
    selectPhoto: '选中这张照片',
    unselectPhoto: '取消选中',
    noMatchTitle: '没有符合筛选的照片',
    noMatchDesc: '清空搜索词，或把筛选改回全部',
    clearFilters: '重置筛选',
  },
  'zh-TW': {
    worksTab: '作品',
    libraryTab: '素材庫',
    usageFilterLabel: '依引用狀態篩選',
    usageAll: '全部狀態',
    usageUsed: '已被引用',
    usageUnused: '未被引用',
    kindFilterLabel: '依媒體類型篩選',
    kindAll: '全部類型',
    kindPhoto: '照片',
    kindVideo: '影片',
    batchCreateSeries: '多選建組照',
    batchExit: '取消多選',
    batchSelectedCount: '已選 {count} 張',
    createSingle: '建單作',
    creatingSingle: '正在建作品…',
    editSingle: '編輯單圖作品',
    assignCollection: '加入合集',
    pickerTitle: '把選中的照片加入合集',
    pickerEmpty: '還沒有合集，請先前往「合集」建立一個。',
    pickerConfirm: '加入所選合集',
    pickerAssigning: '正在加入…',
    pickerDone: '已將 {count} 件單圖作品加入「{name}」。',
    pickerFailed: '加入合集失敗',
    pickerHint: '會為所選 {count} 張照片自動符合或建立單圖作品並加入合集。',
    pickerCollectionCount: '{count} 件作品',
    paramsHeading: '拍攝參數',
    paramSourceExif: '相機紀錄',
    paramSourceManual: '手動補充',
    tagUsedSingle: '單圖',
    tagUsedSeries: '組照 · {count}',
    tagUnused: '未入作',
    videoBadge: '影片',
    previewUnavailable: '無法預覽',
    coverBadge: '封面',
    setAsCover: '設為組照封面',
    rawDeleteNote: '原始照片檔案請在專案資料夾內管理，這裡僅支援移出展出作品。',
    deleteUnusedBtn: '刪除未引用照片',
    lightboxAria: '照片大圖預覽',
    lightboxPrev: '上一張',
    lightboxNext: '下一張',
    selectPhoto: '選中這張照片',
    unselectPhoto: '取消選中',
    noMatchTitle: '沒有符合篩選的照片',
    noMatchDesc: '試試清空搜尋詞，或把兩個篩選下拉選單改回「全部」。',
    clearFilters: '重設篩選',
  },
  en: {
    worksTab: 'Works',
    libraryTab: 'Library',
    usageFilterLabel: 'Filter by usage',
    usageAll: 'All status',
    usageUsed: 'Used',
    usageUnused: 'Unused',
    kindFilterLabel: 'Filter by media kind',
    kindAll: 'All media',
    kindPhoto: 'Photos',
    kindVideo: 'Videos',
    batchCreateSeries: 'New series',
    batchExit: 'Done selecting',
    batchSelectedCount: '{count} selected',
    createSingle: 'Make single work',
    creatingSingle: 'Creating…',
    editSingle: 'Edit single work',
    assignCollection: 'Add to collection',
    pickerTitle: 'Add selected photos to collection',
    pickerEmpty: 'No collections yet. Create one in Collections first.',
    pickerConfirm: 'Add selected',
    pickerAssigning: 'Adding…',
    pickerDone: 'Added {count} work(s) to "{name}".',
    pickerFailed: 'Failed to add to collection',
    pickerHint: 'Creates or matches single works for {count} selected asset(s) and adds them.',
    pickerCollectionCount: '{count} work(s)',
    paramsHeading: 'Parameters',
    paramSourceExif: 'Camera',
    paramSourceManual: 'Manual',
    tagUsedSingle: 'Single',
    tagUsedSeries: 'Series · {count}',
    tagUnused: 'Unused',
    videoBadge: 'Video',
    previewUnavailable: 'Preview unavailable',
    coverBadge: 'Cover',
    setAsCover: 'Set as cover',
    rawDeleteNote:
      'Original photo files live in your project folder; only exhibited works can be moved out here.',
    deleteUnusedBtn: 'Remove unused photo',
    lightboxAria: 'Photo preview',
    lightboxPrev: 'Previous photo',
    lightboxNext: 'Next photo',
    selectPhoto: 'Select photo',
    unselectPhoto: 'Unselect photo',
    noMatchTitle: 'No matching photos',
    noMatchDesc: 'Clear your search or reset both dropdown filters.',
    clearFilters: 'Reset filters',
  },
  ja: {
    worksTab: '作品',
    libraryTab: 'ライブラリー',
    usageFilterLabel: '参照状態で絞り込み',
    usageAll: 'すべての状態',
    usageUsed: '参照中',
    usageUnused: '未参照',
    kindFilterLabel: 'メディア種類で絞り込み',
    kindAll: 'すべての形式',
    kindPhoto: '写真',
    kindVideo: '動画',
    batchCreateSeries: '選択から組写真を作成',
    batchExit: '複数選択を終了',
    batchSelectedCount: '{count} 枚選択中',
    createSingle: '単写真を作成',
    creatingSingle: '作品を作成中…',
    editSingle: '単写真作品を編集',
    assignCollection: 'コレクションに追加',
    pickerTitle: '選択した写真をコレクションに追加',
    pickerEmpty: 'コレクションがまだありません。先に「コレクション」で作成してください。',
    pickerConfirm: '選択先へ追加',
    pickerAssigning: '追加中…',
    pickerDone: '{count} 件の単写真作品を「{name}」に追加しました。',
    pickerFailed: 'コレクションへの追加に失敗しました',
    pickerHint: '選択した {count} 枚の写真に対応する単写真作品を作成または紐付けて追加します。',
    pickerCollectionCount: '{count} 作品',
    paramsHeading: '撮影パラメーター',
    paramSourceExif: 'カメラ記録',
    paramSourceManual: '手動補足',
    tagUsedSingle: '単写真',
    tagUsedSeries: '組写真 · {count}',
    tagUnused: '未展示',
    videoBadge: '動画',
    previewUnavailable: 'プレビュー不可',
    coverBadge: 'カバー',
    setAsCover: '組写真のカバーに設定',
    rawDeleteNote:
      '原版写真ファイルはプロジェクトフォルダー内で管理してください。ここでは展示作品の削除のみ行えます。',
    deleteUnusedBtn: '未参照の写真を削除',
    lightboxAria: '写真拡大プレビュー',
    lightboxPrev: '前の写真',
    lightboxNext: '次の写真',
    selectPhoto: 'この写真を選択',
    unselectPhoto: '選択解除',
    noMatchTitle: '条件に一致する写真がありません',
    noMatchDesc: '検索語をクリアするか、2 つのフィルターを「すべて」に戻してください。',
    clearFilters: 'フィルターをリセット',
  },
};

export interface LibraryPageProps {
  readonly client: StudioClient;
  readonly assets: readonly AssetSummaryView[];
  readonly works: readonly WorkSummaryView[];
  readonly collections?: readonly CollectionSummaryView[];
  readonly onOpenWork?: (workId: string) => void;
  readonly onImported?: () => void;
  readonly onChanged?: () => void;
}

export function LibraryPage(props: LibraryPageProps): ReactElement {
  const client = props.client;
  const runtime = useRuntimeContext();
  const { locked: readOnly } = useReadOnlyLock(client);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<LibraryKindFilter>('all');
  const [exifFilter, setExifFilter] = useState<LibraryExifFilter>('all');
  const [usageFilter, setUsageFilter] = useState<LibraryUsageFilter>('all');
  const [usageById, setUsageById] = useState<Readonly<Record<string, AssetUsageView>>>({});
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [libraryAssetsById, setLibraryAssetsById] = useState<
    Readonly<Record<string, AssetSummaryView>>
  >({});
  const [stateAssetsById, setStateAssetsById] = useState<
    Readonly<Record<string, AssetSummaryView>>
  >({});
  const [fetchedCollections, setFetchedCollections] = useState<readonly CollectionSummaryView[]>(
    [],
  );
  const [sourceLocale, setSourceLocale] = useState('zh-CN');
  const [detail, setDetail] = useState<LibraryDetailState>({ phase: 'idle' });
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const [coverAssetId, setCoverAssetId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [creatingSingle, setCreatingSingle] = useState(false);
  const [createError, setCreateError] = useState<ErrorKind | null>(null);
  const [rescanState, setRescanState] = useState<LibraryRescanState>({ phase: 'idle' });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [assignMessage, setAssignMessage] = useState<string | null>(null);
  const [assignError, setAssignError] = useState<ErrorKind | null>(null);
  const aliveRef = useRef(true);
  const detailSeqRef = useRef(0);
  const cullingSeqRef = useRef<Map<string, number>>(new Map());
  const nextCullingSeqRef = useRef(0);
  const creatingRef = useRef(false);
  const creatingSingleRef = useRef(false);
  const rescanBusyRef = useRef(false);
  const assigningRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const collections = props.collections ?? fetchedCollections;

  const notifyParentChanged = useCallback((): void => {
    props.onImported?.();
    props.onChanged?.();
  }, [props]);

  const refreshProjections = useCallback(async (): Promise<void> => {
    try {
      const [libRes, stateRes] = await Promise.all([client.library(), client.state()]);
      if (!aliveRef.current) {
        return;
      }
      if (libRes.ok) {
        const nextUsage: Record<string, AssetUsageView> = {};
        const nextAssets: Record<string, AssetSummaryView> = {};
        for (const entry of libRes.value.assets) {
          nextUsage[entry.id] = entry.usage;
          nextAssets[entry.id] = entry;
        }
        setUsageById(nextUsage);
        setLibraryAssetsById(nextAssets);
        setLibraryLoaded(true);
      }
      if (stateRes.ok) {
        const nextStateAssets: Record<string, AssetSummaryView> = {};
        for (const asset of stateRes.value.assets ?? []) {
          nextStateAssets[asset.id] = asset;
        }
        setStateAssetsById(nextStateAssets);
        setFetchedCollections(stateRes.value.collections ?? []);
        setSourceLocale(stateRes.value.project.site.sourceLocale);
      }
    } catch {
      // 网络抖动时保留现有缓存视图，避免未捕获异常。
    }
  }, [client]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([client.library(), client.state()])
      .then(([libRes, stateRes]) => {
        if (cancelled) {
          return;
        }
        if (libRes.ok) {
          const nextUsage: Record<string, AssetUsageView> = {};
          const nextAssets: Record<string, AssetSummaryView> = {};
          for (const entry of libRes.value.assets) {
            nextUsage[entry.id] = entry.usage;
            nextAssets[entry.id] = entry;
          }
          setUsageById(nextUsage);
          setLibraryAssetsById(nextAssets);
          setLibraryLoaded(true);
        }
        if (stateRes.ok) {
          const nextStateAssets: Record<string, AssetSummaryView> = {};
          for (const asset of stateRes.value.assets ?? []) {
            nextStateAssets[asset.id] = asset;
          }
          setStateAssetsById(nextStateAssets);
          setFetchedCollections(stateRes.value.collections ?? []);
          setSourceLocale(stateRes.value.project.site.sourceLocale);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client, props.assets, props.works]);

  const mergedAssets = useMemo(
    () =>
      props.assets.map(
        (asset) => libraryAssetsById[asset.id] ?? stateAssetsById[asset.id] ?? asset,
      ),
    [libraryAssetsById, props.assets, stateAssetsById],
  );

  const validAssetIdSet = useMemo(
    () => new Set(mergedAssets.map((item) => item.id)),
    [mergedAssets],
  );
  const validSelectedIds = useMemo(
    () => selectedIds.filter((id) => validAssetIdSet.has(id)),
    [selectedIds, validAssetIdSet],
  );
  const validCoverAssetId =
    coverAssetId !== null && validAssetIdSet.has(coverAssetId) ? coverAssetId : null;

  const filtered = useMemo(
    () => filterAssets(mergedAssets, query, kind, exifFilter, usageFilter, usageById),
    [exifFilter, kind, mergedAssets, query, usageById, usageFilter],
  );

  const openDetail = useCallback(
    (id: string): void => {
      const seq = ++detailSeqRef.current;
      setDetail({ phase: 'loading', assetId: id });
      void client
        .assetDetail(id)
        .then((result) => {
          if (!aliveRef.current || seq !== detailSeqRef.current) {
            return;
          }
          setDetail((current) => {
            if (current.phase === 'idle') {
              return current;
            }
            return result.ok
              ? { phase: 'ready', assetId: id, detail: result.value }
              : { phase: 'failed', errorKind: result.errorKind };
          });
        })
        .catch(() => {
          if (!aliveRef.current || seq !== detailSeqRef.current) {
            return;
          }
          setDetail((current) =>
            current.phase === 'loading' && current.assetId === id
              ? { phase: 'failed', errorKind: 'env' }
              : current,
          );
        });
    },
    [client],
  );

  const toggleSelect = useCallback((id: string, selected: boolean): void => {
    setCreateError(null);
    setSelectedIds((prev) => {
      if (selected) {
        return prev.includes(id) ? prev : [...prev, id];
      }
      return prev.filter((item) => item !== id);
    });
    if (!selected) {
      setCoverAssetId((prev) => (prev === id ? null : prev));
    }
  }, []);

  const selectAllFiltered = useCallback((): void => {
    setCreateError(null);
    setSelectedIds((prev) => {
      const seen = new Set(prev);
      const added = filtered.map((item) => item.id).filter((id) => !seen.has(id));
      return added.length === 0 ? prev : [...prev, ...added];
    });
  }, [filtered]);

  const clearSelection = useCallback((): void => {
    setSelectedIds([]);
    setCoverAssetId(null);
    setCreateError(null);
  }, []);

  const createSeries = useCallback((): void => {
    if (readOnly || validSelectedIds.length === 0 || creating || creatingRef.current) {
      return;
    }
    creatingRef.current = true;
    setCreating(true);
    setCreateError(null);
    const input =
      validCoverAssetId !== null && validSelectedIds.includes(validCoverAssetId)
        ? { kind: 'series' as const, members: validSelectedIds, coverAssetId: validCoverAssetId }
        : { kind: 'series' as const, members: validSelectedIds };
    void client
      .createWork(input)
      .then(async (result) => {
        if (!aliveRef.current) {
          return;
        }
        if (!result.ok) {
          setCreateError(result.errorKind);
          return;
        }
        setSelectedIds([]);
        setCoverAssetId(null);
        notifyParentChanged();
        await refreshProjections();
        if (aliveRef.current) {
          props.onOpenWork?.(result.value.id);
        }
      })
      .catch(() => {
        if (aliveRef.current) {
          setCreateError('env');
        }
      })
      .finally(() => {
        creatingRef.current = false;
        if (aliveRef.current) {
          setCreating(false);
        }
      });
  }, [
    client,
    creating,
    notifyParentChanged,
    props,
    readOnly,
    refreshProjections,
    validCoverAssetId,
    validSelectedIds,
  ]);

  const createSingleForIds = useCallback(
    async (assetIds: readonly string[]): Promise<boolean> => {
      if (
        readOnly ||
        !libraryLoaded ||
        assetIds.length === 0 ||
        creatingSingle ||
        creatingSingleRef.current
      ) {
        return false;
      }
      creatingSingleRef.current = true;
      setCreatingSingle(true);
      setCreateError(null);
      let createdAny = false;
      try {
        let lastCreatedId: string | null = null;
        for (const assetId of assetIds) {
          const existingId = usageById[assetId]?.singleWorkId ?? null;
          if (existingId !== null) {
            lastCreatedId = existingId;
            continue;
          }
          const created = await client.createWork({ kind: 'single', assetId });
          if (!aliveRef.current) {
            return false;
          }
          if (!created.ok) {
            setCreateError(created.errorKind);
            if (createdAny) {
              notifyParentChanged();
              await refreshProjections();
            }
            return false;
          }
          createdAny = true;
          lastCreatedId = created.value.id;
        }
        notifyParentChanged();
        await refreshProjections();
        if (aliveRef.current && assetIds.length === 1 && lastCreatedId !== null) {
          props.onOpenWork?.(lastCreatedId);
        }
        return true;
      } catch {
        if (aliveRef.current) {
          setCreateError('env');
        }
        return false;
      } finally {
        creatingSingleRef.current = false;
        if (aliveRef.current) {
          setCreatingSingle(false);
        }
      }
    },
    [
      client,
      creatingSingle,
      libraryLoaded,
      notifyParentChanged,
      props,
      readOnly,
      refreshProjections,
      usageById,
    ],
  );

  const createSingle = useCallback(
    (targetAssetId?: string): void => {
      const ids = targetAssetId !== undefined ? [targetAssetId] : validSelectedIds;
      void createSingleForIds(ids).then((ok) => {
        if (ok && aliveRef.current && targetAssetId === undefined) {
          setSelectedIds([]);
          setCoverAssetId(null);
        }
      });
    },
    [createSingleForIds, validSelectedIds],
  );

  const createSingleAsset = useCallback(
    (assetId: string): void => {
      void createSingleForIds([assetId]);
    },
    [createSingleForIds],
  );

  const rescanExif = useCallback((): void => {
    if (readOnly || rescanState.phase === 'running' || rescanBusyRef.current) {
      return;
    }
    rescanBusyRef.current = true;
    setRescanState({ phase: 'running' });
    void client
      .rescanAssetsExif()
      .then(async (result) => {
        if (!aliveRef.current) {
          return;
        }
        if (result.ok) {
          setRescanState({ phase: 'done', result: result.value });
          notifyParentChanged();
          await refreshProjections();
        } else {
          setRescanState({ phase: 'failed', errorKind: result.errorKind });
        }
      })
      .catch(() => {
        if (aliveRef.current) {
          setRescanState({ phase: 'failed', errorKind: 'env' });
        }
      })
      .finally(() => {
        rescanBusyRef.current = false;
      });
  }, [client, notifyParentChanged, readOnly, refreshProjections, rescanState.phase]);

  const assignToCollection = useCallback(
    async (collectionId: string): Promise<void> => {
      if (
        readOnly ||
        !libraryLoaded ||
        validSelectedIds.length === 0 ||
        assigning ||
        assigningRef.current
      ) {
        return;
      }
      const target = collections.find((item) => item.id === collectionId);
      if (target === undefined) {
        return;
      }
      assigningRef.current = true;
      setAssigning(true);
      setAssignError(null);
      setAssignMessage(null);
      let createdAny = false;
      try {
        const workIds: string[] = [];
        for (const assetId of validSelectedIds) {
          const existingId = usageById[assetId]?.singleWorkId ?? null;
          if (existingId !== null) {
            workIds.push(existingId);
            continue;
          }
          const created = await client.createWork({ kind: 'single', assetId });
          if (!aliveRef.current) {
            return;
          }
          if (!created.ok) {
            setAssignError(created.errorKind);
            if (createdAny) {
              notifyParentChanged();
              await refreshProjections();
            }
            return;
          }
          createdAny = true;
          workIds.push(created.value.id);
        }
        const merged = [...target.workIds];
        for (const id of workIds) {
          if (!merged.includes(id)) {
            merged.push(id);
          }
        }
        const saved = await client.saveCollection(target.id, { workIds: merged });
        if (!aliveRef.current) {
          return;
        }
        if (!saved.ok) {
          setAssignError(saved.errorKind);
          if (createdAny) {
            notifyParentChanged();
            await refreshProjections();
          }
          return;
        }
        setPickerOpen(false);
        setSelectedIds([]);
        setCoverAssetId(null);
        setAssignMessage(
          interpolate(pickText(EXTRA_TEXT).pickerDone, {
            count: workIds.length,
            name: target.name,
          }),
        );
        notifyParentChanged();
        await refreshProjections();
      } catch {
        if (aliveRef.current) {
          setAssignError('env');
        }
      } finally {
        assigningRef.current = false;
        if (aliveRef.current) {
          setAssigning(false);
        }
      }
    },
    [
      assigning,
      client,
      collections,
      libraryLoaded,
      notifyParentChanged,
      readOnly,
      refreshProjections,
      usageById,
      validSelectedIds,
    ],
  );

  const saveAssetMeta = useCallback(
    async (
      assetId: string,
      patch: { readonly locationNameText: string; readonly captionText: string },
    ): Promise<ApiResult<SavePayload>> => {
      if (readOnly) {
        return { ok: false, errorKind: 'readonly' };
      }
      const current = mergedAssets.find((item) => item.id === assetId);
      const nextText: Record<string, string> = {};
      if (current?.text !== undefined) {
        for (const [key, value] of Object.entries(current.text)) {
          if (typeof value === 'string') {
            nextText[key] = value;
          }
        }
      }
      if (patch.captionText.trim().length > 0) {
        nextText[sourceLocale] = patch.captionText.trim();
      } else {
        delete nextText[sourceLocale];
      }
      const nextLocation: Record<string, string> = {};
      if (current?.locationName !== undefined) {
        for (const [key, value] of Object.entries(current.locationName)) {
          if (typeof value === 'string') {
            nextLocation[key] = value;
          }
        }
      }
      if (patch.locationNameText.trim().length > 0) {
        nextLocation[sourceLocale] = patch.locationNameText.trim();
      } else {
        delete nextLocation[sourceLocale];
      }
      try {
        const result = await client.saveAsset(assetId, {
          text: nextText,
          locationName: nextLocation,
        });
        if (result.ok && aliveRef.current) {
          notifyParentChanged();
          await refreshProjections();
          const refreshed = await client.assetDetail(assetId).catch(() => null);
          if (aliveRef.current && refreshed !== null && refreshed.ok) {
            setDetail({ phase: 'ready', assetId, detail: refreshed.value });
          }
        }
        return result;
      } catch {
        return { ok: false, errorKind: 'env' };
      }
    },
    [client, mergedAssets, notifyParentChanged, readOnly, refreshProjections, sourceLocale],
  );

  const updateAssetCulling = useCallback(
    (assetId: string, patch: CullingPatch): void => {
      if (readOnly) {
        return;
      }
      const seq = ++nextCullingSeqRef.current;
      cullingSeqRef.current.set(assetId, seq);
      const prevEntry = libraryAssetsById[assetId];
      const current = prevEntry ?? mergedAssets.find((a) => a.id === assetId);
      if (current === undefined) {
        return;
      }
      setLibraryAssetsById((prev) => ({ ...prev, [assetId]: { ...current, ...patch } }));
      void client
        .saveAsset(assetId, patch)
        .then(async (result) => {
          if (!aliveRef.current) {
            return;
          }
          if (result.ok) {
            notifyParentChanged();
            await refreshProjections();
          } else {
            if (cullingSeqRef.current.get(assetId) === seq) {
              setLibraryAssetsById((prev) => {
                const next = { ...prev };
                if (prevEntry === undefined) {
                  delete next[assetId];
                } else {
                  next[assetId] = prevEntry;
                }
                return next;
              });
            }
            setCreateError(result.errorKind);
            await refreshProjections();
          }
        })
        .catch(() => {
          if (!aliveRef.current) {
            return;
          }
          if (cullingSeqRef.current.get(assetId) === seq) {
            setLibraryAssetsById((prev) => {
              const next = { ...prev };
              if (prevEntry === undefined) {
                delete next[assetId];
              } else {
                next[assetId] = prevEntry;
              }
              return next;
            });
          }
          setCreateError('env');
        });
    },
    [client, libraryAssetsById, mergedAssets, notifyParentChanged, readOnly, refreshProjections],
  );

  return (
    <LibraryView
      assets={mergedAssets}
      assignError={assignError}
      assignMessage={assignMessage}
      assigningCollection={assigning}
      collectionPickerOpen={pickerOpen}
      collections={collections}
      coverAssetId={validCoverAssetId}
      createError={createError}
      creating={creating}
      creatingSingle={creatingSingle}
      detail={detail}
      exifFilter={exifFilter}
      filtered={filtered}
      hideDesktopReveal={
        !(
          runtime.runtimeMode === 'desktop' &&
          typeof window !== 'undefined' &&
          window.psbDesktop?.revealInFolder !== undefined
        )
      }
      kind={kind}
      onAssignToCollection={(collectionId) => {
        void assignToCollection(collectionId);
      }}
      onClearSelection={clearSelection}
      onCloseCollectionPicker={() => setPickerOpen(false)}
      onCloseDetail={() => {
        detailSeqRef.current += 1;
        setDetail({ phase: 'idle' });
      }}
      onCoverChange={setCoverAssetId}
      onCreateSeries={createSeries}
      onCreateSingle={createSingle}
      onCreateSingleAsset={createSingleAsset}
      libraryLoaded={libraryLoaded}
      onExifFilterChange={setExifFilter}
      onKindChange={setKind}
      onOpen={openDetail}
      onOpenCollectionPicker={() => {
        setAssignError(null);
        setPickerOpen(true);
      }}
      onQueryChange={setQuery}
      onRescanExif={rescanExif}
      onReveal={(assetPath) => {
        if (typeof window !== 'undefined') {
          void window.psbDesktop?.revealInFolder(assetPath).catch(() => undefined);
        }
      }}
      onSaveAssetMeta={saveAssetMeta}
      onUpdateCulling={updateAssetCulling}
      onSelectAllFiltered={selectAllFiltered}
      onToggleSelect={toggleSelect}
      onUsageFilterChange={setUsageFilter}
      query={query}
      readOnly={readOnly}
      rescanState={rescanState}
      selectedIds={validSelectedIds}
      sourceLocale={sourceLocale}
      usageById={usageById}
      usageFilter={usageFilter}
      works={props.works}
    />
  );
}

export interface LibraryViewProps {
  readonly query: string;
  readonly onQueryChange: (value: string) => void;
  readonly kind: LibraryKindFilter;
  readonly onKindChange: (value: LibraryKindFilter) => void;
  readonly exifFilter?: LibraryExifFilter;
  readonly onExifFilterChange?: (value: LibraryExifFilter) => void;
  readonly usageFilter?: LibraryUsageFilter;
  readonly onUsageFilterChange?: (value: LibraryUsageFilter) => void;
  readonly assets: readonly AssetSummaryView[];
  readonly filtered: readonly AssetSummaryView[];
  readonly usageById: Readonly<Record<string, AssetUsageView>>;
  readonly sourceLocale?: string;
  readonly onOpen: (id: string) => void;
  readonly detail: LibraryDetailState;
  readonly onCloseDetail: () => void;
  readonly works: readonly WorkSummaryView[];
  readonly selectedIds: readonly string[];
  readonly onToggleSelect: (id: string, selected: boolean) => void;
  readonly onSelectAllFiltered: () => void;
  readonly coverAssetId: string | null;
  readonly onCoverChange: (id: string | null) => void;
  readonly onCreateSeries: () => void;
  readonly onCreateSingle?: (assetId?: string) => void;
  readonly onCreateSingleAsset?: (assetId: string) => void;
  readonly libraryLoaded?: boolean;
  readonly onDeleteAsset?: (assetId: string) => void;
  readonly creating: boolean;
  readonly creatingSingle?: boolean;
  readonly createError: ErrorKind | null;
  readonly onClearSelection: () => void;
  readonly onReveal?: (assetPath: string) => void;
  readonly hideDesktopReveal?: boolean;
  readonly rescanState?: LibraryRescanState;
  readonly onRescanExif?: () => void;
  readonly collections?: readonly CollectionSummaryView[];
  readonly collectionPickerOpen?: boolean;
  readonly onOpenCollectionPicker?: () => void;
  readonly onCloseCollectionPicker?: () => void;
  readonly onAssignToCollection?: (collectionId: string) => void;
  readonly assigningCollection?: boolean;
  readonly assignMessage?: string | null;
  readonly assignError?: ErrorKind | null;
  readonly readOnly?: boolean;
  readonly onNavigateToWorks?: () => void;
  readonly onSaveAssetMeta?: (
    assetId: string,
    patch: { readonly locationNameText: string; readonly captionText: string },
  ) => Promise<ApiResult<SavePayload>>;
  readonly onUpdateCulling?: (assetId: string, patch: CullingPatch) => void;
}

export function LibraryView(props: LibraryViewProps): ReactElement {
  const [batchMode, setBatchMode] = useState(false);
  const [inspectorDirty, setInspectorDirty] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [chosenCollectionId, setChosenCollectionId] = useState('');
  const hostTabsRef = useRef<HTMLDivElement>(null);
  useTablistKeyboard(hostTabsRef);
  const lang = useUiLanguage();
  const extra = pickText(EXTRA_TEXT, lang);
  const copy = u3Copy(lang);
  const readOnly = props.readOnly ?? false;
  const usageFilter = props.usageFilter ?? 'all';
  const rescanState = props.rescanState ?? { phase: 'idle' };
  const collections = props.collections ?? [];

  const workTitles = useMemo(() => {
    const map = new Map<string, string>();
    for (const work of props.works) {
      map.set(work.id, work.title);
    }
    return map;
  }, [props.works]);

  const activeLightboxIndex =
    lightboxIndex !== null && lightboxIndex >= 0 && lightboxIndex < props.filtered.length
      ? lightboxIndex
      : null;

  const selectedSet = useMemo(() => new Set(props.selectedIds), [props.selectedIds]);
  const filteredIdSet = useMemo(
    () => new Set(props.filtered.map((item) => item.id)),
    [props.filtered],
  );
  const hiddenSelectedCount = useMemo(
    () => props.selectedIds.filter((id) => !filteredIdSet.has(id)).length,
    [filteredIdSet, props.selectedIds],
  );

  const detailAssetId =
    props.detail.phase === 'loading' || props.detail.phase === 'ready'
      ? props.detail.assetId
      : null;
  const activeDetailAsset =
    detailAssetId === null ? undefined : props.assets.find((item) => item.id === detailAssetId);

  const hasFilters = props.query.trim().length > 0 || props.kind !== 'all' || usageFilter !== 'all';

  const resetFilters = (): void => {
    props.onQueryChange('');
    props.onKindChange('all');
    props.onUsageFilterChange?.('all');
    props.onExifFilterChange?.('all');
  };

  const lightboxNode =
    activeLightboxIndex !== null && typeof document !== 'undefined'
      ? createPortal(
          <LibraryNativeLightbox
            assets={props.filtered}
            creatingSingle={props.creatingSingle ?? false}
            index={activeLightboxIndex}
            libraryLoaded={props.libraryLoaded !== false}
            onClose={() => setLightboxIndex(null)}
            onCreateSingle={
              props.onCreateSingleAsset !== undefined
                ? props.onCreateSingleAsset
                : props.onCreateSingle !== undefined
                  ? (assetId) => {
                      props.onCreateSingle?.(assetId);
                    }
                  : undefined
            }
            onDeleteAsset={props.onDeleteAsset}
            onNext={() => setLightboxIndex((activeLightboxIndex + 1) % props.filtered.length)}
            onPrev={() =>
              setLightboxIndex(
                (activeLightboxIndex - 1 + props.filtered.length) % props.filtered.length,
              )
            }
            onRescanExif={props.onRescanExif}
            onToggleSelect={props.onToggleSelect}
            onUpdateCulling={props.onUpdateCulling}
            readOnly={readOnly}
            rescanRunning={rescanState.phase === 'running'}
            selectedIds={selectedSet}
            usageById={props.usageById}
          />,
          document.body,
        )
      : null;

  const pickerNode =
    (props.collectionPickerOpen ?? false) && typeof document !== 'undefined'
      ? createPortal(
          <CollectionPickerDialog
            assigning={props.assigningCollection ?? false}
            chosenCollectionId={chosenCollectionId}
            collections={collections}
            count={props.selectedIds.length}
            errorKind={props.assignError ?? null}
            extra={extra}
            onChoose={setChosenCollectionId}
            onClose={() => props.onCloseCollectionPicker?.()}
            onConfirm={() => {
              if (chosenCollectionId.length > 0) {
                props.onAssignToCollection?.(chosenCollectionId);
              }
            }}
            readOnly={readOnly}
          />,
          document.body,
        )
      : null;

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
            {props.onNavigateToWorks !== undefined ? (
              <button
                aria-selected="false"
                className="media-seg-btn"
                data-psb="media-tab-works"
                onClick={props.onNavigateToWorks}
                role="tab"
                type="button"
              >
                <span>{extra.worksTab}</span>
                <span className="media-seg-cnt">{props.works.length}</span>
              </button>
            ) : (
              <a
                aria-selected="false"
                className="media-seg-btn"
                data-psb="media-tab-works"
                href={mediaRouteHash('works')}
                role="tab"
              >
                <span>{extra.worksTab}</span>
                <span className="media-seg-cnt">{props.works.length}</span>
              </a>
            )}
            <button
              aria-selected="true"
              className="media-seg-btn"
              data-psb="media-tab-library"
              role="tab"
              type="button"
            >
              <span>{extra.libraryTab}</span>
              <span className="media-seg-cnt">{props.assets.length}</span>
            </button>
          </div>

          <Select
            className="media-filter-select"
            dataPsb="library-filter-usage"
            label={extra.usageFilterLabel}
            onValueChange={(nextValue) =>
              props.onUsageFilterChange?.(nextValue as LibraryUsageFilter)
            }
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
            dataPsb="library-filter-kind"
            label={extra.kindFilterLabel}
            onValueChange={(nextValue) => props.onKindChange(nextValue as LibraryKindFilter)}
            options={[
              { value: 'all', label: extra.kindAll },
              { value: 'image', label: extra.kindPhoto },
              { value: 'video', label: extra.kindVideo },
            ]}
            size="sm"
            value={props.kind}
            variant="pill"
          />

          <span className="media-search-wrap">
            <span aria-hidden="true" className="media-search-icon">
              <SearchIcon size={14} />
            </span>
            <input
              aria-label={messages.library.searchPlaceholder}
              className="field-input media-search-input"
              data-psb="library-search"
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                props.onQueryChange(event.target.value)
              }
              placeholder={messages.library.searchPlaceholder}
              type="search"
              value={props.query}
            />
          </span>
        </div>

        <div className="tb-cluster">
          {props.onRescanExif !== undefined ? (
            <button
              className="btn btn-sm"
              data-psb="library-rescan-exif"
              disabled={readOnly || rescanState.phase === 'running' || props.assets.length === 0}
              onClick={props.onRescanExif}
              type="button"
            >
              <ApertureIcon size={14} />
              <span>
                {rescanState.phase === 'running'
                  ? messages.library.rescanningExif
                  : messages.library.rescanExif}
              </span>
            </button>
          ) : null}

          {props.selectedIds.length > 0 ? (
            <>
              <button
                className="btn btn-sm"
                data-psb="library-create-series"
                disabled={readOnly || props.creating}
                onClick={props.onCreateSeries}
                type="button"
              >
                <PlusIcon size={14} />
                <span>
                  {props.creating
                    ? messages.library.creating
                    : `${extra.batchCreateSeries} (${props.selectedIds.length})`}
                </span>
              </button>
              <a className="btn btn-sm" data-psb="library-import-link" href={routeToHash('import')}>
                <ImportIcon size={14} />
                <span>{messages.works.importAction}</span>
              </a>
            </>
          ) : (
            <>
              <button
                aria-pressed={batchMode}
                className="btn btn-sm"
                data-psb="library-batch-toggle"
                disabled={props.assets.length === 0}
                onClick={() => setBatchMode((prev) => !prev)}
                type="button"
              >
                <CheckIcon size={14} />
                <span>{batchMode ? extra.batchExit : extra.batchCreateSeries}</span>
              </button>
              <a
                className={
                  props.assets.length === 0 ||
                  batchMode ||
                  props.selectedIds.length > 0 ||
                  inspectorDirty
                    ? 'btn btn-sm'
                    : 'btn btn-primary btn-sm'
                }
                data-psb="library-import-link"
                href={routeToHash('import')}
              >
                <ImportIcon size={14} />
                <span>{messages.works.importAction}</span>
              </a>
            </>
          )}
        </div>
      </div>

      {readOnly ? (
        <div className="media-readonly-banner" data-psb="library-readonly-banner" role="status">
          <span>{copy.common.readonlyBanner}</span>
        </div>
      ) : null}

      {rescanState.phase === 'done' ? (
        <div
          className="media-notice-banner"
          data-psb="library-rescan-result"
          data-tone="ok"
          role="status"
        >
          <span>
            {interpolate(messages.library.rescanExifDone, {
              scanned: rescanState.result.scanned,
              updated: rescanState.result.updated,
              skipped: rescanState.result.skipped,
              failed: rescanState.result.failed,
            })}
          </span>
        </div>
      ) : rescanState.phase === 'failed' ? (
        <div
          className="media-notice-banner"
          data-psb="library-rescan-result"
          data-tone="error"
          role="alert"
        >
          <span>{`${messages.library.rescanExifFailed}${messages.app.colon}${errorKindLabels[rescanState.errorKind]}`}</span>
        </div>
      ) : null}

      {props.assignMessage !== undefined && props.assignMessage !== null ? (
        <div
          className="media-notice-banner"
          data-psb="library-assign-banner"
          data-tone="ok"
          role="status"
        >
          <span>{props.assignMessage}</span>
        </div>
      ) : null}

      {props.createError !== null ? (
        <div
          className="media-notice-banner"
          data-psb="library-create-error"
          data-tone="error"
          role="alert"
        >
          <span>{`${messages.library.createFailed}${messages.app.colon}${errorKindLabels[props.createError]}`}</span>
        </div>
      ) : null}

      <div
        className="media-workspace-body"
        data-has-inspector={props.detail.phase !== 'idle' ? 'true' : 'false'}
      >
        <div className="media-scroll-area" data-psb="library-page">
          {props.assets.length === 0 ? (
            <div className="media-empty-state" data-psb="library-empty">
              <p className="media-empty-title">{messages.library.emptyTitle}</p>
              <p className="media-empty-desc">{messages.library.emptyDescription}</p>
              <a
                className="btn btn-primary"
                data-psb="empty-state-action"
                href={routeToHash('import')}
              >
                <ImportIcon size={14} />
                <span>{messages.works.importAction}</span>
              </a>
            </div>
          ) : props.filtered.length === 0 ? (
            <div className="media-empty-state" data-psb="library-no-match">
              <p className="media-empty-title">{extra.noMatchTitle}</p>
              <p className="media-empty-desc">{extra.noMatchDesc}</p>
              {hasFilters ? (
                <button className="btn btn-sm" onClick={resetFilters} type="button">
                  {extra.clearFilters}
                </button>
              ) : null}
            </div>
          ) : (
            <ul
              className="library-grid"
              data-batch-mode={batchMode || props.selectedIds.length > 0 ? 'true' : 'false'}
              data-psb="library-grid"
            >
              {props.filtered.map((asset, index) => {
                const selected = selectedSet.has(asset.id);
                const usage = props.usageById[asset.id];
                const used = usage !== undefined && isUsed(usage);
                const active =
                  (props.detail.phase === 'loading' || props.detail.phase === 'ready') &&
                  props.detail.assetId === asset.id;
                const title = asset.title || fileNameOf(asset.path);
                const usageTag =
                  usage === undefined
                    ? extra.tagUnused
                    : usage.seriesWorkIds.length > 0
                      ? interpolate(extra.tagUsedSeries, { count: usage.seriesWorkIds.length })
                      : usage.singleWorkId !== null
                        ? extra.tagUsedSingle
                        : extra.tagUnused;

                return (
                  <li
                    className="media-card"
                    data-active={active ? 'true' : 'false'}
                    data-checked={selected ? 'true' : 'false'}
                    data-psb="library-card"
                    data-psb-id={asset.id}
                    key={asset.id}
                  >
                    <div className="media-card-frame">
                      <button
                        aria-label={selected ? extra.unselectPhoto : extra.selectPhoto}
                        aria-pressed={selected}
                        className="media-card-check"
                        data-psb="library-card-check"
                        onClick={() => props.onToggleSelect(asset.id, !selected)}
                        title={selected ? extra.unselectPhoto : extra.selectPhoto}
                        type="button"
                      >
                        <CheckIcon size={12} />
                      </button>

                      <button
                        aria-label={`${extra.lightboxAria}: ${title}`}
                        className="media-card-thumb-btn"
                        data-psb="library-card-thumb"
                        onClick={() => setLightboxIndex(index)}
                        title={title}
                        type="button"
                      >
                        <ContactThumb asset={asset} title={title} />
                      </button>

                      {props.coverAssetId === asset.id ? (
                        <span className="media-card-corner">{extra.coverBadge}</span>
                      ) : asset.mime.startsWith('video/') ? (
                        <span
                          className="media-card-corner"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                        >
                          <PlayIcon filled size={12} />
                          <span>{extra.videoBadge}</span>
                        </span>
                      ) : null}
                    </div>

                    <div className="media-card-foot">
                      <button
                        className="media-card-title-btn"
                        data-psb="library-card-open"
                        onClick={() => props.onOpen(asset.id)}
                        title={title}
                        type="button"
                      >
                        {title}
                      </button>
                      <span className="media-card-tag" data-used={used ? 'true' : 'false'}>
                        {usageTag}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {props.selectedIds.length > 0 ? (
            <div
              aria-label={messages.library.createSeriesBarLabel}
              className="media-batch-dock"
              data-psb="library-selection-bar"
              role="region"
            >
              <span className="media-batch-count">
                {hiddenSelectedCount > 0
                  ? interpolate(messages.library.selectedHidden, {
                      count: props.selectedIds.length,
                      hidden: hiddenSelectedCount,
                    })
                  : interpolate(extra.batchSelectedCount, { count: props.selectedIds.length })}
              </span>
              <button
                className="btn btn-primary btn-sm"
                data-psb="library-batch-create-series"
                disabled={readOnly || props.creating}
                onClick={props.onCreateSeries}
                type="button"
              >
                <PlusIcon size={14} />
                <span>{props.creating ? messages.library.creating : extra.batchCreateSeries}</span>
              </button>
              {props.onCreateSingle !== undefined ? (
                <button
                  className="btn btn-sm"
                  data-psb="library-batch-create-single"
                  disabled={
                    readOnly || (props.creatingSingle ?? false) || props.libraryLoaded === false
                  }
                  onClick={() => props.onCreateSingle?.()}
                  type="button"
                >
                  <span>{props.creatingSingle ? extra.creatingSingle : extra.createSingle}</span>
                </button>
              ) : null}
              {props.onOpenCollectionPicker !== undefined && collections.length > 0 ? (
                <button
                  className="btn btn-sm"
                  data-psb="library-batch-assign-collection"
                  disabled={readOnly || props.libraryLoaded === false}
                  onClick={props.onOpenCollectionPicker}
                  type="button"
                >
                  <CollectionIcon size={14} />
                  <span>{extra.assignCollection}</span>
                </button>
              ) : null}
              <button
                className="btn btn-sm"
                data-psb="library-select-all"
                onClick={props.onSelectAllFiltered}
                type="button"
              >
                <span>{copy.media.selectAll}</span>
              </button>
              <button
                className="btn btn-sm"
                data-psb="library-clear-selection"
                onClick={() => {
                  props.onClearSelection();
                  setBatchMode(false);
                }}
                type="button"
              >
                <span>{copy.media.clearSelection}</span>
              </button>
            </div>
          ) : null}
        </div>

        {props.detail.phase !== 'idle' ? (
          <LibraryInspectorPane
            asset={activeDetailAsset}
            coverAssetId={props.coverAssetId}
            detail={props.detail}
            extra={extra}
            hideDesktopReveal={props.hideDesktopReveal ?? false}
            key={`${detailAssetId ?? props.detail.phase}-${props.sourceLocale ?? 'zh-CN'}`}
            onClose={props.onCloseDetail}
            onCoverChange={props.onCoverChange}
            onDirtyChange={setInspectorDirty}
            onOpenLightbox={() => {
              if (activeDetailAsset !== undefined) {
                const idx = props.filtered.findIndex((item) => item.id === activeDetailAsset.id);
                if (idx >= 0) {
                  setLightboxIndex(idx);
                }
              }
            }}
            onReveal={props.onReveal}
            onSaveAssetMeta={props.onSaveAssetMeta}
            onDeleteAsset={props.onDeleteAsset}
            readOnly={readOnly}
            selected={activeDetailAsset !== undefined && selectedSet.has(activeDetailAsset.id)}
            sourceLocale={props.sourceLocale ?? 'zh-CN'}
            workTitles={workTitles}
          />
        ) : null}
      </div>

      {lightboxNode}
      {pickerNode}
    </div>
  );
}

function ContactThumb(props: {
  readonly asset: AssetSummaryView;
  readonly title: string;
}): ReactElement {
  const lang = useUiLanguage();
  const extra = pickText(EXTRA_TEXT, lang);
  const store = useContext(ImageStoreContext);
  const isVideo = props.asset.mime.startsWith('video/');
  const url = useSafeAssetImageUrl(isVideo ? null : props.asset.id, 480);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const retriedAssetKeyRef = useRef<string | null>(null);

  if (isVideo) {
    return (
      <span className="media-card-placeholder" data-image="video">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <PlayIcon filled size={12} />
          <span>{extra.videoBadge}</span>
        </span>
      </span>
    );
  }
  if (url === null || failedUrl === url) {
    return (
      <span className="media-card-placeholder" data-image="placeholder">
        <PhotoIcon size={20} />
      </span>
    );
  }
  return (
    <img
      alt={props.title}
      decoding="async"
      loading="lazy"
      onError={() => {
        setFailedUrl(url);
        if (store !== null && typeof store.invalidateAsset === 'function') {
          const rev = store.getAssetRevision?.(props.asset.id) ?? 0;
          const retryKey = `${props.asset.id}:${String(rev)}`;
          if (retriedAssetKeyRef.current !== retryKey) {
            retriedAssetKeyRef.current = retryKey;
            store.invalidateAsset(props.asset.id);
          }
        }
      }}
      src={url}
    />
  );
}

function LibraryInspectorPane(props: {
  readonly detail: LibraryDetailState;
  readonly asset: AssetSummaryView | undefined;
  readonly sourceLocale: string;
  readonly workTitles: ReadonlyMap<string, string>;
  readonly hideDesktopReveal: boolean;
  readonly readOnly: boolean;
  readonly selected: boolean;
  readonly coverAssetId: string | null;
  readonly extra: LibraryExtraText;
  readonly onClose: () => void;
  readonly onOpenLightbox: () => void;
  readonly onCoverChange: (id: string | null) => void;
  readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
  readonly onReveal?: ((assetPath: string) => void) | undefined;
  readonly onDeleteAsset?: ((assetId: string) => void) | undefined;
  readonly onSaveAssetMeta?:
    | ((
        assetId: string,
        patch: { readonly locationNameText: string; readonly captionText: string },
      ) => Promise<ApiResult<SavePayload>>)
    | undefined;
}): ReactElement {
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const readyDetail = props.detail.phase === 'ready' ? props.detail.detail : null;
  const serverLocation =
    pickLocalizedText(props.asset?.locationName, props.sourceLocale) ||
    pickLocalizedText(readyDetail?.locationName, props.sourceLocale);
  const serverCaption =
    pickLocalizedText(props.asset?.text, props.sourceLocale) ||
    pickLocalizedText(readyDetail?.text, props.sourceLocale);
  const [locationDraftOverride, setLocationDraftOverride] = useState<string | null>(null);
  const [captionDraftOverride, setCaptionDraftOverride] = useState<string | null>(null);
  const locationDraft = locationDraftOverride ?? serverLocation;
  const captionDraft = captionDraftOverride ?? serverCaption;
  const metaDirty = locationDraft !== serverLocation || captionDraft !== serverCaption;
  const onDetailDirtyChange = props.onDirtyChange;
  useEffect(() => {
    onDetailDirtyChange?.(metaDirty);
    return () => {
      onDetailDirtyChange?.(false);
    };
  }, [metaDirty, onDetailDirtyChange]);
  const [savingMeta, setSavingMeta] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const detailAliveRef = useRef(true);
  const savingMetaRef = useRef(false);

  useEffect(() => {
    detailAliveRef.current = true;
    return () => {
      detailAliveRef.current = false;
    };
  }, []);
  const previewAssetId =
    props.detail.phase === 'ready'
      ? props.detail.detail.id
      : props.detail.phase === 'loading'
        ? props.detail.assetId
        : null;
  const isVideo = (
    props.detail.phase === 'ready' ? props.detail.detail.mime : (props.asset?.mime ?? '')
  ).startsWith('video/');
  const previewUrl = useSafeAssetImageUrl(isVideo ? null : previewAssetId, 960);

  if (props.detail.phase === 'loading') {
    return (
      <aside className="media-detail-pane" data-psb="library-detail">
        <div className="media-detail-head">
          <h2 className="media-detail-title">{messages.library.detailHeading}</h2>
          <button className="btn btn-sm" onClick={props.onClose} type="button">
            {copy.common.close}
          </button>
        </div>
        <p className="media-empty-desc" role="status">
          {messages.library.detailLoading}
        </p>
      </aside>
    );
  }

  if (props.detail.phase === 'failed') {
    return (
      <aside className="media-detail-pane" data-psb="library-detail">
        <div className="media-detail-head">
          <h2 className="media-detail-title">{messages.library.detailLoadFailed}</h2>
          <button className="btn btn-sm" onClick={props.onClose} type="button">
            {copy.common.close}
          </button>
        </div>
        <p className="media-empty-desc" role="alert">
          {errorKindLabels[props.detail.errorKind]}
        </p>
      </aside>
    );
  }

  if (props.detail.phase !== 'ready') {
    return <aside className="media-detail-pane" data-psb="library-detail" />;
  }

  const info = props.detail.detail;
  const effectiveExif = props.asset?.exif ?? info.exif;
  const hasExif = effectiveExif !== undefined && effectiveExif !== null && effectiveExif.readOk;
  const exifRows = hasExif ? buildExifRows(effectiveExif, '—') : [];
  const rawAssetParams =
    props.asset?.params !== undefined && props.asset.params.length > 0
      ? props.asset.params
      : (info.params ?? props.asset?.params ?? []);
  const assetParams = hasExif
    ? dedupeExifExtraParams(rawAssetParams, exifRows, '—')
    : rawAssetParams;
  const exifLabels: Readonly<Record<ExifDisplayFieldKey, string>> = {
    capturedAt: messages.library.exifCapturedAt,
    camera: messages.library.exifCamera,
    lens: messages.library.exifLens,
    focalLength: messages.library.exifFocalLength,
    aperture: messages.library.exifAperture,
    shutter: messages.library.exifShutter,
    iso: messages.library.exifIso,
  };
  const unused = info.usage.singleWorkId === null && info.usage.seriesWorkIds.length === 0;

  const handleMetaSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (
      props.readOnly ||
      savingMeta ||
      savingMetaRef.current ||
      props.onSaveAssetMeta === undefined
    ) {
      return;
    }
    savingMetaRef.current = true;
    setSavingMeta(true);
    setSaveMessage(null);
    void props
      .onSaveAssetMeta(info.id, { locationNameText: locationDraft, captionText: captionDraft })
      .then((res) => {
        if (!detailAliveRef.current) {
          return;
        }
        if (res.ok) {
          setLocationDraftOverride(null);
          setCaptionDraftOverride(null);
        }
        setSaveMessage(res.ok ? copy.common.saved : errorKindLabels[res.errorKind]);
      })
      .catch(() => {
        if (detailAliveRef.current) {
          setSaveMessage(errorKindLabels.env);
        }
      })
      .finally(() => {
        savingMetaRef.current = false;
        if (detailAliveRef.current) {
          setSavingMeta(false);
        }
      });
  };

  return (
    <aside className="media-detail-pane" data-psb="library-detail">
      <div className="media-detail-head">
        <h2 className="media-detail-title" title={info.title || fileNameOf(info.path)}>
          {info.title || fileNameOf(info.path)}
        </h2>
        <button className="btn btn-sm" onClick={props.onClose} type="button">
          {copy.common.close}
        </button>
      </div>

      <div className="media-detail-preview">
        {previewUrl !== null ? (
          <img alt={info.title || fileNameOf(info.path)} src={previewUrl} />
        ) : (
          <span className="media-card-placeholder">
            <PhotoIcon size={24} />
          </span>
        )}
        <button
          aria-label={copy.media.zoomPhoto}
          className="icon-btn icon-btn-sm media-detail-zoom"
          onClick={props.onOpenLightbox}
          title={copy.media.zoomPhoto}
          type="button"
        >
          <ZoomInIcon size={14} />
        </button>
      </div>

      <div className="media-detail-actions">
        {props.selected ? (
          <button
            className="btn btn-sm"
            disabled={props.readOnly}
            onClick={() => props.onCoverChange(props.coverAssetId === info.id ? null : info.id)}
            type="button"
          >
            {props.coverAssetId === info.id ? props.extra.coverBadge : props.extra.setAsCover}
          </button>
        ) : null}
        {!props.hideDesktopReveal && props.onReveal !== undefined ? (
          <button
            className="btn btn-sm"
            data-psb="library-reveal"
            onClick={() => props.onReveal?.(info.path)}
            type="button"
          >
            <FolderIcon size={14} />
            <span>{messages.library.revealInFolder}</span>
          </button>
        ) : null}
        {unused && props.onDeleteAsset !== undefined ? (
          <button
            className="btn btn-danger btn-sm"
            disabled={props.readOnly}
            onClick={() => props.onDeleteAsset?.(info.id)}
            type="button"
          >
            <TrashIcon size={14} />
            <span>{props.extra.deleteUnusedBtn}</span>
          </button>
        ) : null}
      </div>

      {unused && props.onDeleteAsset === undefined ? (
        <p className="media-empty-desc">{props.extra.rawDeleteNote}</p>
      ) : null}

      <div className="media-detail-section">
        <span className="media-detail-label">{messages.library.usageHeading}</span>
        {unused ? (
          <p className="media-empty-desc">{messages.library.usageNone}</p>
        ) : (
          <ul className="media-usage-list">
            {info.usage.singleWorkId !== null ? (
              <li>
                <a className="media-usage-link" href={workEditorHash(info.usage.singleWorkId)}>
                  <span>
                    {props.workTitles.get(info.usage.singleWorkId) || copy.common.untitledWork}
                  </span>
                  <ChevronRightIcon size={14} />
                </a>
              </li>
            ) : null}
            {info.usage.seriesWorkIds.map((seriesId) => (
              <li key={seriesId}>
                <a className="media-usage-link" href={workEditorHash(seriesId)}>
                  <span>{props.workTitles.get(seriesId) || copy.common.untitledWork}</span>
                  <ChevronRightIcon size={14} />
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="media-detail-section">
        <span className="media-detail-label">{copy.media.techSummaryLabel}</span>
        <dl className="media-detail-kv">
          <dt>{messages.library.detailLabels.dimensions}</dt>
          <dd>{formatDimensions(info.width, info.height) || '—'}</dd>
          {exifRows.length === 0 ? (
            <div style={{ display: 'contents' }}>
              <dt>EXIF</dt>
              <dd>{copy.media.techNoExif}</dd>
            </div>
          ) : (
            exifRows.map((row) => (
              <div key={row.key} style={{ display: 'contents' }}>
                <dt>{exifLabels[row.key]}</dt>
                <dd>{row.value}</dd>
              </div>
            ))
          )}
        </dl>
      </div>

      {assetParams.length > 0 ? (
        <div className="media-detail-section">
          <span className="media-detail-label">{props.extra.paramsHeading}</span>
          <dl className="media-detail-kv" data-psb="library-params-list">
            {assetParams.map((param) => (
              <div key={`${param.source}:${param.key}`} style={{ display: 'contents' }}>
                <dt>{param.label}</dt>
                <dd>
                  <span>{param.value}</span>{' '}
                  <span className="media-card-tag">
                    {param.source === 'manual'
                      ? props.extra.paramSourceManual
                      : props.extra.paramSourceExif}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      <form className="media-detail-section" onSubmit={handleMetaSubmit}>
        <span className="media-detail-label">{copy.media.assetDescLabel}</span>
        <input
          aria-label={copy.media.locationLabel}
          className="field-input"
          disabled={props.readOnly || savingMeta || props.onSaveAssetMeta === undefined}
          onChange={(event: ChangeEvent<HTMLInputElement>) =>
            setLocationDraftOverride(event.target.value)
          }
          placeholder={copy.media.locationPlaceholder}
          value={locationDraft}
        />
        <textarea
          aria-label={copy.media.assetDescLabel}
          className="field-input"
          disabled={props.readOnly || savingMeta || props.onSaveAssetMeta === undefined}
          onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
            setCaptionDraftOverride(event.target.value)
          }
          placeholder={copy.media.assetDescPlaceholder}
          rows={2}
          value={captionDraft}
        />
        {props.onSaveAssetMeta !== undefined ? (
          <div className="media-detail-actions">
            <button
              className={metaDirty ? 'btn btn-primary btn-sm' : 'btn btn-sm'}
              disabled={props.readOnly || savingMeta}
              type="submit"
            >
              {savingMeta ? copy.common.saving : copy.common.save}
            </button>
            {saveMessage !== null ? (
              <span className="media-card-tag" role="status">
                {saveMessage}
              </span>
            ) : null}
          </div>
        ) : null}
      </form>
    </aside>
  );
}

function LibraryNativeLightbox(props: {
  readonly assets: readonly AssetSummaryView[];
  readonly index: number;
  readonly usageById: Readonly<Record<string, AssetUsageView>>;
  readonly selectedIds: ReadonlySet<string>;
  readonly readOnly: boolean;
  readonly libraryLoaded?: boolean;
  readonly rescanRunning: boolean;
  readonly creatingSingle: boolean;
  readonly onClose: () => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onToggleSelect: (id: string, selected: boolean) => void;
  readonly onRescanExif?: (() => void) | undefined;
  readonly onCreateSingle?: ((assetId: string) => void) | undefined;
  readonly onDeleteAsset?: ((assetId: string) => void) | undefined;
  readonly onUpdateCulling?: ((assetId: string, patch: CullingPatch) => void) | undefined;
}): ReactElement | null {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownInsideRef = useRef(false);
  const lang = useUiLanguage();
  const extra = pickText(EXTRA_TEXT, lang);
  const copy = u3Copy(lang);
  const [autoAdvance, setAutoAdvance] = useAutoAdvancePreference();
  const totalAssets = props.assets.length;
  const safeIndex = totalAssets > 0 ? Math.min(Math.max(props.index, 0), totalAssets - 1) : -1;
  const current = safeIndex >= 0 ? props.assets[safeIndex] : undefined;
  const isActive = current !== undefined;
  const isVideo = current?.mime.startsWith('video/') ?? false;
  const prevAsset =
    totalAssets > 1 && safeIndex >= 0
      ? props.assets[(safeIndex - 1 + totalAssets) % totalAssets]
      : undefined;
  const nextAsset =
    totalAssets > 1 && safeIndex >= 0 ? props.assets[(safeIndex + 1) % totalAssets] : undefined;
  const imageUrl = useRetainedAssetImageUrl(
    current !== undefined && !isVideo ? current.id : null,
    1440,
  );
  usePreloadAssetImages(
    [
      prevAsset !== undefined && !prevAsset.mime.startsWith('video/') ? prevAsset.id : null,
      nextAsset !== undefined && !nextAsset.mime.startsWith('video/') ? nextAsset.id : null,
    ],
    1440,
  );
  useRestoreOpenerFocus(isActive);
  useEscapeLayer(isActive, ESCAPE_LAYER_PRIORITY.modal, () => {
    props.onClose();
    return true;
  });

  useEffect(() => {
    if (!isActive) {
      return;
    }
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {
          dialog.setAttribute('open', '');
        }
      }
    } else {
      dialog.setAttribute('open', '');
    }
    if (typeof document !== 'undefined' && !dialog.contains(document.activeElement)) {
      dialog.focus();
    }
  }, [isActive]);

  useEffect(() => {
    if (!isActive || typeof window === 'undefined') {
      return undefined;
    }
    const resetPointerDown = (): void => {
      pointerDownInsideRef.current = false;
    };
    window.addEventListener('blur', resetPointerDown);
    window.addEventListener('pointercancel', resetPointerDown);
    return () => {
      window.removeEventListener('blur', resetPointerDown);
      window.removeEventListener('pointercancel', resetPointerDown);
    };
  }, [isActive]);

  if (!isActive || current === undefined) {
    return null;
  }

  const title = current.title || fileNameOf(current.path);
  const usage = props.usageById[current.id];
  const singleWorkId = usage?.singleWorkId ?? null;
  const unused = usage === undefined || !isUsed(usage);
  const selected = props.selectedIds.has(current.id);
  const exifRows = buildExifRows(current.exif, '—');
  const dimFormatted = formatDimensions(current.width, current.height);
  const dimText = dimFormatted.length > 0 ? dimFormatted : null;
  const headerInfo = [title, dimText, `${safeIndex + 1} / ${totalAssets}`]
    .filter((item): item is string => item !== null)
    .join(' · ');

  const applyCullingUpdate = (patch: CullingPatch): void => {
    if (props.readOnly || props.onUpdateCulling === undefined) {
      return;
    }
    props.onUpdateCulling(current.id, patch);
    if (autoAdvance && totalAssets > 1) {
      props.onNext();
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDialogElement>): void => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const typing = isTextInputTarget(event.target);
    const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      props.onClose();
    } else if (!typing && !hasModifier && event.key === 'ArrowLeft' && totalAssets > 1) {
      event.preventDefault();
      props.onPrev();
    } else if (!typing && !hasModifier && event.key === 'ArrowRight' && totalAssets > 1) {
      event.preventDefault();
      props.onNext();
    } else if (props.onUpdateCulling !== undefined) {
      const patch = matchCullingShortcut(event);
      if (patch !== null) {
        event.preventDefault();
        applyCullingUpdate(patch);
      }
    }
  };

  const handleStagePointerDown = (event: {
    readonly target: EventTarget | null;
    readonly currentTarget: EventTarget | null;
  }): void => {
    pointerDownInsideRef.current = event.target !== event.currentTarget;
  };

  const handleStageClick = (event: MouseEvent<HTMLDivElement>): void => {
    const startedInside = pointerDownInsideRef.current;
    pointerDownInsideRef.current = false;
    if (!startedInside && event.target === event.currentTarget) {
      props.onClose();
    }
  };

  return (
    <dialog
      aria-label={extra.lightboxAria}
      className="lightbox-dialog"
      data-psb="library-lightbox"
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      onClose={(event) => {
        if (!event.currentTarget.open) {
          props.onClose();
        }
      }}
      onKeyDown={handleKeyDown}
      ref={dialogRef}
      tabIndex={-1}
    >
      <div className="lb-bar">
        <span className="num lb-info" data-psb="lightbox-info">
          {headerInfo}
        </span>
        <button
          aria-label={copy.common.close}
          className="lb-close-btn"
          data-psb="lightbox-close"
          onClick={props.onClose}
          title={copy.common.close}
          type="button"
        >
          <CloseIcon size={16} />
        </button>
      </div>

      <div
        className="lb-stage"
        onClick={handleStageClick}
        onMouseDown={handleStagePointerDown}
        onPointerCancel={() => {
          pointerDownInsideRef.current = false;
        }}
        onPointerDown={handleStagePointerDown}
      >
        {props.assets.length > 1 ? (
          <button
            aria-label={extra.lightboxPrev}
            className="icon-btn lb-arrow lb-prev"
            data-psb="lightbox-prev"
            onClick={props.onPrev}
            title={extra.lightboxPrev}
            type="button"
          >
            <ChevronLeftIcon size={20} />
          </button>
        ) : null}
        {isVideo ? (
          <p className="lb-fallback">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <PlayIcon filled size={12} />
              <span>{extra.videoBadge}</span>
            </span>
          </p>
        ) : imageUrl === null ? (
          <p className="lb-fallback">{extra.previewUnavailable}</p>
        ) : (
          <img alt={title} data-psb="lightbox-image" draggable={false} src={imageUrl} />
        )}
        {props.assets.length > 1 ? (
          <button
            aria-label={extra.lightboxNext}
            className="icon-btn lb-arrow lb-next"
            data-psb="lightbox-next"
            onClick={props.onNext}
            title={extra.lightboxNext}
            type="button"
          >
            <ChevronRightIcon size={20} />
          </button>
        ) : null}
      </div>

      <div className="lb-foot">
        {props.onUpdateCulling !== undefined ? (
          <CullingToolbar
            autoAdvance={autoAdvance}
            disabled={props.readOnly}
            onAutoAdvanceChange={setAutoAdvance}
            onUpdate={applyCullingUpdate}
            pickFlag={current.pickFlag ?? 'unflagged'}
            rating={current.rating ?? 0}
            testPrefix="library-cull"
          />
        ) : null}
        <div className="lb-exif-strip">
          {exifRows
            .filter((row) => row.key !== 'capturedAt' && row.value !== '—')
            .map((row) => (
              <span key={row.key}>{row.value}</span>
            ))}
          {current.exif === undefined || current.exif === null || !current.exif.readOk ? (
            <span>{copy.media.techNoExif}</span>
          ) : null}
        </div>
        <div className="lb-actions">
          <button
            className="btn btn-sm"
            data-psb="lightbox-toggle-select"
            onClick={() => props.onToggleSelect(current.id, !selected)}
            type="button"
          >
            <CheckIcon size={14} />
            <span>{selected ? extra.unselectPhoto : extra.selectPhoto}</span>
          </button>
          {props.onRescanExif !== undefined ? (
            <button
              className="btn btn-sm"
              disabled={props.readOnly || props.rescanRunning}
              onClick={props.onRescanExif}
              type="button"
            >
              <ApertureIcon size={14} />
              <span>{messages.library.rescanExif}</span>
            </button>
          ) : null}
          {singleWorkId !== null ? (
            <a className="btn btn-primary btn-sm" href={workEditorHash(singleWorkId)}>
              {extra.editSingle}
            </a>
          ) : props.onCreateSingle !== undefined ? (
            <button
              className="btn btn-primary btn-sm"
              data-psb="lightbox-create-single"
              disabled={props.readOnly || props.creatingSingle || props.libraryLoaded === false}
              onClick={() => props.onCreateSingle?.(current.id)}
              type="button"
            >
              <PlusIcon size={14} />
              <span>{props.creatingSingle ? extra.creatingSingle : extra.createSingle}</span>
            </button>
          ) : null}
          {unused && props.onDeleteAsset !== undefined ? (
            <button
              className="btn btn-danger btn-sm"
              disabled={props.readOnly}
              onClick={() => props.onDeleteAsset?.(current.id)}
              type="button"
            >
              <TrashIcon size={14} />
              <span>{extra.deleteUnusedBtn}</span>
            </button>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}

function CollectionPickerDialog(props: {
  readonly collections: readonly CollectionSummaryView[];
  readonly chosenCollectionId: string;
  readonly count: number;
  readonly assigning: boolean;
  readonly readOnly?: boolean;
  readonly errorKind: ErrorKind | null;
  readonly extra: LibraryExtraText;
  readonly onChoose: (id: string) => void;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}): ReactElement {
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const readOnly = props.readOnly === true;
  const dialogRef = useRef<HTMLDialogElement>(null);
  useRestoreOpenerFocus(true);
  useEscapeLayer(!props.assigning, ESCAPE_LAYER_PRIORITY.modal, () => {
    props.onClose();
    return true;
  });

  useEffect(() => {
    const el = dialogRef.current;
    if (el === null) {
      return;
    }
    if (!el.open && typeof el.showModal === 'function') {
      try {
        el.showModal();
      } catch {
        el.setAttribute('open', '');
      }
    }
  }, []);

  return (
    <dialog
      aria-label={props.extra.pickerTitle}
      className="modal-dialog"
      data-psb="library-collection-picker"
      onCancel={(event) => {
        event.preventDefault();
        if (!props.assigning) {
          props.onClose();
        }
      }}
      ref={dialogRef}
    >
      <div className="col-modal-head">
        <h3>{props.extra.pickerTitle}</h3>
        <button
          aria-label={copy.common.close}
          className="icon-btn icon-btn-sm"
          disabled={props.assigning}
          onClick={props.onClose}
          type="button"
        >
          <CloseIcon size={16} />
        </button>
      </div>
      <div className="media-modal-body">
        <p className="media-empty-desc">
          {interpolate(props.extra.pickerHint, { count: props.count })}
        </p>
        {props.errorKind !== null ? (
          <p className="media-notice-banner" data-tone="error" role="alert">
            {`${props.extra.pickerFailed}${messages.app.colon}${errorKindLabels[props.errorKind]}`}
          </p>
        ) : null}
        {props.collections.length === 0 ? (
          <p className="media-empty-desc">{props.extra.pickerEmpty}</p>
        ) : (
          <ul className="media-collection-list">
            {props.collections.map((collection) => {
              const selected = props.chosenCollectionId === collection.id;
              return (
                <li key={collection.id}>
                  <button
                    className="media-collection-option"
                    data-selected={selected ? 'true' : 'false'}
                    disabled={readOnly || props.assigning}
                    onClick={() => props.onChoose(collection.id)}
                    type="button"
                  >
                    <span>{collection.name}</span>
                    <span className="media-card-tag">
                      {interpolate(props.extra.pickerCollectionCount, {
                        count: collection.workIds.length,
                      })}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="media-modal-foot">
        <button
          className="btn btn-sm"
          disabled={props.assigning}
          onClick={props.onClose}
          type="button"
        >
          {copy.common.cancel}
        </button>
        <button
          className="btn btn-primary btn-sm"
          disabled={readOnly || props.assigning || props.chosenCollectionId.length === 0}
          onClick={props.onConfirm}
          type="button"
        >
          {props.assigning ? props.extra.pickerAssigning : props.extra.pickerConfirm}
        </button>
      </div>
    </dialog>
  );
}
