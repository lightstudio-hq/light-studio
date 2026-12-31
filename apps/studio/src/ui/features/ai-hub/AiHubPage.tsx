/**
 * `#/ai`「AI 助手」页（ADR-0103 / ADR-0108）。
 *
 * 1:1 对齐 `_local/ai-collab-ui-prototype` `#view-ai`：
 * 1. 顶部标题、站点状态胶囊与「去页面」跳转按钮；
 * 2. 「安全把关」三档卡片（直接生效 / 分级把关 / 全部暂存）；
 * 3. 「接入向导」四页签（AI 指令 / 桌面端 11 客户端 / 命令行相对 cwd / .mcpb 扩展包）与实时连通自检；
 * 4. 底部「摄影品味档案」表单读取/保存 `.studio/TASTE.md`（间距、暗房色调、文字风格、版权水印、补充偏好）。
 */

import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  ArrowUpRightIcon,
  CheckIcon,
  CopyIcon,
  DesktopIcon,
  DownloadIcon,
  KeyIcon,
  PackageIcon,
  PlugIcon,
  RefreshIcon,
  SaveIcon,
  SearchCheckIcon,
  Select,
  SparklesIcon,
  TerminalIcon,
  formatDate,
  formatDateTime,
  useFluidTabIndicator,
  useScrollEdgeFade,
  useTablistKeyboard,
} from '@psb/ui-kit';

import { interpolate, useUiLanguage } from '../../app/messages.js';
import { routeToHash } from '../../app/router.js';
import type { StudioClient } from '../../data/client.js';
import {
  createOnboardingClient,
  type McpAuditEntryView,
  type McpAuditFilterView,
  type McpProbeResultView,
  type McpTokenScopeView,
  type McpTokenSummaryView,
  type SafetyTierView,
} from '../../data/onboarding-client.js';
import { useRuntimeContext } from '../../data/runtime-context.js';
import {
  createTasteClient,
  type TasteSpacingPreferenceView,
  type TasteTonePreferenceView,
  type TasteVoicePreferenceView,
  type TasteWatermarkPreferenceView,
} from '../../data/taste-client.js';
import type { McpApplyPayload, McpPresetsPayload } from '../../data/types.js';
import {
  AI_HUB_CLIENT_IDS,
  getAiHubCopy,
  type AiHubClientId,
  type AiHubCopy,
  type AiHubSiteContext,
  type AiHubWizardTabId,
} from './ai-hub-copy.js';

export interface AiHubPageProps {
  readonly client: StudioClient;
  readonly siteContext: AiHubSiteContext;
  readonly readOnly?: boolean;
}

const DESKTOP_WIZARD_TABS: readonly AiHubWizardTabId[] = ['prompt', 'desktop', 'cli', 'bundle'];
const SERVER_WIZARD_TABS: readonly AiHubWizardTabId[] = ['prompt', 'remote', 'tokens'];
const TASTE_SPACING_OPTIONS: readonly TasteSpacingPreferenceView[] = ['airy', 'dense', 'spacious'];
const TASTE_TONE_OPTIONS: readonly TasteTonePreferenceView[] = ['carbon', 'warm-slate', 'paper'];
const TASTE_VOICE_OPTIONS: readonly TasteVoicePreferenceView[] = [
  'restraint',
  'narrative',
  'minimal',
];
const TASTE_WATERMARK_OPTIONS: readonly TasteWatermarkPreferenceView[] = [
  'none',
  'corner',
  'footer',
];

type TasteFormStatus = 'local' | 'dirty' | 'saving' | 'saved' | 'error';

const DEFAULT_FALLBACK_CLI = 'psb mcp --root .';

type ApplyState =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'applying'; clientId: AiHubClientId }>
  | Readonly<{ kind: 'success'; clientId: AiHubClientId; payload: McpApplyPayload }>
  | Readonly<{ kind: 'error'; clientId: AiHubClientId; message: string }>;

type ProbeState =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'probing' }>
  | Readonly<{ kind: 'done'; result: McpProbeResultView }>
  | Readonly<{ kind: 'error'; message: string }>;

interface PresetClientItemLike {
  readonly id: string;
  readonly format: 'json' | 'toml';
  readonly configPath: string | null;
  readonly exists: boolean | null;
  readonly snippet: string;
  readonly canAutoApply?: boolean;
  readonly remoteConfigMode?: 'json-config' | 'toml-config' | 'connector-ui';
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 回落到临时文本域复制。
    }
  }
  if (typeof document === 'undefined') {
    return false;
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', 'true');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    area.style.pointerEvents = 'none';
    document.body.appendChild(area);
    area.select();
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

type TokenExpiryPreset = 'never' | '7d' | '30d' | '90d';

const TOKEN_EXPIRY_PRESETS: readonly TokenExpiryPreset[] = ['never', '7d', '30d', '90d'];

function resolveTokenExpiresAt(preset: TokenExpiryPreset): string | undefined {
  if (preset === 'never') {
    return undefined;
  }
  const days = preset === '7d' ? 7 : preset === '30d' ? 30 : 90;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

function buildFallbackPrompt(
  tier: SafetyTierView,
  copy: AiHubCopy,
  presets: McpPresetsPayload | null,
  isServerMode: boolean,
  resolvedRemoteEndpointUrl: string,
): string {
  const tierMeta = copy.tiers.find((item) => item.id === tier) ?? copy.tiers[1]!;
  if (isServerMode) {
    return copy.buildFallbackPromptRemote(
      resolvedRemoteEndpointUrl || presets?.remoteEndpointUrl || '/api/mcp',
      tierMeta.title,
    );
  }
  const entryCmd =
    presets !== null && presets.command.length > 0
      ? `${presets.command} ${presets.args.join(' ')}`
      : 'psb mcp --follow-active';
  return copy.buildFallbackPromptDesktop(entryCmd, DEFAULT_FALLBACK_CLI, tierMeta.title);
}

/**
 * Minimal inline SVG write-path diagrams for the 3 safety tiers.
 * Strictly zero parentheses in attributes/values to honor ai-hub SSR guardrails.
 */
function TierFlowCue(props: { readonly tier: SafetyTierView }): ReactElement {
  if (props.tier === 'auto') {
    return (
      <svg
        aria-hidden="true"
        className="psb-ai-tier-flow"
        fill="none"
        height="20"
        viewBox="0 0 88 20"
        width="88"
      >
        <circle cx="8" cy="10" fill="currentColor" opacity="0.65" r="3" />
        <line
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.5"
          x1="14"
          x2="70"
          y1="10"
          y2="10"
        />
        <path
          d="M66 6.5 L71 10 L66 13.5"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.5"
        />
        <rect height="10" rx="2" stroke="currentColor" strokeWidth="1.5" width="10" x="75" y="5" />
      </svg>
    );
  }
  if (props.tier === 'tiered') {
    return (
      <svg
        aria-hidden="true"
        className="psb-ai-tier-flow"
        fill="none"
        height="20"
        viewBox="0 0 88 20"
        width="88"
      >
        <circle cx="8" cy="10" fill="currentColor" opacity="0.7" r="3" />
        <path
          d="M14 10 L26 10 L32 5 L71 5"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.4"
        />
        <path
          d="M26 10 L32 15 L40 15"
          opacity="0.7"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.4"
        />
        <rect
          height="6"
          opacity="0.85"
          rx="1.5"
          stroke="currentColor"
          strokeDasharray="2 1.5"
          strokeWidth="1.3"
          width="14"
          x="42"
          y="12"
        />
        <line
          opacity="0.7"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.4"
          x1="58"
          x2="71"
          y1="15"
          y2="15"
        />
        <rect height="12" rx="2" stroke="currentColor" strokeWidth="1.5" width="10" x="75" y="4" />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      className="psb-ai-tier-flow"
      fill="none"
      height="20"
      viewBox="0 0 88 20"
      width="88"
    >
      <circle cx="8" cy="10" fill="currentColor" opacity="0.65" r="3" />
      <line
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.5"
        x1="14"
        x2="31"
        y1="10"
        y2="10"
      />
      <rect
        height="10"
        rx="2"
        stroke="currentColor"
        strokeDasharray="2.5 1.8"
        strokeWidth="1.5"
        width="18"
        x="34"
        y="5"
      />
      <line
        opacity="0.65"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.5"
        x1="55"
        x2="71"
        y1="10"
        y2="10"
      />
      <rect height="10" rx="2" stroke="currentColor" strokeWidth="1.5" width="10" x="75" y="5" />
    </svg>
  );
}

function TasteSpacingSpecimen(props: { readonly value: TasteSpacingPreferenceView }): ReactElement {
  if (props.value === 'dense') {
    return (
      <svg
        aria-hidden="true"
        className="psb-ai-specimen-svg"
        fill="none"
        height="40"
        viewBox="0 0 64 40"
        width="64"
      >
        <rect className="psb-spec-frame" height="16" rx="1.5" width="18" x="4" y="4" />
        <rect className="psb-spec-frame" height="16" rx="1.5" width="18" x="23" y="4" />
        <rect className="psb-spec-frame" height="16" rx="1.5" width="18" x="42" y="4" />
        <rect className="psb-spec-frame" height="14" rx="1.5" width="27" x="4" y="22" />
        <rect className="psb-spec-frame" height="14" rx="1.5" width="27" x="33" y="22" />
      </svg>
    );
  }
  if (props.value === 'spacious') {
    return (
      <svg
        aria-hidden="true"
        className="psb-ai-specimen-svg"
        fill="none"
        height="40"
        viewBox="0 0 64 40"
        width="64"
      >
        <rect className="psb-spec-frame" height="20" rx="1.5" width="32" x="16" y="10" />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      className="psb-ai-specimen-svg"
      fill="none"
      height="40"
      viewBox="0 0 64 40"
      width="64"
    >
      <rect className="psb-spec-frame" height="13" rx="1.5" width="22" x="7" y="6" />
      <rect className="psb-spec-frame" height="13" rx="1.5" width="22" x="35" y="6" />
      <rect className="psb-spec-frame" height="11" rx="1.5" width="22" x="7" y="23" />
      <rect className="psb-spec-frame" height="11" rx="1.5" width="22" x="35" y="23" />
    </svg>
  );
}

function TasteToneSpecimen(props: { readonly value: TasteTonePreferenceView }): ReactElement {
  const palette =
    props.value === 'carbon'
      ? { bg: '#0b0c0e', photo: '#1d222b', accent: '#ddc28e', line: '#2d3340' }
      : props.value === 'warm-slate'
        ? { bg: '#262421', photo: '#3a3631', accent: '#d8c39e', line: '#4d4841' }
        : { bg: '#f5f2eb', photo: '#dcd7cc', accent: '#8b6d3b', line: '#c7c1b4' };
  return (
    <svg
      aria-hidden="true"
      className="psb-ai-specimen-svg psb-ai-specimen-svg--tone"
      fill="none"
      height="40"
      viewBox="0 0 64 40"
      width="64"
    >
      <rect
        fill={palette.bg}
        height="38"
        rx="3"
        stroke={palette.line}
        strokeWidth="1"
        width="62"
        x="1"
        y="1"
      />
      <rect fill={palette.photo} height="20" rx="1.5" width="44" x="10" y="6" />
      <rect fill={palette.accent} height="2.5" rx="1" width="16" x="10" y="30" />
      <rect fill={palette.line} height="2.5" rx="1" width="12" x="30" y="30" />
    </svg>
  );
}

function TasteVoiceSpecimen(props: { readonly value: TasteVoicePreferenceView }): ReactElement {
  if (props.value === 'narrative') {
    return (
      <svg
        aria-hidden="true"
        className="psb-ai-specimen-svg"
        fill="none"
        height="40"
        viewBox="0 0 64 40"
        width="64"
      >
        <rect className="psb-spec-frame" height="14" rx="1.5" width="48" x="8" y="4" />
        <rect className="psb-spec-ink" height="2" rx="1" width="44" x="8" y="22" />
        <rect className="psb-spec-ink-muted" height="2" rx="1" width="48" x="8" y="27" />
        <rect className="psb-spec-ink-muted" height="2" rx="1" width="34" x="8" y="32" />
      </svg>
    );
  }
  if (props.value === 'minimal') {
    return (
      <svg
        aria-hidden="true"
        className="psb-ai-specimen-svg"
        fill="none"
        height="40"
        viewBox="0 0 64 40"
        width="64"
      >
        <rect className="psb-spec-frame" height="24" rx="1.5" width="48" x="8" y="4" />
        <rect className="psb-spec-ink" height="2" rx="1" width="14" x="8" y="32" />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      className="psb-ai-specimen-svg"
      fill="none"
      height="40"
      viewBox="0 0 64 40"
      width="64"
    >
      <rect className="psb-spec-frame" height="18" rx="1.5" width="40" x="12" y="5" />
      <rect className="psb-spec-ink" height="2" rx="1" width="24" x="20" y="28" />
      <rect className="psb-spec-ink-muted" height="1.5" rx="0.75" width="14" x="25" y="33" />
    </svg>
  );
}

function TasteWatermarkSpecimen(props: {
  readonly value: TasteWatermarkPreferenceView;
}): ReactElement {
  if (props.value === 'corner') {
    return (
      <svg
        aria-hidden="true"
        className="psb-ai-specimen-svg"
        fill="none"
        height="40"
        viewBox="0 0 64 40"
        width="64"
      >
        <rect className="psb-spec-frame" height="30" rx="2" width="48" x="8" y="5" />
        <rect className="psb-spec-accent" height="3" rx="1" width="11" x="41" y="29" />
      </svg>
    );
  }
  if (props.value === 'footer') {
    return (
      <svg
        aria-hidden="true"
        className="psb-ai-specimen-svg"
        fill="none"
        height="40"
        viewBox="0 0 64 40"
        width="64"
      >
        <rect className="psb-spec-mat" height="32" rx="2" width="48" x="8" y="4" />
        <rect className="psb-spec-frame" height="21" rx="1" width="42" x="11" y="7" />
        <rect className="psb-spec-accent" height="2.5" rx="1" width="16" x="24" y="31" />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      className="psb-ai-specimen-svg"
      fill="none"
      height="40"
      viewBox="0 0 64 40"
      width="64"
    >
      <rect className="psb-spec-frame" height="30" rx="2" width="48" x="8" y="5" />
    </svg>
  );
}

function WizardTabIcon(props: { readonly tab: AiHubWizardTabId }): ReactElement {
  switch (props.tab) {
    case 'prompt':
      return <SparklesIcon size={18} />;
    case 'desktop':
      return <DesktopIcon size={18} />;
    case 'cli':
      return <TerminalIcon size={18} />;
    case 'bundle':
      return <PackageIcon size={18} />;
    case 'remote':
      return <PlugIcon size={18} />;
    case 'tokens':
      return <KeyIcon size={18} />;
  }
}

export function AiHubPage(props: AiHubPageProps): ReactElement {
  const uiLang = useUiLanguage();
  const copy = useMemo(() => getAiHubCopy(uiLang), [uiLang]);
  const runtime = useRuntimeContext();
  const onboardingClient = useMemo(() => createOnboardingClient(), []);
  const tasteClient = useMemo(() => createTasteClient(), []);

  const [safetyTier, setSafetyTier] = useState<SafetyTierView>('tiered');
  const [activeTab, setActiveTab] = useState<AiHubWizardTabId>('prompt');
  const [activeClientId, setActiveClientId] = useState<AiHubClientId>('claude-desktop');
  const [presetsState, setPresetsState] = useState<
    | Readonly<{ status: 'loading' }>
    | Readonly<{ status: 'error' }>
    | Readonly<{ status: 'ready'; data: McpPresetsPayload }>
  >({ status: 'loading' });
  const [dynamicPrompt, setDynamicPrompt] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyErrorId, setCopyErrorId] = useState<string | null>(null);
  const [applyState, setApplyState] = useState<ApplyState>({ kind: 'idle' });
  const [probeState, setProbeState] = useState<ProbeState>({ kind: 'idle' });
  const [bundleBusy, setBundleBusy] = useState(false);
  const [bundleFeedback, setBundleFeedback] = useState<Readonly<{
    kind: 'ok' | 'error';
    message: string;
  }> | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [tierSaving, setTierSaving] = useState(false);
  const [tierError, setTierError] = useState<string | null>(null);
  const readOnly = props.readOnly === true;
  const [tasteSpacing, setTasteSpacing] = useState<TasteSpacingPreferenceView>('airy');
  const [tasteTone, setTasteTone] = useState<TasteTonePreferenceView>('carbon');
  const [tasteVoice, setTasteVoice] = useState<TasteVoicePreferenceView>('restraint');
  const [tasteWatermark, setTasteWatermark] = useState<TasteWatermarkPreferenceView>('none');
  const [tasteRulesText, setTasteRulesText] = useState('');
  const [tastePreferredFamilies, setTastePreferredFamilies] = useState<
    readonly string[] | undefined
  >(undefined);
  const [tasteStatus, setTasteStatus] = useState<TasteFormStatus>('local');
  const [tasteErrorKind, setTasteErrorKind] = useState<'load' | 'save' | null>(null);
  const [tokensState, setTokensState] = useState<
    | Readonly<{ status: 'loading' }>
    | Readonly<{ status: 'error' }>
    | Readonly<{ status: 'ready'; tokens: readonly McpTokenSummaryView[] }>
  >({ status: 'loading' });
  const [tokenLabel, setTokenLabel] = useState('');
  const [tokenScope, setTokenScope] = useState<McpTokenScopeView>('read-write');
  const [tokenExpiryPreset, setTokenExpiryPreset] = useState<TokenExpiryPreset>('never');
  const [tokenBusy, setTokenBusy] = useState(false);
  const [revokingTokenId, setRevokingTokenId] = useState<string | null>(null);
  const [issuedPlaintextToken, setIssuedPlaintextToken] = useState<string | null>(null);
  const [tokenActionError, setTokenActionError] = useState<string | null>(null);
  const [auditFilter, setAuditFilter] = useState<McpAuditFilterView>('all');
  const [auditReloadSeq, setAuditReloadSeq] = useState(0);
  const [auditState, setAuditState] = useState<
    | Readonly<{ status: 'loading' }>
    | Readonly<{ status: 'error' }>
    | Readonly<{ status: 'ready'; events: readonly McpAuditEntryView[]; total: number }>
  >({ status: 'loading' });
  const aliveRef = useRef(true);
  const policySeqRef = useRef(0);
  const tierSavingRef = useRef(false);
  const applyBusyRef = useRef(false);
  const tokenBusyRef = useRef(false);
  const revokingTokenRef = useRef(false);
  const probeBusyRef = useRef(false);
  const bundleBusyRef = useRef(false);
  const tasteSavingRef = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const reloadPresets = useCallback((): void => {
    setPresetsState({ status: 'loading' });
    setReloadSeq((seq) => seq + 1);
  }, []);

  useEffect(() => {
    let alive = true;
    const loadPolicy = (): void => {
      if (tierSavingRef.current) {
        return;
      }
      const seq = ++policySeqRef.current;
      void onboardingClient
        .getAiPolicy()
        .then((result) => {
          if (!alive || seq !== policySeqRef.current) {
            return;
          }
          if (result.ok) {
            setSafetyTier(result.value.safetyTier);
          } else {
            setSafetyTier('tiered');
          }
        })
        .catch(() => undefined);
    };
    loadPolicy();
    if (typeof window === 'undefined') {
      return () => {
        alive = false;
      };
    }
    const onStateChanged = (): void => {
      loadPolicy();
    };
    window.addEventListener('psb:state-changed', onStateChanged);
    return () => {
      alive = false;
      window.removeEventListener('psb:state-changed', onStateChanged);
    };
  }, [onboardingClient, props.siteContext.projectRoot]);

  useEffect(() => {
    let alive = true;
    void props.client
      .mcpPresets()
      .then((result) => {
        if (!alive) {
          return;
        }
        if (result.ok) {
          setPresetsState({ status: 'ready', data: result.value });
        } else {
          setPresetsState({ status: 'error' });
        }
      })
      .catch(() => {
        if (alive) {
          setPresetsState({ status: 'error' });
        }
      });
    return () => {
      alive = false;
    };
  }, [props.client, props.siteContext.projectRoot, reloadSeq]);

  useEffect(() => {
    let alive = true;
    void onboardingClient
      .getAiPrompt(safetyTier, uiLang)
      .then((result) => {
        if (!alive) {
          return;
        }
        if (result.ok) {
          setDynamicPrompt(result.value.prompt);
        } else {
          setDynamicPrompt(null);
        }
      })
      .catch(() => {
        if (alive) {
          setDynamicPrompt(null);
        }
      });
    return () => {
      alive = false;
    };
  }, [onboardingClient, props.siteContext.projectRoot, safetyTier, uiLang]);

  useEffect(() => {
    let alive = true;
    void tasteClient
      .getTasteProfile()
      .then((result) => {
        if (!alive) {
          return;
        }
        if (!result.ok) {
          setTasteStatus('error');
          setTasteErrorKind('load');
          return;
        }
        const profile = result.value;
        setTasteSpacing(profile.spacing);
        setTasteTone(profile.tone);
        setTasteVoice(profile.voice);
        setTasteWatermark(profile.watermark);
        const joinedRules = profile.rules.join('；');
        setTasteRulesText(joinedRules.length > 0 ? joinedRules : (profile.notes ?? ''));
        setTastePreferredFamilies(profile.preferredFamilies);
        setTasteStatus('local');
        setTasteErrorKind(null);
      })
      .catch(() => {
        if (alive) {
          setTasteStatus('error');
          setTasteErrorKind('load');
        }
      });
    return () => {
      alive = false;
    };
  }, [tasteClient, props.siteContext.projectRoot]);

  useEffect(() => {
    if (copiedId === null && copyErrorId === null) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setCopiedId(null);
      setCopyErrorId(null);
    }, 2200);
    return () => {
      clearTimeout(timer);
    };
  }, [copiedId, copyErrorId]);

  const handleSelectTier = useCallback(
    async (tier: SafetyTierView): Promise<void> => {
      if (readOnly || tierSaving || tierSavingRef.current || tier === safetyTier) {
        return;
      }
      const prevTier = safetyTier;
      tierSavingRef.current = true;
      policySeqRef.current += 1;
      setSafetyTier(tier);
      setTierError(null);
      setTierSaving(true);
      try {
        const result = await onboardingClient.setAiPolicy(tier);
        if (!aliveRef.current) {
          return;
        }
        if (!result.ok) {
          setSafetyTier(prevTier);
          setTierError(copy.tierSaveError);
        }
      } catch {
        if (aliveRef.current) {
          setSafetyTier(prevTier);
          setTierError(copy.tierSaveError);
        }
      } finally {
        tierSavingRef.current = false;
        if (aliveRef.current) {
          setTierSaving(false);
        }
      }
    },
    [copy.tierSaveError, onboardingClient, readOnly, safetyTier, tierSaving],
  );

  const handleCopy = useCallback(async (id: string, text: string): Promise<void> => {
    const ok = await copyTextSafe(text);
    if (!aliveRef.current) {
      return;
    }
    if (ok) {
      setCopyErrorId(null);
      setCopiedId(id);
    } else {
      setCopiedId(null);
      setCopyErrorId(id);
    }
  }, []);

  const handleApply = useCallback(
    async (clientId: AiHubClientId): Promise<void> => {
      if (applyBusyRef.current) {
        return;
      }
      applyBusyRef.current = true;
      setApplyState({ kind: 'applying', clientId });
      try {
        const result = await props.client.mcpApply(clientId);
        if (!aliveRef.current) {
          return;
        }
        if (result.ok) {
          setApplyState({ kind: 'success', clientId, payload: result.value });
          setReloadSeq((seq) => seq + 1);
          return;
        }
        const reason = result.precondition?.reason ?? result.reason;
        const message =
          reason === 'invalid-config-json' || reason === 'invalid-config-toml'
            ? copy.applyInvalidFileError
            : reason === 'desktop-only'
              ? copy.applyDesktopOnlyError
              : reason === 'manual-config-only'
                ? copy.applyManualOnlyError
                : copy.applyGenericError;
        setApplyState({ kind: 'error', clientId, message });
      } catch {
        if (aliveRef.current) {
          setApplyState({ kind: 'error', clientId, message: copy.applyGenericError });
        }
      } finally {
        applyBusyRef.current = false;
      }
    },
    [copy, props.client],
  );

  const isServerMode =
    runtime.runtimeMode === 'server' ||
    (presetsState.status === 'ready' && presetsState.data.runtimeMode === 'server');

  useEffect(() => {
    if (!isServerMode) {
      return undefined;
    }
    let alive = true;
    void onboardingClient
      .listMcpTokens()
      .then((result) => {
        if (!alive) {
          return;
        }
        if (result.ok) {
          setTokensState({ status: 'ready', tokens: result.value.tokens });
        } else {
          setTokensState({ status: 'error' });
        }
      })
      .catch(() => {
        if (alive) {
          setTokensState({ status: 'error' });
        }
      });
    return () => {
      alive = false;
    };
  }, [isServerMode, onboardingClient, props.siteContext.projectRoot]);

  const handleSelectAuditFilter = useCallback(
    (next: McpAuditFilterView): void => {
      if (next === auditFilter) {
        return;
      }
      setAuditState({ status: 'loading' });
      setAuditFilter(next);
    },
    [auditFilter],
  );

  const handleReloadAudit = useCallback((): void => {
    setAuditState({ status: 'loading' });
    setAuditReloadSeq((seq) => seq + 1);
  }, []);

  useEffect(() => {
    if (!isServerMode) {
      return undefined;
    }
    let alive = true;
    void onboardingClient
      .listMcpAudit({ limit: 50, filter: auditFilter })
      .then((result) => {
        if (!alive) {
          return;
        }
        if (result.ok) {
          setAuditState({
            status: 'ready',
            events: result.value.events,
            total: result.value.total,
          });
        } else {
          setAuditState({ status: 'error' });
        }
      })
      .catch(() => {
        if (alive) {
          setAuditState({ status: 'error' });
        }
      });
    return () => {
      alive = false;
    };
  }, [auditFilter, auditReloadSeq, isServerMode, onboardingClient, props.siteContext.projectRoot]);

  const formatAuditOutcome = useCallback(
    (entry: McpAuditEntryView): { readonly label: string; readonly ok: boolean } => {
      if (entry.outcome === 'ok' && entry.status < 400) {
        return { label: copy.auditOutcomeOk, ok: true };
      }
      if (entry.outcome === 'auth-locked' || entry.outcome.startsWith('auth-locked-')) {
        return { label: copy.auditOutcomeAuthLocked, ok: false };
      }
      if (
        entry.outcome === 'auth-failed' ||
        entry.outcome === 'auth-missing' ||
        entry.outcome === 'auth-invalid' ||
        entry.outcome === 'auth-expired' ||
        entry.outcome === 'auth-revoked'
      ) {
        return { label: copy.auditOutcomeAuthFailed, ok: false };
      }
      switch (entry.outcome) {
        case 'rate-limited':
        case 'heavy-rate-limited':
          return { label: copy.auditOutcomeRateLimited, ok: false };
        case 'scope-denied':
          return { label: copy.auditOutcomeScopeDenied, ok: false };
        case 'invalid-session':
          return { label: copy.auditOutcomeInvalidSession, ok: false };
        case 'payload-too-large':
          return { label: copy.auditOutcomePayloadTooLarge, ok: false };
        case 'invalid-request':
        case 'unsupported-protocol-version':
          return { label: copy.auditOutcomeInvalidRequest, ok: false };
        case 'rpc-error':
          return { label: copy.auditOutcomeRpcError, ok: false };
        case 'tool-error':
          return { label: copy.auditOutcomeToolError, ok: false };
        default:
          return { label: copy.auditOutcomeOther, ok: false };
      }
    },
    [copy],
  );

  const handleIssueToken = useCallback(async (): Promise<void> => {
    if (readOnly || tokenBusy || tokenBusyRef.current) {
      return;
    }
    const trimmed = tokenLabel.trim();
    if (trimmed.length === 0) {
      setTokenActionError(copy.tokenIssueError);
      return;
    }
    tokenBusyRef.current = true;
    setTokenBusy(true);
    setTokenActionError(null);
    try {
      const expiresAt = resolveTokenExpiresAt(tokenExpiryPreset);
      const result = await onboardingClient.issueMcpToken(trimmed, {
        scope: tokenScope,
        ...(expiresAt === undefined ? {} : { expiresAt }),
      });
      if (!aliveRef.current) {
        return;
      }
      if (!result.ok) {
        setTokenActionError(
          result.precondition?.reason === 'token-limit'
            ? copy.tokenLimitError
            : copy.tokenIssueError,
        );
        return;
      }
      setTokenLabel('');
      setIssuedPlaintextToken(result.value.plaintextToken);
      setTokensState((prev) =>
        prev.status === 'ready'
          ? { status: 'ready', tokens: [result.value.token, ...prev.tokens] }
          : { status: 'ready', tokens: [result.value.token] },
      );
    } catch {
      if (aliveRef.current) {
        setTokenActionError(copy.tokenIssueError);
      }
    } finally {
      tokenBusyRef.current = false;
      if (aliveRef.current) {
        setTokenBusy(false);
      }
    }
  }, [
    copy.tokenIssueError,
    copy.tokenLimitError,
    onboardingClient,
    readOnly,
    tokenBusy,
    tokenExpiryPreset,
    tokenLabel,
    tokenScope,
  ]);

  const handleRevokeToken = useCallback(
    async (tokenId: string): Promise<void> => {
      if (revokingTokenId !== null || revokingTokenRef.current) {
        return;
      }
      revokingTokenRef.current = true;
      setRevokingTokenId(tokenId);
      setTokenActionError(null);
      try {
        const result = await onboardingClient.revokeMcpToken(tokenId);
        if (!aliveRef.current) {
          return;
        }
        if (!result.ok) {
          setTokenActionError(copy.tokenRevokeError);
          return;
        }
        setTokensState((prev) => {
          if (prev.status !== 'ready') {
            return prev;
          }
          return {
            status: 'ready',
            tokens: prev.tokens.map((item) =>
              item.tokenId === tokenId ? { ...item, active: false } : item,
            ),
          };
        });
      } catch {
        if (aliveRef.current) {
          setTokenActionError(copy.tokenRevokeError);
        }
      } finally {
        revokingTokenRef.current = false;
        if (aliveRef.current) {
          setRevokingTokenId(null);
        }
      }
    },
    [copy.tokenRevokeError, onboardingClient, revokingTokenId],
  );

  const handleProbe = useCallback(async (): Promise<void> => {
    if (probeBusyRef.current) {
      return;
    }
    if (isServerMode) {
      setProbeState({ kind: 'error', message: copy.probeServerOnly });
      return;
    }
    probeBusyRef.current = true;
    setProbeState({ kind: 'probing' });
    try {
      const result = await onboardingClient.testMcpConnection();
      if (!aliveRef.current) {
        return;
      }
      if (result.ok) {
        setProbeState({ kind: 'done', result: result.value });
        return;
      }
      const reason = result.precondition?.reason ?? result.reason;
      setProbeState({
        kind: 'error',
        message: reason === 'desktop-only' ? copy.probeServerOnly : copy.loadPresetsFailed,
      });
    } catch {
      if (aliveRef.current) {
        setProbeState({ kind: 'error', message: copy.loadPresetsFailed });
      }
    } finally {
      probeBusyRef.current = false;
    }
  }, [copy.loadPresetsFailed, copy.probeServerOnly, isServerMode, onboardingClient]);

  const handleDownloadBundle = useCallback(async (): Promise<void> => {
    if (bundleBusy || bundleBusyRef.current) {
      return;
    }
    bundleBusyRef.current = true;
    setBundleBusy(true);
    setBundleFeedback(null);
    try {
      const result = await onboardingClient.downloadMcpBundle();
      if (!aliveRef.current) {
        return;
      }
      if (!result.ok) {
        setBundleFeedback({ kind: 'error', message: copy.bundleFailed });
        return;
      }
      if (
        typeof document !== 'undefined' &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        const objectUrl = URL.createObjectURL(result.value.blob);
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = result.value.fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        if (typeof URL.revokeObjectURL === 'function') {
          if (typeof window !== 'undefined') {
            window.setTimeout(() => {
              URL.revokeObjectURL(objectUrl);
            }, 1000);
          } else {
            URL.revokeObjectURL(objectUrl);
          }
        }
      }
      setBundleFeedback({ kind: 'ok', message: copy.bundleDownloaded });
    } catch {
      if (aliveRef.current) {
        setBundleFeedback({ kind: 'error', message: copy.bundleFailed });
      }
    } finally {
      bundleBusyRef.current = false;
      if (aliveRef.current) {
        setBundleBusy(false);
      }
    }
  }, [bundleBusy, copy.bundleDownloaded, copy.bundleFailed, onboardingClient]);

  const handleSaveTaste = useCallback(async (): Promise<void> => {
    if (readOnly || tasteStatus === 'saving' || tasteSavingRef.current) {
      return;
    }
    tasteSavingRef.current = true;
    setTasteStatus('saving');
    setTasteErrorKind(null);
    try {
      const rules = tasteRulesText
        .split(/[;；\n]+/u)
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .slice(0, 20);
      const result = await tasteClient.saveTasteProfile({
        spacing: tasteSpacing,
        tone: tasteTone,
        voice: tasteVoice,
        watermark: tasteWatermark,
        rules,
        ...(tastePreferredFamilies === undefined
          ? {}
          : { preferredFamilies: tastePreferredFamilies }),
        source: 'manual',
      });
      if (!aliveRef.current) {
        return;
      }
      if (!result.ok) {
        setTasteStatus('error');
        setTasteErrorKind('save');
        return;
      }
      const saved = result.value;
      setTasteSpacing(saved.spacing);
      setTasteTone(saved.tone);
      setTasteVoice(saved.voice);
      setTasteWatermark(saved.watermark);
      const joinedRules = saved.rules.join('；');
      setTasteRulesText(joinedRules.length > 0 ? joinedRules : (saved.notes ?? ''));
      setTastePreferredFamilies(saved.preferredFamilies);
      setTasteStatus('saved');
      setTasteErrorKind(null);
    } catch {
      if (aliveRef.current) {
        setTasteStatus('error');
        setTasteErrorKind('save');
      }
    } finally {
      tasteSavingRef.current = false;
    }
  }, [
    readOnly,
    tasteClient,
    tastePreferredFamilies,
    tasteRulesText,
    tasteSpacing,
    tasteStatus,
    tasteTone,
    tasteVoice,
    tasteWatermark,
  ]);

  const visibleTabs = isServerMode ? SERVER_WIZARD_TABS : DESKTOP_WIZARD_TABS;
  const effectiveTab: AiHubWizardTabId = visibleTabs.includes(activeTab) ? activeTab : 'prompt';

  const wizardTabsFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: effectiveTab,
    activeSelector: '[aria-selected="true"]',
    layoutKey: `${uiLang}:${isServerMode ? 'server' : 'desktop'}`,
  });
  const wizardTabsFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: wizardTabsFluid.containerRef,
    layoutKey: `${uiLang}:${isServerMode ? 'server' : 'desktop'}`,
  });

  const clientTabsFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: activeClientId,
    activeSelector: '[aria-pressed="true"]',
    layoutKey: uiLang,
    disabled: effectiveTab !== 'desktop' && effectiveTab !== 'remote',
  });
  const clientTabsFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: clientTabsFluid.containerRef,
    layoutKey: `${uiLang}:${effectiveTab}`,
    disabled: effectiveTab !== 'desktop' && effectiveTab !== 'remote',
  });

  const auditFilterFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: auditFilter,
    activeSelector: '[aria-pressed="true"]',
    layoutKey: uiLang,
    disabled: !isServerMode,
  });

  const safetyTierGroupRef = useRef<HTMLDivElement | null>(null);
  const tokenScopeGroupRef = useRef<HTMLDivElement | null>(null);
  const tokenExpiryGroupRef = useRef<HTMLDivElement | null>(null);
  const tasteSpacingGroupRef = useRef<HTMLDivElement | null>(null);
  const tasteToneGroupRef = useRef<HTMLDivElement | null>(null);
  const tasteVoiceGroupRef = useRef<HTMLDivElement | null>(null);
  const tasteWatermarkGroupRef = useRef<HTMLDivElement | null>(null);

  useTablistKeyboard(safetyTierGroupRef, {
    orientation: 'horizontal',
    itemSelector: 'button[role="radio"]:not(:disabled)',
    activateOnFocus: false,
  });
  useTablistKeyboard(tokenScopeGroupRef, {
    orientation: 'horizontal',
    itemSelector: 'button[role="radio"]:not(:disabled)',
    activateOnFocus: false,
  });
  useTablistKeyboard(tokenExpiryGroupRef, {
    orientation: 'horizontal',
    itemSelector: 'button[role="radio"]:not(:disabled)',
    activateOnFocus: false,
  });
  useTablistKeyboard(tasteSpacingGroupRef, {
    orientation: 'horizontal',
    itemSelector: 'button[role="radio"]:not(:disabled)',
    activateOnFocus: false,
  });
  useTablistKeyboard(tasteToneGroupRef, {
    orientation: 'horizontal',
    itemSelector: 'button[role="radio"]:not(:disabled)',
    activateOnFocus: false,
  });
  useTablistKeyboard(tasteVoiceGroupRef, {
    orientation: 'horizontal',
    itemSelector: 'button[role="radio"]:not(:disabled)',
    activateOnFocus: false,
  });
  useTablistKeyboard(tasteWatermarkGroupRef, {
    orientation: 'horizontal',
    itemSelector: 'button[role="radio"]:not(:disabled)',
    activateOnFocus: false,
  });

  const presetsData = presetsState.status === 'ready' ? presetsState.data : null;
  const presetsClients = (presetsData?.clients ?? []) as readonly PresetClientItemLike[];
  const activeClientPreset = presetsClients.find((item) => item.id === activeClientId);

  const activeClientCanAutoApply =
    !isServerMode &&
    presetsData !== null &&
    presetsData.canAutoApply &&
    activeClientPreset?.canAutoApply === true;

  const browserOrigin =
    typeof window !== 'undefined' && /^https?:\/\//u.test(window.location.origin)
      ? window.location.origin
      : '';
  const rawRemoteEndpointUrl = presetsData?.remoteEndpointUrl ?? '/api/mcp';
  const isRemoteOriginUnset = isServerMode && presetsData?.remoteOriginConfigured === false;
  const resolvedRemoteEndpointUrl =
    isServerMode && rawRemoteEndpointUrl === '/api/mcp' && browserOrigin !== ''
      ? `${browserOrigin}/api/mcp`
      : rawRemoteEndpointUrl;

  const replaceRelativeEndpoint = useCallback(
    (text: string): string => {
      if (
        isServerMode &&
        rawRemoteEndpointUrl === '/api/mcp' &&
        resolvedRemoteEndpointUrl !== '/api/mcp'
      ) {
        return text.replaceAll('/api/mcp', resolvedRemoteEndpointUrl);
      }
      return text;
    },
    [isServerMode, rawRemoteEndpointUrl, resolvedRemoteEndpointUrl],
  );

  const promptText = useMemo(
    () =>
      dynamicPrompt !== null
        ? replaceRelativeEndpoint(dynamicPrompt)
        : buildFallbackPrompt(
            safetyTier,
            copy,
            presetsData,
            isServerMode,
            resolvedRemoteEndpointUrl,
          ),
    [
      copy,
      dynamicPrompt,
      isServerMode,
      presetsData,
      replaceRelativeEndpoint,
      resolvedRemoteEndpointUrl,
      safetyTier,
    ],
  );

  const presetsWithCli: (McpPresetsPayload & { readonly cliCommand?: string }) | null = presetsData;
  const cliCommandText = isServerMode ? '' : (presetsWithCli?.cliCommand ?? DEFAULT_FALLBACK_CLI);

  const rawConfigSnippetText =
    effectiveTab === 'cli'
      ? cliCommandText
      : effectiveTab === 'desktop' || effectiveTab === 'remote'
        ? (activeClientPreset?.snippet ?? presetsData?.genericJson ?? '')
        : (presetsData?.genericJson ?? '');
  const configSnippetText =
    effectiveTab === 'remote'
      ? replaceRelativeEndpoint(rawConfigSnippetText)
      : rawConfigSnippetText;

  const wizardDisplayCode =
    effectiveTab === 'prompt'
      ? promptText
      : effectiveTab === 'cli'
        ? cliCommandText
        : effectiveTab === 'bundle'
          ? copy.bundleSummary
          : configSnippetText;

  const wizardGuideLine =
    effectiveTab === 'prompt'
      ? isServerMode
        ? copy.promptGuideServer
        : copy.promptGuide
      : effectiveTab === 'cli'
        ? copy.cliGuide
        : effectiveTab === 'bundle'
          ? copy.bundleGuide
          : effectiveTab === 'remote'
            ? copy.remoteGuide
            : effectiveTab === 'tokens'
              ? copy.tokensGuide
              : activeClientCanAutoApply
                ? copy.desktopGuide
                : copy.desktopManualGuide;

  const quickSteps = isServerMode ? copy.quickStepsServer : copy.quickStepsDesktop;
  const stepTwoDone =
    copiedId !== null ||
    applyState.kind === 'success' ||
    bundleFeedback?.kind === 'ok' ||
    issuedPlaintextToken !== null;
  const stepThreeDone = probeState.kind === 'done' && probeState.result.ok;

  const tasteDirty = tasteStatus === 'dirty';

  const statsText = interpolate(copy.siteStatsTemplate, {
    siteName: props.siteContext.siteName,
    assets: props.siteContext.assetCount,
    works: props.siteContext.workCount,
    pages: props.siteContext.pageCount,
  });

  return (
    <div className="psb-ai-hub" data-psb="ai-hub-page">
      <header className="psb-ai-header">
        <div className="psb-ai-header-top">
          <div className="psb-ai-header-main">
            <h1 className="psb-ai-title">{copy.pageTitle}</h1>
            <div className="psb-ai-site-pill" data-psb="ai-hub-site-stats">
              <span>{statsText}</span>
            </div>
          </div>
          <a
            className="btn btn-sm btn-secondary"
            data-psb="ai-jump-pages"
            href={routeToHash('pages')}
          >
            <ArrowUpRightIcon size={16} />
            <span>{copy.goPagesBtn}</span>
          </a>
        </div>
        <ol className="psb-ai-steps" data-psb="ai-hub-steps">
          {quickSteps.map((step, index) => {
            const state =
              index === 0
                ? 'done'
                : index === 1
                  ? stepTwoDone
                    ? 'done'
                    : 'active'
                  : stepThreeDone
                    ? 'done'
                    : stepTwoDone
                      ? 'active'
                      : 'upcoming';
            return (
              <li className="psb-ai-step" data-step-state={state} key={step.num}>
                <span aria-hidden="true" className="psb-ai-step-num">
                  {step.num}
                </span>
                <span className="psb-ai-step-text">{step.text}</span>
                {index < quickSteps.length - 1 ? (
                  <span aria-hidden="true" className="psb-ai-step-rail-line" />
                ) : null}
              </li>
            );
          })}
        </ol>
      </header>

      <section aria-label={copy.safetyTitle} className="psb-ai-panel" data-psb="ai-hub-safety">
        <div className="psb-ai-panel-head">
          <h2 className="psb-ai-section-title">{copy.safetyTitle}</h2>
        </div>

        <div
          aria-label={copy.safetyTitle}
          className="psb-ai-tier-grid"
          ref={safetyTierGroupRef}
          role="radiogroup"
        >
          {copy.tiers.map((tier) => {
            const active = safetyTier === tier.id;
            const recommended = tier.id === 'tiered';
            return (
              <button
                aria-checked={active}
                className={active ? 'psb-ai-tier-btn psb-ai-tier-btn--active' : 'psb-ai-tier-btn'}
                data-psb={`ai-tier-${tier.id}`}
                data-recommended={recommended ? 'true' : undefined}
                data-tier={tier.id}
                disabled={readOnly || tierSaving}
                key={tier.id}
                onClick={() => {
                  void handleSelectTier(tier.id);
                }}
                role="radio"
                tabIndex={active ? 0 : -1}
                type="button"
              >
                <span className="psb-ai-tier-top">
                  <span className="psb-ai-tier-title-row">
                    <span className="psb-ai-tier-title">{tier.title}</span>
                    {recommended ? (
                      <span className="psb-ai-tier-tag">{copy.tierRecommendedBadge}</span>
                    ) : null}
                  </span>
                  <TierFlowCue tier={tier.id} />
                </span>
                <span className="psb-ai-tier-sub">{tier.sub}</span>
              </button>
            );
          })}
        </div>
        {tierError !== null ? (
          <div className="psb-ai-error-box" data-psb="ai-tier-error" role="alert">
            <span>{tierError}</span>
          </div>
        ) : null}
      </section>

      <section aria-label={copy.wizardTitle} className="psb-ai-panel" data-psb="ai-hub-connect">
        <div className="psb-ai-panel-head">
          <h2 className="psb-ai-section-title">{copy.wizardTitle}</h2>
          <div
            {...wizardTabsFluid.railProps}
            aria-label={copy.wizardTitle}
            className={`psb-ai-seg-group ${wizardTabsFade.className}`}
            role="tablist"
          >
            {wizardTabsFluid.indicator}
            {visibleTabs.map((tabId) => {
              const selected = effectiveTab === tabId;
              return (
                <button
                  aria-selected={selected}
                  className={selected ? 'psb-ai-seg-btn psb-ai-seg-btn--active' : 'psb-ai-seg-btn'}
                  data-psb={`ai-wizard-tab-${tabId}`}
                  key={tabId}
                  onClick={() => {
                    startTransition(() => {
                      setActiveTab(tabId);
                    });
                  }}
                  role="tab"
                  type="button"
                >
                  <WizardTabIcon tab={tabId} />
                  <span>{copy.tabs[tabId]}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="psb-ai-method-strip" data-psb="ai-wizard-guide">
          {effectiveTab === 'prompt' ? (
            <span className="psb-ai-method-badge">{copy.tabBadges[effectiveTab]}</span>
          ) : null}
          <p className="psb-ai-method-text">{wizardGuideLine}</p>
        </div>

        {effectiveTab === 'desktop' || effectiveTab === 'remote' ? (
          <div
            {...clientTabsFluid.railProps}
            className={`psb-ai-clients ${clientTabsFade.className}`}
            data-psb="ai-client-selector"
          >
            {clientTabsFluid.indicator}
            {AI_HUB_CLIENT_IDS.map((clientId) => {
              const selected = activeClientId === clientId;
              return (
                <button
                  aria-pressed={selected}
                  className={
                    selected
                      ? 'psb-ai-client-chip psb-ai-client-chip--active'
                      : 'psb-ai-client-chip'
                  }
                  data-psb={`ai-tab-${clientId}`}
                  key={clientId}
                  onClick={() => {
                    startTransition(() => {
                      setActiveClientId(clientId);
                    });
                  }}
                  type="button"
                >
                  {copy.clientLabels[clientId]}
                </button>
              );
            })}
          </div>
        ) : null}

        {effectiveTab === 'desktop' &&
        !isServerMode &&
        presetsState.status === 'ready' &&
        activeClientPreset !== undefined ? (
          <div className="psb-ai-meta-row">
            <div className="psb-ai-meta-path">
              <span className="psb-ai-meta-label">{copy.configPathLabel}</span>
              <code className="psb-ai-path-code" data-psb="ai-config-path">
                {activeClientPreset.configPath ?? '—'}
              </code>
            </div>
            <span
              className={
                activeClientPreset.exists === true
                  ? 'psb-ai-badge psb-ai-badge--ok'
                  : 'psb-ai-badge'
              }
              data-psb="ai-config-status"
            >
              {activeClientPreset.configPath === null
                ? copy.configManualBadge
                : activeClientPreset.exists === true
                  ? copy.configFoundBadge
                  : copy.configNewBadge}
            </span>
          </div>
        ) : null}

        {effectiveTab === 'remote' && presetsState.status === 'ready' ? (
          <>
            <div className="psb-ai-meta-row" data-psb="ai-remote-meta">
              <div className="psb-ai-meta-path">
                <span className="psb-ai-meta-label">{copy.remoteEndpointLabel}</span>
                <code className="psb-ai-path-code" data-psb="ai-remote-endpoint">
                  {resolvedRemoteEndpointUrl}
                </code>
              </div>
              <span className="psb-ai-badge" data-psb="ai-remote-transport">
                {copy.remoteTransportLabel}
              </span>
              <span className="psb-ai-badge psb-ai-badge--ok">
                {`${copy.remoteAuthLabel} ${presetsData?.bearerHeaderName ?? 'Authorization'}`}
              </span>
            </div>
            {isRemoteOriginUnset ? (
              <div
                className="psb-ai-feedback psb-ai-feedback--error"
                data-psb="ai-remote-origin-warning"
              >
                {copy.remoteOriginUnsetWarning}
              </div>
            ) : null}
            {activeClientPreset?.remoteConfigMode === 'connector-ui' ? (
              <div className="psb-ai-guide" data-psb="ai-remote-connector-guide">
                {copy.remoteConnectorGuide}
              </div>
            ) : null}
          </>
        ) : null}

        {effectiveTab === 'tokens' ? (
          <div className="psb-ai-tokens" data-psb="ai-tokens-panel">
            <div className="psb-ai-form-grid">
              <div className="psb-ai-field">
                <span id="ai-token-scope-label">{copy.tokenScopeLabel}</span>
                <Select
                  ariaHidden
                  className="psb-ai-sr-mirror"
                  dataPsb="ai-token-scope-select"
                  disabled={readOnly || tokenBusy}
                  id="ai-token-scope"
                  onValueChange={(nextValue) => {
                    setTokenScope(nextValue as McpTokenScopeView);
                  }}
                  options={[
                    { value: 'read-only', label: copy.tokenScopeReadOnly },
                    { value: 'read-write', label: copy.tokenScopeReadWrite },
                  ]}
                  tabIndex={-1}
                  value={tokenScope}
                />
                <div
                  aria-labelledby="ai-token-scope-label"
                  className="psb-ai-seg-strip"
                  ref={tokenScopeGroupRef}
                  role="radiogroup"
                >
                  {(
                    [
                      { id: 'read-only', label: copy.tokenScopeReadOnly },
                      { id: 'read-write', label: copy.tokenScopeReadWrite },
                    ] as const
                  ).map((opt) => (
                    <button
                      aria-checked={tokenScope === opt.id}
                      className={
                        tokenScope === opt.id
                          ? 'psb-ai-seg-strip-btn is-active'
                          : 'psb-ai-seg-strip-btn'
                      }
                      disabled={readOnly || tokenBusy}
                      key={opt.id}
                      onClick={() => {
                        setTokenScope(opt.id);
                      }}
                      role="radio"
                      tabIndex={tokenScope === opt.id ? 0 : -1}
                      type="button"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="psb-ai-field">
                <span id="ai-token-expiry-label">{copy.tokenExpiryLabel}</span>
                <Select
                  ariaHidden
                  className="psb-ai-sr-mirror"
                  dataPsb="ai-token-expiry-select"
                  disabled={readOnly || tokenBusy}
                  id="ai-token-expiry"
                  onValueChange={(nextValue) => {
                    setTokenExpiryPreset(nextValue as TokenExpiryPreset);
                  }}
                  options={TOKEN_EXPIRY_PRESETS.map((preset) => ({
                    value: preset,
                    label:
                      preset === 'never'
                        ? copy.tokenExpiryNever
                        : preset === '7d'
                          ? copy.tokenExpiry7d
                          : preset === '30d'
                            ? copy.tokenExpiry30d
                            : copy.tokenExpiry90d,
                  }))}
                  tabIndex={-1}
                  value={tokenExpiryPreset}
                />
                <div
                  aria-labelledby="ai-token-expiry-label"
                  className="psb-ai-seg-strip"
                  ref={tokenExpiryGroupRef}
                  role="radiogroup"
                >
                  {TOKEN_EXPIRY_PRESETS.map((preset) => {
                    const label =
                      preset === 'never'
                        ? copy.tokenExpiryNever
                        : preset === '7d'
                          ? copy.tokenExpiry7d
                          : preset === '30d'
                            ? copy.tokenExpiry30d
                            : copy.tokenExpiry90d;
                    return (
                      <button
                        aria-checked={tokenExpiryPreset === preset}
                        className={
                          tokenExpiryPreset === preset
                            ? 'psb-ai-seg-strip-btn is-active'
                            : 'psb-ai-seg-strip-btn'
                        }
                        disabled={readOnly || tokenBusy}
                        key={preset}
                        onClick={() => {
                          setTokenExpiryPreset(preset);
                        }}
                        role="radio"
                        tabIndex={tokenExpiryPreset === preset ? 0 : -1}
                        type="button"
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="psb-ai-inline-field">
              <input
                aria-label={copy.tokenLabelField}
                data-psb="ai-token-label-input"
                disabled={readOnly || tokenBusy}
                onChange={(event) => {
                  setTokenLabel(event.target.value);
                  setTokenActionError(null);
                }}
                placeholder={copy.tokenLabelPlaceholder}
                type="text"
                value={tokenLabel}
              />
              <button
                className={tasteDirty ? 'btn btn-sm btn-secondary' : 'btn btn-sm btn-primary'}
                data-psb="ai-issue-token-btn"
                disabled={readOnly || tokenBusy}
                onClick={() => {
                  void handleIssueToken();
                }}
                type="button"
              >
                {tokenBusy ? copy.issuingTokenBtn : copy.issueTokenBtn}
              </button>
            </div>

            {tokenActionError !== null ? (
              <div className="psb-ai-error-box" data-psb="ai-token-error" role="alert">
                <span>{tokenActionError}</span>
              </div>
            ) : null}

            {issuedPlaintextToken !== null ? (
              <div className="psb-ai-token-once" data-psb="ai-token-once" role="status">
                <div className="psb-ai-token-once-head">
                  <span className="psb-ai-badge psb-ai-badge--warn">{copy.tokenOnceNotice}</span>
                  <button
                    className="btn btn-sm btn-secondary"
                    data-psb="ai-copy-token-btn"
                    onClick={() => {
                      void handleCopy('token-once', issuedPlaintextToken);
                    }}
                    type="button"
                  >
                    {copiedId === 'token-once' ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                    <span>{copiedId === 'token-once' ? copy.copiedBtn : copy.copyTokenBtn}</span>
                  </button>
                </div>
                <code className="psb-ai-path-code" data-psb="ai-token-plaintext">
                  {issuedPlaintextToken}
                </code>
              </div>
            ) : null}

            {tokensState.status === 'loading' ? (
              <p className="psb-ai-loading">{copy.loadingPresets}</p>
            ) : tokensState.status === 'error' ? (
              <div className="psb-ai-error-box" role="alert">
                <span>{copy.tokenLoadError}</span>
              </div>
            ) : tokensState.tokens.length === 0 ? (
              <p className="psb-ai-loading" data-psb="ai-token-empty">
                {copy.tokenEmptyHint}
              </p>
            ) : (
              <ul className="psb-ai-token-list" data-psb="ai-token-list">
                {tokensState.tokens.map((item) => (
                  <li className="psb-ai-token-row" data-psb="ai-token-row" key={item.tokenId}>
                    <div className="psb-ai-token-info">
                      <span className="psb-ai-token-name">{item.label}</span>
                      <code className="psb-ai-path-code">
                        {`${copy.tokenPrefixLabel} ${item.prefix}`}
                      </code>
                      <span className="psb-ai-token-meta" data-psb="ai-token-scope-badge">
                        {(item.scope ?? 'read-write') === 'read-only'
                          ? copy.tokenScopeReadOnly
                          : copy.tokenScopeReadWrite}
                      </span>
                      {item.expiresAt !== undefined ? (
                        <span className="psb-ai-token-meta" data-psb="ai-token-expiry">
                          {`${copy.tokenExpiresPrefix} ${formatDate(item.expiresAt) || item.expiresAt.slice(0, 10)}`}
                        </span>
                      ) : null}
                    </div>
                    <div className="psb-ai-token-actions">
                      {item.active ? (
                        <span className="psb-ai-token-state">{copy.tokenActiveBadge}</span>
                      ) : (
                        <span className="psb-ai-badge psb-ai-badge--warn">
                          {item.expired === true ? copy.tokenExpiredBadge : copy.tokenRevokedBadge}
                        </span>
                      )}
                      {item.active ? (
                        <button
                          className="btn btn-sm btn-secondary"
                          data-psb={`ai-revoke-token-${item.tokenId}`}
                          disabled={revokingTokenId === item.tokenId}
                          onClick={() => {
                            void handleRevokeToken(item.tokenId);
                          }}
                          type="button"
                        >
                          {revokingTokenId === item.tokenId
                            ? copy.revokingTokenBtn
                            : copy.revokeTokenBtn}
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : presetsState.status === 'loading' &&
          (effectiveTab === 'desktop' || effectiveTab === 'remote') ? (
          <p className="psb-ai-loading">{copy.loadingPresets}</p>
        ) : presetsState.status === 'error' &&
          (effectiveTab === 'desktop' || effectiveTab === 'remote') ? (
          <div className="psb-ai-error-box" role="alert">
            <span>{copy.loadPresetsFailed}</span>
            <button className="btn btn-sm" onClick={reloadPresets} type="button">
              <RefreshIcon size={14} />
              <span>{copy.retryBtn}</span>
            </button>
          </div>
        ) : effectiveTab === 'bundle' ? (
          <div className="psb-ai-meta-path" data-psb="ai-config-snippet">
            <code>{copy.bundleSummary}</code>
          </div>
        ) : (
          <>
            {presetsState.status === 'error' &&
            (effectiveTab === 'prompt' || effectiveTab === 'cli') ? (
              <div className="psb-ai-error-box" role="alert">
                <span>{copy.loadPresetsFailed}</span>
                <button className="btn btn-sm" onClick={reloadPresets} type="button">
                  <RefreshIcon size={14} />
                  <span>{copy.retryBtn}</span>
                </button>
              </div>
            ) : null}
            <pre className="psb-ai-code-block" data-psb="ai-config-snippet">
              <code>{wizardDisplayCode}</code>
            </pre>
          </>
        )}

        {effectiveTab !== 'tokens' ? (
          <div className="psb-ai-actions">
            <button
              className={tasteDirty ? 'btn btn-secondary' : 'btn btn-primary'}
              data-psb="ai-copy-prompt-btn"
              onClick={() => {
                setActiveTab('prompt');
                void handleCopy('prompt', promptText);
              }}
              type="button"
            >
              {copiedId === 'prompt' ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
              <span>{copiedId === 'prompt' ? copy.copiedBtn : copy.copyPromptBtn}</span>
            </button>

            {effectiveTab === 'desktop' && activeClientCanAutoApply ? (
              <button
                className="btn btn-secondary"
                data-psb="ai-auto-apply-btn"
                disabled={applyState.kind === 'applying'}
                onClick={() => {
                  void handleApply(activeClientId);
                }}
                type="button"
              >
                <SaveIcon size={14} />
                <span>
                  {applyState.kind === 'applying' && applyState.clientId === activeClientId
                    ? copy.writingConfigBtn
                    : copy.writeConfigBtn}
                </span>
              </button>
            ) : null}

            {effectiveTab === 'bundle' ? null : (
              <button
                className="btn btn-secondary"
                data-psb="ai-copy-config-btn"
                onClick={() => {
                  void handleCopy(`config:${effectiveTab}:${activeClientId}`, configSnippetText);
                }}
                type="button"
              >
                {copiedId === `config:${effectiveTab}:${activeClientId}` ? (
                  <CheckIcon size={14} />
                ) : (
                  <CopyIcon size={14} />
                )}
                <span>
                  {copiedId === `config:${effectiveTab}:${activeClientId}`
                    ? copy.copiedBtn
                    : copy.copyConfigBtn}
                </span>
              </button>
            )}

            {effectiveTab === 'bundle' && !isServerMode ? (
              <button
                className="btn btn-secondary"
                data-psb="ai-download-bundle-btn"
                disabled={bundleBusy}
                onClick={() => {
                  void handleDownloadBundle();
                }}
                type="button"
              >
                <DownloadIcon size={14} />
                <span>{bundleBusy ? copy.downloadingBundleBtn : copy.downloadBundleBtn}</span>
              </button>
            ) : null}

            {!isServerMode ? (
              <button
                className="btn btn-secondary"
                data-psb="ai-probe-btn"
                disabled={probeState.kind === 'probing'}
                onClick={() => {
                  void handleProbe();
                }}
                type="button"
              >
                <SearchCheckIcon size={14} />
                <span>{probeState.kind === 'probing' ? copy.probingBtn : copy.probeBtn}</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {copyErrorId !== null ? (
          <p className="psb-ai-feedback psb-ai-feedback--warn" role="status">
            {copy.copyFailedHint}
          </p>
        ) : null}

        {bundleFeedback !== null ? (
          <div
            className={
              bundleFeedback.kind === 'ok'
                ? 'psb-ai-probe-box'
                : 'psb-ai-probe-box psb-ai-probe-box--error'
            }
            data-psb="ai-bundle-feedback"
            role="status"
          >
            {bundleFeedback.message}
          </div>
        ) : null}

        {applyState.kind === 'success' && applyState.clientId === activeClientId ? (
          <div
            className="psb-ai-feedback psb-ai-feedback--ok"
            data-psb="ai-apply-feedback"
            role="status"
          >
            <p className="psb-ai-feedback-title">
              {applyState.payload.createdNew ? copy.applySuccessCreated : copy.applySuccessUpdated}
            </p>
            <p className="psb-ai-feedback-detail">{applyState.payload.configPath}</p>
            {applyState.payload.backupPath !== null ? (
              <p className="psb-ai-feedback-detail">
                {copy.applyBackupLabel} <code>{applyState.payload.backupPath}</code>
              </p>
            ) : null}
            <p className="psb-ai-feedback-tip">{copy.applyRestartTip}</p>
          </div>
        ) : null}

        {applyState.kind === 'error' && applyState.clientId === activeClientId ? (
          <div
            className="psb-ai-feedback psb-ai-feedback--error"
            data-psb="ai-apply-error"
            role="alert"
          >
            {applyState.message}
          </div>
        ) : null}

        {probeState.kind === 'done' ? (
          <div
            className={
              probeState.result.ok ? 'psb-ai-probe-box' : 'psb-ai-probe-box psb-ai-probe-box--error'
            }
            data-psb="ai-probe-result"
            role="status"
          >
            {probeState.result.ok
              ? interpolate(copy.probeSuccessTemplate, {
                  latencyMs: probeState.result.latencyMs,
                  toolCount: probeState.result.toolCount,
                })
              : `${copy.probeFailPrefix}${probeState.result.error ?? ''}`}
          </div>
        ) : probeState.kind === 'error' ? (
          <div
            className="psb-ai-probe-box psb-ai-probe-box--error"
            data-psb="ai-probe-result"
            role="alert"
          >
            {probeState.message}
          </div>
        ) : null}
      </section>

      {isServerMode ? (
        <div className="psb-ai-section" data-psb="ai-hub-audit-slot">
          <section aria-label={copy.auditTitle} className="psb-ai-panel" data-psb="ai-hub-audit">
            <div className="psb-ai-panel-head">
              <h2 className="psb-ai-section-title">{copy.auditTitle}</h2>
              <div className="psb-ai-audit-controls">
                <div
                  {...auditFilterFluid.railProps}
                  aria-label={copy.auditFilterAria}
                  className="psb-ai-seg-group"
                  role="group"
                >
                  {auditFilterFluid.indicator}
                  <button
                    aria-pressed={auditFilter === 'all'}
                    className={`psb-ai-seg-btn${auditFilter === 'all' ? ' psb-ai-seg-btn--active' : ''}`}
                    data-psb="ai-audit-filter-all"
                    onClick={() => {
                      startTransition(() => {
                        handleSelectAuditFilter('all');
                      });
                    }}
                    type="button"
                  >
                    {copy.auditFilterAll}
                  </button>
                  <button
                    aria-pressed={auditFilter === 'blocked'}
                    className={`psb-ai-seg-btn${auditFilter === 'blocked' ? ' psb-ai-seg-btn--active' : ''}`}
                    data-psb="ai-audit-filter-blocked"
                    onClick={() => {
                      startTransition(() => {
                        handleSelectAuditFilter('blocked');
                      });
                    }}
                    type="button"
                  >
                    {copy.auditFilterBlocked}
                  </button>
                </div>
                <button
                  className="btn btn-sm btn-secondary"
                  data-psb="ai-audit-refresh-btn"
                  disabled={auditState.status === 'loading'}
                  onClick={handleReloadAudit}
                  type="button"
                >
                  {copy.auditRefreshBtn}
                </button>
              </div>
            </div>

            {auditState.status === 'loading' ? (
              <p className="psb-ai-guide-line">{copy.auditLoading}</p>
            ) : auditState.status === 'error' ? (
              <div className="psb-ai-error-box" data-psb="ai-audit-error" role="alert">
                <span>{copy.auditLoadError}</span>
                <button
                  className="btn btn-sm btn-secondary"
                  onClick={handleReloadAudit}
                  type="button"
                >
                  {copy.retryBtn}
                </button>
              </div>
            ) : auditState.events.length === 0 ? (
              <p className="psb-ai-guide-line">{copy.auditEmpty}</p>
            ) : (
              <ul className="psb-ai-audit-list" data-psb="ai-audit-list">
                {auditState.events.map((entry, idx) => {
                  const outcome = formatAuditOutcome(entry);
                  const displayTime = formatDateTime(entry.ts, { seconds: true }) || entry.ts;
                  const target = entry.tool ?? entry.method;
                  return (
                    <li
                      className="psb-ai-audit-row"
                      data-psb="ai-audit-row"
                      key={`${entry.ts}-${entry.method}-${String(idx)}`}
                    >
                      <div className="psb-ai-audit-main">
                        {outcome.ok ? (
                          <span className="psb-ai-audit-ok">{outcome.label}</span>
                        ) : (
                          <span className="psb-ai-badge psb-ai-badge--error">{outcome.label}</span>
                        )}
                        <span className="psb-ai-audit-target">{target}</span>
                        <span className="psb-ai-audit-meta">
                          {entry.label ?? copy.auditNoTokenLabel}
                        </span>
                      </div>
                      <div className="psb-ai-audit-sub">
                        <span className="psb-ai-audit-meta">{entry.source}</span>
                        <span className="psb-ai-audit-meta">{String(entry.status)}</span>
                        <span className="psb-ai-audit-meta">{`${String(entry.durationMs)} ms`}</span>
                        <span className="psb-ai-audit-meta">{displayTime}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      ) : null}

      <div className="psb-ai-section" data-psb="ai-hub-taste-slot">
        <section aria-label={copy.tasteTitle} className="psb-ai-panel" data-psb="ai-hub-taste">
          <div className="psb-ai-panel-head">
            <h2 className="psb-ai-section-title">{copy.tasteTitle}</h2>
            {tasteStatus === 'local' ? null : (
              <span
                className={
                  tasteStatus === 'saved'
                    ? 'psb-ai-badge psb-ai-badge--ok'
                    : tasteStatus === 'dirty' || tasteStatus === 'saving'
                      ? 'psb-ai-badge psb-ai-badge--warn'
                      : 'psb-ai-badge psb-ai-badge--error'
                }
                data-psb="ai-taste-status"
                role="status"
              >
                {tasteStatus === 'saved'
                  ? copy.tasteStatusSaved
                  : tasteStatus === 'dirty'
                    ? copy.tasteStatusDirty
                    : tasteStatus === 'saving'
                      ? copy.tasteStatusSaving
                      : copy.tasteStatusError}
              </span>
            )}
          </div>

          <div className="psb-ai-taste-grid">
            <div className="psb-ai-field">
              <span id="taste-spacing-label">{copy.tasteSpacingLabel}</span>
              <Select
                ariaHidden
                className="psb-ai-sr-mirror"
                dataPsb="ai-taste-spacing"
                disabled={readOnly || tasteStatus === 'saving'}
                id="taste-spacing"
                onValueChange={(nextValue) => {
                  setTasteSpacing(nextValue as TasteSpacingPreferenceView);
                  setTasteStatus('dirty');
                  setTasteErrorKind(null);
                }}
                options={TASTE_SPACING_OPTIONS.map((opt) => ({
                  value: opt,
                  label: copy.tasteSpacingOptions[opt],
                }))}
                tabIndex={-1}
                value={tasteSpacing}
              />
              <div
                aria-labelledby="taste-spacing-label"
                className="psb-ai-specimen-grid"
                data-psb="ai-taste-spacing-cards"
                ref={tasteSpacingGroupRef}
                role="radiogroup"
              >
                {TASTE_SPACING_OPTIONS.map((opt) => {
                  const selected = tasteSpacing === opt;
                  return (
                    <button
                      aria-checked={selected}
                      className={
                        selected ? 'psb-ai-specimen-card is-active' : 'psb-ai-specimen-card'
                      }
                      data-psb={`ai-taste-spacing-${opt}`}
                      disabled={readOnly || tasteStatus === 'saving'}
                      key={opt}
                      onClick={() => {
                        setTasteSpacing(opt);
                        setTasteStatus('dirty');
                        setTasteErrorKind(null);
                      }}
                      role="radio"
                      tabIndex={selected ? 0 : -1}
                      type="button"
                    >
                      <TasteSpacingSpecimen value={opt} />
                      <span className="psb-ai-specimen-label">{copy.tasteSpacingOptions[opt]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="psb-ai-field">
              <span id="taste-tone-label">{copy.tasteToneLabel}</span>
              <Select
                ariaHidden
                className="psb-ai-sr-mirror"
                dataPsb="ai-taste-tone"
                disabled={readOnly || tasteStatus === 'saving'}
                id="taste-tone"
                onValueChange={(nextValue) => {
                  setTasteTone(nextValue as TasteTonePreferenceView);
                  setTasteStatus('dirty');
                  setTasteErrorKind(null);
                }}
                options={TASTE_TONE_OPTIONS.map((opt) => ({
                  value: opt,
                  label: copy.tasteToneOptions[opt],
                }))}
                tabIndex={-1}
                value={tasteTone}
              />
              <div
                aria-labelledby="taste-tone-label"
                className="psb-ai-specimen-grid"
                data-psb="ai-taste-tone-cards"
                ref={tasteToneGroupRef}
                role="radiogroup"
              >
                {TASTE_TONE_OPTIONS.map((opt) => {
                  const selected = tasteTone === opt;
                  return (
                    <button
                      aria-checked={selected}
                      className={
                        selected ? 'psb-ai-specimen-card is-active' : 'psb-ai-specimen-card'
                      }
                      data-psb={`ai-taste-tone-${opt}`}
                      disabled={readOnly || tasteStatus === 'saving'}
                      key={opt}
                      onClick={() => {
                        setTasteTone(opt);
                        setTasteStatus('dirty');
                        setTasteErrorKind(null);
                      }}
                      role="radio"
                      tabIndex={selected ? 0 : -1}
                      type="button"
                    >
                      <TasteToneSpecimen value={opt} />
                      <span className="psb-ai-specimen-label">{copy.tasteToneOptions[opt]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="psb-ai-field">
              <span id="taste-voice-label">{copy.tasteVoiceLabel}</span>
              <Select
                ariaHidden
                className="psb-ai-sr-mirror"
                dataPsb="ai-taste-voice"
                disabled={readOnly || tasteStatus === 'saving'}
                id="taste-voice"
                onValueChange={(nextValue) => {
                  setTasteVoice(nextValue as TasteVoicePreferenceView);
                  setTasteStatus('dirty');
                  setTasteErrorKind(null);
                }}
                options={TASTE_VOICE_OPTIONS.map((opt) => ({
                  value: opt,
                  label: copy.tasteVoiceOptions[opt],
                }))}
                tabIndex={-1}
                value={tasteVoice}
              />
              <div
                aria-labelledby="taste-voice-label"
                className="psb-ai-specimen-grid"
                data-psb="ai-taste-voice-cards"
                ref={tasteVoiceGroupRef}
                role="radiogroup"
              >
                {TASTE_VOICE_OPTIONS.map((opt) => {
                  const selected = tasteVoice === opt;
                  return (
                    <button
                      aria-checked={selected}
                      className={
                        selected ? 'psb-ai-specimen-card is-active' : 'psb-ai-specimen-card'
                      }
                      data-psb={`ai-taste-voice-${opt}`}
                      disabled={readOnly || tasteStatus === 'saving'}
                      key={opt}
                      onClick={() => {
                        setTasteVoice(opt);
                        setTasteStatus('dirty');
                        setTasteErrorKind(null);
                      }}
                      role="radio"
                      tabIndex={selected ? 0 : -1}
                      type="button"
                    >
                      <TasteVoiceSpecimen value={opt} />
                      <span className="psb-ai-specimen-label">{copy.tasteVoiceOptions[opt]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="psb-ai-field">
              <span id="taste-watermark-label">{copy.tasteWatermarkLabel}</span>
              <Select
                ariaHidden
                className="psb-ai-sr-mirror"
                dataPsb="ai-taste-watermark"
                disabled={readOnly || tasteStatus === 'saving'}
                id="taste-watermark"
                onValueChange={(nextValue) => {
                  setTasteWatermark(nextValue as TasteWatermarkPreferenceView);
                  setTasteStatus('dirty');
                  setTasteErrorKind(null);
                }}
                options={TASTE_WATERMARK_OPTIONS.map((opt) => ({
                  value: opt,
                  label: copy.tasteWatermarkOptions[opt],
                }))}
                tabIndex={-1}
                value={tasteWatermark}
              />
              <div
                aria-labelledby="taste-watermark-label"
                className="psb-ai-specimen-grid"
                data-psb="ai-taste-watermark-cards"
                ref={tasteWatermarkGroupRef}
                role="radiogroup"
              >
                {TASTE_WATERMARK_OPTIONS.map((opt) => {
                  const selected = tasteWatermark === opt;
                  return (
                    <button
                      aria-checked={selected}
                      className={
                        selected ? 'psb-ai-specimen-card is-active' : 'psb-ai-specimen-card'
                      }
                      data-psb={`ai-taste-watermark-${opt}`}
                      disabled={readOnly || tasteStatus === 'saving'}
                      key={opt}
                      onClick={() => {
                        setTasteWatermark(opt);
                        setTasteStatus('dirty');
                        setTasteErrorKind(null);
                      }}
                      role="radio"
                      tabIndex={selected ? 0 : -1}
                      type="button"
                    >
                      <TasteWatermarkSpecimen value={opt} />
                      <span className="psb-ai-specimen-label">
                        {copy.tasteWatermarkOptions[opt]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="psb-ai-field psb-ai-taste-rules-field">
            <label htmlFor="taste-rules">{copy.tasteRulesLabel}</label>
            <textarea
              data-psb="ai-taste-rules"
              disabled={readOnly || tasteStatus === 'saving'}
              id="taste-rules"
              onChange={(event) => {
                setTasteRulesText(event.target.value);
                setTasteStatus('dirty');
                setTasteErrorKind(null);
              }}
              placeholder={copy.tasteRulesPlaceholder}
              rows={2}
              value={tasteRulesText}
            />
            <div className="psb-ai-taste-foot">
              <button
                className={
                  tasteStatus === 'dirty' ? 'btn btn-sm btn-primary' : 'btn btn-sm btn-secondary'
                }
                data-psb="ai-taste-save-btn"
                disabled={readOnly || tasteStatus === 'saving'}
                onClick={() => {
                  void handleSaveTaste();
                }}
                type="button"
              >
                {tasteStatus === 'saving' ? copy.tasteStatusSaving : copy.tasteSaveBtn}
              </button>
            </div>
          </div>

          {tasteErrorKind !== null ? (
            <div className="psb-ai-error-box" data-psb="ai-taste-error" role="alert">
              <span>{tasteErrorKind === 'load' ? copy.tasteLoadError : copy.tasteSaveError}</span>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
