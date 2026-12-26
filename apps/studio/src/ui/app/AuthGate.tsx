/**
 * 自托管单人服务器后台的首次初始化向导与站长登录门（ADR-0097）。
 *
 * - `initialized === false`：首次网页设密（含可选一次性初始化码），提交 `client.authSetup`；
 * - `initialized === true`：单站长密码登录，提交 `client.authLogin`，支持 429 锁定实时秒数倒计时与 HTTPS 提示。
 */
import '../styles/onboarding.css';

import { useEffect, useState } from 'react';
import type { FormEvent, ReactElement } from 'react';
import {
  BrandMark,
  FieldGroup,
  InlineAlert,
  MoonIcon,
  ShieldCheckIcon,
  SunIcon,
  SurfaceCard,
} from '@psb/ui-kit';

import { LanguageSwitcher } from '../components/LanguageSwitcher.js';
import type { StudioClient } from '../data/client.js';
import type { ApiFailure } from '../data/types.js';
import { errorKindLabels, interpolate, messages, useUiLanguage } from './messages.js';
import {
  applyOnboardingTheme,
  readOnboardingTheme,
  stepAuthLockTick,
  type AuthGateAlert,
  type AuthNoticeState,
  type OnboardingTheme,
  type StarterTemplateId,
} from './onboarding-helpers.js';
import { getOnboardingCopy } from './onboarding-messages.js';
import { StarterTemplatePicker } from './StarterTemplatePicker.js';

export interface AuthGateProps {
  readonly client: StudioClient;
  readonly initialized: boolean;
  readonly projectInitialized?: boolean;
  readonly setupCodeRequired: boolean;
  readonly initialLockRetryAfterSec?: number;
  readonly sessionExpired?: boolean;
  readonly onThemeChange?: (next: OnboardingTheme) => void;
  readonly onAuthenticated: (outcome?: Readonly<{ projectInitialized?: boolean }>) => void;
}

export function AuthGate(props: AuthGateProps): ReactElement {
  const lang = useUiLanguage();
  const text = messages.auth;
  const extraCopy = getOnboardingCopy(lang);
  const needsSiteSetup = !props.initialized && props.projectInitialized === false;
  const [theme, setTheme] = useState<OnboardingTheme>(() => readOnboardingTheme());
  const [setupMode, setSetupMode] = useState<'create' | 'password-only'>('create');
  const [siteName, setSiteName] = useState(text.siteNameDefault);
  const [siteNameTouched, setSiteNameTouched] = useState(false);
  const [prevLang, setPrevLang] = useState(lang);
  if (lang !== prevLang) {
    setPrevLang(lang);
    if (!siteNameTouched) {
      setSiteName(text.siteNameDefault);
    }
  }
  const [siteAuthor, setSiteAuthor] = useState('');
  const [siteTemplate, setSiteTemplate] = useState<StarterTemplateId>('swiss-editorial-portfolio');
  const [setupCode, setSetupCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [gateNotice, setGateNotice] = useState<AuthNoticeState>(() => ({
    lockSeconds: Math.max(0, Math.ceil(props.initialLockRetryAfterSec ?? 0)),
    alert: null,
  }));
  const [prevPropLockSec, setPrevPropLockSec] = useState<number | undefined>(
    props.initialLockRetryAfterSec,
  );
  if (props.initialLockRetryAfterSec !== prevPropLockSec) {
    setPrevPropLockSec(props.initialLockRetryAfterSec);
    if (props.initialLockRetryAfterSec !== undefined && props.initialLockRetryAfterSec > 0) {
      setGateNotice({
        lockSeconds: Math.ceil(props.initialLockRetryAfterSec),
        alert: null,
      });
    }
  }

  const lockSeconds = gateNotice.lockSeconds;
  const alert = gateNotice.alert;
  const setAlert = (nextAlert: AuthGateAlert): void => {
    setGateNotice((current) => ({ ...current, alert: nextAlert }));
  };
  const setLockSeconds = (nextSeconds: number): void => {
    setGateNotice((current) => ({ ...current, lockSeconds: nextSeconds }));
  };
  const isLocked = lockSeconds > 0;

  useEffect(() => {
    if (!isLocked) {
      return;
    }
    const timer = window.setInterval(() => {
      setGateNotice((current) => stepAuthLockTick(current));
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [isLocked]);

  const toggleTheme = (): void => {
    const next: OnboardingTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    applyOnboardingTheme(next);
    props.onThemeChange?.(next);
  };

  const handleFailure = (failure: ApiFailure): void => {
    const reason = failure.precondition?.reason ?? failure.reason;
    if (reason === 'https-required') {
      setAlert({ kind: 'https' });
      return;
    }
    if (reason === 'auth-locked') {
      const waitSec = Math.max(
        1,
        Math.ceil(failure.lockRetryAfterSec ?? failure.retryAfterSec ?? 900),
      );
      setGateNotice({ lockSeconds: waitSec, alert: null });
      return;
    }
    if (reason === 'invalid-setup-code') {
      setAlert({ kind: 'error', text: text.invalidSetupCode });
      return;
    }
    if (reason === 'auth-already-initialized') {
      setAlert({ kind: 'error', text: text.alreadyInitialized });
      return;
    }
    if (reason === 'project-already-initialized') {
      setAlert({ kind: 'error', text: messages.onboarding.alreadyInitialized });
      return;
    }
    if (reason === 'auth-not-initialized') {
      setAlert({ kind: 'error', text: text.notInitialized });
      return;
    }
    if (reason === 'invalid-credentials') {
      setAlert({ kind: 'error', text: text.invalidCredentials });
      return;
    }
    if (reason === 'target-not-empty') {
      setAlert({ kind: 'error', text: text.targetNotEmpty });
      return;
    }
    if (failure.errorKind === 'usage' && failure.usage?.arg === 'name') {
      setAlert({ kind: 'error', text: text.siteNameRequired });
      return;
    }
    setAlert({ kind: 'error', text: errorKindLabels[failure.errorKind] ?? text.failedFallback });
  };

  const submitSetup = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (submitting) {
      return;
    }
    if (props.setupCodeRequired && setupCode.trim().length === 0) {
      setAlert({ kind: 'error', text: text.setupCodeRequired });
      return;
    }
    if (password.length === 0) {
      setAlert({ kind: 'error', text: text.passwordRequired });
      return;
    }
    if (password !== confirmPassword) {
      setAlert({ kind: 'error', text: text.passwordMismatch });
      return;
    }
    const createSiteOnSetup = needsSiteSetup && setupMode === 'create';
    const trimmedSiteName = siteName.trim();
    if (createSiteOnSetup && trimmedSiteName.length === 0) {
      setAlert({ kind: 'error', text: text.siteNameRequired });
      return;
    }
    const trimmedAuthor = siteAuthor.trim();
    setSubmitting(true);
    setAlert(null);
    void props.client
      .authSetup({
        password,
        ...(props.setupCodeRequired ? { setupCode: setupCode.trim() } : {}),
        ...(createSiteOnSetup
          ? {
              siteInit: {
                name: trimmedSiteName,
                ...(trimmedAuthor.length > 0 ? { author: trimmedAuthor } : {}),
                siteTemplate,
              },
            }
          : {}),
      })
      .then((result) => {
        setSubmitting(false);
        if (result.ok) {
          setPassword('');
          setConfirmPassword('');
          setSetupCode('');
          props.onAuthenticated(
            props.projectInitialized === false
              ? { projectInitialized: createSiteOnSetup }
              : undefined,
          );
          return;
        }
        handleFailure(result);
      })
      .catch(() => {
        setSubmitting(false);
        setAlert({ kind: 'error', text: text.failedFallback });
      });
  };

  const submitLogin = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (submitting || lockSeconds > 0) {
      return;
    }
    if (password.length === 0) {
      setAlert({ kind: 'error', text: text.passwordRequired });
      return;
    }
    setSubmitting(true);
    setAlert(null);
    void props.client
      .authLogin({ password })
      .then((result) => {
        setSubmitting(false);
        if (result.ok) {
          setPassword('');
          setLockSeconds(0);
          props.onAuthenticated();
          return;
        }
        handleFailure(result);
      })
      .catch(() => {
        setSubmitting(false);
        setAlert({ kind: 'error', text: text.failedFallback });
      });
  };

  const effectiveAlert: AuthGateAlert =
    alert !== null ? alert : props.sessionExpired === true ? { kind: 'session' } : null;

  const alertNode =
    lockSeconds > 0 ? (
      <div data-psb="auth-locked-alert">
        <InlineAlert tone="danger">
          <span>{interpolate(text.lockedCountdown, { seconds: lockSeconds })}</span>
          <p className="psb-onb-lock-hint">{extraCopy.lockoutHintActive}</p>
        </InlineAlert>
      </div>
    ) : effectiveAlert === null ? null : effectiveAlert.kind === 'https' ? (
      <div data-psb="auth-https-alert">
        <InlineAlert tone="danger">{text.httpsRequired}</InlineAlert>
      </div>
    ) : effectiveAlert.kind === 'session' ? (
      <div data-psb="auth-session-expired">
        <InlineAlert tone="warning">{text.sessionExpired}</InlineAlert>
      </div>
    ) : (
      <InlineAlert tone="danger">{effectiveAlert.text}</InlineAlert>
    );

  const securityIcon = <ShieldCheckIcon size={16} />;

  const gateHeader = (
    <div className="psb-onboarding-top">
      <div className="psb-onb-top-left">
        <BrandMark size={24} />
        <span className="psb-onb-pill">{extraCopy.serverPill}</span>
      </div>
      <div className="psb-onb-top-right">
        <LanguageSwitcher className="psb-lang-trigger--gate" variant="menu" />
        <button
          aria-pressed={theme === 'light'}
          className="psb-onb-theme-btn"
          data-psb="auth-theme-toggle"
          onClick={toggleTheme}
          type="button"
        >
          {theme === 'light' ? <MoonIcon size={16} /> : <SunIcon size={16} />}
          <span>{theme === 'light' ? extraCopy.themeToDark : extraCopy.themeToLight}</span>
        </button>
      </div>
    </div>
  );

  if (!props.initialized) {
    const createSiteOnSetup = needsSiteSetup && setupMode === 'create';
    const siteNameMissing = createSiteOnSetup && siteNameTouched && siteName.trim().length === 0;
    const passwordMismatchInline = confirmPassword.length > 0 && password !== confirmPassword;
    return (
      <div className="psb-auth-gate psb-onb-gate" data-onb-theme={theme} data-psb="auth-setup-gate">
        <div className={needsSiteSetup ? 'psb-auth-card psb-auth-card--wide' : 'psb-auth-card'}>
          {gateHeader}
          <SurfaceCard
            description={needsSiteSetup ? text.setupDescriptionWithSite : text.setupDescription}
            title={needsSiteSetup ? text.setupTitleWithSite : text.setupTitle}
          >
            <form className="psb-auth-form" onSubmit={submitSetup}>
              <div className="psb-onb-security-bar" data-psb="auth-security-bar">
                {securityIcon}
                <span>{extraCopy.securityBarSetup}</span>
              </div>
              {alertNode}
              {needsSiteSetup ? (
                <div className="psb-auth-mode-tabs" role="group">
                  <button
                    aria-pressed={setupMode === 'create'}
                    className="psb-button psb-button--secondary psb-mode-tab"
                    data-active={setupMode === 'create' ? 'true' : 'false'}
                    data-psb="auth-setup-mode-create"
                    disabled={submitting}
                    onClick={() => {
                      setSetupMode('create');
                      setAlert(null);
                    }}
                    type="button"
                  >
                    {text.setupModeCreate}
                  </button>
                  <button
                    aria-pressed={setupMode === 'password-only'}
                    className="psb-button psb-button--secondary psb-mode-tab"
                    data-active={setupMode === 'password-only' ? 'true' : 'false'}
                    data-psb="auth-setup-mode-password-only"
                    disabled={submitting}
                    onClick={() => {
                      setSetupMode('password-only');
                      setAlert(null);
                    }}
                    type="button"
                  >
                    {text.setupModePasswordOnly}
                  </button>
                </div>
              ) : null}
              {props.setupCodeRequired ? (
                <FieldGroup htmlFor="psb-auth-setup-code" label={text.setupCodeLabel} required>
                  <input
                    autoComplete="one-time-code"
                    className="psb-input"
                    data-psb="auth-setup-code"
                    id="psb-auth-setup-code"
                    onChange={(event) => {
                      setSetupCode(event.target.value);
                    }}
                    placeholder={text.setupCodePlaceholder}
                    type="text"
                    value={setupCode}
                  />
                </FieldGroup>
              ) : null}
              <div className={needsSiteSetup ? 'psb-auth-two-cols' : undefined}>
                <FieldGroup htmlFor="psb-auth-setup-password" label={text.passwordLabel} required>
                  <input
                    autoComplete="new-password"
                    className="psb-input"
                    data-psb="auth-setup-password"
                    id="psb-auth-setup-password"
                    onChange={(event) => {
                      setPassword(event.target.value);
                    }}
                    placeholder={text.passwordPlaceholder}
                    type="password"
                    value={password}
                  />
                </FieldGroup>
                <FieldGroup
                  htmlFor="psb-auth-setup-confirm"
                  label={text.confirmPasswordLabel}
                  required
                >
                  <input
                    aria-invalid={passwordMismatchInline}
                    autoComplete="new-password"
                    className="psb-input"
                    data-psb="auth-setup-confirm"
                    id="psb-auth-setup-confirm"
                    onChange={(event) => {
                      setConfirmPassword(event.target.value);
                    }}
                    placeholder={text.confirmPasswordPlaceholder}
                    type="password"
                    value={confirmPassword}
                  />
                  {passwordMismatchInline ? (
                    <p className="psb-onb-inline-err">{text.passwordMismatch}</p>
                  ) : null}
                </FieldGroup>
              </div>
              {createSiteOnSetup ? (
                <>
                  <div className="psb-auth-two-cols">
                    <FieldGroup htmlFor="psb-auth-site-name" label={text.siteNameLabel} required>
                      <input
                        aria-invalid={siteNameMissing}
                        className="psb-input"
                        data-psb="auth-site-name"
                        disabled={submitting}
                        id="psb-auth-site-name"
                        onBlur={() => {
                          setSiteNameTouched(true);
                        }}
                        onChange={(event) => {
                          setSiteNameTouched(true);
                          setSiteName(event.target.value);
                        }}
                        placeholder={text.siteNamePlaceholder}
                        type="text"
                        value={siteName}
                      />
                      {siteNameMissing ? (
                        <p className="psb-onb-inline-err">{text.siteNameRequired}</p>
                      ) : null}
                    </FieldGroup>
                    <FieldGroup htmlFor="psb-auth-site-author" label={text.siteAuthorLabel}>
                      <input
                        className="psb-input"
                        data-psb="auth-site-author"
                        disabled={submitting}
                        id="psb-auth-site-author"
                        onChange={(event) => {
                          setSiteAuthor(event.target.value);
                        }}
                        placeholder={text.siteAuthorPlaceholder}
                        type="text"
                        value={siteAuthor}
                      />
                    </FieldGroup>
                  </div>
                  <FieldGroup label={text.starterTemplateLabel}>
                    <StarterTemplatePicker
                      disabled={submitting}
                      groupId="auth-starter-template-picker"
                      onChange={setSiteTemplate}
                      value={siteTemplate}
                    />
                  </FieldGroup>
                </>
              ) : null}
              <button
                className="psb-button psb-button--primary"
                data-psb="auth-setup-submit"
                disabled={submitting}
                type="submit"
              >
                {submitting
                  ? text.setupSubmitting
                  : createSiteOnSetup
                    ? text.setupCreateSubmit
                    : text.setupSubmit}
              </button>
            </form>
          </SurfaceCard>
        </div>
      </div>
    );
  }

  return (
    <div className="psb-auth-gate psb-onb-gate" data-onb-theme={theme} data-psb="auth-login-gate">
      <div className="psb-auth-card">
        {gateHeader}
        <SurfaceCard title={text.loginTitle}>
          <form className="psb-auth-form" onSubmit={submitLogin}>
            {alertNode}
            <FieldGroup htmlFor="psb-auth-login-password" label={text.passwordLabel} required>
              <input
                autoComplete="current-password"
                className="psb-input"
                data-psb="auth-login-password"
                disabled={submitting || lockSeconds > 0}
                id="psb-auth-login-password"
                onChange={(event) => {
                  setPassword(event.target.value);
                }}
                placeholder={text.loginPasswordPlaceholder}
                type="password"
                value={password}
              />
            </FieldGroup>
            <button
              className="psb-button psb-button--primary"
              data-psb="auth-login-submit"
              disabled={submitting || lockSeconds > 0}
              type="submit"
            >
              {submitting ? text.loginSubmitting : text.loginSubmit}
            </button>
          </form>
        </SurfaceCard>
      </div>
    </div>
  );
}
