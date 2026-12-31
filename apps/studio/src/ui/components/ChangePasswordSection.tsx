/**
 * 自托管模式应用内修改密码表单（SettingsPage → 账户与安全）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactElement } from 'react';
import { LockIcon } from '@psb/ui-kit';

import { pickText, useUiLanguage, type Locale } from '../app/messages.js';
import { createSafetyClient, type SafetyClient } from '../data/safety-client.js';

interface PasswordCopy {
  readonly heading: string;
  readonly currentLabel: string;
  readonly newLabel: string;
  readonly confirmLabel: string;
  readonly submitBtn: string;
  readonly submittingBtn: string;
  readonly errRequired: string;
  readonly errMismatch: string;
  readonly errInvalidCurrent: string;
  readonly errInvalidInput: string;
  readonly errLocked: string;
  readonly errHttpsRequired: string;
  readonly errGeneric: string;
  readonly successNote: string;
}

const PASSWORD_COPY: Readonly<Record<Locale, PasswordCopy>> = {
  'zh-CN': {
    heading: '修改登录密码',
    currentLabel: '当前密码',
    newLabel: '新密码',
    confirmLabel: '确认新密码',
    submitBtn: '更新密码',
    submittingBtn: '更新中…',
    errRequired: '请完整填写所有密码项',
    errMismatch: '两次输入的新密码不一致',
    errInvalidCurrent: '当前密码不正确',
    errInvalidInput: '密码格式或长度无效，请检查后重试',
    errLocked: '尝试失败次数过多，请稍后再试',
    errHttpsRequired: '修改密码需通过 HTTPS 安全连接或本机访问',
    errGeneric: '更新密码失败',
    successNote: '密码已更新，其余会话已自动退出',
  },
  'zh-TW': {
    heading: '修改登入密碼',
    currentLabel: '目前密碼',
    newLabel: '新密碼',
    confirmLabel: '確認新密碼',
    submitBtn: '更新密碼',
    submittingBtn: '更新中…',
    errRequired: '請完整填寫所有密碼欄位',
    errMismatch: '兩次輸入的新密碼不一致',
    errInvalidCurrent: '目前密碼不正確',
    errInvalidInput: '密碼格式或長度無效，請檢查後重試',
    errLocked: '嘗試失敗次數過多，請稍後再試',
    errHttpsRequired: '修改密碼需透過 HTTPS 安全連線或本機存取',
    errGeneric: '更新密碼失敗',
    successNote: '密碼已更新，其餘工作階段已自動登出',
  },
  en: {
    heading: 'Change password',
    currentLabel: 'Current password',
    newLabel: 'New password',
    confirmLabel: 'Confirm new password',
    submitBtn: 'Update',
    submittingBtn: 'Updating…',
    errRequired: 'Fill in all password fields',
    errMismatch: 'New passwords do not match',
    errInvalidCurrent: 'Current password is incorrect',
    errInvalidInput: 'Invalid password format or length. Please check and retry.',
    errLocked: 'Too many failed attempts. Try again later.',
    errHttpsRequired: 'Changing password requires HTTPS or localhost access',
    errGeneric: 'Failed to update password',
    successNote: 'Password updated. All other sessions were signed out.',
  },
  ja: {
    heading: 'パスワード変更',
    currentLabel: '現在のパスワード',
    newLabel: '新しいパスワード',
    confirmLabel: '新しいパスワード確認',
    submitBtn: '更新する',
    submittingBtn: '更新中…',
    errRequired: 'すべての項目を入力してください',
    errMismatch: '新しいパスワードが一致しません',
    errInvalidCurrent: '現在のパスワードが正しくありません',
    errInvalidInput: 'パスワードの形式または長さが無効です',
    errLocked: '失敗回数が多すぎます。しばらくしてから再試行してください',
    errHttpsRequired: 'パスワード変更には HTTPS 接続またはローカルアクセスが必要です',
    errGeneric: 'パスワードの更新に失敗しました',
    successNote: 'パスワードを更新しました。他のセッションはログアウトされました',
  },
};

export interface ChangePasswordSectionProps {
  readonly readOnly?: boolean;
  readonly client?: SafetyClient;
}

export function ChangePasswordSection(props: ChangePasswordSectionProps): ReactElement {
  const lang = useUiLanguage();
  const copy = pickText(PASSWORD_COPY, lang);
  const client = useMemo(() => props.client ?? createSafetyClient(), [props.client]);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [successText, setSuccessText] = useState<string | null>(null);
  const aliveRef = useRef(true);
  const submittingRef = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (submitting || submittingRef.current || props.readOnly === true) {
      return;
    }
    setErrorText(null);
    setSuccessText(null);
    if (currentPassword.length === 0 || newPassword.length === 0 || confirmPassword.length === 0) {
      setErrorText(copy.errRequired);
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorText(copy.errMismatch);
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const result = await client.changeServerPassword({ currentPassword, newPassword });
      if (!aliveRef.current) {
        return;
      }
      if (!result.ok) {
        const reason = result.precondition?.reason ?? result.reason;
        if (reason === 'invalid-credentials') {
          setErrorText(copy.errInvalidCurrent);
        } else if (reason === 'auth-locked') {
          setErrorText(copy.errLocked);
        } else if (reason === 'https-required') {
          setErrorText(copy.errHttpsRequired);
        } else if (result.errorKind === 'usage') {
          setErrorText(copy.errInvalidInput);
        } else {
          setErrorText(copy.errGeneric);
        }
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccessText(copy.successNote);
    } catch {
      if (aliveRef.current) {
        setErrorText(copy.errGeneric);
      }
    } finally {
      submittingRef.current = false;
      if (aliveRef.current) {
        setSubmitting(false);
      }
    }
  };

  return (
    <div className="psb-pwd-section" data-psb="settings-change-password">
      <div className="st-subhead" style={{ marginTop: 0 }}>
        <h3 className="st-subhead-label">{copy.heading}</h3>
      </div>
      <form className="psb-pwd-form" onSubmit={(event) => void handleSubmit(event)}>
        <div className="psb-pwd-field">
          <label className="st-row-label" htmlFor="psb-pwd-current">
            {copy.currentLabel}
          </label>
          <input
            autoComplete="current-password"
            className="field-input"
            data-psb="pwd-current-input"
            disabled={submitting || props.readOnly === true}
            id="psb-pwd-current"
            maxLength={1024}
            onChange={(event) => setCurrentPassword(event.target.value)}
            type="password"
            value={currentPassword}
          />
        </div>
        <div className="psb-pwd-field">
          <label className="st-row-label" htmlFor="psb-pwd-new">
            {copy.newLabel}
          </label>
          <input
            autoComplete="new-password"
            className="field-input"
            data-psb="pwd-new-input"
            disabled={submitting || props.readOnly === true}
            id="psb-pwd-new"
            maxLength={1024}
            onChange={(event) => setNewPassword(event.target.value)}
            type="password"
            value={newPassword}
          />
        </div>
        <div className="psb-pwd-field">
          <label className="st-row-label" htmlFor="psb-pwd-confirm">
            {copy.confirmLabel}
          </label>
          <input
            autoComplete="new-password"
            className="field-input"
            data-psb="pwd-confirm-input"
            disabled={submitting || props.readOnly === true}
            id="psb-pwd-confirm"
            maxLength={1024}
            onChange={(event) => setConfirmPassword(event.target.value)}
            type="password"
            value={confirmPassword}
          />
        </div>
        {errorText !== null ? (
          <p className="st-inline-err" data-psb="pwd-error" role="alert">
            {errorText}
          </p>
        ) : null}
        {successText !== null ? (
          <p className="st-inline-ok" data-psb="pwd-success" role="status">
            {successText}
          </p>
        ) : null}
        <div className="psb-pwd-actions">
          <button
            className="btn btn-sm btn-with-icon"
            data-psb="pwd-submit-btn"
            disabled={submitting || props.readOnly === true}
            type="submit"
          >
            <LockIcon size={14} />
            <span>{submitting ? copy.submittingBtn : copy.submitBtn}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
