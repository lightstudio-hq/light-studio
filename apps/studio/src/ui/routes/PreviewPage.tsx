/**
 * 预览与发布页面（1:1 对齐原型 `#view-preview`）：
 * - 顶层容器 `.publish-wrap`：`1120px` 以上左右分栏（预览舞台 + 348px 发布步骤轨），窄屏自动上下堆叠；
 * - 左侧 `.publish-preview-pane`：单行 44px `.sub-toolbar`（页面标题「预览与发布」+ 页面切换 +
 *   仅多语言站显示语言切换 + 构建预览 / 刷新 / 新标签页打开 + 桌面/平板/手机宽度 + 折叠右轨）+
 *   居中真站预览画布 `.publish-frame-stage > .site-canvas-shell > iframe.site-canvas-frame`；
 * - 右侧 `.publish-rail`：三步 `.pub-step-box`（发布前检查 / 构建预览与正式发布 / 检查、导出 ZIP 与 K=3 历史版本），
 *   移除冗余顶部状态条、叠层外框、单语言无用徽章与裸露 ULID 工程抬头，严格保持 `.lock` 只读保护与 SSR 安全。
 */
import '../features/publish/publish.css';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';

import { interpolate, messages, pickText, useUiLanguage, type Locale } from '../app/messages.js';
import type { BuildViewState } from '../data/build-events.js';
import type { StudioClient } from '../data/client.js';
import type { PageSummaryView, PreviewProbe } from '../data/types.js';
import { PublishPanel } from '../features/publish/PublishPanel.js';

type DeviceKind = 'desktop' | 'tablet' | 'mobile';

export interface PreviewPageProps {
  readonly locale: string;
  readonly probe: PreviewProbe;
  readonly build: BuildViewState;
  readonly onBuild: () => void;
  readonly onRefresh: () => void;
  /** 站点名（发布确认框里写清「发的是哪个站」）。 */
  readonly siteName: string;
  /** 发布面板走的数据入口（与页面同一条本机 HTTP；单测传 tests 树的 client fixture）。 */
  readonly client?: StudioClient;
  /** 最近编辑的页面（S11「本页待处理」范围；undefined = 没有页面语境）。 */
  readonly currentPage?: Readonly<{ readonly id: string; readonly title: string }>;
  /** 只读锁定状态（存在他人或会话 .lock 时禁写构建/发布/导出/回切）。 */
  readonly readOnly?: boolean;
  /** 项目页面清单（用于预览顶部页面切换下拉）。 */
  readonly pages?: readonly PageSummaryView[];
  /** 全站多语言页面地址映射（addresses[locale][pageId]）。 */
  readonly addresses?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** 当前项目本地目录路径（用于第 3 步输出路径回显）。 */
  readonly projectRoot?: string;
  /** 站点启用语言清单；> 1 时展示语言切换，<= 1 时隐藏无意义单语言徽章。 */
  readonly locales?: readonly string[];
  /** 切换预览语言时的可选外部回调。 */
  readonly onLocaleChange?: (locale: string) => void;
}

interface PreviewPageCopy {
  readonly stageHeading: string;
  readonly pageSelectLabel: string;
  readonly localeSelectLabel: string;
  readonly deviceGroupLabel: string;
  readonly deviceTablet: string;
  readonly toggleRailClose: string;
  readonly toggleRailOpen: string;
  readonly openPreview: string;
  readonly childSuffix: string;
  readonly iframeTitle: string;
  readonly readonlyBuildHint: string;
}

const PREVIEW_PAGE_COPY: Readonly<Record<Locale, PreviewPageCopy>> = {
  'zh-CN': {
    stageHeading: '预览与发布',
    pageSelectLabel: '选择预览页面',
    localeSelectLabel: '选择预览语言',
    deviceGroupLabel: '预览宽度',
    deviceTablet: '平板',
    toggleRailClose: '折叠发布步骤',
    toggleRailOpen: '展开发布步骤',
    openPreview: '打开本地预览',
    childSuffix: '（子页）',
    iframeTitle: '发布整站预览',
    readonlyBuildHint: '当前项目处于只读保护状态，暂不能重新构建预览。',
  },
  'zh-TW': {
    stageHeading: '預覽與發布',
    pageSelectLabel: '選擇預覽頁面',
    localeSelectLabel: '選擇預覽語言',
    deviceGroupLabel: '預覽寬度',
    deviceTablet: '平板',
    toggleRailClose: '摺疊發布步驟',
    toggleRailOpen: '展開發布步驟',
    openPreview: '開啟本地預覽',
    childSuffix: '（子頁）',
    iframeTitle: '發布整站預覽',
    readonlyBuildHint: '目前專案處於唯讀保護狀態，暫無法重新建置預覽。',
  },
  en: {
    stageHeading: 'Preview & Publish',
    pageSelectLabel: 'Preview page',
    localeSelectLabel: 'Preview language',
    deviceGroupLabel: 'Preview width',
    deviceTablet: 'Tablet',
    toggleRailClose: 'Collapse publish steps',
    toggleRailOpen: 'Expand publish steps',
    openPreview: 'Open local preview',
    childSuffix: ' (subpage)',
    iframeTitle: 'Full-site live preview',
    readonlyBuildHint: 'Read-only lock active: preview build is disabled.',
  },
  ja: {
    stageHeading: 'プレビューと公開',
    pageSelectLabel: 'プレビューページを選択',
    localeSelectLabel: 'プレビュー言語を選択',
    deviceGroupLabel: 'プレビュー幅',
    deviceTablet: 'タブレット',
    toggleRailClose: '公開手順パネルを折りたたむ',
    toggleRailOpen: '公開手順パネルを展開',
    openPreview: 'ローカルプレビューを開く',
    childSuffix: '（子ページ）',
    iframeTitle: 'サイト全体ライブプレビュー',
    readonlyBuildHint: '現在読み取り専用保護中のため、プレビューの再ビルドはできません。',
  },
};

function DeviceDesktopIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="15"
      stroke="currentColor"
      strokeWidth="1.4"
      viewBox="0 0 16 16"
      width="15"
    >
      <rect height="9" rx="1" width="13" x="1.5" y="2.5" />
      <path d="M5.5 13.5h5M8 11.5v2" />
    </svg>
  );
}

function DeviceTabletIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="15"
      stroke="currentColor"
      strokeWidth="1.4"
      viewBox="0 0 16 16"
      width="15"
    >
      <rect height="12" rx="1.2" width="10" x="3" y="2" />
      <circle cx="8" cy="11.8" fill="currentColor" r="0.6" />
    </svg>
  );
}

function DeviceMobileIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="15"
      stroke="currentColor"
      strokeWidth="1.4"
      viewBox="0 0 16 16"
      width="15"
    >
      <rect height="12" rx="1.2" width="7" x="4.5" y="2" />
      <path d="M7 12h2" />
    </svg>
  );
}

function BuildPlayIcon(): ReactElement {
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
      <path d="M4.5 3.2 12.8 8l-8.3 4.8V3.2Z" strokeLinejoin="round" />
    </svg>
  );
}

function RefreshIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="14"
      stroke="currentColor"
      strokeWidth="1.4"
      viewBox="0 0 16 16"
      width="14"
    >
      <path d="M13 4.8A5.5 5.5 0 1 0 13.4 9.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M13.5 2.5v2.8h-2.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function OpenPreviewIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="14"
      stroke="currentColor"
      strokeWidth="1.4"
      viewBox="0 0 16 16"
      width="14"
    >
      <path d="M6.5 3.5h-3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3" />
      <path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function FoldRailIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="15"
      stroke="currentColor"
      strokeWidth="1.4"
      viewBox="0 0 16 16"
      width="15"
    >
      <rect height="11" rx="1.6" width="12" x="2" y="2.5" />
      <path d="M10 2.5v11" />
    </svg>
  );
}

export function PreviewPage(props: PreviewPageProps): ReactElement {
  const lang = useUiLanguage();
  const copy = pickText(PREVIEW_PAGE_COPY, lang);
  const [device, setDevice] = useState<DeviceKind>('desktop');
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [fetchedLocales, setFetchedLocales] = useState<readonly string[] | null>(null);
  const [selectedLocale, setSelectedLocale] = useState<string | null>(null);
  const [altProbe, setAltProbe] = useState<PreviewProbe>({ state: 'unknown' });
  const [refreshTick, setRefreshTick] = useState(0);
  const [frameHeightState, setFrameHeightState] = useState<Readonly<{
    readonly src: string;
    readonly height: number;
  }> | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    if (props.locales !== undefined || props.client === undefined) {
      return;
    }
    let alive = true;
    void props.client.state().then((result) => {
      if (!alive || !result.ok) {
        return;
      }
      setFetchedLocales(result.value.project.site.locales);
    });
    return () => {
      alive = false;
    };
  }, [props.client, props.locales]);

  const addressLocales = useMemo(
    () => Object.keys(props.addresses ?? {}).filter((key) => key.trim().length > 0),
    [props.addresses],
  );

  const effectiveLocales = useMemo(() => {
    const raw =
      props.locales !== undefined
        ? props.locales
        : fetchedLocales !== null
          ? fetchedLocales
          : addressLocales.length > 0
            ? addressLocales
            : [props.locale];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const entry of raw) {
      const trimmed = entry.trim();
      if (trimmed.length > 0 && !seen.has(trimmed)) {
        seen.add(trimmed);
        list.push(trimmed);
      }
    }
    return list.length > 0 ? list : [props.locale];
  }, [addressLocales, fetchedLocales, props.locale, props.locales]);

  const activeLocale =
    selectedLocale !== null && effectiveLocales.includes(selectedLocale)
      ? selectedLocale
      : props.locale;

  const previewPages = useMemo(
    () => (props.pages ?? []).filter((page) => !page.withdrawn && page.kind !== 'detail-preset'),
    [props.pages],
  );
  const defaultPageId = useMemo(() => {
    if (props.currentPage !== undefined) {
      const matched = previewPages.find((page) => page.id === props.currentPage?.id);
      if (matched !== undefined) {
        return matched.id;
      }
    }
    const home = previewPages.find((page) => page.kind === 'home');
    return home?.id ?? previewPages[0]?.id ?? '';
  }, [previewPages, props.currentPage]);

  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);
  const effectivePageId =
    selectedPageId !== null && previewPages.some((page) => page.id === selectedPageId)
      ? selectedPageId
      : defaultPageId;

  const selectedPage = useMemo(
    () => previewPages.find((page) => page.id === effectivePageId),
    [effectivePageId, previewPages],
  );

  const rawAddress =
    selectedPage === undefined ? undefined : props.addresses?.[activeLocale]?.[selectedPage.id];
  const subAddress =
    selectedPage !== undefined &&
    selectedPage.kind !== 'home' &&
    typeof rawAddress === 'string' &&
    rawAddress.trim().length > 0 &&
    rawAddress.trim() !== 'index'
      ? rawAddress.trim()
      : undefined;

  const buildId = props.build.status === 'done' ? props.build.buildId : null;

  useEffect(() => {
    if (activeLocale === props.locale || props.client === undefined) {
      return;
    }
    let alive = true;
    void props.client.probePreview(activeLocale, subAddress).then((nextProbe) => {
      if (alive) {
        setAltProbe(nextProbe);
      }
    });
    return () => {
      alive = false;
    };
  }, [activeLocale, buildId, props.build.status, props.client, props.locale, subAddress]);

  const effectiveProbe = activeLocale === props.locale ? props.probe : altProbe;

  const src = useMemo(() => {
    const encodedLocale = encodeURIComponent(activeLocale);
    const subPath =
      subAddress !== undefined
        ? `${subAddress
            .split('/')
            .filter((seg) => seg.length > 0)
            .map(encodeURIComponent)
            .join('/')}/`
        : '';
    const base = `/api/preview/${encodedLocale}/${subPath}`;
    const query = new URLSearchParams();
    if (buildId !== null) {
      query.set('v', buildId);
    }
    if (refreshTick > 0) {
      query.set('r', String(refreshTick));
    }
    const qs = query.toString();
    return qs.length > 0 ? `${base}?${qs}` : base;
  }, [activeLocale, buildId, refreshTick, subAddress]);

  const frameHeight =
    frameHeightState !== null && frameHeightState.src === src ? frameHeightState.height : null;

  const syncFrameHeight = useCallback((): void => {
    const frame = frameRef.current;
    if (frame === null) {
      return;
    }
    try {
      const doc = frame.contentDocument;
      if (doc === null || doc.documentElement === null) {
        return;
      }
      const bodyH = doc.body?.scrollHeight ?? 0;
      const docH = doc.documentElement.scrollHeight ?? 0;
      const next = Math.max(680, bodyH, docH);
      setFrameHeightState((prev) =>
        prev !== null && prev.src === src && prev.height === next ? prev : { src, height: next },
      );
    } catch {
      // 跨域或卸载期忽略
    }
  }, [src]);

  useEffect(() => {
    if (effectiveProbe.state !== 'ready') {
      return;
    }
    const frame = frameRef.current;
    if (frame === null) {
      return;
    }
    let observer: ResizeObserver | null = null;
    const observeBody = (): void => {
      observer?.disconnect();
      observer = null;
      if (typeof ResizeObserver === 'undefined') {
        return;
      }
      try {
        const body = frame.contentDocument?.body;
        if (body !== null && body !== undefined) {
          observer = new ResizeObserver(syncFrameHeight);
          observer.observe(body);
        }
      } catch {
        // 跨域或卸载期忽略
      }
    };
    const handleLoad = (): void => {
      syncFrameHeight();
      observeBody();
    };
    observeBody();
    frame.addEventListener('load', handleLoad);
    return () => {
      frame.removeEventListener('load', handleLoad);
      observer?.disconnect();
    };
  }, [effectiveProbe.state, src, syncFrameHeight]);

  const running = props.build.status === 'running';
  const readOnly = props.readOnly === true;
  const showLocaleSelector = effectiveLocales.length > 1;
  const statusLine = statusText(effectiveProbe, props.build);
  const showActiveBanner = effectiveProbe.state === 'ready' && props.build.status !== 'idle';

  const handleRefresh = (): void => {
    setRefreshTick((n) => n + 1);
    if (activeLocale !== props.locale && props.client !== undefined) {
      void props.client.probePreview(activeLocale, subAddress).then(setAltProbe);
    }
    props.onRefresh();
  };

  return (
    <div
      className="publish-wrap"
      data-psb="preview-page"
      data-right-collapsed={railCollapsed ? 'true' : 'false'}
    >
      <section
        aria-label={messages.preview.heading}
        className="publish-preview-pane psb-preview-stage"
        data-device={device}
      >
        <div className="sub-toolbar" data-psb="preview-subbar">
          <div className="tb-cluster">
            <h1 className="pub-toolbar-title">{copy.stageHeading}</h1>
            {previewPages.length > 0 ? (
              <select
                aria-label={copy.pageSelectLabel}
                className="field-select pub-page-select"
                data-psb="preview-page-select"
                onChange={(event) => {
                  setSelectedPageId(event.target.value);
                }}
                value={effectivePageId}
              >
                {previewPages.map((page) => (
                  <option key={page.id} value={page.id}>
                    {page.title}
                    {page.parentId !== null ? copy.childSuffix : ''}
                  </option>
                ))}
              </select>
            ) : null}
            {showLocaleSelector ? (
              <select
                aria-label={copy.localeSelectLabel}
                className="field-select pub-locale-select"
                data-psb="preview-locale-select"
                onChange={(event) => {
                  const next = event.target.value;
                  setSelectedLocale(next);
                  setAltProbe({ state: 'unknown' });
                  props.onLocaleChange?.(next);
                }}
                value={activeLocale}
              >
                {effectiveLocales.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <div className="tb-cluster">
            <button
              className="btn btn-sm btn-primary btn-with-icon"
              data-psb="preview-build-btn"
              disabled={running || readOnly}
              onClick={props.onBuild}
              title={readOnly ? copy.readonlyBuildHint : undefined}
              type="button"
            >
              <BuildPlayIcon />
              <span>
                {props.build.status === 'running'
                  ? interpolate(messages.preview.buildRunning, {
                      phase: messages.preview.phaseLabels[props.build.phase],
                      done: props.build.done,
                      total: props.build.total,
                    })
                  : messages.preview.build}
              </span>
            </button>
            <button
              aria-label={messages.preview.refresh}
              className="icon-btn"
              data-psb="preview-refresh-btn"
              onClick={handleRefresh}
              title={messages.preview.refresh}
              type="button"
            >
              <RefreshIcon />
            </button>
            {effectiveProbe.state === 'ready' ? (
              <a
                aria-label={copy.openPreview}
                className="icon-btn"
                data-psb="preview-open-link"
                href={src}
                rel="noreferrer"
                target="_blank"
                title={copy.openPreview}
              >
                <OpenPreviewIcon />
              </a>
            ) : null}

            <div aria-label={copy.deviceGroupLabel} className="icon-group" role="group">
              <button
                aria-label={messages.preview.deviceDesktop}
                aria-pressed={device === 'desktop'}
                className="icon-btn"
                data-psb="preview-device-desktop"
                onClick={() => {
                  setDevice('desktop');
                }}
                title={messages.preview.deviceDesktop}
                type="button"
              >
                <DeviceDesktopIcon />
              </button>
              <button
                aria-label={copy.deviceTablet}
                aria-pressed={device === 'tablet'}
                className="icon-btn"
                data-psb="preview-device-tablet"
                onClick={() => {
                  setDevice('tablet');
                }}
                title={copy.deviceTablet}
                type="button"
              >
                <DeviceTabletIcon />
              </button>
              <button
                aria-label={messages.preview.deviceMobile}
                aria-pressed={device === 'mobile'}
                className="icon-btn"
                data-psb="preview-device-mobile"
                onClick={() => {
                  setDevice('mobile');
                }}
                title={messages.preview.deviceMobile}
                type="button"
              >
                <DeviceMobileIcon />
              </button>
            </div>

            {props.client === undefined ? null : (
              <button
                aria-controls="publish-rail"
                aria-expanded={!railCollapsed}
                aria-label={railCollapsed ? copy.toggleRailOpen : copy.toggleRailClose}
                aria-pressed={railCollapsed}
                className="pane-fold-btn"
                data-psb="preview-toggle-rail"
                onClick={() => {
                  setRailCollapsed((prev) => !prev);
                }}
                title={railCollapsed ? copy.toggleRailOpen : copy.toggleRailClose}
                type="button"
              >
                <FoldRailIcon />
              </button>
            )}
          </div>
        </div>

        {showActiveBanner ? (
          <div
            className="pub-stage-banner psb-preview-status"
            data-tone={
              props.build.status === 'failed'
                ? 'danger'
                : props.build.status === 'done'
                  ? 'done'
                  : 'running'
            }
            role={props.build.status === 'failed' ? 'alert' : 'status'}
          >
            <span aria-hidden="true" className="pub-stage-dot" />
            <span>{statusLine}</span>
          </div>
        ) : effectiveProbe.state === 'ready' ? (
          <span className="psb-preview-status psb-sr-only" role="status">
            {statusLine}
          </span>
        ) : null}

        <div className="publish-frame-stage" id="publish-frame-stage">
          {effectiveProbe.state === 'ready' ? (
            <div className="site-canvas-shell" data-device={device} id="pub-canvas-shell">
              <iframe
                className="site-canvas-frame psb-preview-frame"
                data-kind="preview"
                data-psb="preview-frame"
                id="pub-canvas-frame"
                onLoad={syncFrameHeight}
                ref={frameRef}
                src={src}
                style={frameHeight === null ? undefined : { height: `${String(frameHeight)}px` }}
                title={copy.iframeTitle}
              />
            </div>
          ) : (
            <div className="pub-preview-empty">
              <div aria-hidden="true" className="pub-preview-empty-icon">
                <DeviceDesktopIcon />
              </div>
              <p className="pub-preview-empty-title">{messages.preview.pendingTitle}</p>
              <p className="pub-preview-empty-desc">{messages.preview.pendingDescription}</p>
              <p className="psb-preview-status pub-preview-empty-status" role="status">
                {statusLine}
              </p>
            </div>
          )}
        </div>
      </section>

      {props.client !== undefined ? (
        <aside
          aria-hidden={railCollapsed}
          aria-label={messages.publish.heading}
          className="publish-rail psb-preview-publish"
          id="publish-rail"
        >
          <PublishPanel
            build={props.build}
            buildId={buildId}
            client={props.client}
            locale={activeLocale}
            onBuild={props.onBuild}
            previewReady={effectiveProbe.state === 'ready'}
            previewUrl={src}
            siteName={props.siteName}
            {...(props.readOnly === undefined ? {} : { readOnly: props.readOnly })}
            {...(props.projectRoot === undefined ? {} : { projectRoot: props.projectRoot })}
            {...(props.currentPage === undefined ? {} : { pageScope: props.currentPage })}
          />
        </aside>
      ) : null}
    </div>
  );
}

function statusText(probe: PreviewProbe, build: BuildViewState): string {
  if (build.status === 'running') {
    return interpolate(messages.preview.buildRunning, {
      phase: messages.preview.phaseLabels[build.phase],
      done: build.done,
      total: build.total,
    });
  }
  if (build.status === 'failed') {
    return interpolate(messages.preview.buildFailedDetail, { kind: build.errorKind });
  }
  const base = probeText(probe);
  if (build.status === 'done' && probe.state === 'ready') {
    return `${base} ${messages.preview.buildReady}`;
  }
  return base;
}

function probeText(probe: PreviewProbe): string {
  switch (probe.state) {
    case 'ready':
      return messages.preview.statusReady;
    case 'missing':
      return messages.preview.statusMissing;
    case 'unreachable':
      return messages.preview.statusUnreachable;
    case 'unknown':
      return messages.preview.statusUnknown;
  }
}
