/**
 * 自托管空目录建站与备份恢复门卫：
 * 供「已完成身份登录，但服务器挂点目录尚未创建或恢复站点（projectInitialized === false）」使用。
 */
import '../styles/onboarding.css';

import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, FormEvent, KeyboardEvent, ReactElement } from 'react';
import {
  BrandMark,
  CloseIcon,
  FieldGroup,
  formatBytes,
  InlineAlert,
  LogOutIcon,
  MoonIcon,
  SunIcon,
  SurfaceCard,
  useFluidTabIndicator,
} from '@psb/ui-kit';

import { LanguageSwitcher } from '../components/LanguageSwitcher.js';
import { errorKindLabels, messages, useUiLanguage } from './messages.js';
import {
  applyOnboardingTheme,
  formatRestoreProgressLabel,
  getRestoreProgressPercent,
  readOnboardingTheme,
  resolveBackupRestoreFailureText,
  type OnboardingTheme,
  type StarterTemplateId,
} from './onboarding-helpers.js';
import { getOnboardingCopy } from './onboarding-messages.js';
import { StarterTemplatePicker } from './StarterTemplatePicker.js';
import { uploadAndRestoreBackup } from '../data/client.js';
import type { StudioClient } from '../data/client.js';
import type { BackupRestoreProgress } from '../data/types.js';

export interface ServerOnboardingGateProps {
  readonly client: StudioClient;
  readonly projectCorrupt?: boolean;
  readonly onProjectReady: () => void;
  readonly onLogout: () => Promise<void>;
  readonly onThemeChange?: (next: OnboardingTheme) => void;
}

type OnboardingTab = 'create' | 'restore';

export function ServerOnboardingGate(props: ServerOnboardingGateProps): ReactElement {
  const lang = useUiLanguage();
  const text = messages.onboarding;
  const authText = messages.auth;
  const restoreCopy = messages.settings;
  const extraCopy = getOnboardingCopy(lang);
  const fileInputId = useId();
  const createTabRef = useRef<HTMLButtonElement | null>(null);
  const restoreTabRef = useRef<HTMLButtonElement | null>(null);

  const [theme, setTheme] = useState<OnboardingTheme>(() => readOnboardingTheme());
  const [tab, setTab] = useState<OnboardingTab>(
    props.projectCorrupt === true ? 'restore' : 'create',
  );
  const [siteName, setSiteName] = useState('');
  const [siteNameTouched, setSiteNameTouched] = useState(false);
  const [siteAuthor, setSiteAuthor] = useState('');
  const [siteTemplate, setSiteTemplate] = useState<StarterTemplateId>('swiss-editorial-portfolio');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<BackupRestoreProgress | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const aliveRef = useRef(true);
  const submittingRef = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const modeTabsFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: tab,
    activeSelector: '[aria-selected="true"]',
    layoutKey: lang,
  });

  const toggleTheme = (): void => {
    const next: OnboardingTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    applyOnboardingTheme(next);
    props.onThemeChange?.(next);
  };

  const switchTab = (next: OnboardingTab): void => {
    if (submitting || submittingRef.current) {
      return;
    }
    setTab(next);
    setErrorText(null);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (submitting || submittingRef.current) {
      return;
    }
    let next: OnboardingTab | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      next = tab === 'create' ? 'restore' : 'create';
    } else if (event.key === 'Home') {
      next = 'create';
    } else if (event.key === 'End') {
      next = 'restore';
    }
    if (next === null) {
      return;
    }
    event.preventDefault();
    switchTab(next);
    (next === 'create' ? createTabRef.current : restoreTabRef.current)?.focus();
  };

  const handleCreateSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (submitting || submittingRef.current) {
      return;
    }
    const trimmedName = siteName.trim();
    if (trimmedName.length === 0) {
      setSiteNameTouched(true);
      setErrorText(authText.siteNameRequired);
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setErrorText(null);
    const trimmedAuthor = siteAuthor.trim();
    void props.client
      .initServerSite({
        name: trimmedName,
        ...(trimmedAuthor.length > 0 ? { author: trimmedAuthor } : {}),
        siteTemplate,
      })
      .then((result) => {
        if (!aliveRef.current) {
          return;
        }
        if (result.ok) {
          props.onProjectReady();
          return;
        }
        const reason = result.precondition?.reason ?? result.reason;
        if (reason === 'project-already-initialized') {
          setErrorText(text.alreadyInitialized);
          return;
        }
        if (reason === 'target-not-empty') {
          setErrorText(text.targetNotEmpty);
          return;
        }
        if (result.errorKind === 'usage' && result.usage?.arg === 'name') {
          setErrorText(authText.siteNameRequired);
          return;
        }
        setErrorText(errorKindLabels[result.errorKind] ?? text.failedFallback);
      })
      .catch(() => {
        if (!aliveRef.current) {
          return;
        }
        setErrorText(text.failedFallback);
      })
      .finally(() => {
        submittingRef.current = false;
        if (aliveRef.current) {
          setSubmitting(false);
        }
      });
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const picked = event.target.files?.item(0) ?? null;
    setSelectedFile(picked);
    setErrorText(null);
    setProgress(null);
  };

  const handleDropZoneOver = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    if (!submitting) {
      setDragActive(true);
    }
  };

  const handleDropZoneLeave = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDragActive(false);
    }
  };

  const handleDropZoneDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragActive(false);
    if (submitting) {
      return;
    }
    const dropped = event.dataTransfer.files.item(0);
    if (dropped !== null) {
      setSelectedFile(dropped);
      setErrorText(null);
      setProgress(null);
    }
  };

  const handleRestoreSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (submitting || submittingRef.current || selectedFile === null) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setErrorText(null);
    setProgress(null);
    void uploadAndRestoreBackup(props.client, selectedFile, {
      confirmReplace: props.projectCorrupt === true,
      onProgress: (next) => {
        if (aliveRef.current) {
          setProgress(next);
        }
      },
    })
      .then((result) => {
        if (!aliveRef.current) {
          return;
        }
        if (result.ok) {
          props.onProjectReady();
          return;
        }
        setErrorText(
          resolveBackupRestoreFailureText(result, restoreCopy.restoreErrors, text.failedFallback),
        );
      })
      .catch(() => {
        if (!aliveRef.current) {
          return;
        }
        setErrorText(text.failedFallback);
      })
      .finally(() => {
        submittingRef.current = false;
        if (aliveRef.current) {
          setSubmitting(false);
        }
      });
  };

  const siteNameMissing = siteNameTouched && siteName.trim().length === 0;
  const progressPercent = getRestoreProgressPercent(progress);

  return (
    <div
      className="psb-auth-gate psb-onb-gate"
      data-onb-theme={theme}
      data-psb="server-onboarding-gate"
    >
      <div className="psb-auth-card psb-auth-card--wide">
        <div className="psb-onboarding-top">
          <div className="psb-onb-top-left">
            <BrandMark size={24} />
          </div>
          <div className="psb-onb-top-right">
            <LanguageSwitcher className="psb-lang-trigger--gate" variant="menu" />
            <button
              aria-pressed={theme === 'light'}
              className="psb-button psb-button--secondary psb-button--sm psb-onb-theme-btn"
              data-psb="onboarding-theme-toggle"
              onClick={toggleTheme}
              type="button"
            >
              {theme === 'light' ? <MoonIcon size={14} /> : <SunIcon size={14} />}
              <span>{theme === 'light' ? extraCopy.themeToDark : extraCopy.themeToLight}</span>
            </button>
            <button
              className="psb-button psb-button--secondary psb-button--sm psb-onb-logout-btn"
              data-psb="onboarding-logout"
              disabled={submitting}
              onClick={() => {
                void props.onLogout();
              }}
              type="button"
            >
              <LogOutIcon size={14} />
              <span>{text.logout}</span>
            </button>
          </div>
        </div>
        <SurfaceCard title={text.title}>
          <div className="psb-onboarding-body">
            <div
              {...modeTabsFluid.railProps}
              aria-label={text.title}
              aria-orientation="horizontal"
              className="psb-segmented psb-segmented--full psb-auth-mode-tabs psb-onb-mode-seg"
              data-psb="onboarding-mode-tabs"
              onKeyDown={handleTabKeyDown}
              role="tablist"
            >
              {modeTabsFluid.indicator}
              <button
                aria-controls="onboarding-panel-create"
                aria-selected={tab === 'create'}
                className="psb-segmented-item"
                data-active={tab === 'create' ? 'true' : 'false'}
                data-psb="onboarding-tab-create"
                disabled={submitting}
                id="onboarding-tab-create"
                onClick={() => {
                  switchTab('create');
                }}
                ref={createTabRef}
                role="tab"
                tabIndex={tab === 'create' ? 0 : -1}
                type="button"
              >
                {text.tabCreate}
              </button>
              <button
                aria-controls="onboarding-panel-restore"
                aria-selected={tab === 'restore'}
                className="psb-segmented-item"
                data-active={tab === 'restore' ? 'true' : 'false'}
                data-psb="onboarding-tab-restore"
                disabled={submitting}
                id="onboarding-tab-restore"
                onClick={() => {
                  switchTab('restore');
                }}
                ref={restoreTabRef}
                role="tab"
                tabIndex={tab === 'restore' ? 0 : -1}
                type="button"
              >
                {text.tabRestore}
              </button>
            </div>

            {errorText === null ? null : (
              <div data-psb="onboarding-error">
                <InlineAlert tone="danger">{errorText}</InlineAlert>
              </div>
            )}

            {tab === 'create' ? (
              <form
                aria-labelledby="onboarding-tab-create"
                className="psb-auth-form"
                id="onboarding-panel-create"
                onSubmit={handleCreateSubmit}
                role="tabpanel"
              >
                <div className="psb-auth-two-cols">
                  <FieldGroup
                    htmlFor="psb-onboarding-site-name"
                    label={authText.siteNameLabel}
                    required
                  >
                    <input
                      aria-invalid={siteNameMissing}
                      className="psb-input"
                      data-psb="onboarding-site-name"
                      disabled={submitting}
                      id="psb-onboarding-site-name"
                      onBlur={() => {
                        setSiteNameTouched(true);
                      }}
                      onChange={(event) => {
                        setSiteNameTouched(true);
                        setSiteName(event.target.value);
                      }}
                      placeholder={authText.siteNamePlaceholder}
                      type="text"
                      value={siteName}
                    />
                    {siteNameMissing ? (
                      <p className="psb-onb-inline-err">{authText.siteNameRequired}</p>
                    ) : null}
                  </FieldGroup>
                  <FieldGroup htmlFor="psb-onboarding-site-author" label={authText.siteAuthorLabel}>
                    <input
                      className="psb-input"
                      data-psb="onboarding-site-author"
                      disabled={submitting}
                      id="psb-onboarding-site-author"
                      onChange={(event) => {
                        setSiteAuthor(event.target.value);
                      }}
                      placeholder={authText.siteAuthorPlaceholder}
                      type="text"
                      value={siteAuthor}
                    />
                  </FieldGroup>
                </div>

                <FieldGroup label={authText.starterTemplateLabel}>
                  <StarterTemplatePicker
                    disabled={submitting}
                    groupId="onboarding-template-picker"
                    onChange={setSiteTemplate}
                    value={siteTemplate}
                  />
                </FieldGroup>

                <button
                  className="psb-button psb-button--primary"
                  data-psb="onboarding-create-submit"
                  disabled={submitting}
                  type="submit"
                >
                  {submitting ? text.creating : text.createSubmit}
                </button>
              </form>
            ) : (
              <form
                aria-labelledby="onboarding-tab-restore"
                className="psb-auth-form"
                id="onboarding-panel-restore"
                onSubmit={handleRestoreSubmit}
                role="tabpanel"
              >
                <FieldGroup htmlFor={fileInputId} label={text.restoreFileLabel} required>
                  <div
                    className={dragActive ? 'psb-onb-dropzone is-dragover' : 'psb-onb-dropzone'}
                    onDragLeave={handleDropZoneLeave}
                    onDragOver={handleDropZoneOver}
                    onDrop={handleDropZoneDrop}
                  >
                    <p className="psb-onb-dropzone-text">{extraCopy.dropzonePrompt}</p>
                    <p className="psb-onb-dropzone-sub">{extraCopy.dropzoneSub}</p>
                    <div className="psb-restore-picker-row">
                      <label
                        className="psb-button psb-button--secondary psb-file-trigger"
                        htmlFor={fileInputId}
                      >
                        <input
                          accept=".tar.gz,.tgz,application/gzip,application/x-gzip"
                          className="psb-sr-only psb-sr-file-input"
                          data-psb="onboarding-restore-file"
                          disabled={submitting}
                          id={fileInputId}
                          onChange={handleFileChange}
                          ref={fileInputRef}
                          type="file"
                        />
                        <span>{text.restorePickFile}</span>
                      </label>
                      <span className="psb-restore-filename" data-psb="onboarding-restore-filename">
                        {selectedFile === null
                          ? text.restoreNoFile
                          : `${selectedFile.name} (${formatBytes(selectedFile.size)})`}
                      </span>
                      {selectedFile !== null && !submitting ? (
                        <button
                          className="psb-button psb-button--secondary psb-button--sm psb-onb-theme-btn"
                          onClick={() => {
                            if (fileInputRef.current !== null) {
                              fileInputRef.current.value = '';
                            }
                            setSelectedFile(null);
                            setProgress(null);
                            setErrorText(null);
                          }}
                          type="button"
                        >
                          <CloseIcon size={14} />
                          <span>{extraCopy.clearFile}</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                </FieldGroup>

                {progress === null ? null : (
                  <div className="psb-onb-progress-wrap">
                    <div
                      aria-valuemax={100}
                      aria-valuemin={0}
                      aria-valuenow={progressPercent}
                      className="psb-onb-progress-track"
                      role="progressbar"
                    >
                      <div
                        className="psb-onb-progress-fill"
                        style={{ width: `${String(progressPercent)}%` }}
                      />
                    </div>
                    <p className="psb-hint" data-psb="onboarding-restore-progress" role="status">
                      {formatRestoreProgressLabel(progress, text)}
                    </p>
                  </div>
                )}

                <button
                  className="psb-button psb-button--primary"
                  data-psb="onboarding-restore-submit"
                  disabled={submitting || selectedFile === null}
                  type="submit"
                >
                  {submitting ? text.restoring : text.restoreSubmit}
                </button>
              </form>
            )}
          </div>
        </SurfaceCard>
      </div>
    </div>
  );
}
