import { type ReactElement, useEffect, useRef, useState } from 'react';
import { ArrowRightIcon, CloseIcon } from '@psb/ui-kit';

import type { StudioClient } from '../../data/client.js';
import type { PageSummaryView } from '../../data/types.js';
import { errorKindLabels } from '../../app/messages.js';
import {
  appendBlock,
  installComposition,
  newBlockId,
  type BlockManifestView,
  type CompositionView,
} from '../page-editor/block-editor-model.js';
import { buildPagePatch, readPageDraft } from '../page-editor/page-editor-model.js';
import { ModalDialog } from './ModalDialog.js';
import type { TemplateLibraryCopy } from './template-library-messages.js';

export interface TargetPagePickerModalProps {
  readonly open: boolean;
  readonly mode: 'add-block' | 'replace-composition';
  readonly targetName: string;
  readonly targetBlock?: BlockManifestView;
  readonly variantId?: string;
  readonly targetComposition?: CompositionView;
  readonly allBlocks: readonly BlockManifestView[];
  readonly pages: readonly PageSummaryView[];
  readonly sourceLocale: string;
  readonly client: StudioClient;
  readonly copy: TemplateLibraryCopy;
  readonly onClose: () => void;
  readonly onApplied: (pageId: string) => void;
  readonly onRequestCreatePage: () => void;
  readonly onOpenPage: (pageId: string) => void;
}

export function TargetPagePickerModal(props: TargetPagePickerModalProps): ReactElement | null {
  const { open, mode, targetName, pages, client, copy, onClose } = props;
  const [busyPageId, setBusyPageId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [donePage, setDonePage] = useState<{ id: string; title: string } | null>(null);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  if (!open) return null;

  const editablePages = pages.filter((page) => !page.withdrawn);

  const handleClose = (): void => {
    if (busyPageId !== null) return;
    setBusyPageId(null);
    setErrorMsg(null);
    setDonePage(null);
    onClose();
  };

  const handlePickPage = async (page: PageSummaryView): Promise<void> => {
    if (busyPageId !== null) return;
    setBusyPageId(page.id);
    setErrorMsg(null);
    try {
      const res = await client.getPageContent(page.id);
      if (!aliveRef.current) return;
      if (!res.ok) {
        setErrorMsg(errorKindLabels[res.errorKind] ?? res.errorKind);
        setBusyPageId(null);
        return;
      }
      const draft = readPageDraft(res.value.frontmatter, props.sourceLocale);
      const baseLayout = draft.layout ?? {
        mode: 'blocks' as const,
        blocks: [],
        chrome: { navigation: 'neutral' as const, footer: 'neutral' as const },
      };

      let nextLayout = baseLayout;
      if (mode === 'add-block') {
        if (props.targetBlock === undefined) {
          setBusyPageId(null);
          return;
        }
        const chosenVariant =
          props.variantId ?? props.targetBlock.manifest.variants[0]?.id ?? 'default';
        nextLayout = appendBlock(baseLayout, props.targetBlock, chosenVariant, newBlockId);
      } else {
        if (props.targetComposition === undefined) {
          setBusyPageId(null);
          return;
        }
        const installed = installComposition(
          { ...baseLayout, blocks: [] },
          props.targetComposition,
          props.allBlocks,
          newBlockId,
        );
        nextLayout = {
          ...installed,
          originComposition: {
            id: props.targetComposition.compositionId,
            version: props.targetComposition.version,
            digest: props.targetComposition.digest,
          },
        };
      }

      const rawIntro = res.value.frontmatter['intro'];
      const introAll =
        typeof rawIntro === 'object' && rawIntro !== null && !Array.isArray(rawIntro)
          ? (rawIntro as Readonly<Record<string, unknown>>)
          : {};

      const patch = buildPagePatch(
        {
          ...draft,
          layout: nextLayout,
        },
        introAll,
        props.sourceLocale,
      );

      const saved = await client.savePage(page.id, patch);
      if (!aliveRef.current) return;
      if (!saved.ok) {
        setErrorMsg(errorKindLabels[saved.errorKind] ?? saved.errorKind);
        setBusyPageId(null);
        return;
      }

      setDonePage({ id: page.id, title: page.title });
      setBusyPageId(null);
      props.onApplied(page.id);
    } catch (err) {
      if (!aliveRef.current) return;
      setErrorMsg(err instanceof Error ? err.message : copy.loadError);
      setBusyPageId(null);
    }
  };

  const heading =
    mode === 'add-block' ? copy.pagePicker.titleAddBlock : copy.pagePicker.titleReplaceComposition;
  const subheading = (
    mode === 'add-block'
      ? copy.pagePicker.subtitleAddBlock
      : copy.pagePicker.subtitleReplaceComposition
  ).replace('{name}', targetName);

  return (
    <ModalDialog
      dismissDisabled={busyPageId !== null}
      open={open}
      onClose={handleClose}
      dataPsb="target-page-picker"
      className="tl-small-modal"
      titleId="tl-page-picker-title"
    >
      <div className="tl-modal-header">
        <div>
          <h2 id="tl-page-picker-title" className="tl-modal-title">
            {heading}
          </h2>
          <p className="tl-modal-subtitle">{subheading}</p>
        </div>
        <button
          type="button"
          className="tl-icon-btn tl-modal-close-btn"
          aria-label={copy.pagePicker.close}
          title={copy.pagePicker.close}
          data-psb="picker-close-btn"
          disabled={busyPageId !== null}
          onClick={handleClose}
        >
          <CloseIcon size={18} />
        </button>
      </div>

      <div className="tl-modal-body">
        {mode === 'replace-composition' ? (
          <div className="tl-notice tl-notice-warn" role="status">
            {copy.pagePicker.replaceWarning}
          </div>
        ) : null}

        {errorMsg !== null ? (
          <div className="tl-notice tl-notice-error" role="alert">
            {errorMsg}
          </div>
        ) : null}

        {donePage !== null ? (
          <div
            className="tl-notice tl-notice-success"
            data-psb="picker-success-banner"
            role="status"
          >
            <span>{copy.pagePicker.appliedSuccess.replace('{title}', donePage.title)}</span>
            <button
              type="button"
              className="tl-btn tl-btn-primary"
              data-psb="picker-open-page-btn"
              onClick={() => {
                const targetId = donePage.id;
                handleClose();
                props.onOpenPage(targetId);
              }}
            >
              {copy.pagePicker.goToPage}
            </button>
          </div>
        ) : null}

        {editablePages.length === 0 ? (
          <div className="tl-empty-state">{copy.pagePicker.emptyPages}</div>
        ) : (
          <ul className="tl-page-pick-list" data-psb="picker-pages-list">
            {editablePages.map((page) => {
              const badge =
                page.kind === 'home'
                  ? copy.pagePicker.homeBadge
                  : page.inNavigation
                    ? copy.pagePicker.navBadge
                    : copy.pagePicker.standaloneBadge;
              const isBusy = busyPageId === page.id;
              return (
                <li key={page.id}>
                  <button
                    type="button"
                    disabled={busyPageId !== null}
                    className="tl-page-pick-row"
                    data-psb={`picker-page-${page.id}`}
                    onClick={() => void handlePickPage(page)}
                  >
                    <span className="tl-page-pick-main">
                      <span className="tl-page-pick-title">{page.title || page.id}</span>
                      <span className="tl-badge">{badge}</span>
                    </span>
                    <span className="tl-page-pick-action">
                      {isBusy ? copy.pagePicker.applying : <ArrowRightIcon size={16} />}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <footer className="tl-modal-footer">
        <button
          type="button"
          className="tl-btn tl-btn-secondary"
          data-psb="picker-create-page-btn"
          disabled={busyPageId !== null}
          onClick={() => {
            handleClose();
            props.onRequestCreatePage();
          }}
        >
          + {copy.pagePicker.createPageAndAdd}
        </button>
        <button type="button" className="tl-btn tl-btn-ghost" onClick={handleClose}>
          {copy.pagePicker.close}
        </button>
      </footer>
    </ModalDialog>
  );
}
