import { useEffect, useRef } from 'react';
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from '@psb/ui-kit';

import {
  formatLocaleList,
  interpolate,
  messages,
  pickText,
  useUiLanguage,
  type Locale,
} from '../../app/messages.js';
import type { AssetImageWidth } from '../../data/client.js';
import type { AssetSummaryView, SaveAssetPatch } from '../../data/types.js';
import { fileNameOf } from '../library/library-filter.js';
import { u3Copy } from '../library/u3-copy.js';
import { IconCamera, IconCheck } from '../library/u3-icons.js';
import { useSafeAssetImageUrl } from '../library/use-safe-image.js';
import { CullingToolbar, type CullingPatch } from './CullingControls.js';
import { matchCullingShortcut, useAutoAdvancePreference } from './culling-model.js';
import { PhotoRotationBar } from './MediaAdjustmentControls.js';

interface MediaModalsExtraCopy {
  readonly imagePreview: string;
  readonly previousPhoto: string;
  readonly nextPhoto: string;
  readonly videoFile: string;
  readonly selectedPhotosAria: string;
  readonly selectPhotosHint: string;
  readonly coverBadge: string;
  readonly swapPhotoTitle: string;
  readonly demoteTitle: string;
  readonly demoteBody: string;
  readonly demoteConfirm: string;
  readonly blockedByPages: string;
  readonly countParens: (count: number) => string;
}

const MODAL_EXTRA_TABLES: Readonly<Record<Locale, MediaModalsExtraCopy>> = {
  'zh-CN': {
    imagePreview: '大图预览',
    previousPhoto: '上一张',
    nextPhoto: '下一张',
    videoFile: '视频文件',
    selectedPhotosAria: '已选照片',
    selectPhotosHint: '请从下方点选要编进组照的照片。',
    coverBadge: '封面',
    swapPhotoTitle: '更换作品照片',
    demoteTitle: '退回为未展出原图',
    demoteBody: '确定把单图作品「{title}」退回为未展出原图吗？照片库里的原始文件会完整保留。',
    demoteConfirm: '确认退回',
    blockedByPages: '无法移出：该作品仍被以下页面引用：',
    countParens: (count) => `（${count}）`,
  },
  'zh-TW': {
    imagePreview: '大圖預覽',
    previousPhoto: '上一張',
    nextPhoto: '下一張',
    videoFile: '影片檔案',
    selectedPhotosAria: '已選照片',
    selectPhotosHint: '請從下方點選要編進組照的照片。',
    coverBadge: '封面',
    swapPhotoTitle: '更換作品照片',
    demoteTitle: '退回為未展出原圖',
    demoteBody: '確定把單圖作品「{title}」退回為未展出原圖嗎？照片庫裡的原始檔案會完整保留。',
    demoteConfirm: '確認退回',
    blockedByPages: '無法移出：該作品仍被以下頁面引用：',
    countParens: (count) => `（${count}）`,
  },
  en: {
    imagePreview: 'Image preview',
    previousPhoto: 'Previous photo',
    nextPhoto: 'Next photo',
    videoFile: 'Video',
    selectedPhotosAria: 'Selected photos',
    selectPhotosHint: 'Select photos below to include in the new series.',
    coverBadge: 'Cover',
    swapPhotoTitle: 'Swap work photo',
    demoteTitle: 'Demote back to raw photo?',
    demoteBody:
      'Remove single work "{title}". The original photo file in your library will stay untouched.',
    demoteConfirm: 'Demote to raw',
    blockedByPages: 'Referenced by pages: ',
    countParens: (count) => ` (${count})`,
  },
  ja: {
    imagePreview: '拡大プレビュー',
    previousPhoto: '前の写真',
    nextPhoto: '次の写真',
    videoFile: '動画ファイル',
    selectedPhotosAria: '選択中の写真',
    selectPhotosHint: '下から組写真に含める写真をクリックして選択してください。',
    coverBadge: 'カバー',
    swapPhotoTitle: '作品写真を差し替える',
    demoteTitle: '未展示原版に戻しますか？',
    demoteBody:
      '単写真作品「{title}」の展示を取り消します。ライブラリー内の原版写真ファイルはそのまま残ります。',
    demoteConfirm: '原版に戻す',
    blockedByPages: '外せません：次のページから参照されています：',
    countParens: (count) => `（${count}）`,
  },
};

export function MediaThumbImage(props: {
  readonly assetId: string | null | undefined;
  readonly alt: string;
  readonly width?: AssetImageWidth;
  readonly iconSize?: number;
  readonly objectPosition?: string | undefined;
}): ReactElement {
  const url = useSafeAssetImageUrl(props.assetId ?? null, props.width ?? 480);
  if (url === null) {
    return (
      <span aria-hidden="true" className="media-card-placeholder">
        <IconCamera size={props.iconSize ?? 20} />
      </span>
    );
  }
  const style: CSSProperties | undefined =
    props.objectPosition !== undefined ? { objectPosition: props.objectPosition } : undefined;
  return <img alt={props.alt} draggable={false} loading="lazy" src={url} style={style} />;
}

export interface LightboxPhotoEntry {
  readonly asset: AssetSummaryView;
  readonly title?: string;
}

export function MediaNativeLightbox(props: {
  readonly entries: readonly LightboxPhotoEntry[];
  readonly index: number;
  readonly readOnly?: boolean;
  readonly onUpdateCulling?: (assetId: string, patch: CullingPatch) => void;
  readonly onSaveAssetPatch?: (assetId: string, patch: SaveAssetPatch) => void;
  readonly onChangeIndex: (nextIndex: number) => void;
  readonly onClose: () => void;
}): ReactElement | null {
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const extra = pickText(MODAL_EXTRA_TABLES, lang);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [autoAdvance, setAutoAdvance] = useAutoAdvancePreference();
  const current = props.entries[props.index] ?? props.entries[0];
  const currentAsset = current?.asset;
  const isVideo = currentAsset?.mime.startsWith('video/') ?? false;
  const imageUrl = useSafeAssetImageUrl(
    currentAsset === undefined || isVideo ? null : currentAsset.id,
    1440,
  );

  // 注意：绝不在 cleanup 调用 el.close()，防止 Electron 开发态 StrictMode 二次挂载时异步 close 事件把刚打开的灯箱关掉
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
    if (typeof document !== 'undefined' && !el.contains(document.activeElement)) {
      el.focus();
    }
  }, []);

  if (current === undefined || currentAsset === undefined) {
    return null;
  }

  const total = props.entries.length;
  const label = current.title || currentAsset.title || fileNameOf(currentAsset.path);
  const dimLabel =
    currentAsset.width > 0 && currentAsset.height > 0
      ? `${currentAsset.width}×${currentAsset.height}`
      : '';
  const infoText = [label, dimLabel, `${props.index + 1} / ${total}`]
    .filter((item) => item.length > 0)
    .join(' · ');

  const applyCullingUpdate = (patch: CullingPatch): void => {
    if (props.readOnly === true || props.onUpdateCulling === undefined) {
      return;
    }
    props.onUpdateCulling(currentAsset.id, patch);
    if (autoAdvance && total > 1) {
      props.onChangeIndex((props.index + 1) % total);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDialogElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      props.onClose();
    } else if (event.key === 'ArrowLeft' && total > 1) {
      event.preventDefault();
      props.onChangeIndex((props.index - 1 + total) % total);
    } else if (event.key === 'ArrowRight' && total > 1) {
      event.preventDefault();
      props.onChangeIndex((props.index + 1) % total);
    } else if (props.onUpdateCulling !== undefined) {
      const patch = matchCullingShortcut(event);
      if (patch !== null) {
        event.preventDefault();
        applyCullingUpdate(patch);
      }
    }
  };

  const handleStageClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (event.target === event.currentTarget) {
      props.onClose();
    }
  };

  const content = (
    <dialog
      aria-label={extra.imagePreview}
      className="lightbox-dialog"
      data-psb="media-lightbox"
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
          {infoText}
        </span>
        <button
          aria-label={copy.common.close}
          className="icon-btn icon-btn-sm lb-close-btn"
          data-psb="lightbox-close"
          onClick={props.onClose}
          title={copy.common.close}
          type="button"
        >
          <CloseIcon size={16} />
        </button>
      </div>
      <div className="lb-stage" onClick={handleStageClick}>
        {total > 1 ? (
          <button
            aria-label={extra.previousPhoto}
            className="icon-btn lb-arrow lb-prev"
            onClick={() => props.onChangeIndex((props.index - 1 + total) % total)}
            type="button"
          >
            <ChevronLeftIcon size={20} />
          </button>
        ) : null}
        {imageUrl !== null ? (
          <img alt={label} src={imageUrl} />
        ) : (
          <div className="lb-fallback">
            <span>{isVideo ? extra.videoFile : label}</span>
          </div>
        )}
        {total > 1 ? (
          <button
            aria-label={extra.nextPhoto}
            className="icon-btn lb-arrow lb-next"
            onClick={() => props.onChangeIndex((props.index + 1) % total)}
            type="button"
          >
            <ChevronRightIcon size={20} />
          </button>
        ) : null}
      </div>
      {props.onUpdateCulling !== undefined || (props.onSaveAssetPatch !== undefined && !isVideo) ? (
        <div className="psb-lb-culling-foot">
          <div className="psb-lb-foot-top">
            {props.onUpdateCulling !== undefined ? (
              <CullingToolbar
                autoAdvance={autoAdvance}
                disabled={props.readOnly === true}
                onAutoAdvanceChange={setAutoAdvance}
                onUpdate={applyCullingUpdate}
                pickFlag={currentAsset.pickFlag ?? 'unflagged'}
                rating={currentAsset.rating ?? 0}
                testPrefix="lightbox-cull"
              />
            ) : null}
            {props.onSaveAssetPatch !== undefined && !isVideo ? (
              <PhotoRotationBar
                disabled={props.readOnly === true}
                focalPoint={currentAsset.focalPoint}
                onApplyPatch={(patch) => props.onSaveAssetPatch?.(currentAsset.id, patch)}
                rotation={currentAsset.rotation}
                surface="darkroom"
                testPrefix="lightbox"
              />
            ) : null}
          </div>
        </div>
      ) : null}
    </dialog>
  );

  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}

export function CreateSeriesModal(props: {
  readonly assets: readonly AssetSummaryView[];
  readonly selectedIds: readonly string[];
  readonly singleWorkCount: number;
  readonly titleDraft: string;
  readonly keepSingles: boolean;
  readonly busy: boolean;
  readonly onTitleChange: (next: string) => void;
  readonly onKeepSinglesChange: (next: boolean) => void;
  readonly onToggleAsset: (assetId: string) => void;
  readonly onClose: () => void;
  readonly onSubmit: () => void;
}): ReactElement {
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const extra = pickText(MODAL_EXTRA_TABLES, lang);
  const dialogRef = useRef<HTMLDialogElement>(null);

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

  const node = (
    <dialog
      aria-label={copy.media.createSeriesTitle}
      className="modal-dialog"
      data-psb="create-series-modal"
      onCancel={(event) => {
        event.preventDefault();
        if (!props.busy) {
          props.onClose();
        }
      }}
      onClose={(event) => {
        if (!event.currentTarget.open && !props.busy) {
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
        <div className="cs-thumbs" aria-label={extra.selectedPhotosAria}>
          {props.selectedIds.length === 0 ? (
            <span className="cs-hint">{extra.selectPhotosHint}</span>
          ) : (
            props.selectedIds.map((aid, idx) => {
              const asset = props.assets.find((a) => a.id === aid);
              const name = asset ? asset.title || fileNameOf(asset.path) : aid;
              return (
                <div className="cs-thumb-item" key={aid} title={name}>
                  <MediaThumbImage alt={name} assetId={aid} width={480} />
                  {idx === 0 ? <span className="cs-thumb-cover">{extra.coverBadge}</span> : null}
                </div>
              );
            })
          )}
        </div>

        <label className="media-modal-field">
          <span>{copy.media.createSeriesNameLabel}</span>
          <input
            className="field-input"
            disabled={props.busy}
            maxLength={20}
            onChange={(event) => props.onTitleChange(event.target.value)}
            placeholder={copy.media.createSeriesNamePlaceholder}
            type="text"
            value={props.titleDraft}
          />
        </label>

        <div className="media-modal-field">
          <span>
            {interpolate(copy.media.createSeriesPreviewHeading, {
              count: String(props.selectedIds.length),
            })}
          </span>
          <ul className="media-picker-list">
            {props.assets.map((asset) => {
              const label = asset.title || fileNameOf(asset.path);
              const picked = props.selectedIds.includes(asset.id);
              return (
                <li key={asset.id}>
                  <button
                    aria-pressed={picked}
                    className="media-picker-tile"
                    data-picked={picked ? 'true' : 'false'}
                    disabled={props.busy}
                    onClick={() => props.onToggleAsset(asset.id)}
                    title={label}
                    type="button"
                  >
                    <MediaThumbImage alt={label} assetId={asset.id} />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {props.singleWorkCount > 0 ? (
          <label className="media-modal-check">
            <input
              checked={props.keepSingles}
              disabled={props.busy}
              onChange={(event) => props.onKeepSinglesChange(event.target.checked)}
              type="checkbox"
            />
            <span>
              {`${copy.media.createSeriesKeepSinglesLabel}${extra.countParens(props.singleWorkCount)}`}
            </span>
          </label>
        ) : null}
      </div>
      <div className="media-modal-foot">
        <button className="btn btn-sm" disabled={props.busy} onClick={props.onClose} type="button">
          {copy.common.cancel}
        </button>
        <button
          className="btn btn-primary btn-sm"
          data-psb="create-series-confirm"
          disabled={props.busy || props.selectedIds.length === 0}
          onClick={props.onSubmit}
          type="button"
        >
          <IconCheck size={13} />
          <span>{props.busy ? copy.common.saving : copy.media.createSeriesSubmit}</span>
        </button>
      </div>
    </dialog>
  );

  return typeof document === 'undefined' ? node : createPortal(node, document.body);
}

export function SwapSinglePhotoModal(props: {
  readonly assets: readonly AssetSummaryView[];
  readonly currentAssetId: string | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onPick: (assetId: string) => void;
}): ReactElement {
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const extra = pickText(MODAL_EXTRA_TABLES, lang);
  const dialogRef = useRef<HTMLDialogElement>(null);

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

  const title = extra.swapPhotoTitle;
  const node = (
    <dialog
      aria-label={title}
      className="modal-dialog"
      data-psb="swap-photo-modal"
      onCancel={(event) => {
        event.preventDefault();
        if (!props.busy) {
          props.onClose();
        }
      }}
      onClose={(event) => {
        if (!event.currentTarget.open && !props.busy) {
          props.onClose();
        }
      }}
      ref={dialogRef}
    >
      <div className="col-modal-head">
        <h3>{title}</h3>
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
        <ul className="media-picker-list">
          {props.assets.map((asset) => {
            const label = asset.title || fileNameOf(asset.path);
            const picked = props.currentAssetId === asset.id;
            return (
              <li key={asset.id}>
                <button
                  aria-pressed={picked}
                  className="media-picker-tile"
                  data-picked={picked ? 'true' : 'false'}
                  disabled={props.busy}
                  onClick={() => props.onPick(asset.id)}
                  title={label}
                  type="button"
                >
                  <MediaThumbImage alt={label} assetId={asset.id} />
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
      </div>
    </dialog>
  );

  return typeof document === 'undefined' ? node : createPortal(node, document.body);
}

export function DeleteWorkConfirmModal(props: {
  readonly mode: 'demote-single' | 'dissolve-series';
  readonly workTitle: string;
  readonly blockedPaths: readonly string[];
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}): ReactElement {
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const extra = pickText(MODAL_EXTRA_TABLES, lang);
  const dialogRef = useRef<HTMLDialogElement>(null);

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

  const title =
    props.mode === 'demote-single' ? extra.demoteTitle : messages.series.dissolveHeading;
  const bodyDesc =
    props.mode === 'demote-single'
      ? interpolate(extra.demoteBody, { title: props.workTitle })
      : messages.series.dissolveConfirm;
  const confirmText =
    props.mode === 'demote-single' ? extra.demoteConfirm : messages.series.dissolveConfirmYes;

  const node = (
    <dialog
      aria-label={title}
      className="modal-dialog"
      data-psb="delete-work-modal"
      onCancel={(event) => {
        event.preventDefault();
        if (!props.busy) {
          props.onClose();
        }
      }}
      onClose={(event) => {
        if (!event.currentTarget.open && !props.busy) {
          props.onClose();
        }
      }}
      ref={dialogRef}
    >
      <div className="col-modal-head">
        <h3>{title}</h3>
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
        <p className="media-empty-desc">{bodyDesc}</p>
        {props.blockedPaths.length > 0 ? (
          <div className="media-notice-banner" data-tone="error" role="alert">
            <span>
              {extra.blockedByPages}
              {formatLocaleList(props.blockedPaths, lang)}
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
          data-psb="delete-work-confirm"
          disabled={props.busy}
          onClick={props.onConfirm}
          type="button"
        >
          {props.busy ? copy.common.saving : confirmText}
        </button>
      </div>
    </dialog>
  );

  return typeof document === 'undefined' ? node : createPortal(node, document.body);
}
