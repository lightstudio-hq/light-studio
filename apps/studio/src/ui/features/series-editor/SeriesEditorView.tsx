/**
 * 组照详情编辑纯视图（1:1 对齐原型单行 `.sub-toolbar` + 双栏舞台）：
 * - 拆除旧 PageHeader、SurfaceCard 与底部突兀 SaveDock；
 * - 顶部单行 `.sub-toolbar`：左「← 返回照片与作品」跳 `#/media`、组照标题与「组照 · N 张」徽标，右保存状态与 `.btn.btn-primary`「保存」；
 * - 下方双栏保留完整真实编辑能力：成员增删排序、设封面/随首张、逐张说明、标题/多语言简介/正文/自定义字段、
 *   EXIF 刷新、原生灯箱多张切换、解散组照弹窗与页面引用拦截、只读 `.lock` 保护。
 */
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, KeyboardEvent, MouseEvent, ReactElement } from 'react';
import { createPortal } from 'react-dom';
import {
  ApertureIcon,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  ESCAPE_LAYER_PRIORITY,
  GripIcon,
  PhotoIcon,
  PlusIcon,
  Switch,
  Tooltip,
  TrashIcon,
  ZoomInIcon,
  useEscapeLayer,
  useScrollEdgeFade,
  useTablistKeyboard,
} from '@psb/ui-kit';

import {
  enMessages,
  formatLocaleList,
  interpolate,
  jaMessages,
  pickText,
  useUiLanguage,
  zhCNMessages,
  zhTWMessages,
} from '../../app/messages.js';
import type { Locale, StudioLang, UiMessages } from '../../app/messages.js';
import { routeToHash } from '../../app/router.js';
import { countGraphemes, TITLE_LIMIT } from '../../app/title.js';
import type {
  AssetFocalPointView,
  AssetRotationView,
  ErrorKind,
  ExifSummaryView,
  Localized,
  SaveAssetPatch,
} from '../../data/types.js';
import { useRestoreOpenerFocus } from '../../hooks/use-dialog-focus.js';
import { buildExifRows, fileNameOf, pickLocalizedText } from '../library/library-filter.js';
import type { ExifDisplayFieldKey } from '../library/library-filter.js';
import { u3Copy } from '../library/u3-copy.js';
import { explainStudioFailure } from '../library/use-readonly-lock.js';
import {
  usePreloadAssetImages,
  useRetainedAssetImageUrl,
  useSafeAssetImageUrl,
} from '../library/use-safe-image.js';
import { localeDisplayName } from '../../components/site-locales-model.js';
import { isTextInputTarget } from '../media/culling-model.js';
import { PhotoRotationBar } from '../media/MediaAdjustmentControls.js';
import {
  focalPointToObjectPosition,
  reorderMembersByDrop,
  type DropInsertPosition,
} from '../media/media-adjustments-model.js';
import { AssetFileMetaRows } from '../work-editor/WorkEditorView.js';
import type { MemberMove, SeriesCustomField, SeriesDraft } from './series-editor-model.js';
import { canRemoveMember, isDirty } from './series-editor-model.js';

export interface SeriesAssetInfo {
  readonly id: string;
  readonly title: string;
  readonly path?: string;
  readonly sha256?: string;
  readonly width?: number;
  readonly height?: number;
  readonly rawWidth?: number | undefined;
  readonly rawHeight?: number | undefined;
  readonly rotation?: AssetRotationView | undefined;
  readonly focalPoint?: AssetFocalPointView | undefined;
  readonly mime?: string;
  readonly exif?: ExifSummaryView | null;
  readonly locationName?: Localized<string>;
}

export type SeriesSaveOutcome =
  | Readonly<{ kind: 'saved' }>
  | Readonly<{ kind: 'failed'; errorKind: ErrorKind; path?: string; detail?: string }>;

export type DissolveState =
  | Readonly<{ phase: 'idle' }>
  | Readonly<{ phase: 'armed' }>
  | Readonly<{ phase: 'running' }>
  | Readonly<{
      phase: 'failed';
      errorKind: ErrorKind;
      detail?: string;
      paths?: readonly string[];
    }>;

export type SeriesEditorViewState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'loadFailed'; errorKind: ErrorKind; path?: string }>
  | Readonly<{
      status: 'ready';
      draft: SeriesDraft;
      saved: SeriesDraft;
      saving: boolean;
      outcome: SeriesSaveOutcome | null;
      dissolve: DissolveState;
      savedAt?: string;
    }>;

export interface SeriesEditorViewProps {
  readonly lang?: StudioLang | undefined;
  readonly state: SeriesEditorViewState;
  readonly assets: readonly SeriesAssetInfo[];
  readonly availableAssets?: readonly SeriesAssetInfo[];
  readonly sourceLocale?: string;
  readonly locales?: readonly string[];
  readonly activeLocale?: string;
  readonly onLocaleChange?: (locale: string) => void;
  readonly onRescanExif?: () => void;
  readonly rescanningExif?: boolean;
  readonly rescanExifMessage?: string | null;
  readonly assetPatchError?: string | null;
  readonly leaveOpen?: boolean;
  readonly readOnly?: boolean;
  readonly onTitleChange: (title: string) => void;
  readonly onTitleLocalizedChange?: (locale: string, value: string) => void;
  readonly onMoveMember: (id: string, direction: MemberMove) => void;
  readonly onReorderMembers?: ((nextMembers: readonly string[]) => void) | undefined;
  readonly onSaveAssetPatch?:
    ((assetId: string, patch: SaveAssetPatch) => Promise<boolean> | void) | undefined;
  readonly onSetCover: (id: string) => void;
  readonly onCoverFollowsFirst: () => void;
  readonly onRemoveMember: (id: string) => void;
  readonly onAddMembers?: (assetIds: readonly string[]) => void;
  readonly onSceneNoteChange?: (assetId: string, note: string) => void;
  readonly onTextChange?: (value: string) => void;
  readonly onBodyChange?: (body: string) => void;
  readonly onWithdrawnChange?: (withdrawn: boolean) => void;
  readonly onCustomFieldsChange?: (fields: readonly SeriesCustomField[]) => void;
  readonly onSave: () => void;
  readonly onArmDissolve: () => void;
  readonly onCancelDissolve: () => void;
  readonly onDissolve: () => void;
  readonly onLeaveStay?: () => void;
  readonly onLeaveDiscard?: () => void;
  readonly onLeaveSave?: () => void;
}

type ReadyState = Extract<SeriesEditorViewState, { status: 'ready' }>;

interface SeriesExtraText {
  readonly dirtyLabel: string;
  readonly savedLabel: string;
  readonly cleanLabel: string;
  readonly refreshExif: string;
  readonly refreshingExif: string;
  readonly zoomThumbAria: string;
  readonly lightboxLabel: string;
  readonly lightboxClose: string;
  readonly lightboxPrev: string;
  readonly lightboxNext: string;
  readonly coverBadge: string;
  readonly coverAutoTip: string;
  readonly coverPinnedTip: string;
  readonly setCover: string;
  readonly moveEarlier: string;
  readonly moveLater: string;
  readonly removeMember: string;
  readonly exifHeading: string;
  readonly exifUnknown: string;
  readonly exifCapturedAt: string;
  readonly exifCamera: string;
  readonly exifLens: string;
  readonly exifFocalLength: string;
  readonly exifAperture: string;
  readonly exifShutter: string;
  readonly exifIso: string;
  readonly locationLabel: string;
  readonly leaveTitle: string;
  readonly leaveDesc: string;
  readonly leaveStay: string;
  readonly leaveDiscard: string;
  readonly leaveSave: string;
  readonly overLimitOtherLocales: string;
}

const MESSAGES_BY_LOCALE: Readonly<Record<Locale, UiMessages>> = {
  'zh-CN': zhCNMessages,
  'zh-TW': zhTWMessages,
  en: enMessages,
  ja: jaMessages,
};

const EXTRA: Readonly<Record<Locale, SeriesExtraText>> = {
  'zh-CN': {
    dirtyLabel: '有未保存更改',
    savedLabel: '已保存 {time}',
    cleanLabel: '已同步',
    refreshExif: '刷新 EXIF',
    refreshingExif: '刷新中…',
    zoomThumbAria: '查看大图',
    lightboxLabel: '组照成员大图预览',
    lightboxClose: '关闭',
    lightboxPrev: '上一张',
    lightboxNext: '下一张',
    coverBadge: '封面',
    coverAutoTip: '当前封面自动跟随第 1 张；点选下方任意成员的「设为封面」即可改为固定封面',
    coverPinnedTip: '已固定指定封面；点此可恢复自动跟随第 1 张',
    setCover: '设为封面',
    moveEarlier: '前移',
    moveLater: '后移',
    removeMember: '移出组照',
    exifHeading: '封面相机参数（只读）',
    exifUnknown: '未记录',
    exifCapturedAt: '拍摄时间',
    exifCamera: '相机',
    exifLens: '镜头',
    exifFocalLength: '焦距',
    exifAperture: '光圈',
    exifShutter: '快门',
    exifIso: 'ISO',
    locationLabel: '拍摄地点文字',
    leaveTitle: '离开前保存修改？',
    leaveDesc: '这组作品还有未保存的顺序或文字改动，离开后未保存的内容会丢失。',
    leaveStay: '继续编辑',
    leaveDiscard: '放弃修改并离开',
    leaveSave: '保存并离开',
    overLimitOtherLocales: '以下语言的标题超出 {limit} 字上限：{locales}',
  },
  'zh-TW': {
    dirtyLabel: '有未儲存變更',
    savedLabel: '已儲存 {time}',
    cleanLabel: '已同步',
    refreshExif: '重新整理 EXIF',
    refreshingExif: '重新整理中…',
    zoomThumbAria: '檢視大圖',
    lightboxLabel: '組照成員大圖預覽',
    lightboxClose: '關閉',
    lightboxPrev: '上一張',
    lightboxNext: '下一張',
    coverBadge: '封面',
    coverAutoTip: '目前封面自動跟隨第 1 張；點選下方任意成員的「設為封面」即可改為固定封面',
    coverPinnedTip: '已固定指定封面；點此可恢復自動跟隨第 1 張',
    setCover: '設為封面',
    moveEarlier: '前移',
    moveLater: '後移',
    removeMember: '移出組照',
    exifHeading: '封面相機參數（唯讀）',
    exifUnknown: '未記錄',
    exifCapturedAt: '拍攝時間',
    exifCamera: '相機',
    exifLens: '鏡頭',
    exifFocalLength: '焦距',
    exifAperture: '光圈',
    exifShutter: '快門',
    exifIso: 'ISO',
    locationLabel: '拍攝地點文字',
    leaveTitle: '離開前儲存變更？',
    leaveDesc: '這組作品還有未儲存的順序或文字變更，離開後未儲存的內容將會遺失。',
    leaveStay: '繼續編輯',
    leaveDiscard: '放棄變更並離開',
    leaveSave: '儲存並離開',
    overLimitOtherLocales: '以下語言的標題超出 {limit} 字上限：{locales}',
  },
  en: {
    dirtyLabel: 'Unsaved changes',
    savedLabel: 'Saved at {time}',
    cleanLabel: 'Saved',
    refreshExif: 'Refresh EXIF',
    refreshingExif: 'Refreshing…',
    zoomThumbAria: 'Preview large',
    lightboxLabel: 'Series photo preview',
    lightboxClose: 'Close',
    lightboxPrev: 'Previous',
    lightboxNext: 'Next',
    coverBadge: 'Cover',
    coverAutoTip: 'Cover follows the 1st photo automatically; pick any photo below to pin a cover',
    coverPinnedTip: 'Cover is pinned; click to follow the 1st photo automatically',
    setCover: 'Set cover',
    moveEarlier: 'Move earlier',
    moveLater: 'Move later',
    removeMember: 'Remove',
    exifHeading: 'Cover EXIF (read-only)',
    exifUnknown: 'Unknown',
    exifCapturedAt: 'Captured',
    exifCamera: 'Camera',
    exifLens: 'Lens',
    exifFocalLength: 'Focal length',
    exifAperture: 'Aperture',
    exifShutter: 'Shutter',
    exifIso: 'ISO',
    locationLabel: 'Location text',
    leaveTitle: 'Save changes before leaving?',
    leaveDesc: 'You have unsaved edits on this series. Leaving now will discard them.',
    leaveStay: 'Keep editing',
    leaveDiscard: 'Discard & leave',
    leaveSave: 'Save & leave',
    overLimitOtherLocales: 'Title exceeds {limit} characters in: {locales}',
  },
  ja: {
    dirtyLabel: '未保存の変更があります',
    savedLabel: '{time} に保存済み',
    cleanLabel: '保存済み',
    refreshExif: 'EXIF を更新',
    refreshingExif: '更新中…',
    zoomThumbAria: '拡大プレビュー',
    lightboxLabel: '組写真プレビュー',
    lightboxClose: '閉じる',
    lightboxPrev: '前へ',
    lightboxNext: '次へ',
    coverBadge: 'カバー',
    coverAutoTip: '現在は1枚目に自動追従中。下の写真で「カバーに設定」すると固定できます',
    coverPinnedTip: 'カバーを固定中。クリックで1枚目自動追従に戻します',
    setCover: 'カバーに設定',
    moveEarlier: '前へ移動',
    moveLater: '後ろへ移動',
    removeMember: 'メンバーから外す',
    exifHeading: 'カバー撮影情報（読み取り専用）',
    exifUnknown: '未記録',
    exifCapturedAt: '撮影日時',
    exifCamera: 'カメラ',
    exifLens: 'レンズ',
    exifFocalLength: '焦点距離',
    exifAperture: '絞り',
    exifShutter: 'シャッター',
    exifIso: 'ISO',
    locationLabel: '撮影場所（テキスト）',
    leaveTitle: '移動前に変更を保存しますか？',
    leaveDesc:
      'この組写真には未保存の並び順やテキストの変更があります。このまま移動すると破棄されます。',
    leaveStay: '編集を続ける',
    leaveDiscard: '破棄して移動',
    leaveSave: '保存して移動',
    overLimitOtherLocales: '次の言語のタイトルが {limit} 文字の上限を超えています：{locales}',
  },
};

interface SeriesCopySubset {
  readonly common: {
    readonly readonlyBanner: string;
    readonly saving: string;
    readonly save: string;
    readonly cancel: string;
    readonly close: string;
    readonly untitledWork: string;
  };
  readonly editors: {
    readonly backToMedia: string;
    readonly storySection: string;
    readonly captionLabel: string;
    readonly captionPlaceholder: string;
    readonly detailStoryLabel: string;
    readonly detailStoryPlaceholder: string;
    readonly sceneNoteLabel: string;
    readonly sceneNotePlaceholder: string;
    readonly customFieldsSection: string;
    readonly customFieldName: string;
    readonly customFieldValue: string;
    readonly customFieldAdd: string;
    readonly customFieldRemove: string;
    readonly visibilitySection: string;
    readonly cameraDetailsToggle: string;
    readonly addSeriesMembersBtn: string;
    readonly addSeriesMembersTitle: string;
    readonly addSeriesMembersConfirm: string;
  };
}

const SERIES_COPY_FALLBACK: Readonly<Record<Locale, SeriesCopySubset>> = {
  'zh-CN': {
    common: {
      readonlyBanner:
        '当前处于只读保护模式（可能有其它窗口或检查工具正在读取本项目），保存与改动已暂停。',
      saving: '正在保存…',
      save: '保存更改',
      cancel: '取消',
      close: '关闭',
      untitledWork: '未命名作品',
    },
    editors: {
      backToMedia: '返回照片与作品',
      storySection: '作品文字与故事',
      captionLabel: '简短说明',
      captionPlaceholder: '简短的一两句话，适合画廊和图片下方展示…',
      detailStoryLabel: '工作台备注（仅本地留档，不随页面公开）',
      detailStoryPlaceholder:
        '记录拍摄手记、冲扫配方或私人备忘（仅保存在工作台，不会发布到公开网站页面）…',
      sceneNoteLabel: '当前照片旁白',
      sceneNotePlaceholder: '为当前选中的这张成员照片写一句说明…',
      customFieldsSection: '展览附注信息',
      customFieldName: '栏位名称（如：媒介、冲扫）',
      customFieldValue: '填写内容',
      customFieldAdd: '添加一条附注',
      customFieldRemove: '删除',
      visibilitySection: '网站公开状态',
      cameraDetailsToggle: '照片拍摄参数与档案信息',
      addSeriesMembersBtn: '添加成员照片',
      addSeriesMembersTitle: '从照片库挑选照片加入这组作品',
      addSeriesMembersConfirm: '加入组照',
    },
  },
  'zh-TW': {
    common: {
      readonlyBanner:
        '目前處於唯讀保護模式（可能有其他視窗或檢查工具正在讀取本專案），儲存與變更已暫停。',
      saving: '正在儲存…',
      save: '儲存變更',
      cancel: '取消',
      close: '關閉',
      untitledWork: '未命名作品',
    },
    editors: {
      backToMedia: '返回照片與作品',
      storySection: '作品文字與故事',
      captionLabel: '簡短說明',
      captionPlaceholder: '簡短的一兩句話，適合畫廊與圖片下方展示…',
      detailStoryLabel: '工作台備註（僅本機留檔，不隨頁面公開）',
      detailStoryPlaceholder:
        '記錄拍攝手記、沖掃配方或私人備忘（僅保存在工作台，不會發布到公開網站頁面）…',
      sceneNoteLabel: '目前照片旁白',
      sceneNotePlaceholder: '為目前選中的這張成員照片寫一句說明…',
      customFieldsSection: '展覽附註資訊',
      customFieldName: '欄位名稱（如：媒材、沖洗掃描）',
      customFieldValue: '填寫內容',
      customFieldAdd: '新增一條附註',
      customFieldRemove: '刪除',
      visibilitySection: '網站公開狀態',
      cameraDetailsToggle: '照片拍攝參數與檔案資訊',
      addSeriesMembersBtn: '新增成員照片',
      addSeriesMembersTitle: '從照片庫挑選照片加入這組作品',
      addSeriesMembersConfirm: '加入組照',
    },
  },
  en: {
    common: {
      readonlyBanner: 'Read-only protection is active because another process holds this project.',
      saving: 'Saving…',
      save: 'Save changes',
      cancel: 'Cancel',
      close: 'Close',
      untitledWork: 'Untitled work',
    },
    editors: {
      backToMedia: 'Back to Photos & Works',
      storySection: 'Story & captions',
      captionLabel: 'Short caption',
      captionPlaceholder: 'Brief caption for galleries…',
      detailStoryLabel: 'Studio notes (local archive only, not published)',
      detailStoryPlaceholder:
        'Record shoot notes, film recipes, or private memos (kept in Studio only; not published on site pages)…',
      sceneNoteLabel: 'Selected photo note',
      sceneNotePlaceholder: 'Caption for the currently selected photo…',
      customFieldsSection: 'Exhibition notes',
      customFieldName: 'Label (e.g. Medium)',
      customFieldValue: 'Value',
      customFieldAdd: 'Add note row',
      customFieldRemove: 'Remove',
      visibilitySection: 'Visibility',
      cameraDetailsToggle: 'Camera & file details',
      addSeriesMembersBtn: 'Add photos',
      addSeriesMembersTitle: 'Pick photos from library to append to this series',
      addSeriesMembersConfirm: 'Add to series',
    },
  },
  ja: {
    common: {
      readonlyBanner:
        '別プロセスがプロジェクトを使用中のため読み取り専用モードです。保存と変更は一時停止されています。',
      saving: '保存中…',
      save: '変更を保存',
      cancel: 'キャンセル',
      close: '閉じる',
      untitledWork: '無題の作品',
    },
    editors: {
      backToMedia: '写真と作品に戻る',
      storySection: '作品のテキストとストーリー',
      captionLabel: '短いキャプション',
      captionPlaceholder: 'ギャラリーや写真下部に添える 1〜2 行の解説…',
      detailStoryLabel: 'スタジオメモ（ローカル保管のみ・公開ページ非表示）',
      detailStoryPlaceholder:
        '撮影メモや現像ノートなどの控えを記入（スタジオ内のみに保存され、公開ページには表示されません）…',
      sceneNoteLabel: 'この写真のメモ',
      sceneNotePlaceholder: '現在選択中のメンバー写真に添える一文を入力…',
      customFieldsSection: '展示メタ項目',
      customFieldName: '項目名（例：技法・現像）',
      customFieldValue: '内容を入力',
      customFieldAdd: '項目を追加',
      customFieldRemove: '削除',
      visibilitySection: 'サイト公開ステータス',
      cameraDetailsToggle: '撮影パラメーターとファイル情報',
      addSeriesMembersBtn: '写真を追加',
      addSeriesMembersTitle: 'ライブラリーから組写真に加える写真を選択',
      addSeriesMembersConfirm: '組写真に追加',
    },
  },
};

export function SeriesEditorView(props: SeriesEditorViewProps): ReactElement {
  const [addPickerOpen, setAddPickerOpen] = useState(false);
  const [pickedAssetIds, setPickedAssetIds] = useState<readonly string[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const activeUiLang = useUiLanguage();
  const lang = props.lang ?? activeUiLang;
  const copy: SeriesCopySubset =
    lang === activeUiLang ? u3Copy(lang) : pickText(SERIES_COPY_FALLBACK, lang);
  const msg: UiMessages = pickText(MESSAGES_BY_LOCALE, lang);
  const extra = pickText(EXTRA, lang);
  const readOnly = props.readOnly ?? false;
  const sourceLocale = props.sourceLocale ?? 'zh-CN';
  const activeLocale = props.activeLocale ?? sourceLocale;
  const locales =
    props.locales !== undefined && props.locales.length > 0 ? props.locales : [sourceLocale];

  const assetById = new Map<string, SeriesAssetInfo>();
  for (const item of props.assets) {
    assetById.set(item.id, item);
  }
  for (const item of props.availableAssets ?? []) {
    if (!assetById.has(item.id)) {
      assetById.set(item.id, item);
    }
  }

  const ready = props.state.status === 'ready' ? props.state : null;
  const dirty = ready !== null && isDirty(ready.draft, ready.saved);
  const isEditingSource = activeLocale === sourceLocale;
  const activeTitleValue =
    ready === null
      ? ''
      : isEditingSource
        ? ready.draft.title
        : (ready.draft.titleLocalized?.[activeLocale] ?? '');
  const titleLength = countGraphemes(activeTitleValue);
  const activeTitleOverLimit = titleLength > TITLE_LIMIT;
  const overLimitLocales: string[] = [];
  if (ready !== null) {
    const candidateLocales = new Set<string>([
      sourceLocale,
      ...locales,
      ...Object.keys(ready.draft.titleLocalized ?? {}),
    ]);
    for (const loc of candidateLocales) {
      const val =
        loc === sourceLocale ? ready.draft.title : (ready.draft.titleLocalized?.[loc] ?? '');
      if (val.trim().length > 0 && countGraphemes(val) > TITLE_LIMIT) {
        overLimitLocales.push(loc);
      }
    }
  }
  const overLimit = activeTitleOverLimit || overLimitLocales.length > 0;
  const saving = ready?.saving ?? false;
  const canSave = ready !== null && !readOnly && dirty && !overLimit && !saving;

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (canSave) {
          props.onSave();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canSave, props]);

  const statusText =
    ready === null || readOnly
      ? ''
      : ready.saving
        ? copy.common.saving
        : ready.outcome?.kind === 'failed'
          ? (ready.outcome.detail ?? msg.series.errorKinds[ready.outcome.errorKind])
          : dirty
            ? extra.dirtyLabel
            : ready.savedAt !== undefined
              ? interpolate(extra.savedLabel, { time: ready.savedAt })
              : extra.cleanLabel;

  const statusTone =
    ready === null
      ? 'idle'
      : ready.saving
        ? 'saving'
        : ready.outcome?.kind === 'failed'
          ? 'error'
          : dirty
            ? 'dirty'
            : ready.savedAt !== undefined
              ? 'ok'
              : 'idle';

  const existingSet = new Set(ready?.draft.members ?? []);
  const addableAssets = (props.availableAssets ?? props.assets).filter(
    (asset) => !existingSet.has(asset.id),
  );

  return (
    <div className="ed-shell" data-psb="series-editor">
      <div className="ed-sub-toolbar sub-toolbar" data-psb="series-editor-toolbar">
        <div className="tb-cluster">
          <a className="btn btn-sm ed-back-link" data-psb="series-back" href={routeToHash('media')}>
            <ArrowLeftIcon size={14} />
            <span>{copy.editors.backToMedia}</span>
          </a>
          <h1 className="ed-tb-title">
            {ready !== null
              ? ready.draft.title.trim() || copy.common.untitledWork
              : msg.series.loading}
          </h1>
          <span className="ed-kind-badge">
            {ready !== null
              ? interpolate(msg.works.seriesCount, { count: ready.draft.members.length })
              : msg.works.kindSeries}
          </span>
        </div>

        <div className="tb-cluster">
          {statusText.length > 0 ? (
            <span
              aria-busy={saving ? 'true' : undefined}
              className="ed-status-text"
              data-psb="series-save-status"
              data-tone={statusTone}
              role="status"
            >
              {statusText}
            </span>
          ) : null}
          <button
            aria-busy={saving ? 'true' : undefined}
            className="btn btn-primary btn-sm"
            data-psb="series-save"
            disabled={!canSave}
            onClick={props.onSave}
            type="button"
          >
            <CheckIcon size={14} />
            <span>{saving ? copy.common.saving : copy.common.save}</span>
          </button>
        </div>
      </div>

      {readOnly ? (
        <div
          className="ed-alert-bar"
          data-psb="series-readonly-banner"
          data-tone="readonly"
          role="status"
        >
          <span>{copy.common.readonlyBanner}</span>
        </div>
      ) : null}

      {ready !== null && ready.outcome?.kind === 'failed' ? (
        <div className="ed-alert-bar" data-psb="series-save-error" role="alert">
          <span>
            {`${msg.series.saveFailed}${msg.app.colon}${ready.outcome.detail ?? msg.series.errorKinds[ready.outcome.errorKind]}`}
            {ready.outcome.path !== undefined ? ` (${ready.outcome.path})` : ''}
          </span>
        </div>
      ) : null}

      {props.assetPatchError !== undefined && props.assetPatchError !== null ? (
        <div className="ed-alert-bar" data-psb="series-asset-error" role="alert">
          <span>{props.assetPatchError}</span>
        </div>
      ) : null}

      {props.rescanExifMessage !== undefined && props.rescanExifMessage !== null ? (
        <div className="ed-alert-bar" data-tone="info" role="status">
          <span>{props.rescanExifMessage}</span>
        </div>
      ) : null}

      {props.state.status === 'loading' ? (
        <div className="ed-state-box" data-psb="series-loading">
          <p className="media-empty-title">{msg.series.loading}</p>
        </div>
      ) : props.state.status === 'loadFailed' ? (
        <div className="ed-state-box" data-psb="series-load-failed" role="alert">
          <p className="media-empty-title">{msg.series.loadFailed}</p>
          <p className="media-empty-desc">
            {msg.series.errorKinds[props.state.errorKind]}
            {props.state.path !== undefined ? ` (${props.state.path})` : ''}
          </p>
          <a className="btn btn-sm" href={routeToHash('media')}>
            {copy.editors.backToMedia}
          </a>
        </div>
      ) : (
        <ReadySeriesBody
          activeLocale={activeLocale}
          addableCount={addableAssets.length}
          assetById={assetById}
          assets={props.assets}
          copy={copy}
          extra={extra}
          lang={lang}
          locales={locales}
          msg={msg}
          onArmDissolve={props.onArmDissolve}
          onBodyChange={props.onBodyChange}
          onCoverFollowsFirst={props.onCoverFollowsFirst}
          onCustomFieldsChange={props.onCustomFieldsChange}
          onLocaleChange={props.onLocaleChange}
          onMoveMember={props.onMoveMember}
          onReorderMembers={props.onReorderMembers}
          onOpenAddPicker={() => {
            setPickedAssetIds([]);
            setAddPickerOpen(true);
          }}
          onOpenLightbox={(index) => setLightboxIndex(index)}
          onRemoveMember={props.onRemoveMember}
          onRescanExif={props.onRescanExif}
          onSaveAssetPatch={props.onSaveAssetPatch}
          onSceneNoteChange={props.onSceneNoteChange}
          onSetCover={props.onSetCover}
          onTextChange={props.onTextChange}
          onTitleChange={props.onTitleChange}
          onTitleLocalizedChange={props.onTitleLocalizedChange}
          onWithdrawnChange={props.onWithdrawnChange}
          activeTitleOverLimit={activeTitleOverLimit}
          overLimit={overLimit}
          overLimitLocales={overLimitLocales}
          readOnly={readOnly}
          rescanningExif={props.rescanningExif ?? false}
          sourceLocale={sourceLocale}
          state={props.state}
          titleLength={titleLength}
        />
      )}

      {lightboxIndex !== null && ready !== null && typeof document !== 'undefined'
        ? createPortal(
            <SeriesNativeLightbox
              assetById={assetById}
              extra={extra}
              index={lightboxIndex}
              members={ready.draft.members}
              onClose={() => setLightboxIndex(null)}
              onNext={() =>
                setLightboxIndex((lightboxIndex + 1) % Math.max(1, ready.draft.members.length))
              }
              onPrev={() =>
                setLightboxIndex(
                  (lightboxIndex - 1 + ready.draft.members.length) %
                    Math.max(1, ready.draft.members.length),
                )
              }
            />,
            document.body,
          )
        : null}

      {addPickerOpen && props.onAddMembers !== undefined && typeof document !== 'undefined'
        ? createPortal(
            <AddMembersDialog
              assets={addableAssets}
              copy={copy}
              onClose={() => setAddPickerOpen(false)}
              onConfirm={() => {
                props.onAddMembers?.(pickedAssetIds);
                setAddPickerOpen(false);
              }}
              onToggle={(id) =>
                setPickedAssetIds((prev) =>
                  prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
                )
              }
              picked={pickedAssetIds}
              readOnly={readOnly}
            />,
            document.body,
          )
        : null}

      {ready !== null && ready.dissolve.phase !== 'idle' && typeof document !== 'undefined'
        ? createPortal(
            <DissolveModal
              closeLabel={copy.common.close}
              dissolve={ready.dissolve}
              lang={lang}
              msg={msg}
              onCancel={props.onCancelDissolve}
              onConfirm={props.onDissolve}
              readOnly={readOnly}
            />,
            document.body,
          )
        : null}

      {(props.leaveOpen ?? false) && typeof document !== 'undefined'
        ? createPortal(
            <SeriesLeaveDialog
              extra={extra}
              onDiscard={() => props.onLeaveDiscard?.()}
              onSave={() => props.onLeaveSave?.()}
              onStay={() => props.onLeaveStay?.()}
              readOnly={props.readOnly === true}
            />,
            document.body,
          )
        : null}
    </div>
  );
}

function ReadySeriesBody(props: {
  readonly state: ReadyState;
  readonly assets: readonly SeriesAssetInfo[];
  readonly assetById: ReadonlyMap<string, SeriesAssetInfo>;
  readonly addableCount: number;
  readonly copy: SeriesCopySubset;
  readonly extra: SeriesExtraText;
  readonly lang: StudioLang;
  readonly msg: UiMessages;
  readonly sourceLocale: string;
  readonly activeLocale: string;
  readonly locales: readonly string[];
  readonly readOnly: boolean;
  readonly titleLength: number;
  readonly activeTitleOverLimit: boolean;
  readonly overLimit: boolean;
  readonly overLimitLocales: readonly string[];
  readonly rescanningExif: boolean;
  readonly onTitleChange: (title: string) => void;
  readonly onTitleLocalizedChange?: ((locale: string, value: string) => void) | undefined;
  readonly onMoveMember: (id: string, direction: MemberMove) => void;
  readonly onReorderMembers?: ((nextMembers: readonly string[]) => void) | undefined;
  readonly onSaveAssetPatch?:
    ((assetId: string, patch: SaveAssetPatch) => Promise<boolean> | void) | undefined;
  readonly onSetCover: (id: string) => void;
  readonly onCoverFollowsFirst: () => void;
  readonly onRemoveMember: (id: string) => void;
  readonly onSceneNoteChange?: ((assetId: string, note: string) => void) | undefined;
  readonly onTextChange?: ((value: string) => void) | undefined;
  readonly onBodyChange?: ((body: string) => void) | undefined;
  readonly onWithdrawnChange?: ((withdrawn: boolean) => void) | undefined;
  readonly onCustomFieldsChange?: ((fields: readonly SeriesCustomField[]) => void) | undefined;
  readonly onLocaleChange?: ((locale: string) => void) | undefined;
  readonly onRescanExif?: (() => void) | undefined;
  readonly onOpenAddPicker: () => void;
  readonly onOpenLightbox: (index: number) => void;
  readonly onArmDissolve: () => void;
}): ReactElement {
  const { draft } = props.state;
  const { copy, extra, msg } = props;
  const formDisabled = props.readOnly || props.state.saving;
  const localeTabsRef = useRef<HTMLDivElement>(null);
  useTablistKeyboard(localeTabsRef, { disabled: props.locales.length <= 1 });
  const localeFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: localeTabsRef,
    layoutKey: `${props.lang}:${props.locales.join(',')}`,
    disabled: props.locales.length <= 1,
  });
  const [draggedMemberId, setDraggedMemberId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<{
    readonly targetId: string;
    readonly position: DropInsertPosition;
  } | null>(null);
  const draggedMemberRef = useRef<string | null>(null);

  const resolveCardDropPosition = (
    event: DragEvent<HTMLLIElement>,
    targetId: string,
  ): DropInsertPosition => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width > 0) {
      return event.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
    }
    const sourceId = draggedMemberRef.current ?? '';
    return draft.members.indexOf(sourceId) > draft.members.indexOf(targetId) ? 'before' : 'after';
  };

  const applyDropReorder = (sourceId: string, targetId: string, pos: DropInsertPosition): void => {
    const next = reorderMembersByDrop(draft.members, sourceId, targetId, pos);
    if (next === draft.members) {
      return;
    }
    if (props.onReorderMembers !== undefined) {
      props.onReorderMembers(next);
      return;
    }
    const fromIdx = draft.members.indexOf(sourceId);
    const toIdx = next.indexOf(sourceId);
    if (fromIdx < 0 || toIdx < 0) {
      return;
    }
    const dir: MemberMove = toIdx < fromIdx ? 'up' : 'down';
    const steps = Math.abs(toIdx - fromIdx);
    for (let i = 0; i < steps; i += 1) {
      props.onMoveMember(sourceId, dir);
    }
  };

  const effectiveCoverId = draft.coverAssetId ?? draft.members[0] ?? null;
  const coverAsset = effectiveCoverId !== null ? props.assetById.get(effectiveCoverId) : undefined;
  const customFields = draft.customFields ?? [];
  const exifRows = buildExifRows(coverAsset?.exif, extra.exifUnknown);
  const exifLabels: Readonly<Record<ExifDisplayFieldKey, string>> = {
    capturedAt: extra.exifCapturedAt,
    camera: extra.exifCamera,
    lens: extra.exifLens,
    focalLength: extra.exifFocalLength,
    aperture: extra.exifAperture,
    shutter: extra.exifShutter,
    iso: extra.exifIso,
  };

  const addCustomField = (): void => {
    if (props.readOnly || props.onCustomFieldsChange === undefined) {
      return;
    }
    const existing = new Set(customFields.map((field) => field.key));
    const stamp = Date.now();
    let seq = 1;
    let key = `field_${stamp}_${seq}`;
    while (existing.has(key)) {
      seq += 1;
      key = `field_${stamp}_${seq}`;
    }
    props.onCustomFieldsChange([...customFields, { key, label: '', value: '' }]);
  };

  const updateCustomField = (
    idx: number,
    patch: Partial<Pick<SeriesCustomField, 'label' | 'value'>>,
  ): void => {
    if (props.readOnly || props.onCustomFieldsChange === undefined) {
      return;
    }
    props.onCustomFieldsChange(
      customFields.map((item, i) => (i === idx ? { ...item, ...patch } : item)),
    );
  };

  const removeCustomField = (idx: number): void => {
    if (props.readOnly || props.onCustomFieldsChange === undefined) {
      return;
    }
    props.onCustomFieldsChange(customFields.filter((_, i) => i !== idx));
  };

  return (
    <div className="ed-wrap">
      <div className="ed-stage">
        <div className="ed-hero-actions">
          <div className="tb-cluster">
            <span className="ed-section-title">
              {interpolate(msg.series.membersHeading, { count: draft.members.length })}
            </span>
            <button
              className="btn btn-sm"
              data-psb="series-cover-follows-first"
              disabled={props.readOnly || draft.coverAssetId === null}
              onClick={props.onCoverFollowsFirst}
              title={draft.coverAssetId === null ? extra.coverAutoTip : extra.coverPinnedTip}
              type="button"
            >
              {msg.series.coverFollowsFirst}
            </button>
          </div>
          <div className="tb-cluster">
            {props.onRescanExif !== undefined ? (
              <button
                className="btn btn-sm"
                data-psb="series-rescan-exif"
                disabled={props.readOnly || props.rescanningExif}
                onClick={props.onRescanExif}
                type="button"
              >
                <ApertureIcon size={14} />
                <span>{props.rescanningExif ? extra.refreshingExif : extra.refreshExif}</span>
              </button>
            ) : null}
            {props.addableCount > 0 ? (
              <button
                className="btn btn-sm"
                data-psb="series-add-members"
                disabled={props.readOnly}
                onClick={props.onOpenAddPicker}
                type="button"
              >
                <PlusIcon size={14} />
                <span>{copy.editors.addSeriesMembersBtn}</span>
              </button>
            ) : null}
          </div>
        </div>

        {draft.members.length === 0 ? (
          <p className="media-empty-desc" data-psb="series-members-empty">
            {msg.series.membersEmpty}
          </p>
        ) : (
          <ul className="ed-series-grid" data-psb="series-members-grid">
            {draft.members.map((memberId, index) => {
              const info = props.assetById.get(memberId);
              const label = info !== undefined ? info.title : memberId;
              const isCover = effectiveCoverId === memberId;
              const isExplicitCover = draft.coverAssetId === memberId;
              const removable = canRemoveMember(draft.members) && !props.readOnly;
              const isEditingSource = props.activeLocale === props.sourceLocale;
              const primaryNote = draft.sceneNotes?.[memberId] ?? '';
              const noteValue = isEditingSource
                ? primaryNote
                : (draft.sceneNotesLocalized?.[memberId]?.[props.activeLocale] ?? '');
              const notePlaceholder =
                !isEditingSource && primaryNote.length > 0
                  ? primaryNote
                  : copy.editors.sceneNotePlaceholder;
              const canDrag = !props.readOnly && draft.members.length > 1;
              const dropPos =
                dropHint !== null && dropHint.targetId === memberId && draggedMemberId !== memberId
                  ? dropHint.position
                  : undefined;
              const isVideoMember = info?.mime?.startsWith('video/') ?? false;

              return (
                <li
                  className="ed-series-member"
                  data-cover={isCover ? 'true' : 'false'}
                  data-draggable={canDrag ? 'true' : undefined}
                  data-dragging={draggedMemberId === memberId ? 'true' : undefined}
                  data-drop-pos={dropPos}
                  data-psb="series-member"
                  data-psb-id={memberId}
                  draggable={canDrag}
                  key={memberId}
                  onDragEnd={() => {
                    draggedMemberRef.current = null;
                    setDraggedMemberId(null);
                    setDropHint(null);
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setDropHint((prev) => (prev?.targetId === memberId ? null : prev));
                    }
                  }}
                  onDragOver={(event) => {
                    if (!canDrag) {
                      return;
                    }
                    event.preventDefault();
                    if (event.dataTransfer !== undefined && event.dataTransfer !== null) {
                      event.dataTransfer.dropEffect = 'move';
                    }
                    const pos = resolveCardDropPosition(event, memberId);
                    setDropHint((prev) =>
                      prev?.targetId === memberId && prev.position === pos
                        ? prev
                        : { targetId: memberId, position: pos },
                    );
                  }}
                  onDragStart={(event) => {
                    if (
                      !canDrag ||
                      (event.target instanceof Element &&
                        event.target.closest('input, textarea, select') !== null)
                    ) {
                      event.preventDefault();
                      return;
                    }
                    draggedMemberRef.current = memberId;
                    setDraggedMemberId(memberId);
                    if (event.dataTransfer !== undefined && event.dataTransfer !== null) {
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', memberId);
                    }
                  }}
                  onDrop={(event) => {
                    if (!canDrag) {
                      return;
                    }
                    event.preventDefault();
                    const sourceId =
                      draggedMemberRef.current ?? event.dataTransfer?.getData('text/plain') ?? '';
                    const pos =
                      dropHint?.targetId === memberId
                        ? dropHint.position
                        : resolveCardDropPosition(event, memberId);
                    draggedMemberRef.current = null;
                    setDraggedMemberId(null);
                    setDropHint(null);
                    applyDropReorder(sourceId, memberId, pos);
                  }}
                  onKeyDown={(event) => {
                    if (
                      props.readOnly ||
                      !event.altKey ||
                      event.ctrlKey ||
                      event.metaKey ||
                      isTextInputTarget(event.target)
                    ) {
                      return;
                    }
                    if (event.key === 'ArrowUp') {
                      event.preventDefault();
                      if (index > 0) {
                        props.onMoveMember(memberId, 'up');
                      }
                    } else if (event.key === 'ArrowDown') {
                      event.preventDefault();
                      if (index < draft.members.length - 1) {
                        props.onMoveMember(memberId, 'down');
                      }
                    }
                  }}
                >
                  <div className="ed-series-thumb">
                    <button
                      aria-label={`${extra.zoomThumbAria}: ${label}`}
                      className="ed-series-thumb-btn"
                      onClick={() => props.onOpenLightbox(index)}
                      type="button"
                    >
                      <MemberThumb
                        assetId={memberId}
                        mime={info?.mime}
                        objectPosition={focalPointToObjectPosition(info?.focalPoint)}
                        title={label}
                      />
                    </button>
                    <span className="ed-series-order">
                      {canDrag ? <GripIcon size={12} /> : null}
                      <span>{`#${index + 1}`}</span>
                    </span>
                    {isCover ? (
                      <span className="ed-series-cover-badge">{extra.coverBadge}</span>
                    ) : null}
                  </div>

                  <span className="media-card-title-btn" title={info?.path ?? label}>
                    {label}
                  </span>

                  {props.onSceneNoteChange !== undefined ? (
                    <input
                      aria-label={copy.editors.sceneNoteLabel}
                      className="field-input"
                      disabled={formDisabled}
                      draggable={false}
                      onChange={(event: ChangeEvent<HTMLInputElement>) =>
                        props.onSceneNoteChange?.(memberId, event.target.value)
                      }
                      onDragStart={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                      }}
                      onMouseDown={(event) => event.stopPropagation()}
                      placeholder={notePlaceholder}
                      value={noteValue}
                    />
                  ) : null}

                  {props.onSaveAssetPatch !== undefined && !isVideoMember ? (
                    <PhotoRotationBar
                      compact
                      disabled={props.readOnly}
                      focalPoint={info?.focalPoint}
                      lang={props.lang}
                      onApplyPatch={(patch) => {
                        void props.onSaveAssetPatch?.(memberId, patch);
                      }}
                      rotation={info?.rotation}
                      testPrefix={`series-member-${String(index)}`}
                    />
                  ) : null}

                  <div className="ed-series-controls">
                    <div className="tb-cluster">
                      <Tooltip content={extra.moveEarlier}>
                        <button
                          aria-label={extra.moveEarlier}
                          className="btn btn-sm"
                          disabled={props.readOnly || index === 0}
                          onClick={() => props.onMoveMember(memberId, 'up')}
                          type="button"
                        >
                          <ArrowUpIcon size={14} />
                        </button>
                      </Tooltip>
                      <Tooltip content={extra.moveLater}>
                        <button
                          aria-label={extra.moveLater}
                          className="btn btn-sm"
                          disabled={props.readOnly || index === draft.members.length - 1}
                          onClick={() => props.onMoveMember(memberId, 'down')}
                          type="button"
                        >
                          <ArrowDownIcon size={14} />
                        </button>
                      </Tooltip>
                    </div>
                    <div className="tb-cluster">
                      <Tooltip content={extra.zoomThumbAria}>
                        <button
                          aria-label={extra.zoomThumbAria}
                          className="icon-btn icon-btn-sm"
                          onClick={() => props.onOpenLightbox(index)}
                          type="button"
                        >
                          <ZoomInIcon size={14} />
                        </button>
                      </Tooltip>
                      <button
                        className="btn btn-sm"
                        disabled={props.readOnly || isExplicitCover}
                        onClick={() => props.onSetCover(memberId)}
                        type="button"
                      >
                        {extra.setCover}
                      </button>
                      <button
                        aria-label={extra.removeMember}
                        className="icon-btn icon-btn-sm"
                        disabled={!removable}
                        onClick={() => props.onRemoveMember(memberId)}
                        title={
                          canRemoveMember(draft.members)
                            ? extra.removeMember
                            : msg.series.removeLastHint
                        }
                        type="button"
                      >
                        <TrashIcon size={14} />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <aside className="ed-inspector">
        {props.locales.length > 1 && props.onLocaleChange !== undefined ? (
          <div className="psb-locale-bar" data-psb="series-locale-bar">
            <div
              className={`psb-locale-pills ${localeFade.className}`}
              ref={localeTabsRef}
              role="tablist"
            >
              {props.locales.map((loc) => {
                const isSource = loc === props.sourceLocale;
                const filledTitle = isSource
                  ? draft.title.trim().length > 0
                  : (draft.titleLocalized?.[loc] ?? '').trim().length > 0;
                const filledCaption = (draft.text?.[loc] ?? '').trim().length > 0;
                const filled = filledTitle || filledCaption;
                const isTabOver = props.overLimitLocales.includes(loc);
                return (
                  <button
                    aria-selected={props.activeLocale === loc}
                    className={`psb-locale-pill${props.activeLocale === loc ? ' is-active' : ''}${isTabOver ? ' is-over-limit' : ''}`}
                    data-over-limit={isTabOver ? 'true' : undefined}
                    data-psb={`series-locale-tab-${loc}`}
                    key={loc}
                    onClick={() => props.onLocaleChange?.(loc)}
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
            <span className="psb-locale-progress num" data-psb="series-locale-progress">
              {`${
                props.locales.filter((loc) =>
                  loc === props.sourceLocale
                    ? draft.title.trim().length > 0
                    : (draft.titleLocalized?.[loc] ?? '').trim().length > 0,
                ).length
              }/${props.locales.length}`}
            </span>
          </div>
        ) : null}

        <div className="ed-section">
          <label className="ed-field">
            <span className="ed-field-label">
              <span>{msg.series.titleLabel}</span>
              <span
                className="ed-field-count"
                data-over={props.activeTitleOverLimit ? 'true' : 'false'}
              >
                {`${props.titleLength} / ${TITLE_LIMIT}`}
              </span>
            </span>
            <input
              aria-invalid={props.activeTitleOverLimit ? 'true' : undefined}
              className="field-input"
              data-psb="series-title-input"
              disabled={formDisabled}
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                if (props.activeLocale === props.sourceLocale) {
                  props.onTitleChange(event.target.value);
                } else {
                  props.onTitleLocalizedChange?.(props.activeLocale, event.target.value);
                }
              }}
              placeholder={props.activeLocale !== props.sourceLocale ? draft.title : undefined}
              value={
                props.activeLocale === props.sourceLocale
                  ? draft.title
                  : (draft.titleLocalized?.[props.activeLocale] ?? '')
              }
            />
          </label>
          {props.overLimit ? (
            <p className="ed-status-text" data-tone="error" role="alert">
              {props.activeTitleOverLimit
                ? interpolate(msg.series.titleLimit, { limit: TITLE_LIMIT })
                : interpolate(extra.overLimitOtherLocales, {
                    limit: TITLE_LIMIT,
                    locales: formatLocaleList(
                      props.overLimitLocales
                        .filter((loc) => loc !== props.activeLocale)
                        .map((loc) => localeDisplayName(loc)),
                      props.lang,
                    ),
                  })}
            </p>
          ) : null}

          {props.onWithdrawnChange !== undefined ? (
            <div className="ed-field-label ed-visibility-row">
              <span>{copy.editors.visibilitySection}</span>
              <Switch
                ariaLabel={copy.editors.visibilitySection}
                checked={!(draft.withdrawn ?? false)}
                dataPsb="series-visible-switch"
                disabled={formDisabled}
                onCheckedChange={(checked) => props.onWithdrawnChange?.(!checked)}
              />
            </div>
          ) : null}
        </div>

        <div className="ed-section">
          <div className="ed-field-label">
            <h2 className="ed-section-title">{copy.editors.storySection}</h2>
            {props.locales.length > 1 && props.onLocaleChange !== undefined ? (
              <span className="psb-locale-progress num" data-psb="series-caption-locale-progress">
                {`${
                  props.locales.filter((loc) => (draft.text?.[loc] ?? '').trim().length > 0).length
                }/${props.locales.length}`}
              </span>
            ) : null}
          </div>

          {props.onTextChange !== undefined ? (
            <label className="ed-field">
              <span className="ed-field-label">{copy.editors.captionLabel}</span>
              <textarea
                className="field-input"
                data-psb="series-caption-input"
                disabled={formDisabled}
                onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
                  props.onTextChange?.(event.target.value)
                }
                placeholder={copy.editors.captionPlaceholder}
                rows={3}
                value={draft.text?.[props.activeLocale] ?? ''}
              />
            </label>
          ) : null}

          {props.onBodyChange !== undefined ? (
            <label className="ed-field">
              <span className="ed-field-label">{copy.editors.detailStoryLabel}</span>
              <textarea
                className="field-input"
                data-psb="series-body-input"
                disabled={formDisabled}
                onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
                  props.onBodyChange?.(event.target.value)
                }
                placeholder={copy.editors.detailStoryPlaceholder}
                rows={5}
                value={draft.body ?? ''}
              />
            </label>
          ) : null}
        </div>

        {props.onCustomFieldsChange !== undefined ? (
          <div className="ed-section">
            <div className="ed-field-label">
              <h2 className="ed-section-title">{copy.editors.customFieldsSection}</h2>
              <button
                className="btn btn-sm"
                data-psb="series-add-custom-field"
                disabled={formDisabled}
                onClick={addCustomField}
                type="button"
              >
                <PlusIcon size={12} />
                <span>{copy.editors.customFieldAdd}</span>
              </button>
            </div>
            {customFields.map((field, idx) => (
              <div className="ed-custom-row" key={field.key || String(idx)}>
                <input
                  aria-label={copy.editors.customFieldName}
                  className="field-input"
                  disabled={formDisabled}
                  onChange={(event: ChangeEvent<HTMLInputElement>) =>
                    updateCustomField(idx, { label: event.target.value })
                  }
                  placeholder={copy.editors.customFieldName}
                  value={field.label}
                />
                <input
                  aria-label={copy.editors.customFieldValue}
                  className="field-input"
                  disabled={formDisabled}
                  onChange={(event: ChangeEvent<HTMLInputElement>) =>
                    updateCustomField(idx, { value: event.target.value })
                  }
                  placeholder={copy.editors.customFieldValue}
                  value={field.value}
                />
                <Tooltip content={copy.editors.customFieldRemove}>
                  <button
                    aria-label={copy.editors.customFieldRemove}
                    className="icon-btn icon-btn-sm"
                    disabled={formDisabled}
                    onClick={() => removeCustomField(idx)}
                    type="button"
                  >
                    <TrashIcon size={14} />
                  </button>
                </Tooltip>
              </div>
            ))}
          </div>
        ) : null}

        {coverAsset !== undefined || draft.members.length > 0 ? (
          <div className="ed-section">
            {coverAsset !== undefined ? (
              <>
                <h2 className="ed-section-title">{extra.exifHeading}</h2>
                <dl className="ed-exif-kv">
                  {exifRows.map((row) => (
                    <div key={row.key} style={{ display: 'contents' }}>
                      <dt>{exifLabels[row.key]}</dt>
                      <dd>{row.value}</dd>
                    </div>
                  ))}
                  {pickLocalizedText(
                    coverAsset.locationName,
                    props.activeLocale,
                    props.sourceLocale,
                  ).length > 0 ? (
                    <>
                      <dt>{extra.locationLabel}</dt>
                      <dd>
                        {pickLocalizedText(
                          coverAsset.locationName,
                          props.activeLocale,
                          props.sourceLocale,
                        )}
                      </dd>
                    </>
                  ) : null}
                </dl>
              </>
            ) : null}
            {draft.members.length > 0 ? (
              <details className="ed-details" data-psb="series-file-info">
                <summary>
                  <ChevronRightIcon aria-hidden="true" className="psb-details-chevron" size={14} />
                  <span>{copy.editors.cameraDetailsToggle}</span>
                </summary>
                <dl className="ed-exif-kv" style={{ marginTop: 8 }}>
                  {draft.members.map((memberId, index) => {
                    const info = props.assetById.get(memberId);
                    const label = info !== undefined ? info.title : memberId;
                    const hasDims =
                      info?.width !== undefined &&
                      info.width > 0 &&
                      info.height !== undefined &&
                      info.height > 0;
                    return (
                      <div key={memberId} style={{ display: 'contents' }}>
                        <dt>{`#${index + 1}`}</dt>
                        <dd>{label}</dd>
                        <AssetFileMetaRows
                          height={info?.height}
                          lang={props.lang}
                          mime={info?.mime}
                          path={info?.path}
                          sha256={info?.sha256}
                          showDimensions={hasDims}
                          width={info?.width}
                        />
                      </div>
                    );
                  })}
                </dl>
              </details>
            ) : null}
          </div>
        ) : null}

        <div className="ed-section">
          <div className="ed-dissolve-box">
            <h2 className="ed-section-title">{msg.series.dissolveHeading}</h2>
            {props.state.dissolve.phase === 'running' ? (
              <p className="ed-status-text" data-tone="saving" role="status">
                {msg.series.dissolving}
              </p>
            ) : props.state.dissolve.phase === 'failed' ? (
              <div className="media-notice-banner" data-tone="error" role="alert">
                <span>
                  {props.state.dissolve.paths !== undefined && props.state.dissolve.paths.length > 0
                    ? `${msg.series.dissolveBlocked}${msg.app.colon}${msg.series.errorKinds[props.state.dissolve.errorKind]}${interpolate(
                        msg.series.referencedPaths,
                        { paths: props.state.dissolve.paths.join(' · ') },
                      )}`
                    : (props.state.dissolve.detail ??
                      explainStudioFailure({
                        ok: false,
                        errorKind: props.state.dissolve.errorKind,
                      }))}
                </span>
              </div>
            ) : null}
            <button
              className="btn btn-danger btn-sm"
              data-psb="series-dissolve-trigger"
              disabled={props.readOnly || props.state.dissolve.phase !== 'idle'}
              onClick={props.onArmDissolve}
              type="button"
            >
              <TrashIcon size={14} />
              <span>{msg.series.dissolve}</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}

function MemberThumb(props: {
  readonly assetId: string;
  readonly title: string;
  readonly mime?: string | undefined;
  readonly objectPosition?: string | undefined;
}): ReactElement {
  const isVideo = props.mime?.startsWith('video/') ?? false;
  const url = useSafeAssetImageUrl(isVideo ? null : props.assetId, 480);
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
      alt={props.title}
      draggable={false}
      loading="lazy"
      onError={() => setFailedUrl(url)}
      src={url}
      style={
        props.objectPosition !== undefined ? { objectPosition: props.objectPosition } : undefined
      }
    />
  );
}

function SeriesNativeLightbox(props: {
  readonly members: readonly string[];
  readonly index: number;
  readonly assetById: ReadonlyMap<string, SeriesAssetInfo>;
  readonly extra: SeriesExtraText;
  readonly onClose: () => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
}): ReactElement | null {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownInsideRef = useRef(false);
  const totalMembers = props.members.length;
  const safeIndex = totalMembers > 0 ? Math.min(Math.max(props.index, 0), totalMembers - 1) : -1;
  const memberId = safeIndex >= 0 ? props.members[safeIndex] : undefined;
  const isActive = memberId !== undefined;
  const prevMemberId =
    totalMembers > 1 && safeIndex >= 0
      ? props.members[(safeIndex - 1 + totalMembers) % totalMembers]
      : undefined;
  const nextMemberId =
    totalMembers > 1 && safeIndex >= 0 ? props.members[(safeIndex + 1) % totalMembers] : undefined;
  const info = memberId !== undefined ? props.assetById.get(memberId) : undefined;
  const imageUrl = useRetainedAssetImageUrl(memberId ?? null, 1440);
  usePreloadAssetImages([prevMemberId ?? null, nextMemberId ?? null], 1440);
  useRestoreOpenerFocus(isActive);
  useEscapeLayer(isActive, ESCAPE_LAYER_PRIORITY.modal, () => {
    props.onClose();
    return true;
  });

  useEffect(() => {
    if (!isActive) {
      return;
    }
    const el = dialogRef.current;
    if (el !== null && !el.open && typeof el.showModal === 'function') {
      try {
        el.showModal();
      } catch {
        el.setAttribute('open', '');
      }
    }
    if (el !== null && typeof document !== 'undefined' && !el.contains(document.activeElement)) {
      el.focus();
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

  if (!isActive || memberId === undefined) {
    return null;
  }

  const label = info?.title || (info?.path ? fileNameOf(info.path) : memberId);
  const handleStagePointerDown = (event: {
    readonly target: EventTarget | null;
    readonly currentTarget: EventTarget | null;
  }): void => {
    pointerDownInsideRef.current = event.target !== event.currentTarget;
  };

  return (
    <dialog
      aria-label={props.extra.lightboxLabel}
      className="lightbox-dialog"
      data-psb="series-lightbox"
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      onKeyDown={(event: KeyboardEvent<HTMLDialogElement>) => {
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
        } else if (!typing && !hasModifier && event.key === 'ArrowLeft' && totalMembers > 1) {
          event.preventDefault();
          props.onPrev();
        } else if (!typing && !hasModifier && event.key === 'ArrowRight' && totalMembers > 1) {
          event.preventDefault();
          props.onNext();
        }
      }}
      ref={dialogRef}
      tabIndex={-1}
    >
      <div className="lb-bar">
        <span className="num lb-info">{`${label} · ${safeIndex + 1} / ${totalMembers}`}</span>
        <button
          aria-label={props.extra.lightboxClose}
          className="lb-close-btn"
          onClick={props.onClose}
          type="button"
        >
          <CloseIcon size={16} />
        </button>
      </div>
      <div
        className="lb-stage"
        onClick={(event: MouseEvent<HTMLDivElement>) => {
          const startedInside = pointerDownInsideRef.current;
          pointerDownInsideRef.current = false;
          if (!startedInside && event.target === event.currentTarget) {
            props.onClose();
          }
        }}
        onMouseDown={handleStagePointerDown}
        onPointerCancel={() => {
          pointerDownInsideRef.current = false;
        }}
        onPointerDown={handleStagePointerDown}
      >
        {props.members.length > 1 ? (
          <button
            aria-label={props.extra.lightboxPrev}
            className="icon-btn lb-arrow lb-prev"
            onClick={props.onPrev}
            type="button"
          >
            <ChevronLeftIcon size={20} />
          </button>
        ) : null}
        {imageUrl !== null ? (
          <img alt={label} draggable={false} src={imageUrl} />
        ) : (
          <PhotoIcon size={36} weight="duotone" />
        )}
        {props.members.length > 1 ? (
          <button
            aria-label={props.extra.lightboxNext}
            className="icon-btn lb-arrow lb-next"
            onClick={props.onNext}
            type="button"
          >
            <ChevronRightIcon size={20} />
          </button>
        ) : null}
      </div>
    </dialog>
  );
}

function AddMembersDialog(props: {
  readonly assets: readonly SeriesAssetInfo[];
  readonly picked: readonly string[];
  readonly copy: SeriesCopySubset;
  readonly readOnly?: boolean;
  readonly onToggle: (id: string) => void;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}): ReactElement {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useRestoreOpenerFocus(true);
  useEscapeLayer(true, ESCAPE_LAYER_PRIORITY.modal, () => {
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
      aria-label={props.copy.editors.addSeriesMembersTitle}
      className="modal-dialog"
      data-psb="series-add-dialog"
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      ref={dialogRef}
    >
      <div className="col-modal-head">
        <h3>{props.copy.editors.addSeriesMembersTitle}</h3>
        <button
          aria-label={props.copy.common.close}
          className="icon-btn icon-btn-sm"
          onClick={props.onClose}
          type="button"
        >
          <CloseIcon size={16} />
        </button>
      </div>
      <div className="media-modal-body">
        <ul className="media-picker-list">
          {props.assets.map((asset) => {
            const isPicked = props.picked.includes(asset.id);
            const label = asset.title || (asset.path ? fileNameOf(asset.path) : asset.id);
            return (
              <li key={asset.id}>
                <button
                  aria-pressed={isPicked}
                  className="media-picker-tile"
                  data-picked={isPicked ? 'true' : 'false'}
                  disabled={props.readOnly === true}
                  onClick={() => props.onToggle(asset.id)}
                  title={label}
                  type="button"
                >
                  <MemberThumb assetId={asset.id} mime={asset.mime} title={label} />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="media-modal-foot">
        <button className="btn btn-sm" onClick={props.onClose} type="button">
          {props.copy.common.cancel}
        </button>
        <button
          className="btn btn-primary btn-sm"
          data-psb="series-add-confirm"
          disabled={props.readOnly === true || props.picked.length === 0}
          onClick={props.onConfirm}
          type="button"
        >
          <CheckIcon size={14} />
          <span>{props.copy.editors.addSeriesMembersConfirm}</span>
        </button>
      </div>
    </dialog>
  );
}

function DissolveModal(props: {
  readonly dissolve: Exclude<DissolveState, { phase: 'idle' }>;
  readonly readOnly: boolean;
  readonly lang: StudioLang;
  readonly closeLabel: string;
  readonly msg: UiMessages;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}): ReactElement {
  const { msg } = props;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const running = props.dissolve.phase === 'running';
  useRestoreOpenerFocus(true);
  useEscapeLayer(!running, ESCAPE_LAYER_PRIORITY.modal, () => {
    props.onCancel();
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
      aria-label={msg.series.dissolveHeading}
      className="modal-dialog"
      data-psb="series-dissolve-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!running) {
          props.onCancel();
        }
      }}
      ref={dialogRef}
    >
      <div className="col-modal-head">
        <h3>{msg.series.dissolveHeading}</h3>
        <button
          aria-label={props.closeLabel}
          className="icon-btn icon-btn-sm"
          disabled={running}
          onClick={props.onCancel}
          type="button"
        >
          <CloseIcon size={16} />
        </button>
      </div>
      <div className="media-modal-body">
        <p className="media-empty-desc">{msg.series.dissolveConfirm}</p>
        {props.dissolve.phase === 'failed' ? (
          <div className="media-notice-banner" data-tone="error" role="alert">
            <span>
              {props.dissolve.paths !== undefined && props.dissolve.paths.length > 0
                ? `${msg.series.dissolveBlocked}${msg.app.colon}${msg.series.errorKinds[props.dissolve.errorKind]}${interpolate(
                    msg.series.referencedPaths,
                    { paths: props.dissolve.paths.join(' · ') },
                  )}`
                : (props.dissolve.detail ??
                  explainStudioFailure({
                    ok: false,
                    errorKind: props.dissolve.errorKind,
                  }))}
            </span>
          </div>
        ) : null}
      </div>
      <div className="media-modal-foot">
        <button className="btn btn-sm" disabled={running} onClick={props.onCancel} type="button">
          {msg.series.dissolveCancel}
        </button>
        <button
          className="btn btn-danger btn-sm"
          data-psb="series-dissolve-confirm"
          disabled={props.readOnly || running}
          onClick={props.onConfirm}
          type="button"
        >
          {running ? msg.series.dissolving : msg.series.dissolveConfirmYes}
        </button>
      </div>
    </dialog>
  );
}

function SeriesLeaveDialog(props: {
  readonly extra: SeriesExtraText;
  readonly onStay: () => void;
  readonly onDiscard: () => void;
  readonly onSave: () => void;
  readonly readOnly?: boolean;
}): ReactElement {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useRestoreOpenerFocus(true);
  useEscapeLayer(true, ESCAPE_LAYER_PRIORITY.modal, () => {
    props.onStay();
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
      aria-label={props.extra.leaveTitle}
      className="modal-dialog"
      data-psb="series-leave-dialog"
      onCancel={(event) => {
        event.preventDefault();
        props.onStay();
      }}
      ref={dialogRef}
    >
      <div className="col-modal-head">
        <h3>{props.extra.leaveTitle}</h3>
        <button
          aria-label={props.extra.leaveStay}
          className="icon-btn icon-btn-sm"
          onClick={props.onStay}
          type="button"
        >
          <CloseIcon size={16} />
        </button>
      </div>
      <div className="media-modal-body">
        <p className="media-empty-desc">{props.extra.leaveDesc}</p>
      </div>
      <div className="media-modal-foot">
        <button className="btn btn-sm" onClick={props.onStay} type="button">
          {props.extra.leaveStay}
        </button>
        <button className="btn btn-danger btn-sm" onClick={props.onDiscard} type="button">
          {props.extra.leaveDiscard}
        </button>
        <button
          className="btn btn-primary btn-sm"
          disabled={props.readOnly === true}
          onClick={props.onSave}
          type="button"
        >
          {props.extra.leaveSave}
        </button>
      </div>
    </dialog>
  );
}
