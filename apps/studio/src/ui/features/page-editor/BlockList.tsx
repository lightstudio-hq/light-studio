import { catalogBlockForInstance } from './block-editor-model.js';
import { useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { PageLayout } from '@psb/core-schema';
import { ConfirmDialog, GripIcon } from '@psb/ui-kit';
import { messages, useUiLanguage } from '../../app/messages.js';
import type { BlockManifestView } from './block-editor-model.js';
import { blockText, localizedName } from './block-editor-messages.js';
import { boardText, formatBoardMsg } from './board-messages.js';

export function BlockList(props: {
  readonly blocks: PageLayout['blocks'];
  readonly manifests: readonly BlockManifestView[];
  readonly locale: string;
  readonly selectedId: string | null;
  readonly disabled?: boolean;
  readonly onSelect: (id: string) => void;
  readonly onMove: (from: number, to: number) => void;
  readonly onRemove: (index: number) => void;
  readonly onDuplicate?: (index: number) => void;
}): ReactElement {
  const lang = useUiLanguage();
  const text = blockText(lang);
  const bt = boardText(lang);
  const duplicateLabel = messages.pages.builder.duplicate;
  const dragging = useRef<number | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<{
    readonly index: number;
    readonly label: string;
  } | null>(null);
  const disabled = props.disabled === true;

  return (
    <section aria-label={text.list}>
      <h2>{text.list}</h2>
      <p className="psb-hint" id="block-sort-instructions">
        {text.keyboard}
      </p>
      <ol className="psb-block-list" aria-describedby="block-sort-instructions">
        {props.blocks.map((block, index) => {
          const manifest = catalogBlockForInstance(props.manifests, block);
          const label =
            manifest === undefined ? block.blockId : localizedName(manifest.manifest.name, lang);
          const selected = props.selectedId === block.instanceId;
          return (
            <li
              key={block.instanceId}
              data-dragging={draggingIndex === index ? 'true' : undefined}
              data-selected={selected}
              draggable={!disabled}
              onDragStart={() => {
                if (disabled) return;
                dragging.current = index;
                setDraggingIndex(index);
              }}
              onDragOver={(event) => {
                if (!disabled) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (!disabled && dragging.current !== null && dragging.current !== index) {
                  props.onMove(dragging.current, index);
                }
                dragging.current = null;
                setDraggingIndex(null);
              }}
              onDragEnd={() => {
                dragging.current = null;
                setDraggingIndex(null);
              }}
            >
              <button
                type="button"
                id={'block-row-' + block.instanceId}
                className="psb-button psb-button--sm psb-block-select"
                aria-pressed={selected}
                onClick={() => props.onSelect(block.instanceId)}
                onKeyDown={(event) => {
                  if (disabled) return;
                  if (!event.ctrlKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) {
                    return;
                  }
                  const nextIndex = index + (event.key === 'ArrowUp' ? -1 : 1);
                  if (nextIndex < 0 || nextIndex >= props.blocks.length) {
                    return;
                  }
                  event.preventDefault();
                  props.onMove(index, nextIndex);
                }}
              >
                <span aria-hidden="true" className="psb-block-row-grip">
                  <GripIcon size={14} />
                </span>
                <span className="psb-block-row-num">{String(index + 1).padStart(2, '0')}</span>
                <span className="psb-block-row-label">{label}</span>
                {block.source === 'project' ? (
                  <span className="psb-block-origin" data-origin="project">
                    {text.originProject}
                  </span>
                ) : null}
              </button>
              <div className="psb-block-actions">
                <button
                  className="psb-button psb-button--subtle psb-button--sm"
                  type="button"
                  disabled={disabled || index === 0}
                  aria-label={text.up + ' ' + label}
                  onClick={() => props.onMove(index, index - 1)}
                >
                  {text.up}
                </button>
                <button
                  className="psb-button psb-button--subtle psb-button--sm"
                  type="button"
                  disabled={disabled || index === props.blocks.length - 1}
                  aria-label={text.down + ' ' + label}
                  onClick={() => props.onMove(index, index + 1)}
                >
                  {text.down}
                </button>
                {props.onDuplicate === undefined ? null : (
                  <button
                    className="psb-button psb-button--subtle psb-button--sm"
                    type="button"
                    disabled={disabled}
                    aria-label={duplicateLabel + ' ' + label}
                    onClick={() => props.onDuplicate?.(index)}
                  >
                    {duplicateLabel}
                  </button>
                )}
                <button
                  className="psb-button psb-button--danger psb-button--sm"
                  type="button"
                  disabled={disabled}
                  aria-label={text.remove + ' ' + label}
                  onClick={() => setConfirmRemove({ index, label })}
                >
                  {text.remove}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {props.blocks.length === 0 ? <p>{text.emptyPage}</p> : null}
      <ConfirmDialog
        cancelLabel={text.cancel}
        confirmLabel={bt.deleteBlockConfirmOk}
        message={
          confirmRemove === null
            ? ''
            : formatBoardMsg(bt.deleteBlockConfirmBody, { title: confirmRemove.label })
        }
        onCancel={() => setConfirmRemove(null)}
        onConfirm={() => {
          if (confirmRemove !== null && !disabled) {
            props.onRemove(confirmRemove.index);
          }
          setConfirmRemove(null);
        }}
        open={confirmRemove !== null}
        title={bt.deleteBlockConfirmTitle}
        tone="danger"
      />
    </section>
  );
}
