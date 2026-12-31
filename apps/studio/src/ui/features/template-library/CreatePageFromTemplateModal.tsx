import { type FormEvent, type ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { RESERVED_ADDRESSES, checkAddressFormat } from '@psb/core-schema';
import { CloseIcon, Select, Tooltip } from '@psb/ui-kit';

import type { StudioClient } from '../../data/client.js';
import type { PageSummaryView, ProjectView } from '../../data/types.js';
import { errorKindLabels } from '../../app/messages.js';
import { addressIssue, slugifyTitle } from '../page-create/page-create-model.js';
import {
  appendBlock,
  installComposition,
  newBlockId,
  type BlockManifestView,
  type CompositionView,
} from '../page-editor/block-editor-model.js';
import { classifyBlockMajorCategory } from '../page-editor/block-catalog-filter.js';
import { buildPagePatch, readPageDraft } from '../page-editor/page-editor-model.js';
import { ModalDialog } from './ModalDialog.js';
import type { TemplateLibraryCopy } from './template-library-messages.js';

export type CreatableTemplateKind = 'gallery' | 'about' | 'custom';

export interface CreatePageFromTemplateModalProps {
  readonly open: boolean;
  readonly targetName: string;
  readonly targetBlock?: BlockManifestView;
  readonly variantId?: string;
  readonly targetComposition?: CompositionView;
  readonly allBlocks: readonly BlockManifestView[];
  readonly pages: readonly PageSummaryView[];
  readonly addresses: ProjectView['addresses'];
  readonly sourceLocale: string;
  readonly client: StudioClient;
  readonly copy: TemplateLibraryCopy;
  readonly onClose: () => void;
  readonly onCreated: (newPageId: string) => void;
}

const ALL_CREATABLE_KINDS: readonly CreatableTemplateKind[] = ['gallery', 'about', 'custom'];

function resolveCompatibleKinds(
  block: BlockManifestView | undefined,
  composition: CompositionView | undefined,
): readonly CreatableTemplateKind[] {
  const allowed =
    composition !== undefined ? composition.recipe.pageKinds : block?.manifest.pageKinds;
  if (allowed === undefined || allowed.length === 0) {
    return ALL_CREATABLE_KINDS;
  }
  return ALL_CREATABLE_KINDS.filter((kind) => allowed.includes(kind));
}

function inferDefaultKind(
  block: BlockManifestView | undefined,
  composition: CompositionView | undefined,
  compatibleKinds: readonly CreatableTemplateKind[],
): CreatableTemplateKind | null {
  const preferred: CreatableTemplateKind = (() => {
    if (composition !== undefined) {
      if (composition.recipe.pageKinds.includes('about')) return 'about';
      if (composition.recipe.pageKinds.includes('gallery')) return 'gallery';
      return 'custom';
    }
    if (block !== undefined) {
      if (block.manifest.category === 'about') return 'about';
      const major = classifyBlockMajorCategory(block);
      if (major === 'gallery' || major === 'opening') return 'gallery';
      return 'custom';
    }
    return 'gallery';
  })();
  if (compatibleKinds.includes(preferred)) {
    return preferred;
  }
  return compatibleKinds[0] ?? null;
}

function nextUniqueSlug(baseSlug: string, takenSet: ReadonlySet<string>): string {
  const cleanBase = checkAddressFormat(baseSlug) && !baseSlug.includes('/') ? baseSlug : 'new-page';
  const firstSegment = (cleanBase.split('/')[0] ?? '').toLowerCase();
  if (
    !takenSet.has(cleanBase.toLowerCase()) &&
    !RESERVED_ADDRESSES.some((word) => word.toLowerCase() === firstSegment)
  ) {
    return cleanBase;
  }
  let suffix = 2;
  while (suffix < 999) {
    const candidate = `${cleanBase}-${suffix}`;
    if (!takenSet.has(candidate)) {
      return candidate;
    }
    suffix += 1;
  }
  return `${cleanBase}-${Date.now()}`;
}

function CreatePageForm(
  props: Omit<CreatePageFromTemplateModalProps, 'open'> & {
    readonly onBusyChange?: (busy: boolean) => void;
  },
): ReactElement {
  const { targetName, pages, addresses, sourceLocale, client, copy, onClose } = props;

  const takenAddresses = useMemo(
    () => new Set<string>(Object.values(addresses[sourceLocale] ?? {}).map((v) => v.toLowerCase())),
    [addresses, sourceLocale],
  );
  const takenAddressList = useMemo(() => Array.from(takenAddresses), [takenAddresses]);
  const compatibleKinds = useMemo(
    () => resolveCompatibleKinds(props.targetBlock, props.targetComposition),
    [props.targetBlock, props.targetComposition],
  );

  const initialTitle =
    targetName.trim() !== ''
      ? targetName.trim().slice(0, 20)
      : `${copy.createPageModal.defaultTitlePrefix} ${pages.length + 1}`;
  const initialLatin = slugifyTitle(initialTitle);
  const initialSlug = nextUniqueSlug(
    initialLatin !== '' ? initialLatin : `page-${pages.length + 1}`,
    takenAddresses,
  );

  const [title, setTitle] = useState(initialTitle);
  const [slug, setSlug] = useState(initialSlug);
  const [slugTouched, setSlugTouched] = useState(false);
  const [kind, setKind] = useState<CreatableTemplateKind | null>(() =>
    inferDefaultKind(props.targetBlock, props.targetComposition, compatibleKinds),
  );
  const [inNavigation, setInNavigation] = useState<boolean>(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const trimmedSlug = slug.trim().toLowerCase();
  const slugIssue =
    trimmedSlug === '' ? 'empty' : addressIssue(trimmedSlug, takenAddressList, { isChild: false });
  let slugError: string | null = null;
  if (slugIssue === 'empty') {
    slugError = copy.createPageModal.slugRequired;
  } else if (slugIssue === 'format') {
    slugError = copy.createPageModal.slugInvalid;
  } else if (slugIssue === 'reserved') {
    slugError = copy.createPageModal.slugReserved;
  } else if (slugIssue === 'taken') {
    slugError = copy.createPageModal.slugDuplicate;
  }

  const effectiveKind =
    kind !== null && compatibleKinds.includes(kind) ? kind : (compatibleKinds[0] ?? null);

  const handleTitleChange = (nextTitle: string): void => {
    setTitle(nextTitle);
    if (!slugTouched) {
      const derived = slugifyTitle(nextTitle);
      if (derived !== '') {
        setSlug(derived);
      }
    }
  };

  const aliveRef = useRef(true);
  const submittingRef = useRef(false);
  const onBusyChangeRef = useRef(props.onBusyChange);

  useEffect(() => {
    onBusyChangeRef.current = props.onBusyChange;
  }, [props.onBusyChange]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      onBusyChangeRef.current?.(false);
    };
  }, []);

  const updateBusy = (nextBusy: boolean): void => {
    setBusy(nextBusy);
    onBusyChangeRef.current?.(nextBusy);
  };

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (
      submittingRef.current ||
      busy ||
      title.trim() === '' ||
      slugError !== null ||
      effectiveKind === null
    ) {
      return;
    }
    submittingRef.current = true;
    updateBusy(true);
    setErrorMsg(null);
    let createdPageId: string | null = null;

    const rollbackOrphanPage = async (): Promise<void> => {
      if (createdPageId === null) return;
      const toDelete = createdPageId;
      createdPageId = null;
      await client.deletePage(toDelete).catch(() => undefined);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('psb:state-changed'));
      }
    };

    try {
      const created = await client.createPage({
        kind: effectiveKind,
        title: title.trim(),
        address: trimmedSlug,
        inNavigation,
      });
      if (!aliveRef.current) return;
      if (!created.ok) {
        setErrorMsg(errorKindLabels[created.errorKind] ?? created.errorKind);
        return;
      }

      const newPageId = created.value.id;
      createdPageId = newPageId;

      if (props.targetBlock !== undefined || props.targetComposition !== undefined) {
        const contentRes = await client.getPageContent(newPageId);
        if (!contentRes.ok) {
          await rollbackOrphanPage();
          if (aliveRef.current) {
            setErrorMsg(errorKindLabels[contentRes.errorKind] ?? contentRes.errorKind);
          }
          return;
        }
        const draft = readPageDraft(contentRes.value.frontmatter, sourceLocale);
        if (draft.layout === undefined) {
          await rollbackOrphanPage();
          if (aliveRef.current) {
            setErrorMsg(copy.pagePicker.nonV2Unsupported);
          }
          return;
        }
        const baseLayout = draft.layout;
        let nextLayout = baseLayout;
        if (props.targetBlock !== undefined) {
          const chosenVariant =
            props.variantId ?? props.targetBlock.manifest.variants[0]?.id ?? 'default';
          nextLayout = appendBlock(baseLayout, props.targetBlock, chosenVariant, newBlockId);
        } else if (props.targetComposition !== undefined) {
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

        const rawIntro = contentRes.value.frontmatter['intro'];
        const introAll =
          typeof rawIntro === 'object' && rawIntro !== null && !Array.isArray(rawIntro)
            ? (rawIntro as Readonly<Record<string, unknown>>)
            : {};

        const saved = await client.savePage(
          newPageId,
          buildPagePatch({ ...draft, layout: nextLayout }, introAll, sourceLocale),
        );
        if (!saved.ok) {
          await rollbackOrphanPage();
          if (aliveRef.current) {
            setErrorMsg(errorKindLabels[saved.errorKind] ?? saved.errorKind);
          }
          return;
        }
      }

      createdPageId = null;
      if (aliveRef.current) {
        props.onCreated(newPageId);
      }
    } catch (err) {
      await rollbackOrphanPage();
      if (aliveRef.current) {
        setErrorMsg(err instanceof Error ? err.message : copy.loadError);
      }
    } finally {
      submittingRef.current = false;
      if (aliveRef.current) {
        updateBusy(false);
      }
    }
  };

  return (
    <form onSubmit={(event) => void handleSubmit(event)}>
      <div className="tl-modal-header">
        <div>
          <h2 id="tl-create-page-title" className="tl-modal-title">
            {copy.createPageModal.title}
          </h2>
          <p className="tl-modal-subtitle">
            {copy.createPageModal.subtitle.replace('{name}', targetName)}
          </p>
        </div>
        <Tooltip content={copy.pagePicker.close}>
          <button
            type="button"
            className="tl-icon-btn tl-icon-btn--framed tl-modal-close-btn"
            aria-label={copy.pagePicker.close}
            disabled={busy}
            onClick={() => {
              if (!busy) onClose();
            }}
          >
            <CloseIcon size={16} />
          </button>
        </Tooltip>
      </div>

      <div className="tl-modal-body tl-form-stack">
        {errorMsg !== null ? (
          <div className="tl-notice tl-notice-error" role="alert">
            {errorMsg}
          </div>
        ) : null}

        <label className="tl-field">
          <span className="tl-field-label">{copy.createPageModal.pageTitleLabel}</span>
          <input
            type="text"
            className="tl-input"
            data-psb="create-page-title-input"
            disabled={busy}
            placeholder={copy.createPageModal.pageTitlePlaceholder}
            value={title}
            maxLength={20}
            required
            onChange={(event) => handleTitleChange(event.target.value)}
          />
        </label>

        <label className="tl-field">
          <span className="tl-field-label">{copy.createPageModal.slugLabel}</span>
          <input
            type="text"
            className="tl-input"
            data-psb="create-page-slug-input"
            disabled={busy}
            value={slug}
            required
            onChange={(event) => {
              setSlugTouched(true);
              setSlug(event.target.value.toLowerCase());
            }}
          />
          <span className={`tl-field-hint ${slugError !== null ? 'is-error' : ''}`}>
            {slugError ?? copy.createPageModal.slugHint}
          </span>
        </label>

        <div className="tl-field">
          <span className="tl-field-label">{copy.createPageModal.kindLabel}</span>
          {compatibleKinds.length === 0 ? (
            <div className="tl-notice tl-notice-warn" role="alert">
              {copy.createPageModal.incompatibleKindNotice}
            </div>
          ) : (
            <Select
              ariaLabel={copy.createPageModal.kindLabel}
              dataPsb="create-page-kind-select"
              disabled={busy}
              onValueChange={(nextKind) => setKind(nextKind as CreatableTemplateKind)}
              options={compatibleKinds.map((entry) => ({
                value: entry,
                label:
                  entry === 'gallery'
                    ? copy.createPageModal.kindGallery
                    : entry === 'about'
                      ? copy.createPageModal.kindAbout
                      : copy.createPageModal.kindCustom,
              }))}
              value={effectiveKind ?? ''}
            />
          )}
        </div>

        <fieldset className="tl-field tl-placement-fieldset" disabled={busy}>
          <legend className="tl-field-label">{copy.createPageModal.placementLabel}</legend>
          <div className="tl-placement-options">
            <label
              className={`tl-placement-option ${inNavigation ? 'is-selected' : ''}`}
              data-psb="create-page-placement-nav"
            >
              <input
                type="radio"
                name="tl-page-placement"
                checked={inNavigation}
                onChange={() => setInNavigation(true)}
              />
              <span className="tl-placement-copy">
                <strong>{copy.createPageModal.placementNav}</strong>
              </span>
            </label>

            <label
              className={`tl-placement-option ${!inNavigation ? 'is-selected' : ''}`}
              data-psb="create-page-placement-standalone"
            >
              <input
                type="radio"
                name="tl-page-placement"
                checked={!inNavigation}
                onChange={() => setInNavigation(false)}
              />
              <span className="tl-placement-copy">
                <strong>{copy.createPageModal.placementStandalone}</strong>
              </span>
            </label>
          </div>
        </fieldset>
      </div>

      <footer className="tl-modal-footer">
        <button type="button" className="tl-btn tl-btn-secondary" disabled={busy} onClick={onClose}>
          {copy.createPageModal.cancel}
        </button>
        <button
          type="submit"
          className="tl-btn tl-btn-primary"
          data-psb="create-page-submit-btn"
          disabled={busy || title.trim() === '' || slugError !== null || effectiveKind === null}
        >
          {busy ? copy.createPageModal.creating : copy.createPageModal.submit}
        </button>
      </footer>
    </form>
  );
}

export function CreatePageFromTemplateModal(
  props: CreatePageFromTemplateModalProps,
): ReactElement | null {
  const { open, onClose, ...rest } = props;
  const [submitting, setSubmitting] = useState(false);
  if (!open) return null;

  const formKey = `${props.targetName}:${props.targetBlock?.blockId ?? ''}:${props.targetComposition?.compositionId ?? ''}`;

  return (
    <ModalDialog
      dismissDisabled={submitting}
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      dataPsb="create-page-from-template"
      className="tl-small-modal"
      titleId="tl-create-page-title"
    >
      <CreatePageForm key={formKey} onBusyChange={setSubmitting} onClose={onClose} {...rest} />
    </ModalDialog>
  );
}
