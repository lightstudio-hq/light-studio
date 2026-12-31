/**
 * 1:1 原型设备画布舞台（替代旧 PreviewPane 内嵌栏）：
 * - 结构严格对齐原型 `.editor-stage` → `.stage-canvas` → `.device-mockup[data-device][data-preview]`；
 * - 支持 `desktop`（含 `.device-screen` + `.device-desktop-chin` + `.device-desktop-stand`）、
 *   `tablet`（圆角边框 + 顶部摄像头孔）、`mobile`（手机边框 + 听筒槽 `.device-notch` + 底部手势条）；
 * - 预览态（`previewMode === true`）在顶部展示 `.preview-route-bar`（仅展示真实路由与快捷跳页，不塞表单）；
 * - 编辑态（`previewMode === false`）保留 `mountPreviewTextBridge` 实景文本内联编辑、选中板块高亮、
 *   点击板块选中同步、13 种转场属性实时同步与大纲临时隐藏预览对比；
 * - 使用 `ResizeObserver`（SSR 守卫）实时计算容器尺寸与设备基准尺寸，写入 `--preview-scale` 等比缩放。
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactElement, ReactNode } from 'react';
import type { PageLayout } from '@psb/core-schema';
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  Select,
  forwardIframeEscape,
  useFluidTabIndicator,
  useScrollEdgeFade,
} from '@psb/ui-kit';

import { interpolate, messages, pickText, useUiLanguage, type Locale } from '../../app/messages.js';
import { pageEditorHash, routeToHash } from '../../app/router.js';
import type { PageSummaryView, WorkSummaryView } from '../../data/types.js';
import type { BindingOptions } from './BlockInspector.js';
import { syncStageSectionsInDocument } from './block-editor-model.js';
import type { BlockManifestView } from './block-editor-model.js';
import { blockText } from './block-editor-messages.js';
import { InlineStyleSession, mountPreviewTextBridge } from './preview-edit-bridge.js';
import type { PreviewEditTarget } from './preview-edit-bridge.js';
import type { PagePreviewState } from './PageEditorView.js';

export type PreviewDeviceMode = 'desktop' | 'tablet' | 'mobile';

interface DeviceSpec {
  readonly width: number;
  readonly height: number;
}

const PREVIEW_MOCKUP_SPECS: Readonly<Record<PreviewDeviceMode, DeviceSpec>> = {
  desktop: { width: 1308, height: 892 },
  tablet: { width: 812, height: 1068 },
  mobile: { width: 418, height: 912 },
};

const EDIT_CANVAS_WIDTHS: Readonly<Record<PreviewDeviceMode, number>> = {
  desktop: 1200,
  tablet: 768,
  mobile: 390,
};

interface CanvasLocaleCopy {
  readonly canvasAria: string;
  readonly quickJumpAria: string;
  readonly back: string;
  readonly detailWorkLabel: string;
  readonly detailWorkAria: string;
  readonly liveCanvasTitle: string;
}

const CANVAS_TEXT: Readonly<Record<Locale, CanvasLocaleCopy>> = {
  'zh-CN': {
    canvasAria: '页面画布',
    quickJumpAria: '快捷切页预览',
    back: '返回上一页',
    detailWorkLabel: '详情预览作品',
    detailWorkAria: '选择详情页预览作品',
    liveCanvasTitle: '页面实时画布',
  },
  'zh-TW': {
    canvasAria: '頁面畫布',
    quickJumpAria: '快速切頁預覽',
    back: '返回上一頁',
    detailWorkLabel: '詳情預覽作品',
    detailWorkAria: '選擇詳情頁預覽作品',
    liveCanvasTitle: '頁面即時畫布',
  },
  en: {
    canvasAria: 'Page canvas',
    quickJumpAria: 'Jump to page',
    back: 'Back',
    detailWorkLabel: 'Preview work',
    detailWorkAria: 'Select preview work',
    liveCanvasTitle: 'Live page canvas',
  },
  ja: {
    canvasAria: 'ページキャンバス',
    quickJumpAria: 'ページ切り替えプレビュー',
    back: '前のページへ戻る',
    detailWorkLabel: '詳細プレビュー作品',
    detailWorkAria: '詳細ページでプレビューする作品を選択',
    liveCanvasTitle: 'ライブページキャンバス',
  },
};

const DEFAULT_EDIT_CANVAS_HEIGHT = 760;

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface DevicePreviewCanvasProps {
  readonly device: PreviewDeviceMode;
  readonly previewMode: boolean;
  readonly preview: PagePreviewState | undefined;
  readonly locales: readonly string[];
  readonly previewLocale: string;
  readonly onPreviewLocaleChange?: (locale: string) => void;
  readonly previewAddress: string;
  readonly sourceLocale: string;
  readonly pageId: string;
  readonly pageTitle: string;
  readonly pageKind?: PageSummaryView['kind'];
  readonly pages?: readonly PageSummaryView[];
  readonly works?: readonly WorkSummaryView[];
  readonly workAddresses?: Readonly<Record<string, string>>;
  readonly siteName?: string;
  readonly dirty?: boolean;
  readonly building?: boolean;
  readonly buildFailed?: boolean;
  readonly onRefresh?: () => void;
  readonly onOpenPreviewWindow?: (url: string) => void;
  readonly onNavigatePage?: (pageId: string) => void;
  readonly routeHistory?: readonly Readonly<{ pageId: string; title: string }>[];
  readonly onRouteHistoryChange?: (
    next: readonly Readonly<{ pageId: string; title: string }>[],
  ) => void;
  readonly blocks?: PageLayout['blocks'];
  readonly manifests?: readonly BlockManifestView[];
  readonly options?: Pick<BindingOptions, 'pageId' | 'pages' | 'works' | 'assets'>;
  readonly selectedInstanceId?: string | null;
  readonly hiddenInstanceIds?: ReadonlySet<string>;
  readonly readOnly?: boolean;
  readonly onSelectBlock?: (instanceId: string) => void;
  readonly onPickText?: (target: PreviewEditTarget) => void;
  readonly fallbackPreview?: ReactNode;
  readonly stageFooter?: ReactNode;
}

function buildPreviewUrl(
  previewLocale: string,
  previewAddress: string,
  buildId: string | null,
): string {
  const localePath = encodeURIComponent(previewLocale);
  const addressPath =
    previewAddress === '' || previewAddress === 'index'
      ? '/'
      : '/' + previewAddress.split('/').map(encodeURIComponent).join('/') + '/';
  return (
    `/api/preview/${localePath}${addressPath}` +
    (buildId === null ? '' : `?v=${encodeURIComponent(buildId)}`)
  );
}

function displayDomainUrl(
  siteName: string | undefined,
  previewLocale: string,
  sourceLocale: string,
  previewAddress: string,
): string {
  const host = (siteName ?? '').trim() || 'studio.local';
  const localePrefix = previewLocale === sourceLocale ? '' : `/${previewLocale}`;
  const slugPath = previewAddress === '' || previewAddress === 'index' ? '' : `/${previewAddress}`;
  return `${host}${localePrefix}${slugPath || '/'}`;
}

function setWindowHash(hash: string): void {
  if (typeof window !== 'undefined') {
    window.location.hash = hash;
  }
}

/** 识别预览文档背景明暗，确保深色画布下 iframe 原生滚动条不冒出刺眼纯白条（V2-03）。 */
function detectPreviewDarkSurface(doc: Document): boolean {
  const view = doc.defaultView;
  if (view !== null) {
    for (const el of [doc.body, doc.documentElement]) {
      if (el === null) continue;
      const bg = view.getComputedStyle(el).backgroundColor;
      const match = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/u);
      if (match !== null) {
        const alpha = match[4] === undefined ? 1 : Number(match[4]);
        if (alpha > 0.1) {
          const lum =
            0.299 * Number(match[1]) + 0.587 * Number(match[2]) + 0.114 * Number(match[3]);
          return lum < 128;
        }
      }
    }
  }
  if (typeof document !== 'undefined') {
    return document.documentElement.dataset.theme !== 'light';
  }
  return true;
}

function DevicePreviewCanvasInner(props: DevicePreviewCanvasProps): ReactElement {
  const {
    previewMode,
    blocks: pageBlocks,
    manifests,
    options: previewOptions,
    previewLocale,
    sourceLocale,
    selectedInstanceId,
    hiddenInstanceIds,
    readOnly,
    onSelectBlock,
    onPickText,
    onNavigatePage,
  } = props;
  const lang = useUiLanguage();
  const ct = pickText(CANVAS_TEXT, lang);
  const previewText = messages.pages.preview;
  const labels = blockText(lang);

  const slotRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const sectionStyleSyncRef = useRef<Map<string, () => void>>(new Map());
  const syncStageStylesRef = useRef<(() => void) | null>(null);
  const remountBridgeRef = useRef<(() => void) | null>(null);

  const [slotSize, setSlotSize] = useState<Readonly<{ width: number; height: number }>>({
    width: 0,
    height: 0,
  });
  const [contentHeightState, setContentHeightState] = useState<Readonly<{
    readonly key: string;
    readonly height: number;
  }> | null>(null);
  const [frameLoadTick, setFrameLoadTick] = useState(0);
  const [selectedDetailWorkId, setSelectedDetailWorkId] = useState<string>(
    props.works?.[0]?.id ?? '',
  );
  const [localRouteHistory, setLocalRouteHistory] = useState<
    readonly Readonly<{ pageId: string; title: string }>[]
  >([]);
  const routeHistory = props.routeHistory ?? localRouteHistory;
  const setRouteHistory = (
    updater: (
      prev: readonly Readonly<{ pageId: string; title: string }>[],
    ) => readonly Readonly<{ pageId: string; title: string }>[],
  ): void => {
    const next = updater(routeHistory);
    if (props.onRouteHistoryChange !== undefined) {
      props.onRouteHistoryChange(next);
    } else {
      setLocalRouteHistory(next);
    }
  };

  const effectiveDetailWorkId =
    props.works !== undefined && props.works.some((w) => w.id === selectedDetailWorkId)
      ? selectedDetailWorkId
      : (props.works?.[0]?.id ?? '');
  const detailWorkAddress =
    props.pageKind === 'detail-preset' && effectiveDetailWorkId !== ''
      ? props.workAddresses?.[effectiveDetailWorkId]
      : undefined;
  const effectivePreviewAddress =
    detailWorkAddress !== undefined && detailWorkAddress.trim() !== ''
      ? detailWorkAddress
      : props.previewAddress;

  const ready = props.preview !== undefined && props.preview.probe.state === 'ready';
  const buildId = props.preview?.buildId ?? null;
  const unpublished = props.previewLocale !== props.sourceLocale && effectivePreviewAddress === '';
  const src = useMemo(
    () => buildPreviewUrl(props.previewLocale, effectivePreviewAddress, buildId),
    [props.previewLocale, effectivePreviewAddress, buildId],
  );
  const heightKey = `${src}|${props.device}`;
  const heightKeyRef = useRef(heightKey);
  const contentHeightPx =
    contentHeightState !== null && contentHeightState.key === heightKey
      ? contentHeightState.height
      : DEFAULT_EDIT_CANVAS_HEIGHT;

  const onSelectBlockRef = useRef(onSelectBlock);
  const onPickTextRef = useRef(onPickText);
  const pageBlocksRef = useRef(pageBlocks);
  const selectedInstanceIdRef = useRef(selectedInstanceId);
  const hiddenInstanceIdsRef = useRef(hiddenInstanceIds);
  useEffect(() => {
    heightKeyRef.current = heightKey;
    onSelectBlockRef.current = onSelectBlock;
    onPickTextRef.current = onPickText;
    pageBlocksRef.current = pageBlocks;
    selectedInstanceIdRef.current = selectedInstanceId;
    hiddenInstanceIdsRef.current = hiddenInstanceIds;
  });

  // 首帧前同步量测舞台宽高（消除初始 1200px 闪跳 CLS），随后通过 rAF + 2px 阈值监听尺寸变动；
  // 不把 device 放进依赖，避免桌面/平板/手机切换时重复拆装 ResizeObserver 与 window 监听。
  useIsomorphicLayoutEffect(() => {
    const el = slotRef.current;
    if (el === null) return;
    let rafId = 0;
    const measure = (): void => {
      const rect = el.getBoundingClientRect();
      const width = el.clientWidth > 0 ? el.clientWidth : Math.round(rect.width);
      const height = el.clientHeight > 0 ? el.clientHeight : Math.round(rect.height);
      if (width > 0 || height > 0) {
        setSlotSize((prev) =>
          Math.abs(prev.width - width) < 2 && Math.abs(prev.height - height) < 2
            ? prev
            : { width, height },
        );
      }
    };
    const scheduleMeasure = (): void => {
      if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
        measure();
        return;
      }
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        measure();
      });
    };
    measure();
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleMeasure);
    observer?.observe(el);
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', scheduleMeasure);
    }
    return () => {
      if (rafId !== 0 && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
      observer?.disconnect();
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', scheduleMeasure);
      }
    };
  }, [previewMode]);

  // 编辑模式下与真实 iframe 同步：选中高亮、转场属性、画布临时显隐、高度自适应
  useEffect(() => {
    if (!ready || unpublished) return;
    const frame = frameRef.current;
    if (frame === null) return;
    const styleSyncMap = sectionStyleSyncRef.current;

    let bodyObserver: ResizeObserver | null = null;
    let bodyRafId = 0;
    let stageStyleCleanup: () => void = () => undefined;
    let blockClickCleanup: () => void = () => undefined;
    let escapeCleanup: () => void = () => undefined;

    const clearBodyRaf = (): void => {
      if (bodyRafId !== 0 && typeof window !== 'undefined') {
        window.cancelAnimationFrame(bodyRafId);
        bodyRafId = 0;
      }
    };

    const syncFrame = (): void => {
      blockClickCleanup();
      stageStyleCleanup();
      escapeCleanup();
      clearBodyRaf();
      bodyObserver?.disconnect();
      bodyObserver = null;
      styleSyncMap.clear();

      // A-12：将焦点位于预览 iframe 内部时按下的 Escape 透传给外层 escape-stack
      escapeCleanup = forwardIframeEscape(frame);

      let doc: Document | null = null;
      try {
        doc = frame.contentDocument;
      } catch {
        doc = null;
      }
      if (doc === null || doc.documentElement === null) return;

      const stageStyleSession = new InlineStyleSession();
      stageStyleSession.set(doc.documentElement, {
        'color-scheme': detectPreviewDarkSurface(doc) ? 'dark' : 'light',
      });
      stageStyleCleanup = () => stageStyleSession.restore();

      if (previewMode) {
        for (const section of doc.querySelectorAll('[data-block-instance]')) {
          section.removeAttribute('data-psb-stage-selected');
          section.removeAttribute('data-psb-stage-hidden');
        }
        return;
      }

      // 1) 编辑态同步高度 + 转场 + 选中态 + 临时显隐
      const measureDocHeight = (): void => {
        if (doc === null) return;
        const h = Math.max(
          680,
          doc.body ? doc.body.scrollHeight : 720,
          doc.documentElement ? doc.documentElement.scrollHeight : 720,
        );
        const key = heightKeyRef.current;
        setContentHeightState((prev) =>
          prev !== null && prev.key === key && Math.abs(prev.height - h) < 2
            ? prev
            : { key, height: h },
        );
      };
      const scheduleDocHeight = (): void => {
        if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
          measureDocHeight();
          return;
        }
        if (bodyRafId !== 0) {
          window.cancelAnimationFrame(bodyRafId);
        }
        bodyRafId = window.requestAnimationFrame(() => {
          bodyRafId = 0;
          measureDocHeight();
        });
      };
      measureDocHeight();
      if (typeof ResizeObserver !== 'undefined' && doc.body !== null) {
        bodyObserver = new ResizeObserver(scheduleDocHeight);
        bodyObserver.observe(doc.body);
      }

      const blocks = pageBlocksRef.current ?? [];
      syncStageSectionsInDocument(doc, {
        blocks,
        selectedInstanceId: selectedInstanceIdRef.current ?? null,
        ...(hiddenInstanceIdsRef.current === undefined
          ? {}
          : { hiddenInstanceIds: hiddenInstanceIdsRef.current }),
      });

      // 编辑态选中/悬停/隐藏高亮改用 CSSOM 属性与事件，不注入 `<style>` 触发预览文档 CSP
      for (const section of doc.querySelectorAll('[data-block-instance]')) {
        const computedPos = doc.defaultView?.getComputedStyle(section).position;
        stageStyleSession.set(section, {
          ...(computedPos === 'static' ? { position: 'relative' } : {}),
          transition: 'outline-color 120ms ease, opacity 140ms ease',
        });
        let hovered = false;
        const syncSectionStyle = (): void => {
          const selected = section.getAttribute('data-psb-stage-selected') === 'true';
          const hidden = section.getAttribute('data-psb-stage-hidden') === 'true';
          stageStyleSession.set(section, {
            opacity: hidden ? '0.22' : null,
            filter: hidden ? 'grayscale(0.75)' : null,
            outline: selected
              ? '2px solid #5c9cff'
              : hidden
                ? '1px dashed rgba(148,163,184,0.45)'
                : hovered
                  ? '1px dashed rgba(92,156,255,0.55)'
                  : null,
            'outline-offset': selected || hidden || hovered ? '-2px' : null,
          });
        };
        const instanceId = section.getAttribute('data-block-instance');
        if (instanceId) {
          styleSyncMap.set(instanceId, syncSectionStyle);
        }
        syncSectionStyle();
        stageStyleSession.on(section, 'mouseenter', () => {
          hovered = true;
          syncSectionStyle();
        });
        stageStyleSession.on(section, 'mouseleave', () => {
          hovered = false;
          syncSectionStyle();
        });
      }
      syncStageStylesRef.current = () => {
        for (const sync of styleSyncMap.values()) {
          sync();
        }
      };

      // 选中板块点击定位（不拦截链接或已被 bridge 接管的文字）
      const onDocClick = (event: MouseEvent): void => {
        const target = event.target as Element | null;
        if (target === null || typeof target.closest !== 'function') return;
        if (target.closest('[data-psb-edit-input]') !== null) return;
        const section = target.closest('[data-block-instance]');
        const instanceId = section?.getAttribute('data-block-instance');
        if (instanceId) {
          event.preventDefault();
          onSelectBlockRef.current?.(instanceId);
        }
      };
      doc.addEventListener('click', onDocClick);
      blockClickCleanup = () => doc?.removeEventListener('click', onDocClick);
    };

    const handleLoad = (): void => {
      syncFrame();
      setFrameLoadTick((tick) => tick + 1);
    };

    syncFrame();
    frame.addEventListener('load', handleLoad);
    return () => {
      frame.removeEventListener('load', handleLoad);
      syncStageStylesRef.current = null;
      clearBodyRaf();
      escapeCleanup();
      blockClickCleanup();
      stageStyleCleanup();
      styleSyncMap.clear();
      bodyObserver?.disconnect();
    };
  }, [ready, unpublished, src, previewMode]);

  // 设备宽度切换后在下一帧重新量测文档高度，避免从手机切回桌面时沿用过高的旧内联高度
  useEffect(() => {
    if (!ready || unpublished || previewMode) return;
    const frame = frameRef.current;
    if (frame === null) return;
    const measure = (): void => {
      let doc: Document | null;
      try {
        doc = frame.contentDocument;
      } catch {
        doc = null;
      }
      if (doc === null || doc.documentElement === null) return;
      const h = Math.max(
        680,
        doc.body ? doc.body.scrollHeight : 720,
        doc.documentElement.scrollHeight ?? 720,
      );
      setContentHeightState((prev) =>
        prev !== null && prev.key === heightKey && Math.abs(prev.height - h) < 2
          ? prev
          : { key: heightKey, height: h },
      );
    };
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      measure();
      return;
    }
    const rafId = window.requestAnimationFrame(measure);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [ready, unpublished, previewMode, heightKey]);

  // 独立挂载实景文本点击编辑桥：只读锁变更、目录延迟到达、回调显隐或板块草稿更新时即时同步，绝不在只读态残留编辑入口
  const hasOnPickText = onPickText !== undefined;
  useEffect(() => {
    let bridgeCleanup: () => void = () => undefined;
    const remount = (): void => {
      bridgeCleanup();
      bridgeCleanup = () => undefined;
      if (
        !ready ||
        unpublished ||
        previewMode ||
        readOnly === true ||
        pageBlocks === undefined ||
        manifests === undefined ||
        previewOptions === undefined ||
        !hasOnPickText
      ) {
        return;
      }
      const frame = frameRef.current;
      if (frame === null) return;
      bridgeCleanup = mountPreviewTextBridge(frame, {
        blocks: pageBlocks,
        manifests,
        locale: previewLocale,
        sourceLocale,
        options: previewOptions,
        labels,
        onPick: (target) => onPickTextRef.current?.(target),
      });
    };
    remountBridgeRef.current = remount;
    remountBridgeRef.current?.();
    return () => {
      remountBridgeRef.current = null;
      bridgeCleanup();
    };
  }, [
    ready,
    unpublished,
    previewMode,
    readOnly,
    hasOnPickText,
    src,
    frameLoadTick,
    pageBlocks,
    manifests,
    previewOptions,
    previewLocale,
    sourceLocale,
    labels,
  ]);

  // 轻量同步选中/显隐/转场属性并触发已注册的 CSSOM 样式同步，避免反复拆装 ResizeObserver 与 bridge
  useEffect(() => {
    if (!ready || unpublished || previewMode) return;
    const frame = frameRef.current;
    if (frame === null) return;
    let doc: Document | null;
    try {
      doc = frame.contentDocument;
    } catch {
      doc = null;
    }
    if (doc === null) return;
    syncStageSectionsInDocument(doc, {
      blocks: pageBlocks ?? [],
      selectedInstanceId: selectedInstanceId ?? null,
      ...(hiddenInstanceIds === undefined ? {} : { hiddenInstanceIds }),
      styleSyncers: sectionStyleSyncRef.current,
    });
    syncStageStylesRef.current?.();
  }, [ready, unpublished, previewMode, pageBlocks, selectedInstanceId, hiddenInstanceIds]);

  // 选中板块变化时滚动至对应区域
  useEffect(() => {
    if (props.previewMode || !props.selectedInstanceId || !ready) return;
    const frame = frameRef.current;
    if (frame === null) return;
    try {
      const doc = frame.contentDocument;
      if (doc === null) return;
      const targetId = props.selectedInstanceId;
      for (const el of doc.querySelectorAll<HTMLElement>('[data-block-instance]')) {
        if (el.getAttribute('data-block-instance') === targetId) {
          el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          break;
        }
      }
    } catch {
      // 忽略跨域或卸载期错误
    }
  }, [props.previewMode, props.selectedInstanceId, ready]);

  // 计算设备比例缩放（--preview-scale）
  const scaleMetrics = useMemo(() => {
    if (props.previewMode) {
      const spec = PREVIEW_MOCKUP_SPECS[props.device];
      if (slotSize.width <= 0 || slotSize.height <= 0) {
        return {
          scale: 1,
          baseW: spec.width,
          baseH: spec.height,
          boxW: spec.width,
          boxH: spec.height,
        };
      }
      const availW = Math.max(180, slotSize.width - 72);
      const availH = Math.max(180, slotSize.height - 56);
      const scale = Math.min(availW / spec.width, availH / spec.height, 1);
      return {
        scale,
        baseW: spec.width,
        baseH: spec.height,
        boxW: Math.round(spec.width * scale),
        boxH: Math.round(spec.height * scale),
      };
    }

    const baseW = EDIT_CANVAS_WIDTHS[props.device];
    if (slotSize.width <= 0) {
      return {
        scale: 1,
        baseW,
        baseH: contentHeightPx,
        boxW: baseW,
        boxH: contentHeightPx,
      };
    }
    // C-02：直接按舞台可用宽减去双侧 8px 呼吸留白（16px）等比缩放，避免 1440px 桌面画布被过度压缩
    const availW = Math.max(240, slotSize.width - 16);
    const scale = availW < baseW ? Math.max(0.28, availW / baseW) : 1;
    return {
      scale,
      baseW,
      baseH: contentHeightPx,
      boxW: Math.round(baseW * scale),
      boxH: Math.round(contentHeightPx * scale),
    };
  }, [props.previewMode, props.device, slotSize.width, slotSize.height, contentHeightPx]);

  const scaleBoxStyle: CSSProperties = props.previewMode
    ? {
        width: `${scaleMetrics.boxW}px`,
        height: `${scaleMetrics.boxH}px`,
      }
    : scaleMetrics.scale < 0.999
      ? {
          position: 'relative',
          overflow: 'visible',
          width: `${scaleMetrics.boxW}px`,
          height: `${scaleMetrics.boxH}px`,
        }
      : {
          width: `min(100%, ${scaleMetrics.baseW}px)`,
        };

  const mockupStyle = {
    '--preview-scale': scaleMetrics.scale.toFixed(4),
    ...(props.previewMode
      ? {
          width: `${scaleMetrics.baseW}px`,
          height: `${scaleMetrics.baseH}px`,
          transform: `scale(var(--preview-scale))`,
          transformOrigin: 'top left',
        }
      : scaleMetrics.scale < 0.999
        ? {
            position: 'absolute',
            top: 0,
            left: 0,
            width: `${scaleMetrics.baseW}px`,
            transform: `scale(var(--preview-scale))`,
            transformOrigin: 'top left',
          }
        : {}),
  } as unknown as CSSProperties;

  const quickJumpPages = useMemo(
    () => (props.pages ?? []).filter((p) => p.kind !== 'detail-preset' && !p.withdrawn),
    [props.pages],
  );
  const quickLinksFluid = useFluidTabIndicator({
    mode: 'stretchy-pill',
    activeKey: props.pageId,
    activeSelector: 'button[aria-current="page"]',
    layoutKey: `${props.previewMode ? '1' : '0'}:${quickJumpPages
      .slice(0, 5)
      .map((p) => p.id)
      .join(',')}:${lang}`,
  });
  const previewLocaleFluid = useFluidTabIndicator({
    mode: 'ink-drop',
    activeKey: props.previewLocale,
    layoutKey: `${props.previewMode ? '1' : '0'}:${props.locales.join(',')}:${lang}`,
  });

  const navigateWithHistory = (targetId: string): void => {
    if (targetId === props.pageId) return;
    setRouteHistory((prev) => [
      ...prev.slice(-6),
      { pageId: props.pageId, title: props.pageTitle },
    ]);
    if (onNavigatePage !== undefined) {
      onNavigatePage(targetId);
    } else {
      setWindowHash(pageEditorHash(targetId));
    }
  };

  const routeItems = [...routeHistory, { pageId: props.pageId, title: props.pageTitle }];
  const shownRouteItems = routeItems.length > 4 ? routeItems.slice(-4) : routeItems;
  const routeTrailRef = useRef<HTMLDivElement | null>(null);
  useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: routeTrailRef,
    disabled: !props.previewMode,
    layoutKey: `${props.pageId}:${shownRouteItems.length}:${props.previewLocale}:${lang}`,
  });

  return (
    <section
      aria-label={ct.canvasAria}
      className="editor-stage"
      data-preview-only={String(props.previewMode)}
      data-psb="builder-stage"
      id="editor-stage"
    >
      {/* 预览态专属顶部路由与快捷跳页条（原型 .preview-route-bar，不塞表单） */}
      <div className="preview-route-bar" data-psb="preview-route-bar" hidden={!props.previewMode}>
        <div className="preview-route-trail psb-scroll-fade-x" ref={routeTrailRef}>
          {routeItems.length > 4 ? (
            <>
              <span className="preview-route-ellipsis">…</span>
              <ChevronRightIcon size={12} />
            </>
          ) : null}
          {shownRouteItems.map((item, idx) => (
            <span className="psb-preview-route-step" key={`${item.pageId}-${idx}`}>
              {idx > 0 ? <ChevronRightIcon size={12} /> : null}
              <span className="preview-route-pill">{item.title}</span>
            </span>
          ))}
          <span className="psb-preview-route-url num">
            {displayDomainUrl(
              props.siteName,
              props.previewLocale,
              props.sourceLocale,
              effectivePreviewAddress,
            )}
          </span>
        </div>

        <div className="psb-preview-route-actions">
          {quickJumpPages.length > 1 ? (
            <div
              {...quickLinksFluid.railProps}
              className="psb-preview-quick-links"
              role="group"
              aria-label={ct.quickJumpAria}
            >
              {quickLinksFluid.indicator}
              {quickJumpPages.slice(0, 5).map((p) => (
                <button
                  aria-current={p.id === props.pageId ? 'page' : undefined}
                  className={`btn btn-sm${p.id === props.pageId ? ' is-active' : ''}`}
                  key={p.id}
                  onClick={() => navigateWithHistory(p.id)}
                  type="button"
                >
                  {p.title}
                </button>
              ))}
            </div>
          ) : null}
          {props.locales.length > 1 && props.onPreviewLocaleChange !== undefined ? (
            <div
              {...previewLocaleFluid.railProps}
              className="psb-preview-locale-group"
              role="group"
              aria-label={previewText.previewLocale}
            >
              {previewLocaleFluid.indicator}
              {props.locales.map((loc) => (
                <button
                  aria-pressed={props.previewLocale === loc}
                  className={`btn btn-sm${props.previewLocale === loc ? ' is-active' : ''}`}
                  key={loc}
                  onClick={() => props.onPreviewLocaleChange?.(loc)}
                  type="button"
                >
                  {loc}
                </button>
              ))}
            </div>
          ) : null}
          {routeHistory.length > 0 ? (
            <button
              className="btn btn-sm"
              onClick={() => {
                const prev = routeHistory.at(-1);
                if (!prev) return;
                setRouteHistory((items) => items.slice(0, -1));
                if (onNavigatePage !== undefined) {
                  onNavigatePage(prev.pageId);
                } else {
                  setWindowHash(pageEditorHash(prev.pageId));
                }
              }}
              type="button"
            >
              <ArrowLeftIcon size={14} />
              <span>{ct.back}</span>
            </button>
          ) : null}
          {props.onOpenPreviewWindow !== undefined && ready && !unpublished ? (
            <button
              className="btn btn-sm"
              data-testid="preview-open-window"
              onClick={() => props.onOpenPreviewWindow?.(src)}
              type="button"
            >
              {previewText.openWindow}
            </button>
          ) : null}
        </div>
      </div>

      {/* detail-preset 编辑态下快捷挑选预览作品 */}
      {!props.previewMode &&
      props.pageKind === 'detail-preset' &&
      props.works !== undefined &&
      props.works.length > 0 ? (
        <div className="detail-preview-bar" data-psb="detail-preview-bar">
          <span className="psb-detail-preview-label">{ct.detailWorkLabel}</span>
          <Select
            ariaLabel={ct.detailWorkAria}
            className="psb-detail-preview-select"
            dataPsb="detail-preview-select"
            onValueChange={setSelectedDetailWorkId}
            options={props.works.map((w) => ({ value: w.id, label: w.title }))}
            size="sm"
            value={effectiveDetailWorkId}
          />
        </div>
      ) : null}

      {/* 构建态轻量状态提示条（仅构建中或构建失败时显示） */}
      {props.building ? (
        <div
          className="psb-stage-inline-status"
          data-testid="builder-preview-building"
          role="status"
        >
          {previewText.building}
        </div>
      ) : props.buildFailed === true ? (
        <div
          className="psb-stage-inline-status is-error"
          data-testid="builder-preview-build-failed"
          role="alert"
        >
          <span>{previewText.buildFailed}</span>
          {props.onRefresh !== undefined ? (
            <button className="btn btn-sm" onClick={props.onRefresh} type="button">
              {previewText.refresh}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* 主舞台槽位：.stage-canvas / .device-stage-slot */}
      <div className="device-stage-slot stage-canvas" id="device-stage-slot" ref={slotRef}>
        <div className="device-scale-box" id="device-scale-box" style={scaleBoxStyle}>
          <div
            className="device-mockup"
            data-device={props.device}
            data-preview={String(props.previewMode)}
            data-psb="device-mockup"
            id="device-mockup"
            style={mockupStyle}
          >
            <div className="device-bezel">
              <div aria-hidden="true" className="device-top-chrome">
                <div className="device-desktop-bar">
                  <span className="dev-win-dots">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="dev-url-pill">
                    <span>
                      {displayDomainUrl(
                        props.siteName,
                        props.previewLocale,
                        props.sourceLocale,
                        effectivePreviewAddress,
                      )}
                    </span>
                  </span>
                  <span className="dev-bar-spacer" />
                </div>
                <div className="device-tablet-cam">
                  <i />
                </div>
                <div className="device-phone-island device-notch">
                  <i />
                </div>
              </div>

              <div
                className="site-canvas-shell device-screen"
                data-device={props.device}
                id="site-canvas-shell"
                style={{ maxWidth: 'none' }}
              >
                {props.preview === undefined && props.fallbackPreview !== undefined ? (
                  <div className="psb-stage-fallback-preview">{props.fallbackPreview}</div>
                ) : unpublished ? (
                  <div className="psb-stage-pending" data-testid="builder-preview-unpublished">
                    <p className="psb-stage-pending-title">{previewText.previewUnpublished}</p>
                    <p className="psb-stage-pending-desc">
                      {interpolate(previewText.previewUnpublishedHint, {
                        locale: props.previewLocale,
                      })}
                    </p>
                  </div>
                ) : ready ? (
                  <iframe
                    className="site-canvas-frame psb-preview-frame"
                    data-kind="preview"
                    data-psb="preview-frame"
                    id="site-canvas-frame"
                    ref={frameRef}
                    sandbox="allow-scripts allow-same-origin"
                    src={src}
                    style={props.previewMode ? undefined : { height: `${contentHeightPx}px` }}
                    title={ct.liveCanvasTitle}
                  />
                ) : (
                  <div className="psb-stage-pending" data-testid="builder-preview-pending">
                    <p className="psb-stage-pending-title">{previewText.pendingTitle}</p>
                    <p className="psb-stage-pending-desc">{previewText.pendingDescription}</p>
                    <div className="psb-stage-pending-actions">
                      {props.onRefresh !== undefined ? (
                        <button
                          className={props.dirty ? 'btn btn-sm' : 'btn btn-primary btn-sm'}
                          disabled={props.building === true}
                          onClick={props.onRefresh}
                          type="button"
                        >
                          {props.building ? previewText.building : labels.build}
                        </button>
                      ) : null}
                      <a className="btn btn-sm" href={routeToHash('preview')}>
                        {previewText.goBuild}
                      </a>
                    </div>
                  </div>
                )}
              </div>

              <div aria-hidden="true" className="device-bottom-chrome">
                <span className="device-home-bar" />
              </div>
              {props.previewMode && props.device === 'desktop' ? (
                <div aria-hidden="true" className="device-desktop-chin" />
              ) : null}
            </div>

            <div aria-hidden="true" className="device-desktop-stand">
              <div className="device-stand-neck" />
              <div className="device-stand-foot" />
            </div>
          </div>
        </div>
      </div>
      {props.stageFooter ?? null}
    </section>
  );
}

export const DevicePreviewCanvas = memo(DevicePreviewCanvasInner);
