/**
 * 同源交互原型工坊页面（ADR-0113 / Track 2B）：
 * - 三栏工作台：左侧「组件草案」、中间同源隔离沙盒 iframe + 视口/调色盘/动效/换图工具条、右侧「规范检查」红黄绿灯 + 四步转正。
 * - 遵守零括号、短按钮、无文字墙原则，并支持四语言切换。
 */

import '../../styles/prototype-lab.css';

import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ESCAPE_LAYER_PRIORITY, useEscapeLayer, useFluidTabIndicator } from '@psb/ui-kit';

import {
  createPrototypeClient,
  type PrototypeCheckReportView,
  type PrototypeClient,
  type PrototypeManifestView,
  type PrototypePreviewMotionView,
  type PrototypePreviewToneView,
} from '../../data/prototype-client.js';
import {
  CheckIcon,
  ClipboardCheckIcon,
  DesktopIcon,
  EyeIcon,
  MobileIcon,
  MoonIcon,
  PlusIcon,
  SparklesIcon,
  SunIcon,
  SwapIcon,
  TrashIcon,
  WandIcon,
} from '@psb/ui-kit';

import { useUiLanguage } from '../../i18n/locale-store.js';
import type { Locale } from '../../app/messages.js';
import { getPrototypeLabCopy } from './prototype-lab-copy.js';
import { useDialogFocus } from '../../hooks/use-dialog-focus.js';

export interface PrototypeLabPageProps {
  readonly client?: PrototypeClient;
  readonly readOnly?: boolean;
  readonly onOpenProposals?: () => void;
  readonly onSnapshotChanged?: () => void;
}

const PROTO_SAFETY_COPY: Readonly<
  Record<
    Locale,
    {
      readonly confirmTitle: string;
      readonly confirmBody: string;
      readonly confirmBtn: string;
      readonly cancelBtn: string;
    }
  >
> = {
  'zh-CN': {
    confirmTitle: '确认删除原型草案',
    confirmBody: '删除后该草案文件将从本地工作区移除。',
    confirmBtn: '确认删除',
    cancelBtn: '取消',
  },
  'zh-TW': {
    confirmTitle: '確認刪除原型草案',
    confirmBody: '刪除後該草案檔案將從本機工作區移除。',
    confirmBtn: '確認刪除',
    cancelBtn: '取消',
  },
  en: {
    confirmTitle: 'Delete prototype draft',
    confirmBody: 'This draft will be removed from the local workspace.',
    confirmBtn: 'Delete',
    cancelBtn: 'Cancel',
  },
  ja: {
    confirmTitle: 'プロトタイプ草案を削除',
    confirmBody: 'この草案はローカル作業領域から削除されます。',
    confirmBtn: '削除確定',
    cancelBtn: 'キャンセル',
  },
};

type ViewportMode = 'desktop' | 'mobile';

function nextDraftId(existing: readonly PrototypeManifestView[], nowMs: number): string {
  const existingSet = new Set(existing.map((p) => p.id));
  for (let i = 1; i <= 999; i += 1) {
    const candidate = `proto-draft-${String(i)}`;
    if (!existingSet.has(candidate)) {
      return candidate;
    }
  }
  return `proto-draft-${String(nowMs)}`;
}

export function PrototypeLabPage(props: PrototypeLabPageProps): ReactElement {
  const client = useMemo(() => props.client ?? createPrototypeClient(), [props.client]);
  const uiLang = useUiLanguage();
  const copy = getPrototypeLabCopy(uiLang);
  const safetyCopy = PROTO_SAFETY_COPY[uiLang] ?? PROTO_SAFETY_COPY['zh-CN'];
  const readOnly = props.readOnly === true;

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const deleteModalRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(deleteModalRef, confirmDeleteOpen);

  useEscapeLayer(confirmDeleteOpen, ESCAPE_LAYER_PRIORITY.modal, () => {
    if (!busy) {
      setConfirmDeleteOpen(false);
    }
    return true;
  });
  const [prototypes, setPrototypes] = useState<readonly PrototypeManifestView[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<ViewportMode>('desktop');
  const [tone, setTone] = useState<PrototypePreviewToneView>('dark');
  const [motion, setMotion] = useState<PrototypePreviewMotionView>('normal');
  const viewportFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: viewport,
    activeSelector: '[aria-pressed="true"]',
    layoutKey: uiLang,
  });
  const toneFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: tone,
    activeSelector: '[aria-pressed="true"]',
    layoutKey: uiLang,
  });
  const motionFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: motion,
    activeSelector: '[aria-pressed="true"]',
    layoutKey: uiLang,
  });
  const [photoSeed, setPhotoSeed] = useState(0);
  const [previewRev, setPreviewRev] = useState(0);
  const [reportsByProto, setReportsByProto] = useState<
    Readonly<Record<string, PrototypeCheckReportView>>
  >({});
  const [stagedByProto, setStagedByProto] = useState<Readonly<Record<string, string>>>({});
  const [feedbackState, setFeedbackState] = useState<{
    readonly protoId: string;
    readonly text: string;
  } | null>(null);

  const loadList = useCallback(
    async (preferId?: string | null) => {
      const res = await client.list();
      setLoading(false);
      if (!res.ok) {
        return;
      }
      const list = res.value.prototypes;
      setPrototypes(list);
      setSelectedId((prev) => {
        const target = preferId ?? prev;
        if (target !== null && list.some((p) => p.id === target)) {
          return target;
        }
        return list[0]?.id ?? null;
      });
    },
    [client],
  );

  useEffect(() => {
    let active = true;
    void client.list().then((res) => {
      if (!active) return;
      setLoading(false);
      if (!res.ok) return;
      const list = res.value.prototypes;
      setPrototypes(list);
      setSelectedId((prev) => {
        if (prev !== null && list.some((p) => p.id === prev)) {
          return prev;
        }
        return list[0]?.id ?? null;
      });
    });
    return () => {
      active = false;
    };
  }, [client]);

  const selected = useMemo(
    () => prototypes.find((p) => p.id === selectedId) ?? null,
    [prototypes, selectedId],
  );
  const selectedRef = useRef<{ readonly id: string | null; readonly updatedAt: string | null }>({
    id: null,
    updatedAt: null,
  });
  useEffect(() => {
    selectedRef.current = { id: selected?.id ?? null, updatedAt: selected?.updatedAt ?? null };
  }, [selected]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const onStateChanged = (): void => {
      if (busy) {
        return;
      }
      void client.list().then((res) => {
        if (!res.ok) {
          return;
        }
        const list = res.value.prototypes;
        const prev = selectedRef.current;
        setPrototypes(list);
        setSelectedId((curr) => {
          if (curr !== null && list.some((p) => p.id === curr)) {
            return curr;
          }
          return list[0]?.id ?? null;
        });
        if (prev.id !== null) {
          const updated = list.find((p) => p.id === prev.id);
          if (updated !== undefined && updated.updatedAt !== prev.updatedAt) {
            setPreviewRev((rev) => rev + 1);
          }
        }
      });
    };
    window.addEventListener('psb:state-changed', onStateChanged);
    return () => {
      window.removeEventListener('psb:state-changed', onStateChanged);
    };
  }, [busy, client]);

  const report = selected !== null ? (reportsByProto[selected.id] ?? null) : null;
  const feedback =
    selected !== null && feedbackState?.protoId === selected.id ? feedbackState.text : null;
  const stagedProposalId =
    selected !== null ? (stagedByProto[selected.id] ?? selected.promotedProposalId ?? null) : null;

  const runCheckFor = useCallback(
    async (protoId: string) => {
      setBusy(true);
      const res = await client.check(protoId);
      setBusy(false);
      if (!res.ok) {
        setFeedbackState({ protoId, text: copy.checkErrorFallback });
        return null;
      }
      setReportsByProto((prev) => ({ ...prev, [protoId]: res.value.report }));
      return res.value.report;
    },
    [client, copy.checkErrorFallback],
  );

  const handleCreate = async (): Promise<void> => {
    if (readOnly) return;
    const newId = nextDraftId(prototypes, Date.now());
    setBusy(true);
    setFeedbackState(null);
    const res = await client.init({
      id: newId,
      title: `${copy.defaultDraftTitle} ${String(prototypes.length + 1)}`,
      targetPageKinds: ['home'],
    });
    setBusy(false);
    if (!res.ok) {
      return;
    }
    await loadList(res.value.protoId);
    setPreviewRev((n) => n + 1);
  };

  const handleAutoFix = async (): Promise<void> => {
    if (selected === null || readOnly) return;
    setBusy(true);
    setFeedbackState(null);
    const res = await client.autoFix(selected.id);
    setBusy(false);
    if (!res.ok) {
      setFeedbackState({ protoId: selected.id, text: copy.checkErrorFallback });
      return;
    }
    setReportsByProto((prev) => ({ ...prev, [selected.id]: res.value.report }));
    setPreviewRev((n) => n + 1);
    if (res.value.autoFixed) {
      setFeedbackState({ protoId: selected.id, text: copy.autoFixedNotice });
    }
    await loadList(selected.id);
  };

  const handlePromote = async (): Promise<void> => {
    if (selected === null || readOnly) return;
    setBusy(true);
    setFeedbackState(null);
    const res = await client.promote(selected.id);
    setBusy(false);
    if (!res.ok) {
      setFeedbackState({
        protoId: selected.id,
        text: res.message ?? copy.checkErrorFallback,
      });
      return;
    }
    setReportsByProto((prev) => ({ ...prev, [selected.id]: res.value.checkReport }));
    if (res.value.mode === 'staged') {
      if (res.value.proposalId !== undefined) {
        const proposalId = res.value.proposalId;
        setStagedByProto((prev) => ({ ...prev, [selected.id]: proposalId }));
      }
      setFeedbackState({ protoId: selected.id, text: copy.stagedNotice });
    } else if (res.value.mode === 'promoted') {
      setFeedbackState({ protoId: selected.id, text: copy.committedNotice });
    }
    props.onSnapshotChanged?.();
    await loadList(selected.id);
  };

  const handleMountHome = async (): Promise<void> => {
    if (selected === null || readOnly) return;
    setBusy(true);
    setFeedbackState(null);
    const res = await client.mountHome(selected.id);
    setBusy(false);
    if (!res.ok) {
      setFeedbackState({
        protoId: selected.id,
        text: res.message ?? copy.checkErrorFallback,
      });
      return;
    }
    setReportsByProto((prev) => ({ ...prev, [selected.id]: res.value.checkReport }));
    if (res.value.mode === 'staged') {
      if (res.value.proposalId !== undefined) {
        const proposalId = res.value.proposalId;
        setStagedByProto((prev) => ({ ...prev, [selected.id]: proposalId }));
      }
      setFeedbackState({ protoId: selected.id, text: copy.stagedNotice });
    } else {
      setFeedbackState({ protoId: selected.id, text: copy.mountedNotice });
    }
    props.onSnapshotChanged?.();
    await loadList(selected.id);
  };

  const handleDelete = async (): Promise<void> => {
    if (selected === null || readOnly) return;
    setBusy(true);
    const res = await client.remove(selected.id);
    setBusy(false);
    setConfirmDeleteOpen(false);
    if (res.ok) {
      setFeedbackState(null);
      await loadList(null);
    }
  };

  const previewUrl =
    selected !== null
      ? `${client.buildPreviewUrl(selected.id, { tone, motion, photoSeed })}&rev=${String(previewRev)}`
      : '';

  const verdictKey = report?.verdict ?? 'unchecked';

  return (
    <section className="proto-lab" data-psb="prototype-lab">
      {/* 左栏：组件草案 */}
      <aside className="proto-pane" aria-label={copy.draftsHeading}>
        <div className="proto-pane-head">
          <h2 className="proto-pane-title">{copy.draftsHeading}</h2>
          <button
            type="button"
            className="proto-btn"
            data-psb="proto-new-btn"
            disabled={readOnly || busy}
            onClick={() => void handleCreate()}
          >
            <PlusIcon size={14} />
            <span>{copy.createButton}</span>
          </button>
        </div>

        {loading && prototypes.length === 0 ? (
          <p className="proto-feedback">{copy.loadingLabel}</p>
        ) : prototypes.length === 0 ? (
          <div className="proto-empty" data-psb="proto-empty">
            <span>{copy.emptyTitle}</span>
            <button
              type="button"
              className="proto-btn proto-btn--primary"
              disabled={readOnly || busy}
              onClick={() => void handleCreate()}
            >
              <PlusIcon size={14} />
              <span>{copy.createButton}</span>
            </button>
          </div>
        ) : (
          <ul className="proto-draft-list" data-psb="proto-draft-list">
            {prototypes.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`proto-draft-btn ${item.id === selected?.id ? 'is-active' : ''}`}
                  data-psb={`proto-draft-${item.id}`}
                  onClick={() => setSelectedId(item.id)}
                >
                  <span className="proto-draft-name">{item.title}</span>
                  <span className="proto-draft-meta">
                    <span>{item.id}</span>
                    <span className="proto-status-tag" data-status={item.status}>
                      {copy.statusLabels[item.status]}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      {/* 中栏：顶部切换工具条 + 同源隔离沙盒 iframe */}
      <div className="proto-canvas">
        <div className="proto-toolbar" role="toolbar" aria-label={copy.navLabel}>
          <div
            {...viewportFluid.railProps}
            className="proto-seg-group"
            role="group"
            aria-label={copy.desktopLabel}
          >
            {viewportFluid.indicator}
            <button
              type="button"
              className={`proto-seg-btn ${viewport === 'desktop' ? 'is-active' : ''}`}
              aria-pressed={viewport === 'desktop'}
              data-psb="proto-viewport-desktop"
              onClick={() => setViewport('desktop')}
            >
              <DesktopIcon size={14} />
              <span>{copy.desktopLabel}</span>
            </button>
            <button
              type="button"
              className={`proto-seg-btn ${viewport === 'mobile' ? 'is-active' : ''}`}
              aria-pressed={viewport === 'mobile'}
              data-psb="proto-viewport-mobile"
              onClick={() => setViewport('mobile')}
            >
              <MobileIcon size={14} />
              <span>{copy.mobileLabel}</span>
            </button>
          </div>

          <div
            {...toneFluid.railProps}
            className="proto-seg-group"
            role="group"
            aria-label={copy.darkLabel}
          >
            {toneFluid.indicator}
            <button
              type="button"
              className={`proto-seg-btn ${tone === 'dark' ? 'is-active' : ''}`}
              aria-pressed={tone === 'dark'}
              data-psb="proto-tone-dark"
              onClick={() => setTone('dark')}
            >
              <MoonIcon size={14} />
              <span>{copy.darkLabel}</span>
            </button>
            <button
              type="button"
              className={`proto-seg-btn ${tone === 'light' ? 'is-active' : ''}`}
              aria-pressed={tone === 'light'}
              data-psb="proto-tone-light"
              onClick={() => setTone('light')}
            >
              <SunIcon size={14} />
              <span>{copy.lightLabel}</span>
            </button>
          </div>

          <div
            {...motionFluid.railProps}
            className="proto-seg-group"
            role="group"
            aria-label={copy.normalMotionLabel}
          >
            {motionFluid.indicator}
            <button
              type="button"
              className={`proto-seg-btn ${motion === 'normal' ? 'is-active' : ''}`}
              aria-pressed={motion === 'normal'}
              data-psb="proto-motion-normal"
              onClick={() => setMotion('normal')}
            >
              <SparklesIcon size={14} />
              <span>{copy.normalMotionLabel}</span>
            </button>
            <button
              type="button"
              className={`proto-seg-btn ${motion === 'reduced' ? 'is-active' : ''}`}
              aria-pressed={motion === 'reduced'}
              data-psb="proto-motion-reduced"
              onClick={() => setMotion('reduced')}
            >
              <EyeIcon size={14} />
              <span>{copy.reducedMotionLabel}</span>
            </button>
          </div>

          <button
            type="button"
            className="proto-btn"
            data-psb="proto-swap-photo"
            disabled={selected === null || busy}
            onClick={() => setPhotoSeed((n) => n + 1)}
          >
            <SwapIcon size={14} />
            <span>{copy.swapPhotoLabel}</span>
          </button>
        </div>

        <div className="proto-stage">
          {selected === null ? (
            <div className="proto-empty">
              <span>{copy.emptyTitle}</span>
            </div>
          ) : (
            <div
              className={`proto-stage-frame ${viewport === 'mobile' ? 'is-mobile' : ''} ${tone === 'light' ? 'is-light' : ''}`}
              data-psb="proto-stage-frame"
            >
              <iframe
                key={previewUrl}
                className="proto-iframe"
                data-psb="proto-preview-iframe"
                sandbox="allow-scripts"
                src={previewUrl}
                title={selected.title}
              />
            </div>
          )}
        </div>
      </div>

      {/* 右栏：规范检查红黄绿灯 + 四步转正 */}
      <aside className="proto-pane" aria-label={copy.checkHeading}>
        <div className="proto-pane-head">
          <h2 className="proto-pane-title">{copy.checkHeading}</h2>
          <button
            type="button"
            className="proto-btn"
            data-psb="proto-run-check"
            disabled={selected === null || busy}
            onClick={() => {
              if (selected !== null) {
                void runCheckFor(selected.id);
              }
            }}
          >
            <ClipboardCheckIcon size={14} />
            <span>{copy.runCheckLabel}</span>
          </button>
        </div>

        <div className="proto-lamp-card" data-psb="proto-lamp" data-verdict={verdictKey}>
          <span className="proto-lamp-dot" data-verdict={verdictKey} aria-hidden="true" />
          <span className="proto-lamp-text">{copy.verdictLabels[verdictKey]}</span>
        </div>

        {report !== null && report.issues.length > 0 ? (
          <ul className="proto-issue-list" data-psb="proto-issue-list">
            {report.issues.map((issue, idx) => (
              <li
                key={`${issue.code}-${String(idx)}`}
                className="proto-issue-item"
                data-severity={issue.severity}
              >
                <span className="proto-issue-tag">{copy.sourceLabels[issue.source]}</span>
                <span>{issue.message}</span>
              </li>
            ))}
          </ul>
        ) : null}

        {feedback !== null ? (
          <p className="proto-feedback" role="status" data-psb="proto-feedback">
            {feedback}
          </p>
        ) : null}

        <div className="proto-actions-stack">
          <button
            type="button"
            className="proto-btn"
            data-psb="proto-auto-fix"
            disabled={readOnly || selected === null || busy}
            onClick={() => void handleAutoFix()}
          >
            <WandIcon size={14} />
            <span>{copy.autoFixLabel}</span>
          </button>

          <button
            type="button"
            className="proto-btn proto-btn--primary"
            data-psb="proto-promote-btn"
            disabled={readOnly || selected === null || busy || report?.verdict === 'red'}
            onClick={() => void handlePromote()}
          >
            <CheckIcon size={14} />
            <span>{copy.promoteLabel}</span>
          </button>

          <button
            type="button"
            className="proto-btn"
            data-psb="proto-mount-home"
            disabled={readOnly || selected === null || busy || report?.verdict === 'red'}
            onClick={() => void handleMountHome()}
          >
            <PlusIcon size={14} />
            <span>{copy.mountHomeLabel}</span>
          </button>

          {stagedProposalId !== null && props.onOpenProposals !== undefined ? (
            <button
              type="button"
              className="proto-btn"
              data-psb="proto-open-proposals"
              onClick={props.onOpenProposals}
            >
              {copy.openProposalsLabel}
            </button>
          ) : null}

          <button
            type="button"
            className="proto-btn proto-btn--danger"
            data-psb="proto-delete-btn"
            disabled={readOnly || selected === null || busy}
            onClick={() => setConfirmDeleteOpen(true)}
          >
            <TrashIcon size={14} />
            <span>{copy.deleteButton}</span>
          </button>
        </div>
      </aside>

      {confirmDeleteOpen && selected !== null ? (
        <div
          ref={deleteModalRef}
          aria-labelledby="proto-delete-confirm-title"
          aria-modal="true"
          className="psb-safety-backdrop"
          data-psb="proto-delete-confirm-modal"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setConfirmDeleteOpen(false);
            }
          }}
          role="dialog"
        >
          <div className="psb-safety-dialog psb-safety-dialog--compact">
            <div className="psb-safety-dialog-head">
              <h3 className="psb-safety-dialog-title" id="proto-delete-confirm-title">
                {safetyCopy.confirmTitle}
              </h3>
              <button
                className="btn btn-sm"
                disabled={busy}
                onClick={() => setConfirmDeleteOpen(false)}
                type="button"
              >
                {safetyCopy.cancelBtn}
              </button>
            </div>
            <div className="psb-safety-dialog-body">
              <span className="psb-trash-title">{selected.title}</span>
              <p className="st-hint" style={{ margin: 0 }}>
                {safetyCopy.confirmBody}
              </p>
            </div>
            <div className="psb-safety-dialog-foot">
              <button
                className="btn btn-sm"
                disabled={busy}
                onClick={() => setConfirmDeleteOpen(false)}
                type="button"
              >
                {safetyCopy.cancelBtn}
              </button>
              <button
                className="btn btn-danger btn-sm"
                data-psb="proto-delete-confirm-btn"
                disabled={readOnly || busy}
                onClick={() => void handleDelete()}
                type="button"
              >
                {safetyCopy.confirmBtn}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
