/**
 * `#/ai`「AI 助手」页（ADR-0103 / ADR-0108）。
 *
 * 1:1 对齐 `_local/ai-collab-ui-prototype` `#view-ai`：
 * 1. 顶部标题、站点状态胶囊与「去页面」跳转按钮；
 * 2. 「安全把关」三档卡片（直接生效 / 分级把关 / 全部暂存）；
 * 3. 「接入向导」四页签（AI 指令 / 桌面端 11 客户端 / 命令行相对 cwd / .mcpb 扩展包）与实时连通自检；
 * 4. 底部「摄影品味档案」表单读取/保存 `.studio/TASTE.md`（间距、暗房色调、文字风格、版权水印、补充偏好）。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';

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

function TierIcon(props: { readonly tier: SafetyTierView }): ReactElement {
  if (props.tier === 'auto') {
    return (
      <svg
        aria-hidden="true"
        fill="none"
        height="16"
        stroke="currentColor"
        strokeWidth="1.8"
        viewBox="0 0 24 24"
        width="16"
      >
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
      </svg>
    );
  }
  if (props.tier === 'tiered') {
    return (
      <svg
        aria-hidden="true"
        fill="none"
        height="16"
        stroke="currentColor"
        strokeWidth="1.8"
        viewBox="0 0 24 24"
        width="16"
      >
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="16"
      stroke="currentColor"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
      width="16"
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
    </svg>
  );
}

function WizardTabIcon(props: { readonly tab: AiHubWizardTabId }): ReactElement {
  switch (props.tab) {
    case 'prompt':
      return (
        <svg
          aria-hidden="true"
          fill="none"
          height="13"
          stroke="currentColor"
          strokeWidth="1.8"
          viewBox="0 0 24 24"
          width="13"
        >
          <path d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5L12 2Z" />
        </svg>
      );
    case 'desktop':
      return (
        <svg
          aria-hidden="true"
          fill="none"
          height="13"
          stroke="currentColor"
          strokeWidth="1.8"
          viewBox="0 0 24 24"
          width="13"
        >
          <rect height="14" rx="2" width="20" x="2" y="3" />
          <line x1="8" x2="16" y1="21" y2="21" />
          <line x1="12" x2="12" y1="17" y2="21" />
        </svg>
      );
    case 'cli':
      return (
        <svg
          aria-hidden="true"
          fill="none"
          height="13"
          stroke="currentColor"
          strokeWidth="1.8"
          viewBox="0 0 24 24"
          width="13"
        >
          <polyline points="4 17 10 11 4 5" />
          <line x1="12" x2="20" y1="19" y2="19" />
        </svg>
      );
    case 'bundle':
      return (
        <svg
          aria-hidden="true"
          fill="none"
          height="13"
          stroke="currentColor"
          strokeWidth="1.8"
          viewBox="0 0 24 24"
          width="13"
        >
          <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
        </svg>
      );
    case 'remote':
      return (
        <svg
          aria-hidden="true"
          fill="none"
          height="13"
          stroke="currentColor"
          strokeWidth="1.8"
          viewBox="0 0 24 24"
          width="13"
        >
          <circle cx="12" cy="12" r="9" />
          <line x1="3.6" x2="20.4" y1="9" y2="9" />
          <line x1="3.6" x2="20.4" y1="15" y2="15" />
          <path d="M12 3a14 14 0 0 1 0 18" />
          <path d="M12 3a14 14 0 0 0 0 18" />
        </svg>
      );
    case 'tokens':
      return (
        <svg
          aria-hidden="true"
          fill="none"
          height="13"
          stroke="currentColor"
          strokeWidth="1.8"
          viewBox="0 0 24 24"
          width="13"
        >
          <circle cx="7.5" cy="15.5" r="4.5" />
          <path d="m21 2-9.6 9.6" />
          <path d="m15.5 7.5 3 3L22 7l-3-3" />
        </svg>
      );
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

  const reloadPresets = useCallback((): void => {
    setPresetsState({ status: 'loading' });
    setReloadSeq((seq) => seq + 1);
  }, []);

  useEffect(() => {
    let alive = true;
    const loadPolicy = (): void => {
      void onboardingClient.getAiPolicy().then((result) => {
        if (!alive) {
          return;
        }
        if (result.ok) {
          setSafetyTier(result.value.safetyTier);
        } else {
          setSafetyTier('tiered');
        }
      });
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
    void props.client.mcpPresets().then((result) => {
      if (!alive) {
        return;
      }
      if (result.ok) {
        setPresetsState({ status: 'ready', data: result.value });
      } else {
        setPresetsState({ status: 'error' });
      }
    });
    return () => {
      alive = false;
    };
  }, [props.client, props.siteContext.projectRoot, reloadSeq]);

  useEffect(() => {
    let alive = true;
    void onboardingClient.getAiPrompt(safetyTier, uiLang).then((result) => {
      if (!alive) {
        return;
      }
      if (result.ok) {
        setDynamicPrompt(result.value.prompt);
      } else {
        setDynamicPrompt(null);
      }
    });
    return () => {
      alive = false;
    };
  }, [onboardingClient, props.siteContext.projectRoot, safetyTier, uiLang]);

  useEffect(() => {
    let alive = true;
    void tasteClient.getTasteProfile().then((result) => {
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
      setSafetyTier(tier);
      await onboardingClient.setAiPolicy(tier).catch(() => undefined);
    },
    [onboardingClient],
  );

  const handleCopy = useCallback(async (id: string, text: string): Promise<void> => {
    const ok = await copyTextSafe(text);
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
      setApplyState({ kind: 'applying', clientId });
      const result = await props.client.mcpApply(clientId);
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
    void onboardingClient.listMcpTokens().then((result) => {
      if (!alive) {
        return;
      }
      if (result.ok) {
        setTokensState({ status: 'ready', tokens: result.value.tokens });
      } else {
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
    void onboardingClient.listMcpAudit({ limit: 50, filter: auditFilter }).then((result) => {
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
    if (tokenBusy) {
      return;
    }
    const trimmed = tokenLabel.trim();
    if (trimmed.length === 0) {
      setTokenActionError(copy.tokenIssueError);
      return;
    }
    setTokenBusy(true);
    setTokenActionError(null);
    const expiresAt = resolveTokenExpiresAt(tokenExpiryPreset);
    const result = await onboardingClient.issueMcpToken(trimmed, {
      scope: tokenScope,
      ...(expiresAt === undefined ? {} : { expiresAt }),
    });
    setTokenBusy(false);
    if (!result.ok) {
      setTokenActionError(
        result.precondition?.reason === 'token-limit' ? copy.tokenLimitError : copy.tokenIssueError,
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
  }, [
    copy.tokenIssueError,
    copy.tokenLimitError,
    onboardingClient,
    tokenBusy,
    tokenExpiryPreset,
    tokenLabel,
    tokenScope,
  ]);

  const handleRevokeToken = useCallback(
    async (tokenId: string): Promise<void> => {
      if (revokingTokenId !== null) {
        return;
      }
      setRevokingTokenId(tokenId);
      setTokenActionError(null);
      const result = await onboardingClient.revokeMcpToken(tokenId);
      setRevokingTokenId(null);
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
    },
    [copy.tokenRevokeError, onboardingClient, revokingTokenId],
  );

  const handleProbe = useCallback(async (): Promise<void> => {
    if (isServerMode) {
      setProbeState({ kind: 'error', message: copy.probeServerOnly });
      return;
    }
    setProbeState({ kind: 'probing' });
    const result = await onboardingClient.testMcpConnection();
    if (result.ok) {
      setProbeState({ kind: 'done', result: result.value });
      return;
    }
    const reason = result.precondition?.reason ?? result.reason;
    setProbeState({
      kind: 'error',
      message: reason === 'desktop-only' ? copy.probeServerOnly : copy.loadPresetsFailed,
    });
  }, [copy.loadPresetsFailed, copy.probeServerOnly, isServerMode, onboardingClient]);

  const handleDownloadBundle = useCallback(async (): Promise<void> => {
    if (bundleBusy) {
      return;
    }
    setBundleBusy(true);
    setBundleFeedback(null);
    const result = await onboardingClient.downloadMcpBundle();
    setBundleBusy(false);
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
        URL.revokeObjectURL(objectUrl);
      }
    }
    setBundleFeedback({ kind: 'ok', message: copy.bundleDownloaded });
  }, [bundleBusy, copy.bundleDownloaded, copy.bundleFailed, onboardingClient]);

  const handleSaveTaste = useCallback(async (): Promise<void> => {
    if (tasteStatus === 'saving') {
      return;
    }
    setTasteStatus('saving');
    setTasteErrorKind(null);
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
  }, [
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

  const statsText = interpolate(copy.siteStatsTemplate, {
    siteName: props.siteContext.siteName,
    assets: props.siteContext.assetCount,
    works: props.siteContext.workCount,
    pages: props.siteContext.pageCount,
  });

  return (
    <div className="psb-ai-hub" data-psb="ai-hub-page">
      <header className="psb-ai-header">
        <div className="psb-ai-header-main">
          <h1 className="psb-ai-title">{copy.pageTitle}</h1>
          <div className="psb-ai-site-pill" data-psb="ai-hub-site-stats">
            <span aria-hidden="true" className="status-dot" />
            <span>{statsText}</span>
          </div>
        </div>
        <a
          className="btn btn-sm btn-secondary"
          data-psb="ai-jump-pages"
          href={routeToHash('pages')}
        >
          <svg
            aria-hidden="true"
            fill="none"
            height="14"
            stroke="currentColor"
            strokeWidth="1.8"
            viewBox="0 0 24 24"
            width="14"
          >
            <polyline points="9 18 15 12 9 6" />
          </svg>
          <span>{copy.goPagesBtn}</span>
        </a>
      </header>

      <section aria-label={copy.safetyTitle} className="psb-ai-panel" data-psb="ai-hub-safety">
        <div className="psb-ai-panel-head">
          <h2 className="psb-ai-section-title">{copy.safetyTitle}</h2>
        </div>

        <div className="psb-ai-tier-grid" role="radiogroup" aria-label={copy.safetyTitle}>
          {copy.tiers.map((tier) => {
            const active = safetyTier === tier.id;
            return (
              <button
                aria-checked={active}
                className={active ? 'psb-ai-tier-btn psb-ai-tier-btn--active' : 'psb-ai-tier-btn'}
                data-psb={`ai-tier-${tier.id}`}
                data-tier={tier.id}
                key={tier.id}
                onClick={() => {
                  void handleSelectTier(tier.id);
                }}
                role="radio"
                type="button"
              >
                <span className="psb-ai-tier-icon">
                  <TierIcon tier={tier.id} />
                </span>
                <span className="psb-ai-tier-body">
                  <span className="psb-ai-tier-title">{tier.title}</span>
                  <span className="psb-ai-tier-sub">{tier.sub}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section aria-label={copy.wizardTitle} className="psb-ai-panel" data-psb="ai-hub-connect">
        <div className="psb-ai-panel-head">
          <h2 className="psb-ai-section-title">{copy.wizardTitle}</h2>
          <div aria-label={copy.wizardTitle} className="psb-ai-seg-group" role="tablist">
            {visibleTabs.map((tabId) => {
              const selected = effectiveTab === tabId;
              return (
                <button
                  aria-selected={selected}
                  className={selected ? 'psb-ai-seg-btn psb-ai-seg-btn--active' : 'psb-ai-seg-btn'}
                  data-psb={`ai-wizard-tab-${tabId}`}
                  key={tabId}
                  onClick={() => {
                    setActiveTab(tabId);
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

        {effectiveTab === 'desktop' || effectiveTab === 'remote' ? (
          <div className="psb-ai-clients" data-psb="ai-client-selector">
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
                    setActiveClientId(clientId);
                  }}
                  type="button"
                >
                  {copy.clientLabels[clientId]}
                </button>
              );
            })}
          </div>
        ) : null}

        <p className="psb-ai-guide-line" data-psb="ai-wizard-guide">
          {wizardGuideLine}
        </p>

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
                <label htmlFor="ai-token-scope">{copy.tokenScopeLabel}</label>
                <select
                  data-psb="ai-token-scope-select"
                  id="ai-token-scope"
                  onChange={(event) => {
                    setTokenScope(event.target.value as McpTokenScopeView);
                  }}
                  value={tokenScope}
                >
                  <option value="read-only">{copy.tokenScopeReadOnly}</option>
                  <option value="read-write">{copy.tokenScopeReadWrite}</option>
                </select>
              </div>
              <div className="psb-ai-field">
                <label htmlFor="ai-token-expiry">{copy.tokenExpiryLabel}</label>
                <select
                  data-psb="ai-token-expiry-select"
                  id="ai-token-expiry"
                  onChange={(event) => {
                    setTokenExpiryPreset(event.target.value as TokenExpiryPreset);
                  }}
                  value={tokenExpiryPreset}
                >
                  {TOKEN_EXPIRY_PRESETS.map((preset) => (
                    <option key={preset} value={preset}>
                      {preset === 'never'
                        ? copy.tokenExpiryNever
                        : preset === '7d'
                          ? copy.tokenExpiry7d
                          : preset === '30d'
                            ? copy.tokenExpiry30d
                            : copy.tokenExpiry90d}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="psb-ai-inline-field">
              <input
                aria-label={copy.tokenLabelField}
                data-psb="ai-token-label-input"
                onChange={(event) => {
                  setTokenLabel(event.target.value);
                  setTokenActionError(null);
                }}
                placeholder={copy.tokenLabelPlaceholder}
                type="text"
                value={tokenLabel}
              />
              <button
                className="btn btn-sm btn-primary"
                data-psb="ai-issue-token-btn"
                disabled={tokenBusy}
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
                    {copiedId === 'token-once' ? copy.copiedBtn : copy.copyTokenBtn}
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
                      <span className="psb-ai-badge" data-psb="ai-token-scope-badge">
                        {(item.scope ?? 'read-write') === 'read-only'
                          ? copy.tokenScopeReadOnly
                          : copy.tokenScopeReadWrite}
                      </span>
                      {item.expiresAt !== undefined ? (
                        <span className="psb-ai-badge" data-psb="ai-token-expiry">
                          {`${copy.tokenExpiresPrefix} ${item.expiresAt.slice(0, 10)}`}
                        </span>
                      ) : null}
                    </div>
                    <div className="psb-ai-token-actions">
                      <span
                        className={item.active ? 'psb-ai-badge psb-ai-badge--ok' : 'psb-ai-badge'}
                      >
                        {item.active
                          ? copy.tokenActiveBadge
                          : item.expired === true
                            ? copy.tokenExpiredBadge
                            : copy.tokenRevokedBadge}
                      </span>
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
              <svg
                aria-hidden="true"
                fill="none"
                height="13"
                stroke="currentColor"
                strokeWidth="1.8"
                viewBox="0 0 24 24"
                width="13"
              >
                <polyline points="23 4 23 10 17 10" />
                <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
              </svg>
              <span>{copy.retryBtn}</span>
            </button>
          </div>
        ) : effectiveTab === 'bundle' ? (
          <div className="psb-ai-meta-path" data-psb="ai-config-snippet">
            <code>{copy.bundleSummary}</code>
          </div>
        ) : (
          <pre className="psb-ai-code-block" data-psb="ai-config-snippet">
            <code>{wizardDisplayCode}</code>
          </pre>
        )}

        {effectiveTab !== 'tokens' ? (
          <div className="psb-ai-actions">
            <button
              className="btn btn-primary"
              data-psb="ai-copy-prompt-btn"
              onClick={() => {
                setActiveTab('prompt');
                void handleCopy('prompt', promptText);
              }}
              type="button"
            >
              <svg
                aria-hidden="true"
                fill="none"
                height="14"
                stroke="currentColor"
                strokeWidth="1.8"
                viewBox="0 0 24 24"
                width="14"
              >
                <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
                <rect height="4" rx="1" ry="1" width="8" x="8" y="2" />
              </svg>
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
                <svg
                  aria-hidden="true"
                  fill="none"
                  height="14"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  viewBox="0 0 24 24"
                  width="14"
                >
                  <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                  <polyline points="17 21 17 13 7 13 7 21" />
                  <polyline points="7 3 7 8 15 8" />
                </svg>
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
                <svg
                  aria-hidden="true"
                  fill="none"
                  height="14"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  viewBox="0 0 24 24"
                  width="14"
                >
                  <rect height="13" rx="2" width="13" x="9" y="9" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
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
                <svg
                  aria-hidden="true"
                  fill="none"
                  height="14"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  viewBox="0 0 24 24"
                  width="14"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" x2="12" y1="15" y2="3" />
                </svg>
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
                <svg
                  aria-hidden="true"
                  fill="none"
                  height="14"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  viewBox="0 0 24 24"
                  width="14"
                >
                  <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
                </svg>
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
                <div aria-label={copy.auditFilterAria} className="psb-ai-seg-group" role="group">
                  <button
                    aria-pressed={auditFilter === 'all'}
                    className={`psb-ai-seg-btn${auditFilter === 'all' ? ' psb-ai-seg-btn--active' : ''}`}
                    data-psb="ai-audit-filter-all"
                    onClick={() => {
                      handleSelectAuditFilter('all');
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
                      handleSelectAuditFilter('blocked');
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
                  const displayTime = entry.ts.replace('T', ' ').slice(0, 19);
                  const target = entry.tool ?? entry.method;
                  return (
                    <li
                      className="psb-ai-audit-row"
                      data-psb="ai-audit-row"
                      key={`${entry.ts}-${entry.method}-${String(idx)}`}
                    >
                      <div className="psb-ai-audit-main">
                        <span
                          className={`psb-ai-badge ${outcome.ok ? 'psb-ai-badge--ok' : 'psb-ai-badge--error'}`}
                        >
                          {outcome.label}
                        </span>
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

          <div className="psb-ai-form-grid">
            <div className="psb-ai-field">
              <label htmlFor="taste-spacing">{copy.tasteSpacingLabel}</label>
              <select
                data-psb="ai-taste-spacing"
                id="taste-spacing"
                onChange={(event) => {
                  setTasteSpacing(event.target.value as TasteSpacingPreferenceView);
                  setTasteStatus('dirty');
                  setTasteErrorKind(null);
                }}
                value={tasteSpacing}
              >
                {TASTE_SPACING_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {copy.tasteSpacingOptions[opt]}
                  </option>
                ))}
              </select>
            </div>

            <div className="psb-ai-field">
              <label htmlFor="taste-tone">{copy.tasteToneLabel}</label>
              <select
                data-psb="ai-taste-tone"
                id="taste-tone"
                onChange={(event) => {
                  setTasteTone(event.target.value as TasteTonePreferenceView);
                  setTasteStatus('dirty');
                  setTasteErrorKind(null);
                }}
                value={tasteTone}
              >
                {TASTE_TONE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {copy.tasteToneOptions[opt]}
                  </option>
                ))}
              </select>
            </div>

            <div className="psb-ai-field">
              <label htmlFor="taste-voice">{copy.tasteVoiceLabel}</label>
              <select
                data-psb="ai-taste-voice"
                id="taste-voice"
                onChange={(event) => {
                  setTasteVoice(event.target.value as TasteVoicePreferenceView);
                  setTasteStatus('dirty');
                  setTasteErrorKind(null);
                }}
                value={tasteVoice}
              >
                {TASTE_VOICE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {copy.tasteVoiceOptions[opt]}
                  </option>
                ))}
              </select>
            </div>

            <div className="psb-ai-field">
              <label htmlFor="taste-watermark">{copy.tasteWatermarkLabel}</label>
              <select
                data-psb="ai-taste-watermark"
                id="taste-watermark"
                onChange={(event) => {
                  setTasteWatermark(event.target.value as TasteWatermarkPreferenceView);
                  setTasteStatus('dirty');
                  setTasteErrorKind(null);
                }}
                value={tasteWatermark}
              >
                {TASTE_WATERMARK_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {copy.tasteWatermarkOptions[opt]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="psb-ai-field">
            <label htmlFor="taste-rules">{copy.tasteRulesLabel}</label>
            <div className="psb-ai-inline-field">
              <input
                data-psb="ai-taste-rules"
                id="taste-rules"
                onChange={(event) => {
                  setTasteRulesText(event.target.value);
                  setTasteStatus('dirty');
                  setTasteErrorKind(null);
                }}
                placeholder={copy.tasteRulesPlaceholder}
                type="text"
                value={tasteRulesText}
              />
              <button
                className="btn btn-sm btn-primary"
                data-psb="ai-taste-save-btn"
                disabled={tasteStatus === 'saving'}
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
