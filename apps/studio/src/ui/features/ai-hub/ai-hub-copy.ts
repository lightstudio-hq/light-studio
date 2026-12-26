/**
 * `#/ai`「AI 助手」四语词典（ADR-0103 / ADR-0108）。
 *
 * 严格约束：
 * - 四语词典隔离在 `features/ai-hub/` 内，不触碰并行线文件；
 * - 零括号、零长篇说明墙、零工程黑话；
 * - 所有按钮文案简洁直观（中文按钮 <= 8 字）。
 */

import type { Locale } from '../../i18n/locale-store.js';
import type { SafetyTierView } from '../../data/onboarding-client.js';
import type {
  TasteSpacingPreferenceView,
  TasteTonePreferenceView,
  TasteVoicePreferenceView,
  TasteWatermarkPreferenceView,
} from '../../data/taste-client.js';

export type AiHubClientId =
  | 'claude-desktop'
  | 'cursor'
  | 'windsurf'
  | 'codex'
  | 'claude-code'
  | 'antigravity'
  | 'vscode'
  | 'trae'
  | 'cherry-studio'
  | 'chatbox'
  | 'jan';

export const AI_HUB_CLIENT_IDS: readonly AiHubClientId[] = [
  'claude-desktop',
  'cursor',
  'windsurf',
  'codex',
  'claude-code',
  'antigravity',
  'vscode',
  'trae',
  'cherry-studio',
  'chatbox',
  'jan',
];

export type AiHubWizardTabId = 'prompt' | 'desktop' | 'cli' | 'bundle' | 'remote' | 'tokens';
export type AiHubClientTabId = AiHubClientId | 'generic';

export interface AiHubWishCard {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly prompt: string;
}

export interface AiHubSiteContext {
  readonly siteName: string;
  readonly projectRoot: string;
  readonly assetCount: number;
  readonly workCount: number;
  readonly collectionCount: number;
  readonly pageCount: number;
  readonly styleFamilyId: string | null;
  readonly locales: readonly string[];
}

export interface AiHubTierMeta {
  readonly id: SafetyTierView;
  readonly title: string;
  readonly sub: string;
}

export interface AiHubQuickStep {
  readonly num: string;
  readonly text: string;
}

export interface AiHubCopy {
  readonly navLabel: string;
  readonly pageTitle: string;
  readonly pageSubtitle: string;
  readonly pageSubtitleServer: string;
  readonly quickStepsDesktop: readonly AiHubQuickStep[];
  readonly quickStepsServer: readonly AiHubQuickStep[];
  readonly goPagesBtn: string;
  readonly siteStatsTemplate: string;
  readonly safetyTitle: string;
  readonly tierRecommendedBadge: string;
  readonly safetySavedBadge: string;
  readonly tierSaveError: string;
  readonly tiers: readonly AiHubTierMeta[];
  readonly wizardTitle: string;
  readonly tabBadges: Readonly<Record<AiHubWizardTabId, string>>;
  readonly tabs: Readonly<Record<AiHubWizardTabId, string>>;
  readonly promptGuide: string;
  readonly promptGuideServer: string;
  readonly desktopGuide: string;
  readonly desktopManualGuide: string;
  readonly cliGuide: string;
  readonly bundleGuide: string;
  readonly remoteGuide: string;
  readonly tokensGuide: string;
  readonly bundleSummary: string;
  readonly copyPromptBtn: string;
  readonly writeConfigBtn: string;
  readonly writingConfigBtn: string;
  readonly copyConfigBtn: string;
  readonly copiedBtn: string;
  readonly probeBtn: string;
  readonly probingBtn: string;
  readonly downloadBundleBtn: string;
  readonly downloadingBundleBtn: string;
  readonly remoteEndpointLabel: string;
  readonly remoteAuthLabel: string;
  readonly remoteTransportLabel: string;
  readonly remoteOriginUnsetWarning: string;
  readonly remoteConnectorGuide: string;
  readonly tokenLabelField: string;
  readonly tokenLabelPlaceholder: string;
  readonly tokenScopeLabel: string;
  readonly tokenScopeReadOnly: string;
  readonly tokenScopeReadWrite: string;
  readonly tokenExpiryLabel: string;
  readonly tokenExpiryNever: string;
  readonly tokenExpiry7d: string;
  readonly tokenExpiry30d: string;
  readonly tokenExpiry90d: string;
  readonly tokenExpiredBadge: string;
  readonly tokenExpiresPrefix: string;
  readonly tokenLimitError: string;
  readonly issueTokenBtn: string;
  readonly issuingTokenBtn: string;
  readonly copyTokenBtn: string;
  readonly revokeTokenBtn: string;
  readonly revokingTokenBtn: string;
  readonly tokenOnceNotice: string;
  readonly tokenActiveBadge: string;
  readonly tokenRevokedBadge: string;
  readonly tokenEmptyHint: string;
  readonly tokenLoadError: string;
  readonly tokenIssueError: string;
  readonly tokenRevokeError: string;
  readonly tokenPrefixLabel: string;
  readonly auditTitle: string;
  readonly auditFilterAria: string;
  readonly auditFilterAll: string;
  readonly auditFilterBlocked: string;
  readonly auditRefreshBtn: string;
  readonly auditLoading: string;
  readonly auditEmpty: string;
  readonly auditLoadError: string;
  readonly auditNoTokenLabel: string;
  readonly auditOutcomeOk: string;
  readonly auditOutcomeAuthFailed: string;
  readonly auditOutcomeAuthLocked: string;
  readonly auditOutcomeRateLimited: string;
  readonly auditOutcomeScopeDenied: string;
  readonly auditOutcomeInvalidSession: string;
  readonly auditOutcomePayloadTooLarge: string;
  readonly auditOutcomeInvalidRequest: string;
  readonly auditOutcomeRpcError: string;
  readonly auditOutcomeToolError: string;
  readonly auditOutcomeOther: string;
  readonly retryBtn: string;
  readonly loadingPresets: string;
  readonly loadPresetsFailed: string;
  readonly serverModeHint: string;
  readonly configPathLabel: string;
  readonly configFoundBadge: string;
  readonly configNewBadge: string;
  readonly configManualBadge: string;
  readonly applySuccessCreated: string;
  readonly applySuccessUpdated: string;
  readonly applyBackupLabel: string;
  readonly applyRestartTip: string;
  readonly applyInvalidFileError: string;
  readonly applyDesktopOnlyError: string;
  readonly applyManualOnlyError: string;
  readonly applyGenericError: string;
  readonly copyFailedHint: string;
  readonly probeSuccessTemplate: string;
  readonly probeFailPrefix: string;
  readonly probeServerOnly: string;
  readonly bundleDownloaded: string;
  readonly bundleFailed: string;
  readonly tasteTitle: string;
  readonly tasteStatusLocal: string;
  readonly tasteStatusDirty: string;
  readonly tasteStatusSaving: string;
  readonly tasteStatusSaved: string;
  readonly tasteStatusError: string;
  readonly tasteSpacingLabel: string;
  readonly tasteSpacingOptions: Readonly<Record<TasteSpacingPreferenceView, string>>;
  readonly tasteToneLabel: string;
  readonly tasteToneOptions: Readonly<Record<TasteTonePreferenceView, string>>;
  readonly tasteVoiceLabel: string;
  readonly tasteVoiceOptions: Readonly<Record<TasteVoicePreferenceView, string>>;
  readonly tasteWatermarkLabel: string;
  readonly tasteWatermarkOptions: Readonly<Record<TasteWatermarkPreferenceView, string>>;
  readonly tasteRulesLabel: string;
  readonly tasteRulesPlaceholder: string;
  readonly tasteSaveBtn: string;
  readonly tasteLoadError: string;
  readonly tasteSaveError: string;
  readonly clientLabels: Readonly<Record<AiHubClientId, string>>;
  readonly buildFallbackPromptRemote: (endpoint: string, tierTitle: string) => string;
  readonly buildFallbackPromptDesktop: (
    entryCmd: string,
    cliCmd: string,
    tierTitle: string,
  ) => string;
  readonly buildWishes: (site: AiHubSiteContext) => readonly AiHubWishCard[];
}

const ZH_CN: AiHubCopy = {
  navLabel: 'AI 助手',
  pageTitle: 'AI 助手',
  pageSubtitle: '把本机 AI 助手接入工作台，用对话整理照片、挑选模板与编排页面。',
  pageSubtitleServer: '签发独立访问令牌，让远程 AI 客户端安全整理照片与编排当前站点。',
  quickStepsDesktop: [
    { num: '01', text: '选把关方式' },
    { num: '02', text: '任选一种接入' },
    { num: '03', text: '检测连通开聊' },
  ],
  quickStepsServer: [
    { num: '01', text: '选把关方式' },
    { num: '02', text: '签发访问令牌' },
    { num: '03', text: '交给远程 AI' },
  ],
  goPagesBtn: '去页面',
  siteStatsTemplate: '{siteName} · {assets} 张照片 · {works} 件作品 · {pages} 个页面',
  safetyTitle: '安全把关',
  tierRecommendedBadge: '推荐',
  safetySavedBadge: '已生效',
  tierSaveError: '切换安全把关级别失败，已恢复原设置',
  tiers: [
    { id: 'auto', title: '直接生效', sub: '改动立即写入当前站点，适合快速试错。' },
    { id: 'tiered', title: '分级把关', sub: '改字换图直接生效，换风格或删页先入提案箱。' },
    { id: 'staging', title: '全部暂存', sub: '每次改动都先入提案箱，确认后才写入站点。' },
  ],
  wizardTitle: '接入向导',
  tabBadges: {
    prompt: '新手首选',
    desktop: '一键写入',
    cli: '终端常用',
    bundle: '插件导入',
    remote: '远程直连',
    tokens: '令牌管理',
  },
  tabs: {
    prompt: 'AI 指令',
    desktop: '桌面端',
    cli: '命令行',
    bundle: '扩展包',
    remote: '远程接口',
    tokens: '访问令牌',
  },
  promptGuide: '已在用 Claude、Cursor 等对话时选此项，复制指令发给 AI 即可自动备份并接入。',
  promptGuideServer: '已在和远程 AI 对话时，先签发访问令牌，再把下方指令与令牌一并发给它。',
  desktopGuide: '已安装桌面 AI 软件时选对应客户端点写入配置，自动跟随当前站点，重启生效。',
  desktopManualGuide: '该客户端暂不支持自动写入，点击复制配置后粘贴到其扩展工具设置页即可。',
  cliGuide: '习惯命令行或多站点切换时，在站点目录运行下方命令即可，挪动目录不失效。',
  bundleGuide: '客户端支持扩展包时，下载下方文件并拖入或导入客户端即可一步完成接入。',
  remoteGuide: '需外部客户端直连本服务器时，先签发令牌，再复制配置替换其中的令牌占位符。',
  tokensGuide: '按设备或客户端签发独立权限与有效期，明文仅展示一次，不用时随时吊销。',
  bundleSummary: '桌面一键扩展包 · light-studio.mcpb',
  copyPromptBtn: '复制接入指令',
  writeConfigBtn: '写入配置',
  writingConfigBtn: '正在写入',
  copyConfigBtn: '复制配置',
  copiedBtn: '已复制',
  probeBtn: '检测连通',
  probingBtn: '正在检测',
  downloadBundleBtn: '下载扩展包',
  downloadingBundleBtn: '正在下载',
  remoteEndpointLabel: '远程地址',
  remoteAuthLabel: '验证请求头',
  remoteTransportLabel: '远程安全接口',
  remoteOriginUnsetWarning:
    '服务端尚未设置公网后台地址，当前已按浏览器访问地址自动补全；若经反向代理访问，请在服务端配置中填写公网后台地址。',
  remoteConnectorGuide:
    '此客户端的远程接入建议在设置里的自定义连接器面板填写上方远程地址与令牌，或在配置文件中粘贴下方配置。',
  tokenLabelField: '令牌用途',
  tokenLabelPlaceholder: '例如 Cursor 或 Claude',
  tokenScopeLabel: '权限',
  tokenScopeReadOnly: '只读',
  tokenScopeReadWrite: '可写',
  tokenExpiryLabel: '有效期',
  tokenExpiryNever: '永不过期',
  tokenExpiry7d: '7 天',
  tokenExpiry30d: '30 天',
  tokenExpiry90d: '90 天',
  tokenExpiredBadge: '已过期',
  tokenExpiresPrefix: '到期',
  tokenLimitError: '已达活跃令牌上限，请先吊销旧令牌',
  issueTokenBtn: '签发令牌',
  issuingTokenBtn: '正在签发',
  copyTokenBtn: '复制令牌',
  revokeTokenBtn: '吊销',
  revokingTokenBtn: '正在吊销',
  tokenOnceNotice: '仅展示这一次，请立即复制保存',
  tokenActiveBadge: '有效',
  tokenRevokedBadge: '已吊销',
  tokenEmptyHint: '尚未签发访问令牌',
  tokenLoadError: '暂时没读取到访问令牌列表',
  tokenIssueError: '签发令牌失败，请填写有效用途名称',
  tokenRevokeError: '吊销令牌失败，请稍后重试',
  tokenPrefixLabel: '前缀',
  auditTitle: '远程调用日志',
  auditFilterAria: '筛选调用日志',
  auditFilterAll: '全部',
  auditFilterBlocked: '仅异常',
  auditRefreshBtn: '刷新',
  auditLoading: '正在读取调用记录…',
  auditEmpty: '暂无远程调用记录',
  auditLoadError: '暂时没读取到调用记录',
  auditNoTokenLabel: '匿名',
  auditOutcomeOk: '正常',
  auditOutcomeAuthFailed: '访问令牌无效',
  auditOutcomeAuthLocked: '已锁定',
  auditOutcomeRateLimited: '已限流',
  auditOutcomeScopeDenied: '权限拒绝',
  auditOutcomeInvalidSession: '会话失效',
  auditOutcomePayloadTooLarge: '请求过大',
  auditOutcomeInvalidRequest: '格式错误',
  auditOutcomeRpcError: '调用出错',
  auditOutcomeToolError: '工具报错',
  auditOutcomeOther: '异常',
  retryBtn: '重试',
  loadingPresets: '正在准备接入配置…',
  loadPresetsFailed: '暂时没读取到接入配置。',
  serverModeHint: '当前为远程连接模式，请签发独立令牌后从外部客户端接入。',
  configPathLabel: '配置文件',
  configFoundBadge: '将先备份原配置',
  configNewBadge: '将新建配置文件',
  configManualBadge: '手动粘贴配置',
  applySuccessCreated: '已新建配置并完成接入。',
  applySuccessUpdated: '已备份原配置并安全写入。',
  applyBackupLabel: '备份路径：',
  applyRestartTip: '请重启该 AI 软件使新配置生效。',
  applyInvalidFileError: '原配置文件格式损坏，已中止写入且原文件未改。',
  applyDesktopOnlyError: '网页服务器模式不支持自动写入本机配置。',
  applyManualOnlyError: '该客户端需手动复制配置粘贴到设置页。',
  applyGenericError: '写入配置文件失败，请改用复制配置手动粘贴。',
  copyFailedHint: '未能写入剪贴板，请选中上方文本手动复制。',
  probeSuccessTemplate: '连接正常 · 耗时 {latencyMs} 毫秒 · 已就绪 {toolCount} 项工具',
  probeFailPrefix: '连接失败：',
  probeServerOnly: '网页服务器模式不支持本机连通检测。',
  bundleDownloaded: '扩展包已开始下载。',
  bundleFailed: '扩展包下载失败，请稍后重试。',
  tasteTitle: '摄影品味档案',
  tasteStatusLocal: '已存本地',
  tasteStatusDirty: '待保存',
  tasteStatusSaving: '正在保存',
  tasteStatusSaved: '刚刚已保存',
  tasteStatusError: '保存失败',
  tasteSpacingLabel: '画廊留白',
  tasteSpacingOptions: {
    airy: '呼吸感',
    dense: '紧凑',
    spacious: '宽松',
  },
  tasteToneLabel: '暗房色调',
  tasteToneOptions: {
    carbon: '碳黑',
    'warm-slate': '暖灰',
    paper: '纸白',
  },
  tasteVoiceLabel: '文字风格',
  tasteVoiceOptions: {
    restraint: '克制留白',
    narrative: '叙事散文',
    minimal: '极简短句',
  },
  tasteWatermarkLabel: '版权水印',
  tasteWatermarkOptions: {
    none: '无水印',
    corner: '右下极小',
    footer: '底栏角标',
  },
  tasteRulesLabel: '补充偏好',
  tasteRulesPlaceholder: '竖图不强行横裁；中文不加英文副题',
  tasteSaveBtn: '保存',
  tasteLoadError: '暂时没读取到品味档案。',
  tasteSaveError: '保存品味档案失败，请稍后重试。',
  clientLabels: {
    'claude-desktop': 'Claude Desktop',
    cursor: 'Cursor',
    windsurf: 'Windsurf',
    codex: 'Codex CLI',
    'claude-code': 'Claude Code',
    antigravity: 'Antigravity',
    vscode: 'VS Code',
    trae: 'Trae',
    'cherry-studio': 'Cherry Studio',
    chatbox: 'Chatbox',
    jan: 'Jan',
  },
  buildFallbackPromptRemote: (endpoint, tierTitle) =>
    [
      '请帮我把远程摄影工作台接入你的 MCP 工具环境，完成后告诉我检查结果：',
      `1. 远程连接地址：${endpoint}`,
      '2. 连接方式与访问令牌：使用 HTTP POST JSON-RPC 2.0，并在请求头附带 Authorization: Bearer <MCP_TOKEN>',
      '3. 请勿使用本机命令行或宿主目录参数，直接通过远程地址读写当前站点',
      `4. 当前安全把关档位：${tierTitle}`,
      '5. 接入后先调用 tools/list 与 psb_site_overview 确认连通',
    ].join('\n'),
  buildFallbackPromptDesktop: (entryCmd, cliCmd, tierTitle) =>
    [
      '请帮我把本地摄影工作台接入你的工具环境，完成后告诉我检查结果：',
      `1. 全局连接入口：${entryCmd}`,
      '2. 站点定位方式：默认自动跟随工作台当前打开的站点，支持多站点切换，无需写死站点路径',
      `3. 若使用命令行工具，请在目标站点目录内运行 ${cliCmd}`,
      `4. 当前安全把关档位：${tierTitle}`,
      '5. 请按你所在客户端的配置文件位置写入入口，写入前先备份原文件，接入后执行一次连通检查',
    ].join('\n'),
  buildWishes: (site) => [
    {
      id: 'organize-photos',
      title: '整理未归档照片并分好合集',
      summary: '扫描还没做成作品的照片，按拍摄题材与画幅给出合集建议。',
      prompt: `请先只读查看当前活跃摄影站点「${site.siteName}」的概览和全部照片素材，目前共 ${site.assetCount} 张照片、${site.workCount} 件作品、${site.collectionCount} 个合集，找出还没归档做成作品的照片并给出合集建议。`,
    },
    {
      id: 'curate-home',
      title: '挑选风格匹配的首页板块',
      summary: '按首页场景挑选开场大图、专题导览与精选作品网格。',
      prompt: `请查看「${site.siteName}」的页面列表，当前风格为 ${site.styleFamilyId ?? '默认'}、共 ${site.pageCount} 个页面，从官方板块库里挑选首页开场主视觉与作品网格方案供我选择。`,
    },
  ],
};

const ZH_TW: AiHubCopy = {
  navLabel: 'AI 助手',
  pageTitle: 'AI 助手',
  pageSubtitle: '把本機 AI 助手接入工作台，用對話整理照片、挑選範本與編排頁面。',
  pageSubtitleServer: '簽發獨立存取權杖，讓遠端 AI 用戶端安全整理照片與編排目前站點。',
  quickStepsDesktop: [
    { num: '01', text: '選把關方式' },
    { num: '02', text: '任選一種接入' },
    { num: '03', text: '檢測連通開聊' },
  ],
  quickStepsServer: [
    { num: '01', text: '選把關方式' },
    { num: '02', text: '簽發存取權杖' },
    { num: '03', text: '交給遠端 AI' },
  ],
  goPagesBtn: '去頁面',
  siteStatsTemplate: '{siteName} · {assets} 張照片 · {works} 件作品 · {pages} 個頁面',
  safetyTitle: '安全把關',
  tierRecommendedBadge: '推薦',
  safetySavedBadge: '已生效',
  tierSaveError: '切換安全把關級別失敗，已恢復原設定',
  tiers: [
    { id: 'auto', title: '直接生效', sub: '改動立即寫入目前網站，適合快速試錯。' },
    { id: 'tiered', title: '分級把關', sub: '改字換圖直接生效，換風格或刪頁先入提案箱。' },
    { id: 'staging', title: '全部暫存', sub: '每次改動都先入提案箱，確認後才寫入網站。' },
  ],
  wizardTitle: '接入精靈',
  tabBadges: {
    prompt: '新手首選',
    desktop: '一鍵寫入',
    cli: '終端常用',
    bundle: '外掛匯入',
    remote: '遠端直連',
    tokens: '權杖管理',
  },
  tabs: {
    prompt: 'AI 指令',
    desktop: '桌面端',
    cli: '命令列',
    bundle: '擴充包',
    remote: '遠端介面',
    tokens: '存取權杖',
  },
  promptGuide: '已在用 Claude、Cursor 等對話時選此項，複製指令發給 AI 即可自動備份並接入。',
  promptGuideServer: '已在和遠端 AI 對話時，先簽發存取權杖，再把下方指令與權杖一併發給它。',
  desktopGuide: '已安裝桌面 AI 軟體時選對應客戶端點寫入設定，自動跟隨目前網站，重啟生效。',
  desktopManualGuide: '此用戶端暫不支援自動寫入，點擊複製設定後貼到其擴充工具設定頁即可。',
  cliGuide: '習慣命令列或多站點切換時，在網站目錄執行下方指令即可，搬移資料夾不失效。',
  bundleGuide: '用戶端支援擴充包時，下載下方檔案並拖入或匯入用戶端即可一步完成接入。',
  remoteGuide: '需外部用戶端直連此伺服器時，先簽發權杖，再複製設定替換其中的權杖佔位符。',
  tokensGuide: '依裝置或用戶端簽發獨立權限與有效期，明文僅顯示一次，不用時隨時撤銷。',
  bundleSummary: '桌面一鍵擴充包 · light-studio.mcpb',
  copyPromptBtn: '複製接入指令',
  writeConfigBtn: '寫入設定',
  writingConfigBtn: '正在寫入',
  copyConfigBtn: '複製設定',
  copiedBtn: '已複製',
  probeBtn: '檢測連通',
  probingBtn: '正在檢測',
  downloadBundleBtn: '下載擴充包',
  downloadingBundleBtn: '正在下載',
  remoteEndpointLabel: '遠端位址',
  remoteAuthLabel: '驗證標頭',
  remoteTransportLabel: 'HTTP JSON-RPC',
  remoteOriginUnsetWarning:
    '伺服端尚未設定 PSB_ADMIN_ORIGIN，目前已依瀏覽器存取位址自動補全遠端接取位址；若經反向代理存取，請在伺服端環境變數中設定 PSB_ADMIN_ORIGIN。',
  remoteConnectorGuide:
    '此用戶端的遠端接取建議在設定中的自訂連接器面板填寫上方遠端位址與權杖，或在設定檔中貼上下方設定。',
  tokenLabelField: '權杖用途',
  tokenLabelPlaceholder: '例如 Cursor 或 Claude',
  tokenScopeLabel: '權限',
  tokenScopeReadOnly: '唯讀',
  tokenScopeReadWrite: '可寫',
  tokenExpiryLabel: '有效期',
  tokenExpiryNever: '永不過期',
  tokenExpiry7d: '7 天',
  tokenExpiry30d: '30 天',
  tokenExpiry90d: '90 天',
  tokenExpiredBadge: '已過期',
  tokenExpiresPrefix: '到期',
  tokenLimitError: '已達活躍權杖上限，請先撤銷舊權杖',
  issueTokenBtn: '簽發權杖',
  issuingTokenBtn: '正在簽發',
  copyTokenBtn: '複製權杖',
  revokeTokenBtn: '撤銷',
  revokingTokenBtn: '正在撤銷',
  tokenOnceNotice: '僅顯示這一次，請立即複製儲存',
  tokenActiveBadge: '有效',
  tokenRevokedBadge: '已撤銷',
  tokenEmptyHint: '尚未簽發存取權杖',
  tokenLoadError: '暫時無法讀取存取權杖清單',
  tokenIssueError: '簽發權杖失敗，請填寫有效用途名稱',
  tokenRevokeError: '撤銷權杖失敗，請稍後重試',
  tokenPrefixLabel: '前綴',
  auditTitle: '遠端呼叫紀錄',
  auditFilterAria: '篩選呼叫紀錄',
  auditFilterAll: '全部',
  auditFilterBlocked: '僅異常',
  auditRefreshBtn: '重新整理',
  auditLoading: '正在讀取呼叫紀錄…',
  auditEmpty: '暫無遠端呼叫紀錄',
  auditLoadError: '暫時無法讀取呼叫紀錄',
  auditNoTokenLabel: '匿名',
  auditOutcomeOk: '正常',
  auditOutcomeAuthFailed: '權杖無效',
  auditOutcomeAuthLocked: '已鎖定',
  auditOutcomeRateLimited: '已限流',
  auditOutcomeScopeDenied: '權限拒絕',
  auditOutcomeInvalidSession: '工作階段失效',
  auditOutcomePayloadTooLarge: '請求過大',
  auditOutcomeInvalidRequest: '格式錯誤',
  auditOutcomeRpcError: '呼叫出錯',
  auditOutcomeToolError: '工具出錯',
  auditOutcomeOther: '異常',
  retryBtn: '重試',
  loadingPresets: '正在準備接入設定…',
  loadPresetsFailed: '暫時無法讀取接入設定。',
  serverModeHint: '目前為遠端連線模式，請簽發獨立權杖後從外部用戶端接入。',
  configPathLabel: '設定檔',
  configFoundBadge: '將先備份原設定',
  configNewBadge: '將新建設定檔',
  configManualBadge: '手動貼上設定',
  applySuccessCreated: '已新建設定並完成接入。',
  applySuccessUpdated: '已備份原設定並安全寫入。',
  applyBackupLabel: '備份路徑：',
  applyRestartTip: '請重新啟動該 AI 軟體使新設定生效。',
  applyInvalidFileError: '原設定檔格式損壞，已中止寫入且原檔未動。',
  applyDesktopOnlyError: '網頁伺服器模式不支援自動寫入本機設定。',
  applyManualOnlyError: '此用戶端需手動複製設定貼到設定頁。',
  applyGenericError: '寫入設定檔失敗，請改用複製設定手動貼上。',
  copyFailedHint: '未能寫入剪貼簿，請選取上方文字手動複製。',
  probeSuccessTemplate: '連線正常 · 耗時 {latencyMs} 毫秒 · 已就緒 {toolCount} 項工具',
  probeFailPrefix: '連線失敗：',
  probeServerOnly: '網頁伺服器模式不支援本機連通檢測。',
  bundleDownloaded: '擴充包已開始下載。',
  bundleFailed: '擴充包下載失敗，請稍後重試。',
  tasteTitle: '攝影品味檔案',
  tasteStatusLocal: '已存本機',
  tasteStatusDirty: '待儲存',
  tasteStatusSaving: '正在儲存',
  tasteStatusSaved: '剛剛已儲存',
  tasteStatusError: '儲存失敗',
  tasteSpacingLabel: '畫廊留白',
  tasteSpacingOptions: {
    airy: '呼吸感',
    dense: '緊湊',
    spacious: '寬鬆',
  },
  tasteToneLabel: '暗房色調',
  tasteToneOptions: {
    carbon: '碳黑',
    'warm-slate': '暖灰',
    paper: '紙白',
  },
  tasteVoiceLabel: '文字風格',
  tasteVoiceOptions: {
    restraint: '克制留白',
    narrative: '敘事散文',
    minimal: '極簡短句',
  },
  tasteWatermarkLabel: '版權浮水印',
  tasteWatermarkOptions: {
    none: '無浮水印',
    corner: '右下極小',
    footer: '底欄角標',
  },
  tasteRulesLabel: '補充偏好',
  tasteRulesPlaceholder: '直圖不強行橫裁；中文不加英文副題',
  tasteSaveBtn: '儲存',
  tasteLoadError: '暫時無法讀取品味檔案。',
  tasteSaveError: '儲存品味檔案失敗，請稍後重試。',
  clientLabels: {
    'claude-desktop': 'Claude Desktop',
    cursor: 'Cursor',
    windsurf: 'Windsurf',
    codex: 'Codex CLI',
    'claude-code': 'Claude Code',
    antigravity: 'Antigravity',
    vscode: 'VS Code',
    trae: 'Trae',
    'cherry-studio': 'Cherry Studio',
    chatbox: 'Chatbox',
    jan: 'Jan',
  },
  buildFallbackPromptRemote: (endpoint, tierTitle) =>
    [
      '請幫我把遠端攝影工作台接入你的 MCP 工具環境，完成後告訴我檢查結果：',
      `1. 遠端連線位址：${endpoint}`,
      '2. 連線方式與權杖：使用 HTTP POST JSON-RPC 2.0，並在請求標頭附帶 Authorization: Bearer <MCP_TOKEN>',
      '3. 請勿使用本機命令列或宿主目錄參數，直接透過遠端位址讀寫目前站點',
      `4. 目前安全把關檔位：${tierTitle}`,
      '5. 接入後先呼叫 tools/list 與 psb_site_overview 確認連通',
    ].join('\n'),
  buildFallbackPromptDesktop: (entryCmd, cliCmd, tierTitle) =>
    [
      '請幫我把本機攝影工作台接入你的工具環境，完成後告訴我檢查結果：',
      `1. 全域連線入口：${entryCmd}`,
      '2. 站點定位方式：預設自動跟隨工作台目前開啟的站點，支援多站點切換，無需寫死站點路徑',
      `3. 若使用命令列工具，請在目標站點目錄內執行 ${cliCmd}`,
      `4. 目前安全把關檔位：${tierTitle}`,
      '5. 請依你所在用戶端的設定檔位置寫入入口，寫入前先備份原檔案，接入後執行一次連通檢查',
    ].join('\n'),
  buildWishes: (site) => [
    {
      id: 'organize-photos',
      title: '整理未歸檔照片並分好合集',
      summary: '掃描還沒做成作品的照片，依拍攝題材與畫幅給出分組建議。',
      prompt: `請先唯讀查看目前活躍攝影站點「${site.siteName}」的概覽與全部照片素材，目前共 ${site.assetCount} 張照片、${site.workCount} 件作品、${site.collectionCount} 個合集，找出還沒歸檔做成作品的照片並給出合集建議。`,
    },
    {
      id: 'curate-home',
      title: '挑選風格相符的首頁板塊',
      summary: '依首頁情境挑選開場大圖、專題導覽與精選作品網格。',
      prompt: `請查看「${site.siteName}」的頁面清單，目前風格為 ${site.styleFamilyId ?? '預設'}、共 ${site.pageCount} 個頁面，從官方板塊庫裡挑選首頁開場主視覺與作品網格方案供我選擇。`,
    },
  ],
};

const EN: AiHubCopy = {
  navLabel: 'AI Assistant',
  pageTitle: 'AI Assistant',
  pageSubtitle:
    'Connect a local AI assistant to organize photos, pick layouts, and edit pages by chat.',
  pageSubtitleServer:
    'Issue a token so a remote AI client can organize photos, pick layouts, and edit this site.',
  quickStepsDesktop: [
    { num: '01', text: 'Pick safety level' },
    { num: '02', text: 'Choose one setup' },
    { num: '03', text: 'Test link and chat' },
  ],
  quickStepsServer: [
    { num: '01', text: 'Pick safety level' },
    { num: '02', text: 'Issue access token' },
    { num: '03', text: 'Send prompt or config' },
  ],
  goPagesBtn: 'Pages',
  siteStatsTemplate: '{siteName} · {assets} photos · {works} works · {pages} pages',
  safetyTitle: 'Safety Gate',
  tierRecommendedBadge: 'Recommended',
  safetySavedBadge: 'Active',
  tierSaveError: 'Failed to update safety tier. Reverted to previous setting.',
  tiers: [
    {
      id: 'auto',
      title: 'Direct',
      sub: 'Writes AI edits straight to your site for fast iteration.',
    },
    {
      id: 'tiered',
      title: 'Tiered',
      sub: 'Applies small edits right away; major changes pause in Proposals.',
    },
    {
      id: 'staging',
      title: 'Staging',
      sub: 'Holds every AI edit in Proposals until you approve it.',
    },
  ],
  wizardTitle: 'Setup Wizard',
  tabBadges: {
    prompt: 'Easiest',
    desktop: 'One-click',
    cli: 'Terminal',
    bundle: 'Package',
    remote: 'Direct API',
    tokens: 'Credentials',
  },
  tabs: {
    prompt: 'AI Prompt',
    desktop: 'Desktop',
    cli: 'CLI',
    bundle: 'Bundle',
    remote: 'Remote API',
    tokens: 'Tokens',
  },
  promptGuide:
    'Already chatting in Claude or Cursor? Copy and send this prompt to back up and connect automatically.',
  promptGuideServer:
    'Using a remote AI client? Issue a token first, then copy and send this prompt with it.',
  desktopGuide:
    'Pick your installed desktop AI app, click Write Config to follow your active site, then restart it.',
  desktopManualGuide:
    'Manual setup required for this client. Click Copy Config and paste it into its tool settings.',
  cliGuide:
    'For terminal agents or multiple sites, run this command inside your site folder without fixed paths.',
  bundleGuide:
    'If your AI app imports .mcpb packages, click Get Bundle and drag the file into the client.',
  remoteGuide:
    'For direct remote connections, issue a token first, copy a client config, and fill in your token.',
  tokensGuide:
    'Create scoped tokens per device or client. Plaintext shows once and can be revoked anytime.',
  bundleSummary: 'light-studio.mcpb',
  copyPromptBtn: 'Copy Prompt',
  writeConfigBtn: 'Write Config',
  writingConfigBtn: 'Saving',
  copyConfigBtn: 'Copy Config',
  copiedBtn: 'Copied',
  probeBtn: 'Test Link',
  probingBtn: 'Testing',
  downloadBundleBtn: 'Get Bundle',
  downloadingBundleBtn: 'Loading',
  remoteEndpointLabel: 'Endpoint',
  remoteAuthLabel: 'Auth header',
  remoteTransportLabel: 'HTTP JSON-RPC',
  remoteOriginUnsetWarning:
    'PSB_ADMIN_ORIGIN is not configured on the server. The remote endpoint below uses the current browser origin; set PSB_ADMIN_ORIGIN when running behind a reverse proxy.',
  remoteConnectorGuide:
    'For this client, add the remote endpoint and bearer token in its custom connector settings panel, or paste the snippet below into the config file.',
  tokenLabelField: 'Token label',
  tokenLabelPlaceholder: 'Cursor or Claude',
  tokenScopeLabel: 'Scope',
  tokenScopeReadOnly: 'Read only',
  tokenScopeReadWrite: 'Read write',
  tokenExpiryLabel: 'Expiry',
  tokenExpiryNever: 'Never',
  tokenExpiry7d: '7 days',
  tokenExpiry30d: '30 days',
  tokenExpiry90d: '90 days',
  tokenExpiredBadge: 'Expired',
  tokenExpiresPrefix: 'Expires',
  tokenLimitError: 'Active token limit reached, revoke one first',
  issueTokenBtn: 'Issue Token',
  issuingTokenBtn: 'Issuing',
  copyTokenBtn: 'Copy Token',
  revokeTokenBtn: 'Revoke',
  revokingTokenBtn: 'Revoking',
  tokenOnceNotice: 'Shown once only, copy and store now',
  tokenActiveBadge: 'Active',
  tokenRevokedBadge: 'Revoked',
  tokenEmptyHint: 'No connection tokens issued yet',
  tokenLoadError: 'Could not load connection tokens',
  tokenIssueError: 'Failed to issue token, enter a valid label',
  tokenRevokeError: 'Failed to revoke token, try again',
  tokenPrefixLabel: 'Prefix',
  auditTitle: 'Remote Call Log',
  auditFilterAria: 'Filter call log',
  auditFilterAll: 'All',
  auditFilterBlocked: 'Errors',
  auditRefreshBtn: 'Refresh',
  auditLoading: 'Loading call log…',
  auditEmpty: 'No remote calls yet',
  auditLoadError: 'Could not load call log',
  auditNoTokenLabel: 'Anonymous',
  auditOutcomeOk: 'OK',
  auditOutcomeAuthFailed: 'Auth failed',
  auditOutcomeAuthLocked: 'Locked',
  auditOutcomeRateLimited: 'Rate limit',
  auditOutcomeScopeDenied: 'Denied',
  auditOutcomeInvalidSession: 'Bad session',
  auditOutcomePayloadTooLarge: 'Too large',
  auditOutcomeInvalidRequest: 'Bad request',
  auditOutcomeRpcError: 'Call error',
  auditOutcomeToolError: 'Tool error',
  auditOutcomeOther: 'Error',
  retryBtn: 'Retry',
  loadingPresets: 'Loading setup presets…',
  loadPresetsFailed: 'Could not load setup presets.',
  serverModeHint: 'Running in remote server mode. Issue a token to connect from external clients.',
  configPathLabel: 'Config file',
  configFoundBadge: 'Backs up existing file',
  configNewBadge: 'Creates new file',
  configManualBadge: 'Paste manually',
  applySuccessCreated: 'Created config file and connected.',
  applySuccessUpdated: 'Backed up existing config and updated safely.',
  applyBackupLabel: 'Backup:',
  applyRestartTip: 'Restart your AI app for the new connection to load.',
  applyInvalidFileError: 'Existing config file is malformed. Nothing was changed.',
  applyDesktopOnlyError: 'Automatic config write is disabled in server mode.',
  applyManualOnlyError: 'Copy the snippet and paste it in this client settings UI.',
  applyGenericError: 'Failed to write config. Copy the snippet manually instead.',
  copyFailedHint: 'Could not access clipboard. Select the text above and copy manually.',
  probeSuccessTemplate: 'Connected · {latencyMs} ms · {toolCount} tools ready',
  probeFailPrefix: 'Probe failed: ',
  probeServerOnly: 'Local connection probe is available only in desktop mode.',
  bundleDownloaded: 'Bundle download started.',
  bundleFailed: 'Bundle download failed. Try again.',
  tasteTitle: 'Taste Profile',
  tasteStatusLocal: 'Saved',
  tasteStatusDirty: 'Unsaved',
  tasteStatusSaving: 'Saving',
  tasteStatusSaved: 'Saved now',
  tasteStatusError: 'Failed',
  tasteSpacingLabel: 'Gallery spacing',
  tasteSpacingOptions: {
    airy: 'Airy',
    dense: 'Dense',
    spacious: 'Spacious',
  },
  tasteToneLabel: 'Darkroom tone',
  tasteToneOptions: {
    carbon: 'Carbon',
    'warm-slate': 'Warm slate',
    paper: 'Paper',
  },
  tasteVoiceLabel: 'Copy voice',
  tasteVoiceOptions: {
    restraint: 'Restraint',
    narrative: 'Narrative',
    minimal: 'Minimal',
  },
  tasteWatermarkLabel: 'Watermark',
  tasteWatermarkOptions: {
    none: 'None',
    corner: 'Corner',
    footer: 'Footer',
  },
  tasteRulesLabel: 'Extra rules',
  tasteRulesPlaceholder: 'Keep portraits vertical; avoid mixed subtitles',
  tasteSaveBtn: 'Save',
  tasteLoadError: 'Could not load taste profile.',
  tasteSaveError: 'Failed to save taste profile.',
  clientLabels: {
    'claude-desktop': 'Claude Desktop',
    cursor: 'Cursor',
    windsurf: 'Windsurf',
    codex: 'Codex CLI',
    'claude-code': 'Claude Code',
    antigravity: 'Antigravity',
    vscode: 'VS Code',
    trae: 'Trae',
    'cherry-studio': 'Cherry Studio',
    chatbox: 'Chatbox',
    jan: 'Jan',
  },
  buildFallbackPromptRemote: (endpoint, tierTitle) =>
    [
      'Please connect my remote Light Studio photography workbench to your MCP tools and report the check result:',
      `1. Remote endpoint: ${endpoint}`,
      '2. Transport and auth: use HTTP POST JSON-RPC 2.0 with Authorization: Bearer <MCP_TOKEN>',
      '3. Do not use local CLI or host path flags; read and write the active site through the remote endpoint',
      `4. Active safety gate: ${tierTitle}`,
      '5. After setup, call tools/list and psb_site_overview to verify connectivity',
    ].join('\n'),
  buildFallbackPromptDesktop: (entryCmd, cliCmd, tierTitle) =>
    [
      'Please connect my local Light Studio photography workbench to your tools and report the check result:',
      `1. Global entry command: ${entryCmd}`,
      '2. Active site resolution: follow the active site opened in Studio automatically across switches without hardcoding paths',
      `3. If using the CLI directly, run ${cliCmd} inside the site folder`,
      `4. Active safety gate: ${tierTitle}`,
      '5. Back up the existing client config before editing it, then run one connectivity check',
    ].join('\n'),
  buildWishes: (site) => [
    {
      id: 'organize-photos',
      title: 'Sort unarchived photos into collections',
      summary: 'Scan unassigned photos and suggest works, series, and collection groupings.',
      prompt: `Inspect the active photography site "${site.siteName}" in read-only mode, currently ${site.assetCount} photos, ${site.workCount} works, and ${site.collectionCount} collections, and suggest groupings for unassigned photos.`,
    },
    {
      id: 'curate-home',
      title: 'Curate homepage editorial blocks',
      summary:
        'Pick a hero opening, topic guide, and featured work grid from the official catalog.',
      prompt: `Inspect the pages of "${site.siteName}" with style ${site.styleFamilyId ?? 'default'} and ${site.pageCount} pages, then propose homepage block combinations from the official catalog.`,
    },
  ],
};

const JA: AiHubCopy = {
  navLabel: 'AI アシスタント',
  pageTitle: 'AI アシスタント',
  pageSubtitle: 'ローカル AI アシスタントを接続し、対話で写真整理やページ構成を進められます。',
  pageSubtitleServer:
    '接続トークンを発行し、外部 AI クライアントから安全に写真整理やページ編集を行えます。',
  quickStepsDesktop: [
    { num: '01', text: '安全ゲートを選択' },
    { num: '02', text: '接続方法を 1 つ選択' },
    { num: '03', text: '疎通確認して対話' },
  ],
  quickStepsServer: [
    { num: '01', text: '安全ゲートを選択' },
    { num: '02', text: 'トークンを発行' },
    { num: '03', text: '指示か設定を渡す' },
  ],
  goPagesBtn: 'ページへ',
  siteStatsTemplate: '{siteName} · 写真 {assets} 枚 · 作品 {works} 点 · ページ {pages} 件',
  safetyTitle: '安全ゲート',
  tierRecommendedBadge: 'おすすめ',
  safetySavedBadge: '有効',
  tierSaveError: '安全レベルの切り替えに失敗したため、元の設定に戻しました',
  tiers: [
    { id: 'auto', title: '即時反映', sub: '変更をすぐサイトへ反映します。素早い試行向け。' },
    {
      id: 'tiered',
      title: '段階審査',
      sub: '小さな調整は即時反映し、大きな変更は提案箱で承認待ち。',
    },
    {
      id: 'staging',
      title: 'すべて保留',
      sub: 'すべての変更を提案箱へ保留し、確認後に反映します。',
    },
  ],
  wizardTitle: '接続ウィザード',
  tabBadges: {
    prompt: 'いちばん簡単',
    desktop: '一括書込',
    cli: 'ターミナル',
    bundle: 'パック導入',
    remote: '外部直結',
    tokens: 'トークン管理',
  },
  tabs: {
    prompt: 'AI 指示',
    desktop: 'デスクトップ',
    cli: 'コマンドライン',
    bundle: '拡張パック',
    remote: 'リモートAPI',
    tokens: 'トークン',
  },
  promptGuide:
    'Claude や Cursor で対話中なら、下の指示を送るだけでバックアップ後に自動接続します。',
  promptGuideServer:
    'リモート AI と対話中なら、先にトークンを発行して下の指示と一緒に送信してください。',
  desktopGuide: '対応アプリを選んで設定書込を押し、再起動すると開いているサイトに自動追従します。',
  desktopManualGuide:
    'このクライアントは手動設定が必要です。設定コピーを押してツール設定画面へ貼り付けます。',
  cliGuide:
    'ターミナル型 AI や複数サイト向け。サイトフォルダー内で実行すれば移動しても壊れません。',
  bundleGuide:
    'クライアントが .mcpb に対応していれば、パック取得後にドラッグまたは読み込むだけです。',
  remoteGuide:
    '外部クライアント直結向け。先にトークンを発行し、設定内のトークンを差し替えて接続します。',
  tokensGuide:
    '端末やアプリ別に権限と期限付きで発行できます。平文は一度のみ表示され、いつでも失効可能です。',
  bundleSummary: 'light-studio.mcpb',
  copyPromptBtn: '指示をコピー',
  writeConfigBtn: '設定書込',
  writingConfigBtn: '書込中',
  copyConfigBtn: '設定コピー',
  copiedBtn: 'コピー済',
  probeBtn: '疎通確認',
  probingBtn: '確認中',
  downloadBundleBtn: 'パック取得',
  downloadingBundleBtn: '取得中',
  remoteEndpointLabel: '接続先',
  remoteAuthLabel: '認証ヘッダー',
  remoteTransportLabel: 'HTTP JSON-RPC',
  remoteOriginUnsetWarning:
    'サーバーに PSB_ADMIN_ORIGIN が未設定のため、現在のブラウザー接続元から遠隔接続先を補完しました。リバースプロキシ経由の場合は PSB_ADMIN_ORIGIN を設定してください。',
  remoteConnectorGuide:
    'このクライアントでは、設定のカスタムコネクタ欄に上記の接続先とトークンを入力するか、下記の設定を設定ファイルへ貼り付けてください。',
  tokenLabelField: 'トークン用途',
  tokenLabelPlaceholder: '例 Cursor または Claude',
  tokenScopeLabel: '権限',
  tokenScopeReadOnly: '読み取り専用',
  tokenScopeReadWrite: '読み書き',
  tokenExpiryLabel: '有効期限',
  tokenExpiryNever: '無期限',
  tokenExpiry7d: '7 日',
  tokenExpiry30d: '30 日',
  tokenExpiry90d: '90 日',
  tokenExpiredBadge: '期限切れ',
  tokenExpiresPrefix: '期限',
  tokenLimitError: '有効なトークン上限に達しました',
  issueTokenBtn: 'トークン発行',
  issuingTokenBtn: '発行中',
  copyTokenBtn: 'コピー',
  revokeTokenBtn: '失効',
  revokingTokenBtn: '失効中',
  tokenOnceNotice: '今回のみ表示されます。今すぐコピーしてください',
  tokenActiveBadge: '有効',
  tokenRevokedBadge: '失効済',
  tokenEmptyHint: '接続トークンはまだありません',
  tokenLoadError: 'トークン一覧を読み込めませんでした',
  tokenIssueError: 'トークンの発行に失敗しました',
  tokenRevokeError: 'トークンの失効に失敗しました',
  tokenPrefixLabel: '先頭',
  auditTitle: 'リモート呼出ログ',
  auditFilterAria: 'ログ絞り込み',
  auditFilterAll: 'すべて',
  auditFilterBlocked: '異常のみ',
  auditRefreshBtn: '更新',
  auditLoading: '呼出ログを読込中…',
  auditEmpty: '呼出記録はまだありません',
  auditLoadError: 'ログを読み込めませんでした',
  auditNoTokenLabel: '匿名',
  auditOutcomeOk: '正常',
  auditOutcomeAuthFailed: '認証失敗',
  auditOutcomeAuthLocked: 'ロック中',
  auditOutcomeRateLimited: '制限中',
  auditOutcomeScopeDenied: '権限拒否',
  auditOutcomeInvalidSession: '無効セッション',
  auditOutcomePayloadTooLarge: 'サイズ超過',
  auditOutcomeInvalidRequest: '形式不正',
  auditOutcomeRpcError: '呼出エラー',
  auditOutcomeToolError: 'ツール異常',
  auditOutcomeOther: '異常',
  retryBtn: '再試行',
  loadingPresets: '接続設定を準備中…',
  loadPresetsFailed: '接続設定を読み込めませんでした。',
  serverModeHint: 'サーバーモードで動作中です。トークンを発行して外部から接続してください。',
  configPathLabel: '設定ファイル',
  configFoundBadge: '書込前にバックアップ',
  configNewBadge: '新規作成',
  configManualBadge: '手動貼り付け',
  applySuccessCreated: '設定ファイルを新規作成しました。',
  applySuccessUpdated: '元ファイルをバックアップして安全に更新しました。',
  applyBackupLabel: 'バックアップ：',
  applyRestartTip: '反映のため対象の AI アプリを再起動してください。',
  applyInvalidFileError: '既存設定の形式が不正なため上書きを中止しました。',
  applyDesktopOnlyError: 'サーバーモードでは自動書き込みできません。',
  applyManualOnlyError: 'このクライアントは設定画面へ手動で貼り付けてください。',
  applyGenericError: '書き込みに失敗しました。設定をコピーして手動で貼り付けてください。',
  copyFailedHint: 'クリップボードにコピーできません。上のテキストを手動でコピーしてください。',
  probeSuccessTemplate: '接続正常 · {latencyMs} ms · {toolCount} ツール利用可能',
  probeFailPrefix: '接続失敗：',
  probeServerOnly: '疎通確認はデスクトップモードのみ利用できます。',
  bundleDownloaded: '拡張パックのダウンロードを開始しました。',
  bundleFailed: 'ダウンロードに失敗しました。再試行してください。',
  tasteTitle: '写真テイスト設定',
  tasteStatusLocal: '保存済',
  tasteStatusDirty: '未保存',
  tasteStatusSaving: '保存中',
  tasteStatusSaved: '保存完了',
  tasteStatusError: '保存失敗',
  tasteSpacingLabel: '余白の広さ',
  tasteSpacingOptions: {
    airy: 'ゆとり',
    dense: '高密度',
    spacious: 'ゆったり',
  },
  tasteToneLabel: '暗室トーン',
  tasteToneOptions: {
    carbon: 'カーボン',
    'warm-slate': 'ウォームグレー',
    paper: 'ペーパー',
  },
  tasteVoiceLabel: '文章スタイル',
  tasteVoiceOptions: {
    restraint: '控えめ',
    narrative: '物語調',
    minimal: '最小限',
  },
  tasteWatermarkLabel: '透かし表示',
  tasteWatermarkOptions: {
    none: 'なし',
    corner: '右下極小',
    footer: 'フッター角',
  },
  tasteRulesLabel: '補足ルール',
  tasteRulesPlaceholder: '縦写真は横トリミングしない；日本語に英語副題を混ぜない',
  tasteSaveBtn: '保存',
  tasteLoadError: 'テイスト設定を読み込めませんでした。',
  tasteSaveError: 'テイスト設定を保存できませんでした。',
  clientLabels: {
    'claude-desktop': 'Claude Desktop',
    cursor: 'Cursor',
    windsurf: 'Windsurf',
    codex: 'Codex CLI',
    'claude-code': 'Claude Code',
    antigravity: 'Antigravity',
    vscode: 'VS Code',
    trae: 'Trae',
    'cherry-studio': 'Cherry Studio',
    chatbox: 'Chatbox',
    jan: 'Jan',
  },
  buildFallbackPromptRemote: (endpoint, tierTitle) =>
    [
      'リモート版 Light Studio 写真ワークベンチをあなたの MCP ツールへ接続し、確認結果を教えてください。',
      `1. リモート接続先: ${endpoint}`,
      '2. 接続方式と認証: HTTP POST JSON-RPC 2.0 を使用し、Authorization: Bearer <MCP_TOKEN> を付与',
      '3. ローカル CLI やホストパス引数は使わず、リモート接続先から現在のサイトを読み書きしてください',
      `4. 現在の安全ゲート: ${tierTitle}`,
      '5. 接続後、tools/list と psb_site_overview を呼び出して疎通確認してください',
    ].join('\n'),
  buildFallbackPromptDesktop: (entryCmd, cliCmd, tierTitle) =>
    [
      'ローカル版 Light Studio 写真ワークベンチをあなたのツールへ接続し、確認結果を教えてください。',
      `1. グローバル接続コマンド: ${entryCmd}`,
      '2. サイト指定方法: ワークベンチで開いているアクティブサイトに自動追従するためパス固定は不要です',
      `3. CLI を直接使う場合は対象サイトフォルダー内で ${cliCmd} を実行してください`,
      `4. 現在の安全ゲート: ${tierTitle}`,
      '5. 既存設定ファイルをバックアップしたうえで追記し、最後に疎通確認を実行してください',
    ].join('\n'),
  buildWishes: (site) => [
    {
      id: 'organize-photos',
      title: '未整理の写真をコレクションに分類',
      summary: '作品化されていない写真を走査し、作品とコレクション案を提案します。',
      prompt: `現在の写真サイト「${site.siteName}」を読み取り専用で確認し、現在 写真 ${site.assetCount} 枚・作品 ${site.workCount} 点・コレクション ${site.collectionCount} 件の中から未分類の写真の整理案を提案してください。`,
    },
    {
      id: 'curate-home',
      title: 'トップページ向けブロック構成を選ぶ',
      summary: '導入ビジュアル・特集導線・厳選作品グリッドを公式カタログから選びます。',
      prompt: `「${site.siteName}」のページ一覧を確認し、スタイル ${site.styleFamilyId ?? '標準'}・${site.pageCount} ページ向けの公式ブロック構成案を提案してください。`,
    },
  ],
};

const COPY_BY_LOCALE: Readonly<Record<Locale, AiHubCopy>> = {
  'zh-CN': ZH_CN,
  'zh-TW': ZH_TW,
  en: EN,
  ja: JA,
};

export function getAiHubCopy(locale: Locale): AiHubCopy {
  return COPY_BY_LOCALE[locale] ?? ZH_CN;
}
