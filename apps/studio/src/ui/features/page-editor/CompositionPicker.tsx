import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { ArrowRightIcon, EyeIcon, Tooltip } from '@psb/ui-kit';
import { useUiLanguage } from '../../app/messages.js';
import type { CompositionView } from './block-editor-model.js';
import { blockText, localizedName } from './block-editor-messages.js';

export function CompositionPicker(props: {
  readonly compositions: readonly CompositionView[];
  readonly locale: string;
  readonly blockCount: number;
  readonly disabled?: boolean;
  readonly currentBlocks?: readonly string[];
  readonly onInstall: (composition: CompositionView, replace: boolean) => void;
  readonly onPreview?: (composition: CompositionView) => void;
}): ReactElement {
  const lang = useUiLanguage();
  const [pending, setPending] = useState<CompositionView | null>(null);
  const text = blockText(lang);
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const disabled = props.disabled === true;
  const [prevDisabled, setPrevDisabled] = useState(disabled);
  if (prevDisabled !== disabled) {
    setPrevDisabled(disabled);
    if (disabled && pending !== null) {
      setPending(null);
    }
  }
  useEffect(() => {
    if (pending === null || dialog.current === null) return;
    const element = dialog.current;
    if (!element.open && typeof element.showModal === 'function') {
      element.showModal();
    }
    cancel.current?.focus();
  }, [pending]);
  return (
    <section aria-label={text.compositions} className="psb-composition-picker">
      <h2>{text.compositions}</h2>
      {props.compositions.length === 0 ? (
        <p>{text.emptyCompositions}</p>
      ) : (
        <ul className="psb-composition-list">
          {props.compositions.map((composition) => (
            <li className="psb-composition-item" key={composition.compositionId}>
              <div className="psb-composition-head">
                <span className="psb-composition-name">
                  {localizedName(composition.recipe.name, lang)}
                </span>
                <span className="psb-composition-count">
                  {composition.recipe.entries.length} {text.blocks}
                </span>
              </div>
              <div className="psb-composition-actions">
                {props.onPreview === undefined ? null : (
                  <Tooltip content={text.previewComposition}>
                    <button
                      aria-label={`${text.previewComposition}: ${localizedName(composition.recipe.name, lang)}`}
                      className="psb-button psb-button--subtle psb-button--sm psb-composition-preview-btn"
                      data-psb={`composition-preview-${composition.compositionId}`}
                      onClick={() => props.onPreview?.(composition)}
                      type="button"
                    >
                      <EyeIcon size={14} />
                    </button>
                  </Tooltip>
                )}
                <button
                  className="psb-button psb-button--secondary psb-button--sm"
                  disabled={disabled}
                  type="button"
                  onClick={() => props.onInstall(composition, false)}
                >
                  {text.install}
                </button>
                {props.blockCount === 0 ? null : (
                  <button
                    className="psb-button psb-button--subtle psb-button--sm"
                    disabled={disabled}
                    type="button"
                    onClick={() => setPending(composition)}
                  >
                    {text.replaceComposition}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {pending === null ? null : (
        <dialog
          ref={dialog}
          role="alertdialog"
          aria-label={text.replaceComposition}
          onCancel={() => setPending(null)}
        >
          <p>{text.compositionDiff}</p>
          <p className="psb-composition-diff-count num">
            <span>{props.blockCount}</span>
            <ArrowRightIcon size={12} />
            <span>
              {pending.recipe.entries.length} {text.blocks}
            </span>
          </p>
          <div className="psb-composition-dialog-actions">
            <button
              className="psb-button psb-button--primary psb-button--sm"
              disabled={disabled}
              type="button"
              onClick={() => {
                if (!disabled) {
                  props.onInstall(pending, true);
                }
                setPending(null);
              }}
            >
              {text.confirmComposition}
            </button>
            <button
              className="psb-button psb-button--secondary psb-button--sm"
              ref={cancel}
              type="button"
              onClick={() => setPending(null)}
            >
              {text.cancel}
            </button>
          </div>
        </dialog>
      )}
    </section>
  );
}
