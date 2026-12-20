import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';

import '../../styles/proposals.css';

import { useUiLanguage } from '../../app/messages.js';
import { useDialogFocus } from '../../hooks/use-dialog-focus.js';
import {
  createProposalsClient,
  type ProposalPreviewPayload,
  type ProposalRecordView,
  type ProposalStatusView,
  type ProposalsApiFailure,
  type ProposalsClient,
} from '../../data/proposals-client.js';
import { getProposalsCopy, type ProposalsCopy } from './proposals-copy.js';

export interface ProposalsDrawerProps {
  readonly open?: boolean;
  readonly variant?: 'drawer' | 'inline';
  readonly client?: ProposalsClient;
  readonly initialProposals?: readonly ProposalRecordView[];
  readonly initialPreview?: ProposalPreviewPayload | null;
  readonly onClose?: () => void;
  readonly onResolved?: (event: {
    readonly proposalId: string;
    readonly status: 'applied' | 'partially-applied' | 'discarded';
  }) => void;
}

type DiffMode = 'wipe' | 'split';
type PreviewViewport = 'desktop' | 'mobile';

function statusTextOf(status: ProposalStatusView, copy: ProposalsCopy): string {
  switch (status) {
    case 'pending':
      return copy.statusPending;
    case 'applied':
      return copy.statusApplied;
    case 'partially-applied':
      return copy.statusPartiallyApplied;
    case 'discarded':
      return copy.statusDiscarded;
  }
}

function statusPillClass(status: ProposalStatusView): string {
  if (status === 'applied' || status === 'partially-applied') {
    return 'psb-proposals-tag is-ok';
  }
  if (status === 'discarded') {
    return 'psb-proposals-tag is-warn';
  }
  return 'psb-proposals-tag';
}

function formatFailureMessage(failure: ProposalsApiFailure, copy: ProposalsCopy): string {
  if (failure.precondition?.reason === 'revision-conflict') {
    return copy.errRevisionConflict;
  }
  if (failure.errorKind === 'locked') {
    return copy.errLocked;
  }
  if (failure.errorKind === 'diagnostics' || failure.errorKind === 'schema') {
    return copy.errValidation;
  }
  return copy.errGeneric;
}

function isItemApplied(
  proposal: ProposalRecordView,
  item: ProposalRecordView['items'][number],
): boolean {
  return item.status === 'applied' || (proposal.appliedItemIds?.includes(item.id) ?? false);
}

function isItemSelectable(
  proposal: ProposalRecordView,
  item: ProposalRecordView['items'][number],
): boolean {
  return item.status !== 'discarded' && !isItemApplied(proposal, item);
}

function selectableItemIdsOf(proposal: ProposalRecordView): string[] {
  return proposal.items
    .filter((item) => item.selectedByDefault !== false && isItemSelectable(proposal, item))
    .map((item) => item.id);
}

function initialSelectionMap(proposals: readonly ProposalRecordView[]): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  for (const proposal of proposals) {
    map[proposal.id] = selectableItemIdsOf(proposal);
  }
  return map;
}

export function ProposalsDrawer(props: ProposalsDrawerProps): ReactElement | null {
  const uiLang = useUiLanguage();
  const copy = useMemo(() => getProposalsCopy(uiLang), [uiLang]);
  const copyRef = useRef(copy);
  useEffect(() => {
    copyRef.current = copy;
  }, [copy]);
  const isOpen = props.open !== false;
  const shellMode = props.variant ?? (props.onClose !== undefined ? 'drawer' : 'inline');
  const drawerRef = useRef<HTMLElement | null>(null);
  useDialogFocus(drawerRef, isOpen && shellMode === 'drawer');
  const client = useMemo(() => props.client ?? createProposalsClient(), [props.client]);
  const [proposals, setProposals] = useState<readonly ProposalRecordView[]>(
    () => props.initialProposals ?? [],
  );
  const [activeId, setActiveId] = useState<string | null>(
    () => props.initialProposals?.[0]?.id ?? null,
  );
  const [selectedByProposal, setSelectedByProposal] = useState<Record<string, string[]>>(() =>
    initialSelectionMap(props.initialProposals ?? []),
  );
  const [diffMode, setDiffMode] = useState<DiffMode>('wipe');
  const [viewport, setViewport] = useState<PreviewViewport>('desktop');
  const [wipePercent, setWipePercent] = useState<number>(54);
  const [preview, setPreview] = useState<ProposalPreviewPayload | null>(
    () => props.initialPreview ?? null,
  );
  const [loadingList, setLoadingList] = useState<boolean>(false);
  const [resolvedPreviewKey, setResolvedPreviewKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const activeProposal = useMemo(
    () => proposals.find((p) => p.id === activeId) ?? proposals[0] ?? null,
    [activeId, proposals],
  );

  const checkedIds = useMemo(() => {
    if (activeProposal === null) {
      return [];
    }
    const selectableSet = new Set(
      activeProposal.items
        .filter((item) => isItemSelectable(activeProposal, item))
        .map((item) => item.id),
    );
    const stored = selectedByProposal[activeProposal.id];
    const base = stored ?? selectableItemIdsOf(activeProposal);
    return base.filter((id) => selectableSet.has(id));
  }, [activeProposal, selectedByProposal]);

  const loadList = useCallback(async (): Promise<void> => {
    setLoadingList(true);
    setErrorText(null);
    const res = await client.listProposals();
    setLoadingList(false);
    if (!res.ok) {
      setErrorText(formatFailureMessage(res, copy));
      return;
    }
    setProposals(res.value.proposals);
    setSelectedByProposal((prev) => {
      const next = { ...prev };
      for (const p of res.value.proposals) {
        const selectableSet = new Set(
          p.items.filter((item) => isItemSelectable(p, item)).map((item) => item.id),
        );
        const existing = next[p.id];
        if (existing === undefined) {
          next[p.id] = selectableItemIdsOf(p);
        } else {
          next[p.id] = existing.filter((id) => selectableSet.has(id));
        }
      }
      return next;
    });
    setActiveId((prev) => {
      if (prev !== null && res.value.proposals.some((p) => p.id === prev)) {
        return prev;
      }
      return res.value.proposals[0]?.id ?? null;
    });
  }, [client, copy]);

  const onCloseCallback = props.onClose;
  useEffect(() => {
    if (!isOpen || onCloseCallback === undefined || typeof window === 'undefined') {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        onCloseCallback();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onCloseCallback]);

  useEffect(() => {
    if (!isOpen || props.initialProposals !== undefined || typeof window === 'undefined') {
      return;
    }
    const onProposalsChanged = (): void => {
      if (!submitting) {
        void loadList();
      }
    };
    window.addEventListener('psb:proposals-changed', onProposalsChanged);
    return () => {
      window.removeEventListener('psb:proposals-changed', onProposalsChanged);
    };
  }, [isOpen, loadList, props.initialProposals, submitting]);

  useEffect(() => {
    if (!isOpen || props.initialProposals !== undefined) {
      return;
    }
    let cancelled = false;
    void client
      .listProposals()
      .then((res) => {
        if (cancelled) {
          return;
        }
        setLoadingList(false);
        if (!res.ok) {
          setErrorText(formatFailureMessage(res, copyRef.current));
          return;
        }
        setProposals(res.value.proposals);
        setSelectedByProposal((prev) => {
          const next = { ...prev };
          for (const p of res.value.proposals) {
            if (next[p.id] === undefined) {
              next[p.id] = p.items
                .filter((item) => item.selectedByDefault !== false && item.status !== 'discarded')
                .map((item) => item.id);
            }
          }
          return next;
        });
        setActiveId((prev) => {
          if (prev !== null && res.value.proposals.some((p) => p.id === prev)) {
            return prev;
          }
          return res.value.proposals[0]?.id ?? null;
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLoadingList(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, isOpen, props.initialProposals]);

  const previewRequestKey =
    isOpen &&
    activeProposal !== null &&
    !(props.initialPreview && props.initialPreview.proposalId === activeProposal.id)
      ? `${activeProposal.id}:${checkedIds.join(',')}`
      : null;
  const loadingPreview = previewRequestKey !== null && resolvedPreviewKey !== previewRequestKey;

  useEffect(() => {
    if (previewRequestKey === null || activeProposal === null) {
      return;
    }
    let cancelled = false;
    const keyForRequest = previewRequestKey;
    void client
      .previewProposal(activeProposal.id, { itemIds: checkedIds })
      .then((res) => {
        if (cancelled) {
          return;
        }
        setResolvedPreviewKey(keyForRequest);
        if (res.ok) {
          setPreview(res.value);
        } else {
          setPreview(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedPreviewKey(keyForRequest);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeProposal, checkedIds, client, previewRequestKey]);

  if (!isOpen) {
    return null;
  }

  const toggleItem = (proposalId: string, itemId: string, checked: boolean): void => {
    setSelectedByProposal((prev) => {
      const current = prev[proposalId] ?? [];
      const next = checked
        ? current.includes(itemId)
          ? current
          : [...current, itemId]
        : current.filter((id) => id !== itemId);
      return { ...prev, [proposalId]: next };
    });
  };

  const handleApply = async (): Promise<void> => {
    if (activeProposal === null || checkedIds.length === 0 || submitting) {
      return;
    }
    setSubmitting(true);
    setErrorText(null);
    const res = await client.applyProposal(
      activeProposal.id,
      checkedIds,
      activeProposal.baseRevision,
    );
    setSubmitting(false);
    if (!res.ok) {
      setErrorText(formatFailureMessage(res, copy));
      return;
    }
    const updated = res.value.proposal;
    setProposals((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    setSelectedByProposal((prev) => ({
      ...prev,
      [updated.id]: selectableItemIdsOf(updated),
    }));
    if (updated.status === 'applied' || updated.status === 'partially-applied') {
      props.onResolved?.({ proposalId: updated.id, status: updated.status });
    }
  };

  const handleDiscard = async (): Promise<void> => {
    if (activeProposal === null || submitting) {
      return;
    }
    setSubmitting(true);
    setErrorText(null);
    const res = await client.discardProposal(activeProposal.id);
    setSubmitting(false);
    if (!res.ok) {
      setErrorText(formatFailureMessage(res, copy));
      return;
    }
    const updated = res.value.proposal;
    setProposals((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    props.onResolved?.({ proposalId: updated.id, status: 'discarded' });
  };

  const activePreview =
    activeProposal === null
      ? null
      : props.initialPreview?.proposalId === activeProposal.id
        ? props.initialPreview
        : preview?.proposalId === activeProposal.id
          ? preview
          : null;
  const canAct =
    activeProposal !== null &&
    (activeProposal.status === 'pending' || activeProposal.status === 'partially-applied');
  const checkedCount = checkedIds.length;
  const beforeHtml = activePreview?.beforeHtml ?? '';
  const afterHtml = activePreview?.afterHtml ?? '';
  const rootClassName = shellMode === 'drawer' ? 'psb-proposals-overlay' : 'psb-proposals-inline';

  return (
    <section
      ref={drawerRef}
      className={rootClassName}
      data-psb="proposals-drawer"
      aria-label={copy.drawerAria}
      aria-modal={shellMode === 'drawer' ? 'true' : undefined}
      role={shellMode === 'drawer' ? 'dialog' : undefined}
    >
      <div className="psb-proposals-three-pane">
        <aside className="psb-proposals-pane psb-proposals-pane--left">
          <div className="psb-proposals-pane-head">
            <h2>{copy.listHeading}</h2>
            <button
              type="button"
              className="psb-proposals-btn psb-proposals-btn--sm"
              onClick={() => void loadList()}
              disabled={loadingList || submitting}
              data-psb="proposals-refresh"
            >
              <span>{copy.refreshBtn}</span>
            </button>
          </div>
          <div className="psb-proposals-list">
            {proposals.length === 0
              ? null
              : proposals.map((proposal) => {
                  const active = activeProposal?.id === proposal.id;
                  return (
                    <button
                      key={proposal.id}
                      type="button"
                      className={`psb-proposals-item-btn${active ? ' is-active' : ''}`}
                      onClick={() => {
                        setActiveId(proposal.id);
                        setErrorText(null);
                      }}
                      data-psb={`proposal-item-${proposal.id}`}
                    >
                      <svg
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        aria-hidden="true"
                      >
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      </svg>
                      <span className="psb-proposals-item-name">{proposal.title}</span>
                      <span className={statusPillClass(proposal.status)}>
                        {statusTextOf(proposal.status, copy)}
                      </span>
                    </button>
                  );
                })}
          </div>
        </aside>

        <section className="psb-proposals-pane psb-proposals-pane--center">
          <div className="psb-proposals-stage-bar">
            <div className="psb-proposals-seg-group" role="group" aria-label={copy.modeGroupAria}>
              <button
                type="button"
                className={`psb-proposals-seg-btn${diffMode === 'wipe' ? ' is-active' : ''}`}
                aria-pressed={diffMode === 'wipe'}
                onClick={() => setDiffMode('wipe')}
                data-psb="diff-mode-wipe"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <line x1="12" y1="3" x2="12" y2="21" />
                </svg>
                <span>{copy.modeWipe}</span>
              </button>
              <button
                type="button"
                className={`psb-proposals-seg-btn${diffMode === 'split' ? ' is-active' : ''}`}
                aria-pressed={diffMode === 'split'}
                onClick={() => setDiffMode('split')}
                data-psb="diff-mode-split"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <rect x="3" y="3" width="8" height="18" rx="1" />
                  <rect x="13" y="3" width="8" height="18" rx="1" />
                </svg>
                <span>{copy.modeSplit}</span>
              </button>
            </div>

            <div className="psb-proposals-bar-group">
              <div
                className="psb-proposals-seg-group"
                role="group"
                aria-label={copy.viewportGroupAria}
              >
                <button
                  type="button"
                  className={`psb-proposals-seg-btn${viewport === 'desktop' ? ' is-active' : ''}`}
                  aria-pressed={viewport === 'desktop'}
                  onClick={() => setViewport('desktop')}
                  data-psb="diff-vp-desktop"
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                  >
                    <rect x="2" y="3" width="20" height="14" rx="2" />
                  </svg>
                  <span>{copy.viewportDesktop}</span>
                </button>
                <button
                  type="button"
                  className={`psb-proposals-seg-btn${viewport === 'mobile' ? ' is-active' : ''}`}
                  aria-pressed={viewport === 'mobile'}
                  onClick={() => setViewport('mobile')}
                  data-psb="diff-vp-mobile"
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                  >
                    <rect x="5" y="2" width="14" height="20" rx="2" />
                  </svg>
                  <span>{copy.viewportMobile}</span>
                </button>
              </div>

              {props.onClose !== undefined ? (
                <button
                  type="button"
                  className="psb-proposals-btn psb-proposals-btn--sm"
                  onClick={props.onClose}
                  data-psb="proposals-close"
                >
                  <span>{copy.closeBtn}</span>
                </button>
              ) : null}
            </div>
          </div>

          <div className="psb-proposals-stage-scroll">
            {activeProposal === null ? (
              <div className="psb-proposals-empty">{copy.emptyList}</div>
            ) : loadingPreview && activePreview === null ? (
              <div className="psb-proposals-empty">{copy.loadingPreview}</div>
            ) : diffMode === 'wipe' ? (
              <div
                className={`psb-diff-shell${viewport === 'mobile' ? ' is-mobile' : ''}`}
                data-psb="diff-wipe-shell"
              >
                <div className="psb-wipe-label-strip" data-psb="diff-wipe-label-strip">
                  <span className="psb-wipe-tag psb-wipe-tag--left">{copy.afterTitle}</span>
                  <span className="psb-wipe-tag psb-wipe-tag--right">{copy.beforeTitle}</span>
                </div>
                <div className="psb-wipe-frame">
                  <div className="psb-wipe-layer">
                    <iframe
                      className="psb-proposal-iframe"
                      title={copy.beforeTitle}
                      srcDoc={beforeHtml}
                      sandbox="allow-same-origin"
                    />
                  </div>
                  <div
                    className="psb-wipe-after"
                    style={{ clipPath: `inset(0 ${String(100 - wipePercent)}% 0 0)` }}
                    data-psb="diff-wipe-after"
                  >
                    <iframe
                      className="psb-proposal-iframe"
                      title={copy.afterTitle}
                      srcDoc={afterHtml}
                      sandbox="allow-same-origin"
                    />
                  </div>
                  <div
                    className="psb-wipe-divider"
                    style={{ left: `${String(wipePercent)}%` }}
                    aria-hidden="true"
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={wipePercent}
                  className="psb-wipe-slider"
                  aria-label={copy.sliderAria}
                  onChange={(e) => setWipePercent(Number(e.target.value))}
                  data-psb="diff-wipe-slider"
                />
              </div>
            ) : (
              <div
                className={`psb-diff-shell${viewport === 'mobile' ? ' is-mobile' : ''}`}
                data-psb="diff-split-shell"
              >
                <div className="psb-split-grid">
                  <div className="psb-split-col">
                    <div className="psb-split-label">{copy.beforeTitle}</div>
                    <iframe
                      className="psb-proposal-iframe"
                      title={copy.beforeTitle}
                      srcDoc={beforeHtml}
                      sandbox="allow-same-origin"
                    />
                  </div>
                  <div className="psb-split-col">
                    <div className="psb-split-label">{copy.afterTitle}</div>
                    <iframe
                      className="psb-proposal-iframe"
                      title={copy.afterTitle}
                      srcDoc={afterHtml}
                      sandbox="allow-same-origin"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        <aside className="psb-proposals-pane psb-proposals-pane--right">
          <div className="psb-proposals-pane-head">
            <h2>{copy.changesHeading}</h2>
            {activeProposal !== null ? (
              <span className={statusPillClass(activeProposal.status)}>
                {statusTextOf(activeProposal.status, copy)}
              </span>
            ) : null}
          </div>
          <div className="psb-proposals-check-stack">
            {activeProposal === null ? null : activeProposal.items.length === 0 ? (
              <div className="psb-proposals-empty">{copy.emptyItems}</div>
            ) : (
              activeProposal.items.map((item) => {
                const applied = isItemApplied(activeProposal, item);
                const locked = !canAct || !isItemSelectable(activeProposal, item) || submitting;
                const checked = !applied && checkedIds.includes(item.id);
                const baseMeta = item.meta ?? item.targetKind;
                const statusSuffix = applied
                  ? ` · ${copy.statusApplied}`
                  : item.status === 'discarded'
                    ? ` · ${copy.statusDiscarded}`
                    : '';
                return (
                  <label key={item.id} className="psb-check-card">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={locked}
                      onChange={(e) => toggleItem(activeProposal.id, item.id, e.target.checked)}
                      data-psb={`proposal-check-${item.id}`}
                    />
                    <div>
                      <div className="psb-check-title">{item.title}</div>
                      <div className="psb-check-meta">{`${baseMeta}${statusSuffix}`}</div>
                    </div>
                  </label>
                );
              })
            )}
          </div>

          {errorText !== null ? (
            <div className="psb-proposals-error" role="alert" data-psb="proposals-error">
              {errorText}
            </div>
          ) : null}

          <div className="psb-proposals-foot">
            <button
              type="button"
              className="psb-proposals-btn psb-proposals-btn--primary"
              disabled={!canAct || checkedCount === 0 || submitting}
              onClick={() => void handleApply()}
              data-psb="proposal-apply-btn"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
              <span>{copy.applyBtn}</span>
              <span className="psb-proposals-btn-count">{checkedCount}</span>
            </button>
            <button
              type="button"
              className="psb-proposals-btn psb-proposals-btn--warn"
              disabled={!canAct || submitting}
              onClick={() => void handleDiscard()}
              data-psb="proposal-discard-btn"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
              <span>{copy.discardBtn}</span>
            </button>
          </div>
        </aside>
      </div>
    </section>
  );
}
