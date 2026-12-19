import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { ConfirmDialog, InlineAlert } from '@psb/ui-kit';

import { interpolate, messages, useUiLanguage } from '../../app/messages.js';
import type { StudioClient } from '../../data/client.js';
import type {
  DeployLedgerEntryView,
  DeployOverviewPayload,
  DeployPreflightPayload,
  DeploySyncExecutionResultView,
  DeploySyncPlanPayload,
  DeploySyncPlatformView,
} from '../../data/types.js';
import { deploySyncCopy } from './deploy-sync-copy.js';
import {
  applyOverviewTargetsToForm,
  canRollbackLedgerEntry,
  defaultDeploySecretInputs,
  defaultDeploySyncForm,
  formatSaveVaultError,
  formatSyncBytes,
  formatSyncPhaseLabel,
  hasRequiredTargetFields,
  hasSecretInputForPlatform,
  hasVaultSecretForPlatform,
  isSyncPlatformName,
  resolveDeployActionError,
  resolveTargetForRollback,
  targetFromForm,
  vaultProfileKey,
  type DeploySecretInputs,
  type DeploySyncFormState,
  type DeploySyncViewProps,
} from './deploy-sync-state.js';

function IconCloudSync(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="14"
      stroke="currentColor"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <path d="M4.5 12h7.2a2.5 2.5 0 0 0 .3-4.98 3.8 3.8 0 0 0-7.3-1.02A2.8 2.8 0 0 0 4.5 12Z" />
      <path d="M8 10.5V6.8M6.4 8.3 8 6.7l1.6 1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconLockVault(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="13"
      stroke="currentColor"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="13"
    >
      <rect height="6.5" rx="1.2" width="10" x="3" y="7" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

function IconSearchCheck(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="13"
      stroke="currentColor"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="13"
    >
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.5 10.5 3 3" strokeLinecap="round" />
    </svg>
  );
}

function IconRollbackArrow(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="13"
      stroke="currentColor"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="13"
    >
      <path d="M3.5 6.5h6.2a3.5 3.5 0 1 1 0 7H6.5" strokeLinecap="round" />
      <path d="M6 4 3.5 6.5 6 9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconTrashBin(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="13"
      stroke="currentColor"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="13"
    >
      <path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" strokeLinecap="round" />
    </svg>
  );
}

function IconGitHubBranch(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="14"
      stroke="currentColor"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <circle cx="5" cy="3.8" r="1.6" />
      <circle cx="11" cy="6.2" r="1.6" />
      <circle cx="5" cy="12.2" r="1.6" />
      <path d="M5 5.4v5.2M11 7.8v1.2a2.2 2.2 0 0 1-2.2 2.2H6.6" strokeLinecap="round" />
    </svg>
  );
}

function IconOssBucket(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="14"
      stroke="currentColor"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <ellipse cx="8" cy="4.2" rx="4.8" ry="1.8" />
      <path d="M3.2 4.2v7.6c0 1 2.15 1.8 4.8 1.8s4.8-.8 4.8-1.8V4.2" />
      <path d="M3.2 8c0 1 2.15 1.8 4.8 1.8s4.8-.8 4.8-1.8" />
    </svg>
  );
}

function IconSaveFloppy(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="13"
      stroke="currentColor"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="13"
    >
      <path d="M3 2.8h8.2l2 2v8.4H3V2.8Z" strokeLinejoin="round" />
      <path d="M5.2 2.8v3.4h4.6V2.8M5.2 13.2V9.5h5.6v3.7" />
    </svg>
  );
}

function IconEditKey(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="13"
      stroke="currentColor"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="13"
    >
      <circle cx="5.5" cy="8" r="2.7" />
      <path d="M8.2 8h5.3M11.6 8v2.2M13.5 8v1.7" strokeLinecap="round" />
    </svg>
  );
}

function renderPlatformIcon(platform: DeploySyncPlatformView): ReactElement {
  switch (platform) {
    case 'cloudflare-pages':
      return <IconCloudSync />;
    case 'github-pages':
      return <IconGitHubBranch />;
    case 'alibaba-oss':
      return <IconOssBucket />;
  }
}

export function DeploySyncView(props: DeploySyncViewProps): ReactElement {
  const lang = useUiLanguage();
  const copy = deploySyncCopy(lang);
  const uid = useId();
  const platforms: readonly DeploySyncPlatformView[] = [
    'cloudflare-pages',
    'github-pages',
    'alibaba-oss',
  ];

  const busy =
    props.readOnly ||
    props.publishRunning ||
    props.buildRunning === true ||
    props.syncing ||
    props.planning;
  const targetReady = hasRequiredTargetFields(props.platform, props.form);
  const hasStoredSecret = props.vaultMaskedHint !== null;
  const canRunRemote =
    props.isDesktopAvailable &&
    props.encryptionAvailable &&
    targetReady &&
    hasStoredSecret &&
    !busy;
  const snapshots = props.overview?.snapshots;
  const snapshotIds = new Set((snapshots?.snapshots ?? []).map((s) => s.snapshotId));
  const history = props.overview?.ledger.history ?? [];
  const stepState =
    props.actionError !== null || (props.lastResult !== null && !props.lastResult.ok)
      ? 'error'
      : props.syncing || props.planning
        ? 'active'
        : history.length > 0 || (props.lastResult !== null && props.lastResult.ok)
          ? 'done'
          : props.stepBaseReady === true
            ? 'active'
            : 'upcoming';

  return (
    <div className="pub-step-item" data-psb="publish-step-sync-item" data-step-state={stepState}>
      <div aria-hidden="true" className="pub-step-rail">
        <span className="pub-step-node">4</span>
        <span className="pub-step-connector" />
      </div>
      <section
        aria-label={copy.heading}
        className="pub-step-box pub-sync-box"
        data-psb="deploy-sync-section"
        data-testid="deploy-sync-section"
      >
        <h3 className="pub-step-title">
          <span>{copy.heading}</span>
        </h3>

        {!props.isDesktopAvailable ? (
          <InlineAlert tone="info">{copy.desktopOnlyHint}</InlineAlert>
        ) : null}

        {props.isDesktopAvailable && !props.encryptionAvailable ? (
          <InlineAlert tone="warning">{copy.vaultUnavailableWarning}</InlineAlert>
        ) : null}

        {props.readOnly ? <InlineAlert tone="warning">{copy.readOnlyNotice}</InlineAlert> : null}

        <div className="pub-sync-platforms" role="tablist">
          {platforms.map((p) => {
            const active = props.platform === p;
            return (
              <button
                aria-label={copy.platformLabels[p]}
                aria-selected={active}
                className={`btn btn-sm pub-sync-tab${active ? ' is-active' : ''}`}
                data-psb={`deploy-platform-${p}`}
                key={p}
                onClick={() => {
                  props.onSelectPlatform(p);
                }}
                role="tab"
                title={copy.platformLabels[p]}
                type="button"
              >
                {renderPlatformIcon(p)}
                <span>{copy.platformTabLabels[p]}</span>
              </button>
            );
          })}
        </div>

        <div className="pub-sync-root-note">
          <p className="pub-muted-note">
            <strong>{copy.rootDirLabel}</strong>
            {messages.app.colon}
            {copy.rootDirHint}
          </p>
        </div>

        <div className="pub-sync-fields">
          {props.platform === 'cloudflare-pages' ? (
            <>
              <div className="pub-sync-field">
                <label htmlFor={`${uid}-cf-acc`}>{copy.fields.cfAccountId}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-cf-acc`}
                  onChange={(e) => props.onChangeForm({ cfAccountId: e.target.value })}
                  placeholder={copy.fields.cfAccountIdPlaceholder}
                  type="text"
                  value={props.form.cfAccountId}
                />
              </div>
              <div className="pub-sync-field">
                <label htmlFor={`${uid}-cf-proj`}>{copy.fields.cfProjectName}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-cf-proj`}
                  onChange={(e) => props.onChangeForm({ cfProjectName: e.target.value })}
                  placeholder="light-studio-site"
                  type="text"
                  value={props.form.cfProjectName}
                />
              </div>
              <div className="pub-sync-field">
                <label htmlFor={`${uid}-cf-branch`}>{copy.fields.cfBranch}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-cf-branch`}
                  onChange={(e) => props.onChangeForm({ cfBranch: e.target.value })}
                  type="text"
                  value={props.form.cfBranch}
                />
              </div>
              <div className="pub-sync-field">
                <label htmlFor={`${uid}-cf-env`}>{copy.fields.cfEnvironment}</label>
                <select
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-cf-env`}
                  onChange={(e) =>
                    props.onChangeForm({
                      cfEnvironment: e.target.value === 'preview' ? 'preview' : 'production',
                    })
                  }
                  value={props.form.cfEnvironment}
                >
                  <option value="production">{copy.fields.cfEnvProd}</option>
                  <option value="preview">{copy.fields.cfEnvPreview}</option>
                </select>
              </div>
              <div className="pub-sync-field pub-sync-field-wide">
                <label htmlFor={`${uid}-cf-dom`}>{copy.fields.customDomainOptional}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-cf-dom`}
                  onChange={(e) => props.onChangeForm({ cfCustomDomain: e.target.value })}
                  placeholder="photos.example.com"
                  type="text"
                  value={props.form.cfCustomDomain}
                />
              </div>
            </>
          ) : null}

          {props.platform === 'github-pages' ? (
            <>
              <div className="pub-sync-field">
                <label htmlFor={`${uid}-gh-owner`}>{copy.fields.ghOwner}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-gh-owner`}
                  onChange={(e) => props.onChangeForm({ ghOwner: e.target.value })}
                  type="text"
                  value={props.form.ghOwner}
                />
              </div>
              <div className="pub-sync-field">
                <label htmlFor={`${uid}-gh-repo`}>{copy.fields.ghRepo}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-gh-repo`}
                  onChange={(e) => props.onChangeForm({ ghRepo: e.target.value })}
                  type="text"
                  value={props.form.ghRepo}
                />
              </div>
              <div className="pub-sync-field">
                <label htmlFor={`${uid}-gh-branch`}>{copy.fields.ghBranch}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-gh-branch`}
                  onChange={(e) => props.onChangeForm({ ghBranch: e.target.value })}
                  type="text"
                  value={props.form.ghBranch}
                />
              </div>
              <div className="pub-sync-field">
                <label htmlFor={`${uid}-gh-dir`}>{copy.fields.ghPublishDir}</label>
                <select
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-gh-dir`}
                  onChange={(e) =>
                    props.onChangeForm({
                      ghPublishDir: e.target.value === '/docs' ? '/docs' : '/',
                    })
                  }
                  value={props.form.ghPublishDir}
                >
                  <option value="/">{copy.fields.ghDirRoot}</option>
                  <option value="/docs">{copy.fields.ghDirDocs}</option>
                </select>
              </div>
              <div className="pub-sync-field pub-sync-field-wide">
                <label htmlFor={`${uid}-gh-dom`}>{copy.fields.customDomainOptional}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-gh-dom`}
                  onChange={(e) => props.onChangeForm({ ghCustomDomain: e.target.value })}
                  placeholder="photos.example.com"
                  type="text"
                  value={props.form.ghCustomDomain}
                />
              </div>
            </>
          ) : null}

          {props.platform === 'alibaba-oss' ? (
            <>
              <div className="pub-sync-field">
                <label htmlFor={`${uid}-oss-reg`}>{copy.fields.ossRegion}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-oss-reg`}
                  onChange={(e) => props.onChangeForm({ ossRegion: e.target.value })}
                  placeholder="cn-hongkong"
                  type="text"
                  value={props.form.ossRegion}
                />
              </div>
              <div className="pub-sync-field">
                <label htmlFor={`${uid}-oss-bucket`}>{copy.fields.ossBucket}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-oss-bucket`}
                  onChange={(e) => props.onChangeForm({ ossBucket: e.target.value })}
                  type="text"
                  value={props.form.ossBucket}
                />
              </div>
              <div className="pub-sync-field">
                <label htmlFor={`${uid}-oss-prefix`}>{copy.fields.ossPrefix}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-oss-prefix`}
                  onChange={(e) => props.onChangeForm({ ossPrefix: e.target.value })}
                  type="text"
                  value={props.form.ossPrefix}
                />
              </div>
              <div className="pub-sync-field">
                <label htmlFor={`${uid}-oss-dom`}>{copy.fields.ossCustomDomain}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-oss-dom`}
                  onChange={(e) => props.onChangeForm({ ossCustomDomain: e.target.value })}
                  placeholder="gallery.example.com"
                  type="text"
                  value={props.form.ossCustomDomain}
                />
              </div>
            </>
          ) : null}
        </div>

        <div className="pub-step-actions">
          <button
            className="btn btn-sm btn-with-icon"
            data-testid="deploy-save-target"
            disabled={props.readOnly || !targetReady || props.syncing}
            onClick={props.onSaveTarget}
            type="button"
          >
            <IconSaveFloppy />
            <span>{copy.vault.saveTargetBtn}</span>
          </button>
        </div>

        {props.targetSavedNotice !== undefined && props.targetSavedNotice !== null ? (
          <p className="pub-muted-note" data-testid="deploy-target-saved-notice" role="status">
            {props.targetSavedNotice}
          </p>
        ) : null}

        {props.isDesktopAvailable ? (
          <div className="pub-sync-vault-box" data-testid="deploy-vault-box">
            <div className="pub-sync-vault-head">
              <span className="pub-sync-vault-title">
                <IconLockVault />
                <span>{copy.vault.title}</span>
              </span>
              <span className="pub-muted-note" data-testid="deploy-vault-status">
                {props.vaultMaskedHint !== null
                  ? interpolate(copy.vault.savedWithHint, { hint: props.vaultMaskedHint })
                  : copy.vault.notSaved}
              </span>
            </div>

            {!hasStoredSecret || props.editingSecret ? (
              <div className="pub-sync-secret-form">
                {props.platform === 'cloudflare-pages' ? (
                  <div className="pub-sync-field">
                    <label htmlFor={`${uid}-cf-tok`}>{copy.fields.cfApiToken}</label>
                    <input
                      autoComplete="off"
                      disabled={!props.encryptionAvailable || props.readOnly}
                      id={`${uid}-cf-tok`}
                      onChange={(e) => props.onChangeSecrets({ cfApiToken: e.target.value })}
                      type="password"
                      value={props.secrets.cfApiToken}
                    />
                  </div>
                ) : null}
                {props.platform === 'github-pages' ? (
                  <div className="pub-sync-field">
                    <label htmlFor={`${uid}-gh-tok`}>{copy.fields.ghToken}</label>
                    <input
                      autoComplete="off"
                      disabled={!props.encryptionAvailable || props.readOnly}
                      id={`${uid}-gh-tok`}
                      onChange={(e) => props.onChangeSecrets({ ghToken: e.target.value })}
                      type="password"
                      value={props.secrets.ghToken}
                    />
                  </div>
                ) : null}
                {props.platform === 'alibaba-oss' ? (
                  <div className="pub-sync-fields">
                    <div className="pub-sync-field">
                      <label htmlFor={`${uid}-oss-akid`}>{copy.fields.ossAkId}</label>
                      <input
                        autoComplete="off"
                        disabled={!props.encryptionAvailable || props.readOnly}
                        id={`${uid}-oss-akid`}
                        onChange={(e) => props.onChangeSecrets({ ossAccessKeyId: e.target.value })}
                        type="text"
                        value={props.secrets.ossAccessKeyId}
                      />
                    </div>
                    <div className="pub-sync-field">
                      <label htmlFor={`${uid}-oss-aks`}>{copy.fields.ossAkSecret}</label>
                      <input
                        autoComplete="off"
                        disabled={!props.encryptionAvailable || props.readOnly}
                        id={`${uid}-oss-aks`}
                        onChange={(e) =>
                          props.onChangeSecrets({ ossAccessKeySecret: e.target.value })
                        }
                        type="password"
                        value={props.secrets.ossAccessKeySecret}
                      />
                    </div>
                  </div>
                ) : null}

                <div className="pub-step-actions">
                  <button
                    className="btn btn-sm btn-with-icon"
                    data-testid="deploy-save-secret"
                    disabled={
                      !props.encryptionAvailable ||
                      props.readOnly ||
                      !hasSecretInputForPlatform(props.platform, props.secrets)
                    }
                    onClick={props.onSaveSecret}
                    type="button"
                  >
                    <IconLockVault />
                    <span>{copy.vault.saveSecretBtn}</span>
                  </button>
                  {hasStoredSecret ? (
                    <button
                      className="btn btn-sm"
                      onClick={() => props.onToggleEditSecret(false)}
                      type="button"
                    >
                      <span>{copy.vault.cancelEditBtn}</span>
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="pub-step-actions">
                <button
                  className="btn btn-sm btn-with-icon"
                  disabled={props.readOnly}
                  onClick={() => props.onToggleEditSecret(true)}
                  type="button"
                >
                  <IconEditKey />
                  <span>{copy.vault.replaceSecretBtn}</span>
                </button>
                <button
                  className="btn btn-sm btn-with-icon"
                  data-testid="deploy-delete-secret"
                  disabled={props.readOnly}
                  onClick={props.onDeleteSecret}
                  type="button"
                >
                  <IconTrashBin />
                  <span>{copy.vault.removeSecretBtn}</span>
                </button>
              </div>
            )}

            {props.vaultMessage !== null ? (
              <p className="pub-muted-note" role="status">
                {props.vaultMessage}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="pub-step-actions">
          <button
            className="btn btn-sm btn-with-icon"
            data-testid="deploy-check-plan"
            disabled={!canRunRemote}
            onClick={props.onCheckPlan}
            type="button"
          >
            <IconSearchCheck />
            <span>{props.planning ? copy.actions.checkingPlan : copy.actions.checkPlanBtn}</span>
          </button>

          {props.plan !== null ? (
            <button
              className="btn btn-primary btn-sm btn-with-icon"
              data-testid="deploy-sync-open-confirm"
              disabled={!canRunRemote}
              onClick={props.onOpenDiffConfirm}
              type="button"
            >
              <IconCloudSync />
              <span>{props.syncing ? copy.actions.syncingBtn : copy.actions.syncNowBtn}</span>
            </button>
          ) : null}
        </div>

        {props.syncing && props.syncProgress !== null ? (
          <div className="pub-progress" data-testid="deploy-sync-progress">
            <div className="pub-progress-head">
              <span>{formatSyncPhaseLabel(props.syncProgress.phase, copy)}</span>
              <span className="num">
                {props.syncProgress.done}/{props.syncProgress.total}
              </span>
            </div>
            <progress
              max={Math.max(1, props.syncProgress.total)}
              value={Math.min(props.syncProgress.done, Math.max(1, props.syncProgress.total))}
            />
          </div>
        ) : null}

        {props.actionError !== null ? (
          <InlineAlert tone="danger">{props.actionError}</InlineAlert>
        ) : null}

        {props.preflight !== null && props.preflight.notices.length > 0 ? (
          <div className="pub-sync-notices" data-testid="deploy-preflight-notices">
            {props.preflight.notices.map((n, idx) => (
              <InlineAlert
                key={`${n.code}-${String(idx)}`}
                tone={
                  n.severity === 'error' ? 'danger' : n.severity === 'warning' ? 'warning' : 'info'
                }
              >
                {n.message}
              </InlineAlert>
            ))}
          </div>
        ) : null}

        {props.plan !== null ? (
          <div className="pub-export-check" data-testid="deploy-plan-summary">
            <p>
              {interpolate(copy.diffDialog.summaryCounts, {
                added: props.plan.diff.added.length,
                updated: props.plan.diff.updated.length,
                deleted: props.plan.diff.deleted.length,
                unchanged: props.plan.diff.unchangedCount,
              })}
            </p>
            <p className="pub-muted-note">{copy.diffDialog.safeDeleteNote}</p>
          </div>
        ) : null}

        {props.lastResult !== null ? (
          props.lastResult.ok ? (
            <div className="pub-success-box" data-testid="deploy-sync-success">
              <p className="pub-success-title">
                {props.lastActionKind === 'rollback' ? copy.result.rollbackOk : copy.result.syncOk}
              </p>
              <p className="pub-muted-note">
                {interpolate(copy.result.syncSummary, {
                  uploaded: props.lastResult.uploadedCount,
                  deleted: props.lastResult.deletedCount,
                })}
              </p>
              {props.lastResult.url !== undefined ? (
                <p>
                  <a href={props.lastResult.url} rel="noreferrer" target="_blank">
                    {props.lastResult.url}
                  </a>
                </p>
              ) : null}
            </div>
          ) : (
            <InlineAlert tone="danger">
              {props.lastResult.error ?? copy.errors.syncStartFailed}
            </InlineAlert>
          )
        ) : null}

        <div className="pub-sync-history" data-testid="deploy-sync-history">
          <div className="pub-rollback-head">
            <h4 className="pub-rollback-title">{copy.history.title}</h4>
            {snapshots !== undefined && snapshots.snapshots.length > 0 ? (
              <button
                className="btn btn-sm btn-with-icon"
                data-testid="deploy-clear-snapshots"
                disabled={props.readOnly || props.syncing}
                onClick={props.onOpenClearSnapshotsConfirm ?? props.onClearSnapshots}
                type="button"
              >
                <IconTrashBin />
                <span>{copy.actions.clearSnapshotsBtn}</span>
              </button>
            ) : null}
          </div>

          {snapshots !== undefined && snapshots.snapshots.length > 0 ? (
            <p className="pub-muted-note num">
              {interpolate(copy.history.snapshotsNote, {
                count: snapshots.snapshots.length,
                size: formatSyncBytes(snapshots.totalBytes),
              })}
            </p>
          ) : null}

          {history.length === 0 ? (
            <p className="pub-muted-note">{copy.history.empty}</p>
          ) : (
            <ul className="psb-rollback-releases">
              {history.map((entry) => {
                const rbCheck = canRollbackLedgerEntry(entry, snapshotIds);
                const entryHasSecret = hasVaultSecretForPlatform(
                  entry.platform,
                  props.vaultHintsByPlatform,
                  props.platform,
                  props.vaultMaskedHint,
                );
                const entryTargetReady =
                  resolveTargetForRollback(entry.platform, props.overview, props.form) !== null;
                const canRollback =
                  rbCheck.allowed &&
                  !busy &&
                  props.isDesktopAvailable &&
                  entryHasSecret &&
                  entryTargetReady;
                const platformLabel = isSyncPlatformName(entry.platform)
                  ? copy.platformLabels[entry.platform]
                  : entry.platform;
                return (
                  <li className="pub-release-row" key={entry.id}>
                    <div className="pub-release-meta">
                      <span className="pub-release-time">
                        {entry.publishedAt.slice(0, 19).replace('T', ' ')}
                      </span>
                      <a href={entry.url} rel="noreferrer" target="_blank">
                        {entry.url}
                      </a>
                      <span className="pub-muted-note">
                        {platformLabel} · {copy.history.verifyLabels[entry.verifyStatus]}
                        {rbCheck.reason === 'snapshot-missing'
                          ? ` · ${copy.actions.snapshotMissingTip}`
                          : ''}
                      </span>
                    </div>
                    <button
                      className="btn btn-sm btn-with-icon"
                      data-testid={`deploy-rollback-${entry.id}`}
                      disabled={!canRollback}
                      onClick={() => props.onOpenRollback(entry)}
                      type="button"
                    >
                      <IconRollbackArrow />
                      <span>{copy.actions.rollbackBtn}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <ConfirmDialog
          cancelLabel={copy.diffDialog.cancelBtn}
          confirmLabel={copy.diffDialog.confirmBtn}
          message={
            props.plan === null
              ? ''
              : interpolate(copy.diffDialog.summaryCounts, {
                  added: props.plan.diff.added.length,
                  updated: props.plan.diff.updated.length,
                  deleted: props.plan.diff.deleted.length,
                  unchanged: props.plan.diff.unchangedCount,
                })
          }
          onCancel={props.onCancelDiffConfirm}
          onConfirm={props.onConfirmSync}
          open={props.diffConfirmOpen}
          title={copy.diffDialog.title}
        >
          <div className="pub-confirm">
            {props.plan?.resolvedUrl !== undefined ? (
              <p>
                <strong>{copy.diffDialog.targetUrlLabel}</strong>
                {messages.app.colon}
                <code>{props.plan.resolvedUrl}</code>
              </p>
            ) : null}
            {props.plan !== null && !props.plan.managedManifestFound ? (
              <InlineAlert tone="info">{copy.diffDialog.firstManifestNote}</InlineAlert>
            ) : null}
            <InlineAlert tone="info">{copy.diffDialog.safeDeleteNote}</InlineAlert>
          </div>
        </ConfirmDialog>

        <ConfirmDialog
          cancelLabel={copy.rollbackDialog.cancelBtn}
          confirmLabel={copy.rollbackDialog.confirmBtn}
          message={copy.rollbackDialog.message}
          onCancel={props.onCancelRollback}
          onConfirm={props.onConfirmRollback}
          open={props.rollbackTarget !== null}
          title={copy.rollbackDialog.title}
        />

        <ConfirmDialog
          cancelLabel={copy.clearSnapshotsDialog.cancelBtn}
          confirmLabel={copy.clearSnapshotsDialog.confirmBtn}
          message={copy.clearSnapshotsDialog.message}
          onCancel={props.onCancelClearSnapshotsConfirm ?? (() => undefined)}
          onConfirm={props.onClearSnapshots}
          open={props.clearSnapshotsConfirmOpen === true}
          title={copy.clearSnapshotsDialog.title}
        />
      </section>
    </div>
  );
}

interface EpochScoped<T> {
  readonly epoch: number;
  readonly value: T;
}

export function DeploySyncSection(props: {
  readonly client: StudioClient;
  readonly isServerMode: boolean;
  readonly projectRoot?: string;
  readonly readOnly: boolean;
  readonly publishRunning: boolean;
  readonly buildRunning?: boolean;
  readonly publishEpoch?: number;
  readonly stepBaseReady?: boolean;
}): ReactElement | null {
  const lang = useUiLanguage();
  const copy = deploySyncCopy(lang);
  const desktop = typeof window !== 'undefined' ? window.psbDesktop : undefined;
  const isDesktopAvailable = desktop?.deployVaultStatus !== undefined;
  const currentEpoch = props.publishEpoch ?? 0;

  const [platform, setPlatform] = useState<DeploySyncPlatformView>('cloudflare-pages');
  const [form, setForm] = useState<DeploySyncFormState>(defaultDeploySyncForm);
  const [secrets, setSecrets] = useState<DeploySecretInputs>(defaultDeploySecretInputs);
  const [encryptionAvailable, setEncryptionAvailable] = useState(true);
  const [vaultProfiles, setVaultProfiles] = useState<
    Readonly<Record<string, { readonly maskedHint: string }>>
  >({});
  const [editingSecret, setEditingSecret] = useState(false);
  const [vaultMessage, setVaultMessage] = useState<string | null>(null);
  const [targetSavedNotice, setTargetSavedNotice] = useState<string | null>(null);
  const [overview, setOverview] = useState<DeployOverviewPayload | null>(null);
  const [planning, setPlanning] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{
    readonly phase: string;
    readonly done: number;
    readonly total: number;
  } | null>(null);
  const [preflightState, setPreflightState] = useState<EpochScoped<DeployPreflightPayload> | null>(
    null,
  );
  const [planState, setPlanState] = useState<EpochScoped<DeploySyncPlanPayload> | null>(null);
  const [diffConfirmOpen, setDiffConfirmOpen] = useState(false);
  const [clearSnapshotsConfirmOpen, setClearSnapshotsConfirmOpen] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState<DeployLedgerEntryView | null>(null);
  const [lastActionKind, setLastActionKind] = useState<'sync' | 'rollback'>('sync');
  const [lastResult, setLastResult] = useState<DeploySyncExecutionResultView | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const activeTaskIdRef = useRef<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const aliveRef = useRef(true);
  const planSeqRef = useRef(0);

  const preflight = preflightState?.epoch === currentEpoch ? preflightState.value : null;
  const plan = planState?.epoch === currentEpoch ? planState.value : null;

  const vaultHintsByPlatform: Partial<Record<DeploySyncPlatformView, string>> = {};
  for (const p of ['cloudflare-pages', 'github-pages', 'alibaba-oss'] as const) {
    const hint = vaultProfiles[vaultProfileKey(props.projectRoot, p)]?.maskedHint;
    if (hint !== undefined) {
      vaultHintsByPlatform[p] = hint;
    }
  }
  const profileKey = vaultProfileKey(props.projectRoot, platform);
  const vaultMaskedHint = vaultHintsByPlatform[platform] ?? null;

  const clearPollTimer = useCallback((): void => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      activeTaskIdRef.current = null;
      clearPollTimer();
    };
  }, [clearPollTimer]);

  const refreshOverview = useCallback((): void => {
    if (props.isServerMode) return;
    void props.client
      .deployOverview()
      .then((res) => {
        if (res.ok && aliveRef.current) {
          setOverview(res.value);
          setForm((prev) => applyOverviewTargetsToForm(res.value.targets.targets, prev));
        }
      })
      .catch(() => undefined);
  }, [props.client, props.isServerMode]);

  const refreshVault = useCallback((): void => {
    if (desktop?.deployVaultStatus === undefined) return;
    void desktop
      .deployVaultStatus()
      .then((status) => {
        if (!aliveRef.current) return;
        setEncryptionAvailable(status.encryptionAvailable);
        const map: Record<string, { readonly maskedHint: string }> = {};
        for (const [k, v] of Object.entries(status.profiles)) {
          map[k] = { maskedHint: v.maskedHint };
        }
        setVaultProfiles(map);
      })
      .catch(() => undefined);
  }, [desktop]);

  useEffect(() => {
    refreshOverview();
    refreshVault();
  }, [refreshOverview, refreshVault]);

  const pollUntilTaskDone = useCallback(
    (taskId: string): void => {
      const check = (id: string): void => {
        void props.client
          .deployTaskStatus(id)
          .then((res) => {
            if (!aliveRef.current || activeTaskIdRef.current !== id) {
              return;
            }
            if (!res.ok) {
              clearPollTimer();
              activeTaskIdRef.current = null;
              setSyncing(false);
              setSyncProgress(null);
              setActionError(resolveDeployActionError(res, copy.errors.pollLost, copy));
              return;
            }
            const val = res.value;
            if (val.status === 'done') {
              clearPollTimer();
              activeTaskIdRef.current = null;
              setSyncing(false);
              setSyncProgress(null);
              setLastResult(val.result);
              refreshOverview();
            } else {
              clearPollTimer();
              pollTimerRef.current = window.setTimeout(() => {
                if (activeTaskIdRef.current === id) {
                  check(id);
                }
              }, 1500);
            }
          })
          .catch(() => {
            if (!aliveRef.current || activeTaskIdRef.current !== id) {
              return;
            }
            clearPollTimer();
            activeTaskIdRef.current = null;
            setSyncing(false);
            setSyncProgress(null);
            setActionError(copy.errors.pollLost);
          });
      };
      check(taskId);
    },
    [clearPollTimer, copy, props.client, refreshOverview],
  );

  useEffect(
    () =>
      props.client.subscribe((event) => {
        const currentId = activeTaskIdRef.current;
        if (currentId === null) return;
        if (event.type === 'task.progress' && event.taskId === currentId) {
          setSyncProgress({ phase: event.phase, done: event.done, total: event.total });
        } else if (event.type === 'task.done' && event.taskId === currentId) {
          pollUntilTaskDone(currentId);
        }
      }),
    [pollUntilTaskDone, props.client],
  );

  if (props.isServerMode) {
    return null;
  }

  const handleSaveTarget = (): void => {
    setActionError(null);
    setTargetSavedNotice(null);
    void props.client
      .saveDeployTarget(targetFromForm(platform, form))
      .then((res) => {
        if (res.ok) {
          setOverview((prev) => (prev === null ? prev : { ...prev, targets: res.value.targets }));
          setTargetSavedNotice(copy.vault.targetSavedOk);
        } else {
          setActionError(resolveDeployActionError(res, copy.vault.saveTargetFailed, copy));
        }
      })
      .catch(() => {
        setActionError(copy.vault.saveTargetFailed);
      });
  };

  const handleSaveSecret = (): void => {
    if (desktop?.deployVaultSave === undefined) return;
    setVaultMessage(null);
    setActionError(null);
    const creds: Record<string, string> =
      platform === 'cloudflare-pages'
        ? { apiToken: secrets.cfApiToken.trim() }
        : platform === 'github-pages'
          ? { token: secrets.ghToken.trim() }
          : {
              accessKeyId: secrets.ossAccessKeyId.trim(),
              accessKeySecret: secrets.ossAccessKeySecret.trim(),
            };
    void desktop
      .deployVaultSave({ profileKey, platform, credentials: creds })
      .then((res) => {
        if (res.ok) {
          setSecrets(defaultDeploySecretInputs);
          setEditingSecret(false);
          setVaultMessage(copy.vault.savedOk);
          refreshVault();
        } else {
          setVaultMessage(formatSaveVaultError(res.reason, copy));
        }
      })
      .catch(() => {
        setVaultMessage(copy.vault.saveSecretErrors.fallback);
      });
  };

  const handleDeleteSecret = (): void => {
    if (desktop?.deployVaultDelete === undefined) return;
    void desktop
      .deployVaultDelete(profileKey)
      .then(() => {
        setVaultMessage(null);
        setEditingSecret(false);
        setPlanState(null);
        setPreflightState(null);
        setActionError(null);
        refreshVault();
      })
      .catch(() => undefined);
  };

  const runViaDesktopVault = async (
    action: 'preflight' | 'plan' | 'sync' | 'rollback',
    extraPayload: Record<string, unknown> = {},
    overrideTarget?: ReturnType<typeof targetFromForm>,
    overrideProfileKey?: string,
  ): Promise<{
    readonly ok: boolean;
    readonly value?: unknown;
    readonly errorKind?: string;
    readonly reason?: string;
    readonly precondition?: Readonly<{ readonly reason?: string; readonly path?: string }>;
    readonly usage?: Readonly<{ readonly arg?: string; readonly expected?: string }>;
    readonly message?: string;
  }> => {
    if (desktop?.deployRunWithSecret === undefined) {
      return { ok: false, errorKind: 'precondition' };
    }
    const target = overrideTarget ?? targetFromForm(platform, form);
    const saved = await props.client.saveDeployTarget(target);
    if (!saved.ok) {
      return saved;
    }
    setOverview((prev) => (prev === null ? prev : { ...prev, targets: saved.value.targets }));
    return (await desktop.deployRunWithSecret({
      action,
      profileKey: overrideProfileKey ?? profileKey,
      payload: { target, ...extraPayload },
    })) as {
      readonly ok: boolean;
      readonly value?: unknown;
      readonly errorKind?: string;
      readonly reason?: string;
      readonly precondition?: Readonly<{ readonly reason?: string; readonly path?: string }>;
      readonly usage?: Readonly<{ readonly arg?: string; readonly expected?: string }>;
      readonly message?: string;
    };
  };

  const handleCheckPlan = (): void => {
    const seq = ++planSeqRef.current;
    setPlanning(true);
    setActionError(null);
    setTargetSavedNotice(null);
    setLastResult(null);
    void (async () => {
      try {
        const pre = await runViaDesktopVault('preflight');
        if (!aliveRef.current || planSeqRef.current !== seq) {
          return;
        }
        if (!pre.ok || pre.value === undefined) {
          setPreflightState(null);
          setPlanState(null);
          setActionError(resolveDeployActionError(pre, copy.errors.preflightFailed, copy));
          return;
        }
        const preVal = pre.value as DeployPreflightPayload;
        setPreflightState({ epoch: currentEpoch, value: preVal });
        if (!preVal.ok) {
          setPlanState(null);
          return;
        }
        const planRes = await runViaDesktopVault('plan');
        if (!aliveRef.current || planSeqRef.current !== seq) {
          return;
        }
        if (planRes.ok && planRes.value !== undefined) {
          setPlanState({ epoch: currentEpoch, value: planRes.value as DeploySyncPlanPayload });
        } else {
          setPlanState(null);
          setActionError(resolveDeployActionError(planRes, copy.errors.planFailed, copy));
        }
      } catch {
        if (!aliveRef.current || planSeqRef.current !== seq) {
          return;
        }
        setPlanState(null);
        setActionError(copy.errors.planFailed);
      } finally {
        if (aliveRef.current && planSeqRef.current === seq) {
          setPlanning(false);
        }
      }
    })();
  };

  const handleConfirmSync = (): void => {
    setDiffConfirmOpen(false);
    setSyncing(true);
    setLastActionKind('sync');
    setActionError(null);
    setTargetSavedNotice(null);
    setLastResult(null);
    setSyncProgress({ phase: 'queued', done: 0, total: 1 });
    void (async () => {
      try {
        const res = await runViaDesktopVault('sync');
        if (res.ok && typeof res.value === 'object' && res.value !== null) {
          const taskId = (res.value as { readonly taskId?: string }).taskId;
          if (typeof taskId === 'string') {
            activeTaskIdRef.current = taskId;
            clearPollTimer();
            pollTimerRef.current = window.setTimeout(() => {
              if (activeTaskIdRef.current === taskId) {
                pollUntilTaskDone(taskId);
              }
            }, 800);
            return;
          }
        }
        setSyncing(false);
        setSyncProgress(null);
        setActionError(resolveDeployActionError(res, copy.errors.syncStartFailed, copy));
      } catch {
        setSyncing(false);
        setSyncProgress(null);
        setActionError(copy.errors.syncStartFailed);
      }
    })();
  };

  const handleConfirmRollback = (): void => {
    const entry = rollbackTarget;
    setRollbackTarget(null);
    if (entry === null) return;
    const entryTarget = resolveTargetForRollback(entry.platform, overview, form);
    if (entryTarget === null) {
      setActionError(copy.errors.rollbackStartFailed);
      return;
    }
    setSyncing(true);
    setLastActionKind('rollback');
    setActionError(null);
    setTargetSavedNotice(null);
    setLastResult(null);
    setSyncProgress({ phase: 'queued', done: 0, total: 1 });
    void (async () => {
      try {
        const rbKey = vaultProfileKey(props.projectRoot, entryTarget.platform);
        if (desktop?.deployRunWithSecret === undefined) {
          setSyncing(false);
          setSyncProgress(null);
          return;
        }
        const res = (await desktop.deployRunWithSecret({
          action: 'rollback',
          profileKey: rbKey,
          payload: {
            target: entryTarget,
            ...(entry.remoteDeploymentId === undefined
              ? {}
              : { remoteDeploymentId: entry.remoteDeploymentId }),
            ...(entry.commitSha === undefined ? {} : { commitSha: entry.commitSha }),
            ...(entry.snapshotId === undefined ? {} : { snapshotId: entry.snapshotId }),
          },
        })) as {
          readonly ok: boolean;
          readonly value?: { readonly taskId?: string };
          readonly errorKind?: string;
          readonly reason?: string;
          readonly precondition?: Readonly<{ readonly reason?: string; readonly path?: string }>;
          readonly usage?: Readonly<{ readonly arg?: string; readonly expected?: string }>;
          readonly message?: string;
        };
        if (res.ok && typeof res.value?.taskId === 'string') {
          activeTaskIdRef.current = res.value.taskId;
          const tid = res.value.taskId;
          clearPollTimer();
          pollTimerRef.current = window.setTimeout(() => {
            if (activeTaskIdRef.current === tid) {
              pollUntilTaskDone(tid);
            }
          }, 800);
          return;
        }
        setSyncing(false);
        setSyncProgress(null);
        setActionError(resolveDeployActionError(res, copy.errors.rollbackStartFailed, copy));
      } catch {
        setSyncing(false);
        setSyncProgress(null);
        setActionError(copy.errors.rollbackStartFailed);
      }
    })();
  };

  const handleClearSnapshots = (): void => {
    setClearSnapshotsConfirmOpen(false);
    setActionError(null);
    void props.client
      .clearDeploySnapshots()
      .then((res) => {
        if (res.ok) {
          refreshOverview();
        } else {
          setActionError(resolveDeployActionError(res, copy.errors.clearSnapshotsFailed, copy));
        }
      })
      .catch(() => {
        setActionError(copy.errors.clearSnapshotsFailed);
      });
  };

  return (
    <DeploySyncView
      actionError={actionError}
      buildRunning={props.buildRunning === true}
      clearSnapshotsConfirmOpen={clearSnapshotsConfirmOpen}
      diffConfirmOpen={diffConfirmOpen}
      editingSecret={editingSecret}
      encryptionAvailable={encryptionAvailable}
      form={form}
      isDesktopAvailable={isDesktopAvailable}
      lastActionKind={lastActionKind}
      lastResult={lastResult}
      onCancelClearSnapshotsConfirm={() => setClearSnapshotsConfirmOpen(false)}
      onCancelDiffConfirm={() => setDiffConfirmOpen(false)}
      onCancelRollback={() => setRollbackTarget(null)}
      onChangeForm={(patch) => {
        setForm((prev) => ({ ...prev, ...patch }));
        setPlanState(null);
        setPreflightState(null);
        setTargetSavedNotice(null);
        setActionError(null);
      }}
      onChangeSecrets={(patch) => setSecrets((prev) => ({ ...prev, ...patch }))}
      onCheckPlan={handleCheckPlan}
      onClearSnapshots={handleClearSnapshots}
      onConfirmRollback={handleConfirmRollback}
      onConfirmSync={handleConfirmSync}
      onDeleteSecret={handleDeleteSecret}
      onOpenClearSnapshotsConfirm={() => setClearSnapshotsConfirmOpen(true)}
      onOpenDiffConfirm={() => setDiffConfirmOpen(true)}
      onOpenRollback={(entry) => setRollbackTarget(entry)}
      onSaveSecret={handleSaveSecret}
      onSaveTarget={handleSaveTarget}
      onSelectPlatform={(next) => {
        planSeqRef.current += 1;
        setPlanning(false);
        setPlatform(next);
        setPlanState(null);
        setPreflightState(null);
        setEditingSecret(false);
        setVaultMessage(null);
        setTargetSavedNotice(null);
        setActionError(null);
      }}
      onToggleEditSecret={setEditingSecret}
      overview={overview}
      plan={plan}
      planning={planning}
      platform={platform}
      preflight={preflight}
      publishRunning={props.publishRunning}
      readOnly={props.readOnly}
      rollbackTarget={rollbackTarget}
      secrets={secrets}
      stepBaseReady={props.stepBaseReady === true}
      syncProgress={syncProgress}
      syncing={syncing}
      targetSavedNotice={targetSavedNotice}
      vaultHintsByPlatform={vaultHintsByPlatform}
      vaultMaskedHint={vaultMaskedHint}
      vaultMessage={vaultMessage}
    />
  );
}
