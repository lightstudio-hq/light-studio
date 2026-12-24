/**
 * InlineAlert——页内提示条（信息 / 成功 / 警告 / 危险）。
 *
 * 默认播报角色按语义选取：danger 用 `alert` 打断，其余用 `status`；
 * 只读提示这类「危险样式但非即时错误」的场景可用 `role` 显式覆盖。
 */
import type { ReactElement, ReactNode } from 'react';

import { AlertCircleIcon, AlertTriangleIcon, CheckCircleIcon, InfoIcon } from './icons.js';

export type InlineAlertTone = 'info' | 'success' | 'warning' | 'danger';

export interface InlineAlertProps {
  readonly tone?: InlineAlertTone;
  readonly title?: string;
  readonly children?: ReactNode;
  readonly action?: ReactNode;
  readonly role?: 'status' | 'alert';
}

function renderToneIcon(tone: InlineAlertTone): ReactElement {
  switch (tone) {
    case 'success':
      return <CheckCircleIcon className="psb-inline-alert-icon" size={16} />;
    case 'warning':
      return <AlertTriangleIcon className="psb-inline-alert-icon" size={16} />;
    case 'danger':
      return <AlertCircleIcon className="psb-inline-alert-icon" size={16} />;
    case 'info':
      return <InfoIcon className="psb-inline-alert-icon" size={16} />;
  }
}

export function InlineAlert(props: InlineAlertProps): ReactElement {
  const tone = props.tone ?? 'info';
  return (
    <div
      className="psb-inline-alert"
      data-psb="inline-alert"
      data-tone={tone}
      role={props.role ?? (tone === 'danger' ? 'alert' : 'status')}
    >
      {renderToneIcon(tone)}
      <div className="psb-inline-alert-content">
        {props.title === undefined ? null : (
          <p className="psb-inline-alert-title" data-psb="inline-alert-title">
            {props.title}
          </p>
        )}
        {props.children === undefined ? null : (
          <div className="psb-inline-alert-text">{props.children}</div>
        )}
      </div>
      {props.action === undefined ? null : (
        <div className="psb-inline-alert-action" data-psb="inline-alert-action">
          {props.action}
        </div>
      )}
    </div>
  );
}
