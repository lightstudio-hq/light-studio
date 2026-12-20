/**
 * EmptyState——空态占位：列表为空、未导入照片等场景的引导。
 *
 * `icon` 与 `action` 是调用方放入的节点（本包不提供图标 / 按钮组件，
 * 避免造第二个行为层）；`compact` 用于表格内嵌的空态，收紧垂直间距。
 */
import type { ReactElement, ReactNode } from 'react';

export interface EmptyStateProps {
  readonly title: string;
  readonly description?: string;
  readonly action?: ReactNode;
  readonly icon?: ReactNode;
  readonly compact?: boolean;
}

export function EmptyState(props: EmptyStateProps): ReactElement {
  return (
    <div
      className="psb-empty-state"
      data-compact={props.compact === true ? 'true' : undefined}
      data-psb="empty-state"
    >
      {props.icon === undefined ? null : (
        <div aria-hidden="true" className="psb-empty-state-icon" data-psb="empty-state-icon">
          {props.icon}
        </div>
      )}
      <h2 className="psb-empty-state-title">{props.title}</h2>
      {props.description !== undefined && props.description.trim().length > 0 ? (
        <p className="psb-empty-state-description">{props.description}</p>
      ) : null}
      {props.action === undefined ? null : (
        <div className="psb-empty-state-action" data-psb="empty-state-action">
          {props.action}
        </div>
      )}
    </div>
  );
}
