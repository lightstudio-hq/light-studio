/**
 * SaveDock——编辑类页面的吸底保存条。
 *
 * 状态文案由页面拼好（未保存 / 保存中 / 已保存 HH:mm / 保存失败），本组件只
 * 负责语义、主按钮禁用与 `Ctrl/Cmd+S`；保存中重复按键不会再触发回调。
 * 状态位是 `role="status"`，保存失败摘要用 `role="alert"`，两者都不抢焦点。
 */
import type { ReactElement, ReactNode } from 'react';
import { useEffect } from 'react';

import { CheckIcon } from './icons.js';

export type SaveDockState = 'dirty' | 'saving' | 'saved' | 'failed';

export interface SaveShortcutEvent {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

/** Ctrl+S / Cmd+S，排除 Alt、Shift 组合与其它键。 */
export function isSaveShortcut(event: SaveShortcutEvent): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 's'
  );
}

export interface SaveDockProps {
  readonly state: SaveDockState;
  readonly message: string;
  readonly saveLabel: string;
  readonly onSave: () => void;
  /** 失败摘要；需要列 schema issues 时可传节点，容器负责语义（`role="alert"`）。 */
  readonly error?: ReactNode;
  readonly actions?: ReactNode;
  readonly saveDisabled?: boolean;
  readonly shortcutLabel?: string;
  /** 宿主页面已有的测试定位（页面保存按钮同时保留 `data-psb`）。 */
  readonly saveTestId?: string;
}

export function SaveDock(props: SaveDockProps): ReactElement {
  const { onSave, saveDisabled, state } = props;
  const blocked = state === 'saving' || saveDisabled === true;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        !isSaveShortcut(event)
      ) {
        return;
      }
      event.preventDefault();
      if (!blocked && !event.repeat) {
        onSave();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [blocked, onSave]);

  return (
    <div className="psb-save-dock" data-psb="save-dock" data-state={state}>
      <div className="psb-save-dock-main">
        <p
          aria-busy={state === 'saving' ? 'true' : undefined}
          aria-live="polite"
          className="psb-save-dock-status"
          data-psb="save-dock-status"
          role="status"
        >
          {state === 'saved' ? (
            <CheckIcon className="psb-save-dock-check" size={14} />
          ) : (
            <span aria-hidden="true" className="psb-save-dock-dot" />
          )}
          <span>{props.message}</span>
          {props.shortcutLabel === undefined ? null : (
            <kbd className="psb-save-dock-shortcut">{props.shortcutLabel}</kbd>
          )}
        </p>
        {props.error === undefined ? null : (
          <div className="psb-save-dock-error" role="alert">
            {props.error}
          </div>
        )}
      </div>
      <div className="psb-save-dock-actions">
        {props.actions}
        <button
          aria-busy={state === 'saving' ? 'true' : undefined}
          className="psb-button psb-button--primary"
          data-psb="save-dock-save"
          data-testid={props.saveTestId}
          disabled={blocked}
          onClick={onSave}
          type="button"
        >
          {props.saveLabel}
        </button>
      </div>
    </div>
  );
}
