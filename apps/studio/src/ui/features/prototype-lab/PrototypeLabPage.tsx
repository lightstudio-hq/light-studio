/**
 * 同源交互原型工坊页面（ADR-0113 / Track 2B）：
 * - 三栏工作台：左侧「组件草案」、中间同源隔离沙盒 iframe + 视口/调色盘/动效/换图工具条、右侧「规范检查」红黄绿灯 + 四步转正。
 * - 遵守零括号、短按钮、无文字墙原则，并支持四语言切换。
 */

import '../../styles/prototype-lab.css';

import {
  type ReactElement,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  CheckCircleIcon,
  CheckIcon,
  CircleIcon,
  ClipboardCheckIcon,
  CloseIcon,
  DesktopIcon,
  ESCAPE_LAYER_PRIORITY,
  EyeIcon,
  MaximizeIcon,
  MobileIcon,
  MoonIcon,
  PlusIcon,
  SparklesIcon,
  SunIcon,
  SwapIcon,
  Tooltip,
  TrashIcon,
  WandIcon,
  useEscapeLayer,
  useFluidTabIndicator,
  useScrollEdgeFade,
} from '@psb/ui-kit';

import {
  createPrototypeClient,
  type PrototypeCheckReportView,
  type PrototypeClient,
  type PrototypeManifestView,
  type PrototypePreviewMotionView,
  type PrototypePreviewToneView,
} from '../../data/prototype-client.js';
import { useUiLanguage } from '../../i18n/locale-store.js';
import type { Locale } from '../../app/messages.js';
import { getPrototypeLabCopy, resolvePrototypeTitle } from './prototype-lab-copy.js';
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
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const deleteModalRef = useRef<HTMLDivElement | null>(null);
  const deleteBackdropDownInsideRef = useRef(false);
  const [prototypes, setPrototypes] = useState<readonly PrototypeManifestView[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<ViewportMode>('desktop');
  const [tone, setTone] = useState<PrototypePreviewToneView>('dark');
  const [motion, setMotion] = useState<PrototypePreviewMotionView>('normal');
  const [stageExpanded, setStageExpanded] = useState(false);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const toolbarFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: toolbarRef,
    layoutKey: `${uiLang}:${String(stageExpanded)}`,
  });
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
    readonly protoId: string | null;
    readonly text: string;
  } | null>(null);
  const aliveRef = useRef(true);
  const busyRef = useRef(false);
  const listSeqRef = useRef(0);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const loadList = useCallback(
    async (preferId?: string | null) => {
      const seq = ++listSeqRef.current;
      try {
        const res = await client.list();
        if (!aliveRef.current || seq !== listSeqRef.current) {
          return;
        }
        setLoading(false);
        if (!res.ok) {
          return;
        }
        const list = res.value.prototypes;
        setPrototypes(list);
        setDeleteTargetId((prev) =>
          prev !== null && list.some((p) => p.id === prev) ? prev : null,
        );
        setSelectedId((prev) => {
          const target = preferId ?? prev;
          if (target !== null && list.some((p) => p.id === target)) {
            return target;
          }
          return list[0]?.id ?? null;
        });
      } catch {
        if (aliveRef.current && seq === listSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [client],
  );

  useEffect(() => {
    const seq = ++listSeqRef.current;
    void client
      .list()
      .then((res) => {
        if (!aliveRef.current || seq !== listSeqRef.current) return;
        setLoading(false);
        if (!res.ok) return;
        const list = res.value.prototypes;
        setPrototypes(list);
        setDeleteTargetId((prev) =>
          prev !== null && list.some((p) => p.id === prev) ? prev : null,
        );
        setSelectedId((prev) => {
          if (prev !== null && list.some((p) => p.id === prev)) {
            return prev;
          }
          return list[0]?.id ?? null;
        });
      })
      .catch(() => {
        if (aliveRef.current && seq === listSeqRef.current) {
          setLoading(false);
        }
      });
    return () => {
      listSeqRef.current += 1;
    };
  }, [client]);

  const selected = useMemo(
    () => prototypes.find((p) => p.id === selectedId) ?? null,
    [prototypes, selectedId],
  );
  const deleteTarget = useMemo(
    () =>
      deleteTargetId === null ? null : (prototypes.find((p) => p.id === deleteTargetId) ?? null),
    [deleteTargetId, prototypes],
  );
  const deleteModalOpen = deleteTarget !== null;
  useDialogFocus(deleteModalRef, deleteModalOpen);
  useEscapeLayer(deleteModalOpen, ESCAPE_LAYER_PRIORITY.modal, () => {
    if (!busy && !busyRef.current) {
      setDeleteTargetId(null);
    }
    return true;
  });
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
      if (busy || busyRef.current) {
        return;
      }
      const seq = ++listSeqRef.current;
      void client
        .list()
        .then((res) => {
          if (!aliveRef.current || seq !== listSeqRef.current || !res.ok) {
            return;
          }
          const list = res.value.prototypes;
          const prev = selectedRef.current;
          setPrototypes(list);
          setDeleteTargetId((curr) =>
            curr !== null && list.some((p) => p.id === curr) ? curr : null,
          );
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
        })
        .catch(() => undefined);
    };
    window.addEventListener('psb:state-changed', onStateChanged);
    return () => {
      window.removeEventListener('psb:state-changed', onStateChanged);
    };
  }, [busy, client]);

  const report = selected !== null ? (reportsByProto[selected.id] ?? null) : null;
  const feedback =
    feedbackState === null
      ? null
      : feedbackState.protoId === null ||
          (selected !== null && feedbackState.protoId === selected.id)
        ? feedbackState.text
        : null;
  const stagedProposalId =
    selected !== null ? (stagedByProto[selected.id] ?? selected.promotedProposalId ?? null) : null;

  const runCheckFor = useCallback(
    async (protoId: string) => {
      if (busyRef.current) {
        return null;
      }
      busyRef.current = true;
      setBusy(true);
      try {
        const res = await client.check(protoId);
        if (!aliveRef.current) {
          return null;
        }
        if (!res.ok) {
          setFeedbackState({ protoId, text: copy.checkErrorFallback });
          return null;
        }
        setReportsByProto((prev) => ({ ...prev, [protoId]: res.value.report }));
        return res.value.report;
      } catch {
        if (aliveRef.current) {
          setFeedbackState({ protoId, text: copy.checkErrorFallback });
        }
        return null;
      } finally {
        busyRef.current = false;
        if (aliveRef.current) {
          setBusy(false);
        }
      }
    },
    [client, copy.checkErrorFallback],
  );

  const handleCreate = async (): Promise<void> => {
    if (readOnly || busy || busyRef.current) return;
    const newId = nextDraftId(prototypes, Date.now());
    busyRef.current = true;
    setBusy(true);
    setFeedbackState(null);
    try {
      const res = await client.init({
        id: newId,
        title: `${copy.defaultDraftTitle} ${String(prototypes.length + 1)}`,
        targetPageKinds: ['home'],
      });
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        setFeedbackState({
          protoId: selected?.id ?? null,
          text: res.message ?? copy.checkErrorFallback,
        });
        return;
      }
      await loadList(res.value.protoId);
      if (aliveRef.current) {
        setPreviewRev((n) => n + 1);
      }
    } catch {
      if (aliveRef.current) {
        setFeedbackState({
          protoId: selected?.id ?? null,
          text: copy.checkErrorFallback,
        });
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusy(false);
      }
    }
  };

  const handleAutoFix = async (): Promise<void> => {
    if (selected === null || readOnly || busy || busyRef.current) return;
    const targetId = selected.id;
    busyRef.current = true;
    setBusy(true);
    setFeedbackState(null);
    try {
      const res = await client.autoFix(targetId);
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        setFeedbackState({ protoId: targetId, text: copy.checkErrorFallback });
        return;
      }
      setReportsByProto((prev) => ({ ...prev, [targetId]: res.value.report }));
      setPreviewRev((n) => n + 1);
      if (res.value.autoFixed) {
        setFeedbackState({ protoId: targetId, text: copy.autoFixedNotice });
      }
      await loadList(targetId);
    } catch {
      if (aliveRef.current) {
        setFeedbackState({ protoId: targetId, text: copy.checkErrorFallback });
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusy(false);
      }
    }
  };

  const handlePromote = async (): Promise<void> => {
    if (selected === null || readOnly || busy || busyRef.current) return;
    const targetId = selected.id;
    busyRef.current = true;
    setBusy(true);
    setFeedbackState(null);
    try {
      const res = await client.promote(targetId);
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        setFeedbackState({
          protoId: targetId,
          text: res.message ?? copy.checkErrorFallback,
        });
        return;
      }
      setReportsByProto((prev) => ({ ...prev, [targetId]: res.value.checkReport }));
      if (res.value.mode === 'staged') {
        if (res.value.proposalId !== undefined) {
          const proposalId = res.value.proposalId;
          setStagedByProto((prev) => ({ ...prev, [targetId]: proposalId }));
        }
        setFeedbackState({ protoId: targetId, text: copy.stagedNotice });
      } else if (res.value.mode === 'promoted') {
        setFeedbackState({ protoId: targetId, text: copy.committedNotice });
      }
      props.onSnapshotChanged?.();
      await loadList(targetId);
    } catch {
      if (aliveRef.current) {
        setFeedbackState({ protoId: targetId, text: copy.checkErrorFallback });
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusy(false);
      }
    }
  };

  const handleMountHome = async (): Promise<void> => {
    if (selected === null || readOnly || busy || busyRef.current) return;
    const targetId = selected.id;
    busyRef.current = true;
    setBusy(true);
    setFeedbackState(null);
    try {
      const res = await client.mountHome(targetId);
      if (!aliveRef.current) {
        return;
      }
      if (!res.ok) {
        setFeedbackState({
          protoId: targetId,
          text: res.message ?? copy.checkErrorFallback,
        });
        return;
      }
      setReportsByProto((prev) => ({ ...prev, [targetId]: res.value.checkReport }));
      if (res.value.mode === 'staged') {
        if (res.value.proposalId !== undefined) {
          const proposalId = res.value.proposalId;
          setStagedByProto((prev) => ({ ...prev, [targetId]: proposalId }));
        }
        setFeedbackState({ protoId: targetId, text: copy.stagedNotice });
      } else {
        setFeedbackState({ protoId: targetId, text: copy.mountedNotice });
      }
      props.onSnapshotChanged?.();
      await loadList(targetId);
    } catch {
      if (aliveRef.current) {
        setFeedbackState({ protoId: targetId, text: copy.checkErrorFallback });
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusy(false);
      }
    }
  };

  const handleDelete = async (): Promise<void> => {
    if (deleteTarget === null || readOnly || busy || busyRef.current) return;
    const targetId = deleteTarget.id;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await client.remove(targetId);
      if (!aliveRef.current) {
        return;
      }
      setDeleteTargetId(null);
      if (res.ok) {
        setFeedbackState(null);
        await loadList(null);
      } else {
        setFeedbackState({
          protoId: targetId,
          text: res.message ?? copy.checkErrorFallback,
        });
      }
    } catch {
      if (aliveRef.current) {
        setDeleteTargetId(null);
        setFeedbackState({ protoId: targetId, text: copy.checkErrorFallback });
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusy(false);
      }
    }
  };

  const previewUrl =
    selected !== null
      ? `${client.buildPreviewUrl(selected.id, { tone, motion, photoSeed })}&rev=${String(previewRev)}`
      : '';

  const verdictKey = report?.verdict ?? 'unchecked';
  const selectedDisplayTitle =
    selected !== null ? resolvePrototypeTitle(selected.title, uiLang) : '';

  return (
    <section
      className="proto-lab"
      data-psb="prototype-lab"
      data-stage-expanded={stageExpanded ? 'true' : 'false'}
    >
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
            {prototypes.map((item) => {
              const isRoutineDraft = item.status === 'draft';
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`proto-draft-btn ${item.id === selected?.id ? 'is-active' : ''}`}
                    data-psb={`proto-draft-${item.id}`}
                    onClick={() => {
                      startTransition(() => {
                        setSelectedId(item.id);
                      });
                    }}
                  >
                    <span className="proto-draft-head">
                      <span className="proto-draft-name">
                        {resolvePrototypeTitle(item.title, uiLang)}
                      </span>
                      <span
                        className={
                          isRoutineDraft ? 'proto-status-tag psb-sr-only' : 'proto-status-tag'
                        }
                        data-status={item.status}
                      >
                        {copy.statusLabels[item.status]}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </aside>

      {/* 中栏：顶部切换工具条 + 同源隔离沙盒 iframe */}
      <div className="proto-canvas">
        <div
          className={`proto-toolbar ${toolbarFade.className}`}
          ref={toolbarRef}
          role="toolbar"
          aria-label={copy.navLabel}
        >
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
              onClick={() => {
                startTransition(() => {
                  setViewport('desktop');
                });
              }}
            >
              <DesktopIcon size={14} />
              <span>{copy.desktopLabel}</span>
            </button>
            <button
              type="button"
              className={`proto-seg-btn ${viewport === 'mobile' ? 'is-active' : ''}`}
              aria-pressed={viewport === 'mobile'}
              data-psb="proto-viewport-mobile"
              onClick={() => {
                startTransition(() => {
                  setViewport('mobile');
                });
              }}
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
              onClick={() => {
                startTransition(() => {
                  setTone('dark');
                });
              }}
            >
              <MoonIcon size={14} />
              <span>{copy.darkLabel}</span>
            </button>
            <button
              type="button"
              className={`proto-seg-btn ${tone === 'light' ? 'is-active' : ''}`}
              aria-pressed={tone === 'light'}
              data-psb="proto-tone-light"
              onClick={() => {
                startTransition(() => {
                  setTone('light');
                });
              }}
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
              onClick={() => {
                startTransition(() => {
                  setMotion('normal');
                });
              }}
            >
              <SparklesIcon size={14} />
              <span>{copy.normalMotionLabel}</span>
            </button>
            <button
              type="button"
              className={`proto-seg-btn ${motion === 'reduced' ? 'is-active' : ''}`}
              aria-pressed={motion === 'reduced'}
              data-psb="proto-motion-reduced"
              onClick={() => {
                startTransition(() => {
                  setMotion('reduced');
                });
              }}
            >
              <EyeIcon size={14} />
              <span>{copy.reducedMotionLabel}</span>
            </button>
          </div>

          <div className="proto-toolbar-actions">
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
            <Tooltip content={stageExpanded ? copy.collapseStageLabel : copy.expandStageLabel}>
              <button
                type="button"
                aria-label={stageExpanded ? copy.collapseStageLabel : copy.expandStageLabel}
                aria-pressed={stageExpanded}
                className={`proto-btn proto-btn--icon${stageExpanded ? ' is-active' : ''}`}
                data-psb="proto-expand-stage"
                onClick={() => {
                  startTransition(() => {
                    setStageExpanded((prev) => !prev);
                  });
                }}
              >
                <MaximizeIcon size={16} />
                <span>{stageExpanded ? copy.collapseStageLabel : copy.expandStageLabel}</span>
              </button>
            </Tooltip>
          </div>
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
                title={selectedDisplayTitle}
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
          <span className="proto-lamp-icon" data-verdict={verdictKey} aria-hidden="true">
            {verdictKey === 'green' ? (
              <CheckCircleIcon size={16} />
            ) : verdictKey === 'yellow' ? (
              <AlertTriangleIcon size={16} />
            ) : verdictKey === 'red' ? (
              <AlertCircleIcon size={16} />
            ) : (
              <CircleIcon size={14} />
            )}
          </span>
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
          <div className="proto-actions-primary-group">
            <button
              type="button"
              className={selected !== null ? 'proto-btn proto-btn--primary' : 'proto-btn'}
              data-psb="proto-promote-btn"
              disabled={readOnly || selected === null || busy || report?.verdict === 'red'}
              onClick={() => void handlePromote()}
            >
              <CheckIcon size={14} />
              <span>{copy.promoteLabel}</span>
            </button>

            <div className="proto-actions-secondary-row">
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
                className="proto-btn"
                data-psb="proto-mount-home"
                disabled={readOnly || selected === null || busy || report?.verdict === 'red'}
                onClick={() => void handleMountHome()}
              >
                <PlusIcon size={14} />
                <span>{copy.mountHomeLabel}</span>
              </button>
            </div>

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
          </div>

          <div className="proto-actions-danger-zone">
            <button
              type="button"
              className="proto-btn proto-btn--danger"
              data-psb="proto-delete-btn"
              disabled={readOnly || selected === null || busy}
              onClick={() => {
                if (selected !== null) {
                  setDeleteTargetId(selected.id);
                }
              }}
            >
              <TrashIcon size={14} />
              <span>{copy.deleteButton}</span>
            </button>
          </div>
        </div>
      </aside>

      {deleteTarget !== null ? (
        <div
          ref={deleteModalRef}
          aria-labelledby="proto-delete-confirm-title"
          aria-modal="true"
          className="psb-safety-backdrop"
          data-psb="proto-delete-confirm-modal"
          onClick={(event) => {
            const startedInside = deleteBackdropDownInsideRef.current;
            deleteBackdropDownInsideRef.current = false;
            if (
              !startedInside &&
              event.target === event.currentTarget &&
              !busy &&
              !busyRef.current
            ) {
              setDeleteTargetId(null);
            }
          }}
          onPointerDown={(event) => {
            deleteBackdropDownInsideRef.current = event.target !== event.currentTarget;
          }}
          role="dialog"
        >
          <div className="psb-safety-dialog psb-safety-dialog--compact">
            <div className="psb-safety-dialog-head">
              <h3 className="psb-safety-dialog-title" id="proto-delete-confirm-title">
                {safetyCopy.confirmTitle}
              </h3>
              <Tooltip content={safetyCopy.cancelBtn}>
                <button
                  aria-label={safetyCopy.cancelBtn}
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => setDeleteTargetId(null)}
                  type="button"
                >
                  <CloseIcon size={16} />
                </button>
              </Tooltip>
            </div>
            <div className="psb-safety-dialog-body">
              <span className="psb-trash-title">
                {resolvePrototypeTitle(deleteTarget.title, uiLang)}
              </span>
              <p className="st-hint" style={{ margin: 0 }}>
                {safetyCopy.confirmBody}
              </p>
            </div>
            <div className="psb-safety-dialog-foot">
              <button
                className="btn btn-sm"
                disabled={busy}
                onClick={() => setDeleteTargetId(null)}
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
