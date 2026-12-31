/**
 * 诊断抽屉内容与顶栏/状态栏真实检查状态胶囊。
 *
 * 面板渲染调用方拼好的 DiagnosisView，并区分「尚未检查」「已检查通过」「有诊断结论」；
 * 触发器按真实检查结果呈现「待检查 / 检查中… / 检查 · 通过 / 检查 · N 项提示 / 检查 · N 项阻塞 / 检查失败」，
 * 不再在初始未检查态误报「检查 · 通过」。
 */
import type { ReactElement } from 'react';
import { ClipboardCheckIcon, DiagnosisList, Tooltip } from '@psb/ui-kit';
import type { DiagnosisView } from '@psb/ui-kit';

import { DIAGNOSTICS_DRAWER_ID } from './navigation.js';
import { interpolate, messages, useUiLanguage } from './messages.js';

const SEVERITIES = ['error', 'warning', 'info'] as const;

export interface DiagnosticsPanelProps {
  readonly items: readonly DiagnosisView[];
  readonly checking: boolean;
  readonly onRunCheck: () => void;
  /** 是否已完成过至少一次真实检查；区分初始「待检查」与「检查已通过」。 */
  readonly hasChecked?: boolean;
}

export function DiagnosticsPanel(props: DiagnosticsPanelProps): ReactElement {
  useUiLanguage();
  const emptyCopy = props.hasChecked === true ? messages.aside.passed : messages.aside.empty;
  return (
    <section
      aria-label={messages.aside.heading}
      className="psb-drawer-panel"
      data-psb="diagnostics-panel"
    >
      <div>
        <button
          className="psb-button psb-button--secondary"
          data-psb="run-check"
          disabled={props.checking}
          onClick={props.onRunCheck}
          type="button"
        >
          {props.checking ? messages.aside.checking : messages.aside.runCheck}
        </button>
      </div>
      {props.items.length === 0 ? (
        <p className="psb-drawer-note">{emptyCopy}</p>
      ) : (
        <DiagnosisList items={props.items} />
      )}
    </section>
  );
}

export interface DiagnosticsTriggerProps {
  readonly items: readonly DiagnosisView[];
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly hasChecked?: boolean;
  readonly checking?: boolean;
  readonly checkError?: boolean;
  readonly variant?: 'sidebar' | 'topbar';
}

export type CheckTriggerTone = 'neutral' | 'success' | 'warning' | 'danger';
export type CheckTriggerState = 'idle' | 'checking' | 'pass' | 'warning' | 'blocked' | 'error';

function resolveTriggerSummary(props: DiagnosticsTriggerProps): {
  readonly label: string;
  readonly tone: CheckTriggerTone;
  readonly state: CheckTriggerState;
} {
  if (props.checking === true) {
    return { label: messages.status.checking, tone: 'neutral', state: 'checking' };
  }
  const counts: Record<(typeof SEVERITIES)[number], number> = {
    error: 0,
    warning: 0,
    info: 0,
  };
  for (const item of props.items) {
    counts[item.severity] += 1;
  }
  if (counts.error > 0) {
    return {
      label: interpolate(messages.status.blocked, { count: counts.error }),
      tone: 'danger',
      state: 'blocked',
    };
  }
  const noticeCount = counts.warning + counts.info;
  if (noticeCount > 0) {
    return {
      label: interpolate(messages.status.warnings, { count: noticeCount }),
      tone: 'warning',
      state: 'warning',
    };
  }
  if (props.checkError === true) {
    return { label: messages.status.error, tone: 'danger', state: 'error' };
  }
  if (props.hasChecked === true) {
    return { label: messages.status.pass, tone: 'success', state: 'pass' };
  }
  return { label: messages.status.idle, tone: 'neutral', state: 'idle' };
}

/** 顶栏 / 侧栏通用检查状态入口：点击开关诊断抽屉。 */
export function DiagnosticsTrigger(props: DiagnosticsTriggerProps): ReactElement {
  useUiLanguage();
  const { variant = 'sidebar' } = props;
  const summary = resolveTriggerSummary(props);
  const counts: Record<(typeof SEVERITIES)[number], number> = {
    error: 0,
    warning: 0,
    info: 0,
  };
  for (const item of props.items) {
    counts[item.severity] += 1;
  }
  const total = props.items.length;
  if (variant === 'topbar') {
    const showAlertDot = summary.tone === 'warning' || summary.tone === 'danger';
    const dotTone = summary.tone === 'danger' ? 'danger' : 'warn';
    return (
      <Tooltip content={summary.label}>
        <button
          aria-controls={DIAGNOSTICS_DRAWER_ID}
          aria-expanded={props.open}
          aria-label={summary.label}
          className="psb-topbar-icon-btn icon-btn psb-topbar-check-btn"
          data-check-state={summary.state}
          data-psb="drawer-trigger"
          data-tone={summary.tone}
          onClick={props.onToggle}
          type="button"
        >
          <ClipboardCheckIcon size={16} />
          {showAlertDot ? (
            <span
              aria-hidden="true"
              className="status-dot psb-topbar-check-dot"
              data-tone={dotTone}
            />
          ) : null}
          <span className="psb-sr-only">{summary.label}</span>
        </button>
      </Tooltip>
    );
  }

  return (
    <button
      aria-controls={DIAGNOSTICS_DRAWER_ID}
      aria-expanded={props.open}
      className="psb-status-button"
      data-check-state={summary.state}
      data-psb="drawer-trigger"
      data-tone={summary.tone}
      onClick={props.onToggle}
      type="button"
    >
      <span>{summary.label}</span>
      {total > 0 ? (
        <span aria-hidden="true" className="psb-status-dots">
          {SEVERITIES.filter((severity) => counts[severity] > 0).map((severity) => (
            <span className="psb-status-dot" data-severity={severity} key={severity} />
          ))}
        </span>
      ) : null}
    </button>
  );
}
