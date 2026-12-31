import { startTransition, useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  CloudSyncIcon,
  ConfirmDialog,
  DatabaseIcon,
  GitBranchIcon,
  HistoryRestoreIcon,
  InlineAlert,
  KeyIcon,
  LockIcon,
  SaveIcon,
  SearchCheckIcon,
  Select,
  TrashIcon,
  formatDateTime,
  useFluidTabIndicator,
  useScrollEdgeFade,
  useTablistKeyboard,
} from '@psb/ui-kit';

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

function renderPlatformIcon(platform: DeploySyncPlatformView): ReactElement {
  switch (platform) {
    case 'cloudflare-pages':
      return <CloudSyncIcon size={14} />;
    case 'github-pages':
      return <GitBranchIcon size={14} />;
    case 'alibaba-oss':
      return <DatabaseIcon size={14} />;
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
  const platformTabsFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: props.platform,
    activeSelector: '[aria-selected="true"]',
    layoutKey: lang,
  });
  const platformFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: platformTabsFluid.containerRef,
    layoutKey: `${lang}:${props.platform}`,
  });
  const cfEnvGroupRef = useRef<HTMLDivElement | null>(null);
  const ghDirGroupRef = useRef<HTMLDivElement | null>(null);
  useTablistKeyboard(cfEnvGroupRef, {
    orientation: 'horizontal',
    itemSelector: '[role="radio"]',
  });
  useTablistKeyboard(ghDirGroupRef, {
    orientation: 'horizontal',
    itemSelector: '[role="radio"]',
  });

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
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

        <div
          {...platformTabsFluid.railProps}
          className={`pub-sync-platforms ${platformFade.className}`}
          role="tablist"
        >
          {platformTabsFluid.indicator}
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
                  startTransition(() => {
                    props.onSelectPlatform(p);
                  });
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
                  placeholder={copy.fields.cfProjectNamePlaceholder}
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
                <span id={`${uid}-cf-env-label`}>{copy.fields.cfEnvironment}</span>
                <Select
                  ariaHidden
                  className="pub-sync-sr-mirror"
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-cf-env`}
                  onValueChange={(nextValue) =>
                    props.onChangeForm({
                      cfEnvironment: nextValue === 'preview' ? 'preview' : 'production',
                    })
                  }
                  options={[
                    { value: 'production', label: copy.fields.cfEnvProd },
                    { value: 'preview', label: copy.fields.cfEnvPreview },
                  ]}
                  tabIndex={-1}
                  value={props.form.cfEnvironment}
                />
                <div
                  aria-labelledby={`${uid}-cf-env-label`}
                  className="pub-sync-seg"
                  ref={cfEnvGroupRef}
                  role="radiogroup"
                >
                  {(
                    [
                      { id: 'production', label: copy.fields.cfEnvProd },
                      { id: 'preview', label: copy.fields.cfEnvPreview },
                    ] as const
                  ).map((opt) => (
                    <button
                      aria-checked={props.form.cfEnvironment === opt.id}
                      className={
                        props.form.cfEnvironment === opt.id
                          ? 'pub-sync-seg-btn is-active'
                          : 'pub-sync-seg-btn'
                      }
                      disabled={props.readOnly || props.syncing}
                      key={opt.id}
                      onClick={() => props.onChangeForm({ cfEnvironment: opt.id })}
                      role="radio"
                      tabIndex={props.form.cfEnvironment === opt.id ? 0 : -1}
                      type="button"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="pub-sync-field pub-sync-field-wide">
                <label htmlFor={`${uid}-cf-dom`}>{copy.fields.customDomainOptional}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-cf-dom`}
                  onChange={(e) => props.onChangeForm({ cfCustomDomain: e.target.value })}
                  placeholder={copy.fields.customDomainPlaceholder}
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
                <span id={`${uid}-gh-dir-label`}>{copy.fields.ghPublishDir}</span>
                <Select
                  ariaHidden
                  className="pub-sync-sr-mirror"
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-gh-dir`}
                  onValueChange={(nextValue) =>
                    props.onChangeForm({
                      ghPublishDir: nextValue === '/docs' ? '/docs' : '/',
                    })
                  }
                  options={[
                    { value: '/', label: copy.fields.ghDirRoot },
                    { value: '/docs', label: copy.fields.ghDirDocs },
                  ]}
                  tabIndex={-1}
                  value={props.form.ghPublishDir}
                />
                <div
                  aria-labelledby={`${uid}-gh-dir-label`}
                  className="pub-sync-seg"
                  ref={ghDirGroupRef}
                  role="radiogroup"
                >
                  {(
                    [
                      { id: '/', label: copy.fields.ghDirRoot },
                      { id: '/docs', label: copy.fields.ghDirDocs },
                    ] as const
                  ).map((opt) => (
                    <button
                      aria-checked={props.form.ghPublishDir === opt.id}
                      className={
                        props.form.ghPublishDir === opt.id
                          ? 'pub-sync-seg-btn is-active'
                          : 'pub-sync-seg-btn'
                      }
                      disabled={props.readOnly || props.syncing}
                      key={opt.id}
                      onClick={() => props.onChangeForm({ ghPublishDir: opt.id })}
                      role="radio"
                      tabIndex={props.form.ghPublishDir === opt.id ? 0 : -1}
                      type="button"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="pub-sync-field pub-sync-field-wide">
                <label htmlFor={`${uid}-gh-dom`}>{copy.fields.customDomainOptional}</label>
                <input
                  disabled={props.readOnly || props.syncing}
                  id={`${uid}-gh-dom`}
                  onChange={(e) => props.onChangeForm({ ghCustomDomain: e.target.value })}
                  placeholder={copy.fields.customDomainPlaceholder}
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
                  placeholder={copy.fields.ossRegionPlaceholder}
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
                  placeholder={copy.fields.customDomainPlaceholder}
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
            <SaveIcon size={14} />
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
                <LockIcon size={14} />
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
                    <LockIcon size={14} />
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
                  <KeyIcon size={14} />
                  <span>{copy.vault.replaceSecretBtn}</span>
                </button>
                <button
                  className="btn btn-sm btn-with-icon"
                  data-testid="deploy-delete-secret"
                  disabled={props.readOnly}
                  onClick={() => setDeleteConfirmOpen(true)}
                  type="button"
                >
                  <TrashIcon size={14} />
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
            <SearchCheckIcon size={14} />
            <span>{props.planning ? copy.actions.checkingPlan : copy.actions.checkPlanBtn}</span>
          </button>

          {props.plan !== null ? (
            <button
              className="btn btn-sm btn-with-icon pub-sync-cta"
              data-testid="deploy-sync-open-confirm"
              disabled={!canRunRemote}
              onClick={props.onOpenDiffConfirm}
              type="button"
            >
              <CloudSyncIcon size={14} />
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
            <p className="num">
              {`+${props.plan.diff.added.length} / ~${props.plan.diff.updated.length} / -${props.plan.diff.deleted.length} · =${props.plan.diff.unchangedCount}`}
            </p>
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
                <TrashIcon size={14} />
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
                  props.encryptionAvailable &&
                  entryHasSecret &&
                  entryTargetReady;
                const platformLabel = isSyncPlatformName(entry.platform)
                  ? copy.platformLabels[entry.platform]
                  : entry.platform;
                return (
                  <li className="pub-release-row" key={entry.id}>
                    <div className="pub-release-meta">
                      <span className="pub-release-time">
                        {formatDateTime(entry.publishedAt, { seconds: true }) || entry.publishedAt}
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
                      <HistoryRestoreIcon size={14} />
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
          open={props.diffConfirmOpen && props.plan !== null}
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

        <ConfirmDialog
          cancelLabel={copy.vault.cancelEditBtn}
          confirmLabel={copy.vault.removeSecretBtn}
          message={copy.vault.removeSecretBtn}
          onCancel={() => setDeleteConfirmOpen(false)}
          onConfirm={() => {
            setDeleteConfirmOpen(false);
            props.onDeleteSecret();
          }}
          open={deleteConfirmOpen}
          title={copy.vault.removeSecretBtn}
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
  const [seenEpoch, setSeenEpoch] = useState(currentEpoch);
  if (seenEpoch !== currentEpoch) {
    setSeenEpoch(currentEpoch);
    setDiffConfirmOpen(false);
    setActionError(null);
    setLastResult(null);
  }
  const activeTaskIdRef = useRef<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const aliveRef = useRef(true);
  const planSeqRef = useRef(0);
  const overviewSeqRef = useRef(0);
  const vaultSeqRef = useRef(0);
  const formDirtyRef = useRef(false);
  const targetBusyRef = useRef(false);
  const secretBusyRef = useRef(false);
  const planningBusyRef = useRef(false);
  const syncBusyRef = useRef(false);
  const clearSnapshotsBusyRef = useRef(false);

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
    const seq = ++overviewSeqRef.current;
    void props.client
      .deployOverview()
      .then((res) => {
        if (res.ok && aliveRef.current && seq === overviewSeqRef.current) {
          setOverview(res.value);
          if (!formDirtyRef.current) {
            setForm((prev) => applyOverviewTargetsToForm(res.value.targets.targets, prev));
          }
        }
      })
      .catch(() => undefined);
  }, [props.client, props.isServerMode]);

  const refreshVault = useCallback((): void => {
    if (desktop?.deployVaultStatus === undefined) return;
    const seq = ++vaultSeqRef.current;
    void desktop
      .deployVaultStatus()
      .then((status) => {
        if (!aliveRef.current || seq !== vaultSeqRef.current) return;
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
        clearPollTimer();
        void props.client
          .deployTaskStatus(id)
          .then((res) => {
            if (!aliveRef.current || activeTaskIdRef.current !== id) {
              return;
            }
            if (!res.ok) {
              clearPollTimer();
              activeTaskIdRef.current = null;
              syncBusyRef.current = false;
              setSyncing(false);
              setSyncProgress(null);
              setActionError(resolveDeployActionError(res, copy.errors.pollLost, copy));
              return;
            }
            const val = res.value;
            if (val.status === 'done') {
              clearPollTimer();
              activeTaskIdRef.current = null;
              syncBusyRef.current = false;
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
            syncBusyRef.current = false;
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
    if (targetBusyRef.current) return;
    targetBusyRef.current = true;
    setActionError(null);
    setTargetSavedNotice(null);
    void props.client
      .saveDeployTarget(targetFromForm(platform, form))
      .then((res) => {
        if (!aliveRef.current) return;
        if (res.ok) {
          formDirtyRef.current = false;
          setOverview((prev) => (prev === null ? prev : { ...prev, targets: res.value.targets }));
          setTargetSavedNotice(copy.vault.targetSavedOk);
        } else {
          setActionError(resolveDeployActionError(res, copy.vault.saveTargetFailed, copy));
        }
      })
      .catch(() => {
        if (!aliveRef.current) return;
        setActionError(copy.vault.saveTargetFailed);
      })
      .finally(() => {
        targetBusyRef.current = false;
      });
  };

  const handleSaveSecret = (): void => {
    if (desktop?.deployVaultSave === undefined || secretBusyRef.current) return;
    secretBusyRef.current = true;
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
        if (!aliveRef.current) return;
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
        if (!aliveRef.current) return;
        setVaultMessage(copy.vault.saveSecretErrors.fallback);
      })
      .finally(() => {
        secretBusyRef.current = false;
      });
  };

  const handleDeleteSecret = (): void => {
    if (desktop?.deployVaultDelete === undefined || secretBusyRef.current) return;
    secretBusyRef.current = true;
    void desktop
      .deployVaultDelete(profileKey)
      .then(() => {
        if (!aliveRef.current) return;
        setVaultMessage(null);
        setEditingSecret(false);
        setPlanState(null);
        setPreflightState(null);
        setActionError(null);
        refreshVault();
      })
      .catch(() => undefined)
      .finally(() => {
        secretBusyRef.current = false;
      });
  };

  const runViaDesktopVault = async (
    action: 'preflight' | 'plan' | 'sync' | 'rollback',
    extraPayload: Record<string, unknown> = {},
    overrideTarget?: ReturnType<typeof targetFromForm>,
    overrideProfileKey?: string,
    options?: { readonly skipSaveTarget?: boolean },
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
    if (options?.skipSaveTarget !== true) {
      const saved = await props.client.saveDeployTarget(target);
      if (!saved.ok) {
        return saved;
      }
      if (aliveRef.current) {
        setOverview((prev) => (prev === null ? prev : { ...prev, targets: saved.value.targets }));
      }
    }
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
    if (planningBusyRef.current || planning || syncing || syncBusyRef.current || props.readOnly) {
      return;
    }
    planningBusyRef.current = true;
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
        const planRes = await runViaDesktopVault('plan', {}, undefined, undefined, {
          skipSaveTarget: true,
        });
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
        if (planSeqRef.current === seq) {
          planningBusyRef.current = false;
          if (aliveRef.current) {
            setPlanning(false);
          }
        }
      }
    })();
  };

  const handleConfirmSync = (): void => {
    if (syncBusyRef.current || syncing || props.readOnly) {
      return;
    }
    syncBusyRef.current = true;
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
        if (!aliveRef.current) {
          syncBusyRef.current = false;
          return;
        }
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
        syncBusyRef.current = false;
        setSyncing(false);
        setSyncProgress(null);
        setActionError(resolveDeployActionError(res, copy.errors.syncStartFailed, copy));
      } catch {
        syncBusyRef.current = false;
        if (!aliveRef.current) return;
        setSyncing(false);
        setSyncProgress(null);
        setActionError(copy.errors.syncStartFailed);
      }
    })();
  };

  const handleConfirmRollback = (): void => {
    if (syncBusyRef.current || syncing || props.readOnly) {
      return;
    }
    const entry = rollbackTarget;
    setRollbackTarget(null);
    if (entry === null) return;
    const entryTarget = resolveTargetForRollback(entry.platform, overview, form);
    if (entryTarget === null) {
      setActionError(copy.errors.rollbackStartFailed);
      return;
    }
    syncBusyRef.current = true;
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
          syncBusyRef.current = false;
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
        if (!aliveRef.current) {
          syncBusyRef.current = false;
          return;
        }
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
        syncBusyRef.current = false;
        setSyncing(false);
        setSyncProgress(null);
        setActionError(resolveDeployActionError(res, copy.errors.rollbackStartFailed, copy));
      } catch {
        syncBusyRef.current = false;
        if (!aliveRef.current) return;
        setSyncing(false);
        setSyncProgress(null);
        setActionError(copy.errors.rollbackStartFailed);
      }
    })();
  };

  const handleClearSnapshots = (): void => {
    if (clearSnapshotsBusyRef.current || props.readOnly) {
      return;
    }
    clearSnapshotsBusyRef.current = true;
    setClearSnapshotsConfirmOpen(false);
    setActionError(null);
    void props.client
      .clearDeploySnapshots()
      .then((res) => {
        if (!aliveRef.current) return;
        if (res.ok) {
          refreshOverview();
        } else {
          setActionError(resolveDeployActionError(res, copy.errors.clearSnapshotsFailed, copy));
        }
      })
      .catch(() => {
        if (!aliveRef.current) return;
        setActionError(copy.errors.clearSnapshotsFailed);
      })
      .finally(() => {
        clearSnapshotsBusyRef.current = false;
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
        planSeqRef.current += 1;
        planningBusyRef.current = false;
        setPlanning(false);
        formDirtyRef.current = true;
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
        planningBusyRef.current = false;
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
