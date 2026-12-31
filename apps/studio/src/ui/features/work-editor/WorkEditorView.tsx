/**
 * 单图作品详情编辑纯视图（1:1 对齐原型单行 `.sub-toolbar` + 双栏舞台）：
 * - 拆除旧 PageHeader、SurfaceCard 与底部突兀 SaveDock；
 * - 顶部单行 `.sub-toolbar`：左「← 返回照片与作品」跳 `#/media`、标题与类型徽标，右保存状态与 `.btn.btn-primary`「保存」；
 * - 下方双栏保留完整真实编辑能力：作品标题（20 字限）、可见性、多语言简介、正文、自定义字段、
 *   EXIF 刷新、图片替换、原生灯箱大图预览、离开未保存弹窗与只读 `.lock` 保护；
 * - 隐私红线：绝不渲染 GPS 经纬度。
 */
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent, MouseEvent, ReactElement } from 'react';
import { createPortal } from 'react-dom';
import {
  ApertureIcon,
  ArrowLeftIcon,
  CheckIcon,
  ChevronRightIcon,
  CloseIcon,
  ESCAPE_LAYER_PRIORITY,
  PanelRightIcon,
  PhotoIcon,
  PlusIcon,
  SwapIcon,
  Switch,
  Tooltip,
  TrashIcon,
  ZoomInIcon,
  formatDimensions,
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
  workEditorMessages,
  zhCNMessages,
  zhTWMessages,
} from '../../app/messages.js';
import type { Locale, StudioLang, UiMessages } from '../../app/messages.js';
import { routeToHash, workEditorHash } from '../../app/router.js';
import { countGraphemes, TITLE_LIMIT } from '../../app/title.js';
import type {
  AssetFocalPointView,
  AssetRotationView,
  ErrorKind,
  ExifSummaryView,
  Localized,
  ParamItemView,
  SaveAssetPatch,
} from '../../data/types.js';
import { useRestoreOpenerFocus } from '../../hooks/use-dialog-focus.js';
import {
  buildExifRows,
  dedupeExifExtraParams,
  fileNameOf,
  pickLocalizedText,
} from '../library/library-filter.js';
import type { ExifDisplayFieldKey } from '../library/library-filter.js';
import { u3Copy } from '../library/u3-copy.js';
import { useSafeAssetImageUrl } from '../library/use-safe-image.js';
import { localeDisplayName } from '../../components/site-locales-model.js';
import { FocalPointEditor, PhotoRotationBar } from '../media/MediaAdjustmentControls.js';
import { focalPointToObjectPosition } from '../media/media-adjustments-model.js';

export interface CustomFieldItem {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

export type WorkSaveOutcome =
  | Readonly<{ kind: 'saved' }>
  | Readonly<{ kind: 'failed'; errorKind: ErrorKind; path?: string; detail?: string }>;

export type WorkEditorViewState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'loadFailed'; errorKind: ErrorKind; path?: string }>
  | Readonly<{
      status: 'ready';
      title: string;
      body: string;
      textValue?: string;
      customFields?: readonly CustomFieldItem[];
      withdrawn?: boolean;
      savedTitle: string;
      savedBody: string;
      savedTextValue?: string;
      savedCustomFields?: readonly CustomFieldItem[];
      savedWithdrawn?: boolean;
      saving: boolean;
      outcome: WorkSaveOutcome | null;
      savedAt?: string;
    }>;

export interface WorkEditorPhoto {
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
  readonly rawWidth?: number | undefined;
  readonly rawHeight?: number | undefined;
  readonly rotation?: AssetRotationView | undefined;
  readonly focalPoint?: AssetFocalPointView | undefined;
  readonly mime: string;
  readonly path: string;
  readonly sha256: string;
  readonly exif?: ExifSummaryView | null;
  readonly params?: readonly ParamItemView[];
  readonly locationName?: Localized<string>;
  readonly assetText?: Localized<string>;
}

export interface WorkEditorStripItem {
  readonly workId: string;
  readonly title: string;
  readonly assetId: string | null;
  readonly mime?: string | undefined;
  readonly focalPoint?: AssetFocalPointView | undefined;
  readonly current: boolean;
}

export interface WorkEditorUsageRef {
  readonly workId: string;
  readonly title: string;
}

export interface WorkEditorMedia {
  readonly photo: WorkEditorPhoto | null;
  readonly strip: readonly WorkEditorStripItem[];
  readonly usages: readonly WorkEditorUsageRef[];
}

export interface WorkEditorViewProps {
  readonly lang?: StudioLang | undefined;
  readonly sourceLocale?: string;
  readonly state: WorkEditorViewState;
  readonly media?: WorkEditorMedia;
  readonly leaveOpen?: boolean;
  readonly locales?: readonly string[];
  readonly activeLocale?: string;
  readonly onLocaleChange?: (locale: string) => void;
  readonly availableReplacementAssets?: readonly WorkEditorPhoto[];
  readonly onReplaceAsset?: (assetId: string) => void;
  readonly hasPendingPhotoReplacement?: boolean;
  readonly dirty?: boolean;
  readonly onRescanExif?: () => void;
  readonly rescanningExif?: boolean;
  readonly rescanExifMessage?: string | null;
  readonly assetPatchError?: string | null;
  readonly onTitleChange: (title: string) => void;
  readonly titleLocalized?: Readonly<Record<string, string>>;
  readonly onTitleLocalizedChange?: (locale: string, value: string) => void;
  readonly textLocalized?: Localized<string>;
  readonly onBodyChange: (body: string) => void;
  readonly onTextChange?: (textValue: string) => void;
  readonly onCustomFieldsChange?: (fields: readonly CustomFieldItem[]) => void;
  readonly onWithdrawnChange?: (withdrawn: boolean) => void;
  readonly onSaveAssetPatch?:
    ((assetId: string, patch: SaveAssetPatch) => Promise<boolean> | void) | undefined;
  readonly readOnly?: boolean;
  readonly onSave: () => void;
  readonly onLeaveStay?: () => void;
  readonly onLeaveDiscard?: () => void;
  readonly onLeaveSave?: () => void;
}

interface WorkEditorExtraText {
  readonly zoomOpen: string;
  readonly lightboxLabel: string;
  readonly lightboxClose: string;
  readonly replacePhoto: string;
  readonly replaceModalTitle: string;
  readonly replaceEmpty: string;
  readonly refreshExif: string;
  readonly refreshingExif: string;
  readonly dirtyLabel: string;
  readonly savedLabel: string;
  readonly cleanLabel: string;
  readonly leaveTitle: string;
  readonly leaveDesc: string;
  readonly leaveStay: string;
  readonly leaveDiscard: string;
  readonly leaveSave: string;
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
  readonly assetCaptionLabel: string;
  readonly paramsHeading: string;
  readonly noPhotoTitle: string;
  readonly dimensionsLabel: string;
  readonly formatLabel: string;
  readonly stripHeading: string;
  readonly usagesHeading: string;
  readonly toggleInspector: string;
  readonly overLimitOtherLocales: string;
}

const MESSAGES_BY_LOCALE: Readonly<Record<Locale, UiMessages>> = {
  'zh-CN': zhCNMessages,
  'zh-TW': zhTWMessages,
  en: enMessages,
  ja: jaMessages,
};

const EXTRA: Readonly<Record<Locale, WorkEditorExtraText>> = {
  'zh-CN': {
    zoomOpen: '查看大图',
    lightboxLabel: '作品大图预览',
    lightboxClose: '关闭',
    replacePhoto: '替换照片',
    replaceModalTitle: '选择要替换的未展出照片',
    replaceEmpty: '暂无未用于其他单图作品的照片可供替换。',
    refreshExif: '刷新 EXIF',
    refreshingExif: '刷新中…',
    dirtyLabel: '有未保存更改',
    savedLabel: '已保存 {time}',
    cleanLabel: '已同步',
    leaveTitle: '离开前保存修改？',
    leaveDesc: '这件作品还有未保存的文字或照片改动，离开后未保存的内容会丢失。',
    leaveStay: '继续编辑',
    leaveDiscard: '放弃修改并离开',
    leaveSave: '保存并离开',
    exifHeading: '相机参数（只读）',
    exifUnknown: '未记录',
    exifCapturedAt: '拍摄时间',
    exifCamera: '相机',
    exifLens: '镜头',
    exifFocalLength: '焦距',
    exifAperture: '光圈',
    exifShutter: '快门',
    exifIso: 'ISO',
    locationLabel: '拍摄地点文字',
    assetCaptionLabel: '原图备注',
    paramsHeading: '附加参数',
    noPhotoTitle: '当前作品尚未关联可用照片',
    dimensionsLabel: '分辨率',
    formatLabel: '文件格式',
    stripHeading: '相邻作品',
    usagesHeading: '同时属于组照',
    toggleInspector: '折叠右侧编辑栏',
    overLimitOtherLocales: '以下语言的标题超出 {limit} 字上限：{locales}',
  },
  'zh-TW': {
    zoomOpen: '檢視大圖',
    lightboxLabel: '作品大圖預覽',
    lightboxClose: '關閉',
    replacePhoto: '替換照片',
    replaceModalTitle: '選擇要替換的未展出照片',
    replaceEmpty: '暫無未用於其他單圖作品的照片可供替換。',
    refreshExif: '重新整理 EXIF',
    refreshingExif: '重新整理中…',
    dirtyLabel: '有未儲存變更',
    savedLabel: '已儲存 {time}',
    cleanLabel: '已同步',
    leaveTitle: '離開前儲存變更？',
    leaveDesc: '這件作品還有未儲存的文字或照片變更，離開後未儲存的內容將會遺失。',
    leaveStay: '繼續編輯',
    leaveDiscard: '放棄變更並離開',
    leaveSave: '儲存並離開',
    exifHeading: '相機參數（唯讀）',
    exifUnknown: '未記錄',
    exifCapturedAt: '拍攝時間',
    exifCamera: '相機',
    exifLens: '鏡頭',
    exifFocalLength: '焦距',
    exifAperture: '光圈',
    exifShutter: '快門',
    exifIso: 'ISO',
    locationLabel: '拍攝地點文字',
    assetCaptionLabel: '原圖備註',
    paramsHeading: '附加參數',
    noPhotoTitle: '目前作品尚未關聯可用照片',
    dimensionsLabel: '解析度',
    formatLabel: '檔案格式',
    stripHeading: '相鄰作品',
    usagesHeading: '同時屬於組照',
    toggleInspector: '摺疊右側編輯欄',
    overLimitOtherLocales: '以下語言的標題超出 {limit} 字上限：{locales}',
  },
  en: {
    zoomOpen: 'Preview large',
    lightboxLabel: 'Work preview',
    lightboxClose: 'Close',
    replacePhoto: 'Replace photo',
    replaceModalTitle: 'Choose an unexhibited photo',
    replaceEmpty: 'No other unused photos are available to swap.',
    refreshExif: 'Refresh EXIF',
    refreshingExif: 'Refreshing…',
    dirtyLabel: 'Unsaved changes',
    savedLabel: 'Saved at {time}',
    cleanLabel: 'Saved',
    leaveTitle: 'Save changes before leaving?',
    leaveDesc: 'You have unsaved edits on this work. Leaving now will discard them.',
    leaveStay: 'Keep editing',
    leaveDiscard: 'Discard & leave',
    leaveSave: 'Save & leave',
    exifHeading: 'Camera EXIF (read-only)',
    exifUnknown: 'Unknown',
    exifCapturedAt: 'Captured',
    exifCamera: 'Camera',
    exifLens: 'Lens',
    exifFocalLength: 'Focal length',
    exifAperture: 'Aperture',
    exifShutter: 'Shutter',
    exifIso: 'ISO',
    locationLabel: 'Location text',
    assetCaptionLabel: 'Photo note',
    paramsHeading: 'Parameters',
    noPhotoTitle: 'No photo linked to this work yet',
    dimensionsLabel: 'Dimensions',
    formatLabel: 'Format',
    stripHeading: 'Nearby works',
    usagesHeading: 'Also included in series',
    toggleInspector: 'Toggle inspector panel',
    overLimitOtherLocales: 'Title exceeds {limit} characters in: {locales}',
  },
  ja: {
    zoomOpen: '拡大プレビュー',
    lightboxLabel: '作品プレビュー',
    lightboxClose: '閉じる',
    replacePhoto: '写真を差し替え',
    replaceModalTitle: '差し替える未展示写真を選択',
    replaceEmpty: '他の単写真作品で未使用の写真がありません。',
    refreshExif: 'EXIF を更新',
    refreshingExif: '更新中…',
    dirtyLabel: '未保存の変更があります',
    savedLabel: '{time} に保存済み',
    cleanLabel: '保存済み',
    leaveTitle: '移動前に変更を保存しますか？',
    leaveDesc:
      'この作品には未保存のテキストや写真の変更があります。このまま移動すると破棄されます。',
    leaveStay: '編集を続ける',
    leaveDiscard: '破棄して移動',
    leaveSave: '保存して移動',
    exifHeading: 'カメラ情報（読み取り専用）',
    exifUnknown: '未記録',
    exifCapturedAt: '撮影日時',
    exifCamera: 'カメラ',
    exifLens: 'レンズ',
    exifFocalLength: '焦点距離',
    exifAperture: '絞り',
    exifShutter: 'シャッター',
    exifIso: 'ISO',
    locationLabel: '撮影場所（テキスト）',
    assetCaptionLabel: '元画像のメモ',
    paramsHeading: '追加パラメーター',
    noPhotoTitle: 'この作品にはまだ写真が関連付けられていません',
    dimensionsLabel: '解像度',
    formatLabel: 'ファイル形式',
    stripHeading: '前後の作品',
    usagesHeading: '含まれる組写真',
    toggleInspector: '右パネルを切り替え',
    overLimitOtherLocales: '次の言語のタイトルが {limit} 文字の上限を超えています：{locales}',
  },
};

interface WorkEditorCopySubset {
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
    readonly customFieldsSection: string;
    readonly customFieldName: string;
    readonly customFieldValue: string;
    readonly customFieldAdd: string;
    readonly customFieldRemove: string;
    readonly visibilitySection: string;
    readonly cameraDetailsToggle: string;
  };
}

const WORK_COPY_FALLBACK: Readonly<Record<Locale, WorkEditorCopySubset>> = {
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
      customFieldsSection: '展览附注信息',
      customFieldName: '栏位名称（如：媒介、冲扫）',
      customFieldValue: '填写内容',
      customFieldAdd: '添加一条附注',
      customFieldRemove: '删除',
      visibilitySection: '网站公开状态',
      cameraDetailsToggle: '照片拍摄参数与档案信息',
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
      customFieldsSection: '展覽附註資訊',
      customFieldName: '欄位名稱（如：媒材、沖洗掃描）',
      customFieldValue: '填寫內容',
      customFieldAdd: '新增一條附註',
      customFieldRemove: '刪除',
      visibilitySection: '網站公開狀態',
      cameraDetailsToggle: '照片拍攝參數與檔案資訊',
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
      customFieldsSection: 'Exhibition notes',
      customFieldName: 'Label (e.g. Medium)',
      customFieldValue: 'Value',
      customFieldAdd: 'Add note row',
      customFieldRemove: 'Remove',
      visibilitySection: 'Visibility',
      cameraDetailsToggle: 'Camera & file details',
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
      customFieldsSection: '展示メタ項目',
      customFieldName: '項目名（例：技法・現像）',
      customFieldValue: '内容を入力',
      customFieldAdd: '項目を追加',
      customFieldRemove: '削除',
      visibilitySection: 'サイト公開ステータス',
      cameraDetailsToggle: '撮影パラメーターとファイル情報',
    },
  },
};

const MIME_FORMAT_LABELS: Readonly<Record<string, string>> = {
  'image/jpeg': 'JPEG',
  'image/jpg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
  'image/avif': 'AVIF',
  'image/tiff': 'TIFF',
  'image/heic': 'HEIC',
  'image/heif': 'HEIF',
  'image/x-adobe-dng': 'DNG (RAW)',
  'image/x-canon-cr2': 'Canon CR2',
  'image/x-canon-cr3': 'Canon CR3',
  'image/x-nikon-nef': 'Nikon NEF',
  'image/x-sony-arw': 'Sony ARW',
  'image/x-fuji-raf': 'Fujifilm RAF',
  'image/x-olympus-orf': 'Olympus ORF',
  'image/x-panasonic-rw2': 'Panasonic RW2',
  'video/mp4': 'MP4',
  'video/quicktime': 'MOV',
  'video/webm': 'WebM',
};

function formatMimeLabel(mime: string): string {
  const normalized = mime.trim().toLowerCase();
  return MIME_FORMAT_LABELS[normalized] ?? mime;
}

/** 供单图与组照详情共用的档案明细行（分辨率、友好格式名、路径）。 */
export function AssetFileMetaRows(props: {
  readonly lang: StudioLang;
  readonly mime?: string | undefined;
  readonly path?: string | undefined;
  readonly sha256?: string | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly showDimensions?: boolean | undefined;
}): ReactElement {
  const extra = pickText(EXTRA, props.lang);
  const weMsg = pickText(workEditorMessages, props.lang);
  const showDims = props.showDimensions ?? false;
  const dimsText = formatDimensions(props.width, props.height) || '—';

  return (
    <>
      {showDims ? (
        <>
          <dt>{extra.dimensionsLabel}</dt>
          <dd>{dimsText}</dd>
        </>
      ) : null}
      <dt>{extra.formatLabel}</dt>
      <dd>
        {props.mime !== undefined && props.mime.length > 0 ? formatMimeLabel(props.mime) : '—'}
      </dd>
      <dt>{weMsg.metaPath}</dt>
      <dd>{props.path !== undefined && props.path.length > 0 ? props.path : '—'}</dd>
    </>
  );
}

function fieldsEqual(a: readonly CustomFieldItem[], b: readonly CustomFieldItem[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every(
    (item, idx) =>
      item.key === b[idx]?.key && item.label === b[idx]?.label && item.value === b[idx]?.value,
  );
}

export function WorkEditorView(props: WorkEditorViewProps): ReactElement {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const activeUiLang = useUiLanguage();
  const lang = props.lang ?? activeUiLang;
  const copy: WorkEditorCopySubset =
    lang === activeUiLang ? u3Copy(lang) : pickText(WORK_COPY_FALLBACK, lang);
  const msg: UiMessages = pickText(MESSAGES_BY_LOCALE, lang);
  const extra = pickText(EXTRA, lang);
  const weMsg = pickText(workEditorMessages, lang);
  const readOnly = props.readOnly ?? false;
  const sourceLocale = props.sourceLocale ?? 'zh-CN';
  const activeLocale = props.activeLocale ?? sourceLocale;
  const locales =
    props.locales !== undefined && props.locales.length > 0 ? props.locales : [sourceLocale];

  const isDirty =
    props.state.status === 'ready' &&
    ((props.dirty ?? false) ||
      props.state.title !== props.state.savedTitle ||
      props.state.body !== props.state.savedBody ||
      (props.state.textValue ?? '') !== (props.state.savedTextValue ?? '') ||
      (props.state.withdrawn ?? false) !== (props.state.savedWithdrawn ?? false) ||
      !fieldsEqual(props.state.customFields ?? [], props.state.savedCustomFields ?? []) ||
      (props.hasPendingPhotoReplacement ?? false));

  const isEditingSource = activeLocale === sourceLocale;
  const activeTitleValue =
    props.state.status !== 'ready'
      ? ''
      : isEditingSource
        ? props.state.title
        : (props.titleLocalized?.[activeLocale] ?? '');
  const titleLength = countGraphemes(activeTitleValue);
  const activeTitleOverLimit = titleLength > TITLE_LIMIT;
  const overLimitLocales: string[] = [];
  if (props.state.status === 'ready') {
    const candidateLocales = new Set<string>([
      sourceLocale,
      ...locales,
      ...Object.keys(props.titleLocalized ?? {}),
    ]);
    for (const loc of candidateLocales) {
      const val = loc === sourceLocale ? props.state.title : (props.titleLocalized?.[loc] ?? '');
      if (val.trim().length > 0 && countGraphemes(val) > TITLE_LIMIT) {
        overLimitLocales.push(loc);
      }
    }
  }
  const overLimit = activeTitleOverLimit || overLimitLocales.length > 0;
  const saving = props.state.status === 'ready' ? props.state.saving : false;
  const canSave = props.state.status === 'ready' && !readOnly && isDirty && !overLimit && !saving;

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

  const photo = props.media?.photo ?? null;
  const strip = props.media?.strip ?? [];
  const usages = props.media?.usages ?? [];

  const statusText =
    props.state.status !== 'ready' || readOnly
      ? ''
      : props.state.saving
        ? copy.common.saving
        : props.state.outcome?.kind === 'failed'
          ? (props.state.outcome.detail ?? weMsg.errorKinds[props.state.outcome.errorKind])
          : isDirty
            ? extra.dirtyLabel
            : props.state.savedAt !== undefined
              ? interpolate(extra.savedLabel, { time: props.state.savedAt })
              : extra.cleanLabel;

  const statusTone =
    props.state.status !== 'ready'
      ? 'idle'
      : props.state.saving
        ? 'saving'
        : props.state.outcome?.kind === 'failed'
          ? 'error'
          : isDirty
            ? 'dirty'
            : props.state.savedAt !== undefined
              ? 'ok'
              : 'idle';

  return (
    <div className="ed-shell" data-psb="work-editor">
      <div className="ed-sub-toolbar sub-toolbar" data-psb="work-editor-toolbar">
        <div className="tb-cluster">
          <a className="btn btn-sm ed-back-link" data-psb="work-back" href={routeToHash('media')}>
            <ArrowLeftIcon size={14} />
            <span>{copy.editors.backToMedia}</span>
          </a>
          <h1 className="ed-tb-title">
            <span>
              {props.state.status === 'ready'
                ? props.state.title.trim() || copy.common.untitledWork
                : weMsg.loading}
            </span>
          </h1>
          <span className="ed-kind-badge">{msg.works.kindSingle}</span>
        </div>

        <div className="tb-cluster">
          {statusText.length > 0 ? (
            <span
              aria-busy={saving ? 'true' : undefined}
              className="ed-status-text"
              data-psb="work-save-status"
              data-tone={statusTone}
              role="status"
            >
              {statusText}
            </span>
          ) : null}
          <button
            aria-busy={saving ? 'true' : undefined}
            className="btn btn-primary btn-sm"
            data-psb="work-save"
            disabled={!canSave}
            onClick={props.onSave}
            type="button"
          >
            <CheckIcon size={14} />
            <span>{saving ? copy.common.saving : copy.common.save}</span>
          </button>
          {props.state.status === 'ready' ? (
            <Tooltip content={extra.toggleInspector}>
              <button
                aria-label={extra.toggleInspector}
                aria-pressed={inspectorCollapsed}
                className="pane-fold-btn"
                data-psb="work-fold-inspector"
                onClick={() => setInspectorCollapsed((prev) => !prev)}
                type="button"
              >
                <PanelRightIcon size={16} />
              </button>
            </Tooltip>
          ) : null}
        </div>
      </div>

      {readOnly ? (
        <div
          className="ed-alert-bar"
          data-psb="work-readonly-banner"
          data-tone="readonly"
          role="status"
        >
          <span>{copy.common.readonlyBanner}</span>
        </div>
      ) : null}

      {props.state.status === 'ready' && props.state.outcome?.kind === 'failed' ? (
        <div className="ed-alert-bar" data-psb="work-save-error" role="alert">
          <span>
            {`${weMsg.saveFailed}${msg.app.colon}${props.state.outcome.detail ?? weMsg.errorKinds[props.state.outcome.errorKind]}`}
            {props.state.outcome.path !== undefined ? ` (${props.state.outcome.path})` : ''}
          </span>
        </div>
      ) : null}

      {props.assetPatchError !== undefined && props.assetPatchError !== null ? (
        <div className="ed-alert-bar" data-psb="work-asset-error" role="alert">
          <span>{props.assetPatchError}</span>
        </div>
      ) : null}

      {props.rescanExifMessage !== undefined && props.rescanExifMessage !== null ? (
        <div className="ed-alert-bar" data-tone="info" role="status">
          <span>{props.rescanExifMessage}</span>
        </div>
      ) : null}

      {props.state.status === 'loading' ? (
        <div className="ed-state-box" data-psb="work-loading">
          <p className="media-empty-title">{weMsg.loading}</p>
        </div>
      ) : props.state.status === 'loadFailed' ? (
        <div className="ed-state-box" data-psb="work-load-failed" role="alert">
          <p className="media-empty-title">{weMsg.loadFailed}</p>
          <p className="media-empty-desc">
            {weMsg.errorKinds[props.state.errorKind]}
            {props.state.path !== undefined ? ` (${props.state.path})` : ''}
          </p>
          <a className="btn btn-sm" href={routeToHash('media')}>
            {copy.editors.backToMedia}
          </a>
        </div>
      ) : (
        <ReadyWorkBody
          activeLocale={activeLocale}
          availableReplacementAssets={props.availableReplacementAssets ?? []}
          copy={copy}
          extra={extra}
          inspectorCollapsed={inspectorCollapsed}
          lang={lang}
          locales={locales}
          onBodyChange={props.onBodyChange}
          onCustomFieldsChange={props.onCustomFieldsChange}
          onLocaleChange={props.onLocaleChange}
          onOpenLightbox={() => setLightboxOpen(true)}
          onOpenReplace={() => setReplaceOpen(true)}
          onRescanExif={props.onRescanExif}
          onSaveAssetPatch={props.onSaveAssetPatch}
          onTextChange={props.onTextChange}
          onTitleChange={props.onTitleChange}
          onTitleLocalizedChange={props.onTitleLocalizedChange}
          onWithdrawnChange={props.onWithdrawnChange}
          activeTitleOverLimit={activeTitleOverLimit}
          overLimit={overLimit}
          overLimitLocales={overLimitLocales}
          photo={photo}
          readOnly={readOnly}
          rescanningExif={props.rescanningExif ?? false}
          sourceLocale={sourceLocale}
          state={props.state}
          strip={strip}
          textLocalized={props.textLocalized}
          titleLength={titleLength}
          titleLocalized={props.titleLocalized}
          usages={usages}
        />
      )}

      {lightboxOpen && photo !== null && typeof document !== 'undefined'
        ? createPortal(
            <WorkNativeLightbox
              closeLabel={extra.lightboxClose}
              label={extra.lightboxLabel}
              onClose={() => setLightboxOpen(false)}
              photo={photo}
              title={
                props.state.status === 'ready'
                  ? props.state.title.trim() || fileNameOf(photo.path)
                  : fileNameOf(photo.path)
              }
            />,
            document.body,
          )
        : null}

      {replaceOpen && props.onReplaceAsset !== undefined && typeof document !== 'undefined'
        ? createPortal(
            <ReplaceAssetModal
              assets={props.availableReplacementAssets ?? []}
              cancelLabel={copy.common.cancel}
              closeLabel={copy.common.close}
              currentAssetId={photo?.assetId ?? null}
              extra={extra}
              onClose={() => setReplaceOpen(false)}
              onPick={(assetId) => {
                props.onReplaceAsset?.(assetId);
                setReplaceOpen(false);
              }}
              readOnly={readOnly}
            />,
            document.body,
          )
        : null}

      {(props.leaveOpen ?? false) && typeof document !== 'undefined'
        ? createPortal(
            <LeaveGuardDialog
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

function ReadyWorkBody(props: {
  readonly state: Extract<WorkEditorViewState, { status: 'ready' }>;
  readonly photo: WorkEditorPhoto | null;
  readonly strip: readonly WorkEditorStripItem[];
  readonly usages: readonly WorkEditorUsageRef[];
  readonly copy: WorkEditorCopySubset;
  readonly extra: WorkEditorExtraText;
  readonly inspectorCollapsed: boolean;
  readonly lang: StudioLang;
  readonly sourceLocale: string;
  readonly activeLocale: string;
  readonly locales: readonly string[];
  readonly readOnly: boolean;
  readonly titleLength: number;
  readonly activeTitleOverLimit: boolean;
  readonly overLimit: boolean;
  readonly overLimitLocales: readonly string[];
  readonly availableReplacementAssets: readonly WorkEditorPhoto[];
  readonly rescanningExif: boolean;
  readonly onTitleChange: (val: string) => void;
  readonly titleLocalized?: Readonly<Record<string, string>> | undefined;
  readonly onTitleLocalizedChange?: ((locale: string, value: string) => void) | undefined;
  readonly textLocalized?: Localized<string> | undefined;
  readonly onBodyChange: (val: string) => void;
  readonly onTextChange?: ((val: string) => void) | undefined;
  readonly onCustomFieldsChange?: ((fields: readonly CustomFieldItem[]) => void) | undefined;
  readonly onWithdrawnChange?: ((val: boolean) => void) | undefined;
  readonly onLocaleChange?: ((locale: string) => void) | undefined;
  readonly onOpenLightbox: () => void;
  readonly onOpenReplace: () => void;
  readonly onRescanExif?: (() => void) | undefined;
  readonly onSaveAssetPatch?:
    ((assetId: string, patch: SaveAssetPatch) => Promise<boolean> | void) | undefined;
}): ReactElement {
  const { photo, state, copy, extra } = props;
  const weMsg = pickText(workEditorMessages, props.lang);
  const isVideoHero = photo?.mime.startsWith('video/') ?? false;
  const heroUrl = useSafeAssetImageUrl(photo === null || isVideoHero ? null : photo.assetId, 960);
  const [heroFailedUrl, setHeroFailedUrl] = useState<string | null>(null);
  const formDisabled = props.readOnly || state.saving;
  const localeTabsRef = useRef<HTMLDivElement>(null);
  useTablistKeyboard(localeTabsRef, { disabled: props.locales.length <= 1 });
  const localeFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: localeTabsRef,
    layoutKey: `${props.lang}:${props.locales.join(',')}`,
    disabled: props.locales.length <= 1,
  });
  const customFields = state.customFields ?? [];
  const exifRows = buildExifRows(photo?.exif, extra.exifUnknown);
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
    patch: Partial<Pick<CustomFieldItem, 'label' | 'value'>>,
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
    <div className="ed-wrap" data-inspector-collapsed={String(props.inspectorCollapsed)}>
      <div className="ed-stage">
        <div className="ed-hero-box">
          {photo === null ? (
            <p className="media-empty-desc">{extra.noPhotoTitle}</p>
          ) : heroUrl === null || heroFailedUrl === heroUrl ? (
            <span className="media-card-placeholder">
              <PhotoIcon size={36} weight="duotone" />
            </span>
          ) : (
            <button
              aria-label={extra.zoomOpen}
              className="ed-hero-btn"
              data-psb="work-hero-zoom"
              onClick={props.onOpenLightbox}
              type="button"
            >
              <img
                alt={state.title || fileNameOf(photo.path)}
                onError={() => setHeroFailedUrl(heroUrl)}
                src={heroUrl}
                style={
                  photo.focalPoint === undefined
                    ? undefined
                    : { objectPosition: focalPointToObjectPosition(photo.focalPoint) }
                }
              />
            </button>
          )}
        </div>

        <div className="ed-hero-actions">
          <div className="tb-cluster">
            {photo !== null ? (
              <button
                className="btn btn-sm"
                data-psb="work-open-lightbox"
                onClick={props.onOpenLightbox}
                type="button"
              >
                <ZoomInIcon size={14} />
                <span>{extra.zoomOpen}</span>
              </button>
            ) : null}
            {props.availableReplacementAssets.length > 0 ? (
              <button
                className="btn btn-sm"
                data-psb="work-replace-photo"
                disabled={formDisabled}
                onClick={props.onOpenReplace}
                type="button"
              >
                <SwapIcon size={14} />
                <span>{extra.replacePhoto}</span>
              </button>
            ) : null}
            {props.onRescanExif !== undefined ? (
              <button
                className="btn btn-sm"
                data-psb="work-rescan-exif"
                disabled={props.readOnly || props.rescanningExif}
                onClick={props.onRescanExif}
                type="button"
              >
                <ApertureIcon size={14} />
                <span>{props.rescanningExif ? extra.refreshingExif : extra.refreshExif}</span>
              </button>
            ) : null}
          </div>
          {photo !== null &&
          !photo.mime.startsWith('video/') &&
          props.onSaveAssetPatch !== undefined ? (
            <PhotoRotationBar
              disabled={props.readOnly}
              focalPoint={photo.focalPoint}
              lang={props.lang}
              onApplyPatch={(patch) => {
                void props.onSaveAssetPatch?.(photo.assetId, patch);
              }}
              rotation={photo.rotation}
              testPrefix="work"
            />
          ) : null}
        </div>

        {photo !== null &&
        !photo.mime.startsWith('video/') &&
        props.onSaveAssetPatch !== undefined ? (
          <div className="ed-section" data-psb="work-focal-section">
            <FocalPointEditor
              alt={state.title || fileNameOf(photo.path)}
              assetId={photo.assetId}
              disabled={props.readOnly}
              focalPoint={photo.focalPoint}
              height={photo.height}
              lang={props.lang}
              onCommitFocalPoint={(focalPoint) =>
                props.onSaveAssetPatch?.(photo.assetId, { focalPoint })
              }
              size="large"
              testPrefix="work"
              width={photo.width}
            />
          </div>
        ) : null}

        {props.strip.length > 1 ? (
          <div className="ed-section">
            <h2 className="ed-section-title">{extra.stripHeading}</h2>
            <ul className="ed-strip-list">
              {props.strip.map((item) => (
                <li key={item.workId}>
                  <a
                    className="ed-strip-btn"
                    data-active={item.current ? 'true' : 'false'}
                    href={workEditorHash(item.workId)}
                    title={item.title || copy.common.untitledWork}
                  >
                    <StripThumb
                      assetId={item.assetId}
                      focalPoint={item.focalPoint}
                      mime={item.mime}
                      title={item.title}
                    />
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {props.usages.length > 0 ? (
          <div className="ed-section">
            <h2 className="ed-section-title">{extra.usagesHeading}</h2>
            <ul className="media-usage-list">
              {props.usages.map((usage) => (
                <li key={usage.workId}>
                  <a className="media-usage-link" href={workEditorHash(usage.workId)}>
                    <span>{usage.title || copy.common.untitledWork}</span>
                    <ChevronRightIcon size={14} />
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      <aside className="ed-inspector">
        {props.locales.length > 1 && props.onLocaleChange !== undefined ? (
          <div className="psb-locale-bar" data-psb="work-locale-bar">
            <div
              className={`psb-locale-pills ${localeFade.className}`}
              ref={localeTabsRef}
              role="tablist"
            >
              {props.locales.map((loc) => {
                const isSource = loc === props.sourceLocale;
                const filledTitle = isSource
                  ? state.title.trim().length > 0
                  : (props.titleLocalized?.[loc] ?? '').trim().length > 0;
                const filledCaption = (props.textLocalized?.[loc] ?? '').trim().length > 0;
                const filled = filledTitle || filledCaption;
                const isTabOver = props.overLimitLocales.includes(loc);
                return (
                  <button
                    aria-selected={props.activeLocale === loc}
                    className={`psb-locale-pill${props.activeLocale === loc ? ' is-active' : ''}${isTabOver ? ' is-over-limit' : ''}`}
                    data-over-limit={isTabOver ? 'true' : undefined}
                    data-psb={`work-locale-tab-${loc}`}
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
            <span className="psb-locale-progress num" data-psb="work-locale-progress">
              {`${
                props.locales.filter((loc) =>
                  loc === props.sourceLocale
                    ? state.title.trim().length > 0
                    : (props.titleLocalized?.[loc] ?? '').trim().length > 0,
                ).length
              }/${props.locales.length}`}
            </span>
          </div>
        ) : null}

        <div className="ed-section">
          <label className="ed-field">
            <span className="ed-field-label">
              <span>{weMsg.titleLabel}</span>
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
              data-psb="work-title-input"
              disabled={formDisabled}
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                if (props.activeLocale === props.sourceLocale) {
                  props.onTitleChange(event.target.value);
                } else {
                  props.onTitleLocalizedChange?.(props.activeLocale, event.target.value);
                }
              }}
              placeholder={props.activeLocale !== props.sourceLocale ? state.title : undefined}
              value={
                props.activeLocale === props.sourceLocale
                  ? state.title
                  : (props.titleLocalized?.[props.activeLocale] ?? '')
              }
            />
          </label>
          {props.overLimit ? (
            <p className="ed-status-text" data-tone="error" role="alert">
              {props.activeTitleOverLimit
                ? interpolate(weMsg.titleLimit, { limit: TITLE_LIMIT })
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
                checked={!(state.withdrawn ?? false)}
                dataPsb="work-visible-switch"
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
              <span className="psb-locale-progress num" data-psb="work-caption-locale-progress">
                {`${
                  props.locales.filter(
                    (loc) => (props.textLocalized?.[loc] ?? '').trim().length > 0,
                  ).length
                }/${props.locales.length}`}
              </span>
            ) : null}
          </div>

          {props.onTextChange !== undefined ? (
            <label className="ed-field">
              <span className="ed-field-label">{copy.editors.captionLabel}</span>
              <textarea
                className="field-input"
                data-psb="work-caption-input"
                disabled={formDisabled}
                onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
                  props.onTextChange?.(event.target.value)
                }
                placeholder={copy.editors.captionPlaceholder}
                rows={3}
                value={state.textValue ?? ''}
              />
            </label>
          ) : null}

          <label className="ed-field">
            <span className="ed-field-label">{copy.editors.detailStoryLabel}</span>
            <textarea
              className="field-input"
              data-psb="work-body-input"
              disabled={formDisabled}
              onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
                props.onBodyChange(event.target.value)
              }
              placeholder={copy.editors.detailStoryPlaceholder}
              rows={6}
              value={state.body}
            />
          </label>
        </div>

        {props.onCustomFieldsChange !== undefined ? (
          <div className="ed-section">
            <div className="ed-field-label">
              <h2 className="ed-section-title">{copy.editors.customFieldsSection}</h2>
              <button
                className="btn btn-sm"
                data-psb="work-add-custom-field"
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

        {photo !== null ? (
          <div className="ed-section">
            <h2 className="ed-section-title">{extra.exifHeading}</h2>
            <dl className="ed-exif-kv">
              {exifRows.map((row) => (
                <div key={row.key} style={{ display: 'contents' }}>
                  <dt>{exifLabels[row.key]}</dt>
                  <dd>{row.value}</dd>
                </div>
              ))}
              {pickLocalizedText(photo.locationName, props.activeLocale, props.sourceLocale)
                .length > 0 ? (
                <>
                  <dt>{extra.locationLabel}</dt>
                  <dd>
                    {pickLocalizedText(photo.locationName, props.activeLocale, props.sourceLocale)}
                  </dd>
                </>
              ) : null}
              {pickLocalizedText(photo.assetText, props.activeLocale, props.sourceLocale).length >
              0 ? (
                <>
                  <dt>{extra.assetCaptionLabel}</dt>
                  <dd>
                    {pickLocalizedText(photo.assetText, props.activeLocale, props.sourceLocale)}
                  </dd>
                </>
              ) : null}
            </dl>

            {photo.params !== undefined &&
            dedupeExifExtraParams(photo.params, exifRows, extra.exifUnknown).length > 0 ? (
              <>
                <span className="ed-section-title">{extra.paramsHeading}</span>
                <dl className="ed-exif-kv">
                  {dedupeExifExtraParams(photo.params, exifRows, extra.exifUnknown).map((item) => (
                    <div key={`${item.source}:${item.key}`} style={{ display: 'contents' }}>
                      <dt>{item.label}</dt>
                      <dd>{item.value}</dd>
                    </div>
                  ))}
                </dl>
              </>
            ) : null}

            <details className="ed-details" data-psb="work-file-info">
              <summary>
                <ChevronRightIcon aria-hidden="true" className="psb-details-chevron" size={14} />
                <span>{copy.editors.cameraDetailsToggle}</span>
              </summary>
              <dl className="ed-exif-kv" style={{ marginTop: 8 }}>
                <AssetFileMetaRows
                  height={photo.height}
                  lang={props.lang}
                  mime={photo.mime}
                  path={photo.path}
                  sha256={photo.sha256}
                  showDimensions
                  width={photo.width}
                />
              </dl>
            </details>
          </div>
        ) : null}
      </aside>
    </div>
  );
}

function StripThumb(props: {
  readonly assetId: string | null;
  readonly title: string;
  readonly mime?: string | undefined;
  readonly focalPoint?: AssetFocalPointView | undefined;
}): ReactElement {
  const isVideo = props.mime?.startsWith('video/') ?? false;
  const url = useSafeAssetImageUrl(isVideo ? null : props.assetId, 480);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (url === null || failedUrl === url) {
    return (
      <span className="media-card-placeholder">
        <PhotoIcon size={16} />
      </span>
    );
  }
  return (
    <img
      alt={props.title}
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

function WorkNativeLightbox(props: {
  readonly photo: WorkEditorPhoto;
  readonly title: string;
  readonly label: string;
  readonly closeLabel: string;
  readonly onClose: () => void;
}): ReactElement {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownInsideRef = useRef(false);
  const url = useSafeAssetImageUrl(props.photo.assetId, 1440);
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
    if (el !== null && typeof document !== 'undefined' && !el.contains(document.activeElement)) {
      el.focus();
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') {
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
  }, []);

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
      aria-label={props.label}
      className="lightbox-dialog"
      data-psb="work-lightbox"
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
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          props.onClose();
        }
      }}
      ref={dialogRef}
      tabIndex={-1}
    >
      <div className="lb-bar">
        <span className="num lb-info">{props.title}</span>
        <button
          aria-label={props.closeLabel}
          className="lb-close-btn"
          onClick={props.onClose}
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
        {url !== null ? (
          <img alt={props.title} draggable={false} src={url} />
        ) : (
          <PhotoIcon size={36} weight="duotone" />
        )}
      </div>
    </dialog>
  );
}

function ReplaceAssetModal(props: {
  readonly assets: readonly WorkEditorPhoto[];
  readonly currentAssetId: string | null;
  readonly closeLabel: string;
  readonly cancelLabel: string;
  readonly extra: WorkEditorExtraText;
  readonly readOnly?: boolean;
  readonly onClose: () => void;
  readonly onPick: (assetId: string) => void;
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
      aria-label={props.extra.replaceModalTitle}
      className="modal-dialog"
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      ref={dialogRef}
    >
      <div className="col-modal-head">
        <h3>{props.extra.replaceModalTitle}</h3>
        <button
          aria-label={props.closeLabel}
          className="icon-btn icon-btn-sm"
          onClick={props.onClose}
          type="button"
        >
          <CloseIcon size={16} />
        </button>
      </div>
      <div className="media-modal-body">
        {props.assets.length === 0 ? (
          <p className="media-empty-desc">{props.extra.replaceEmpty}</p>
        ) : (
          <ul className="media-picker-list">
            {props.assets.map((asset) => (
              <li key={asset.assetId}>
                <button
                  className="media-picker-tile"
                  data-picked={props.currentAssetId === asset.assetId ? 'true' : 'false'}
                  disabled={props.readOnly === true}
                  onClick={() => props.onPick(asset.assetId)}
                  title={fileNameOf(asset.path)}
                  type="button"
                >
                  <StripThumb
                    assetId={asset.assetId}
                    focalPoint={asset.focalPoint}
                    mime={asset.mime}
                    title={fileNameOf(asset.path)}
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="media-modal-foot">
        <button className="btn btn-sm" onClick={props.onClose} type="button">
          {props.cancelLabel}
        </button>
      </div>
    </dialog>
  );
}

function LeaveGuardDialog(props: {
  readonly extra: WorkEditorExtraText;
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
      data-psb="work-leave-dialog"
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
