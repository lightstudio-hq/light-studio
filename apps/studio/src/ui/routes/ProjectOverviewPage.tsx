/**
 * 项目概览（1:1 对齐原型 `#view-overview`）：
 * - 左栏 `.overview-left`：纯无衬线站点标题 + 头部快捷动作 + 4 格可点击计数条 + 4 列无文字接触印样（点击进全屏看片灯箱）；
 * - 右栏 `.overview-right`：贴边全高可折叠面板，展示真实「最近改动」提交历史（清洗哈希 / CLI 命令 / ULID 与内部路径）。
 *
 * 严格保持对状态投影只读，SSR 渲染安全，且兼容 `exactOptionalPropertyTypes: true`。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactElement } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  ESCAPE_LAYER_PRIORITY,
  ImportIcon,
  PanelRightIcon,
  PhotoIcon,
  PlayIcon,
  formatDateTime,
  formatDimensions,
  useEscapeLayer,
} from '@psb/ui-kit';

import { pickText, useUiLanguage, type Locale } from '../app/messages.js';
import type {
  AssetSummaryView,
  CountsPayload,
  PageSummaryView,
  ProjectView,
  TimelineCommitView,
  WorkSummaryView,
} from '../data/types.js';
import {
  usePreloadAssetImages,
  useRetainedAssetImageUrl,
  useSafeAssetImageUrl,
} from '../features/library/use-safe-image.js';
import { isTextInputTarget } from '../features/media/culling-model.js';
import { useRestoreOpenerFocus } from '../hooks/use-dialog-focus.js';
import { formatCommitSummary } from './project-overview-model.js';

/** 「最近提交」块的三态（StudioApp 拉取后传入；undefined = 界面还没开始拉）。 */
export type TimelineBlock =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'ready'; commits: readonly TimelineCommitView[] }>
  | Readonly<{ status: 'error' }>;

export interface ProjectOverviewPageProps {
  readonly project: ProjectView;
  readonly counts: CountsPayload;
  readonly appVersion?: string;
  /** `| undefined` 是给 exactOptionalPropertyTypes 的：调用方原样转发自己的可空态。 */
  readonly timeline?: TimelineBlock | undefined;
  readonly assets?: readonly AssetSummaryView[];
  readonly works?: readonly WorkSummaryView[];
  readonly pages?: readonly PageSummaryView[];
}

const RECENT_LIMIT = 12;

interface OverviewCopy {
  readonly siteFallbackName: string;
  readonly readonlyBanner: string;
  readonly importPhotos: string;
  readonly editPages: string;
  readonly toggleRightCollapse: string;
  readonly toggleRightExpand: string;
  readonly statPages: string;
  readonly statWorks: string;
  readonly statCollections: string;
  readonly statPhotos: string;
  readonly recentHeading: string;
  readonly recentViewAll: string;
  readonly recentViewAllAria: string;
  readonly emptyTitle: string;
  readonly emptyAction: string;
  readonly untitledPhoto: string;
  readonly previewPhotoPrefix: string;
  readonly changelogHeading: string;
  readonly changelogLoading: string;
  readonly changelogFailed: string;
  readonly changelogEmpty: string;
  readonly unknownCommitSummary: string;
  readonly lightboxAria: string;
  readonly lightboxCloseAria: string;
  readonly lightboxCloseTitle: string;
  readonly lightboxPrev: string;
  readonly lightboxNext: string;
  readonly lightboxVideoUnsupported: string;
  readonly lightboxNoPreview: string;
}

const OVERVIEW_COPY_BY_LANG: Readonly<Record<Locale, OverviewCopy>> = {
  'zh-CN': {
    siteFallbackName: '摄影站点',
    readonlyBanner:
      '当前处于只读保护模式（可能有其它窗口或检查工具正在读取本项目），保存与改动已暂停。',
    importPhotos: '导入照片',
    editPages: '编辑页面',
    toggleRightCollapse: '折叠最近改动',
    toggleRightExpand: '展开最近改动',
    statPages: '页面',
    statWorks: '作品',
    statCollections: '合集',
    statPhotos: '照片',
    recentHeading: '最近照片',
    recentViewAll: '查看全部',
    recentViewAllAria: '查看全部照片',
    emptyTitle: '还没有照片',
    emptyAction: '去导入照片',
    untitledPhoto: '未命名照片',
    previewPhotoPrefix: '预览 ',
    changelogHeading: '最近改动',
    changelogLoading: '正在读取最近改动…',
    changelogFailed: '暂时无法读取最近改动',
    changelogEmpty: '还没有改动记录，保存或导入照片后会出现在这里',
    unknownCommitSummary: '更新了项目内容',
    lightboxAria: '大图预览',
    lightboxCloseAria: '关闭大图预览',
    lightboxCloseTitle: '关闭 (Esc)',
    lightboxPrev: '上一张',
    lightboxNext: '下一张',
    lightboxVideoUnsupported: '视频文件暂不支持在此放大预览',
    lightboxNoPreview: '正在加载大图或暂无可用预览…',
  },
  'zh-TW': {
    siteFallbackName: '攝影網站',
    readonlyBanner:
      '目前處於唯讀保護模式（可能有其他視窗或檢查工具正在讀取本專案），儲存與改動已暫停。',
    importPhotos: '匯入照片',
    editPages: '編輯頁面',
    toggleRightCollapse: '摺疊最近改動',
    toggleRightExpand: '展開最近改動',
    statPages: '頁面',
    statWorks: '作品',
    statCollections: '合集',
    statPhotos: '照片',
    recentHeading: '最近照片',
    recentViewAll: '檢視全部',
    recentViewAllAria: '檢視全部照片',
    emptyTitle: '還沒有照片',
    emptyAction: '去匯入照片',
    untitledPhoto: '未命名照片',
    previewPhotoPrefix: '預覽 ',
    changelogHeading: '最近改動',
    changelogLoading: '正在讀取最近改動…',
    changelogFailed: '暫時無法讀取最近改動',
    changelogEmpty: '還沒有改動紀錄，儲存或匯入照片後會出現在這裡',
    unknownCommitSummary: '更新了專案內容',
    lightboxAria: '大圖預覽',
    lightboxCloseAria: '關閉大圖預覽',
    lightboxCloseTitle: '關閉 (Esc)',
    lightboxPrev: '上一張',
    lightboxNext: '下一張',
    lightboxVideoUnsupported: '影片檔案暫不支援在此放大預覽',
    lightboxNoPreview: '正在載入大圖或暫無可用預覽…',
  },
  en: {
    siteFallbackName: 'Photography Site',
    readonlyBanner:
      'Read-only protection active (another window or checker may be reading this project). Editing is paused.',
    importPhotos: 'Import photos',
    editPages: 'Edit pages',
    toggleRightCollapse: 'Collapse recent changes',
    toggleRightExpand: 'Expand recent changes',
    statPages: 'Pages',
    statWorks: 'Works',
    statCollections: 'Collections',
    statPhotos: 'Photos',
    recentHeading: 'Recent photos',
    recentViewAll: 'View all',
    recentViewAllAria: 'View all photos',
    emptyTitle: 'No photos yet',
    emptyAction: 'Import photos',
    untitledPhoto: 'Untitled photo',
    previewPhotoPrefix: 'Preview ',
    changelogHeading: 'Recent changes',
    changelogLoading: 'Loading recent changes…',
    changelogFailed: 'Unable to read recent changes',
    changelogEmpty: 'No change records yet — saves and imports appear here',
    unknownCommitSummary: 'Updated project content',
    lightboxAria: 'Photo preview',
    lightboxCloseAria: 'Close preview',
    lightboxCloseTitle: 'Close (Esc)',
    lightboxPrev: 'Previous',
    lightboxNext: 'Next',
    lightboxVideoUnsupported: 'Video preview is not supported in lightbox yet',
    lightboxNoPreview: 'Loading full image or preview unavailable…',
  },
  ja: {
    siteFallbackName: '写真サイト',
    readonlyBanner:
      '別のウィンドウまたはツールがこのプロジェクトを参照中のため読み取り専用になっています。保存と編集は一時停止中です。',
    importPhotos: '写真をインポート',
    editPages: 'ページを編集',
    toggleRightCollapse: '最近の変更を折りたたむ',
    toggleRightExpand: '最近の変更を展開',
    statPages: 'ページ',
    statWorks: '作品',
    statCollections: 'コレクション',
    statPhotos: '写真',
    recentHeading: '最近の写真',
    recentViewAll: 'すべて表示',
    recentViewAllAria: 'すべての写真を表示',
    emptyTitle: '写真がまだありません',
    emptyAction: '写真をインポート',
    untitledPhoto: '無題の写真',
    previewPhotoPrefix: 'プレビュー ',
    changelogHeading: '最近の変更',
    changelogLoading: '変更履歴を読み込み中…',
    changelogFailed: '変更履歴を読み込めませんでした',
    changelogEmpty: '変更履歴はまだありません（保存やインポート後に表示）',
    unknownCommitSummary: 'プロジェクト内容を更新しました',
    lightboxAria: '拡大プレビュー',
    lightboxCloseAria: 'プレビューを閉じる',
    lightboxCloseTitle: '閉じる (Esc)',
    lightboxPrev: '前の写真',
    lightboxNext: '次の写真',
    lightboxVideoUnsupported: '動画ファイルのライトボックス拡大表示には未対応です',
    lightboxNoPreview: 'フル解像度画像を読み込み中、またはプレビュー未準備…',
  },
};

function getOverviewCopy(lang?: Locale): OverviewCopy {
  return pickText(OVERVIEW_COPY_BY_LANG, lang);
}

function photoTitle(asset: AssetSummaryView, untitledLabel: string): string {
  const trimmed = asset.title.trim();
  return trimmed.length > 0 ? trimmed : untitledLabel;
}

export function ProjectOverviewPage(props: ProjectOverviewPageProps): ReactElement {
  const lang = useUiLanguage();
  const { project, counts } = props;
  const copy = getOverviewCopy(lang);
  const [changelogCollapsed, setChangelogCollapsed] = useState(false);
  const [isNarrowOverview, setIsNarrowOverview] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mediaQuery = window.matchMedia('(max-width: 1199.98px)');
    const syncViewport = (narrow: boolean): void => {
      setIsNarrowOverview(narrow);
      setChangelogCollapsed(narrow);
    };
    syncViewport(mediaQuery.matches);
    const onChange = (event: MediaQueryListEvent): void => {
      syncViewport(event.matches);
    };
    mediaQuery.addEventListener('change', onChange);
    return () => {
      mediaQuery.removeEventListener('change', onChange);
    };
  }, []);

  useEscapeLayer(isNarrowOverview && !changelogCollapsed, ESCAPE_LAYER_PRIORITY.drawer, () => {
    setChangelogCollapsed(true);
    return true;
  });

  const assets = props.assets ?? [];
  const recentAssets = assets.slice(0, RECENT_LIMIT);
  const siteName = project.site.name.trim().length > 0 ? project.site.name : copy.siteFallbackName;
  const isTimelineEmpty =
    props.timeline !== undefined &&
    props.timeline.status === 'ready' &&
    props.timeline.commits.length === 0;

  const activeLightboxIndex =
    lightboxIndex !== null && recentAssets.length > 0
      ? Math.min(Math.max(lightboxIndex, 0), recentAssets.length - 1)
      : null;

  const handleCloseLightbox = useCallback((): void => {
    setLightboxIndex(null);
  }, []);

  const handlePrevLightbox = useCallback((): void => {
    if (recentAssets.length <= 1) {
      return;
    }
    setLightboxIndex((prev) => {
      const current = prev ?? 0;
      return (current - 1 + recentAssets.length) % recentAssets.length;
    });
  }, [recentAssets.length]);

  const handleNextLightbox = useCallback((): void => {
    if (recentAssets.length <= 1) {
      return;
    }
    setLightboxIndex((prev) => {
      const current = prev ?? 0;
      return (current + 1) % recentAssets.length;
    });
  }, [recentAssets.length]);

  const lightboxNode =
    activeLightboxIndex !== null && typeof document !== 'undefined'
      ? createPortal(
          <OverviewLightbox
            assets={recentAssets}
            index={activeLightboxIndex}
            lang={lang}
            onClose={handleCloseLightbox}
            onNext={handleNextLightbox}
            onPrev={handlePrevLightbox}
          />,
          document.body,
        )
      : null;

  return (
    <div
      className="overview-wrap"
      data-psb="overview-page"
      data-right-collapsed={changelogCollapsed ? 'true' : 'false'}
      data-timeline-empty={isTimelineEmpty ? 'true' : 'false'}
    >
      <div className="overview-left">
        <div className="overview-head">
          <h1 className="overview-title">{siteName}</h1>
          <div className="overview-head-actions">
            <a
              aria-label={copy.importPhotos}
              className="icon-btn"
              data-psb="overview-import"
              href="#/import"
              title={copy.importPhotos}
            >
              <ImportIcon size={16} />
            </a>
            <a
              className={recentAssets.length > 0 ? 'btn btn-primary' : 'btn'}
              data-psb="overview-edit"
              href="#/pages"
            >
              {copy.editPages}
            </a>
            <button
              aria-controls="overview-right-pane"
              aria-expanded={!changelogCollapsed}
              aria-label={changelogCollapsed ? copy.toggleRightExpand : copy.toggleRightCollapse}
              className="pane-fold-btn overview-changelog-toggle"
              data-psb="overview-toggle-changelog"
              onClick={() => setChangelogCollapsed((prev) => !prev)}
              title={changelogCollapsed ? copy.toggleRightExpand : copy.toggleRightCollapse}
              type="button"
            >
              <PanelRightIcon size={16} />
              <span className="overview-changelog-toggle-label">{copy.changelogHeading}</span>
            </button>
          </div>
        </div>

        <div className="stat-strip">
          <a className="stat-cell" data-psb="overview-stat-pages" href="#/pages">
            <span className="stat-label">{copy.statPages}</span>
            <span className="stat-num num">{counts.pages}</span>
          </a>
          <a className="stat-cell" data-psb="overview-stat-works" href="#/media">
            <span className="stat-label">{copy.statWorks}</span>
            <span className="stat-num num">{counts.works}</span>
          </a>
          <a className="stat-cell" data-psb="overview-stat-collections" href="#/collections">
            <span className="stat-label">{copy.statCollections}</span>
            <span className="stat-num num">{counts.collections}</span>
          </a>
          <a className="stat-cell" data-psb="overview-stat-photos" href="#/media?tab=library">
            <span className="stat-label">{copy.statPhotos}</span>
            <span className="stat-num num">{counts.assets}</span>
          </a>
        </div>

        <div className="section-bar">
          <h2 className="section-name">{copy.recentHeading}</h2>
          {recentAssets.length > 0 || counts.assets > 0 ? (
            <a
              aria-label={copy.recentViewAllAria}
              className="overview-viewall-link"
              data-psb="overview-viewall"
              href="#/media?tab=library"
            >
              <span>{copy.recentViewAll}</span>
              <ChevronRightIcon size={14} />
            </a>
          ) : null}
        </div>

        {recentAssets.length === 0 ? (
          <div className="empty-state" data-psb="overview-empty">
            <p className="empty-state-title">{copy.emptyTitle}</p>
            <a className="btn btn-primary" data-psb="overview-empty-import" href="#/import">
              {copy.emptyAction}
            </a>
          </div>
        ) : (
          <div
            aria-label={copy.recentHeading}
            className="photo-contact-sheet"
            data-psb="overview-contact-sheet"
          >
            {recentAssets.map((asset, index) => (
              <ContactSheetTile
                asset={asset}
                key={asset.id}
                lang={lang}
                onOpen={() => setLightboxIndex(index)}
              />
            ))}
          </div>
        )}
      </div>

      {isNarrowOverview && !changelogCollapsed ? (
        <div
          aria-hidden="true"
          className="overview-drawer-backdrop"
          data-psb="overview-changelog-backdrop"
          onClick={() => setChangelogCollapsed(true)}
        />
      ) : null}

      <aside
        aria-hidden={changelogCollapsed}
        aria-label={copy.changelogHeading}
        className="overview-right"
        data-psb="overview-changelog-pane"
        id="overview-right-pane"
      >
        <div className="overview-right-head">
          <h2 className="section-name">{copy.changelogHeading}</h2>
          <button
            aria-label={copy.toggleRightCollapse}
            className="icon-btn icon-btn-sm overview-right-close"
            data-psb="overview-close-changelog"
            onClick={() => setChangelogCollapsed(true)}
            title={copy.toggleRightCollapse}
            type="button"
          >
            <CloseIcon size={16} />
          </button>
        </div>
        <TimelineSection
          fallbackSummary={copy.unknownCommitSummary}
          lang={lang}
          timeline={props.timeline}
        />
      </aside>

      {lightboxNode}
    </div>
  );
}

function ContactSheetTile(props: {
  readonly asset: AssetSummaryView;
  readonly lang: Locale;
  readonly onOpen: () => void;
}): ReactElement {
  const copy = getOverviewCopy(props.lang);
  const isVideo = props.asset.mime.startsWith('video/');
  const url = useSafeAssetImageUrl(isVideo ? null : props.asset.id, 480);
  const title = photoTitle(props.asset, copy.untitledPhoto);
  const aspectRatio =
    !isVideo && props.asset.width > 0 && props.asset.height > 0
      ? `${props.asset.width} / ${props.asset.height}`
      : '4 / 3';

  return (
    <div className="sheet-masonry-item">
      <button
        aria-label={`${copy.previewPhotoPrefix}${title}`}
        className="sheet-tile"
        data-psb="overview-sheet-tile"
        onClick={props.onOpen}
        title={title}
        type="button"
      >
        <span className="sheet-tile-media" style={{ aspectRatio }}>
          {isVideo ? (
            <span aria-hidden="true" className="sheet-tile-placeholder">
              <PlayIcon filled size={14} />
            </span>
          ) : url === null ? (
            <span aria-hidden="true" className="sheet-tile-placeholder">
              <PhotoIcon size={20} />
            </span>
          ) : (
            <img alt={title} loading="lazy" src={url} />
          )}
        </span>
      </button>
    </div>
  );
}

function OverviewLightbox(props: {
  readonly assets: readonly AssetSummaryView[];
  readonly index: number;
  readonly lang: Locale;
  readonly onClose: () => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
}): ReactElement | null {
  const { assets, index, lang, onClose, onPrev, onNext } = props;
  const copy = getOverviewCopy(lang);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownInsideRef = useRef(false);
  const safeIndex = assets.length > 0 ? Math.min(Math.max(index, 0), assets.length - 1) : -1;
  const current = safeIndex >= 0 ? assets[safeIndex] : undefined;
  const isActive = current !== undefined;
  const isVideo = current?.mime.startsWith('video/') ?? false;
  const prevAsset =
    assets.length > 1 && safeIndex >= 0
      ? assets[(safeIndex - 1 + assets.length) % assets.length]
      : undefined;
  const nextAsset =
    assets.length > 1 && safeIndex >= 0 ? assets[(safeIndex + 1) % assets.length] : undefined;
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
    onClose();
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

  const title = photoTitle(current, copy.untitledPhoto);
  const dimFormatted = formatDimensions(current.width, current.height);
  const dimText = dimFormatted.length > 0 ? dimFormatted : null;
  const infoParts = [title, dimText, `${safeIndex + 1} / ${assets.length}`].filter(
    (part): part is string => part !== null,
  );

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
      onClose();
    } else if (!typing && !hasModifier && event.key === 'ArrowLeft' && assets.length > 1) {
      event.preventDefault();
      onPrev();
    } else if (!typing && !hasModifier && event.key === 'ArrowRight' && assets.length > 1) {
      event.preventDefault();
      onNext();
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
      onClose();
    }
  };

  return (
    <dialog
      aria-label={copy.lightboxAria}
      className="lightbox-dialog"
      data-psb="overview-lightbox"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={(event) => {
        if (!event.currentTarget.open) {
          onClose();
        }
      }}
      onKeyDown={handleKeyDown}
      ref={dialogRef}
      tabIndex={-1}
    >
      <div className="lb-bar">
        <span className="num lb-info" data-psb="lightbox-info">
          {infoParts.join(' · ')}
        </span>
        <button
          aria-label={copy.lightboxCloseAria}
          className="lb-close-btn"
          data-psb="lightbox-close"
          onClick={onClose}
          title={copy.lightboxCloseTitle}
          type="button"
        >
          <CloseIcon size={18} />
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
        {assets.length > 1 ? (
          <button
            aria-label={copy.lightboxPrev}
            className="icon-btn lb-arrow lb-prev"
            data-psb="lightbox-prev"
            onClick={onPrev}
            title={copy.lightboxPrev}
            type="button"
          >
            <ChevronLeftIcon size={20} />
          </button>
        ) : null}
        {isVideo ? (
          <p className="lb-fallback">{copy.lightboxVideoUnsupported}</p>
        ) : imageUrl === null ? (
          <p className="lb-fallback">{copy.lightboxNoPreview}</p>
        ) : (
          <img alt={title} data-psb="lightbox-image" draggable={false} src={imageUrl} />
        )}
        {assets.length > 1 ? (
          <button
            aria-label={copy.lightboxNext}
            className="icon-btn lb-arrow lb-next"
            data-psb="lightbox-next"
            onClick={onNext}
            title={copy.lightboxNext}
            type="button"
          >
            <ChevronRightIcon size={20} />
          </button>
        ) : null}
      </div>
    </dialog>
  );
}

/** 右侧最近改动（GET /api/timeline，只读）：清洗内部哈希、CLI 命令、ULID 与项目内部路径。 */
function TimelineSection(props: {
  readonly timeline?: TimelineBlock | undefined;
  readonly fallbackSummary: string;
  readonly lang: Locale;
}): ReactElement {
  const copy = getOverviewCopy(props.lang);
  const timeline = props.timeline;
  if (timeline === undefined || timeline.status === 'loading') {
    return <p className="overview-timeline-state">{copy.changelogLoading}</p>;
  }
  if (timeline.status === 'error') {
    return (
      <p className="overview-timeline-state" role="alert">
        {copy.changelogFailed}
      </p>
    );
  }
  if (timeline.commits.length === 0) {
    return <p className="overview-timeline-state">{copy.changelogEmpty}</p>;
  }
  return (
    <ul className="timeline-list" data-psb="overview-timeline">
      {timeline.commits.map((commit) => {
        const author = commit.author.trim();
        return (
          <li className="timeline-item" key={commit.id}>
            <div className="timeline-title">
              {formatCommitSummary(commit.summary, props.fallbackSummary)}
            </div>
            <div className="timeline-time">
              <span>{formatCommitDate(commit.date)}</span>
              {author.length > 0 ? <span> · {author}</span> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** ISO 作者时间 → 本地 `YYYY-MM-DD HH:mm`（委派 `@psb/ui-kit` `formatDateTime`）；解析不动就原样展示。 */
function formatCommitDate(iso: string): string {
  return formatDateTime(iso) || iso;
}
