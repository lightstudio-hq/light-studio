/**
 * 导入页底部固定操作栏（1:1 对齐原型 `.imp-bottom-bar`）：
 * 承载待导入计数 / 上传与导入进度 / 完成摘要 / 导入后建单作或建组照选项 / 主 CTA 按钮。
 */
import type { ReactElement, ReactNode } from 'react';
import { CheckIcon, CloseIcon, ImportIcon, PlusIcon } from '@psb/ui-kit';

import { interpolate, pickText, useUiLanguage, type Locale } from '../../app/messages.js';
import { workEditorHash } from '../../app/router.js';
import { u3Copy } from '../library/u3-copy.js';
import type { PostImportMode, PostImportSummary } from './ImportPage.js';

export interface ServerChunkProgressItem {
  readonly id: string;
  readonly fileName: string;
  readonly statusLabel: string;
}

export interface ImportBottomBarCopy {
  readonly modeLibraryOnly: string;
  readonly modeCreateSingles: string;
  readonly modeCreateSeries: string;
  readonly modeGroupAria: string;
  readonly startLabel: string;
  readonly runningLabel: string;
  readonly cancelLabel?: string;
  readonly cancelingLabel?: string;
  readonly continueNextLabel: string;
  readonly goMediaLabel: string;
  readonly goPreviewLabel: string;
  readonly retryFailedLabel: string;
  readonly clearDoneLabel: string;
  readonly openSeriesEditorLabel: string;
  readonly seriesTitleSaveFailed?: string;
  readonly seriesSkippedDuplicates?: string;
  readonly allDuplicatesSkipped?: string;
}

const DEFAULT_EXTRA_BAR_COPY: Readonly<
  Record<
    Locale,
    {
      readonly cancelLabel: string;
      readonly cancelingLabel: string;
      readonly seriesTitleSaveFailed: string;
      readonly seriesSkippedDuplicates: string;
      readonly allDuplicatesSkipped: string;
    }
  >
> = {
  'zh-CN': {
    cancelLabel: '取消导入',
    cancelingLabel: '正在取消…',
    seriesTitleSaveFailed: '组照已创建，但标题保存失败，可在组照编辑页手动修改。',
    seriesSkippedDuplicates: '已跳过 {count} 张站内已有照片，未重复加入新组照。',
    allDuplicatesSkipped: '所选照片均已存在于站内，未新建作品。',
  },
  'zh-TW': {
    cancelLabel: '取消匯入',
    cancelingLabel: '正在取消…',
    seriesTitleSaveFailed: '組照已建立，但標題儲存失敗，可在組照編輯頁手動修改。',
    seriesSkippedDuplicates: '已略過 {count} 張站內已有照片，未重複加入新組照。',
    allDuplicatesSkipped: '所選照片皆已存在於站內，未新建作品。',
  },
  en: {
    cancelLabel: 'Cancel import',
    cancelingLabel: 'Canceling…',
    seriesTitleSaveFailed:
      'Series was created, but saving its title failed. You can rename it in the series editor.',
    seriesSkippedDuplicates:
      'Skipped {count} photo(s) already in the library when building the new series.',
    allDuplicatesSkipped: 'All selected photos already exist in the library; no new work created.',
  },
  ja: {
    cancelLabel: '取り込みを中止',
    cancelingLabel: '中止しています…',
    seriesTitleSaveFailed:
      '組写真は作成されましたが、タイトルの保存に失敗しました。編集画面から変更できます。',
    seriesSkippedDuplicates: 'ライブラリーに既存の {count} 枚は新しい組写真から除外しました。',
    allDuplicatesSkipped: '選択した写真はすべて登録済みのため、新しい作品は作成されませんでした。',
  },
};

export interface ImportBottomBarProps {
  readonly phase: 'pick' | 'running' | 'done';
  readonly summaryContent: ReactNode;
  readonly progressLabel?: string;
  /** 明确百分比（0-100）；省略时渲染不确定进度条，不虚构静态百分比。 */
  readonly progressPercent?: number | undefined;
  readonly chunkRows?: readonly ServerChunkProgressItem[];
  readonly doneContent?: ReactNode;
  readonly postSummary?: PostImportSummary | null;
  readonly postImportMode?: PostImportMode;
  readonly onPostImportModeChange?: (mode: PostImportMode) => void;
  readonly postSeriesTitle?: string;
  readonly onPostSeriesTitleChange?: (title: string) => void;
  readonly postDisabled?: boolean;
  readonly ctaDisabled: boolean;
  readonly ctaDataPsb?: string;
  readonly onStart: () => void;
  readonly onCancel?: () => void;
  readonly canceling?: boolean;
  readonly onReset?: () => void;
  readonly retryCount?: number;
  readonly onRetryFailed?: () => void;
  readonly clearDoneVisible?: boolean;
  readonly onClearDone?: () => void;
  readonly copy: ImportBottomBarCopy;
}

export function ImportBottomBar(props: ImportBottomBarProps): ReactElement {
  const lang = useUiLanguage();
  const u3 = u3Copy(lang);
  const extraDefaults = pickText(DEFAULT_EXTRA_BAR_COPY, lang);
  const { phase, copy } = props;

  if (phase === 'running') {
    const rawPct = props.progressPercent;
    const pct =
      rawPct !== undefined && Number.isFinite(rawPct)
        ? Math.max(0, Math.min(100, Math.round(rawPct)))
        : null;
    const cancelText =
      props.canceling === true
        ? (copy.cancelingLabel ?? extraDefaults.cancelingLabel)
        : (copy.cancelLabel ?? extraDefaults.cancelLabel);
    return (
      <div className="imp-bottom-bar">
        <div className="imp-bottom-progress">
          <span className="imp-progress-label">{props.progressLabel ?? copy.runningLabel}</span>
          <div
            {...(pct === null
              ? { 'data-indeterminate': 'true' }
              : { 'aria-valuemax': 100, 'aria-valuemin': 0, 'aria-valuenow': pct })}
            className="imp-inline-progress"
            role="progressbar"
          >
            <div
              className={
                pct === null
                  ? 'imp-inline-progress-bar is-indeterminate'
                  : 'imp-inline-progress-bar'
              }
              style={pct === null ? undefined : { width: `${String(pct)}%` }}
            />
          </div>
          {pct === null ? null : <span className="imp-gold-num num">{pct}%</span>}
          {props.chunkRows !== undefined && props.chunkRows.length > 0 ? (
            <div className="server-chunk-list">
              {props.chunkRows.slice(0, 2).map((row) => (
                <div className="server-chunk-row" key={row.id}>
                  <span className="imp-chunk-name">{row.fileName}</span>
                  <span className="num">{row.statusLabel}</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
        <div className="imp-bottom-actions">
          {props.onCancel !== undefined ? (
            <button
              className="btn btn-with-icon imp-cancel-btn"
              data-psb="import-cancel"
              disabled={props.canceling === true}
              onClick={props.onCancel}
              type="button"
            >
              <CloseIcon size={14} />
              <span>{cancelText}</span>
            </button>
          ) : null}
          <button className="btn btn-primary btn-with-icon imp-cta-btn" disabled type="button">
            <ImportIcon size={16} />
            <span>{copy.runningLabel}</span>
          </button>
        </div>
      </div>
    );
  }

  if (phase === 'done') {
    const postSummary = props.postSummary ?? null;
    return (
      <div className="imp-bottom-bar">
        <div className="imp-bottom-summary imp-done-summary" role="status">
          <CheckIcon size={16} />
          <div className="imp-done-text">
            <div>{props.doneContent}</div>
            {postSummary !== null && postSummary.mode !== 'library-only' ? (
              <PostSummaryInline copy={copy} summary={postSummary} />
            ) : null}
          </div>
        </div>
        <div className="imp-bottom-actions">
          {(props.retryCount ?? 0) > 0 && props.onRetryFailed !== undefined ? (
            <button
              className="btn btn-with-icon"
              data-psb="upload-retry"
              disabled={props.postDisabled}
              onClick={props.onRetryFailed}
              type="button"
            >
              <span>{copy.retryFailedLabel}</span>
            </button>
          ) : null}
          {props.clearDoneVisible === true && props.onClearDone !== undefined ? (
            <button
              className="btn"
              data-psb="upload-clear-done"
              onClick={props.onClearDone}
              type="button"
            >
              {copy.clearDoneLabel}
            </button>
          ) : null}
          {props.onReset !== undefined ? (
            <button className="btn btn-with-icon" onClick={props.onReset} type="button">
              <PlusIcon size={14} />
              <span>{copy.continueNextLabel}</span>
            </button>
          ) : null}
          <a className="btn btn-with-icon" href="#/preview">
            <span>{copy.goPreviewLabel}</span>
          </a>
          <a className="btn btn-primary btn-with-icon imp-cta-btn" href="#/media">
            <span>{copy.goMediaLabel}</span>
          </a>
        </div>
      </div>
    );
  }

  const mode = props.postImportMode ?? 'library-only';
  const postOptions: ReadonlyArray<{ readonly value: PostImportMode; readonly label: string }> = [
    { value: 'library-only', label: copy.modeLibraryOnly },
    { value: 'create-singles', label: copy.modeCreateSingles },
    { value: 'create-series', label: copy.modeCreateSeries },
  ];

  return (
    <div className="imp-bottom-bar">
      <div className="imp-bottom-summary">{props.summaryContent}</div>
      <div className="imp-bottom-actions">
        {props.onPostImportModeChange === undefined ? null : (
          <div className="imp-post-bar">
            <div
              aria-label={copy.modeGroupAria}
              className="imp-post-pills"
              data-psb="import-post-options"
              role="radiogroup"
            >
              {postOptions.map((opt) => {
                const selected = mode === opt.value;
                return (
                  <label
                    className="imp-post-pill"
                    data-selected={selected ? 'true' : 'false'}
                    key={opt.value}
                  >
                    <input
                      checked={selected}
                      disabled={props.postDisabled}
                      name="psb-post-import-mode"
                      onChange={() => {
                        props.onPostImportModeChange?.(opt.value);
                      }}
                      type="radio"
                      value={opt.value}
                    />
                    <span>{opt.label}</span>
                  </label>
                );
              })}
            </div>
            {mode === 'create-series' ? (
              <input
                aria-label={u3.importFlow.postActionSeriesTitleLabel}
                className="field-input imp-series-title-input"
                data-psb="import-post-series-title"
                disabled={props.postDisabled}
                onChange={(event) => {
                  props.onPostSeriesTitleChange?.(event.target.value);
                }}
                placeholder={u3.importFlow.postActionSeriesTitlePlaceholder}
                type="text"
                value={props.postSeriesTitle ?? ''}
              />
            ) : null}
          </div>
        )}

        {(props.retryCount ?? 0) > 0 && props.onRetryFailed !== undefined ? (
          <button
            className="btn"
            data-psb="upload-retry"
            disabled={props.postDisabled}
            onClick={props.onRetryFailed}
            type="button"
          >
            {copy.retryFailedLabel}
          </button>
        ) : null}

        {props.clearDoneVisible === true && props.onClearDone !== undefined ? (
          <button
            className="btn"
            data-psb="upload-clear-done"
            onClick={props.onClearDone}
            type="button"
          >
            {copy.clearDoneLabel}
          </button>
        ) : null}

        <button
          className="btn btn-primary btn-with-icon imp-cta-btn"
          data-psb={props.ctaDataPsb}
          disabled={props.ctaDisabled}
          onClick={props.onStart}
          type="button"
        >
          <ImportIcon size={16} />
          <span>{copy.startLabel}</span>
        </button>
      </div>
    </div>
  );
}

function PostSummaryInline(props: {
  readonly summary: PostImportSummary;
  readonly copy: ImportBottomBarCopy;
}): ReactElement | null {
  const lang = useUiLanguage();
  const u3 = u3Copy(lang);
  const extraDefaults = pickText(DEFAULT_EXTRA_BAR_COPY, lang);
  const { summary, copy } = props;
  if (summary.mode === 'library-only') {
    return null;
  }
  const skippedDuplicates = summary.skippedDuplicates ?? 0;
  const allSkippedAsDup =
    skippedDuplicates > 0 &&
    summary.memberCount === 0 &&
    summary.createdSingles === 0 &&
    summary.createdSeriesId === null &&
    summary.failedCount === 0;

  const text = allSkippedAsDup
    ? (copy.allDuplicatesSkipped ?? extraDefaults.allDuplicatesSkipped)
    : summary.mode === 'create-singles'
      ? u3.importFlow.createdSinglesSummary.replace('{count}', String(summary.createdSingles))
      : summary.createdSeriesId !== null
        ? u3.importFlow.createdSeriesSummary
            .replace('{title}', summary.seriesTitle || u3.media.kindSeries)
            .replace('{count}', String(summary.memberCount))
        : u3.importFlow.createdPartialWarning.replace('{failed}', String(summary.failedCount));

  return (
    <div className="imp-post-summary-inline" data-psb="import-post-summary">
      <span>{text}</span>
      {summary.mode === 'create-singles' && summary.failedCount > 0 ? (
        <span className="imp-bad-inline">
          {u3.importFlow.createdPartialWarning.replace('{failed}', String(summary.failedCount))}
        </span>
      ) : null}
      {summary.titleSaveFailed === true ? (
        <span className="imp-bad-inline" data-psb="import-series-title-warning" role="alert">
          {copy.seriesTitleSaveFailed ?? extraDefaults.seriesTitleSaveFailed}
        </span>
      ) : null}
      {!allSkippedAsDup && skippedDuplicates > 0 && summary.mode === 'create-series' ? (
        <span className="imp-warn-inline" data-psb="import-series-dup-warning">
          {interpolate(copy.seriesSkippedDuplicates ?? extraDefaults.seriesSkippedDuplicates, {
            count: skippedDuplicates,
          })}
        </span>
      ) : null}
      {summary.createdSeriesId !== null ? (
        <a className="imp-post-series-link" href={workEditorHash(summary.createdSeriesId)}>
          {copy.openSeriesEditorLabel}
        </a>
      ) : null}
    </div>
  );
}
