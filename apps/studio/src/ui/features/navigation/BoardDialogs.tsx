/**
 * 动线白板弹窗与抽屉（全站页脚编辑 + 顶部菜单顺序/多语言标签抽屉）：
 * 复用 `navigation-model.ts` 纯函数，提供完整 `.lock` 只读保护、多语言切换与错误回显。
 */
import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { ConfirmDialog, InlineAlert, Select, SideDialog } from '@psb/ui-kit';

import {
  errorKindLabels,
  interpolate,
  messages,
  pickText,
  useUiLanguage,
  type Locale,
} from '../../app/messages.js';
import type { StudioClient } from '../../data/client.js';
import type { PageSummaryView, ProjectView, SiteView } from '../../data/types.js';
import { boardText } from '../page-editor/board-messages.js';
import {
  addEntry,
  buildNavigationPatch,
  isNavigationDirty,
  moveEntryTo,
  readNavigationDraft,
  removeEntryAt,
  updateEntryLabel,
} from './navigation-model.js';
import type { NavigationEntryDraft } from './navigation-model.js';

const REMOVE_NAV_CONFIRM_TEXT: Readonly<Record<Locale, string>> = {
  'zh-CN': '移除「{title}」？',
  'zh-TW': '移除「{title}」？',
  en: 'Remove "{title}"?',
  ja: '「{title}」を削除しますか？',
};

function cleanFooterDraft(
  source: Readonly<Record<string, unknown>> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(source ?? {})) {
    if (typeof v === 'string') {
      out[k] = v;
    }
  }
  return out;
}

function sameStringRecord(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if ((left[key] ?? '').trim() !== (right[key] ?? '').trim()) {
      return false;
    }
  }
  return true;
}

/** 全站页脚版权说明编辑弹框（支持多语言）。 */
export function SiteFooterDialog(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly client: StudioClient;
  readonly site: SiteView | undefined;
  readonly sourceLocale: string;
  readonly locales: readonly string[];
  readonly readOnly: boolean;
  readonly onSaved: () => Promise<void> | void;
  readonly onDirtyChange?: (dirty: boolean) => void;
}): ReactElement | null {
  const lang = useUiLanguage();
  const bt = boardText(lang);
  const [initialFooter, setInitialFooter] = useState<Readonly<Record<string, string>>>(() =>
    cleanFooterDraft(props.site?.footer),
  );
  const [draftFooter, setDraftFooter] = useState<Record<string, string>>(() =>
    cleanFooterDraft(props.site?.footer),
  );
  const [activeLocale, setActiveLocale] = useState(props.sourceLocale);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{
    readonly tone: 'info' | 'danger';
    readonly text: string;
  } | null>(null);
  const submittingRef = useRef(false);
  const aliveRef = useRef(true);
  const onDirtyChangeRef = useRef(props.onDirtyChange);

  const isDirty = props.open && !sameStringRecord(draftFooter, initialFooter);

  useEffect(() => {
    onDirtyChangeRef.current = props.onDirtyChange;
  }, [props.onDirtyChange]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      onDirtyChangeRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    onDirtyChangeRef.current?.(isDirty);
  }, [isDirty]);

  if (!props.open) return null;

  const updateFooterLocale = (locale: string, value: string): void => {
    setDraftFooter((prev) => ({ ...prev, [locale]: value }));
  };

  const handleSave = async (): Promise<void> => {
    if (props.readOnly || props.site === undefined || submittingRef.current) return;
    submittingRef.current = true;
    setSaving(true);
    setNote(null);
    const cleaned: Record<string, string> = {};
    for (const [loc, val] of Object.entries(draftFooter)) {
      if (val.trim() !== '') {
        cleaned[loc] = val;
      }
    }
    try {
      const res = await props.client.save({
        kind: 'project',
        id: 'project.json',
        patch: { site: { footer: cleaned } },
      });
      if (!aliveRef.current) return;
      if (!res.ok) {
        setNote({
          tone: 'danger',
          text: `${bt.boardSaveFailAlert} (${errorKindLabels[res.errorKind] ?? res.errorKind})`,
        });
        return;
      }
      setInitialFooter(cleaned);
      setDraftFooter(cleaned);
      setNote({ tone: 'info', text: bt.footerSaved });
      await props.onSaved();
    } catch {
      if (aliveRef.current) {
        setNote({ tone: 'danger', text: bt.boardSaveFailAlert });
      }
    } finally {
      submittingRef.current = false;
      if (aliveRef.current) {
        setSaving(false);
      }
    }
  };

  return (
    <SideDialog
      closeLabel={messages.pages.builder.narrowClose}
      dataPsb="site-footer-dialog"
      onClose={() => {
        if (saving || submittingRef.current) return;
        props.onDirtyChange?.(false);
        props.onClose();
      }}
      open={props.open}
      title={bt.topbarSiteFooter}
    >
      <div className="psb-board-dialog-body">
        {props.locales.length > 1 ? (
          <div className="psb-inline-row">
            {props.locales.map((loc) => (
              <button
                aria-pressed={activeLocale === loc}
                className="psb-button psb-button--subtle psb-button--sm"
                disabled={saving}
                key={loc}
                onClick={() => setActiveLocale(loc)}
                type="button"
              >
                {loc}
              </button>
            ))}
          </div>
        ) : null}
        <label className="psb-block-field">
          <span>{bt.footerSummaryLabel}</span>
          <input
            className="psb-input"
            data-psb="site-footer-input"
            disabled={props.readOnly || saving}
            onChange={(event) => updateFooterLocale(activeLocale, event.target.value)}
            placeholder={bt.footerPlaceholder}
            value={draftFooter[activeLocale] ?? ''}
          />
        </label>
        {note === null ? null : note.tone === 'danger' ? (
          <InlineAlert title={note.text} tone="danger" />
        ) : (
          <p className="psb-builder-hint" role="status">
            {note.text}
          </p>
        )}
        <div className="psb-inline-row">
          <button
            className="psb-button psb-button--primary psb-button--sm"
            data-psb="site-footer-save"
            disabled={props.readOnly || saving || props.site === undefined}
            onClick={() => void handleSave()}
            type="button"
          >
            {bt.footerSave}
          </button>
          <a
            aria-disabled={saving ? 'true' : undefined}
            className="psb-button psb-button--subtle psb-button--sm"
            data-psb="site-footer-manage-links"
            href="#/settings"
            onClick={(event) => {
              if (saving || submittingRef.current) {
                event.preventDefault();
                return;
              }
              props.onDirtyChange?.(false);
              props.onClose();
            }}
          >
            {bt.footerLinksManage.replace('{count}', String(props.site?.footerLinks?.length ?? 0))}
          </a>
        </div>
      </div>
    </SideDialog>
  );
}

/** 顶部导航排序与多语言标签抽屉（复用 navigation-model.ts）。 */
export function NavOrderDrawer(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly client: StudioClient;
  readonly navigation: ProjectView['navigation'];
  readonly pages: readonly PageSummaryView[];
  readonly locales: readonly string[];
  readonly sourceLocale: string;
  readonly readOnly: boolean;
  readonly onSaved: () => Promise<void> | void;
  readonly onDirtyChange?: (dirty: boolean) => void;
}): ReactElement | null {
  const lang = useUiLanguage();
  const bt = boardText(lang);
  const navText = messages.navigationEditor;
  const [initialDraft] = useState<readonly NavigationEntryDraft[]>(() =>
    readNavigationDraft(props.navigation),
  );
  const [draft, setDraft] = useState<readonly NavigationEntryDraft[]>(() =>
    readNavigationDraft(props.navigation),
  );
  const [candidateId, setCandidateId] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deleteTargetIndex, setDeleteTargetIndex] = useState<number | null>(null);
  const submittingRef = useRef(false);
  const aliveRef = useRef(true);
  const onDirtyChangeRef = useRef(props.onDirtyChange);

  const isDirty = props.open && isNavigationDirty(draft, initialDraft);

  useEffect(() => {
    onDirtyChangeRef.current = props.onDirtyChange;
  }, [props.onDirtyChange]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      onDirtyChangeRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    onDirtyChangeRef.current?.(isDirty);
  }, [isDirty]);

  if (!props.open) return null;

  const updateDraft = (
    updater: (cur: readonly NavigationEntryDraft[]) => readonly NavigationEntryDraft[],
  ): void => {
    setDraft((cur) => updater(cur));
  };

  const pageMap = new Map(props.pages.map((p) => [p.id, p] as const));
  const usedIds = new Set(draft.map((d) => d.pageId));
  const candidates = props.pages.filter(
    (p) => p.kind !== 'detail-preset' && !p.withdrawn && !usedIds.has(p.id),
  );

  const handleSave = async (): Promise<void> => {
    if (props.readOnly || submittingRef.current) return;
    submittingRef.current = true;
    setSaving(true);
    setErrorMsg(null);
    const fallbackTitles: Record<string, string> = {};
    for (const p of props.pages) {
      fallbackTitles[p.id] = p.title;
    }
    const patchNav = buildNavigationPatch(draft, {
      sourceLocale: props.sourceLocale,
      fallbackTitles,
    });
    try {
      const res = await props.client.save({
        kind: 'project',
        id: 'project.json',
        patch: { navigation: patchNav },
      });
      if (!aliveRef.current) return;
      if (!res.ok) {
        setErrorMsg(`${navText.saveFailed} (${errorKindLabels[res.errorKind] ?? res.errorKind})`);
        return;
      }
      props.onDirtyChange?.(false);
      await props.onSaved();
      if (aliveRef.current) {
        props.onClose();
      }
    } catch {
      if (aliveRef.current) {
        setErrorMsg(navText.saveFailed);
      }
    } finally {
      submittingRef.current = false;
      if (aliveRef.current) {
        setSaving(false);
      }
    }
  };

  return (
    <SideDialog
      closeLabel={messages.pages.builder.narrowClose}
      dataPsb="board-nav-order-drawer"
      onClose={() => {
        if (saving || submittingRef.current) return;
        props.onDirtyChange?.(false);
        props.onClose();
      }}
      open={props.open}
      title={bt.boardNavOrderDrawerTitle}
    >
      <div className="psb-board-dialog-body">
        {draft.length === 0 ? (
          <p className="psb-builder-hint">{navText.emptyDescription}</p>
        ) : (
          <ol className="psb-board-nav-drawer-list">
            {draft.map((entry, index) => {
              const page = pageMap.get(entry.pageId);
              const title = page?.title ?? entry.pageId;
              return (
                <li className="psb-board-nav-drawer-item" key={entry.pageId}>
                  <div className="psb-board-nav-drawer-head">
                    <span>
                      <strong>{index + 1}.</strong> {title}
                    </span>
                    <div className="psb-inline-row">
                      <button
                        className="psb-button psb-button--subtle psb-button--sm"
                        disabled={
                          props.readOnly ||
                          saving ||
                          index === 0 ||
                          page?.kind === 'home' ||
                          (index === 1 && pageMap.get(draft[0]?.pageId ?? '')?.kind === 'home')
                        }
                        onClick={() => updateDraft((cur) => moveEntryTo(cur, index, index - 1))}
                        type="button"
                      >
                        {navText.moveUp}
                      </button>
                      <button
                        className="psb-button psb-button--subtle psb-button--sm"
                        disabled={
                          props.readOnly ||
                          saving ||
                          index === draft.length - 1 ||
                          page?.kind === 'home'
                        }
                        onClick={() => updateDraft((cur) => moveEntryTo(cur, index, index + 1))}
                        type="button"
                      >
                        {navText.moveDown}
                      </button>
                      <button
                        className="psb-button psb-button--subtle psb-button--sm"
                        disabled={props.readOnly || saving || page?.kind === 'home'}
                        onClick={() => setDeleteTargetIndex(index)}
                        type="button"
                      >
                        {navText.remove}
                      </button>
                    </div>
                  </div>
                  <div className="psb-board-nav-drawer-locales">
                    {props.locales.map((loc) => (
                      <label className="psb-block-field" key={loc}>
                        <span>{loc}</span>
                        <input
                          className="psb-input"
                          disabled={props.readOnly || saving}
                          onChange={(event) => {
                            const val = event.currentTarget.value;
                            updateDraft((cur) => updateEntryLabel(cur, index, loc, val));
                          }}
                          placeholder={title}
                          value={entry.label[loc] ?? ''}
                        />
                      </label>
                    ))}
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {candidates.length > 0 && !props.readOnly ? (
          <div className="psb-inline-row">
            <Select
              ariaLabel={navText.addChoose}
              dataPsb="board-nav-add-select"
              disabled={saving}
              onValueChange={(val) => setCandidateId(val)}
              options={candidates.map((p) => ({ value: p.id, label: p.title }))}
              placeholder={navText.addChoose}
              size="sm"
              value={candidateId === '' ? null : candidateId}
            />
            <button
              className="psb-button psb-button--secondary psb-button--sm"
              disabled={saving || candidateId === ''}
              onClick={() => {
                const chosen = pageMap.get(candidateId);
                if (!chosen) return;
                updateDraft((cur) => addEntry(cur, chosen.id, props.sourceLocale, chosen.title));
                setCandidateId('');
              }}
              type="button"
            >
              {navText.addLabel}
            </button>
          </div>
        ) : null}

        {errorMsg === null ? null : <InlineAlert title={errorMsg} tone="danger" />}

        <div className="psb-inline-row">
          <button
            className="psb-button psb-button--primary psb-button--sm"
            disabled={props.readOnly || saving}
            onClick={() => void handleSave()}
            type="button"
          >
            {navText.save}
          </button>
        </div>

        <ConfirmDialog
          cancelLabel={messages.pages.deleteCancel}
          confirmLabel={navText.remove}
          message={
            deleteTargetIndex === null
              ? ''
              : interpolate(pickText(REMOVE_NAV_CONFIRM_TEXT, lang), {
                  title: pageMap.get(draft[deleteTargetIndex]?.pageId ?? '')?.title ?? '',
                })
          }
          onCancel={() => setDeleteTargetIndex(null)}
          onConfirm={() => {
            if (deleteTargetIndex !== null) {
              updateDraft((cur) => removeEntryAt(cur, deleteTargetIndex));
            }
            setDeleteTargetIndex(null);
          }}
          open={deleteTargetIndex !== null}
          title={navText.remove}
        />
      </div>
    </SideDialog>
  );
}
