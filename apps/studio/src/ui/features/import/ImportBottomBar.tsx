/**
 * 导入页底部固定操作栏（1:1 对齐原型 `.imp-bottom-bar`）：
 * 承载待导入计数 / 上传与导入进度 / 完成摘要 / 导入后建单作或建组照选项 / 主 CTA 按钮。
 */
import type { ReactElement, ReactNode } from 'react';
import { ImportIcon } from '@psb/ui-kit';

import { workEditorHash } from '../../app/router.js';
import { u3Copy } from '../library/u3-copy.js';
import { IconCheck, IconPlus } from '../library/u3-icons.js';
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
  readonly continueNextLabel: string;
  readonly goMediaLabel: string;
  readonly goPreviewLabel: string;
  readonly retryFailedLabel: string;
  readonly clearDoneLabel: string;
  readonly openSeriesEditorLabel: string;
}

export interface ImportBottomBarProps {
  readonly phase: 'pick' | 'running' | 'done';
  readonly summaryContent: ReactNode;
  readonly progressLabel?: string;
  readonly progressPercent?: number;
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
  readonly onReset?: () => void;
  readonly retryCount?: number;
  readonly onRetryFailed?: () => void;
  readonly clearDoneVisible?: boolean;
  readonly onClearDone?: () => void;
  readonly copy: ImportBottomBarCopy;
}

export function ImportBottomBar(props: ImportBottomBarProps): ReactElement {
  const u3 = u3Copy();
  const { phase, copy } = props;

  if (phase === 'running') {
    const pct = Math.max(0, Math.min(100, Math.round(props.progressPercent ?? 24)));
    return (
      <div className="imp-bottom-bar">
        <div className="imp-bottom-progress">
          <span className="imp-progress-label">{props.progressLabel ?? copy.runningLabel}</span>
          <div
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={pct}
            className="imp-inline-progress"
            role="progressbar"
          >
            <div className="imp-inline-progress-bar" style={{ width: `${String(pct)}%` }} />
          </div>
          <span className="imp-gold-num num">{pct}%</span>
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
          <IconCheck size={16} />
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
              <IconPlus size={14} />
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
  const u3 = u3Copy();
  const { summary, copy } = props;
  if (summary.mode === 'library-only') {
    return null;
  }
  const text =
    summary.mode === 'create-singles'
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
      {summary.createdSeriesId !== null ? (
        <a className="imp-post-series-link" href={workEditorHash(summary.createdSeriesId)}>
          {copy.openSeriesEditorLabel}
        </a>
      ) : null}
    </div>
  );
}
