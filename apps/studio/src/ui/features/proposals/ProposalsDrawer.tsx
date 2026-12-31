import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement, SyntheticEvent } from 'react';
import {
  ArrowUpRightIcon,
  CheckIcon,
  CloseIcon,
  ColumnsIcon,
  DesktopIcon,
  ESCAPE_LAYER_PRIORITY,
  FileTextIcon,
  forwardIframeEscape,
  MobileIcon,
  SplitDiffIcon,
  Tooltip,
  useEscapeLayer,
  useFluidTabIndicator,
} from '@psb/ui-kit';

import '../../styles/proposals.css';

import { useUiLanguage, type Locale } from '../../app/messages.js';
import { routeToHash } from '../../app/router.js';
import { useDialogFocus } from '../../hooks/use-dialog-focus.js';
import {
  createProposalsClient,
  type ProposalItemView,
  type ProposalPreviewPayload,
  type ProposalRecordView,
  type ProposalRiskLevelView,
  type ProposalStatusView,
  type ProposalsApiFailure,
  type ProposalsClient,
} from '../../data/proposals-client.js';
import { getProposalsCopy, operationTextOf, type ProposalsCopy } from './proposals-copy.js';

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

type DiffMode = 'wipe' | 'split' | 'details';
type PreviewViewport = 'desktop' | 'mobile';

const NON_VISUAL_OPERATIONS: ReadonlySet<string> = new Set([
  'curate-media',
  'publish-site',
  'record-deployment',
]);

const MAX_DETAIL_ROWS = 8;

const EMPTY_GUIDANCE: Readonly<Record<Locale, { readonly desc: string; readonly cta: string }>> = {
  'zh-CN': {
    desc: '当 AI 助手按分级把关或全部暂存修改站点时，改动会先汇总在这里等你逐条核对',
    cta: '前往 AI 助手',
  },
  'zh-TW': {
    desc: '當 AI 助手依分級把關或全部暫存修改網站時，改動會先匯總在這裡等你逐條核對',
    cta: '前往 AI 助手',
  },
  en: {
    desc: 'Edits staged by AI Assistant under Tiered or Staging safety modes appear here for review before writing to your site',
    cta: 'Open AI Assistant',
  },
  ja: {
    desc: 'AI アシスタントが段階審査またはすべて保留モードで編集した変更は、反映前にこちらへ届きます',
    cta: 'AI アシスタントへ',
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPureNonVisualProposal(proposal: ProposalRecordView | null): boolean {
  return (
    proposal !== null &&
    proposal.items.length > 0 &&
    proposal.items.every((item) => NON_VISUAL_OPERATIONS.has(item.operation))
  );
}

function riskTextOf(risk: ProposalRiskLevelView, copy: ProposalsCopy): string {
  switch (risk) {
    case 'low':
      return copy.riskLow;
    case 'medium':
      return copy.riskMedium;
    case 'high':
      return copy.riskHigh;
  }
}

function formatDetailScalar(value: unknown, copy: ProposalsCopy): string {
  if (typeof value === 'boolean') {
    return value ? copy.boolYes : copy.boolNo;
  }
  if (typeof value === 'number') {
    return String(value);
  }
  if (typeof value === 'string') {
    return value.length > 120 ? `${value.slice(0, 117)}…` : value;
  }
  if (Array.isArray(value)) {
    const items = value
      .slice(0, 6)
      .map((entry) =>
        typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean'
          ? formatDetailScalar(entry, copy)
          : '…',
      );
    const suffix = value.length > 6 ? ` · +${String(value.length - 6)}` : '';
    return `${items.join(', ')}${suffix}`;
  }
  if (isRecord(value)) {
    if (typeof value['x'] === 'number' && typeof value['y'] === 'number') {
      return `${value['x'].toFixed(2)}, ${value['y'].toFixed(2)}`;
    }
    const pairs = Object.entries(value)
      .slice(0, 4)
      .map(([k, v]) => `${k}: ${formatDetailScalar(v, copy)}`);
    return pairs.join(' · ');
  }
  return '';
}

interface DetailFieldRow {
  readonly label: string;
  readonly value: string;
}

function pushIfPresent(
  rows: DetailFieldRow[],
  label: string,
  value: unknown,
  copy: ProposalsCopy,
): void {
  if (value === undefined || value === null || value === '') {
    return;
  }
  if (Array.isArray(value) && value.length === 0) {
    return;
  }
  const formatted = formatDetailScalar(value, copy);
  if (formatted !== '') {
    rows.push({ label, value: formatted });
  }
}

function buildDetailRows(item: ProposalItemView, copy: ProposalsCopy): DetailFieldRow[] {
  const rows: DetailFieldRow[] = [];
  const patch = isRecord(item.patch) ? item.patch : {};

  if (item.operation === 'publish-site') {
    const rawMode = patch['mode'];
    const modeLabel =
      rawMode === 'publish'
        ? copy.modePublishLabel
        : rawMode === 'build'
          ? copy.modeBuildLabel
          : rawMode;
    pushIfPresent(rows, copy.fieldMode, modeLabel, copy);
    pushIfPresent(rows, copy.fieldPlatform, patch['platform'], copy);
    pushIfPresent(rows, copy.fieldLocales, patch['locales'], copy);
    pushIfPresent(rows, copy.fieldAllowPartial, patch['allowPartial'], copy);
    pushIfPresent(rows, copy.fieldNoCommit, patch['noCommit'], copy);
    if (item.targetPath) {
      pushIfPresent(rows, copy.fieldTarget, item.targetPath, copy);
    }
    return rows;
  }

  if (item.operation === 'record-deployment') {
    pushIfPresent(rows, copy.fieldPlatform, patch['platform'], copy);
    pushIfPresent(rows, copy.fieldUrl, patch['url'], copy);
    pushIfPresent(rows, copy.fieldDomain, patch['customDomain'], copy);
    pushIfPresent(rows, copy.fieldBasePath, patch['basePath'], copy);
    pushIfPresent(rows, copy.fieldProject, patch['projectOrBucket'], copy);
    pushIfPresent(rows, copy.fieldVersion, patch['editionTag'], copy);
    pushIfPresent(rows, copy.fieldVerifyStatus, patch['verifyStatus'], copy);
    pushIfPresent(rows, copy.fieldFilesCount, patch['filesCount'], copy);
    pushIfPresent(rows, copy.fieldNote, patch['note'], copy);
    return rows;
  }

  if (item.operation !== 'curate-media') {
    pushIfPresent(rows, copy.fieldTarget, item.targetPath ?? item.targetId, copy);
    if (item.meta) {
      pushIfPresent(rows, copy.fieldSummary, item.meta, copy);
    }
    for (const [key, val] of Object.entries(patch).slice(0, MAX_DETAIL_ROWS)) {
      pushIfPresent(rows, key, val, copy);
    }
  }
  return rows;
}

function buildCurateAssetRows(
  item: ProposalItemView,
  copy: ProposalsCopy,
): { readonly rows: readonly DetailFieldRow[]; readonly remaining: number } {
  if (item.operation !== 'curate-media' || !isRecord(item.patch)) {
    return { rows: [], remaining: 0 };
  }
  const updates = item.patch['updates'];
  if (!Array.isArray(updates)) {
    return { rows: [], remaining: 0 };
  }
  const visible = updates.slice(0, MAX_DETAIL_ROWS);
  const rows: DetailFieldRow[] = [];
  for (const entry of visible) {
    if (!isRecord(entry)) {
      continue;
    }
    const assetId = typeof entry['assetId'] === 'string' ? entry['assetId'] : copy.fieldAsset;
    const parts: string[] = [];
    if (entry['rating'] !== undefined) {
      parts.push(`${copy.fieldRating}: ${formatDetailScalar(entry['rating'], copy)}`);
    }
    if (entry['pickFlag'] !== undefined) {
      parts.push(`${copy.fieldPickFlag}: ${formatDetailScalar(entry['pickFlag'], copy)}`);
    }
    if (entry['rotation'] !== undefined) {
      parts.push(`${copy.fieldRotation}: ${formatDetailScalar(entry['rotation'], copy)}`);
    }
    if (entry['focalPoint'] !== undefined) {
      parts.push(`${copy.fieldFocalPoint}: ${formatDetailScalar(entry['focalPoint'], copy)}`);
    }
    if (entry['title'] !== undefined) {
      parts.push(`${copy.fieldTitle}: ${formatDetailScalar(entry['title'], copy)}`);
    }
    if (entry['text'] !== undefined) {
      parts.push(`${copy.fieldText}: ${formatDetailScalar(entry['text'], copy)}`);
    }
    if (entry['exif'] !== undefined) {
      parts.push(`${copy.fieldExif}: ${formatDetailScalar(entry['exif'], copy)}`);
    }
    rows.push({ label: assetId, value: parts.join(' · ') });
  }
  return { rows, remaining: Math.max(0, updates.length - visible.length) };
}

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
    return 'psb-proposals-tag is-settled';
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
  const [diffModeByProposal, setDiffModeByProposal] = useState<Record<string, DiffMode>>({});
  const [viewport, setViewport] = useState<PreviewViewport>('desktop');
  const [wipePercent, setWipePercent] = useState<number>(54);
  const [preview, setPreview] = useState<ProposalPreviewPayload | null>(
    () => props.initialPreview ?? null,
  );
  const [loadingList, setLoadingList] = useState<boolean>(false);
  const [initialListSettled, setInitialListSettled] = useState<boolean>(
    () => props.initialProposals !== undefined,
  );
  const listSeqRef = useRef<number>(0);
  const aliveRef = useRef<boolean>(true);
  const submittingRef = useRef<boolean>(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  const effectiveLoadingList =
    loadingList || (isOpen && props.initialProposals === undefined && !initialListSettled);
  const [resolvedPreviewKey, setResolvedPreviewKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const activeProposal = useMemo(
    () => proposals.find((p) => p.id === activeId) ?? proposals[0] ?? null,
    [activeId, proposals],
  );
  const pureNonVisual = isPureNonVisualProposal(activeProposal);
  const defaultDiffMode: DiffMode = pureNonVisual ? 'details' : 'wipe';
  const diffMode: DiffMode =
    activeProposal === null ? 'wipe' : (diffModeByProposal[activeProposal.id] ?? defaultDiffMode);
  const diffModeFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: diffMode,
    activeSelector: '[aria-pressed="true"]',
    layoutKey: uiLang,
    disabled: !isOpen,
  });
  const viewportFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: viewport,
    activeSelector: '[aria-pressed="true"]',
    layoutKey: uiLang,
    disabled: !isOpen || diffMode === 'details',
  });
  const setDiffMode = useCallback(
    (nextMode: DiffMode): void => {
      if (activeProposal === null) {
        return;
      }
      setDiffModeByProposal((prev) => ({ ...prev, [activeProposal.id]: nextMode }));
    },
    [activeProposal],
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

  const reconcileProposalSelection = useCallback(
    (proposalsList: readonly ProposalRecordView[]): void => {
      setSelectedByProposal((prev) => {
        const next = { ...prev };
        for (const p of proposalsList) {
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
    },
    [],
  );

  const loadList = useCallback(async (): Promise<void> => {
    const seq = ++listSeqRef.current;
    setLoadingList(true);
    setErrorText(null);
    try {
      const res = await client.listProposals();
      if (!aliveRef.current || listSeqRef.current !== seq) {
        return;
      }
      setLoadingList(false);
      setInitialListSettled(true);
      if (!res.ok) {
        setErrorText(formatFailureMessage(res, copyRef.current));
        return;
      }
      setProposals(res.value.proposals);
      reconcileProposalSelection(res.value.proposals);
      setActiveId((prev) => {
        if (prev !== null && res.value.proposals.some((p) => p.id === prev)) {
          return prev;
        }
        return res.value.proposals[0]?.id ?? null;
      });
    } catch {
      if (!aliveRef.current || listSeqRef.current !== seq) {
        return;
      }
      setLoadingList(false);
      setInitialListSettled(true);
      setErrorText(copyRef.current.errGeneric);
    }
  }, [client, reconcileProposalSelection]);

  const onCloseCallback = props.onClose;
  useEscapeLayer(isOpen && onCloseCallback !== undefined, ESCAPE_LAYER_PRIORITY.overlay, () => {
    if (!submittingRef.current) {
      onCloseCallback?.();
    }
    return true;
  });

  useEffect(() => {
    if (!isOpen || onCloseCallback === undefined || typeof window === 'undefined') {
      return;
    }
    const handleHashChange = (): void => {
      onCloseCallback();
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, [isOpen, onCloseCallback]);

  const iframeEscapeCleanupsRef = useRef<Map<string, () => void>>(new Map());
  const bindPreviewIframeEscape = useCallback(
    (slotKey: string) => (event: SyntheticEvent<HTMLIFrameElement>) => {
      iframeEscapeCleanupsRef.current.get(slotKey)?.();
      const cleanup = forwardIframeEscape(event.currentTarget);
      iframeEscapeCleanupsRef.current.set(slotKey, cleanup);
    },
    [],
  );

  useEffect(() => {
    const cleanups = iframeEscapeCleanupsRef.current;
    return () => {
      for (const dispose of cleanups.values()) {
        dispose();
      }
      cleanups.clear();
    };
  }, [activeProposal?.id, diffMode, isOpen]);

  const splitGridRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!isOpen || diffMode !== 'split' || viewport !== 'desktop') {
      return;
    }
    const grid = splitGridRef.current;
    if (grid === null) {
      return;
    }
    const desktopTargetWidth = 1040;
    const syncScale = (): void => {
      const firstViewport = grid.querySelector<HTMLElement>('.psb-split-viewport');
      const colWidth = firstViewport?.clientWidth ?? 0;
      if (colWidth <= 0) {
        return;
      }
      const scale = Math.min(1, Math.max(0.36, colWidth / desktopTargetWidth));
      grid.style.setProperty('--psb-split-scale', scale.toFixed(4));
      grid.style.setProperty('--psb-split-target-w', `${String(desktopTargetWidth)}px`);
      grid.style.setProperty(
        '--psb-split-target-h',
        `${String(Math.round(560 / Math.max(scale, 0.36)))}px`,
      );
    };
    syncScale();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(syncScale);
    observer.observe(grid);
    return () => {
      observer.disconnect();
    };
  }, [activeProposal?.id, diffMode, isOpen, viewport]);

  useEffect(() => {
    if (!isOpen || props.initialProposals !== undefined || typeof window === 'undefined') {
      return;
    }
    const onProposalsChanged = (): void => {
      if (!submittingRef.current) {
        void loadList();
      }
    };
    window.addEventListener('psb:proposals-changed', onProposalsChanged);
    return () => {
      window.removeEventListener('psb:proposals-changed', onProposalsChanged);
    };
  }, [isOpen, loadList, props.initialProposals]);

  useEffect(() => {
    if (!isOpen || props.initialProposals !== undefined) {
      return;
    }
    const seq = ++listSeqRef.current;
    void client
      .listProposals()
      .then((res) => {
        if (!aliveRef.current || listSeqRef.current !== seq) {
          return;
        }
        setLoadingList(false);
        setInitialListSettled(true);
        if (!res.ok) {
          setErrorText(formatFailureMessage(res, copyRef.current));
          return;
        }
        setProposals(res.value.proposals);
        reconcileProposalSelection(res.value.proposals);
        setActiveId((prev) => {
          if (prev !== null && res.value.proposals.some((p) => p.id === prev)) {
            return prev;
          }
          return res.value.proposals[0]?.id ?? null;
        });
      })
      .catch(() => {
        if (aliveRef.current && listSeqRef.current === seq) {
          setLoadingList(false);
          setInitialListSettled(true);
          setErrorText(copyRef.current.errGeneric);
        }
      });
    return () => {
      listSeqRef.current += 1;
    };
  }, [client, isOpen, props.initialProposals, reconcileProposalSelection]);

  const skipPreviewFetch = pureNonVisual && diffMode === 'details';
  const previewRequestKey =
    isOpen &&
    activeProposal !== null &&
    !skipPreviewFetch &&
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
    if (activeProposal === null || checkedIds.length === 0 || submitting || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setErrorText(null);
    try {
      const res = await client.applyProposal(
        activeProposal.id,
        checkedIds,
        activeProposal.baseRevision,
      );
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        setErrorText(formatFailureMessage(res, copyRef.current));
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
    } catch {
      if (aliveRef.current) {
        setErrorText(copyRef.current.errGeneric);
      }
    } finally {
      submittingRef.current = false;
      if (aliveRef.current) {
        setSubmitting(false);
      }
    }
  };

  const handleDiscard = async (): Promise<void> => {
    if (activeProposal === null || submitting || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setErrorText(null);
    try {
      const res = await client.discardProposal(activeProposal.id);
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        setErrorText(formatFailureMessage(res, copyRef.current));
        return;
      }
      const updated = res.value.proposal;
      setProposals((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      props.onResolved?.({ proposalId: updated.id, status: 'discarded' });
    } catch {
      if (aliveRef.current) {
        setErrorText(copyRef.current.errGeneric);
      }
    } finally {
      submittingRef.current = false;
      if (aliveRef.current) {
        setSubmitting(false);
      }
    }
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
      data-diff-mode={diffMode}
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
              disabled={effectiveLoadingList || submitting}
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
                      disabled={submitting}
                      onClick={() => {
                        startTransition(() => {
                          setActiveId(proposal.id);
                          setErrorText(null);
                        });
                      }}
                      data-psb={`proposal-item-${proposal.id}`}
                    >
                      <FileTextIcon size={16} />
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
            <div
              {...diffModeFluid.railProps}
              className="psb-proposals-seg-group"
              role="group"
              aria-label={copy.modeGroupAria}
            >
              {diffModeFluid.indicator}
              <button
                type="button"
                className={`psb-proposals-seg-btn${diffMode === 'wipe' ? ' is-active' : ''}`}
                aria-pressed={diffMode === 'wipe'}
                onClick={() => {
                  startTransition(() => {
                    setDiffMode('wipe');
                  });
                }}
                data-psb="diff-mode-wipe"
              >
                <SplitDiffIcon size={14} />
                <span>{copy.modeWipe}</span>
              </button>
              <button
                type="button"
                className={`psb-proposals-seg-btn${diffMode === 'split' ? ' is-active' : ''}`}
                aria-pressed={diffMode === 'split'}
                onClick={() => {
                  startTransition(() => {
                    setDiffMode('split');
                  });
                }}
                data-psb="diff-mode-split"
              >
                <ColumnsIcon size={14} />
                <span>{copy.modeSplit}</span>
              </button>
              <button
                type="button"
                className={`psb-proposals-seg-btn${diffMode === 'details' ? ' is-active' : ''}`}
                aria-pressed={diffMode === 'details'}
                onClick={() => {
                  startTransition(() => {
                    setDiffMode('details');
                  });
                }}
                data-psb="diff-mode-details"
              >
                <FileTextIcon size={14} />
                <span>{copy.modeDetails}</span>
              </button>
            </div>

            <div className="psb-proposals-bar-group">
              {diffMode === 'details' ? null : (
                <div
                  {...viewportFluid.railProps}
                  className="psb-proposals-seg-group"
                  role="group"
                  aria-label={copy.viewportGroupAria}
                >
                  {viewportFluid.indicator}
                  <button
                    type="button"
                    className={`psb-proposals-seg-btn${viewport === 'desktop' ? ' is-active' : ''}`}
                    aria-pressed={viewport === 'desktop'}
                    onClick={() => {
                      startTransition(() => {
                        setViewport('desktop');
                      });
                    }}
                    data-psb="diff-vp-desktop"
                  >
                    <DesktopIcon size={14} />
                    <span>{copy.viewportDesktop}</span>
                  </button>
                  <button
                    type="button"
                    className={`psb-proposals-seg-btn${viewport === 'mobile' ? ' is-active' : ''}`}
                    aria-pressed={viewport === 'mobile'}
                    onClick={() => {
                      startTransition(() => {
                        setViewport('mobile');
                      });
                    }}
                    data-psb="diff-vp-mobile"
                  >
                    <MobileIcon size={14} />
                    <span>{copy.viewportMobile}</span>
                  </button>
                </div>
              )}

              {props.onClose !== undefined ? (
                <Tooltip content={copy.closeBtn}>
                  <button
                    aria-label={copy.closeBtn}
                    type="button"
                    className="psb-proposals-btn psb-proposals-btn--sm psb-proposals-btn--icon"
                    disabled={submitting}
                    onClick={props.onClose}
                    data-psb="proposals-close"
                  >
                    <CloseIcon size={16} />
                  </button>
                </Tooltip>
              ) : null}
            </div>
          </div>

          <div className="psb-proposals-stage-scroll">
            {activeProposal === null ? (
              <div className="psb-proposals-empty" data-psb="proposals-empty-state">
                <p className="psb-proposals-empty-title">{copy.emptyList}</p>
                <p className="psb-proposals-empty-desc">
                  {(EMPTY_GUIDANCE[uiLang] ?? EMPTY_GUIDANCE['zh-CN']).desc}
                </p>
                <div className="psb-proposals-empty-actions">
                  <a
                    className="psb-proposals-btn psb-proposals-btn--sm"
                    data-psb="proposals-empty-ai-link"
                    href={routeToHash('ai')}
                    onClick={props.onClose}
                  >
                    <ArrowUpRightIcon size={14} />
                    <span>{(EMPTY_GUIDANCE[uiLang] ?? EMPTY_GUIDANCE['zh-CN']).cta}</span>
                  </a>
                </div>
              </div>
            ) : diffMode === 'details' ? (
              <div className="psb-details-shell" data-psb="diff-details-shell">
                {activeProposal.summary ? (
                  <p className="psb-details-summary">{activeProposal.summary}</p>
                ) : null}
                {activeProposal.items.length === 0 ? (
                  <div className="psb-proposals-empty">{copy.detailsEmpty}</div>
                ) : (
                  activeProposal.items.map((item) => {
                    const applied = isItemApplied(activeProposal, item);
                    const checked = !applied && checkedIds.includes(item.id);
                    const selectionLabel = applied
                      ? copy.statusApplied
                      : item.status === 'discarded'
                        ? copy.statusDiscarded
                        : checked
                          ? copy.detailSelected
                          : copy.detailUnselected;
                    const rows = buildDetailRows(item, copy);
                    const curate = buildCurateAssetRows(item, copy);
                    return (
                      <article
                        key={item.id}
                        className="psb-detail-card"
                        data-psb={`detail-item-${item.id}`}
                      >
                        <header className="psb-detail-card-head">
                          <h3 className="psb-detail-title">{item.title}</h3>
                          <div className="psb-detail-badges">
                            <span className="psb-detail-meta-text">
                              {operationTextOf(item.operation, copy)}
                            </span>
                            {item.risk === 'low' ? (
                              <span className="psb-detail-meta-text">
                                {riskTextOf(item.risk, copy)}
                              </span>
                            ) : (
                              <span className={`psb-detail-risk is-${item.risk}`}>
                                {riskTextOf(item.risk, copy)}
                              </span>
                            )}
                            <span
                              className={`psb-proposals-tag${applied || checked ? ' is-settled' : ''}`}
                            >
                              {selectionLabel}
                            </span>
                          </div>
                        </header>
                        {curate.rows.length > 0 ? (
                          <div className="psb-detail-sublist">
                            {curate.rows.map((row, idx) => (
                              <div
                                key={`${row.label}-${String(idx)}`}
                                className="psb-detail-subrow"
                              >
                                <span className="psb-detail-label">{row.label}</span>
                                <span className="psb-detail-value">{row.value}</span>
                              </div>
                            ))}
                            {curate.remaining > 0 ? (
                              <div className="psb-detail-more">
                                {`${copy.fieldMoreItems} · ${String(curate.remaining)}`}
                              </div>
                            ) : null}
                          </div>
                        ) : rows.length > 0 ? (
                          <dl className="psb-detail-grid">
                            {rows.map((row) => (
                              <div key={row.label} className="psb-detail-row">
                                <dt className="psb-detail-label">{row.label}</dt>
                                <dd className="psb-detail-value">{row.value}</dd>
                              </div>
                            ))}
                          </dl>
                        ) : (
                          <p className="psb-detail-more">{copy.detailsEmpty}</p>
                        )}
                      </article>
                    );
                  })
                )}
              </div>
            ) : loadingPreview && activePreview === null ? (
              <div className="psb-proposals-empty">{copy.loadingPreview}</div>
            ) : diffMode === 'wipe' ? (
              <div
                className={`psb-diff-shell${viewport === 'mobile' ? ' is-mobile' : ''}`}
                data-psb="diff-wipe-shell"
              >
                <div className="psb-wipe-label-strip" data-psb="diff-wipe-label-strip">
                  <span className="psb-wipe-tag psb-wipe-tag--left">{copy.beforeTitle}</span>
                  <span className="psb-wipe-tag psb-wipe-tag--right">{copy.afterTitle}</span>
                </div>
                <div className="psb-wipe-frame">
                  <div className="psb-wipe-layer" data-psb="diff-wipe-after">
                    <iframe
                      className="psb-proposal-iframe"
                      onLoad={bindPreviewIframeEscape('wipe-after')}
                      title={copy.afterTitle}
                      srcDoc={afterHtml}
                      sandbox="allow-same-origin"
                    />
                  </div>
                  <div
                    className="psb-wipe-before"
                    style={{ clipPath: `inset(0 ${String(100 - wipePercent)}% 0 0)` }}
                    data-psb="diff-wipe-before"
                  >
                    <iframe
                      className="psb-proposal-iframe"
                      onLoad={bindPreviewIframeEscape('wipe-before')}
                      title={copy.beforeTitle}
                      srcDoc={beforeHtml}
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
                className={`psb-diff-shell is-split${viewport === 'mobile' ? ' is-mobile' : ''}`}
                data-psb="diff-split-shell"
              >
                <div className="psb-split-grid" ref={splitGridRef}>
                  <div className="psb-split-col">
                    <div className="psb-split-label">{copy.beforeTitle}</div>
                    <div className="psb-split-viewport">
                      <iframe
                        className="psb-proposal-iframe"
                        onLoad={bindPreviewIframeEscape('split-before')}
                        title={copy.beforeTitle}
                        srcDoc={beforeHtml}
                        sandbox="allow-same-origin"
                      />
                    </div>
                  </div>
                  <div className="psb-split-col">
                    <div className="psb-split-label">{copy.afterTitle}</div>
                    <div className="psb-split-viewport">
                      <iframe
                        className="psb-proposal-iframe"
                        onLoad={bindPreviewIframeEscape('split-after')}
                        title={copy.afterTitle}
                        srcDoc={afterHtml}
                        sandbox="allow-same-origin"
                      />
                    </div>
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
                  <label
                    key={item.id}
                    className="psb-check-card psb-checkbox"
                    data-disabled={locked ? 'true' : undefined}
                  >
                    <button
                      aria-checked={checked}
                      className="psb-checkbox-root"
                      data-checked={checked ? '' : undefined}
                      data-psb={`proposal-check-${item.id}`}
                      disabled={locked}
                      onClick={() => toggleItem(activeProposal.id, item.id, !checked)}
                      role="checkbox"
                      type="button"
                    >
                      {checked ? (
                        <span className="psb-checkbox-indicator" data-checked="">
                          <CheckIcon size={12} />
                        </span>
                      ) : null}
                    </button>
                    <div className="psb-checkbox-label">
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
              className="psb-proposals-btn psb-proposals-btn--warn"
              disabled={!canAct || submitting}
              onClick={() => void handleDiscard()}
              data-psb="proposal-discard-btn"
            >
              <CloseIcon size={14} />
              <span>{copy.discardBtn}</span>
            </button>
            <button
              type="button"
              className="psb-proposals-btn psb-proposals-btn--primary"
              disabled={!canAct || checkedCount === 0 || submitting}
              onClick={() => void handleApply()}
              data-psb="proposal-apply-btn"
            >
              <CheckIcon size={14} />
              <span>{copy.applyBtn}</span>
              <span className="psb-proposals-btn-count">{checkedCount}</span>
            </button>
          </div>
        </aside>
      </div>
    </section>
  );
}
