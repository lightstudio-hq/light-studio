/**
 * 设置页的「版式」卡（Wave 5 S4 + Wave 9 S2 + B1 S4-C）：
 * 2×2 静态版式示意、当前标记、四块变更预览、复制内置模板。
 *
 * 两层结构与 PublishPanel 同款：容器持 client 副作用（挂载拉清单、打开预览时
 * 读页面模块、选择后提交、复制后重载），`TemplateSwapCardView` 纯展示。
 *
 * 换版必须先看变更预览：兼容性 / 内容保留 / 版式差异 / 影响面。服务端仍是唯一
 * 判定方；界面只能预检契约版本与模块接受度（GET /api/templates 不带 layouts），
 * 缺版式由确认时的服务端诊断兜住（见 `template-swap-model.ts` 与工作树手记）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';

import { Badge, CheckIcon, ConfirmDialog, Select, SurfaceCard } from '@psb/ui-kit';
import { pickLocalizedText } from '@psb/i18n';

import {
  formatLocaleList,
  interpolate,
  messages,
  uiLanguage,
  useUiLanguage,
  type Locale,
} from '../../app/messages.js';
import { markPreviewStale } from '../../app/preview-staleness.js';
import type { StudioClient } from '../../data/client.js';
import { useRuntimeContext } from '../../data/runtime-context.js';
import type { AppDiagnostic, PageSummaryView, TemplateSummaryView } from '../../data/types.js';
import { CHECKING_SWAP, analyzeSwap, describeSwapDiagnostics } from './template-swap-model.js';
import type { PageUsage, SwapCheck, SwapDiagnosticDetail } from './template-swap-model.js';

const EMPTY_PAGES: readonly PageSummaryView[] = [];

export interface TemplateSwapCardProps {
  readonly client: StudioClient;
  /** 当前站点语言（挑 `name` 里那条显示；缺键回退第一条）。 */
  readonly lang: string;
  /** 预检用：页面 kind 与标题；缺省时只做契约版本预检。 */
  readonly pages?: readonly PageSummaryView[];
  /** 成功后的「重建预览」入口；没有宿主回调时只显示提示。 */
  readonly onRebuildPreview?: () => void;
}

export function TemplateSwapCard(props: TemplateSwapCardProps): ReactElement {
  const uiLang = useUiLanguage();
  const { runtimeMode } = useRuntimeContext();
  const client = props.client;
  const pages = props.pages ?? EMPTY_PAGES;
  const [presets, setPresets] = useState<readonly TemplateSummaryView[] | null>(null);
  const [current, setCurrent] = useState<string>('');
  const [selected, setSelected] = useState<string>('');
  const [loadFailed, setLoadFailed] = useState<string | null>(null);
  const [swap, setSwap] = useState<SwapState>({ status: 'idle' });
  const [previewOpen, setPreviewOpen] = useState(false);
  const [check, setCheck] = useState<SwapCheck>(CHECKING_SWAP);
  const [usage, setUsage] = useState<readonly PageUsage[]>([]);
  const [rebuildRequested, setRebuildRequested] = useState(false);
  const [copyFrom, setCopyFrom] = useState<string>('');
  const [copyTo, setCopyTo] = useState<string>('');
  const [copy, setCopy] = useState<CopyState>({ status: 'idle' });
  const aliveRef = useRef(true);
  const reloadSeqRef = useRef(0);
  const previewSeqRef = useRef(0);
  const swappingRef = useRef(false);
  const copyingRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const reload = useCallback((): void => {
    const seq = ++reloadSeqRef.current;
    void client
      .templates()
      .then((result) => {
        if (!aliveRef.current || reloadSeqRef.current !== seq) return;
        if (!result.ok) {
          setLoadFailed(result.errorKind);
          return;
        }
        setPresets(result.value.presets);
        setCurrent(result.value.current);
        setSelected(result.value.current);
        setLoadFailed(null);
        const builtins = result.value.presets.filter((preset) => preset.source === 'builtin');
        setCopyFrom((previous) =>
          builtins.some((preset) => preset.templateId === previous)
            ? previous
            : (builtins[0]?.templateId ?? ''),
        );
      })
      .catch(() => {
        if (!aliveRef.current || reloadSeqRef.current !== seq) return;
        setLoadFailed('internal');
      });
  }, [client]);

  useEffect(() => {
    reload();
  }, [reload]);

  const openPreview = useCallback((): void => {
    if (presets === null) {
      return;
    }
    const next = presets.find((preset) => preset.templateId === selected);
    const previous = presets.find((preset) => preset.templateId === current);
    if (next === undefined) {
      return;
    }
    const seq = ++previewSeqRef.current;
    setSwap({ status: 'idle' });
    setRebuildRequested(false);
    setPreviewOpen(true);
    setCheck(CHECKING_SWAP);

    if (pages.length === 0) {
      setUsage([]);
      setCheck(analyzeSwap({ current: previous, next, usage: [] }));
      return;
    }

    void Promise.all(
      pages.map(async (page) => ({
        page,
        result: await client.getPageContent(page.id).catch(() => ({ ok: false as const })),
      })),
    ).then((entries) => {
      if (!aliveRef.current || previewSeqRef.current !== seq) return;
      const collected: PageUsage[] = [];
      const unreadPageIds: string[] = [];
      for (const entry of entries) {
        if (!entry.result.ok) {
          unreadPageIds.push(entry.page.id);
          continue;
        }
        collected.push({
          pageId: entry.page.id,
          title: entry.page.title,
          kind: entry.page.kind,
          moduleTypes: readModuleTypes(entry.result.value.frontmatter),
        });
      }
      setUsage(collected);
      setCheck(
        analyzeSwap({
          current: previous,
          next,
          usage: collected,
          unreadPageIds,
        }),
      );
    });
  }, [client, current, pages, presets, selected]);

  const closePreview = useCallback((): void => {
    if (swappingRef.current) {
      return;
    }
    previewSeqRef.current += 1;
    setPreviewOpen(false);
  }, []);

  const submit = useCallback((): void => {
    if (swappingRef.current || selected === '' || selected === current || check.blocked) {
      return;
    }
    swappingRef.current = true;
    setSwap({ status: 'swapping' });
    void client
      .swapTemplate(selected)
      .then((result) => {
        if (!aliveRef.current) return;
        if (!result.ok) {
          setSwap(failureState(result));
          return;
        }
        setSwap({ status: 'done' });
        setCurrent(result.value.preset);
        setSelected(result.value.preset);
        setPreviewOpen(false);
        markPreviewStale();
      })
      .catch(() => {
        if (!aliveRef.current) return;
        setSwap({ status: 'failed', errorKind: 'internal', diagnostics: [] });
      })
      .finally(() => {
        swappingRef.current = false;
      });
  }, [check.blocked, client, current, selected]);

  const submitCopy = useCallback((): void => {
    if (copyingRef.current || copyFrom === '' || copyTo === '') {
      return;
    }
    copyingRef.current = true;
    setCopy({ status: 'copying' });
    void client
      .duplicateTemplate({ from: copyFrom, to: copyTo })
      .then((result) => {
        if (!aliveRef.current) return;
        if (!result.ok) {
          setCopy(failureState(result));
          return;
        }
        setCopy({ status: 'done', templateId: result.value.templateId });
        reload();
      })
      .catch(() => {
        if (!aliveRef.current) return;
        setCopy({ status: 'failed', errorKind: 'internal', diagnostics: [] });
      })
      .finally(() => {
        copyingRef.current = false;
      });
  }, [client, copyFrom, copyTo, reload]);

  // 桌面壳才有的能力：浏览器 / Playwright / server 模式不渲染。
  const canReveal =
    runtimeMode !== 'server' && typeof window !== 'undefined' && window.psbDesktop !== undefined;
  const reveal = useCallback((templateId: string): void => {
    void window.psbDesktop?.revealInFolder(`templates/${templateId}`).catch(() => undefined);
  }, []);

  const selectedPreset = presets?.find((preset) => preset.templateId === selected);
  const currentPreset = presets?.find((preset) => preset.templateId === current);
  const failure = swap.status === 'failed' ? swap : null;

  return (
    <TemplateSwapCardView
      presets={presets}
      current={current}
      selected={selected}
      lang={props.lang}
      uiLang={uiLang}
      loadFailed={loadFailed}
      swap={swap}
      previewOpen={previewOpen}
      check={check}
      usage={usage}
      pages={pages}
      selectedPreset={selectedPreset}
      currentPreset={currentPreset}
      rebuildRequested={rebuildRequested}
      copyFrom={copyFrom}
      copyTo={copyTo}
      copy={copy}
      canReveal={canReveal}
      onSelect={setSelected}
      onOpenPreview={openPreview}
      onClosePreview={closePreview}
      onSubmit={submit}
      onRebuildPreview={
        props.onRebuildPreview === undefined
          ? undefined
          : () => {
              props.onRebuildPreview?.();
              setRebuildRequested(true);
            }
      }
      onCopyFromChange={(templateId) => {
        setCopyFrom(templateId);
        setCopy({ status: 'idle' });
        setCopyTo((previous) => (previous.length === 0 ? `${templateId}-copy` : previous));
      }}
      onCopyToChange={(value) => {
        setCopyTo(value);
        setCopy({ status: 'idle' });
      }}
      onCopy={submitCopy}
      onReveal={reveal}
      failure={failure}
    />
  );
}

/** 一次换版的提交状态；失败带信封的分流信息（reason + 诊断原样）。 */
export type SwapState =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'swapping' }>
  | Readonly<{ status: 'done' }>
  | Readonly<{
      status: 'failed';
      readonly errorKind: string;
      readonly reason?: string;
      readonly diagnostics: readonly AppDiagnostic[];
    }>;

export type SwapFailureState = Extract<SwapState, { status: 'failed' }>;

/** 一次复制的提交状态；失败形状与换版同款。 */
export type CopyState =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'copying' }>
  | Readonly<{ status: 'done'; readonly templateId: string }>
  | Readonly<{
      status: 'failed';
      readonly errorKind: string;
      readonly reason?: string;
      readonly diagnostics: readonly AppDiagnostic[];
    }>;

function failureState(result: {
  readonly errorKind: string;
  readonly precondition?: Readonly<{ reason: string }>;
  readonly diagnostics?: readonly AppDiagnostic[];
}): SwapFailureState {
  return {
    status: 'failed',
    errorKind: result.errorKind,
    ...(result.precondition === undefined ? {} : { reason: result.precondition.reason }),
    diagnostics: result.diagnostics ?? [],
  };
}

/** 页面 frontmatter 里的模块类型（原始映射，不在这里解析模块字段）。 */
function readModuleTypes(frontmatter: Readonly<Record<string, unknown>>): string[] {
  const modules = frontmatter['modules'];
  if (!Array.isArray(modules)) {
    return [];
  }
  return modules.flatMap((module) => {
    if (typeof module !== 'object' || module === null) {
      return [];
    }
    const type = (module as { readonly type?: unknown }).type;
    return typeof type === 'string' ? [type] : [];
  });
}

export interface TemplateSwapCardViewProps {
  readonly presets: readonly TemplateSummaryView[] | null;
  readonly current: string;
  readonly selected: string;
  readonly lang: string;
  readonly uiLang?: Locale;
  readonly loadFailed: string | null;
  readonly swap: SwapState;
  readonly previewOpen: boolean;
  readonly check: SwapCheck;
  readonly usage: readonly PageUsage[];
  readonly pages: readonly PageSummaryView[];
  readonly selectedPreset: TemplateSummaryView | undefined;
  readonly currentPreset: TemplateSummaryView | undefined;
  readonly rebuildRequested: boolean;
  readonly copyFrom: string;
  readonly copyTo: string;
  readonly copy: CopyState;
  readonly canReveal: boolean;
  readonly failure: SwapFailureState | null;
  readonly onSelect: (templateId: string) => void;
  readonly onOpenPreview: () => void;
  readonly onClosePreview: () => void;
  readonly onSubmit: () => void;
  readonly onRebuildPreview: (() => void) | undefined;
  readonly onCopyFromChange: (templateId: string) => void;
  readonly onCopyToChange: (value: string) => void;
  readonly onCopy: () => void;
  readonly onReveal: (templateId: string) => void;
}

export function TemplateSwapCardView(props: TemplateSwapCardViewProps): ReactElement {
  const uiLang = props.uiLang ?? uiLanguage();
  const text = messages.templates;
  if (props.presets === null) {
    return (
      <SurfaceCard title={text.heading} description={text.intro}>
        <p className="psb-hint">
          {props.loadFailed === null
            ? text.loading
            : interpolate(text.loadFailed, { kind: props.loadFailed })}
        </p>
      </SurfaceCard>
    );
  }

  const swapping = props.swap.status === 'swapping';
  const builtins = props.presets.filter((preset) => preset.source === 'builtin');
  const projectIds = new Set(
    props.presets
      .filter((preset) => preset.source === 'project')
      .map((preset) => preset.templateId),
  );
  const shadowsBuiltin = props.presets.some(
    (preset) => preset.templateId === props.copyTo && preset.source === 'builtin',
  );
  const copyShapeInvalid = props.copyTo !== '' && !/^[a-z0-9-]+$/u.test(props.copyTo);
  const copyIdError =
    props.copyTo === ''
      ? null
      : copyShapeInvalid
        ? text.copyIdShape
        : projectIds.has(props.copyTo)
          ? text.copyIdDuplicate
          : null;
  const currentName =
    props.currentPreset === undefined
      ? props.current
      : templateName(props.currentPreset, props.lang);
  const confirmBlocked =
    props.check.status !== 'ready' || props.check.blocked || props.selectedPreset === undefined;

  return (
    <SurfaceCard title={text.heading} description={text.intro}>
      <div
        className="psb-template-grid"
        data-psb="template-grid"
        data-testid="template-grid"
        role="radiogroup"
        aria-label={text.heading}
      >
        {props.presets.map((preset) => {
          const isCurrent = preset.templateId === props.current;
          const selected = preset.templateId === props.selected;
          return (
            <div
              key={preset.templateId}
              className="psb-template-card"
              data-psb="template-card"
              data-current={isCurrent ? 'true' : undefined}
              data-selected={selected ? 'true' : undefined}
              data-testid={`template-card-${preset.templateId}`}
            >
              <label className="psb-template-card-hit">
                <input
                  aria-label={`${templateName(preset, props.lang)} · ${preset.templateId}`}
                  checked={selected}
                  className="psb-visually-hidden"
                  name="template-preset"
                  onChange={() => {
                    props.onSelect(preset.templateId);
                  }}
                  type="radio"
                  value={preset.templateId}
                />
                <span className="psb-template-card-preview">
                  <TemplateSchematic templateId={preset.templateId} page="home" />
                  <span className="psb-template-card-schematic-label">{text.schematicLabel}</span>
                </span>
                <span className="psb-template-card-meta">
                  <span className="psb-template-card-name">{templateName(preset, props.lang)}</span>
                  <span className="psb-template-card-detail">
                    {preset.templateId} · v{String(preset.contractVersion)} ·{' '}
                    {preset.source === 'builtin' ? text.sourceBuiltin : text.sourceProject}
                  </span>
                  {isCurrent ? (
                    <span className="psb-template-card-badges">
                      <Badge tone="gold">
                        {interpolate(text.currentBadge, {
                          version: preset.contractVersion,
                        })}
                      </Badge>
                    </span>
                  ) : null}
                </span>
              </label>
              {props.canReveal && preset.source === 'project' ? (
                <button
                  className="psb-button psb-button--ghost psb-template-card-action"
                  data-testid={`template-reveal-${preset.templateId}`}
                  onClick={() => {
                    props.onReveal(preset.templateId);
                  }}
                  type="button"
                >
                  {text.revealFolder}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* 当前模板能力提示（S10，来自 /api/templates 的 slots 投影）：该模板
      接受哪些内容模块；模块类型的中文标签复用模块表，未知类型原样显示。 */}
      {props.currentPreset === undefined ? null : (
        <p className="psb-hint" data-testid="template-capability">
          {interpolate(text.capability, {
            modules: capabilityText(props.currentPreset, uiLang),
          })}
        </p>
      )}

      <div className="psb-template-actions">
        <button
          className="psb-button psb-button--primary"
          data-testid="template-preview-button"
          disabled={props.selected === props.current}
          onClick={props.onOpenPreview}
          type="button"
        >
          {text.previewSwap}
        </button>
        <span className="psb-hint">{text.previewHint}</span>
      </div>

      {props.swap.status === 'done' ? (
        <div className="psb-template-result" data-testid="template-swap-done" role="status">
          <p className="psb-template-result-title">
            {interpolate(text.swapDone, { name: currentName })}
          </p>
          <p className="psb-hint">{text.rebuildHint}</p>
          {props.onRebuildPreview === undefined ? null : (
            <div className="psb-template-result-actions">
              <button
                className="psb-button"
                data-testid="template-rebuild"
                disabled={props.rebuildRequested}
                onClick={props.onRebuildPreview}
                type="button"
              >
                {props.rebuildRequested ? text.rebuildStarted : text.rebuild}
              </button>
            </div>
          )}
        </div>
      ) : null}

      {!props.previewOpen && props.failure !== null ? (
        <div className="psb-template-failure" data-testid="template-swap-failure" role="alert">
          <p>{swapFailureText(props.failure.errorKind, props.failure.reason)}</p>
          <DiagnosticList
            diagnostics={props.failure.diagnostics}
            pages={props.pages}
            usage={props.usage}
            testId="template-swap-diagnostics"
            uiLang={uiLang}
          />
        </div>
      ) : null}

      <div className="psb-template-copy" data-testid="template-copy">
        <h3>{text.copyHeading}</h3>
        <p className="psb-hint">{text.copyIntro}</p>
        <div className="psb-template-copy-grid">
          <label htmlFor="template-copy-from">{text.copyFrom}</label>
          <Select
            ariaLabel={text.copyFrom}
            dataPsb="template-copy-from"
            id="template-copy-from"
            onValueChange={(nextFrom) => {
              props.onCopyFromChange(nextFrom);
            }}
            options={builtins.map((preset) => ({
              value: preset.templateId,
              label: `${templateName(preset, props.lang)} · ${preset.templateId}`,
            }))}
            value={props.copyFrom}
          />
          <label htmlFor="template-copy-to">{text.copyTo}</label>
          <input
            aria-describedby="template-copy-hint"
            aria-invalid={copyIdError === null ? undefined : 'true'}
            className="psb-input"
            id="template-copy-to"
            onChange={(event) => {
              props.onCopyToChange(event.target.value);
            }}
            placeholder={props.copyFrom === '' ? '' : `${props.copyFrom}-copy`}
            value={props.copyTo}
          />
        </div>
        <p className="psb-hint" id="template-copy-hint">
          {text.copyToHint}
        </p>
        {copyIdError === null ? null : (
          <p className="psb-field-error" data-testid="template-copy-id-error" role="alert">
            {copyIdError}
          </p>
        )}
        {shadowsBuiltin ? (
          <p className="psb-hint" data-testid="template-copy-shadow">
            {text.copyShadowHint}
          </p>
        ) : null}
        {props.copy.status === 'failed' ? (
          <div className="psb-template-failure" data-testid="template-copy-failure" role="alert">
            <p>{copyFailureText(props.copy.errorKind, props.copy.reason)}</p>
            <DiagnosticList
              diagnostics={props.copy.diagnostics}
              pages={props.pages}
              usage={props.usage}
              testId="template-copy-diagnostics"
              uiLang={uiLang}
            />
          </div>
        ) : null}
        {props.copy.status === 'done' ? (
          <p className="psb-inline-ok" data-testid="template-copy-done" role="status">
            {interpolate(text.copyDone, { id: props.copy.templateId })}
          </p>
        ) : null}
        <button
          className="psb-button"
          data-testid="template-copy-button"
          disabled={
            props.copy.status === 'copying' ||
            props.copyFrom === '' ||
            props.copyTo === '' ||
            copyIdError !== null
          }
          onClick={props.onCopy}
          type="button"
        >
          {props.copy.status === 'copying' ? text.copying : text.copy}
        </button>
      </div>

      <ConfirmDialog
        cancelLabel={text.cancelPreview}
        confirmDisabled={confirmBlocked}
        confirmLabel={text.confirmSwap}
        message={
          props.selectedPreset === undefined
            ? text.previewTitle
            : interpolate(text.previewMessage, {
                from: currentName,
                to: templateName(props.selectedPreset, props.lang),
              })
        }
        onCancel={props.onClosePreview}
        onConfirm={props.onSubmit}
        open={props.previewOpen && props.selectedPreset !== undefined}
        pending={swapping}
        pendingLabel={text.swapping}
        title={text.previewTitle}
        wide
      >
        {props.selectedPreset === undefined ? null : (
          <SwapPreviewContent
            check={props.check}
            failure={props.failure}
            from={props.currentPreset}
            lang={props.lang}
            pages={props.pages}
            to={props.selectedPreset}
            uiLang={uiLang}
            usage={props.usage}
          />
        )}
      </ConfirmDialog>
    </SurfaceCard>
  );
}

export interface SwapPreviewContentProps {
  readonly from: TemplateSummaryView | undefined;
  readonly to: TemplateSummaryView;
  readonly check: SwapCheck;
  readonly usage: readonly PageUsage[];
  readonly pages: readonly PageSummaryView[];
  readonly failure: SwapFailureState | null;
  readonly lang: string;
  readonly uiLang?: Locale;
}

/** 四块变更预览（纯展示，单测直接 SSR；确认框本身归 ConfirmDialog）。 */
export function SwapPreviewContent(props: SwapPreviewContentProps): ReactElement {
  const uiLang = props.uiLang ?? uiLanguage();
  const text = messages.templates;
  const toName = templateName(props.to, props.lang);
  const fromName =
    props.from === undefined ? text.currentMark : templateName(props.from, props.lang);
  const missingCount = props.usage.reduce(
    (total, page) =>
      total +
      page.moduleTypes.filter((moduleType) => props.check.missingModuleTypes.includes(moduleType))
        .length,
    0,
  );
  const affectedTitles = props.check.affectedPages.map((page) => page.title);

  return (
    <div className="psb-swap-preview" data-psb="swap-preview">
      <section className="psb-swap-block" data-testid="swap-block-compatibility">
        <h3>{text.compatibilityHeading}</h3>
        {props.check.status === 'checking' ? (
          <p className="psb-hint">{text.compatibilityChecking}</p>
        ) : null}
        {props.check.versionMismatch && props.from !== undefined ? (
          <p className="psb-inline-error">
            {interpolate(text.compatibilityVersionMismatch, {
              from: props.from.contractVersion,
              to: props.to.contractVersion,
            })}
          </p>
        ) : null}
        {props.check.status === 'ready' && props.check.missingModuleTypes.length > 0 ? (
          <div className="psb-inline-error">
            <p>{text.compatibilityBlocked}</p>
            <ul className="psb-issue-list">
              {props.check.missingModuleTypes.map((moduleType) => (
                <li key={moduleType}>
                  <code>{moduleType}</code>
                </li>
              ))}
            </ul>
            {affectedTitles.length === 0 ? null : (
              <p>
                {interpolate(text.affectedPages, {
                  pages: formatLocaleList(affectedTitles, uiLang),
                })}
              </p>
            )}
          </div>
        ) : null}
        {props.check.status === 'ready' && !props.check.blocked && !props.check.versionMismatch ? (
          <p className="psb-inline-ok">
            {interpolate(text.compatibilityOk, { version: props.to.contractVersion })}
          </p>
        ) : null}
        {props.check.unreadPageIds.length === 0 ? null : (
          <p className="psb-inline-warn">
            {interpolate(text.compatibilityUnread, {
              count: props.check.unreadPageIds.length,
            })}
          </p>
        )}
        <p className="psb-hint">{text.compatibilityLayoutsGap}</p>
        {props.failure === null ? null : (
          <div className="psb-template-failure" data-testid="template-swap-failure" role="alert">
            <p>{swapFailureText(props.failure.errorKind, props.failure.reason)}</p>
            <DiagnosticList
              diagnostics={props.failure.diagnostics}
              pages={props.pages}
              usage={props.usage}
              testId="template-swap-diagnostics"
              uiLang={uiLang}
            />
          </div>
        )}
      </section>

      <section className="psb-swap-block" data-testid="swap-block-retention">
        <h3>{text.retentionHeading}</h3>
        <p className="psb-hint">{text.retentionIntro}</p>
        <ul className="psb-swap-retention">
          {text.retentionItems.map((item) => (
            <li key={item}>
              <CheckIcon className="psb-swap-retention-icon" size={14} />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="psb-swap-block psb-swap-block--wide" data-testid="swap-block-schematic">
        <h3>{text.schematicHeading}</h3>
        <div className="psb-swap-schematics">
          <figure className="psb-swap-schematic" data-testid="swap-schematic-before">
            <figcaption>
              {text.schematicBefore} · {fromName}
            </figcaption>
            <span className="psb-schematic-pair">
              <span className="psb-schematic-cell">
                <TemplateSchematic templateId={props.from?.templateId ?? ''} page="home" />
                <span>{text.schematicHome}</span>
              </span>
              <span className="psb-schematic-cell">
                <TemplateSchematic templateId={props.from?.templateId ?? ''} page="detail" />
                <span>{text.schematicContent}</span>
              </span>
            </span>
          </figure>
          <figure className="psb-swap-schematic" data-testid="swap-schematic-after">
            <figcaption>
              {text.schematicAfter} · {toName}
            </figcaption>
            <span className="psb-schematic-pair">
              <span className="psb-schematic-cell">
                <TemplateSchematic templateId={props.to.templateId} page="home" />
                <span>{text.schematicHome}</span>
              </span>
              <span className="psb-schematic-cell">
                <TemplateSchematic templateId={props.to.templateId} page="detail" />
                <span>{text.schematicContent}</span>
              </span>
            </span>
          </figure>
        </div>
        <p className="psb-hint">{text.schematicNote}</p>
      </section>

      <section className="psb-swap-block psb-swap-block--wide" data-testid="swap-block-impact">
        <h3>{text.impactHeading}</h3>
        {props.check.status === 'checking' ? (
          <p className="psb-hint">{text.impactChecking}</p>
        ) : missingCount > 0 ? (
          <>
            <p className="psb-inline-warn">
              {interpolate(text.impactBlocked, { count: missingCount })}
            </p>
            {affectedTitles.length === 0 ? null : (
              <p className="psb-hint">
                {interpolate(text.affectedPages, {
                  pages: formatLocaleList(affectedTitles, uiLang),
                })}
              </p>
            )}
          </>
        ) : (
          <p className="psb-inline-ok">{text.impactOk}</p>
        )}
      </section>
    </div>
  );
}

/**
 * 静态版式示意（不是实际截图）：用块面表达结构差异。
 * 变体只按模板 id 的已知关键字/哈希挑选，同一模板始终同一张。
 */
export function TemplateSchematic(props: {
  readonly templateId: string;
  readonly page: 'home' | 'detail';
}): ReactElement {
  return (
    <span
      aria-hidden="true"
      className="psb-template-schematic"
      data-page={props.page}
      data-psb="template-schematic"
      data-variant={schematicVariant(props.templateId)}
    >
      <span className="psb-schematic-top">
        <span />
        <span />
        <span />
      </span>
      <span className="psb-schematic-hero" />
      <span className="psb-schematic-body">
        <span className="psb-schematic-line" />
        <span className="psb-schematic-line psb-schematic-line--short" />
        <span className="psb-schematic-grid">
          <span />
          <span />
          <span />
          <span />
        </span>
      </span>
    </span>
  );
}

function schematicVariant(templateId: string): 'editorial' | 'full' | 'studio' {
  if (templateId.includes('editorial')) {
    return 'editorial';
  }
  if (templateId.includes('full')) {
    return 'full';
  }
  let hash = 0;
  for (const char of templateId) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  return hash % 2 === 0 ? 'studio' : 'editorial';
}

function DiagnosticList(props: {
  readonly testId: string;
  readonly diagnostics: readonly AppDiagnostic[];
  readonly pages: readonly PageSummaryView[];
  readonly usage: readonly PageUsage[];
  readonly uiLang?: Locale;
}): ReactElement | null {
  const uiLang = props.uiLang ?? uiLanguage();
  if (props.diagnostics.length === 0) {
    return null;
  }
  const details = describeSwapDiagnostics(props.diagnostics, props.pages, props.usage);
  return (
    <ul className="psb-issue-list" data-testid={props.testId}>
      {details.map((detail, index) => (
        <li key={`${detail.code}:${String(index)}`}>
          <code>{detail.code}</code> <span>{diagnosticText(detail)}</span>
          {detail.affectedPageTitles.length === 0 ? null : (
            <span className="psb-hint">
              {' '}
              {interpolate(messages.templates.affectedPages, {
                pages: formatLocaleList(detail.affectedPageTitles, uiLang),
              })}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

function diagnosticText(detail: SwapDiagnosticDetail): string {
  const text = messages.templates;
  if (detail.code === 'template.missing_layout') {
    return interpolate(text.diagnosticLayout, { kind: paramText(detail.params['pageKind']) });
  }
  if (detail.code === 'template.module_not_accepted') {
    return interpolate(text.diagnosticModule, {
      type: paramText(detail.params['moduleType']),
    });
  }
  if (detail.code === 'template.contract_mismatch') {
    return text.diagnosticContract;
  }
  return detail.code;
}

function paramText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** 当前模板接受的内容模块清单（slots.accepts 并集，按首现顺序）：未知类型原样。 */
function capabilityText(preset: TemplateSummaryView, uiLang: Locale): string {
  const labels = messages.pages.modulesSection.typeLabels;
  const accepted: string[] = [];
  for (const slot of preset.slots) {
    for (const moduleType of slot.accepts) {
      if (!accepted.includes(moduleType)) {
        const label = (labels as Readonly<Record<string, string>>)[moduleType];
        accepted.push(label ?? moduleType);
      }
    }
  }
  return formatLocaleList(accepted, uiLang);
}

/** 当前语言下的模板名：BCP-47 精确/同源匹配 → 第一条 → templateId。 */
function templateName(preset: TemplateSummaryView, lang: string): string {
  return pickLocalizedText(preset.name, lang) || preset.templateId;
}

/** 换版失败的查表键：与发布面板同款 `kind` / `kind:reason` 两级。 */
function swapFailureText(errorKind: string, reason?: string): string {
  const failures = messages.templates.failures as Readonly<Record<string, string>>;
  if (errorKind === 'precondition' && reason !== undefined) {
    const keyed = failures[`precondition:${reason}`];
    if (keyed !== undefined) {
      return keyed;
    }
  }
  return (
    failures[errorKind] ?? interpolate(messages.templates.failuresFallback, { kind: errorKind })
  );
}

/** 复制失败同款查表；键集合独立，避免两种动作的 reason 文案串用。 */
function copyFailureText(errorKind: string, reason?: string): string {
  const failures = messages.templates.copyFailures as Readonly<Record<string, string>>;
  if (errorKind === 'precondition' && reason !== undefined) {
    const keyed = failures[`precondition:${reason}`];
    if (keyed !== undefined) {
      return keyed;
    }
  }
  return (
    failures[errorKind] ?? interpolate(messages.templates.copyFailuresFallback, { kind: errorKind })
  );
}
