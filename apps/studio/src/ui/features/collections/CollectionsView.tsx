/**
 * 合集管理纯视图（1:1 原型重做版 `#view-collections`）：
 * - 左栏 `.col-sidebar`：顶部「合集」+ `+ 新建` 主按钮、可折叠缩进树 `.col-tree-list`（`aria-current="true"`）、底部分割线后「未归类作品」入口；
 * - 右栏 `.col-main`：选中合集展示 `.col-header`（折叠开关 / 上级面包屑 / 标题与总件数 / 「添加作品」主按钮 + 「管理 ▾」弹层）、子合集筛选条与 `.col-works-grid` 作品卡片网格（悬停右上角 `.col-card-actions` 调序/编辑/移出，点击跳转作品精编页）；选中「未归类作品」展示 `.col-unassigned-grid` 与直选归入下拉；
 * - 全部编辑/新建/重命名/调上级/选作品/删除均通过原型 `.modal-dialog` 完成，彻底移除 `PageHeader`、`SurfaceCard` 与页面内联表单；
 * - 严格保持 SSR 安全（Portal 仅在浏览器挂接 `document.body`）与 `.lock` 只读保护。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent, ReactElement, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Menu } from '@psb/ui-kit';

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
import type { ErrorKind, WorkSummaryView } from '../../data/types.js';
import { u3Copy } from '../library/u3-copy.js';
import {
  IconCamera,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconPlus,
  IconTrash,
} from '../library/u3-icons.js';
import { useSafeAssetImageUrl } from '../library/use-safe-image.js';
import { descendantIds, filterVisibleTreeRows, workLabel } from './collections-model.js';
import type { CollectionTreeRow } from './collections-model.js';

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

export interface CollectionsViewProps {
  readonly rows: readonly CollectionTreeRow[];
  readonly works: readonly { readonly id: string; readonly title: string }[];
  readonly workSummaries?: readonly WorkSummaryView[];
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
    ((collectionId: string, nextWorkIds: readonly string[]) => Promise<boolean>) | undefined;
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
}

const COLLECTIONS_EXTRA_TEXT: Readonly<Record<Locale, CollectionsExtraText>> = {
  'zh-CN': {
    emptyColWithName: '「{name}」还没有放入作品（{empty}）',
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
    manageSubAction: '进入「{name}」管理 →',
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
  },
  'zh-TW': {
    emptyColWithName: '「{name}」還沒有放入作品（{empty}）',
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
    manageSubAction: '進入「{name}」管理 →',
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
    manageSubAction: 'Manage "{name}" →',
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
      '子コレクションにまだ作品がありません。上の子カテゴリーまたは右上の「作品を追加」から追加できます。',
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
    manageSubAction: '「{name}」を管理 →',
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
  },
};

export function CollectionsView(props: CollectionsViewProps): ReactElement {
  const lang = useUiLanguage();
  const text = messages.collections;
  const copy = u3Copy(lang);
  const extra = pickText(COLLECTIONS_EXTRA_TEXT, lang);
  const rootRef = useRef<HTMLDivElement>(null);
  const treeListRef = useRef<HTMLDivElement>(null);
  const readOnly = props.readOnly === true;

  const [localCollapsed, setLocalCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const collapsedIds = props.collapsedIds ?? localCollapsed;
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [subFilter, setSubFilter] = useState<string>('all');

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [renameModalOpen, setRenameModalOpen] = useState(false);
  const [renameLocale, setRenameLocale] = useState<string>(props.sourceLocale ?? 'zh-CN');
  const [reparentModalOpen, setReparentModalOpen] = useState(false);
  const sourceLocale = props.sourceLocale ?? 'zh-CN';
  const siteLocales =
    props.locales !== undefined && props.locales.length > 0 ? props.locales : [sourceLocale];
  const [pickerTargetColId, setPickerTargetColId] = useState<string | null>(null);
  const [dragWorkId, setDragWorkId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<{
    readonly workId: string;
    readonly side: 'before' | 'after';
  } | null>(null);

  const expandParentIfCollapsed = (parentId: string): void => {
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

  // 检测异步提交结束并自动收起弹窗（禁止在 effect 内同步 setState）
  const [prevCreating, setPrevCreating] = useState(props.creating);
  if (prevCreating !== props.creating) {
    setPrevCreating(props.creating);
    if (prevCreating && !props.creating && props.createError === null) {
      setCreateModalOpen(false);
      expandParentIfCollapsed(props.createParentId);
    }
  }

  const [prevOpSaving, setPrevOpSaving] = useState(props.opSaving);
  if (prevOpSaving !== props.opSaving) {
    setPrevOpSaving(props.opSaving);
    if (prevOpSaving && !props.opSaving && props.outcome?.kind === 'saved') {
      setRenameModalOpen(false);
      setReparentModalOpen(false);
      if (reparentModalOpen && props.reparentDraft !== '') {
        expandParentIfCollapsed(props.reparentDraft);
      }
    }
  }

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
    const map = new Map<string, { readonly id: string; readonly name: string }[]>();
    for (const row of props.rows) {
      const col = row.collection;
      for (const workId of col.workIds) {
        const list = map.get(workId);
        const item = { id: col.id, name: col.name };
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
  const localizedRenameOverLimit = Object.values(props.renameLocalizedDraft ?? {}).some(
    (val) => val.trim().length > 0 && countGraphemes(val) > 20,
  );
  const canRename =
    !readOnly &&
    selected !== null &&
    props.renameDraft.trim().length > 0 &&
    countGraphemes(props.renameDraft) <= 20 &&
    !localizedRenameOverLimit &&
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
    props.onRenameDraftChange(selected.name);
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
    if (
      readOnly ||
      props.opSaving ||
      fromId === toId ||
      props.onUpdateCollectionWorks === undefined
    ) {
      return;
    }
    const fromIdx = currentWorkIds.indexOf(fromId);
    const toIdx = currentWorkIds.indexOf(toId);
    if (fromIdx < 0 || toIdx < 0) {
      return;
    }
    const next = currentWorkIds.filter((id) => id !== fromId);
    let insertIdx = next.indexOf(toId);
    if (side === 'after') {
      insertIdx += 1;
    }
    next.splice(insertIdx, 0, fromId);
    void props.onUpdateCollectionWorks(colId, next);
  };

  const renderEditableGrid = (
    targetColId: string,
    targetColName: string,
    workIds: readonly string[],
  ): ReactElement => {
    if (workIds.length === 0) {
      return (
        <div className="col-empty-box empty-state" data-psb="collection-works-empty">
          <span>
            {interpolate(extra.emptyColWithName, { name: targetColName, empty: text.worksEmpty })}
          </span>
          {readOnly ? null : (
            <button
              className="btn btn-primary btn-with-icon"
              data-psb="collection-empty-add"
              disabled={props.opSaving}
              id="col-empty-add"
              onClick={openAddWorksPicker}
              type="button"
            >
              <IconPlus size={14} />
              <span>{extra.addWorksBtn}</span>
            </button>
          )}
        </div>
      );
    }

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
      <div className="col-works-grid" data-psb="collection-works-grid">
        {workIds.map((workId, idx) => {
          const summary = workSummaryMap.get(workId);
          const title = (summary?.title ?? nameOf(workId)).trim() || copy.common.untitledWork;
          const otherCols = (collectionsOfWorkMap.get(workId) ?? []).filter(
            (c) => c.id !== targetColId,
          );
          const kindLabel =
            summary?.kind === 'series' ? copy.media.kindSeries : copy.media.kindSingle;
          const subMeta = [
            kindLabel,
            otherCols.length > 0
              ? interpolate(extra.alsoInCols, {
                  names: formatLocaleList(
                    otherCols.map((c) => c.name),
                    lang,
                  ),
                })
              : '',
          ]
            .filter((part) => part.length > 0)
            .join(' · ');

          const isDropTarget = dropHint?.workId === workId;

          return (
            <div
              className="col-work-card"
              data-dragging={dragWorkId === workId ? 'true' : undefined}
              data-drop-side={isDropTarget ? dropHint.side : undefined}
              data-psb="collection-work-item"
              data-work-id={workId}
              draggable={!readOnly && props.onUpdateCollectionWorks !== undefined}
              key={workId}
              onDragEnd={() => {
                setDragWorkId(null);
                setDropHint(null);
              }}
              onDragLeave={() => {
                if (dropHint?.workId === workId) {
                  setDropHint(null);
                }
              }}
              onDragOver={(event) => {
                if (
                  dragWorkId === null ||
                  dragWorkId === workId ||
                  props.onUpdateCollectionWorks === undefined
                ) {
                  return;
                }
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                const side = event.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
                setDropHint({ workId, side });
              }}
              onDragStart={(event) => {
                if (readOnly || props.onUpdateCollectionWorks === undefined) {
                  return;
                }
                setDragWorkId(workId);
                if (event.dataTransfer !== null) {
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', workId);
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                const fromId = dragWorkId ?? event.dataTransfer?.getData('text/plain') ?? '';
                const side = dropHint?.workId === workId ? dropHint.side : 'before';
                setDragWorkId(null);
                setDropHint(null);
                if (fromId !== '' && fromId !== workId) {
                  handleReorderDrop(targetColId, workIds, fromId, workId, side);
                }
              }}
            >
              <div className="col-work-stage">
                <a
                  aria-label={interpolate(extra.openWorkAria, { title })}
                  className="col-work-stage-link"
                  href={workEditorHash(workId)}
                >
                  <WorkThumb assetId={summary?.coverAssetId ?? null} title={title} />
                </a>
                <span className="col-order-idx num">{String(idx + 1).padStart(2, '0')}</span>
                <div
                  aria-label={interpolate(extra.workActionsAria, { title })}
                  className="col-card-actions"
                  role="toolbar"
                >
                  {canReorderTarget ? (
                    <>
                      <button
                        aria-label={`${copy.collections.moveWorkLeft} ${title}`}
                        className="icon-btn icon-btn-sm"
                        disabled={idx === 0 || props.opSaving}
                        onClick={() => handleMoveForTarget(targetColId, workIds, workId, 'left')}
                        title={copy.collections.moveWorkLeft}
                        type="button"
                      >
                        <IconMiniChevronLeft />
                      </button>
                      <button
                        aria-label={`${copy.collections.moveWorkRight} ${title}`}
                        className="icon-btn icon-btn-sm"
                        disabled={idx === workIds.length - 1 || props.opSaving}
                        onClick={() => handleMoveForTarget(targetColId, workIds, workId, 'right')}
                        title={copy.collections.moveWorkRight}
                        type="button"
                      >
                        <IconMiniChevronRight />
                      </button>
                    </>
                  ) : null}
                  <a
                    aria-label={interpolate(extra.editWorkAria, { title })}
                    className="icon-btn icon-btn-sm"
                    href={workEditorHash(workId)}
                    title={extra.editWorkTitle}
                  >
                    <IconMiniEdit />
                  </a>
                  {canMutateTarget ? (
                    <button
                      aria-label={interpolate(extra.removeWorkFromColAria, {
                        col: targetColName,
                        title,
                      })}
                      className="icon-btn icon-btn-sm icon-btn-danger"
                      data-psb="collection-work-remove"
                      disabled={props.opSaving}
                      onClick={() => handleRemoveForTarget(targetColId, workIds, workId)}
                      title={extra.removeWorkTitle}
                      type="button"
                    >
                      <IconMiniX />
                    </button>
                  ) : null}
                </div>
              </div>
              <a className="col-work-foot col-work-foot-link" href={workEditorHash(workId)}>
                <div style={{ minWidth: 0 }}>
                  <div className="col-work-name">{title}</div>
                  <div className="col-work-sub">{subMeta}</div>
                </div>
              </a>
            </div>
          );
        })}
      </div>
    );
  };

  const renderParentSummaryView = (): ReactElement | null => {
    if (selected === null) {
      return null;
    }
    const directIds = selected.workIds;
    const seen = new Set<string>(directIds);
    const summaryItems: {
      readonly workId: string;
      readonly belongSubs: readonly (typeof directChildren)[number][];
    }[] = [];

    for (const sub of directChildren) {
      for (const wid of sub.workIds) {
        if (seen.has(wid)) {
          continue;
        }
        seen.add(wid);
        const belongSubs = directChildren.filter((child) => child.workIds.includes(wid));
        summaryItems.push({ workId: wid, belongSubs });
      }
    }

    return (
      <>
        {directIds.length > 0 ? (
          <section className="col-section">
            <div className="col-sec-head">
              <IconMiniLayers />
              <span>{interpolate(extra.directWorksCount, { count: directIds.length })}</span>
            </div>
            {renderEditableGrid(selected.id, selected.name, directIds)}
          </section>
        ) : null}

        <section className="col-section">
          {directIds.length > 0 ? (
            <div className="col-sec-head">
              <IconMiniFolder />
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
                  <IconPlus size={14} />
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
                        <WorkThumb assetId={summary?.coverAssetId ?? null} title={title} />
                      </a>
                      <div className="col-card-actions">
                        <a
                          aria-label={interpolate(extra.editWorkAria, { title })}
                          className="icon-btn icon-btn-sm"
                          href={workEditorHash(workId)}
                          title={extra.editWorkTitle}
                        >
                          <IconMiniEdit />
                        </a>
                      </div>
                    </div>
                    <div className="col-work-foot">
                      <a
                        className="col-work-foot-link"
                        href={workEditorHash(workId)}
                        style={{ minWidth: 0, flex: 1 }}
                      >
                        <div className="col-work-name">{title}</div>
                        <div className="col-work-sub">{kindLabel}</div>
                      </a>
                      <div className="col-work-badges">
                        {belongSubs.map((sc) => (
                          <button
                            className="col-mini-tag"
                            key={sc.id}
                            onClick={() => setSubFilter(sc.id)}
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
            className="btn btn-primary btn-sm btn-with-icon"
            data-psb="collection-new-open"
            disabled={readOnly}
            id="col-new-btn"
            onClick={() => openCreateModal('')}
            type="button"
          >
            <IconPlus size={13} />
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
                <IconMiniImage />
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
        ) : props.outcome?.kind === 'failed' && !renameModalOpen && !reparentModalOpen ? (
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
                ✕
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
                            <WorkThumb assetId={work.coverAssetId} title={title} />
                          </a>
                          <div className="col-card-actions">
                            <a
                              aria-label={interpolate(extra.editWorkAria, { title })}
                              className="icon-btn icon-btn-sm"
                              href={workEditorHash(work.id)}
                              title={extra.editWorkTitle}
                            >
                              <IconMiniEdit />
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
                            <span className="col-work-kind">{kindLabel}</span>
                          </div>
                          {props.rows.length > 0 ? (
                            <select
                              aria-label={interpolate(extra.quickAssignAria, { title })}
                              className="field-select col-quick-assign"
                              data-psb="collection-quick-assign"
                              disabled={readOnly || props.opSaving}
                              onChange={(event: ChangeEvent<HTMLSelectElement>) => {
                                const cid = event.target.value;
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
                              value=""
                            >
                              <option value="">{extra.moveToCollectionPlaceholder}</option>
                              {props.rows.map((row) => (
                                <option key={row.collection.id} value={row.collection.id}>
                                  {`${row.depth > 0 ? `${'  '.repeat(row.depth - 1)}└ ` : ''}${row.collection.name}`}
                                </option>
                              ))}
                            </select>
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
                <span>{text.emptyDescription}</span>
                {readOnly ? null : (
                  <button
                    className="btn btn-primary btn-with-icon"
                    onClick={() => openCreateModal('')}
                    type="button"
                  >
                    <IconPlus size={14} />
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
                  <span className="col-count-badge num">
                    {interpolate(extra.countBadge, { count: uniqueCountFor(selected.id, true) })}
                  </span>
                </div>
                {directChildren.length > 0 ? (
                  <div className="col-subhint">
                    {interpolate(extra.subCollectionCount, { count: directChildren.length })}
                  </div>
                ) : selected.parentName !== null ? (
                  <div className="col-subhint">
                    {interpolate(extra.underParent, { name: selected.parentName })}
                  </div>
                ) : null}
              </div>

              <div className="col-header-actions">
                <button
                  className="btn btn-primary btn-with-icon"
                  data-psb="collection-add-works"
                  disabled={readOnly || props.opSaving}
                  id="col-pick-add"
                  onClick={openAddWorksPicker}
                  type="button"
                >
                  <IconPlus size={14} />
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
                    <IconChevronDown size={13} />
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
                            <IconMiniEdit />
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
                            <IconMiniFolder />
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
                            <IconPlus size={14} />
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
                            <IconMiniArrowUp />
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
                            <IconMiniArrowDown />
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
                            <IconTrash size={14} />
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
              <div aria-label={extra.filterBySubAria} className="col-subchips-bar" role="group">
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
                    className="btn btn-sm col-chip-action"
                    onClick={() => {
                      setSubFilter('all');
                      props.onSelect(activeSubCol.id);
                    }}
                    type="button"
                  >
                    {interpolate(extra.manageSubAction, { name: activeSubCol.name })}
                  </button>
                ) : null}
                <button
                  className="btn btn-sm btn-with-icon col-chip-action"
                  disabled={readOnly}
                  onClick={() => openCreateModal(selected.id)}
                  type="button"
                >
                  <IconPlus size={13} />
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
          <h1 className="col-modal-title" id="nc-modal-title">
            {copy.collections.newDialogTitle}
          </h1>
          <button
            aria-label={copy.common.close}
            className="icon-btn icon-btn-sm"
            disabled={props.creating}
            id="new-col-close"
            onClick={() => setCreateModalOpen(false)}
            title={copy.common.close}
            type="button"
          >
            ✕
          </button>
        </div>
        <div className="col-modal-body">
          <div className="insp-row">
            <div className="insp-label-bar">
              <label className="insp-label" htmlFor="nc-name">
                {copy.collections.nameLabel}
              </label>
              <span className="insp-count num" id="nc-name-cnt">
                {countGraphemes(props.createName)}/20
              </span>
            </div>
            <input
              className="field-input"
              data-psb="collection-create-name"
              disabled={readOnly || props.creating}
              id="nc-name"
              maxLength={20}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                props.onCreateNameChange(event.target.value)
              }
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !readOnly &&
                  !props.creating &&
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
          </div>
          <div className="insp-row">
            <label className="insp-label" htmlFor="nc-parent">
              {copy.collections.parentLabel}
            </label>
            <select
              className="field-select"
              data-psb="collection-create-parent"
              disabled={readOnly || props.creating}
              id="nc-parent"
              onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                props.onCreateParentChange(event.target.value)
              }
              value={props.createParentId}
            >
              <option value="">{text.parentRoot}</option>
              {props.createParentOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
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
            disabled={readOnly || props.creating || props.createName.trim().length === 0}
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
          <h1 className="col-modal-title" id="rc-modal-title">
            {extra.renameDialogTitle}
          </h1>
          <button
            aria-label={copy.common.close}
            className="icon-btn icon-btn-sm"
            disabled={props.opSaving}
            onClick={() => setRenameModalOpen(false)}
            title={copy.common.close}
            type="button"
          >
            ✕
          </button>
        </div>
        <div className="col-modal-body">
          {siteLocales.length > 1 && props.onRenameLocalizedDraftChange !== undefined ? (
            <div className="psb-locale-bar" data-psb="collection-rename-locale-bar">
              <div className="psb-locale-pills" role="tablist">
                {siteLocales.map((loc) => {
                  const isSource = loc === sourceLocale;
                  const val = isSource
                    ? props.renameDraft
                    : (props.renameLocalizedDraft?.[loc] ?? '');
                  const filled = val.trim().length > 0;
                  return (
                    <button
                      aria-selected={renameLocale === loc}
                      className={`psb-locale-pill${renameLocale === loc ? ' is-active' : ''}`}
                      data-psb={`collection-rename-locale-${loc}`}
                      key={loc}
                      onClick={() => setRenameLocale(loc)}
                      role="tab"
                      type="button"
                    >
                      <span className={`psb-locale-dot${filled ? ' is-filled' : ''}`} />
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
              <span className="insp-count num">
                {countGraphemes(
                  renameLocale === sourceLocale
                    ? props.renameDraft
                    : (props.renameLocalizedDraft?.[renameLocale] ?? ''),
                )}
                /20
              </span>
            </div>
            <input
              className="field-input"
              data-psb="collection-rename-input"
              disabled={readOnly || props.opSaving}
              id="rc-name"
              maxLength={20}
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
              value={
                renameLocale === sourceLocale
                  ? props.renameDraft
                  : (props.renameLocalizedDraft?.[renameLocale] ?? '')
              }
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
          <h1 className="col-modal-title" id="rp-modal-title">
            {extra.reparentDialogTitle}
          </h1>
          <button
            aria-label={copy.common.close}
            className="icon-btn icon-btn-sm"
            disabled={props.opSaving}
            onClick={() => setReparentModalOpen(false)}
            title={copy.common.close}
            type="button"
          >
            ✕
          </button>
        </div>
        <div className="col-modal-body">
          <div className="insp-row">
            <label className="insp-label" htmlFor="rp-parent">
              {text.reparentLabel}
            </label>
            <select
              className="field-select"
              data-psb="collection-reparent-select"
              disabled={readOnly || props.opSaving}
              id="rp-parent"
              onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                props.onReparentDraftChange(event.target.value)
              }
              value={props.reparentDraft}
            >
              <option value="">{text.parentRoot}</option>
              {props.reparentOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
            <div className="col-modal-hint">{text.reparentHint}</div>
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
            onClick={props.onReparent}
            type="button"
          >
            {props.opSaving ? text.saving : text.reparent}
          </button>
        </div>
      </NativeModalDialog>

      {/* 添加作品多选弹窗 */}
      {pickerTargetCollection !== null ? (
        <WorkMultiPickerDialog
          collectionsOfWorkMap={collectionsOfWorkMap}
          onClose={() => setPickerTargetColId(null)}
          onConfirm={async (nextWorkIds) => {
            if (readOnly || props.onUpdateCollectionWorks === undefined) {
              return false;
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
            {isCollapsed ? <IconChevronRight size={12} /> : <IconChevronDown size={12} />}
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
                    {subCollapsed ? <IconChevronRight size={12} /> : <IconChevronDown size={12} />}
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
  readonly collectionsOfWorkMap: ReadonlyMap<
    string,
    readonly { readonly id: string; readonly name: string }[]
  >;
  readonly readOnly: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (nextWorkIds: readonly string[]) => Promise<boolean>;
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

  const visibleWorks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return props.works.filter((work) => {
      const cols = props.collectionsOfWorkMap.get(work.id) ?? [];
      const colNames = cols.map((c) => c.name).join(' ');
      const matchQuery =
        q.length === 0 ||
        work.title.toLowerCase().includes(q) ||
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
    if (props.readOnly || saving) {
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

    setSaving(true);
    setErrorText(null);
    const ok = await props.onConfirm(nextWorkIds);
    setSaving(false);
    if (ok) {
      props.onClose();
      return;
    }
    setErrorText(extra.pickerUpdateFailed);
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
        <strong id="picker-title" style={{ fontSize: '12px' }}>
          {interpolate(extra.pickerDialogTitle, { name: props.targetCollection.name })}
        </strong>
        <button
          aria-label={copy.common.close}
          className="icon-btn icon-btn-sm"
          disabled={saving}
          id="picker-close"
          onClick={props.onClose}
          title={copy.common.close}
          type="button"
        >
          ✕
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
          <IconCheck size={13} />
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
                  <WorkThumb assetId={work.coverAssetId} title={title} />
                  <span aria-hidden="true" className="picker-work-check">
                    {checked ? '✓' : ''}
                  </span>
                  <span className="picker-work-kind">
                    {work.kind === 'series' ? copy.media.kindSeries : copy.media.kindSingle}
                  </span>
                </div>
                <div className="picker-work-foot">
                  <span className="picker-work-name">{title}</span>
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
  readonly allCollections: readonly { readonly id: string; readonly name: string }[];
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

  const orphanCount = props.selected.workIds.filter(
    (wid) => (props.collectionsOfWorkMap.get(wid)?.length ?? 0) <= 1,
  ).length;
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
        <h1 className="col-modal-title" id="del-col-title">
          {text.delete}
        </h1>
        <button
          aria-label={copy.common.close}
          className="icon-btn icon-btn-sm"
          disabled={running}
          id="del-col-close"
          onClick={props.onCancel}
          title={copy.common.close}
          type="button"
        >
          ✕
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
                <select
                  aria-label={extra.deleteReparentTargetAria}
                  className="field-select"
                  disabled={props.readOnly || running || strategyKind !== 'reparent'}
                  onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                    setTargetParentId(event.target.value)
                  }
                  style={{
                    maxWidth: '170px',
                    height: '26px',
                    padding: '2px 6px',
                    fontSize: '12px',
                  }}
                  value={resolvedTargetId}
                >
                  {otherTargets.map((target) => (
                    <option key={target.id} value={target.id}>
                      {target.name}
                    </option>
                  ))}
                </select>
              </label>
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

  useEffect(() => {
    if (!props.open || typeof document === 'undefined') {
      return;
    }
    const element = dialogRef.current;
    if (element === null) {
      return;
    }
    if (!element.open && typeof element.showModal === 'function') {
      try {
        element.showModal();
      } catch {
        // 测试环境若未完全实现 showModal，保持挂载降级
      }
    }
  }, [props.open]);

  if (!props.open || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div className="psb-dialog-portal">
      <dialog
        aria-labelledby={props.labelledBy}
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
        onClick={(event) => {
          if (!props.dismissible || event.target !== event.currentTarget) {
            return;
          }
          if (event.clientX === 0 && event.clientY === 0) {
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          const outside =
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom;
          if (outside) {
            props.onClose();
          }
        }}
        ref={dialogRef}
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
      <svg
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        viewBox="0 0 16 16"
      >
        <rect height="11" rx="1.6" width="12" x="2" y="2.5" />
        <path d="M6 2.5v11" />
      </svg>
    </button>
  );
}

function WorkThumb(props: {
  readonly assetId: string | null;
  readonly title: string;
}): ReactElement {
  const thumbUrl = useSafeAssetImageUrl(props.assetId, 480);
  if (thumbUrl === null) {
    return (
      <span aria-hidden="true" className="col-card-placeholder">
        <IconCamera size={22} />
      </span>
    );
  }
  return <img alt={props.title} loading="lazy" src={thumbUrl} />;
}

function IconMiniChevronLeft(): ReactElement {
  return (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 16 16">
      <path d="M10 3.5 5.5 8 10 12.5" />
    </svg>
  );
}

function IconMiniChevronRight(): ReactElement {
  return (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 16 16">
      <path d="M6 3.5 10.5 8 6 12.5" />
    </svg>
  );
}

function IconMiniEdit(): ReactElement {
  return (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 16 16">
      <path d="M11.3 2.7a1.5 1.5 0 0 1 2.1 2.1L5.5 12.7l-3 .8.8-3 8-7.8Z" />
    </svg>
  );
}

function IconMiniX(): ReactElement {
  return (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 16 16">
      <path d="m4 4 8 8m0-8-8 8" />
    </svg>
  );
}

function IconMiniImage(): ReactElement {
  return (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" viewBox="0 0 16 16">
      <rect height="11" rx="1.5" width="12" x="2" y="2.5" />
      <circle cx="5.7" cy="6" r="1.1" />
      <path d="m2.5 11.5 3.3-3 2.5 2.2 2.2-1.8 3 2.6" />
    </svg>
  );
}

function IconMiniFolder(): ReactElement {
  return (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" viewBox="0 0 16 16">
      <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.4h4.8A1.5 1.5 0 0 1 14 5.9v5.6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z" />
    </svg>
  );
}

function IconMiniLayers(): ReactElement {
  return (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" viewBox="0 0 16 16">
      <path d="m8 2.2 5.5 3.1L8 8.4 2.5 5.3 8 2.2Z" />
      <path d="m2.5 8 5.5 3.1L13.5 8M2.5 10.7 8 13.8l5.5-3.1" />
    </svg>
  );
}

function IconMiniArrowUp(): ReactElement {
  return (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 16 16">
      <path d="M8 12.5V4m0 0-3 3m3-3 3 3" />
    </svg>
  );
}

function IconMiniArrowDown(): ReactElement {
  return (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 16 16">
      <path d="M8 3.5V12m0 0-3-3m3 3 3-3" />
    </svg>
  );
}
