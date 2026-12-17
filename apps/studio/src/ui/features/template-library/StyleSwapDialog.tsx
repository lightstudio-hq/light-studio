import { type ReactElement, useState } from 'react';
import { pickLocalizedText } from '@psb/i18n';

import type { StudioClient } from '../../data/client.js';
import type {
  SiteTemplateSummaryView,
  SiteThemeView,
  StyleSwapModeView,
  StyleSwapPayload,
  StyleSwapRequest,
} from '../../data/types.js';
import type { Locale } from '../../app/messages.js';
import { errorKindLabels } from '../../app/messages.js';
import { SiteThemePanel } from '../../components/SiteThemePanel.js';
import { ModalDialog } from './ModalDialog.js';
import type { TemplateLibraryCopy } from './template-library-messages.js';

export interface StyleSwapDialogProps {
  readonly open: boolean;
  readonly initialTier?: StyleSwapModeView;
  readonly initialFamilyId?: string;
  readonly initialStarterId?: string;
  readonly currentFamilyId: string | null;
  readonly currentTheme: SiteThemeView | undefined;
  readonly availableFamilies: readonly string[];
  readonly starters: readonly SiteTemplateSummaryView[];
  readonly uiLang: Locale;
  readonly client: StudioClient;
  readonly copy: TemplateLibraryCopy;
  readonly readOnly?: boolean;
  readonly onClose: () => void;
  readonly onPreviewStarter?: (starter: SiteTemplateSummaryView) => void;
  readonly onSwapped: () => void;
}

function StyleSwapBody(props: Omit<StyleSwapDialogProps, 'open'>): ReactElement {
  const {
    initialTier = 'theme-only',
    initialFamilyId,
    initialStarterId,
    currentFamilyId,
    currentTheme,
    availableFamilies,
    starters,
    uiLang,
    client,
    copy,
    readOnly = false,
    onClose,
  } = props;

  const [tier, setTier] = useState<StyleSwapModeView>(initialTier);
  const [themeDraft, setThemeDraft] = useState<SiteThemeView>(currentTheme ?? {});
  const [targetFamilyId, setTargetFamilyId] = useState<string>(
    initialFamilyId ??
      availableFamilies.find((id) => id !== currentFamilyId) ??
      availableFamilies[0] ??
      'swiss-editorial',
  );
  const [tonePreference, setTonePreference] = useState<'follow' | 'light' | 'dark'>('follow');
  const [starterId, setStarterId] = useState<string>(initialStarterId ?? starters[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<StyleSwapPayload | null>(null);

  const executeSwap = async (): Promise<void> => {
    if (busy || readOnly) return;
    setBusy(true);
    setErrorMsg(null);
    setOutcome(null);

    try {
      let request: StyleSwapRequest;
      if (tier === 'theme-only') {
        request = { mode: 'theme-only', theme: themeDraft };
      } else if (tier === 'remap-blocks') {
        request =
          tonePreference === 'follow'
            ? { mode: 'remap-blocks', targetFamilyId }
            : {
                mode: 'remap-blocks',
                targetFamilyId,
                theme: {
                  ...currentTheme,
                  palette: tonePreference === 'light' ? 'paper' : 'darkroom',
                },
              };
      } else {
        request = { mode: 'rebuild-starter', starterTemplateId: starterId };
      }

      const res = await client.styleSwap(request);
      if (!res.ok) {
        setErrorMsg(errorKindLabels[res.errorKind] ?? res.errorKind);
        setBusy(false);
        return;
      }

      setOutcome(res.value);
      setBusy(false);
      props.onSwapped();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.loadError);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="tl-modal-header">
        <h2 id="tl-style-swap-title" className="tl-modal-title">
          {copy.styleSwap.title}
        </h2>
        <button
          type="button"
          className="tl-icon-btn tl-modal-close-btn"
          aria-label={copy.styleSwap.close}
          title={copy.styleSwap.close}
          data-psb="swap-close-btn"
          onClick={onClose}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <div className="tl-swap-tiers" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tier === 'theme-only'}
          data-psb="swap-tier-1"
          className={`tl-tier-tab ${tier === 'theme-only' ? 'is-active' : ''}`}
          onClick={() => {
            setTier('theme-only');
            setOutcome(null);
            setErrorMsg(null);
          }}
        >
          1. {copy.styleSwap.tier1Tab}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tier === 'remap-blocks'}
          data-psb="swap-tier-2"
          className={`tl-tier-tab ${tier === 'remap-blocks' ? 'is-active' : ''}`}
          onClick={() => {
            setTier('remap-blocks');
            setOutcome(null);
            setErrorMsg(null);
          }}
        >
          2. {copy.styleSwap.tier2Tab}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tier === 'rebuild-starter'}
          data-psb="swap-tier-3"
          className={`tl-tier-tab ${tier === 'rebuild-starter' ? 'is-active' : ''}`}
          onClick={() => {
            setTier('rebuild-starter');
            setOutcome(null);
            setErrorMsg(null);
          }}
        >
          3. {copy.styleSwap.tier3Tab}
        </button>
      </div>

      <div className="tl-modal-body">
        {errorMsg !== null ? (
          <div className="tl-notice tl-notice-error" role="alert">
            {errorMsg}
          </div>
        ) : null}

        {outcome !== null ? (
          <div className="tl-notice tl-notice-success" data-psb="swap-outcome-banner" role="status">
            {outcome.mode === 'theme-only' ? (
              <span>{copy.styleSwap.doneTheme}</span>
            ) : outcome.mode === 'remap-blocks' ? (
              <div>
                <p>
                  {copy.styleSwap.doneRemap.replace('{remapped}', String(outcome.remappedCount))}
                </p>
                {outcome.keptCount > 0 ? (
                  <p>
                    {copy.styleSwap.keptBlocksHint.replace('{count}', String(outcome.keptCount))}
                  </p>
                ) : null}
              </div>
            ) : (
              <span>
                {copy.styleSwap.doneStarter.replace(
                  '{created}',
                  String(outcome.createdPageIds.length),
                )}
              </span>
            )}
          </div>
        ) : null}

        {tier === 'theme-only' ? (
          <div className="tl-swap-pane" data-psb="swap-pane-theme">
            <p className="tl-swap-desc">{copy.styleSwap.tier1Summary}</p>
            <SiteThemePanel
              value={themeDraft}
              onChange={setThemeDraft}
              disabled={busy || readOnly}
              compact
            />
          </div>
        ) : null}

        {tier === 'remap-blocks' ? (
          <div className="tl-swap-pane" data-psb="swap-pane-remap">
            <p className="tl-swap-desc">{copy.styleSwap.tier2Summary}</p>
            <div className="tl-field">
              <span className="tl-field-label">{copy.styleSwap.targetFamilyLabel}</span>
              <div className="tl-family-pick-grid">
                {availableFamilies.map((familyId) => {
                  const famCopy = copy.families[familyId];
                  const isCurrent = familyId === currentFamilyId;
                  return (
                    <label
                      key={familyId}
                      className={`tl-family-pick-card ${targetFamilyId === familyId ? 'is-selected' : ''}`}
                      data-psb={`swap-family-${familyId}`}
                    >
                      <input
                        type="radio"
                        name="tl-target-family"
                        checked={targetFamilyId === familyId}
                        onChange={() => setTargetFamilyId(familyId)}
                      />
                      <span className="tl-family-pick-body">
                        <strong>
                          {famCopy?.name ?? familyId}
                          {isCurrent ? ` · ${copy.sitesTab.currentStyleBadge}` : ''}
                        </strong>
                        {famCopy?.summary ? <span>{famCopy.summary}</span> : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="tl-field">
              <span className="tl-field-label">{copy.styleSwap.toneChoiceLabel}</span>
              <div className="tl-pill-row">
                {(
                  [
                    ['follow', copy.styleSwap.toneFollowCurrent],
                    ['light', copy.styleSwap.toneLight],
                    ['dark', copy.styleSwap.toneDark],
                  ] as const
                ).map(([opt, label]) => (
                  <button
                    key={opt}
                    type="button"
                    className={`tl-facet-pill ${tonePreference === opt ? 'is-active' : ''}`}
                    onClick={() => setTonePreference(opt)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {tier === 'rebuild-starter' ? (
          <div className="tl-swap-pane" data-psb="swap-pane-starter">
            <p className="tl-swap-desc">{copy.styleSwap.tier3Summary}</p>
            <div className="tl-notice tl-notice-warn">{copy.styleSwap.tier3Warning}</div>
            <div className="tl-starter-pick-list">
              {starters.map((starter) => {
                const name =
                  pickLocalizedText(starter.name, uiLang, { sourceLocale: 'zh-CN' }) || starter.id;
                const desc = pickLocalizedText(starter.description, uiLang, {
                  sourceLocale: 'zh-CN',
                });
                const famName = copy.families[starter.styleFamilyId]?.name ?? starter.styleFamilyId;
                return (
                  <div
                    key={starter.id}
                    className={`tl-starter-pick-row ${starterId === starter.id ? 'is-selected' : ''}`}
                  >
                    <label
                      className="tl-starter-pick-label"
                      data-psb={`swap-starter-${starter.id}`}
                    >
                      <input
                        type="radio"
                        name="tl-target-starter"
                        checked={starterId === starter.id}
                        onChange={() => setStarterId(starter.id)}
                      />
                      <span className="tl-starter-pick-meta">
                        <strong>{name}</strong>
                        <span>
                          {famName} ·{' '}
                          {copy.sitesTab.pagesCount.replace('{count}', String(starter.pageCount))}
                        </span>
                        {desc !== '' ? <span>{desc}</span> : null}
                      </span>
                    </label>
                    {props.onPreviewStarter !== undefined ? (
                      <button
                        type="button"
                        className="tl-btn tl-btn-secondary"
                        onClick={() => props.onPreviewStarter?.(starter)}
                      >
                        {copy.sitesTab.previewButton}
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      <footer className="tl-modal-footer">
        <button type="button" className="tl-btn tl-btn-secondary" onClick={onClose}>
          {outcome !== null ? copy.styleSwap.close : copy.styleSwap.cancel}
        </button>
        <button
          type="button"
          className="tl-btn tl-btn-primary"
          data-psb="swap-confirm-btn"
          disabled={
            busy ||
            readOnly ||
            (tier === 'rebuild-starter' && starterId === '') ||
            (tier === 'remap-blocks' && targetFamilyId === '')
          }
          onClick={() => void executeSwap()}
        >
          {busy
            ? copy.styleSwap.applying
            : tier === 'theme-only'
              ? copy.styleSwap.applyThemeBtn
              : tier === 'remap-blocks'
                ? copy.styleSwap.applyRemapBtn
                : copy.styleSwap.applyStarterBtn}
        </button>
      </footer>
    </>
  );
}

export function StyleSwapDialog(props: StyleSwapDialogProps): ReactElement | null {
  const { open, onClose, ...rest } = props;
  if (!open) return null;

  const dialogKey = `${props.initialTier ?? 'theme-only'}:${props.initialFamilyId ?? ''}:${props.initialStarterId ?? ''}`;

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      dataPsb="style-swap-dialog"
      className="tl-swap-modal"
      titleId="tl-style-swap-title"
    >
      <StyleSwapBody key={dialogKey} onClose={onClose} {...rest} />
    </ModalDialog>
  );
}
