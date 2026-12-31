/**
 * 合集管理纯视图（1:1 原型重做版 `#view-collections`）：
 * - 左栏 `.col-sidebar`：顶部「合集」+ `+ 新建` 主按钮、可折叠缩进树 `.col-tree-list`（`aria-current="true"`）、底部分割线后「未归类作品」入口；
 * - 右栏 `.col-main`：选中合集展示 `.col-header`（折叠开关 / 上级面包屑 / 标题与总件数 / 「添加作品」主按钮 + 「管理 ▾」弹层）、子合集筛选条与 `.col-works-grid` 作品卡片网格（悬停右上角 `.col-card-actions` 调序/编辑/移出，点击跳转作品精编页）；选中「未归类作品」展示 `.col-unassigned-grid` 与直选归入下拉；
 * - 全部编辑/新建/重命名/调上级/选作品/删除均通过原型 `.modal-dialog` 完成，彻底移除 `PageHeader`、`SurfaceCard` 与页面内联表单；
 * - 严格保持 SSR 安全（Portal 仅在浏览器挂接 `document.body`）与 `.lock` 只读保护。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, KeyboardEvent, ReactElement, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  CollectionIcon,
  ESCAPE_LAYER_PRIORITY,
  EditIcon,
  LayersIcon,
  Menu,
  PanelLeftIcon,
  PhotoIcon,
  PlusIcon,
  Select,
  TrashIcon,
  useEscapeLayer,
  useScrollEdgeFade,
  useTablistKeyboard,
} from '@psb/ui-kit';

import {
  errorKindLabels,
  formatLocaleList,
  interpolate,
  messages,
  pickText,
  useUiLanguage,
  type Locale,
} from '../../app/messages.js';
import { workEditorHash } from '../../app/router.js';
import { localeDisplayName } from '../../components/site-locales-model.js';
import type {
  AssetSummaryView,
  CollectionSummaryView,
  ErrorKind,
  Localized,
  WorkSummaryView,
} from '../../data/types.js';
import { useDialogFocus } from '../../hooks/use-dialog-focus.js';
import { u3Copy } from '../library/u3-copy.js';
import { useSafeAssetImageUrl } from '../library/use-safe-image.js';
import { isTextInputTarget } from '../media/culling-model.js';
import { focalPointToObjectPosition } from '../media/media-adjustments-model.js';
import {
  descendantIds,
  filterVisibleTreeRows,
  flushPendingExpand,
  queuePendingExpand,
  reorderWorkInList,
  resolveReparentExpandTarget,
  workLabel,
} from './collections-model.js';
import type { CollectionTreeRow, PendingExpandRequest } from './collections-model.js';

const UNASSIGNED_COLLECTION_ID = '__unassigned__';

export type CollectionsOutcome =
  | null
  | Readonly<{ kind: 'saved' }>
  | Readonly<{ kind: 'failed'; errorKind: ErrorKind; detail?: string }>;

export type CollectionsDeleteState =
  | Readonly<{ phase: 'idle' }>
  | Readonly<{ phase: 'armed' }>
  | Readonly<{ phase: 'running' }>
  | Readonly<{
      phase: 'failed';
      errorKind: ErrorKind;
      children?: readonly string[];
      paths?: readonly string[];
    }>;

export type CollectionDeleteStrategy =
  | Readonly<{ kind: 'direct' }>
  | Readonly<{ kind: 'promote' }>
  | Readonly<{ kind: 'reparent'; targetParentId: string }>
  | Readonly<{ kind: 'recursive' }>;

export type CollectionWorksUpdateResult =
  boolean | Readonly<{ ok: true }> | Readonly<{ ok: false; error?: string }>;

export interface CollectionsViewProps {
  readonly rows: readonly CollectionTreeRow[];
  readonly works: readonly { readonly id: string; readonly title: string }[];
  readonly workSummaries?: readonly WorkSummaryView[];
  readonly assets?: readonly AssetSummaryView[] | undefined;
  readonly assignment?: ReactElement | undefined;
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;

  readonly createName: string;
  readonly onCreateNameChange: (value: string) => void;
  readonly createParentId: string;
  readonly onCreateParentChange: (value: string) => void;
  readonly createParentOptions: readonly { readonly id: string; readonly name: string }[];
  readonly onCreate: () => void;
  readonly creating: boolean;
  readonly createError: ErrorKind | null;

  readonly selected: {
    readonly id: string;
    readonly name: string;
    readonly nameLocalized?: Readonly<Record<string, string>>;
    readonly parentId: string | null;
    readonly parentName: string | null;
    readonly workIds: readonly string[];
  } | null;
  readonly locales?: readonly string[];
  readonly sourceLocale?: string;
  readonly renameDraft: string;
  readonly onRenameDraftChange: (value: string) => void;
  readonly renameLocalizedDraft?: Readonly<Record<string, string>>;
  readonly onRenameLocalizedDraftChange?: (locale: string, value: string) => void;
  readonly onResetRenameDraft?: (() => void) | undefined;
  readonly onRename: () => void;

  readonly reparentDraft: string;
  readonly onReparentDraftChange: (value: string) => void;
  readonly reparentOptions: readonly { readonly id: string; readonly name: string }[];
  readonly onReparent: () => void;
  readonly onMove: (id: string, direction: 'up' | 'down') => void;

  readonly opSaving: boolean;
  readonly outcome: CollectionsOutcome;
  readonly onClearOutcome?: (() => void) | undefined;

  readonly deleteState: CollectionsDeleteState;
  readonly onArmDelete: () => void;
  readonly onCancelDelete: () => void;
  readonly onDelete: () => void;
  readonly onDeleteWithStrategy?: ((strategy: CollectionDeleteStrategy) => void) | undefined;

  readonly onRemoveWork?: ((workId: string) => void) | undefined;
  readonly onMoveWork?: ((workId: string, direction: 'left' | 'right') => void) | undefined;
  readonly onUpdateCollectionWorks?:
    | ((
        collectionId: string,
        nextWorkIds: readonly string[],
      ) => Promise<CollectionWorksUpdateResult>)
    | undefined;
  readonly onQuickAssignWork?:
    ((workId: string, collectionId: string) => Promise<boolean>) | undefined;
  readonly readOnly?: boolean;
  readonly collapsedIds?: ReadonlySet<string>;
  readonly onToggleCollapse?: (id: string) => void;

  readonly focusRequest?: string | null;
  readonly onFocused?: () => void;
}

type PickerFilter = 'all' | 'unassigned' | 'single' | 'series';

const graphemeSegmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function countGraphemes(text: string): number {
  if (graphemeSegmenter === null) {
    return [...text].length;
  }
  let count = 0;
  for (const _seg of graphemeSegmenter.segment(text)) {
    count += 1;
  }
  return count;
}

interface CollectionsExtraText {
  readonly emptyColWithName: string;
  readonly addWorksBtn: string;
  readonly alsoInCols: string;
  readonly openWorkAria: string;
  readonly workActionsAria: string;
  readonly editWorkAria: string;
  readonly editWorkTitle: string;
  readonly removeWorkFromColAria: string;
  readonly removeWorkTitle: string;
  readonly directWorksCount: string;
  readonly fromSubCollectionsCount: string;
  readonly parentSummaryEmpty: string;
  readonly newBtn: string;
  readonly unassignedNav: string;
  readonly unassignedHeading: string;
  readonly countBadge: string;
  readonly allWorksAssigned: string;
  readonly quickAssignAria: string;
  readonly moveToCollectionPlaceholder: string;
  readonly subCollectionCount: string;
  readonly underParent: string;
  readonly manageBtn: string;
  readonly renameMenu: string;
  readonly reparentMenu: string;
  readonly newSubMenu: string;
  readonly moveUpMenu: string;
  readonly moveDownMenu: string;
  readonly deleteMenu: string;
  readonly filterBySubAria: string;
  readonly allSubFilter: string;
  readonly manageSubAction: string;
  readonly newSubBtn: string;
  readonly createBtn: string;
  readonly renameDialogTitle: string;
  readonly reparentDialogTitle: string;
  readonly expandNodeAria: string;
  readonly collapseNodeAria: string;
  readonly pickerUpdateFailed: string;
  readonly pickerDialogTitle: string;
  readonly pickerSearchAria: string;
  readonly pickerSearchPlaceholder: string;
  readonly pickerFilterAria: string;
  readonly pickerUnassignedPill: string;
  readonly pickerUnselectVisible: string;
  readonly pickerSelectVisible: string;
  readonly pickerNoMatch: string;
  readonly pickerWorkUnassigned: string;
  readonly pickerSelectedWorks: string;
  readonly deleteConfirmBefore: string;
  readonly deleteConfirmQuoteOpen: string;
  readonly deleteConfirmQuoteClose: string;
  readonly deleteConfirmAfter: string;
  readonly deleteOrphanHint: string;
  readonly deleteChildrenPrompt: string;
  readonly deletePromoteOption: string;
  readonly deleteReparentOption: string;
  readonly deleteReparentTargetAria: string;
  readonly deleteRecursiveOption: string;
  readonly expandSidebarAria: string;
  readonly collapseSidebarAria: string;
  readonly nameTooLong: string;
  readonly nameTooLongOtherLocales: string;
  readonly withdrawnTag: string;
}

const COLLECTIONS_EXTRA_TEXT: Readonly<Record<Locale, CollectionsExtraText>> = {
  'zh-CN': {
    emptyColWithName: '「{name}」暂无作品',
    addWorksBtn: '添加作品',
    alsoInCols: '亦在 {names}',
    openWorkAria: '打开作品 {title}',
    workActionsAria: '{title} 排序与操作',
    editWorkAria: '编辑 {title}',
    editWorkTitle: '编辑作品',
    removeWorkFromColAria: '从 {col} 移出 {title}',
    removeWorkTitle: '从本合集移出（不删作品）',
    directWorksCount: '本层直接收录 ({count})',
    fromSubCollectionsCount: '来自下级子合集的作品 ({count})',
    parentSummaryEmpty: '各子合集内暂无作品，可先点上方子分类或右侧「添加作品」',
    newBtn: '新建',
    unassignedNav: '未归类作品',
    unassignedHeading: '未归类作品',
    countBadge: '{count} 件',
    allWorksAssigned: '所有作品均已归入合集',
    quickAssignAria: '将 {title} 归入合集',
    moveToCollectionPlaceholder: '归入合集…',
    subCollectionCount: '包含 {count} 个子合集',
    underParent: '隶属「{name}」',
    manageBtn: '管理',
    renameMenu: '重命名合集…',
    reparentMenu: '调整上级合集…',
    newSubMenu: '新建子合集…',
    moveUpMenu: '在同级中上移',
    moveDownMenu: '在同级中下移',
    deleteMenu: '删除合集…',
    filterBySubAria: '按子合集筛选',
    allSubFilter: '全部汇总',
    manageSubAction: '进入「{name}」管理',
    newSubBtn: '新建子合集',
    createBtn: '创建',
    renameDialogTitle: '重命名合集',
    reparentDialogTitle: '调整上级合集',
    expandNodeAria: '展开 {name}',
    collapseNodeAria: '收起 {name}',
    pickerUpdateFailed: '更新合集作品失败，请稍后重试。',
    pickerDialogTitle: '挑选作品加入「{name}」',
    pickerSearchAria: '搜索作品',
    pickerSearchPlaceholder: '搜索作品标题或合集…',
    pickerFilterAria: '作品筛选',
    pickerUnassignedPill: '未归类',
    pickerUnselectVisible: '取消全选',
    pickerSelectVisible: '全选当前',
    pickerNoMatch: '没有符合条件的作品',
    pickerWorkUnassigned: '尚未归类',
    pickerSelectedWorks: '已勾选 {count} 件作品',
    deleteConfirmBefore: '确定要删除合集',
    deleteConfirmQuoteOpen: '「',
    deleteConfirmQuoteClose: '」',
    deleteConfirmAfter: '吗？作品本身与原始照片都会完整保留，不会删除。',
    deleteOrphanHint: '其中 {count} 件仅归属此合集的作品将回到「未归类作品」。',
    deleteChildrenPrompt: '此合集下有 {count} 个子合集（{names}），请选择处理方式：',
    deletePromoteOption: '提升为顶层独立合集（保留各自里面的所有作品）',
    deleteReparentOption: '整体移入其他合集：',
    deleteReparentTargetAria: '移入目标合集',
    deleteRecursiveOption: '一并删除全部下级子合集（仅解除归属，作品与照片保留）',
    expandSidebarAria: '展开合集目录',
    collapseSidebarAria: '折叠合集目录',
    nameTooLong: '合集名称不能超过 20 个字。',
    nameTooLongOtherLocales: '以下语言的名称超出 20 字上限：{locales}',
    withdrawnTag: '已撤下',
  },
  'zh-TW': {
    emptyColWithName: '「{name}」暫無作品',
    addWorksBtn: '加入作品',
    alsoInCols: '亦在 {names}',
    openWorkAria: '開啟作品 {title}',
    workActionsAria: '{title} 排序與操作',
    editWorkAria: '編輯 {title}',
    editWorkTitle: '編輯作品',
    removeWorkFromColAria: '從 {col} 移出 {title}',
    removeWorkTitle: '從本合集移出（不刪作品）',
    directWorksCount: '本層直接收錄 ({count})',
    fromSubCollectionsCount: '來自下級子合集的作品 ({count})',
    parentSummaryEmpty: '各子合集內暫無作品，可先點上方子分類或右側「加入作品」',
    newBtn: '新增',
    unassignedNav: '未歸類作品',
    unassignedHeading: '未歸類作品',
    countBadge: '{count} 件',
    allWorksAssigned: '所有作品均已歸入合集',
    quickAssignAria: '將 {title} 歸入合集',
    moveToCollectionPlaceholder: '歸入合集…',
    subCollectionCount: '包含 {count} 個子合集',
    underParent: '隸屬「{name}」',
    manageBtn: '管理',
    renameMenu: '重新命名合集…',
    reparentMenu: '調整上級合集…',
    newSubMenu: '新增子合集…',
    moveUpMenu: '在同級中上移',
    moveDownMenu: '在同級中下移',
    deleteMenu: '刪除合集…',
    filterBySubAria: '依子合集篩選',
    allSubFilter: '全部彙總',
    manageSubAction: '進入「{name}」管理',
    newSubBtn: '新增子合集',
    createBtn: '建立',
    renameDialogTitle: '重新命名合集',
    reparentDialogTitle: '調整上級合集',
    expandNodeAria: '展開 {name}',
    collapseNodeAria: '收合 {name}',
    pickerUpdateFailed: '更新合集作品失敗，請稍後重試。',
    pickerDialogTitle: '挑選作品加入「{name}」',
    pickerSearchAria: '搜尋作品',
    pickerSearchPlaceholder: '搜尋作品標題或合集…',
    pickerFilterAria: '作品篩選',
    pickerUnassignedPill: '未歸類',
    pickerUnselectVisible: '取消全選',
    pickerSelectVisible: '全選目前項目',
    pickerNoMatch: '沒有符合條件的作品',
    pickerWorkUnassigned: '尚未歸類',
    pickerSelectedWorks: '已勾選 {count} 件作品',
    deleteConfirmBefore: '確定要刪除合集',
    deleteConfirmQuoteOpen: '「',
    deleteConfirmQuoteClose: '」',
    deleteConfirmAfter: '嗎？作品本身與原始照片都會完整保留，不會刪除。',
    deleteOrphanHint: '其中 {count} 件僅歸屬此合集的作品將回到「未歸類作品」。',
    deleteChildrenPrompt: '此合集下有 {count} 個子合集（{names}），請選擇處理方式：',
    deletePromoteOption: '提升為頂層獨立合集（保留各自裡面的所有作品）',
    deleteReparentOption: '整體移入其他合集：',
    deleteReparentTargetAria: '移入目標合集',
    deleteRecursiveOption: '一併刪除全部下級子合集（僅解除歸屬，作品與照片保留）',
    expandSidebarAria: '展開合集目錄',
    collapseSidebarAria: '摺疊合集目錄',
    nameTooLong: '合集名稱不能超過 20 個字。',
    nameTooLongOtherLocales: '以下語言的名稱超出 20 字上限：{locales}',
    withdrawnTag: '已撤下',
  },
  en: {
    emptyColWithName: 'No works in "{name}" yet.',
    addWorksBtn: 'Add works',
    alsoInCols: 'Also in {names}',
    openWorkAria: 'Edit {title}',
    workActionsAria: '{title} actions',
    editWorkAria: 'Edit {title}',
    editWorkTitle: 'Edit work',
    removeWorkFromColAria: 'Remove {title} from {col}',
    removeWorkTitle: 'Remove from collection (work stays safe)',
    directWorksCount: 'Direct works ({count})',
    fromSubCollectionsCount: 'From sub-collections ({count})',
    parentSummaryEmpty:
      'No works in sub-collections yet. Pick a sub-collection chip above to add works.',
    newBtn: 'New',
    unassignedNav: 'Unassigned',
    unassignedHeading: 'Unassigned works',
    countBadge: '{count}',
    allWorksAssigned: 'All works are assigned to collections',
    quickAssignAria: 'Assign {title} to collection',
    moveToCollectionPlaceholder: 'Move to collection…',
    subCollectionCount: '{count} sub-collection(s)',
    underParent: 'Under "{name}"',
    manageBtn: 'Manage',
    renameMenu: 'Rename collection…',
    reparentMenu: 'Change parent…',
    newSubMenu: 'New sub-collection…',
    moveUpMenu: 'Move up among siblings',
    moveDownMenu: 'Move down among siblings',
    deleteMenu: 'Delete collection…',
    filterBySubAria: 'Filter by sub-collection',
    allSubFilter: 'All works',
    manageSubAction: 'Manage "{name}"',
    newSubBtn: 'New sub-collection',
    createBtn: 'Create',
    renameDialogTitle: 'Rename collection',
    reparentDialogTitle: 'Change parent collection',
    expandNodeAria: 'Expand {name}',
    collapseNodeAria: 'Collapse {name}',
    pickerUpdateFailed: 'Failed to update collection works.',
    pickerDialogTitle: 'Pick works for "{name}"',
    pickerSearchAria: 'Search works',
    pickerSearchPlaceholder: 'Search works or collections…',
    pickerFilterAria: 'Filter works',
    pickerUnassignedPill: 'Unassigned',
    pickerUnselectVisible: 'Unselect visible',
    pickerSelectVisible: 'Select visible',
    pickerNoMatch: 'No matching works',
    pickerWorkUnassigned: 'Unassigned',
    pickerSelectedWorks: '{count} selected',
    deleteConfirmBefore: 'Delete collection ',
    deleteConfirmQuoteOpen: '"',
    deleteConfirmQuoteClose: '"',
    deleteConfirmAfter: '? Works and original photos stay completely safe.',
    deleteOrphanHint: ' {count} work(s) belonging only to this collection will become unassigned.',
    deleteChildrenPrompt: 'Contains {count} sub-collection(s) ({names}):',
    deletePromoteOption: 'Promote sub-collections to top-level (keep all works inside)',
    deleteReparentOption: 'Move under another collection:',
    deleteReparentTargetAria: 'Target parent collection',
    deleteRecursiveOption: 'Also remove all sub-collections recursively (works remain untouched)',
    expandSidebarAria: 'Expand collections list',
    collapseSidebarAria: 'Collapse collections list',
    nameTooLong: 'Collection name must be 20 characters or fewer.',
    nameTooLongOtherLocales: 'Name exceeds 20 characters in: {locales}',
    withdrawnTag: 'Hidden',
  },
  ja: {
    emptyColWithName: '「{name}」にはまだ作品がありません。',
    addWorksBtn: '作品を追加',
    alsoInCols: '{names} にも所属',
    openWorkAria: '作品を開く {title}',
    workActionsAria: '{title} の操作と並び替え',
    editWorkAria: '編集 {title}',
    editWorkTitle: '作品を編集',
    removeWorkFromColAria: '{col} から {title} を外す',
    removeWorkTitle: 'このコレクションから外す（作品は削除されません）',
    directWorksCount: '直下の作品 ({count})',
    fromSubCollectionsCount: '子コレクションの作品 ({count})',
    parentSummaryEmpty:
      '子コレクションにまだ作品がありません。上の子コレクションまたは右上の「作品を追加」から追加できます。',
    newBtn: '新規',
    unassignedNav: '未分類の作品',
    unassignedHeading: '未分類の作品',
    countBadge: '{count} 件',
    allWorksAssigned: 'すべての作品がいずれかのコレクションに所属しています',
    quickAssignAria: '{title} をコレクションに追加',
    moveToCollectionPlaceholder: 'コレクションへ追加…',
    subCollectionCount: '{count} 件の子コレクション',
    underParent: '親コレクション「{name}」',
    manageBtn: '管理',
    renameMenu: 'コレクション名を変更…',
    reparentMenu: '親コレクションを変更…',
    newSubMenu: '子コレクションを作成…',
    moveUpMenu: '同じ階層で上へ移動',
    moveDownMenu: '同じ階層で下へ移動',
    deleteMenu: 'コレクションを削除…',
    filterBySubAria: '子コレクションで絞り込む',
    allSubFilter: 'すべて',
    manageSubAction: '「{name}」を管理',
    newSubBtn: '新規子コレクション',
    createBtn: '作成',
    renameDialogTitle: 'コレクション名を変更',
    reparentDialogTitle: '親コレクションを変更',
    expandNodeAria: '{name} を展開',
    collapseNodeAria: '{name} を折りたたむ',
    pickerUpdateFailed: 'コレクション作品の更新に失敗しました。時間をおいて再試行してください。',
    pickerDialogTitle: '「{name}」に追加する作品を選択',
    pickerSearchAria: '作品を検索',
    pickerSearchPlaceholder: '作品タイトルやコレクションを検索…',
    pickerFilterAria: '作品を絞り込む',
    pickerUnassignedPill: '未分類',
    pickerUnselectVisible: '表示中の選択を解除',
    pickerSelectVisible: '表示中をすべて選択',
    pickerNoMatch: '条件に一致する作品がありません',
    pickerWorkUnassigned: '未分類',
    pickerSelectedWorks: '{count} 作品を選択中',
    deleteConfirmBefore: 'コレクション',
    deleteConfirmQuoteOpen: '「',
    deleteConfirmQuoteClose: '」',
    deleteConfirmAfter: 'を削除しますか？作品本体と原版写真はそのまま安全に保持されます。',
    deleteOrphanHint:
      'このコレクションのみに所属する {count} 件の作品は「未分類の作品」に戻ります。',
    deleteChildrenPrompt:
      'このコレクションには {count} 個の子コレクション（{names}）があります。処理方法を選択してください：',
    deletePromoteOption: '最上位の独立コレクションに昇格する（内の作品はすべて保持）',
    deleteReparentOption: '別のコレクション配下へ移動：',
    deleteReparentTargetAria: '移動先の親コレクション',
    deleteRecursiveOption: '配下の子コレクションもすべて削除する（所属解除のみで作品と写真は保持）',
    expandSidebarAria: 'コレクション一覧を展開',
    collapseSidebarAria: 'コレクション一覧を折りたたむ',
    nameTooLong: 'コレクション名は 20 文字以内にしてください。',
    nameTooLongOtherLocales: '次の言語の名前が 20 文字を超えています：{locales}',
    withdrawnTag: '非公開',
  },
};

export function CollectionsView(props: CollectionsViewProps): ReactElement {
  const lang = useUiLanguage();
  const text = messages.collections;
  const copy = u3Copy(lang);
  const extra = pickText(COLLECTIONS_EXTRA_TEXT, lang);
  const rootRef = useRef<HTMLDivElement>(null);
  const treeListRef = useRef<HTMLDivElement>(null);
  const renameLocaleTabsRef = useRef<HTMLDivElement>(null);
  const subchipsBarRef = useRef<HTMLDivElement>(null);
  const readOnly = props.readOnly === true;

  const [localCollapsed, setLocalCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const collapsedIds = props.collapsedIds ?? localCollapsed;
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [subFilter, setSubFilter] = useState<string>('all');

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [renameModalOpen, setRenameModalOpen] = useState(false);
  const [renameLocale, setRenameLocale] = useState<string>(props.sourceLocale ?? 'zh-CN');
  const [reparentModalOpen, setReparentModalOpen] = useState(false);
  const [submittedReparentTarget, setSubmittedReparentTarget] = useState<string | null>(null);
  const sourceLocale = props.sourceLocale ?? 'zh-CN';
  const siteLocales =
    props.locales !== undefined && props.locales.length > 0 ? props.locales : [sourceLocale];
  const [pickerTargetColId, setPickerTargetColId] = useState<string | null>(null);

  useTablistKeyboard(renameLocaleTabsRef, {
    disabled: !renameModalOpen || siteLocales.length <= 1,
  });
  const renameLocaleFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: renameLocaleTabsRef,
    layoutKey: `${String(renameModalOpen)}:${siteLocales.join(',')}`,
    disabled: !renameModalOpen || siteLocales.length <= 1,
  });
  const { className: subchipsFadeClass } = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: subchipsBarRef,
    layoutKey: `${props.selected?.id ?? ''}:${subFilter}:${props.rows.length}`,
  });

  const [pendingExpand, setPendingExpand] = useState<PendingExpandRequest | null>(null);
  const expandParentIfCollapsedRef = useRef<(parentId: string) => void>(() => undefined);
  useEffect(() => {
    expandParentIfCollapsedRef.current = (parentId: string): void => {
      if (parentId === '' || !collapsedIds.has(parentId)) {
        return;
      }
      if (props.onToggleCollapse !== undefined) {
        props.onToggleCollapse(parentId);
        return;
      }
      setLocalCollapsed((prev) => {
        if (!prev.has(parentId)) {
          return prev;
        }
        const next = new Set(prev);
        next.delete(parentId);
        return next;
      });
    };
  });

  // 检测异步提交结束并自动收起弹窗；待展开父级先入队为 state，避免清弹窗后再读陈旧 ref
  const [prevCreating, setPrevCreating] = useState(props.creating);
  if (prevCreating !== props.creating) {
    setPrevCreating(props.creating);
    if (prevCreating && !props.creating && props.createError === null) {
      setCreateModalOpen(false);
      if (props.createParentId !== '') {
        setPendingExpand((prev) => queuePendingExpand(prev, props.createParentId));
      }
    }
  }

  const [prevOpSaving, setPrevOpSaving] = useState(props.opSaving);
  if (prevOpSaving !== props.opSaving) {
    setPrevOpSaving(props.opSaving);
    if (prevOpSaving && !props.opSaving) {
      if (props.outcome?.kind === 'saved') {
        setRenameModalOpen(false);
        setReparentModalOpen(false);
        const expandTarget = resolveReparentExpandTarget({
          reparentModalOpen,
          submittedReparentTarget,
          reparentDraft: props.reparentDraft,
        });
        if (expandTarget !== null) {
          setPendingExpand((prev) => queuePendingExpand(prev, expandTarget));
        }
      }
      setSubmittedReparentTarget(null);
    }
  }

  const flushedExpandSeqRef = useRef(0);
  useEffect(() => {
    flushedExpandSeqRef.current = flushPendingExpand({
      pendingExpand,
      flushedSeq: flushedExpandSeqRef.current,
      collapsedIds,
      ...(props.onToggleCollapse !== undefined ? { onToggleCollapse: props.onToggleCollapse } : {}),
      onExpandLocal: (parentId) => {
        expandParentIfCollapsedRef.current(parentId);
      },
    });
  }, [collapsedIds, pendingExpand, props.onToggleCollapse]);

  const currentSelectedId = props.selected?.id ?? null;
  const [prevSelectedId, setPrevSelectedId] = useState<string | null>(currentSelectedId);
  if (prevSelectedId !== currentSelectedId) {
    setPrevSelectedId(currentSelectedId);
    setRenameModalOpen(false);
    setReparentModalOpen(false);
    setPickerTargetColId(null);
    setSubFilter('all');
  }

  const handleToggleCollapse = (id: string): void => {
    if (props.onToggleCollapse !== undefined) {
      props.onToggleCollapse(id);
      return;
    }
    setLocalCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const { focusRequest, onFocused } = props;
  useEffect(() => {
    if (focusRequest === undefined || focusRequest === null) {
      return;
    }
    const selector =
      focusRequest === 'create-anchor' || focusRequest === '__create__'
        ? '[data-psb="collection-new-open"]'
        : `[data-psb-id="${focusRequest}"] button[data-psb="collection-select"]`;
    const target = rootRef.current?.querySelector<HTMLElement>(selector);
    target?.focus();
    onFocused?.();
  }, [focusRequest, onFocused]);

  const allCollections = useMemo(() => props.rows.map((row) => row.collection), [props.rows]);
  const collectionNameById = useMemo(
    () => new Map(allCollections.map((c) => [c.id, c.name])),
    [allCollections],
  );
  const rowById = useMemo(
    () => new Map(props.rows.map((row) => [row.collection.id, row])),
    [props.rows],
  );
  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, (typeof allCollections)[number][]>();
    for (const col of allCollections) {
      const key =
        col.parentId !== null && collectionNameById.has(col.parentId) ? col.parentId : null;
      const list = map.get(key);
      if (list === undefined) {
        map.set(key, [col]);
      } else {
        list.push(col);
      }
    }
    return map;
  }, [allCollections, collectionNameById]);

  const workSummaryMap = useMemo(
    () => new Map((props.workSummaries ?? []).map((work) => [work.id, work])),
    [props.workSummaries],
  );
  const assetById = useMemo(
    () => new Map((props.assets ?? []).map((asset) => [asset.id, asset])),
    [props.assets],
  );
  const resolveThumbAsset = (
    assetId: string | null | undefined,
  ): { readonly id: string | null; readonly asset: AssetSummaryView | undefined } => {
    if (assetId === null || assetId === undefined) {
      return { id: null, asset: undefined };
    }
    const found = assetById.get(assetId);
    if (assetById.size > 0 && found === undefined) {
      return { id: null, asset: undefined };
    }
    return { id: assetId, asset: found };
  };

  const normalizedWorks: readonly WorkSummaryView[] = useMemo(() => {
    if (props.workSummaries !== undefined) {
      return props.workSummaries;
    }
    return props.works.map((work) => ({
      id: work.id,
      kind: 'single',
      title: work.title,
      badge: 'idle',
      coverAssetId: null,
    }));
  }, [props.workSummaries, props.works]);

  const collectionsOfWorkMap = useMemo(() => {
    const map = new Map<
      string,
      { readonly id: string; readonly name: string; readonly nameLocalized?: Localized<string> }[]
    >();
    for (const row of props.rows) {
      const col = row.collection;
      for (const workId of col.workIds) {
        const list = map.get(workId);
        const item = {
          id: col.id,
          name: col.name,
          ...(col.nameLocalized === undefined ? {} : { nameLocalized: col.nameLocalized }),
        };
        if (list === undefined) {
          map.set(workId, [item]);
        } else {
          list.push(item);
        }
      }
    }
    return map;
  }, [props.rows]);

  const unassignedWorks = useMemo(
    () => normalizedWorks.filter((work) => (collectionsOfWorkMap.get(work.id)?.length ?? 0) === 0),
    [collectionsOfWorkMap, normalizedWorks],
  );

  const uniqueCountFor = (colId: string, includeDescendants: boolean): number => {
    const col = rowById.get(colId)?.collection;
    if (col === undefined) {
      return 0;
    }
    const seen = new Set<string>(col.workIds);
    if (includeDescendants) {
      for (const descId of descendantIds(allCollections, colId)) {
        const desc = rowById.get(descId)?.collection;
        if (desc !== undefined) {
          for (const wid of desc.workIds) {
            seen.add(wid);
          }
        }
      }
    }
    return seen.size;
  };

  const visibleRows = useMemo(
    () => filterVisibleTreeRows(props.rows, collapsedIds),
    [props.rows, collapsedIds],
  );

  const isUnassignedView = props.selectedId === UNASSIGNED_COLLECTION_ID;
  const selected = isUnassignedView ? null : props.selected;
  const selectedRow = selected === null ? undefined : rowById.get(selected.id);
  const directChildren = useMemo(
    () => (selected === null ? [] : (childrenByParent.get(selected.id) ?? [])),
    [childrenByParent, selected],
  );
  const effectiveSubFilter =
    selected !== null && directChildren.some((c) => c.id === subFilter) ? subFilter : 'all';
  const activeSubCol =
    effectiveSubFilter === 'all'
      ? null
      : (directChildren.find((c) => c.id === effectiveSubFilter) ?? null);
  const editableCol =
    selected === null
      ? null
      : activeSubCol !== null
        ? {
            id: activeSubCol.id,
            name: activeSubCol.name,
            workIds: activeSubCol.workIds,
            isSelectedCollection: false,
          }
        : directChildren.length === 0
          ? {
              id: selected.id,
              name: selected.name,
              workIds: selected.workIds,
              isSelectedCollection: true,
            }
          : null;

  const localizedRenameChanged = (() => {
    if (selected === null || props.renameLocalizedDraft === undefined) {
      return false;
    }
    const clean = (map: Readonly<Record<string, string>> | undefined): string => {
      if (map === undefined) {
        return '{}';
      }
      const pairs = Object.entries(map)
        .filter(([, val]) => val.trim().length > 0)
        .map(([k, v]) => [k, v.trim()] as const)
        .sort(([a], [b]) => a.localeCompare(b));
      return JSON.stringify(pairs);
    };
    return clean(props.renameLocalizedDraft) !== clean(selected.nameLocalized);
  })();
  const createNameCount = countGraphemes(props.createName);
  const createNameOverLimit = createNameCount > 20;
  const renameActiveValue =
    renameLocale === sourceLocale
      ? props.renameDraft
      : (props.renameLocalizedDraft?.[renameLocale] ?? '');
  const renameActiveCount = countGraphemes(renameActiveValue);
  const renameActiveOverLimit = renameActiveCount > 20;
  const renameOverLimitLocales: string[] = [];
  for (const loc of new Set<string>([
    sourceLocale,
    ...siteLocales,
    ...Object.keys(props.renameLocalizedDraft ?? {}),
  ])) {
    const val =
      loc === sourceLocale ? props.renameDraft : (props.renameLocalizedDraft?.[loc] ?? '');
    if (val.trim().length > 0 && countGraphemes(val) > 20) {
      renameOverLimitLocales.push(loc);
    }
  }
  const renameAnyOverLimit = renameActiveOverLimit || renameOverLimitLocales.length > 0;
  const canRename =
    !readOnly &&
    selected !== null &&
    props.renameDraft.trim().length > 0 &&
    !renameAnyOverLimit &&
    (props.renameDraft.trim() !== selected.name || localizedRenameChanged);
  const canReparent =
    !readOnly &&
    selected !== null &&
    (props.reparentDraft === '' ? null : props.reparentDraft) !== selected.parentId;
  const nameOf = (id: string): string => workLabel(props.works, id);

  const openCreateModal = (presetParentId = ''): void => {
    if (readOnly) {
      return;
    }
    props.onCreateNameChange('');
    props.onCreateParentChange(presetParentId);
    setCreateModalOpen(true);
  };

  const openRenameModal = (): void => {
    if (readOnly || selected === null) {
      return;
    }
    props.onClearOutcome?.();
    setRenameLocale(sourceLocale);
    if (props.onResetRenameDraft !== undefined) {
      props.onResetRenameDraft();
    } else {
      props.onRenameDraftChange(selected.name);
    }
    setRenameModalOpen(true);
  };

  const openReparentModal = (): void => {
    if (readOnly || selected === null) {
      return;
    }
    props.onClearOutcome?.();
    props.onReparentDraftChange(selected.parentId ?? '');
    setReparentModalOpen(true);
  };

  const targetAddColId = activeSubCol?.id ?? selected?.id ?? null;
  const openAddWorksPicker = (): void => {
    if (readOnly || targetAddColId === null) {
      return;
    }
    setPickerTargetColId(targetAddColId);
  };

  const handleTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }
    const list = treeListRef.current;
    if (list === null) {
      return;
    }
    const items = Array.from(list.querySelectorAll<HTMLButtonElement>('.col-tree-item'));
    const active = document.activeElement?.closest<HTMLButtonElement>('.col-tree-item');
    const idx = active === null || active === undefined ? -1 : items.indexOf(active);
    if (idx < 0) {
      return;
    }
    event.preventDefault();
    const nextIdx =
      event.key === 'ArrowDown' ? Math.min(items.length - 1, idx + 1) : Math.max(0, idx - 1);
    items[nextIdx]?.focus();
  };

  const handleRemoveForTarget = (
    colId: string,
    currentWorkIds: readonly string[],
    workId: string,
  ): void => {
    if (readOnly || props.opSaving) {
      return;
    }
    if (selected !== null && colId === selected.id && props.onRemoveWork !== undefined) {
      props.onRemoveWork(workId);
      return;
    }
    if (props.onUpdateCollectionWorks !== undefined) {
      void props.onUpdateCollectionWorks(
        colId,
        currentWorkIds.filter((id) => id !== workId),
      );
    }
  };

  const handleMoveForTarget = (
    colId: string,
    currentWorkIds: readonly string[],
    workId: string,
    direction: 'left' | 'right',
  ): void => {
    if (readOnly || props.opSaving) {
      return;
    }
    if (selected !== null && colId === selected.id && props.onMoveWork !== undefined) {
      props.onMoveWork(workId, direction);
      return;
    }
    if (props.onUpdateCollectionWorks !== undefined) {
      const idx = currentWorkIds.indexOf(workId);
      const swapIdx = direction === 'left' ? idx - 1 : idx + 1;
      if (idx < 0 || swapIdx < 0 || swapIdx >= currentWorkIds.length) {
        return;
      }
      const next = [...currentWorkIds];
      const a = next[idx];
      const b = next[swapIdx];
      if (a === undefined || b === undefined) {
        return;
      }
      next[idx] = b;
      next[swapIdx] = a;
      void props.onUpdateCollectionWorks(colId, next);
    }
  };

  const handleReorderDrop = (
    colId: string,
    currentWorkIds: readonly string[],
    fromId: string,
    toId: string,
    side: 'before' | 'after',
  ): void => {
    if (readOnly || props.opSaving || props.onUpdateCollectionWorks === undefined) {
      return;
    }
    const next = reorderWorkInList(currentWorkIds, fromId, toId, side);
    if (next === null) {
      return;
    }
    void props.onUpdateCollectionWorks(colId, next);
  };

  const renderEditableGrid = (
    targetColId: string,
    targetColName: string,
    workIds: readonly string[],
  ): ReactElement => {
    const canMutateTarget =
      !readOnly &&
      !props.opSaving &&
      ((selected !== null && targetColId === selected.id && props.onRemoveWork !== undefined) ||
        props.onUpdateCollectionWorks !== undefined);
    const canReorderTarget =
      !readOnly &&
      !props.opSaving &&
      ((selected !== null && targetColId === selected.id && props.onMoveWork !== undefined) ||
        props.onUpdateCollectionWorks !== undefined);

    return (
      <EditableCollectionGrid
        canDrag={!readOnly && props.onUpdateCollectionWorks !== undefined}
        canMutateTarget={canMutateTarget}
        canReorderTarget={canReorderTarget}
        collectionsOfWorkMap={collectionsOfWorkMap}
        copy={copy}
        extra={extra}
        lang={lang}
        nameOf={nameOf}
        onMoveWork={(workId, direction) =>
          handleMoveForTarget(targetColId, workIds, workId, direction)
        }
        onOpenAddWorksPicker={openAddWorksPicker}
        onRemoveWork={(workId) => handleRemoveForTarget(targetColId, workIds, workId)}
        onReorderDrop={(fromId, toId, side) =>
          handleReorderDrop(targetColId, workIds, fromId, toId, side)
        }
        opSaving={props.opSaving}
        readOnly={readOnly}
        resolveThumbAsset={resolveThumbAsset}
        targetColId={targetColId}
        targetColName={targetColName}
        workIds={workIds}
        workSummaryMap={workSummaryMap}
      />
    );
  };

  const renderParentSummaryView = (): ReactElement | null => {
    if (selected === null) {
      return null;
    }
    const descIdSet = descendantIds(allCollections, selected.id);
    const descendantCollections = allCollections.filter((col) => descIdSet.has(col.id));
    const directChildIdSet = new Set(directChildren.map((child) => child.id));
    const directIds = selected.workIds;
    const seen = new Set<string>(directIds);
    const summaryItems: {
      readonly workId: string;
      readonly belongSubs: readonly (typeof allCollections)[number][];
    }[] = [];

    for (const sub of descendantCollections) {
      for (const wid of sub.workIds) {
        if (seen.has(wid)) {
          continue;
        }
        seen.add(wid);
        const belongSubs = descendantCollections.filter((child) => child.workIds.includes(wid));
        summaryItems.push({ workId: wid, belongSubs });
      }
    }

    return (
      <>
        {directIds.length > 0 ? (
          <section className="col-section">
            <div className="col-sec-head">
              <LayersIcon size={14} />
              <span>{interpolate(extra.directWorksCount, { count: directIds.length })}</span>
            </div>
            {renderEditableGrid(selected.id, selected.name, directIds)}
          </section>
        ) : null}

        <section className="col-section">
          {directIds.length > 0 ? (
            <div className="col-sec-head">
              <CollectionIcon size={14} />
              <span>
                {interpolate(extra.fromSubCollectionsCount, { count: summaryItems.length })}
              </span>
            </div>
          ) : null}

          {summaryItems.length === 0 && directIds.length === 0 ? (
            <div className="col-empty-box empty-state" data-psb="collection-works-empty">
              <span>{extra.parentSummaryEmpty}</span>
              {readOnly ? null : (
                <button
                  className="btn btn-primary btn-with-icon"
                  data-psb="collection-empty-add"
                  disabled={props.opSaving}
                  id="col-empty-add"
                  onClick={openAddWorksPicker}
                  type="button"
                >
                  <PlusIcon size={14} />
                  <span>{extra.addWorksBtn}</span>
                </button>
              )}
            </div>
          ) : summaryItems.length > 0 ? (
            <div className="col-works-grid" data-psb="collection-works-grid">
              {summaryItems.map(({ workId, belongSubs }) => {
                const summary = workSummaryMap.get(workId);
                const title = (summary?.title ?? nameOf(workId)).trim() || copy.common.untitledWork;
                const kindLabel =
                  summary?.kind === 'series' ? copy.media.kindSeries : copy.media.kindSingle;
                return (
                  <div className="col-work-card" data-psb="collection-work-item" key={workId}>
                    <div className="col-work-stage">
                      <a
                        aria-label={interpolate(extra.openWorkAria, { title })}
                        className="col-work-stage-link"
                        href={workEditorHash(workId)}
                      >
                        {(() => {
                          const resolved = resolveThumbAsset(summary?.coverAssetId ?? null);
                          return (
                            <WorkThumb
                              assetId={resolved.id}
                              focalPoint={resolved.asset?.focalPoint}
                              mime={resolved.asset?.mime}
                              title={title}
                            />
                          );
                        })()}
                      </a>
                      <div className="col-card-actions">
                        <a
                          aria-label={interpolate(extra.editWorkAria, { title })}
                          className="icon-btn icon-btn-sm"
                          href={workEditorHash(workId)}
                          title={extra.editWorkTitle}
                        >
                          <EditIcon size={14} />
                        </a>
                      </div>
                    </div>
                    <div className="col-work-foot">
                      <a
                        className="col-work-foot-link"
                        href={workEditorHash(workId)}
                        style={{ minWidth: 0, flex: 1 }}
                      >
                        <div className="col-work-name">
                          <span>{title}</span>
                          {summary?.withdrawn === true ? (
                            <span className="col-mini-tag" data-psb="collection-work-withdrawn">
                              {extra.withdrawnTag}
                            </span>
                          ) : null}
                        </div>
                        <div className="col-work-sub">{kindLabel}</div>
                      </a>
                      <div className="col-work-badges">
                        {belongSubs.map((sc) => (
                          <button
                            className="col-mini-tag"
                            key={sc.id}
                            onClick={() => {
                              if (directChildIdSet.has(sc.id)) {
                                setSubFilter(sc.id);
                              } else {
                                props.onSelect(sc.id);
                              }
                            }}
                            type="button"
                          >
                            {sc.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>
      </>
    );
  };

  const renderDeleteBlockedText = (): string | null => {
    const ds = props.deleteState;
    if (ds.phase !== 'failed') {
      return null;
    }
    if (ds.children !== undefined) {
      const names = formatLocaleList(
        ds.children.map((childId) => collectionNameById.get(childId) ?? childId),
        lang,
      );
      return `${text.deleteBlocked}${interpolate(text.deleteChildren, { names })}`;
    }
    if (ds.paths !== undefined) {
      return `${text.deleteBlockedReferenced}${interpolate(text.deleteReferencedPaths, {
        paths: formatLocaleList(ds.paths, lang),
      })}`;
    }
    return `${text.saveFailed}${messages.app.colon}${errorKindLabels[ds.errorKind]}`;
  };

  const deleteBlockedText = renderDeleteBlockedText();
  const pickerTargetCollection =
    pickerTargetColId === null ? null : (rowById.get(pickerTargetColId)?.collection ?? null);
  const showUnassignedSidebarEntry = unassignedWorks.length > 0 || isUnassignedView;

  return (
    <div
      className="collections-wrap"
      data-left-collapsed={leftCollapsed ? 'true' : undefined}
      data-psb="collections-page"
      id="view-collections"
      ref={rootRef}
    >
      <aside aria-label={text.heading} className="col-sidebar" id="col-sidebar">
        <div className="col-side-head">
          <h2 className="col-side-title">{text.heading}</h2>
          <button
            className={
              props.rows.length === 0
                ? 'btn btn-primary btn-sm btn-with-icon'
                : 'btn btn-sm btn-with-icon'
            }
            data-psb="collection-new-open"
            disabled={readOnly}
            id="col-new-btn"
            onClick={() => openCreateModal('')}
            type="button"
          >
            <PlusIcon size={14} />
            <span>{extra.newBtn}</span>
          </button>
        </div>

        <div
          aria-label={text.treeLabel}
          className="col-tree-list col-list"
          data-psb="collection-tree"
          id="col-tree-list"
          onKeyDown={handleTreeKeyDown}
          ref={treeListRef}
          role="tree"
        >
          {visibleRows.length === 0 ? (
            <div className="col-tree-empty" data-psb="collection-tree-empty">
              {text.emptyTitle}
            </div>
          ) : (
            <CollectionTreeItems
              collapsedIds={collapsedIds}
              isUnassignedView={isUnassignedView}
              onSelect={props.onSelect}
              onToggleCollapse={handleToggleCollapse}
              rows={visibleRows}
              selectedId={props.selectedId}
              uniqueCountFor={uniqueCountFor}
            />
          )}
        </div>

        {showUnassignedSidebarEntry ? (
          <div className="col-side-foot">
            <button
              aria-current={isUnassignedView ? 'true' : undefined}
              className={`col-tree-item col-unassigned-btn${isUnassignedView ? ' active' : ''}`}
              data-psb="collection-unassigned-entry"
              id="col-unassigned-btn"
              onClick={() => props.onSelect(UNASSIGNED_COLLECTION_ID)}
              type="button"
            >
              <span className="col-tree-label">
                <PhotoIcon size={14} />
                <span>{extra.unassignedNav}</span>
              </span>
              <span className="col-count-pill col-count-badge num">{unassignedWorks.length}</span>
            </button>
          </div>
        ) : null}
      </aside>

      <section
        aria-label={text.detailHeading}
        className="col-main"
        data-psb="collection-detail"
        id="col-main"
      >
        {readOnly ? (
          <div className="col-readonly-bar" data-psb="collections-readonly" role="status">
            {copy.common.readonlyBanner}
          </div>
        ) : null}

        {deleteBlockedText !== null ? (
          <div className="col-error-bar" role="alert">
            <span>{deleteBlockedText}</span>
            <button
              className="btn btn-sm"
              data-psb="collection-delete-cancel"
              onClick={props.onCancelDelete}
              type="button"
            >
              {text.deleteCancel}
            </button>
          </div>
        ) : props.outcome?.kind === 'failed' &&
          !renameModalOpen &&
          !reparentModalOpen &&
          pickerTargetCollection === null ? (
          <div className="col-error-bar" role="alert">
            <span>
              {text.saveFailed}
              {messages.app.colon}
              {props.outcome.detail ?? errorKindLabels[props.outcome.errorKind]}
            </span>
            {props.onClearOutcome === undefined ? null : (
              <button
                aria-label={copy.common.close}
                className="icon-btn icon-btn-sm"
                onClick={props.onClearOutcome}
                title={copy.common.close}
                type="button"
              >
                <CloseIcon size={14} />
              </button>
            )}
          </div>
        ) : null}

        {isUnassignedView ? (
          <>
            <header className="col-header col-main-head">
              <div className="col-header-main">
                <div className="col-title-line">
                  <SidebarFoldButton
                    collapsed={leftCollapsed}
                    onToggle={() => setLeftCollapsed((prev) => !prev)}
                  />
                  <h1 className="col-title">{extra.unassignedHeading}</h1>
                  <span className="col-count-badge num">
                    {interpolate(extra.countBadge, { count: unassignedWorks.length })}
                  </span>
                </div>
              </div>
            </header>
            <div className="col-scroll">
              {unassignedWorks.length === 0 ? (
                <div className="col-empty-box empty-state">
                  <strong>{extra.allWorksAssigned}</strong>
                </div>
              ) : (
                <div
                  className="col-works-grid col-unassigned-grid"
                  data-psb="collection-unassigned-grid"
                >
                  {unassignedWorks.map((work) => {
                    const title = work.title.trim() || copy.common.untitledWork;
                    const kindLabel =
                      work.kind === 'series' ? copy.media.kindSeries : copy.media.kindSingle;
                    return (
                      <div
                        className="col-work-card"
                        data-psb="collection-unassigned-card"
                        key={work.id}
                      >
                        <div className="col-work-stage">
                          <a
                            aria-label={interpolate(extra.openWorkAria, { title })}
                            className="col-work-stage-link"
                            href={workEditorHash(work.id)}
                          >
                            {(() => {
                              const resolved = resolveThumbAsset(work.coverAssetId);
                              return (
                                <WorkThumb
                                  assetId={resolved.id}
                                  focalPoint={resolved.asset?.focalPoint}
                                  mime={resolved.asset?.mime}
                                  title={title}
                                />
                              );
                            })()}
                          </a>
                          <div className="col-card-actions">
                            <a
                              aria-label={interpolate(extra.editWorkAria, { title })}
                              className="icon-btn icon-btn-sm"
                              href={workEditorHash(work.id)}
                              title={extra.editWorkTitle}
                            >
                              <EditIcon size={14} />
                            </a>
                          </div>
                        </div>
                        <div className="col-work-foot col-work-foot-stack">
                          <div className="col-work-title-row">
                            <a
                              className="col-work-name col-work-foot-link"
                              href={workEditorHash(work.id)}
                            >
                              {title}
                            </a>
                            {work.withdrawn === true ? (
                              <span className="col-mini-tag" data-psb="collection-work-withdrawn">
                                {extra.withdrawnTag}
                              </span>
                            ) : null}
                            <span className="col-work-kind">{kindLabel}</span>
                          </div>
                          {props.rows.length > 0 ? (
                            <Select
                              className="col-quick-assign"
                              dataPsb="collection-quick-assign"
                              disabled={readOnly || props.opSaving}
                              label={interpolate(extra.quickAssignAria, { title })}
                              onValueChange={(cid) => {
                                if (cid === '' || readOnly) {
                                  return;
                                }
                                if (props.onQuickAssignWork !== undefined) {
                                  void props.onQuickAssignWork(work.id, cid);
                                  return;
                                }
                                const targetCol = rowById.get(cid)?.collection;
                                if (
                                  targetCol !== undefined &&
                                  props.onUpdateCollectionWorks !== undefined
                                ) {
                                  void props.onUpdateCollectionWorks(cid, [
                                    ...targetCol.workIds,
                                    work.id,
                                  ]);
                                }
                              }}
                              options={props.rows.map((row) => ({
                                value: row.collection.id,
                                label: `${row.depth > 0 ? `${'  '.repeat(row.depth - 1)}└ ` : ''}${row.collection.name}`,
                              }))}
                              placeholder={extra.moveToCollectionPlaceholder}
                              size="sm"
                              value=""
                              variant="pill"
                            />
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        ) : selected === null ? (
          <>
            <header className="col-header col-main-head">
              <div className="col-header-main">
                <div className="col-title-line">
                  <SidebarFoldButton
                    collapsed={leftCollapsed}
                    onToggle={() => setLeftCollapsed((prev) => !prev)}
                  />
                  <h1 className="col-title">{text.heading}</h1>
                </div>
              </div>
            </header>
            <div className="col-scroll">
              <div className="col-empty-box empty-state">
                <strong>{props.rows.length === 0 ? text.emptyTitle : text.detailEmpty}</strong>
                {readOnly ? null : (
                  <button
                    className="btn btn-primary btn-with-icon"
                    onClick={() => openCreateModal('')}
                    type="button"
                  >
                    <PlusIcon size={14} />
                    <span>{copy.collections.newRootBtn}</span>
                  </button>
                )}
              </div>
            </div>
          </>
        ) : (
          <>
            <header className="col-header col-main-head">
              <div className="col-header-main">
                <div className="col-title-line">
                  <SidebarFoldButton
                    collapsed={leftCollapsed}
                    onToggle={() => setLeftCollapsed((prev) => !prev)}
                  />
                  {selected.parentId !== null && selected.parentName !== null ? (
                    <button
                      className="btn btn-sm col-crumb-btn"
                      data-psb="collection-crumb-parent"
                      id="col-crumb-parent"
                      onClick={() => {
                        if (selected.parentId !== null) {
                          props.onSelect(selected.parentId);
                        }
                      }}
                      type="button"
                    >
                      {selected.parentName} /
                    </button>
                  ) : null}
                  <h1 className="col-title">{selected.name}</h1>
                  {rowById.get(selected.id)?.collection.withdrawn === true ? (
                    <span className="col-mini-tag" data-psb="collection-withdrawn-badge">
                      {extra.withdrawnTag}
                    </span>
                  ) : null}
                  <span className="col-count-badge num">
                    {interpolate(extra.countBadge, { count: uniqueCountFor(selected.id, true) })}
                  </span>
                </div>
                {directChildren.length > 0 ? (
                  <div className="col-subhint">
                    {interpolate(extra.subCollectionCount, { count: directChildren.length })}
                  </div>
                ) : null}
              </div>

              <div className="col-header-actions">
                <button
                  className={
                    (
                      editableCol !== null
                        ? editableCol.workIds.length > 0
                        : uniqueCountFor(selected.id, true) > 0
                    )
                      ? 'btn btn-primary btn-with-icon'
                      : 'btn btn-with-icon'
                  }
                  data-psb="collection-add-works"
                  disabled={readOnly || props.opSaving}
                  id="col-pick-add"
                  onClick={openAddWorksPicker}
                  type="button"
                >
                  <PlusIcon size={14} />
                  <span>{extra.addWorksBtn}</span>
                </button>

                <Menu.Root>
                  <Menu.Trigger
                    className="btn btn-with-icon"
                    data-psb="collection-manage-btn"
                    disabled={readOnly || props.opSaving}
                    id="col-manage-btn"
                  >
                    <span>{extra.manageBtn}</span>
                    <ChevronDownIcon size={14} />
                  </Menu.Trigger>
                  <Menu.Portal className="psb-dialog-portal">
                    <Menu.Positioner
                      align="end"
                      className="col-manage-positioner"
                      side="bottom"
                      sideOffset={6}
                    >
                      <Menu.Popup
                        className="dropdown-popover col-manage-popover"
                        data-psb="collection-manage-popover"
                      >
                        <Menu.Item
                          className="popover-item"
                          data-psb="collection-menu-rename"
                          disabled={readOnly || props.opSaving}
                          onClick={openRenameModal}
                        >
                          <span className="popover-item-main">
                            <EditIcon size={14} />
                            <span>{extra.renameMenu}</span>
                          </span>
                        </Menu.Item>
                        <Menu.Item
                          className="popover-item"
                          data-psb="collection-menu-reparent"
                          disabled={readOnly || props.opSaving}
                          onClick={openReparentModal}
                        >
                          <span className="popover-item-main">
                            <CollectionIcon size={14} />
                            <span>{extra.reparentMenu}</span>
                          </span>
                        </Menu.Item>
                        <Menu.Item
                          className="popover-item"
                          data-psb="collection-menu-new-child"
                          disabled={readOnly || props.opSaving}
                          onClick={() => openCreateModal(selected.id)}
                        >
                          <span className="popover-item-main">
                            <PlusIcon size={14} />
                            <span>{extra.newSubMenu}</span>
                          </span>
                        </Menu.Item>
                        <div className="popover-sep" role="separator" />
                        <Menu.Item
                          className="popover-item"
                          data-psb="collection-up"
                          disabled={readOnly || props.opSaving || selectedRow?.canMoveUp !== true}
                          onClick={() => props.onMove(selected.id, 'up')}
                        >
                          <span className="popover-item-main">
                            <ArrowUpIcon size={14} />
                            <span>{extra.moveUpMenu}</span>
                          </span>
                        </Menu.Item>
                        <Menu.Item
                          className="popover-item"
                          data-psb="collection-down"
                          disabled={readOnly || props.opSaving || selectedRow?.canMoveDown !== true}
                          onClick={() => props.onMove(selected.id, 'down')}
                        >
                          <span className="popover-item-main">
                            <ArrowDownIcon size={14} />
                            <span>{extra.moveDownMenu}</span>
                          </span>
                        </Menu.Item>
                        <div className="popover-sep" role="separator" />
                        <Menu.Item
                          className="popover-item popover-item-danger"
                          data-psb="collection-delete"
                          disabled={readOnly || props.opSaving}
                          onClick={props.onArmDelete}
                        >
                          <span className="popover-item-main">
                            <TrashIcon size={14} />
                            <span>{extra.deleteMenu}</span>
                          </span>
                        </Menu.Item>
                      </Menu.Popup>
                    </Menu.Positioner>
                  </Menu.Portal>
                </Menu.Root>
              </div>
            </header>

            {directChildren.length > 0 ? (
              <div
                aria-label={extra.filterBySubAria}
                className={`col-subchips-bar ${subchipsFadeClass}`}
                ref={subchipsBarRef}
                role="group"
              >
                <button
                  aria-pressed={effectiveSubFilter === 'all'}
                  className="col-chip"
                  onClick={() => setSubFilter('all')}
                  type="button"
                >
                  <span>{extra.allSubFilter}</span>
                  <span className="col-chip-cnt num">{uniqueCountFor(selected.id, true)}</span>
                </button>
                {directChildren.map((sub) => (
                  <button
                    aria-pressed={effectiveSubFilter === sub.id}
                    className="col-chip"
                    key={sub.id}
                    onClick={() => setSubFilter(sub.id)}
                    type="button"
                  >
                    <span>{sub.name}</span>
                    <span className="col-chip-cnt num">{uniqueCountFor(sub.id, true)}</span>
                  </button>
                ))}
                {activeSubCol !== null ? (
                  <button
                    className="btn btn-sm btn-with-icon col-chip-action"
                    onClick={() => {
                      setSubFilter('all');
                      props.onSelect(activeSubCol.id);
                    }}
                    type="button"
                  >
                    <span>{interpolate(extra.manageSubAction, { name: activeSubCol.name })}</span>
                    <ChevronRightIcon size={14} />
                  </button>
                ) : null}
                <button
                  className="btn btn-sm btn-with-icon col-chip-action"
                  disabled={readOnly}
                  onClick={() => openCreateModal(selected.id)}
                  type="button"
                >
                  <PlusIcon size={14} />
                  <span>{extra.newSubBtn}</span>
                </button>
              </div>
            ) : null}

            <div className="col-scroll">
              {editableCol !== null
                ? renderEditableGrid(editableCol.id, editableCol.name, editableCol.workIds)
                : renderParentSummaryView()}
            </div>
          </>
        )}
      </section>

      {/* 新建合集弹窗 */}
      <NativeModalDialog
        className="col-modal-narrow"
        dataPsb="collection-create-dialog"
        dismissible={!props.creating}
        id="new-col-modal"
        labelledBy="nc-modal-title"
        onClose={() => {
          if (!props.creating) {
            setCreateModalOpen(false);
          }
        }}
        open={createModalOpen}
      >
        <div className="col-modal-head">
          <h2 className="col-modal-title" id="nc-modal-title">
            {copy.collections.newDialogTitle}
          </h2>
          <button
            aria-label={copy.common.close}
            className="icon-btn icon-btn-sm"
            disabled={props.creating}
            id="new-col-close"
            onClick={() => setCreateModalOpen(false)}
            title={copy.common.close}
            type="button"
          >
            <CloseIcon size={16} />
          </button>
        </div>
        <div className="col-modal-body">
          <div className="insp-row">
            <div className="insp-label-bar">
              <label className="insp-label" htmlFor="nc-name">
                {copy.collections.nameLabel}
              </label>
              <span
                className="insp-count num"
                data-over={createNameOverLimit ? 'true' : 'false'}
                id="nc-name-cnt"
                style={
                  createNameOverLimit ? { color: 'var(--psb-danger, var(--danger))' } : undefined
                }
              >
                {createNameCount}/20
              </span>
            </div>
            <input
              aria-invalid={createNameOverLimit ? 'true' : undefined}
              className="field-input"
              data-psb="collection-create-name"
              disabled={readOnly || props.creating}
              id="nc-name"
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                props.onCreateNameChange(event.target.value)
              }
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !readOnly &&
                  !props.creating &&
                  !createNameOverLimit &&
                  props.createName.trim().length > 0
                ) {
                  event.preventDefault();
                  props.onCreate();
                }
              }}
              placeholder={copy.collections.namePlaceholder}
              type="text"
              value={props.createName}
            />
            {createNameOverLimit ? (
              <p className="col-modal-error" role="alert">
                {extra.nameTooLong}
              </p>
            ) : null}
          </div>
          <div className="insp-row">
            <label className="insp-label" htmlFor="nc-parent">
              {copy.collections.parentLabel}
            </label>
            <Select
              dataPsb="collection-create-parent"
              disabled={readOnly || props.creating}
              id="nc-parent"
              onValueChange={props.onCreateParentChange}
              options={[
                { value: '', label: text.parentRoot },
                ...props.createParentOptions.map((option) => ({
                  value: option.id,
                  label: option.name,
                })),
              ]}
              value={props.createParentId}
            />
          </div>
          {props.createError !== null ? (
            <p className="col-modal-error" role="alert">
              {text.createFailed}
              {messages.app.colon}
              {errorKindLabels[props.createError]}
            </p>
          ) : null}
        </div>
        <div className="picker-foot">
          <button
            className="btn"
            disabled={props.creating}
            id="new-col-cancel"
            onClick={() => setCreateModalOpen(false)}
            type="button"
          >
            {copy.common.cancel}
          </button>
          <button
            className="btn btn-primary"
            data-psb="collection-create"
            disabled={
              readOnly ||
              props.creating ||
              createNameOverLimit ||
              props.createName.trim().length === 0
            }
            id="new-col-confirm"
            onClick={props.onCreate}
            type="button"
          >
            {props.creating ? text.creating : extra.createBtn}
          </button>
        </div>
      </NativeModalDialog>

      {/* 重命名合集弹窗 */}
      <NativeModalDialog
        className="col-modal-narrow"
        dataPsb="collection-rename-dialog"
        dismissible={!props.opSaving}
        id="rename-col-modal"
        labelledBy="rc-modal-title"
        onClose={() => {
          if (!props.opSaving) {
            setRenameModalOpen(false);
          }
        }}
        open={renameModalOpen && selected !== null}
      >
        <div className="col-modal-head">
          <h2 className="col-modal-title" id="rc-modal-title">
            {extra.renameDialogTitle}
          </h2>
          <button
            aria-label={copy.common.close}
            className="icon-btn icon-btn-sm"
            disabled={props.opSaving}
            onClick={() => setRenameModalOpen(false)}
            title={copy.common.close}
            type="button"
          >
            <CloseIcon size={16} />
          </button>
        </div>
        <div className="col-modal-body">
          {siteLocales.length > 1 && props.onRenameLocalizedDraftChange !== undefined ? (
            <div className="psb-locale-bar" data-psb="collection-rename-locale-bar">
              <div
                className={`psb-locale-pills ${renameLocaleFade.className}`}
                ref={renameLocaleTabsRef}
                role="tablist"
              >
                {siteLocales.map((loc) => {
                  const isSource = loc === sourceLocale;
                  const val = isSource
                    ? props.renameDraft
                    : (props.renameLocalizedDraft?.[loc] ?? '');
                  const filled = val.trim().length > 0;
                  const isTabOver = renameOverLimitLocales.includes(loc);
                  return (
                    <button
                      aria-selected={renameLocale === loc}
                      className={`psb-locale-pill${renameLocale === loc ? ' is-active' : ''}${isTabOver ? ' is-over-limit' : ''}`}
                      data-over-limit={isTabOver ? 'true' : undefined}
                      data-psb={`collection-rename-locale-${loc}`}
                      key={loc}
                      onClick={() => setRenameLocale(loc)}
                      role="tab"
                      type="button"
                    >
                      <span
                        className={`psb-locale-dot${isTabOver ? ' is-over-limit' : filled ? ' is-filled' : ''}`}
                      />
                      <span>{localeDisplayName(loc)}</span>
                    </button>
                  );
                })}
              </div>
              <span
                className="psb-locale-progress num"
                data-psb="collection-rename-locale-progress"
              >
                {`${
                  siteLocales.filter((loc) =>
                    loc === sourceLocale
                      ? props.renameDraft.trim().length > 0
                      : (props.renameLocalizedDraft?.[loc] ?? '').trim().length > 0,
                  ).length
                }/${siteLocales.length}`}
              </span>
            </div>
          ) : null}
          <div className="insp-row">
            <div className="insp-label-bar">
              <label className="insp-label" htmlFor="rc-name">
                {copy.collections.nameLabel}
              </label>
              <span
                className="insp-count num"
                data-over={renameActiveOverLimit ? 'true' : 'false'}
                style={
                  renameActiveOverLimit ? { color: 'var(--psb-danger, var(--danger))' } : undefined
                }
              >
                {renameActiveCount}/20
              </span>
            </div>
            <input
              aria-invalid={renameActiveOverLimit ? 'true' : undefined}
              className="field-input"
              data-psb="collection-rename-input"
              disabled={readOnly || props.opSaving}
              id="rc-name"
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                if (renameLocale === sourceLocale) {
                  props.onRenameDraftChange(event.target.value);
                } else {
                  props.onRenameLocalizedDraftChange?.(renameLocale, event.target.value);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && canRename && !props.opSaving) {
                  event.preventDefault();
                  props.onRename();
                }
              }}
              placeholder={renameLocale !== sourceLocale ? props.renameDraft : undefined}
              type="text"
              value={renameActiveValue}
            />
            {renameAnyOverLimit ? (
              <p className="col-modal-error" role="alert">
                {renameActiveOverLimit
                  ? extra.nameTooLong
                  : interpolate(extra.nameTooLongOtherLocales, {
                      locales: formatLocaleList(
                        renameOverLimitLocales
                          .filter((loc) => loc !== renameLocale)
                          .map((loc) => localeDisplayName(loc)),
                        lang,
                      ),
                    })}
              </p>
            ) : null}
          </div>
          {props.outcome?.kind === 'failed' ? (
            <p className="col-modal-error" role="alert">
              {text.saveFailed}
              {messages.app.colon}
              {props.outcome.detail ?? errorKindLabels[props.outcome.errorKind]}
            </p>
          ) : null}
        </div>
        <div className="picker-foot">
          <button
            className="btn"
            disabled={props.opSaving}
            onClick={() => setRenameModalOpen(false)}
            type="button"
          >
            {copy.common.cancel}
          </button>
          <button
            className="btn btn-primary"
            data-psb="collection-rename"
            disabled={!canRename || props.opSaving}
            onClick={props.onRename}
            type="button"
          >
            {props.opSaving ? text.saving : text.rename}
          </button>
        </div>
      </NativeModalDialog>

      {/* 调整上级合集弹窗 */}
      <NativeModalDialog
        className="col-modal-narrow"
        dataPsb="collection-reparent-dialog"
        dismissible={!props.opSaving}
        id="reparent-col-modal"
        labelledBy="rp-modal-title"
        onClose={() => {
          if (!props.opSaving) {
            setReparentModalOpen(false);
          }
        }}
        open={reparentModalOpen && selected !== null}
      >
        <div className="col-modal-head">
          <h2 className="col-modal-title" id="rp-modal-title">
            {extra.reparentDialogTitle}
          </h2>
          <button
            aria-label={copy.common.close}
            className="icon-btn icon-btn-sm"
            disabled={props.opSaving}
            onClick={() => setReparentModalOpen(false)}
            title={copy.common.close}
            type="button"
          >
            <CloseIcon size={16} />
          </button>
        </div>
        <div className="col-modal-body">
          <div className="insp-row">
            <label className="insp-label" htmlFor="rp-parent">
              {text.reparentLabel}
            </label>
            <Select
              dataPsb="collection-reparent-select"
              disabled={readOnly || props.opSaving}
              id="rp-parent"
              onValueChange={props.onReparentDraftChange}
              options={[
                { value: '', label: text.parentRoot },
                ...props.reparentOptions.map((option) => ({
                  value: option.id,
                  label: option.name,
                })),
              ]}
              value={props.reparentDraft}
            />
          </div>
          {props.outcome?.kind === 'failed' ? (
            <p className="col-modal-error" role="alert">
              {text.saveFailed}
              {messages.app.colon}
              {props.outcome.detail ?? errorKindLabels[props.outcome.errorKind]}
            </p>
          ) : null}
        </div>
        <div className="picker-foot">
          <button
            className="btn"
            disabled={props.opSaving}
            onClick={() => setReparentModalOpen(false)}
            type="button"
          >
            {copy.common.cancel}
          </button>
          <button
            className="btn btn-primary"
            data-psb="collection-reparent"
            disabled={!canReparent || props.opSaving}
            onClick={() => {
              setSubmittedReparentTarget(props.reparentDraft);
              props.onReparent();
            }}
            type="button"
          >
            {props.opSaving ? text.saving : text.reparent}
          </button>
        </div>
      </NativeModalDialog>

      {/* 添加作品多选弹窗 */}
      {pickerTargetCollection !== null ? (
        <WorkMultiPickerDialog
          assetById={assetById}
          collectionsOfWorkMap={collectionsOfWorkMap}
          onClose={() => setPickerTargetColId(null)}
          onConfirm={async (nextWorkIds) => {
            if (readOnly || props.onUpdateCollectionWorks === undefined) {
              return { ok: false };
            }
            return props.onUpdateCollectionWorks(pickerTargetCollection.id, nextWorkIds);
          }}
          readOnly={readOnly}
          targetCollection={pickerTargetCollection}
          works={normalizedWorks}
        />
      ) : null}

      {/* 删除合集安全确认弹窗 */}
      {selected !== null && props.deleteState.phase !== 'idle' ? (
        <DeleteCollectionDialog
          allCollections={allCollections}
          blockedText={deleteBlockedText}
          childCollections={directChildren}
          collectionsOfWorkMap={collectionsOfWorkMap}
          deleteState={props.deleteState}
          onCancel={props.onCancelDelete}
          onConfirmDirect={props.onDelete}
          onConfirmWithStrategy={props.onDeleteWithStrategy}
          readOnly={readOnly}
          reparentTargets={props.reparentOptions}
          selected={selected}
        />
      ) : null}
    </div>
  );
}

function EditableCollectionGrid(props: {
  readonly targetColId: string;
  readonly targetColName: string;
  readonly workIds: readonly string[];
  readonly readOnly: boolean;
  readonly opSaving: boolean;
  readonly canDrag: boolean;
  readonly canMutateTarget: boolean;
  readonly canReorderTarget: boolean;
  readonly lang: Locale;
  readonly copy: ReturnType<typeof u3Copy>;
  readonly extra: CollectionsExtraText;
  readonly workSummaryMap: ReadonlyMap<string, WorkSummaryView>;
  readonly collectionsOfWorkMap: ReadonlyMap<
    string,
    readonly { readonly id: string; readonly name: string }[]
  >;
  readonly resolveThumbAsset: (assetId: string | null | undefined) => {
    readonly id: string | null;
    readonly asset: AssetSummaryView | undefined;
  };
  readonly nameOf: (id: string) => string;
  readonly onOpenAddWorksPicker: () => void;
  readonly onMoveWork: (workId: string, direction: 'left' | 'right') => void;
  readonly onRemoveWork: (workId: string) => void;
  readonly onReorderDrop: (fromId: string, toId: string, side: 'before' | 'after') => void;
}): ReactElement {
  const [dragWorkId, setDragWorkId] = useState<string | null>(null);
  const dragWorkIdRef = useRef<string | null>(null);
  const [dropHint, setDropHint] = useState<{
    readonly workId: string;
    readonly side: 'before' | 'after';
  } | null>(null);

  if (props.workIds.length === 0) {
    return (
      <div className="col-empty-box empty-state" data-psb="collection-works-empty">
        <span>{interpolate(props.extra.emptyColWithName, { name: props.targetColName })}</span>
        {props.readOnly ? null : (
          <button
            className="btn btn-primary btn-with-icon"
            data-psb="collection-empty-add"
            disabled={props.opSaving}
            id="col-empty-add"
            onClick={props.onOpenAddWorksPicker}
            type="button"
          >
            <PlusIcon size={14} />
            <span>{props.extra.addWorksBtn}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="col-works-grid" data-psb="collection-works-grid">
      {props.workIds.map((workId, idx) => {
        const summary = props.workSummaryMap.get(workId);
        const title =
          (summary?.title ?? props.nameOf(workId)).trim() || props.copy.common.untitledWork;
        const otherCols = (props.collectionsOfWorkMap.get(workId) ?? []).filter(
          (c) => c.id !== props.targetColId,
        );
        const kindLabel =
          summary?.kind === 'series' ? props.copy.media.kindSeries : props.copy.media.kindSingle;
        const subMeta = [
          kindLabel,
          otherCols.length > 0
            ? interpolate(props.extra.alsoInCols, {
                names: formatLocaleList(
                  otherCols.map((c) => c.name),
                  props.lang,
                ),
              })
            : '',
        ]
          .filter((part) => part.length > 0)
          .join(' · ');

        const isDropTarget = dropHint?.workId === workId;
        const resolved = props.resolveThumbAsset(summary?.coverAssetId ?? null);

        return (
          <div
            className="col-work-card"
            data-dragging={dragWorkId === workId ? 'true' : undefined}
            data-drop-side={isDropTarget ? dropHint.side : undefined}
            data-psb="collection-work-item"
            data-work-id={workId}
            draggable={props.canDrag}
            key={workId}
            onDragEnd={() => {
              dragWorkIdRef.current = null;
              setDragWorkId(null);
              setDropHint(null);
            }}
            onDragLeave={(event: DragEvent<HTMLDivElement>) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setDropHint((prev) => (prev?.workId === workId ? null : prev));
              }
            }}
            onDragOver={(event: DragEvent<HTMLDivElement>) => {
              const activeDragId = dragWorkIdRef.current ?? dragWorkId;
              if (!props.canDrag || activeDragId === null || activeDragId === workId) {
                return;
              }
              event.preventDefault();
              if (event.dataTransfer !== null) {
                event.dataTransfer.dropEffect = 'move';
              }
              const rect = event.currentTarget.getBoundingClientRect();
              const side: 'before' | 'after' =
                rect.width > 0
                  ? event.clientX < rect.left + rect.width / 2
                    ? 'before'
                    : 'after'
                  : props.workIds.indexOf(activeDragId) > idx
                    ? 'before'
                    : 'after';
              setDropHint((prev) =>
                prev?.workId === workId && prev.side === side ? prev : { workId, side },
              );
            }}
            onDragStart={(event: DragEvent<HTMLDivElement>) => {
              if (!props.canDrag) {
                event.preventDefault();
                return;
              }
              dragWorkIdRef.current = workId;
              setDragWorkId(workId);
              if (event.dataTransfer !== null) {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', workId);
              }
            }}
            onDrop={(event: DragEvent<HTMLDivElement>) => {
              event.preventDefault();
              const fromId =
                dragWorkIdRef.current ??
                dragWorkId ??
                event.dataTransfer?.getData('text/plain') ??
                '';
              const rect = event.currentTarget.getBoundingClientRect();
              const fallbackSide: 'before' | 'after' =
                rect.width > 0 && event.clientX >= rect.left + rect.width / 2 ? 'after' : 'before';
              const side = dropHint?.workId === workId ? dropHint.side : fallbackSide;
              dragWorkIdRef.current = null;
              setDragWorkId(null);
              setDropHint(null);
              if (fromId !== '' && fromId !== workId) {
                props.onReorderDrop(fromId, workId, side);
              }
            }}
            onKeyDown={(event) => {
              if (
                !props.canReorderTarget ||
                !event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                isTextInputTarget(event.target)
              ) {
                return;
              }
              if (event.key === 'ArrowLeft') {
                event.preventDefault();
                if (idx > 0) {
                  props.onMoveWork(workId, 'left');
                }
              } else if (event.key === 'ArrowRight') {
                event.preventDefault();
                if (idx < props.workIds.length - 1) {
                  props.onMoveWork(workId, 'right');
                }
              }
            }}
          >
            <div className="col-work-stage">
              <a
                aria-label={interpolate(props.extra.openWorkAria, { title })}
                className="col-work-stage-link"
                href={workEditorHash(workId)}
              >
                <WorkThumb
                  assetId={resolved.id}
                  focalPoint={resolved.asset?.focalPoint}
                  mime={resolved.asset?.mime}
                  title={title}
                />
              </a>
              <div
                aria-label={interpolate(props.extra.workActionsAria, { title })}
                className="col-card-actions"
                role="toolbar"
              >
                {props.canReorderTarget ? (
                  <>
                    <button
                      aria-label={`${props.copy.collections.moveWorkLeft} ${title}`}
                      className="icon-btn icon-btn-sm"
                      disabled={idx === 0 || props.opSaving}
                      onClick={() => props.onMoveWork(workId, 'left')}
                      title={props.copy.collections.moveWorkLeft}
                      type="button"
                    >
                      <ChevronLeftIcon size={14} />
                    </button>
                    <button
                      aria-label={`${props.copy.collections.moveWorkRight} ${title}`}
                      className="icon-btn icon-btn-sm"
                      disabled={idx === props.workIds.length - 1 || props.opSaving}
                      onClick={() => props.onMoveWork(workId, 'right')}
                      title={props.copy.collections.moveWorkRight}
                      type="button"
                    >
                      <ChevronRightIcon size={14} />
                    </button>
                  </>
                ) : null}
                <a
                  aria-label={interpolate(props.extra.editWorkAria, { title })}
                  className="icon-btn icon-btn-sm"
                  href={workEditorHash(workId)}
                  title={props.extra.editWorkTitle}
                >
                  <EditIcon size={14} />
                </a>
                {props.canMutateTarget ? (
                  <button
                    aria-label={interpolate(props.extra.removeWorkFromColAria, {
                      col: props.targetColName,
                      title,
                    })}
                    className="icon-btn icon-btn-sm icon-btn-danger"
                    data-psb="collection-work-remove"
                    disabled={props.opSaving}
                    onClick={() => props.onRemoveWork(workId)}
                    title={props.extra.removeWorkTitle}
                    type="button"
                  >
                    <CloseIcon size={14} />
                  </button>
                ) : null}
              </div>
            </div>
            <a className="col-work-foot col-work-foot-link" href={workEditorHash(workId)}>
              <div style={{ minWidth: 0 }}>
                <div className="col-work-name">
                  <span className="col-order-num num">{String(idx + 1).padStart(2, '0')}</span>
                  <span>{title}</span>
                  {summary?.withdrawn === true ? (
                    <span className="col-mini-tag" data-psb="collection-work-withdrawn">
                      {props.extra.withdrawnTag}
                    </span>
                  ) : null}
                </div>
                <div className="col-work-sub">{subMeta}</div>
              </div>
            </a>
          </div>
        );
      })}
    </div>
  );
}

function CollectionTreeItems(props: {
  readonly rows: readonly CollectionTreeRow[];
  readonly selectedId: string | null;
  readonly isUnassignedView: boolean;
  readonly collapsedIds: ReadonlySet<string>;
  readonly uniqueCountFor: (colId: string, includeDescendants: boolean) => number;
  readonly onSelect: (id: string) => void;
  readonly onToggleCollapse: (id: string) => void;
}): ReactElement {
  const lang = useUiLanguage();
  const extra = pickText(COLLECTIONS_EXTRA_TEXT, lang);
  const { rows } = props;
  const elements: ReactElement[] = [];
  let index = 0;

  while (index < rows.length) {
    const row = rows[index];
    if (row === undefined) {
      break;
    }
    const col = row.collection;
    const selected = !props.isUnassignedView && col.id === props.selectedId;
    const isCollapsed = props.collapsedIds.has(col.id);
    const hasChildren = row.hasChildren === true;
    const count = props.uniqueCountFor(col.id, true);

    elements.push(
      <div
        aria-expanded={hasChildren ? !isCollapsed : undefined}
        className="col-tree-row"
        data-depth={row.depth}
        data-psb="collection-row"
        data-psb-id={col.id}
        data-selected={selected ? 'true' : 'false'}
        key={col.id}
        role="treeitem"
      >
        {hasChildren ? (
          <button
            aria-expanded={!isCollapsed}
            aria-label={interpolate(isCollapsed ? extra.expandNodeAria : extra.collapseNodeAria, {
              name: col.name,
            })}
            className="col-tree-fold"
            data-psb="collection-fold"
            onClick={(event) => {
              event.stopPropagation();
              props.onToggleCollapse(col.id);
            }}
            type="button"
          >
            {isCollapsed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
          </button>
        ) : (
          <span aria-hidden="true" className="col-tree-fold-spacer" />
        )}
        <button
          aria-current={selected ? 'true' : undefined}
          aria-pressed={selected ? 'true' : 'false'}
          className={`col-tree-item${selected ? ' active' : ''}`}
          data-psb="collection-select"
          onClick={() => props.onSelect(col.id)}
          type="button"
        >
          <span className="col-tree-label">
            <span>{col.name}</span>
            {col.withdrawn === true ? (
              <span className="col-mini-tag" data-psb="collection-withdrawn-badge">
                {extra.withdrawnTag}
              </span>
            ) : null}
          </span>
          <span className="col-count-pill col-count-badge num">{count}</span>
        </button>
      </div>,
    );

    const childRows: CollectionTreeRow[] = [];
    let cursor = index + 1;
    while (cursor < rows.length) {
      const next = rows[cursor];
      if (next === undefined || next.depth <= row.depth) {
        break;
      }
      childRows.push(next);
      cursor += 1;
    }
    if (childRows.length > 0) {
      const anyChildHasChildren = childRows.some((cr) => cr.hasChildren === true || cr.depth > 1);
      elements.push(
        <div className="col-tree-children" key={`${col.id}:children`} role="group">
          {childRows.map((childRow) => {
            const sub = childRow.collection;
            const subSelected = !props.isUnassignedView && sub.id === props.selectedId;
            const subCollapsed = props.collapsedIds.has(sub.id);
            const subHasChildren = childRow.hasChildren === true;
            const subIndent = childRow.depth > 1 ? (childRow.depth - 1) * 14 : 0;
            const subCount = props.uniqueCountFor(sub.id, true);
            return (
              <div
                aria-expanded={subHasChildren ? !subCollapsed : undefined}
                className="col-tree-row"
                data-depth={childRow.depth}
                data-psb="collection-row"
                data-psb-id={sub.id}
                data-selected={subSelected ? 'true' : 'false'}
                key={sub.id}
                role="treeitem"
                style={subIndent > 0 ? { paddingLeft: `${subIndent}px` } : undefined}
              >
                {subHasChildren ? (
                  <button
                    aria-expanded={!subCollapsed}
                    aria-label={interpolate(
                      subCollapsed ? extra.expandNodeAria : extra.collapseNodeAria,
                      { name: sub.name },
                    )}
                    className="col-tree-fold"
                    data-psb="collection-fold"
                    onClick={(event) => {
                      event.stopPropagation();
                      props.onToggleCollapse(sub.id);
                    }}
                    type="button"
                  >
                    {subCollapsed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
                  </button>
                ) : anyChildHasChildren ? (
                  <span aria-hidden="true" className="col-tree-fold-spacer" />
                ) : null}
                <button
                  aria-current={subSelected ? 'true' : undefined}
                  aria-pressed={subSelected ? 'true' : 'false'}
                  className={`col-tree-item is-child${subSelected ? ' active' : ''}`}
                  data-psb="collection-select"
                  onClick={() => props.onSelect(sub.id)}
                  type="button"
                >
                  <span className="col-tree-label">
                    <span>{sub.name}</span>
                    {sub.withdrawn === true ? (
                      <span className="col-mini-tag" data-psb="collection-withdrawn-badge">
                        {extra.withdrawnTag}
                      </span>
                    ) : null}
                  </span>
                  <span className="col-count-pill col-count-badge num">{subCount}</span>
                </button>
              </div>
            );
          })}
        </div>,
      );
    }
    index = cursor;
  }

  return <>{elements}</>;
}

function WorkMultiPickerDialog(props: {
  readonly targetCollection: {
    readonly id: string;
    readonly name: string;
    readonly workIds: readonly string[];
  };
  readonly works: readonly WorkSummaryView[];
  readonly assetById: ReadonlyMap<string, AssetSummaryView>;
  readonly collectionsOfWorkMap: ReadonlyMap<
    string,
    readonly {
      readonly id: string;
      readonly name: string;
      readonly nameLocalized?: Localized<string>;
    }[]
  >;
  readonly readOnly: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (nextWorkIds: readonly string[]) => Promise<CollectionWorksUpdateResult>;
}): ReactElement {
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const extra = pickText(COLLECTIONS_EXTRA_TEXT, lang);
  const [query, setQuery] = useState('');
  const [filterKind, setFilterKind] = useState<PickerFilter>('all');
  const [selectedSet, setSelectedSet] = useState<ReadonlySet<string>>(
    () => new Set(props.targetCollection.workIds),
  );
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const aliveRef = useRef(true);
  const savingRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const visibleWorks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return props.works.filter((work) => {
      const cols = props.collectionsOfWorkMap.get(work.id) ?? [];
      const colNames = cols
        .map((c) => `${c.name} ${Object.values(c.nameLocalized ?? {}).join(' ')}`)
        .join(' ');
      const titleLocText = Object.values(work.titleLocalized ?? {}).join(' ');
      const matchQuery =
        q.length === 0 ||
        work.title.toLowerCase().includes(q) ||
        titleLocText.toLowerCase().includes(q) ||
        colNames.toLowerCase().includes(q);
      const matchKind =
        filterKind === 'all' ||
        (filterKind === 'unassigned' && cols.length === 0) ||
        (filterKind === 'single' && work.kind === 'single') ||
        (filterKind === 'series' && work.kind === 'series');
      return matchQuery && matchKind;
    });
  }, [filterKind, props.collectionsOfWorkMap, props.works, query]);

  const allVisibleSelected =
    visibleWorks.length > 0 && visibleWorks.every((work) => selectedSet.has(work.id));

  const toggleWork = (workId: string): void => {
    if (props.readOnly || saving) {
      return;
    }
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (next.has(workId)) {
        next.delete(workId);
      } else {
        next.add(workId);
      }
      return next;
    });
    setErrorText(null);
  };

  const toggleAllVisible = (): void => {
    if (props.readOnly || saving || visibleWorks.length === 0) {
      return;
    }
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const w of visibleWorks) {
          next.delete(w.id);
        }
      } else {
        for (const w of visibleWorks) {
          next.add(w.id);
        }
      }
      return next;
    });
    setErrorText(null);
  };

  const handleConfirm = async (): Promise<void> => {
    if (props.readOnly || saving || savingRef.current) {
      return;
    }
    const validIds = new Set(props.works.map((w) => w.id));
    const currentIds = props.targetCollection.workIds.filter((id) => validIds.has(id));
    const currentSet = new Set(currentIds);
    const kept = currentIds.filter((id) => selectedSet.has(id));
    const added = props.works
      .map((w) => w.id)
      .filter((id) => selectedSet.has(id) && !currentSet.has(id));
    const nextWorkIds = [...kept, ...added];

    if (
      nextWorkIds.length === currentIds.length &&
      nextWorkIds.every((id, index) => id === currentIds[index])
    ) {
      props.onClose();
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setErrorText(null);
    let outcome: CollectionWorksUpdateResult;
    try {
      outcome = await props.onConfirm(nextWorkIds);
    } catch {
      outcome = { ok: false };
    } finally {
      savingRef.current = false;
      if (aliveRef.current) {
        setSaving(false);
      }
    }
    if (!aliveRef.current) {
      return;
    }
    if (typeof outcome === 'boolean') {
      if (outcome) {
        props.onClose();
        return;
      }
      setErrorText(extra.pickerUpdateFailed);
      return;
    }
    if (outcome.ok) {
      props.onClose();
      return;
    }
    setErrorText(
      outcome.error !== undefined && outcome.error.length > 0
        ? outcome.error
        : extra.pickerUpdateFailed,
    );
  };

  return (
    <NativeModalDialog
      dataPsb="collection-picker-dialog"
      dismissible={!saving}
      id="picker-modal"
      labelledBy="picker-title"
      onClose={() => {
        if (!saving) {
          props.onClose();
        }
      }}
      open
    >
      <div className="col-modal-head">
        <h2 className="col-modal-title" id="picker-title">
          {interpolate(extra.pickerDialogTitle, { name: props.targetCollection.name })}
        </h2>
        <button
          aria-label={copy.common.close}
          className="icon-btn icon-btn-sm"
          disabled={saving}
          id="picker-close"
          onClick={props.onClose}
          title={copy.common.close}
          type="button"
        >
          <CloseIcon size={16} />
        </button>
      </div>

      <div className="picker-toolbar" id="picker-toolbar">
        <input
          aria-label={extra.pickerSearchAria}
          className="field-input"
          id="picker-work-search"
          onChange={(event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)}
          placeholder={extra.pickerSearchPlaceholder}
          type="search"
          value={query}
        />
        <div aria-label={extra.pickerFilterAria} className="picker-filter-pills" role="group">
          {(
            [
              { key: 'all', label: copy.media.tabAll },
              { key: 'unassigned', label: extra.pickerUnassignedPill },
              { key: 'single', label: copy.media.tabSingle },
              { key: 'series', label: copy.media.tabSeries },
            ] as const
          ).map((pill) => (
            <button
              aria-pressed={filterKind === pill.key}
              className="btn btn-sm"
              data-pkfilt={pill.key}
              key={pill.key}
              onClick={() => setFilterKind(pill.key)}
              type="button"
            >
              {pill.label}
            </button>
          ))}
        </div>
        <button
          className="btn btn-sm btn-with-icon"
          disabled={visibleWorks.length === 0 || props.readOnly || saving}
          id="picker-toggle-vis"
          onClick={toggleAllVisible}
          type="button"
        >
          <CheckIcon size={14} />
          <span>
            {allVisibleSelected ? extra.pickerUnselectVisible : extra.pickerSelectVisible}
          </span>
        </button>
      </div>

      <div
        className="picker-grid picker-grid-works"
        data-psb="collection-assignment-grid"
        id="picker-grid"
      >
        {visibleWorks.length === 0 ? (
          <div className="col-picker-empty">{extra.pickerNoMatch}</div>
        ) : (
          visibleWorks.map((work) => {
            const title = work.title.trim() || copy.common.untitledWork;
            const checked = selectedSet.has(work.id);
            const cols = props.collectionsOfWorkMap.get(work.id) ?? [];
            const inTarget = cols.some((c) => c.id === props.targetCollection.id);
            return (
              <button
                aria-label={title}
                aria-pressed={checked}
                className="picker-work-card"
                data-psb="collection-assignment-card"
                disabled={props.readOnly || saving}
                key={work.id}
                onClick={() => toggleWork(work.id)}
                type="button"
              >
                <div className="picker-work-stage">
                  {(() => {
                    const found =
                      work.coverAssetId !== null
                        ? props.assetById.get(work.coverAssetId)
                        : undefined;
                    const resolvedId =
                      work.coverAssetId !== null &&
                      (props.assetById.size === 0 || found !== undefined)
                        ? work.coverAssetId
                        : null;
                    return (
                      <WorkThumb
                        assetId={resolvedId}
                        focalPoint={found?.focalPoint}
                        mime={found?.mime}
                        title={title}
                      />
                    );
                  })()}
                  <span aria-hidden="true" className="picker-work-check">
                    {checked ? <CheckIcon size={12} /> : null}
                  </span>
                  <span className="picker-work-kind">
                    {work.kind === 'series' ? copy.media.kindSeries : copy.media.kindSingle}
                  </span>
                </div>
                <div className="picker-work-foot">
                  <span className="picker-work-name">
                    {title}
                    {work.withdrawn === true ? (
                      <span className="col-mini-tag" data-psb="picker-work-withdrawn">
                        {extra.withdrawnTag}
                      </span>
                    ) : null}
                  </span>
                  {cols.length > 0 ? (
                    <span
                      className="picker-work-cols"
                      data-psb={inTarget ? 'collection-assigned-badge' : undefined}
                    >
                      {cols.map((c) => c.name).join(' · ')}
                    </span>
                  ) : (
                    <span className="picker-work-cols is-empty">{extra.pickerWorkUnassigned}</span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      {errorText !== null ? (
        <div className="col-picker-error" role="alert">
          {errorText}
        </div>
      ) : null}

      <div className="picker-foot" id="picker-foot">
        <span className="picker-sel-count num" id="picker-sel-count">
          {interpolate(extra.pickerSelectedWorks, { count: selectedSet.size })}
        </span>
        <div style={{ display: 'flex', gap: '8px', marginLeft: 'auto' }}>
          <button
            className="btn"
            disabled={saving}
            id="picker-cancel-btn"
            onClick={props.onClose}
            type="button"
          >
            {copy.common.cancel}
          </button>
          <button
            className="btn btn-primary"
            data-psb="collection-assign-submit"
            disabled={props.readOnly || saving}
            id="picker-confirm-btn"
            onClick={() => void handleConfirm()}
            type="button"
          >
            {saving ? copy.common.saving : copy.common.confirm}
          </button>
        </div>
      </div>
    </NativeModalDialog>
  );
}

function DeleteCollectionDialog(props: {
  readonly selected: {
    readonly id: string;
    readonly name: string;
    readonly workIds: readonly string[];
  };
  readonly allCollections: readonly CollectionSummaryView[];
  readonly childCollections: readonly { readonly id: string; readonly name: string }[];
  readonly reparentTargets: readonly { readonly id: string; readonly name: string }[];
  readonly collectionsOfWorkMap: ReadonlyMap<
    string,
    readonly { readonly id: string; readonly name: string }[]
  >;
  readonly deleteState: CollectionsDeleteState;
  readonly blockedText: string | null;
  readonly readOnly: boolean;
  readonly onCancel: () => void;
  readonly onConfirmDirect: () => void;
  readonly onConfirmWithStrategy?: ((strategy: CollectionDeleteStrategy) => void) | undefined;
}): ReactElement {
  const lang = useUiLanguage();
  const text = messages.collections;
  const copy = u3Copy(lang);
  const extra = pickText(COLLECTIONS_EXTRA_TEXT, lang);
  const hasChildren = props.childCollections.length > 0;
  const canChooseStrategy = hasChildren && props.onConfirmWithStrategy !== undefined;
  const otherTargets = props.reparentTargets;
  const [strategyKind, setStrategyKind] = useState<'promote' | 'reparent' | 'recursive'>('promote');
  const [targetParentId, setTargetParentId] = useState<string>(otherTargets[0]?.id ?? '');

  const resolvedTargetId = otherTargets.some((t) => t.id === targetParentId)
    ? targetParentId
    : (otherTargets[0]?.id ?? '');

  const removedCollectionIds = useMemo(() => {
    if (canChooseStrategy && strategyKind === 'recursive') {
      return new Set<string>([
        props.selected.id,
        ...descendantIds(props.allCollections, props.selected.id),
      ]);
    }
    return new Set<string>([props.selected.id]);
  }, [canChooseStrategy, props.allCollections, props.selected.id, strategyKind]);

  const affectedWorkIds = useMemo(() => {
    const ids = new Set<string>(props.selected.workIds);
    if (canChooseStrategy && strategyKind === 'recursive') {
      for (const col of props.allCollections) {
        if (removedCollectionIds.has(col.id)) {
          for (const wid of col.workIds) {
            ids.add(wid);
          }
        }
      }
    }
    return [...ids];
  }, [
    canChooseStrategy,
    props.allCollections,
    props.selected.workIds,
    removedCollectionIds,
    strategyKind,
  ]);

  const orphanCount = affectedWorkIds.filter((wid) => {
    const cols = props.collectionsOfWorkMap.get(wid) ?? [];
    return cols.every((c) => removedCollectionIds.has(c.id));
  }).length;
  const running = props.deleteState.phase === 'running';

  const handleConfirm = (): void => {
    if (props.readOnly || running) {
      return;
    }
    if (!canChooseStrategy) {
      props.onConfirmDirect();
      return;
    }
    if (strategyKind === 'reparent' && resolvedTargetId !== '') {
      props.onConfirmWithStrategy?.({ kind: 'reparent', targetParentId: resolvedTargetId });
      return;
    }
    if (strategyKind === 'recursive') {
      props.onConfirmWithStrategy?.({ kind: 'recursive' });
      return;
    }
    props.onConfirmWithStrategy?.({ kind: 'promote' });
  };

  return (
    <NativeModalDialog
      className="col-modal-delete"
      dataPsb="collection-delete-dialog"
      dismissible={!running}
      id="del-col-modal"
      labelledBy="del-col-title"
      onClose={() => {
        if (!running) {
          props.onCancel();
        }
      }}
      open
    >
      <div className="col-modal-head">
        <h2 className="col-modal-title" id="del-col-title">
          {text.delete}
        </h2>
        <button
          aria-label={copy.common.close}
          className="icon-btn icon-btn-sm"
          disabled={running}
          id="del-col-close"
          onClick={props.onCancel}
          title={copy.common.close}
          type="button"
        >
          <CloseIcon size={16} />
        </button>
      </div>

      <div className="col-del-body" id="del-col-body">
        <div style={{ color: 'var(--text)', lineHeight: 1.55 }}>
          {extra.deleteConfirmBefore}
          <strong>
            {extra.deleteConfirmQuoteOpen}
            {props.selected.name}
            {extra.deleteConfirmQuoteClose}
          </strong>
          {extra.deleteConfirmAfter}
          {orphanCount > 0 ? (
            <span style={{ color: 'var(--text-muted)' }}>
              {interpolate(extra.deleteOrphanHint, { count: orphanCount })}
            </span>
          ) : null}
        </div>

        {canChooseStrategy ? (
          <div className="del-col-box">
            <div style={{ fontWeight: 600, color: 'var(--text)', marginBottom: '4px' }}>
              {interpolate(extra.deleteChildrenPrompt, {
                count: props.childCollections.length,
                names: formatLocaleList(
                  props.childCollections.map((c) => c.name),
                  lang,
                ),
              })}
            </div>
            <label className="del-col-radio">
              <input
                checked={strategyKind === 'promote'}
                disabled={props.readOnly || running}
                name="del-col-child-strategy"
                onChange={() => setStrategyKind('promote')}
                type="radio"
                value="promote"
              />
              <span>{extra.deletePromoteOption}</span>
            </label>
            {otherTargets.length > 0 ? (
              <div className="del-col-radio-row">
                <label className="del-col-radio">
                  <input
                    checked={strategyKind === 'reparent'}
                    disabled={props.readOnly || running}
                    name="del-col-child-strategy"
                    onChange={() => setStrategyKind('reparent')}
                    type="radio"
                    value="reparent"
                  />
                  <span>{extra.deleteReparentOption}</span>
                </label>
                <Select
                  className="del-col-target-select"
                  dataPsb="collection-delete-reparent-target"
                  disabled={props.readOnly || running || strategyKind !== 'reparent'}
                  label={extra.deleteReparentTargetAria}
                  onValueChange={setTargetParentId}
                  options={otherTargets.map((target) => ({
                    value: target.id,
                    label: target.name,
                  }))}
                  size="sm"
                  value={resolvedTargetId}
                />
              </div>
            ) : null}
            <label className="del-col-radio">
              <input
                checked={strategyKind === 'recursive'}
                disabled={props.readOnly || running}
                name="del-col-child-strategy"
                onChange={() => setStrategyKind('recursive')}
                type="radio"
                value="recursive"
              />
              <span>{extra.deleteRecursiveOption}</span>
            </label>
          </div>
        ) : null}

        {props.blockedText !== null ? (
          <div className="del-col-warn" role="alert">
            {props.blockedText}
          </div>
        ) : null}
      </div>

      <div className="picker-foot">
        <button
          autoFocus
          className="btn"
          data-psb="collection-delete-cancel"
          disabled={running}
          id="del-col-cancel"
          onClick={props.onCancel}
          type="button"
        >
          {text.deleteCancel}
        </button>
        <button
          className="btn btn-danger btn-with-icon"
          data-psb="collection-delete-confirm"
          disabled={props.readOnly || running}
          id="del-col-confirm"
          onClick={handleConfirm}
          type="button"
        >
          {running ? text.deleting : text.deleteConfirmYes}
        </button>
      </div>
    </NativeModalDialog>
  );
}

function NativeModalDialog(props: {
  readonly open: boolean;
  readonly id?: string;
  readonly className?: string;
  readonly labelledBy: string;
  readonly dataPsb: string;
  readonly dismissible: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
}): ReactElement | null {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownInsideRef = useRef(false);

  useEffect(() => {
    if (!props.open || typeof document === 'undefined') {
      return;
    }
    const element = dialogRef.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (element !== null && element.open && typeof element.close === 'function') {
        try {
          element.close();
        } catch {
          // 忽略测试环境或已卸载节点关闭异常
        }
      }
      if (opener !== null && opener.isConnected) {
        opener.focus();
      }
    };
  }, [props.open]);

  useDialogFocus(dialogRef, props.open);
  useEscapeLayer(props.open, ESCAPE_LAYER_PRIORITY.modal, () => {
    if (props.dismissible) {
      props.onClose();
    }
    return true;
  });

  useEffect(() => {
    if (!props.open || typeof window === 'undefined') {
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
  }, [props.open]);

  if (!props.open || typeof document === 'undefined') {
    return null;
  }

  const handleBackdropPointerDown = (event: {
    readonly target: EventTarget | null;
    readonly currentTarget: EventTarget | null;
  }): void => {
    pointerDownInsideRef.current = event.target !== event.currentTarget;
  };

  return createPortal(
    <div
      className="psb-dialog-portal col-modal-backdrop"
      onClick={(event) => {
        const startedInside = pointerDownInsideRef.current;
        pointerDownInsideRef.current = false;
        if (!props.dismissible || startedInside || event.target !== event.currentTarget) {
          return;
        }
        props.onClose();
      }}
      onMouseDown={handleBackdropPointerDown}
      onPointerCancel={() => {
        pointerDownInsideRef.current = false;
      }}
      onPointerDown={handleBackdropPointerDown}
    >
      <dialog
        aria-labelledby={props.labelledBy}
        aria-modal="true"
        className={
          props.className === undefined
            ? 'modal-dialog col-modal-dialog'
            : `modal-dialog col-modal-dialog ${props.className}`
        }
        data-psb={props.dataPsb}
        id={props.id}
        onCancel={(event) => {
          event.preventDefault();
          if (props.dismissible) {
            props.onClose();
          }
        }}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        open
        ref={dialogRef}
        tabIndex={-1}
      >
        {props.children}
      </dialog>
    </div>,
    document.body,
  );
}

function SidebarFoldButton(props: {
  readonly collapsed: boolean;
  readonly onToggle: () => void;
}): ReactElement {
  const lang = useUiLanguage();
  const extra = pickText(COLLECTIONS_EXTRA_TEXT, lang);
  const label = props.collapsed ? extra.expandSidebarAria : extra.collapseSidebarAria;
  return (
    <button
      aria-label={label}
      aria-pressed={props.collapsed}
      className="pane-fold-btn"
      data-psb="collection-toggle-sidebar"
      id="fold-col-left"
      onClick={props.onToggle}
      title={label}
      type="button"
    >
      <PanelLeftIcon size={16} />
    </button>
  );
}

function WorkThumb(props: {
  readonly assetId: string | null;
  readonly title: string;
  readonly mime?: string | undefined;
  readonly focalPoint?: AssetSummaryView['focalPoint'];
}): ReactElement {
  const isVideo = props.mime?.startsWith('video/') ?? false;
  const thumbUrl = useSafeAssetImageUrl(isVideo ? null : props.assetId, 480);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (thumbUrl === null || failedUrl === thumbUrl) {
    return (
      <span aria-hidden="true" className="col-card-placeholder">
        <PhotoIcon size={24} />
      </span>
    );
  }
  return (
    <img
      alt={props.title}
      loading="lazy"
      onError={() => setFailedUrl(thumbUrl)}
      src={thumbUrl}
      style={
        props.focalPoint === undefined
          ? undefined
          : { objectPosition: focalPointToObjectPosition(props.focalPoint) }
      }
    />
  );
}
