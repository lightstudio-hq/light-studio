/**
 * 设置页（1:1 对齐原型 #view-settings）：
 * - 顶层 `.settings-layout`：左栏 `<nav className="settings-nav">` 分组目录锚点 + 右栏 `<div className="settings-pane">`
 * - 吸顶 `.settings-pane-head`（折叠侧栏按钮 + 面包屑 + `.settings-save-bar` 统一管理未保存数 / 状态点 / 放弃 / 保存）
 * - 正文按 `.st-scope-title` + `.st-chapter.st-section` 组织章节，行级使用 `.st-row` / `.st-row-spread` 与右对齐控件
 * - 按 `useRuntimeContext().runtimeMode` 自动裁剪桌面端与自托管端条目，并严格接入 `.lock` 只读保护
 */
import '../styles/culling-protection.css';
import {
  startTransition,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ChangeEvent, KeyboardEvent, ReactElement } from 'react';
import {
  CheckIcon,
  Checkbox,
  CodeIcon,
  EyeOffIcon,
  FileTextIcon,
  FolderOpenIcon,
  GlobeIcon,
  HardDriveIcon,
  HistoryIcon,
  HistoryRestoreIcon,
  InfoIcon,
  InlineAlert,
  LanguagesIcon,
  PaletteIcon,
  PanelBottomIcon,
  PanelLeftIcon,
  PanelTopIcon,
  PlugIcon,
  SaveIcon,
  Select,
  ShieldCheckIcon,
  SlidersIcon,
  SparklesIcon,
  SplitDiffIcon,
  Switch,
  Tooltip,
  WatermarkFrameIcon,
  formatBytes,
  formatDateTime,
  readStoredTheme,
  syncPortalThemes,
  useFluidTabIndicator,
  useScrollEdgeFade,
  useTablistKeyboard,
  writeStoredTheme,
} from '@psb/ui-kit';
import type { ThemeName } from '@psb/ui-kit';

import {
  LIGHTSTUDIO_LICENSE_URL,
  LIGHTSTUDIO_NOTICES_URL,
  LIGHTSTUDIO_REPO_URL,
} from '../app/open-source-links.js';
import {
  errorKindLabels,
  formatLocaleList,
  interpolate,
  messages,
  pickText,
  useUiLanguage,
  type Locale,
} from '../app/messages.js';
import {
  formatRestoreProgressLabel,
  resolveBackupRestoreFailureText,
} from '../app/onboarding-helpers.js';
import { BEFORE_ROUTE_CHANGE, routeToHash } from '../app/router.js';
import { AssetTrashSection } from '../components/AssetTrashSection.js';
import { ChangePasswordSection } from '../components/ChangePasswordSection.js';
import { LanguageSwitcher } from '../components/LanguageSwitcher.js';
import { localeDisplayName } from '../components/site-locales-model.js';
import { SiteFooterLinksEditor } from '../components/SiteFooterLinksEditor.js';
import {
  cleanFooterLinksForSave,
  cloneFooterLinks,
  sameFooterLinks,
  validateFooterLinks,
} from '../components/site-footer-links-model.js';
import { SiteLocalesEditor } from '../components/SiteLocalesEditor.js';
import { SiteThemePanel } from '../components/SiteThemePanel.js';
import { TimelineRestoreModal } from '../components/TimelineRestoreModal.js';
import { uploadAndRestoreBackup } from '../data/client.js';
import type { StudioClient } from '../data/client.js';
import { useRuntimeContext } from '../data/runtime-context.js';
import type {
  AssetSummaryView,
  BackupRestoreCommitPayload,
  BackupRestoreProgress,
  CountsPayload,
  ErrorKind,
  FooterLinkItemView,
  LocaleSwitcherModeView,
  MediaProtectionSettingsView,
  PageSummaryView,
  SavePayload,
  SiteThemeView,
  SiteView,
} from '../data/types.js';
import { MediaProtectionSection } from '../components/MediaProtectionSection.js';
import {
  DEFAULT_MEDIA_PROTECTION,
  normalizeMediaProtection,
} from '../components/media-protection-model.js';
import { BlocksStyleCard } from '../features/templates/BlocksStyleCard.js';
import { formatCommitSummary } from './project-overview-model.js';
import type { TimelineBlock } from './ProjectOverviewPage.js';

export type SaveOutcome =
  Readonly<{ ok: true; value: SavePayload }> | Readonly<{ ok: false; errorKind: ErrorKind }>;

/** 「检查更新」行需要的壳桥窄面（PsbDesktopBridge 结构上是它的超集）。 */
export interface UpdateCheckBridge {
  readonly checkUpdate: (url: string) => Promise<UpdateCheckResult>;
  readonly openUpdatePage: (url: string) => Promise<boolean>;
}

/** 清单地址的本地存储键（ADR-0060 §2.1：界面私有，不进项目数据）。 */
const UPDATE_URL_STORAGE_KEY = 'psb.settings.updateManifestUrl';

/** 部署子路径校验（同步 core-schema `zBasePath`）。 */
const BASE_PATH_PATTERN = /^(?:|(?:\/(?!(?:\.\.?)(?:\/|$))[A-Za-z0-9._~-]+)+)$/u;

/** 「AI 协作」卡片需要的壳桥窄面（PsbDesktopBridge 结构上是它的超集）。 */
export interface AiInstructionsBridge {
  readonly getAiInstructions: () => Promise<string>;
}

/** 检查结果在界面上的四种呈现：已最新 / 有新版（带清单）/ 失败形态 / 还没查。 */
type UpdateView =
  | Readonly<{ kind: 'latest' }>
  | Readonly<{ kind: 'available'; version: string; downloadUrl: string | null }>
  | Readonly<{ kind: 'failed'; reason: UpdateCheckFailure }>
  | null;

export interface SettingsPageProps {
  readonly onRestored?: () => void;
  /** 回收站恢复/清理等素材集合变更后同步刷新全局快照（SSE 断开时 #/media 也能立即更新）。 */
  readonly onAssetsChanged?: () => void;
  readonly restoreRevision?: number;
  readonly site: SiteView;
  readonly schemaVersion?: number;
  readonly onSave: (patch: Readonly<Record<string, unknown>>) => Promise<SaveOutcome>;
  /** 版式卡片的数据入口（Wave 5 S4；SSR/单测不传就不渲染卡片）。 */
  readonly client?: StudioClient;
  /** 站点语言（版式卡片的 name 挑键用；缺省 zh-CN）。 */
  readonly lang?: string;
  /** 换版预检用的页面清单（kind + 标题）。 */
  readonly pages?: readonly PageSummaryView[];
  /** 换版成功后「重建预览」的宿主入口。 */
  readonly onBuildPreview?: () => void;
  /** 壳桥（ADR-0060）；缺省（浏览器 / SSR）或 server 模式时不渲染。 */
  readonly updateBridge?: UpdateCheckBridge | null;
  /** 壳桥（ADR-0089）；缺省或 server 模式时不渲染。 */
  readonly aiBridge?: AiInstructionsBridge | null;
  /** 只读锁定状态（存在他人或会话 .lock 时禁写保存/换主题/恢复/迁移）。 */
  readonly readOnly?: boolean;
  /** 全站拍摄参数显示总开关（project.settings.params.enabled）。 */
  readonly paramsEnabled?: boolean;
  /** 公开网站画廊默认开启全屏暗房灯箱开关（project.settings.defaultLightbox，ADR-0104）。 */
  readonly defaultLightbox?: boolean | undefined;
  /** 公开网站语言切换器显示模式（project.settings.localeSwitcher，ADR-0105）。 */
  readonly localeSwitcher?: LocaleSwitcherModeView | undefined;
  /** 图片版权保护与水印配置（可选透传；默认从 client.state 加载）。 */
  readonly mediaProtection?: MediaProtectionSettingsView;
  /** 站点统计计数（用于「目录与备份」摘要）。 */
  readonly counts?: CountsPayload;
  /** 项目最近版本记录（GET /api/timeline）。 */
  readonly timeline?: TimelineBlock | undefined;
  /** 当前项目文件夹路径（桌面端「目录与备份」只读展示与打开入口）。 */
  readonly projectRoot?: string;
  /** 工作台深浅双主题受控值。 */
  readonly theme?: ThemeName;
  /** 切换工作台深浅双主题的回调。 */
  readonly onThemeChange?: (next: ThemeName) => void;
  /** 主侧栏是否已收起。 */
  readonly sidebarCollapsed?: boolean;
  /** 切换主侧栏折叠状态回调。 */
  readonly onToggleSidebar?: () => void;
}

type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed';
type SettingsTabKey =
  'app' | 'site' | 'theme' | 'protection' | 'storage' | 'agent' | 'account' | 'history' | 'about';

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function subscribeNarrowSettingsNav(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => undefined;
  }
  const mq = window.matchMedia('(max-width: 860px)');
  mq.addEventListener('change', onStoreChange);
  return () => {
    mq.removeEventListener('change', onStoreChange);
  };
}

function getNarrowSettingsNavSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(max-width: 860px)').matches;
}

function getNarrowSettingsNavServerSnapshot(): boolean {
  return false;
}

function cleanFooterMap(
  source: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [loc, value] of Object.entries(source)) {
    if (typeof value === 'string') {
      out[loc] = value;
    }
  }
  return out;
}

function cleanFooterForSave(source: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [loc, value] of Object.entries(source)) {
    if (value.trim() !== '') {
      out[loc] = value;
    }
  }
  return out;
}

function sameStringMap(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if ((left[key] ?? '').trim() !== (right[key] ?? '').trim()) {
      return false;
    }
  }
  return true;
}

interface SettingsCopy {
  readonly navTitle: string;
  readonly navAria: string;
  readonly scopeApp: string;
  readonly scopeSite: string;
  readonly tabs: {
    readonly app: string;
    readonly site: string;
    readonly theme: string;
    readonly storage: string;
    readonly agent: string;
    readonly account: string;
    readonly history: string;
    readonly about: string;
  };
  readonly subheads: {
    readonly interface: string;
    readonly locales: string;
    readonly navigation: string;
    readonly gallery: string;
    readonly params: string;
    readonly historyDraft: string;
    readonly historyRecords: string;
    readonly security: string;
  };
  readonly foldNavOpen: string;
  readonly foldNavClose: string;
  readonly readonlyBadge: string;
  readonly readonlyNotice: string;
  readonly savedState: string;
  readonly unsavedCount: string;
  readonly invalidForm: string;
  readonly discardChanges: string;
  readonly basePathInvalid: string;
  readonly themeLabel: string;
  readonly themeSub: string;
  readonly themeDark: string;
  readonly themeLight: string;
  readonly sidebarLabel: string;
  readonly sidebarSub: string;
  readonly sidebarSubFormat: string;
  readonly sidebarCollapsedText: string;
  readonly sidebarExpandedText: string;
  readonly sidebarToggleCollapse: string;
  readonly sidebarToggleExpand: string;
  readonly runtimeLabel: string;
  readonly runtimeDesktopTitle: string;
  readonly runtimeDesktopSub: string;
  readonly runtimeServerTitle: string;
  readonly runtimeServerSub: string;
  readonly localesSub: string;
  readonly footerLabel: string;
  readonly footerEmpty: string;
  readonly footerPlaceholder: string;
  readonly footerLinksLabel: string;
  readonly leaveUnsavedConfirm: string;
  readonly defaultLightboxLabel: string;
  readonly defaultLightboxSub: string;
  readonly localeSwitcherLabel: string;
  readonly localeSwitcherOptions: Readonly<Record<LocaleSwitcherModeView, string>>;
  readonly paramsLabel: string;
  readonly paramsSub: string;
  readonly navAndBoardLabel: string;
  readonly navAndBoardSub: string;
  readonly openBoard: string;
  readonly openPages: string;
  readonly themeSave: string;
  readonly themeSaving: string;
  readonly themeSaved: string;
  readonly themeV1Hint: string;
  readonly readOnlyNoteV2: string;
  readonly backupSizeLabel: string;
  readonly backupTimeLabel: string;
  readonly backupLockedHint: string;
  readonly dirHeading: string;
  readonly dirPathLabel: string;
  readonly dirPathSub: string;
  readonly copyDirPath: string;
  readonly copiedDirPath: string;
  readonly openDir: string;
  readonly countsHeading: string;
  readonly accountSessionLabel: string;
  readonly accountSessionSub: string;
  readonly accountSessionActive: string;
  readonly accountSessionInactive: string;
  readonly accountPasswordLabel: string;
  readonly accountPasswordSub: string;
  readonly accountLogoutLabel: string;
  readonly accountLogoutSub: string;
  readonly accountLoggingOut: string;
  readonly historyDraftLabel: string;
  readonly historyDraftDirty: string;
  readonly historyDraftClean: string;
  readonly historyActiveLabel: string;
  readonly historyInitialTitle: string;
  readonly historyCurrentBadge: string;
  readonly historyEmpty: string;
  readonly historyLoading: string;
  readonly historyError: string;
  readonly historyShowMore: string;
  readonly historyDefaultTitle: string;
}

const SETTINGS_COPY: Readonly<Record<Locale, SettingsCopy>> = {
  'zh-CN': {
    navTitle: '设置',
    navAria: '设置分组',
    scopeApp: '工作台',
    scopeSite: '当前站点',
    tabs: {
      app: '工作台偏好',
      site: '公开网站',
      theme: '网站风格',
      storage: '目录与备份',
      agent: '外部助手与更新',
      account: '账户与安全',
      history: '版本历史',
      about: '关于与授权',
    },
    subheads: {
      interface: '界面与操作',
      locales: '语言与本地化',
      navigation: '导航与访问',
      gallery: '展示与看片',
      params: '拍摄参数',
      historyDraft: '当前草稿与版本',
      historyRecords: '历史记录',
      security: '会话与密码安全',
    },
    foldNavOpen: '展开设置目录',
    foldNavClose: '收起设置目录',
    readonlyBadge: '只读保护中',
    readonlyNotice:
      '当前处于只读保护状态（可能有其他进程或外部助手正在访问项目），保存、外观修改与恢复已禁用。',
    savedState: '已保存',
    unsavedCount: '有 {count} 项未保存更改',
    invalidForm: '填写有误',
    discardChanges: '放弃改动',
    basePathInvalid: '请留空，或以 / 开头、不以 / 结尾（仅含字母、数字、.、_、~、-）。',
    themeLabel: '工作台配色',
    themeSub: '只改变工作台自身深浅界面颜色，不影响生成出去的公开网站风格。',
    themeDark: '深色模式',
    themeLight: '浅色模式',
    sidebarLabel: '主侧边栏状态',
    sidebarSub: '可随时收起左侧导航条，给画布和照片腾出更多桌面空间。',
    sidebarSubFormat: '{sub}（{state}）',
    sidebarCollapsedText: '当前已收起',
    sidebarExpandedText: '当前已展开',
    sidebarToggleCollapse: '收起侧边栏',
    sidebarToggleExpand: '展开侧边栏',
    runtimeLabel: '运行方式',
    runtimeDesktopTitle: '本地离线运行 · 照片与网页保留在本机',
    runtimeDesktopSub: '不经过任何第三方云端账号或云盘。',
    runtimeServerTitle: '个人自托管服务器模式 · 站长专属后台',
    runtimeServerSub: '原片、草稿与成品网页保存在你的服务器磁盘目录。',
    localesSub: '公开站点声明的语言列表及默认回退顺序。',
    footerLabel: '页脚与版权文案',
    footerEmpty: '可在下方或动线白板中按语言统一编辑',
    footerPlaceholder: '输入该语言的页脚版权文字',
    footerLinksLabel: '页脚附加链接',
    leaveUnsavedConfirm: '当前有未保存的设置更改，确定离开吗？',
    defaultLightboxLabel: '画廊默认开启灯箱看片',
    defaultLightboxSub: '点击照片默认放大预览',
    localeSwitcherLabel: '语言切换位置',
    localeSwitcherOptions: {
      'header-dropdown': '页头下拉',
      'header-inline': '页头平铺',
      footer: '页脚平铺',
      hidden: '隐藏',
    },
    paramsLabel: '显示拍摄参数',
    paramsSub: '隐藏经纬度坐标',
    navAndBoardLabel: '导航与动线编排',
    navAndBoardSub: '在页面板块编辑器与连线动线白板中调整顶栏和跳转关系。',
    openBoard: '动线白板',
    openPages: '页面',
    themeSave: '保存外观',
    themeSaving: '保存中…',
    themeSaved: '全站外观已保存。',
    themeV1Hint: '旧版 v1 项目暂不支持全站外观保存，请先升级为 v2。',
    readOnlyNoteV2: '可增删站点语言并指定默认回退语言，移除语言会保留原有翻译与地址。',
    backupSizeLabel: '归档大小',
    backupTimeLabel: '生成时间',
    backupLockedHint: '项目正在写入（锁定中），请稍后再试下载备份。',
    dirHeading: '项目目录',
    dirPathLabel: '站点根目录',
    dirPathSub: '原片照片、文字内容与修改历史全部保存在这个本机文件夹里。',
    copyDirPath: '复制路径',
    copiedDirPath: '已复制',
    openDir: '打开文件夹',
    countsHeading: '内容统计',
    accountSessionLabel: '站长会话状态',
    accountSessionSub: '单站长安全会话；备份恢复不会覆盖当前登录密码。',
    accountSessionActive: '已登录',
    accountSessionInactive: '未登录',
    accountPasswordLabel: '密码重置方式',
    accountPasswordSub: '密码于首次部署初始化时设置；如需重置请在服务器终端执行命令。',
    accountLogoutLabel: '退出登录',
    accountLogoutSub: '清除当前浏览器登录状态，已保存的站点与照片不受影响。',
    accountLoggingOut: '正在退出…',
    historyDraftLabel: '未保存草稿',
    historyDraftDirty: '有 {count} 项待保存',
    historyDraftClean: '无未存改动',
    historyActiveLabel: '当前生效版本',
    historyInitialTitle: '初始版本',
    historyCurrentBadge: '当前',
    historyEmpty: '当前还没有版本提交记录',
    historyLoading: '正在读取版本历史…',
    historyError: '暂时无法读取版本历史',
    historyShowMore: '展开更早记录（余 {count} 条）',
    historyDefaultTitle: '更新了项目内容',
  },
  'zh-TW': {
    navTitle: '設定',
    navAria: '設定分組',
    scopeApp: '工作台',
    scopeSite: '目前網站',
    tabs: {
      app: '工作台偏好',
      site: '公開網站',
      theme: '網站風格',
      storage: '目錄與備份',
      agent: '外部助手與更新',
      account: '帳戶與安全',
      history: '版本歷史',
      about: '關於與授權',
    },
    subheads: {
      interface: '介面與操作',
      locales: '語言與在地化',
      navigation: '導覽與存取',
      gallery: '展示與看片',
      params: '拍攝參數',
      historyDraft: '目前草稿與版本',
      historyRecords: '歷史紀錄',
      security: '工作階段與密碼安全',
    },
    foldNavOpen: '展開設定目錄',
    foldNavClose: '收起設定目錄',
    readonlyBadge: '唯讀保護中',
    readonlyNotice:
      '目前處於唯讀保護狀態（可能有其他處理程序或外部助手正在存取專案），儲存、外觀修改與還原已停用。',
    savedState: '已儲存',
    unsavedCount: '有 {count} 項未儲存變更',
    invalidForm: '填寫有誤',
    discardChanges: '放棄改動',
    basePathInvalid: '請留空，或以 / 開頭、不以 / 結尾（僅含字母、數字、.、_、~、-）。',
    themeLabel: '工作台配色',
    themeSub: '僅改變工作台自身深淺介面顏色，不影響產生出去的公開網站風格。',
    themeDark: '深色模式',
    themeLight: '淺色模式',
    sidebarLabel: '主側邊欄狀態',
    sidebarSub: '可隨時收起左側導覽列，給畫布與照片騰出更多桌面空間。',
    sidebarSubFormat: '{sub}（{state}）',
    sidebarCollapsedText: '目前已收起',
    sidebarExpandedText: '目前已展開',
    sidebarToggleCollapse: '收起側邊欄',
    sidebarToggleExpand: '展開側邊欄',
    runtimeLabel: '執行方式',
    runtimeDesktopTitle: '本機離線執行 · 照片與網頁保留在本機',
    runtimeDesktopSub: '不經過任何第三方雲端帳號或雲端硬碟。',
    runtimeServerTitle: '個人自託管伺服器模式 · 站長專屬後台',
    runtimeServerSub: '原片、草稿與成品網頁儲存在你的伺服器磁碟目錄。',
    localesSub: '公開網站宣告的語言清單及預設回退順序。',
    footerLabel: '頁尾與版權文案',
    footerEmpty: '可在下方或動線白板中依語言統一編輯',
    footerPlaceholder: '輸入該語言的頁尾版權文字',
    footerLinksLabel: '頁尾附加連結',
    leaveUnsavedConfirm: '目前有未儲存的設定變更，確定離開嗎？',
    defaultLightboxLabel: '畫廊預設開啟燈箱看片',
    defaultLightboxSub: '點擊照片預設放大預覽',
    localeSwitcherLabel: '語言切換位置',
    localeSwitcherOptions: {
      'header-dropdown': '頁首下拉',
      'header-inline': '頁首平鋪',
      footer: '頁尾平鋪',
      hidden: '隱藏',
    },
    paramsLabel: '顯示拍攝參數',
    paramsSub: '隱藏經緯度座標',
    navAndBoardLabel: '導覽與動線編排',
    navAndBoardSub: '在頁面板塊編輯器與連線動線白板中調整頂欄和跳轉關係。',
    openBoard: '動線白板',
    openPages: '頁面',
    themeSave: '儲存外觀',
    themeSaving: '儲存中…',
    themeSaved: '全站外觀已儲存。',
    themeV1Hint: '舊版 v1 專案暫不支援全站外觀儲存，請先升級為 v2。',
    readOnlyNoteV2: '可增刪網站語言並指定預設回退語言，移除語言會保留原有翻譯與位址。',
    backupSizeLabel: '封存大小',
    backupTimeLabel: '產生時間',
    backupLockedHint: '專案正在寫入（鎖定中），請稍後再試下載備份。',
    dirHeading: '專案目錄',
    dirPathLabel: '網站根目錄',
    dirPathSub: '原片照片、文字內容與修改歷史全部儲存在這個本機資料夾裡。',
    copyDirPath: '複製路徑',
    copiedDirPath: '已複製',
    openDir: '開啟資料夾',
    countsHeading: '內容統計',
    accountSessionLabel: '站長工作階段狀態',
    accountSessionSub: '單站長簽章 Cookie 工作階段；備份還原不會覆寫目前登入密碼。',
    accountSessionActive: '已登入',
    accountSessionInactive: '未登入',
    accountPasswordLabel: '密碼重設方式',
    accountPasswordSub: '密碼於首次部署初始化時設定；如需重設請在伺服器終端機執行指令。',
    accountLogoutLabel: '登出',
    accountLogoutSub: '清除目前瀏覽器登入狀態，已儲存的網站與照片不受影響。',
    accountLoggingOut: '正在登出…',
    historyDraftLabel: '未儲存草稿',
    historyDraftDirty: '有 {count} 項待儲存',
    historyDraftClean: '無未存改動',
    historyActiveLabel: '目前生效版本',
    historyInitialTitle: '初始版本',
    historyCurrentBadge: '目前',
    historyEmpty: '目前還沒有版本提交紀錄',
    historyLoading: '正在讀取版本歷史…',
    historyError: '暫時無法讀取版本歷史',
    historyShowMore: '展開更早紀錄（餘 {count} 條）',
    historyDefaultTitle: '更新了專案內容',
  },
  en: {
    navTitle: 'Settings',
    navAria: 'Settings sections',
    scopeApp: 'Workspace',
    scopeSite: 'Current Site',
    tabs: {
      app: 'Studio Preferences',
      site: 'Public Site',
      theme: 'Site Style',
      storage: 'Directory & Backup',
      agent: 'External Assistant & Updates',
      account: 'Account & Security',
      history: 'Version History',
      about: 'About & License',
    },
    subheads: {
      interface: 'Interface & Controls',
      locales: 'Languages & Localization',
      navigation: 'Navigation & Access',
      gallery: 'Gallery & Display',
      params: 'Camera Parameters',
      historyDraft: 'Draft & Version Status',
      historyRecords: 'Commit History',
      security: 'Session & Password',
    },
    foldNavOpen: 'Expand settings navigation',
    foldNavClose: 'Collapse settings navigation',
    readonlyBadge: 'Read-only lock active',
    readonlyNotice:
      'A read-only lock is active (another process or session holds the project). Saving, theme changes, and backup restore are paused.',
    savedState: 'Saved',
    unsavedCount: '{count} unsaved change(s)',
    invalidForm: 'Invalid input',
    discardChanges: 'Discard',
    basePathInvalid:
      'Leave empty, or start with / without a trailing / (letters, digits, ., _, ~, - only).',
    themeLabel: 'Workbench theme',
    themeSub: 'Only changes the Studio workbench palette; public site theme stays separate.',
    themeDark: 'Dark mode',
    themeLight: 'Light mode',
    sidebarLabel: 'Main sidebar state',
    sidebarSub: 'Keep main navigation compact or expanded while editing.',
    sidebarSubFormat: '{sub} ({state})',
    sidebarCollapsedText: 'Collapsed',
    sidebarExpandedText: 'Expanded',
    sidebarToggleCollapse: 'Collapse sidebar',
    sidebarToggleExpand: 'Expand sidebar',
    runtimeLabel: 'Runtime mode',
    runtimeDesktopTitle: 'Local offline mode · photos and pages remain in your folder',
    runtimeDesktopSub: 'No cloud account, no cloud upload, full local control.',
    runtimeServerTitle: 'Self-hosted server mode · single-owner admin console',
    runtimeServerSub: 'Static releases and backups are persisted in your server volume.',
    localesSub: 'Declared languages for generated pages and fallback order.',
    footerLabel: 'Footer & copyright',
    footerEmpty: 'Edit per-language footer text here or in Flow Whiteboard',
    footerPlaceholder: 'Enter footer copyright text for this language',
    footerLinksLabel: 'Footer links',
    leaveUnsavedConfirm: 'You have unsaved settings changes. Leave without saving?',
    defaultLightboxLabel: 'Enable gallery lightbox by default',
    defaultLightboxSub: 'Click opens lightbox',
    localeSwitcherLabel: 'Language switcher',
    localeSwitcherOptions: {
      'header-dropdown': 'Header dropdown',
      'header-inline': 'Header inline',
      footer: 'Footer',
      hidden: 'Hidden',
    },
    paramsLabel: 'Show camera parameters',
    paramsSub: 'GPS always excluded',
    navAndBoardLabel: 'Navigation & flow board',
    navAndBoardSub: 'Visual link mapping, top navigation entries, and footer links.',
    openBoard: 'Flow whiteboard',
    openPages: 'Pages',
    themeSave: 'Save appearance',
    themeSaving: 'Saving…',
    themeSaved: 'Appearance saved.',
    themeV1Hint: 'Site theme customization requires a v2 project.',
    readOnlyNoteV2:
      'Add or remove site languages and choose the default fallback language. Existing translations and slugs are kept safely when removing a language.',
    backupSizeLabel: 'Archive size',
    backupTimeLabel: 'Created at',
    backupLockedHint: 'Another write task is active; try downloading again shortly.',
    dirHeading: 'Project directory',
    dirPathLabel: 'Root folder',
    dirPathSub: 'Photos, stories, drafts, and version history live here.',
    copyDirPath: 'Copy path',
    copiedDirPath: 'Copied',
    openDir: 'Open in folder',
    countsHeading: 'Content summary',
    accountSessionLabel: 'Admin session',
    accountSessionSub: 'Single-owner cookie session; credentials stay intact across restores.',
    accountSessionActive: 'Authenticated',
    accountSessionInactive: 'Signed out',
    accountPasswordLabel: 'Password management',
    accountPasswordSub: 'Set during server setup; reset from server shell via CLI when needed.',
    accountLogoutLabel: 'Sign out',
    accountLogoutSub: 'Clear this browser session cookie without touching saved site files.',
    accountLoggingOut: 'Signing out…',
    historyDraftLabel: 'Unsaved draft',
    historyDraftDirty: '{count} pending change(s)',
    historyDraftClean: 'No unsaved changes',
    historyActiveLabel: 'Latest committed version',
    historyInitialTitle: 'Initial version',
    historyCurrentBadge: 'Current',
    historyEmpty: 'No version commits recorded yet',
    historyLoading: 'Loading version history…',
    historyError: 'Failed to load version history',
    historyShowMore: 'Show earlier commits ({count} more)',
    historyDefaultTitle: 'Updated project files',
  },
  ja: {
    navTitle: '設定',
    navAria: '設定セクション',
    scopeApp: 'ワークスペース',
    scopeSite: '現在のサイト',
    tabs: {
      app: 'スタジオ設定',
      site: '公開サイト',
      theme: 'サイトスタイル',
      storage: 'ディレクトリとバックアップ',
      agent: '外部アシスタントと更新',
      account: 'アカウントとセキュリティ',
      history: 'バージョン履歴',
      about: 'このアプリとライセンス',
    },
    subheads: {
      interface: 'インターフェースと操作',
      locales: '言語とローカライズ',
      navigation: 'ナビゲーションとアクセス',
      gallery: '表示とライトボックス',
      params: '撮影パラメーター',
      historyDraft: '下書きと現在のバージョン',
      historyRecords: '変更履歴',
      security: 'セッションとパスワード',
    },
    foldNavOpen: '設定メニューを展開',
    foldNavClose: '設定メニューを折りたたむ',
    readonlyBadge: '読み取り専用保護中',
    readonlyNotice:
      '現在読み取り専用保護中です（別プロセスまたは外部アシスタントがプロジェクトを参照中の可能性があります）。保存・外観変更・復元は一時停止されています。',
    savedState: '保存済み',
    unsavedCount: '{count} 件の未保存変更',
    invalidForm: '入力エラー',
    discardChanges: '変更を破棄',
    basePathInvalid:
      '空欄にするか、/ で始まり末尾に / が付かない形式にしてください（英数字、.、_、~、- のみ）。',
    themeLabel: 'ワークベンチ配色',
    themeSub:
      'ワークベンチ画面の明暗テーマのみを変更し、生成される公開サイトのスタイルには影響しません。',
    themeDark: 'ダークモード',
    themeLight: 'ライトモード',
    sidebarLabel: 'メインサイドバー状態',
    sidebarSub:
      '左側のナビゲーションを折りたたんで、キャンバスや写真表示のスペースを広げられます。',
    sidebarSubFormat: '{sub}（{state}）',
    sidebarCollapsedText: '折りたたみ中',
    sidebarExpandedText: '展開中',
    sidebarToggleCollapse: 'サイドバーを折りたたむ',
    sidebarToggleExpand: 'サイドバーを展開',
    runtimeLabel: '動作モード',
    runtimeDesktopTitle: 'ローカルオフライン実行 · 写真とサイトはこのコンピューターに保存',
    runtimeDesktopSub: '外部クラウドアカウントやクラウドストレージを一切経由しません。',
    runtimeServerTitle: 'セルフホストサーバーモード · オーナー専用管理画面',
    runtimeServerSub:
      'オリジナル画像・下書き・生成済みサイトはお使いのサーバーディスクに保存されます。',
    localesSub: '公開サイトで宣言されている言語一覧と既定のフォールバック順です。',
    footerLabel: 'フッターと著作権表記',
    footerEmpty: 'この画面または動線ボードで言語ごとに編集できます',
    footerPlaceholder: 'この言語のフッター表記を入力',
    footerLinksLabel: 'フッター追加リンク',
    leaveUnsavedConfirm: '未保存の設定変更があります。保存せずに移動しますか？',
    defaultLightboxLabel: 'ギャラリーで既定のライトボックス拡大を有効化',
    defaultLightboxSub: 'クリックで拡大表示',
    localeSwitcherLabel: '言語切替の位置',
    localeSwitcherOptions: {
      'header-dropdown': 'ヘッダー（ドロップダウン）',
      'header-inline': 'ヘッダー（並列）',
      footer: 'フッター',
      hidden: '非表示',
    },
    paramsLabel: '撮影パラメーターを表示',
    paramsSub: 'GPS 座標は非表示',
    navAndBoardLabel: 'ナビゲーションと動線構成',
    navAndBoardSub: 'ページエディターや動線ボードでヘッダー項目やページ間のリンクを調整できます。',
    openBoard: '動線ボード',
    openPages: 'ページ',
    themeSave: '外観を保存',
    themeSaving: '保存中…',
    themeSaved: 'サイト外観を保存しました。',
    themeV1Hint:
      '旧形式の v1 プロジェクトではサイト外観の保存に対応していません。先に v2 へアップグレードしてください。',
    readOnlyNoteV2:
      'サイト言語の追加・削除と既定言語の切替が可能です。削除しても既存の翻訳やアドレスは保持されます。',
    backupSizeLabel: 'アーカイブサイズ',
    backupTimeLabel: '作成日時',
    backupLockedHint:
      '別の書き込み処理が実行中のためロックされています。しばらくしてから再度ダウンロードをお試しください。',
    dirHeading: 'プロジェクトディレクトリ',
    dirPathLabel: 'ルートフォルダー',
    dirPathSub:
      'オリジナル写真・文章コンテンツ・変更履歴はすべてこのローカルフォルダーに保存されています。',
    copyDirPath: 'パスをコピー',
    copiedDirPath: 'コピー済み',
    openDir: 'フォルダーを開く',
    countsHeading: 'コンテンツ統計',
    accountSessionLabel: '管理者セッション',
    accountSessionSub:
      'シングルオーナー向け署名 Cookie セッションです。バックアップ復元時もログインパスワードは上書きされません。',
    accountSessionActive: 'ログイン中',
    accountSessionInactive: '未ログイン',
    accountPasswordLabel: 'パスワード再設定',
    accountPasswordSub:
      'パスワードは初回セットアップ時に設定されます。リセットが必要な場合はサーバーの端末でコマンドを実行してください。',
    accountLogoutLabel: 'ログアウト',
    accountLogoutSub:
      'このブラウザーのログイン状態を解除します。保存済みのサイトや写真には影響しません。',
    accountLoggingOut: 'ログアウト中…',
    historyDraftLabel: '未保存の下書き',
    historyDraftDirty: '{count} 件の未保存変更',
    historyDraftClean: '未保存の変更なし',
    historyActiveLabel: '現在の確定バージョン',
    historyInitialTitle: '初期バージョン',
    historyCurrentBadge: '現在',
    historyEmpty: 'バージョン履歴はまだ記録されていません',
    historyLoading: 'バージョン履歴を読み込み中…',
    historyError: 'バージョン履歴を読み込めませんでした',
    historyShowMore: 'さらに古い履歴を表示（残り {count} 件）',
    historyDefaultTitle: 'プロジェクト内容を更新しました',
  },
};

function settingsCopy(lang?: Locale): SettingsCopy {
  return pickText(SETTINGS_COPY, lang);
}

function countThemeDiffs(
  left: SiteThemeView | undefined,
  right: SiteThemeView | undefined,
): number {
  let count = 0;
  if ((left?.palette ?? 'darkroom') !== (right?.palette ?? 'darkroom')) count += 1;
  if ((left?.fontPair ?? 'sans-modern') !== (right?.fontPair ?? 'sans-modern')) count += 1;
  if ((left?.radiusTier ?? 'soft') !== (right?.radiusTier ?? 'soft')) count += 1;
  if ((left?.buttonKit ?? 'minimal-rail') !== (right?.buttonKit ?? 'minimal-rail')) count += 1;
  if ((left?.scalePreset ?? 'standard') !== (right?.scalePreset ?? 'standard')) count += 1;
  return count;
}

function chapterScope(key: SettingsTabKey, copy: ReturnType<typeof settingsCopy>): string {
  return key === 'app' ? copy.scopeApp : copy.scopeSite;
}

function tabLabel(key: SettingsTabKey, copy: ReturnType<typeof settingsCopy>): string {
  return key === 'protection' ? messages.mediaProtection.navLabel : copy.tabs[key];
}

function NavTabIcon(props: { readonly tab: SettingsTabKey }): ReactElement {
  switch (props.tab) {
    case 'app':
      return <SlidersIcon size={16} />;
    case 'site':
      return <GlobeIcon size={16} />;
    case 'theme':
      return <PaletteIcon size={16} />;
    case 'protection':
      return <WatermarkFrameIcon size={16} />;
    case 'storage':
      return <HardDriveIcon size={16} />;
    case 'agent':
      return <PlugIcon size={16} />;
    case 'account':
      return <ShieldCheckIcon size={16} />;
    case 'history':
      return <HistoryIcon size={16} />;
    case 'about':
      return <InfoIcon size={16} />;
  }
}

const LOCALE_SWITCHER_MODES: readonly LocaleSwitcherModeView[] = [
  'header-dropdown',
  'header-inline',
  'footer',
  'hidden',
];

function LocaleSwitcherModeIcon(props: { readonly mode: LocaleSwitcherModeView }): ReactElement {
  switch (props.mode) {
    case 'header-dropdown':
      return <PanelTopIcon size={16} />;
    case 'header-inline':
      return <LanguagesIcon size={16} />;
    case 'footer':
      return <PanelBottomIcon size={16} />;
    case 'hidden':
      return <EyeOffIcon size={16} />;
  }
}

function isPendingFooterLinkItem(row: FooterLinkItemView): boolean {
  const trimmedUrl = row.url.trim();
  if (trimmedUrl.toLowerCase().startsWith('https://beian.mps.gov.cn/')) {
    try {
      const parsed = new URL(trimmedUrl);
      const match = /(?:^|[?#&])code=([^&#]*)/iu.exec(`${parsed.search}${parsed.hash}`);
      if (parsed.hostname.toLowerCase() === 'beian.mps.gov.cn' && match !== null) {
        return !/^\d+$/u.test(match[1] ?? '');
      }
    } catch {
      return false;
    }
  }
  const hasAnyLabel = Object.values(row.label).some(
    (val) => typeof val === 'string' && val.trim().length > 0,
  );
  return !hasAnyLabel && (trimmedUrl === '' || trimmedUrl === 'https://');
}

export function SettingsPage(props: SettingsPageProps): ReactElement {
  const lang = useUiLanguage();
  const { runtimeMode, authenticated, onLogout } = useRuntimeContext();
  const isServer = runtimeMode === 'server';
  const copy = settingsCopy(lang);
  const readOnly = props.readOnly === true;

  const hasUpdateBridge =
    !isServer && props.updateBridge !== undefined && props.updateBridge !== null;
  const showAgentChapter = !isServer;
  const desktopBridgeAvailable =
    !isServer && typeof window !== 'undefined' && window.psbDesktop !== undefined;

  const [navCollapsed, setNavCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState<SettingsTabKey>('app');
  const [localTheme, setLocalTheme] = useState<ThemeName>(readStoredTheme);
  const effectiveTheme = props.theme ?? localTheme;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const scrollLockUntilRef = useRef(0);
  const scrollSpyRafRef = useRef<number | null>(null);
  const settingsNavRef = useRef<HTMLElement | null>(null);
  const workbenchThemeGroupRef = useRef<HTMLDivElement | null>(null);

  const [saveAttempted, setSaveAttempted] = useState(false);
  const [editedName, setEditedName] = useState<string | null>(null);
  const [editedAuthor, setEditedAuthor] = useState<string | null>(null);
  const [editedBasePath, setEditedBasePath] = useState<string | null>(null);
  const [editedLocales, setEditedLocales] = useState<readonly string[] | null>(null);
  const [editedSourceLocale, setEditedSourceLocale] = useState<string | null>(null);
  const [editedFooter, setEditedFooter] = useState<Record<string, string> | null>(null);
  const [editedFooterLinks, setEditedFooterLinks] = useState<readonly FooterLinkItemView[] | null>(
    null,
  );
  const [activeFooterLocale, setActiveFooterLocale] = useState<string>(props.site.sourceLocale);
  const [editedParamsEnabled, setEditedParamsEnabled] = useState<boolean | null>(null);
  const [loadedDefaultLightbox, setLoadedDefaultLightbox] = useState<boolean | undefined>(
    undefined,
  );
  const [editedDefaultLightbox, setEditedDefaultLightbox] = useState<boolean | null>(null);
  const [loadedLocaleSwitcher, setLoadedLocaleSwitcher] = useState<
    LocaleSwitcherModeView | undefined
  >(undefined);
  const [editedLocaleSwitcher, setEditedLocaleSwitcher] = useState<LocaleSwitcherModeView | null>(
    null,
  );
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [failureKind, setFailureKind] = useState<ErrorKind | undefined>(undefined);

  const [editedTheme, setEditedTheme] = useState<SiteThemeView | null>(null);
  const [themeStatus, setThemeStatus] = useState<SaveStatus>('idle');
  const [themeFailureKind, setThemeFailureKind] = useState<ErrorKind | undefined>(undefined);

  const [loadedMediaProtection, setLoadedMediaProtection] = useState<
    MediaProtectionSettingsView | undefined
  >(undefined);
  const [loadedAssets, setLoadedAssets] = useState<readonly AssetSummaryView[]>([]);
  const [editedProtection, setEditedProtection] = useState<MediaProtectionSettingsView | null>(
    null,
  );
  const [reapplyingProtection, setReapplyingProtection] = useState(false);
  const [reapplySummary, setReapplySummary] = useState<string | null>(null);
  const [reapplyError, setReapplyError] = useState<string | null>(null);

  const stateSeqRef = useRef(0);
  const aliveRef = useRef(true);
  const savingRef = useRef(false);
  const savingThemeRef = useRef(false);
  const reapplyingRef = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (props.client === undefined) {
      return;
    }
    let alive = true;
    const loadProjectState = (): void => {
      if (props.client === undefined) {
        return;
      }
      const seq = ++stateSeqRef.current;
      void props.client
        .state()
        .then((res) => {
          if (!alive || seq !== stateSeqRef.current || !res.ok) {
            return;
          }
          setLoadedMediaProtection(res.value.project.settings.mediaProtection);
          setLoadedDefaultLightbox(res.value.project.settings.defaultLightbox === true);
          if (res.value.project.settings.localeSwitcher !== undefined) {
            setLoadedLocaleSwitcher(res.value.project.settings.localeSwitcher);
          }
          setLoadedAssets(res.value.assets ?? []);
        })
        .catch(() => undefined);
    };
    loadProjectState();
    if (typeof window !== 'undefined') {
      window.addEventListener('psb:state-changed', loadProjectState);
    }
    return () => {
      alive = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('psb:state-changed', loadProjectState);
      }
    };
  }, [props.client, props.restoreRevision]);

  const refreshAssetsOnly = useCallback(async (): Promise<void> => {
    if (props.client === undefined) return;
    const res = await props.client.state().catch(() => null);
    if (aliveRef.current && res !== null && res.ok) {
      setLoadedAssets(res.value.assets ?? []);
    }
  }, [props.client]);

  const lastRestoreRevisionRef = useRef(props.restoreRevision);
  const draftRevRef = useRef(0);
  const themeRevRef = useRef(0);
  const nonThemeDirtyRef = useRef(false);
  const markDraftEdited = (isTheme = false): void => {
    draftRevRef.current += 1;
    if (isTheme) {
      themeRevRef.current += 1;
    }
  };
  useEffect(() => {
    if (props.restoreRevision === lastRestoreRevisionRef.current) {
      return;
    }
    lastRestoreRevisionRef.current = props.restoreRevision;
    draftRevRef.current += 1;
    themeRevRef.current += 1;
    setEditedName(null);
    setEditedAuthor(null);
    setEditedBasePath(null);
    setEditedLocales(null);
    setEditedSourceLocale(null);
    setEditedFooter(null);
    setEditedFooterLinks(null);
    setEditedTheme(null);
    setEditedParamsEnabled(null);
    setEditedDefaultLightbox(null);
    setEditedLocaleSwitcher(null);
    setEditedProtection(null);
    setReapplyError(null);
    setReapplySummary(null);
  }, [props.restoreRevision]);

  const [dirCopied, setDirCopied] = useState(false);
  const dirCopyTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (dirCopyTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(dirCopyTimerRef.current);
        dirCopyTimerRef.current = null;
      }
    };
  }, []);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [restoreCommitTarget, setRestoreCommitTarget] = useState<{
    readonly id: string;
    readonly summary: string;
    readonly date: string;
    readonly isCurrent: boolean;
  } | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const loggingOutRef = useRef(false);

  const name = editedName ?? props.site.name;
  const author = editedAuthor ?? props.site.author;
  const basePath = editedBasePath ?? props.site.basePath;
  const currentLocales = editedLocales ?? props.site.locales;
  const currentSourceLocale = editedSourceLocale ?? props.site.sourceLocale;
  const baselineFooter = cleanFooterMap(props.site.footer);
  const currentFooter = editedFooter ?? baselineFooter;
  const baselineFooterLinks = cloneFooterLinks(props.site.footerLinks);
  const currentFooterLinks = editedFooterLinks ?? baselineFooterLinks;
  const footerLinksValidation = validateFooterLinks(currentFooterLinks);
  const footerActiveLoc = currentLocales.includes(activeFooterLocale)
    ? activeFooterLocale
    : currentSourceLocale;
  const footerFilledCount = currentLocales.filter(
    (loc) => (currentFooter[loc] ?? '').trim().length > 0,
  ).length;
  const activeTheme = editedTheme ?? props.site.theme;
  const baselineParams = props.paramsEnabled ?? true;
  const currentParamsEnabled = editedParamsEnabled ?? baselineParams;
  const baselineDefaultLightbox = props.defaultLightbox ?? loadedDefaultLightbox ?? false;
  const currentDefaultLightbox = editedDefaultLightbox ?? baselineDefaultLightbox;
  const baselineLocaleSwitcher = props.localeSwitcher ?? loadedLocaleSwitcher ?? 'header-dropdown';
  const currentLocaleSwitcher = editedLocaleSwitcher ?? baselineLocaleSwitcher;

  const baselineProtection =
    props.mediaProtection ?? loadedMediaProtection ?? DEFAULT_MEDIA_PROTECTION;
  const currentProtection = editedProtection ?? baselineProtection;
  const normalizedCurrentProtection = normalizeMediaProtection(currentProtection);
  const protectionLogoMissing =
    props.schemaVersion !== 1 &&
    normalizedCurrentProtection.watermark.enabled &&
    normalizedCurrentProtection.watermark.mode === 'logo' &&
    !normalizedCurrentProtection.watermark.logoAssetId &&
    !(
      normalizedCurrentProtection.watermark.logoPath &&
      normalizedCurrentProtection.watermark.logoPath.trim().length > 0
    );

  const trimmedName = name.trim();
  const trimmedAuthor = author.trim();
  const nameEmpty = trimmedName === '';
  const basePathError = BASE_PATH_PATTERN.test(basePath) ? null : copy.basePathInvalid;
  const localesInvalid =
    currentLocales.length === 0 || !currentLocales.includes(currentSourceLocale);
  const footerLinksOnlyPending =
    footerLinksValidation.hasError &&
    !footerLinksValidation.tooMany &&
    !saveAttempted &&
    currentFooterLinks.every((item, idx) => {
      const err = footerLinksValidation.rowErrors[idx];
      if (err === undefined || (!err.labelMissing && !err.labelTooLong && !err.urlInvalid)) {
        return true;
      }
      return !err.labelTooLong && isPendingFooterLinkItem(item);
    });
  const hasValidationError =
    nameEmpty ||
    basePathError !== null ||
    localesInvalid ||
    footerLinksValidation.hasError ||
    protectionLogoMissing;
  const hasBlockingValidationError =
    nameEmpty ||
    basePathError !== null ||
    localesInvalid ||
    protectionLogoMissing ||
    (footerLinksValidation.hasError && !footerLinksOnlyPending);

  const nameDirty = trimmedName !== props.site.name;
  const authorDirty = trimmedAuthor !== props.site.author;
  const basePathDirty = basePath !== props.site.basePath;
  const localesDirty =
    props.schemaVersion !== 1 &&
    (editedLocales !== null || editedSourceLocale !== null) &&
    (currentLocales.length !== props.site.locales.length ||
      currentLocales.some((loc, idx) => loc !== props.site.locales[idx]) ||
      currentSourceLocale !== props.site.sourceLocale);
  const footerDirty =
    props.schemaVersion !== 1 &&
    editedFooter !== null &&
    !sameStringMap(currentFooter, baselineFooter);
  const footerLinksDirty =
    props.schemaVersion !== 1 &&
    editedFooterLinks !== null &&
    !sameFooterLinks(currentFooterLinks, baselineFooterLinks);
  const siteDirty =
    nameDirty || authorDirty || basePathDirty || localesDirty || footerDirty || footerLinksDirty;

  const paramsDirty =
    props.paramsEnabled !== undefined &&
    props.schemaVersion !== 1 &&
    editedParamsEnabled !== null &&
    editedParamsEnabled !== props.paramsEnabled;

  const defaultLightboxDirty =
    props.schemaVersion !== 1 &&
    editedDefaultLightbox !== null &&
    editedDefaultLightbox !== baselineDefaultLightbox;

  const localeSwitcherDirty =
    props.schemaVersion !== 1 &&
    editedLocaleSwitcher !== null &&
    editedLocaleSwitcher !== baselineLocaleSwitcher;

  const themeDirtyCount =
    props.schemaVersion !== 1 && editedTheme !== null
      ? countThemeDiffs(editedTheme, props.site.theme)
      : 0;
  const themeDirty = themeDirtyCount > 0;

  const protectionDirty =
    props.schemaVersion !== 1 &&
    editedProtection !== null &&
    JSON.stringify(normalizeMediaProtection(editedProtection)) !==
      JSON.stringify(normalizeMediaProtection(baselineProtection));

  const dirtyCount =
    (nameDirty ? 1 : 0) +
    (authorDirty ? 1 : 0) +
    (basePathDirty ? 1 : 0) +
    (localesDirty ? 1 : 0) +
    (footerDirty ? 1 : 0) +
    (footerLinksDirty ? 1 : 0) +
    (paramsDirty ? 1 : 0) +
    (defaultLightboxDirty ? 1 : 0) +
    (localeSwitcherDirty ? 1 : 0) +
    (protectionDirty ? 1 : 0) +
    themeDirtyCount;

  useEffect(() => {
    nonThemeDirtyRef.current =
      siteDirty || paramsDirty || defaultLightboxDirty || localeSwitcherDirty || protectionDirty;
  }, [defaultLightboxDirty, localeSwitcherDirty, paramsDirty, protectionDirty, siteDirty]);

  useEffect(() => {
    if (dirtyCount === 0 || typeof window === 'undefined') {
      return;
    }
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    const onBeforeRouteChange = (event: Event): void => {
      if (!window.confirm(copy.leaveUnsavedConfirm)) {
        event.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener(BEFORE_ROUTE_CHANGE, onBeforeRouteChange);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener(BEFORE_ROUTE_CHANGE, onBeforeRouteChange);
    };
  }, [copy.leaveUnsavedConfirm, dirtyCount]);

  const presetValue = props.site.styleFamily?.id ?? props.site.preset ?? '';
  const showPresetRow = props.schemaVersion !== 2 && presetValue.length > 0;

  const clearFeedback = (): void => {
    if (status !== 'idle') {
      setStatus('idle');
      setFailureKind(undefined);
    }
  };

  const handleThemeChange = (next: string): void => {
    const normalized: ThemeName = next === 'light' ? 'light' : 'dark';
    startTransition(() => {
      if (props.onThemeChange !== undefined) {
        props.onThemeChange(normalized);
        return;
      }
      setLocalTheme(normalized);
      writeStoredTheme(normalized);
      syncPortalThemes(normalized);
    });
  };

  const isV1 = props.schemaVersion === 1;
  const isSavingAny = status === 'saving' || reapplyingProtection || themeStatus === 'saving';

  const handleDiscard = (): void => {
    if (
      readOnly ||
      isSavingAny ||
      savingRef.current ||
      savingThemeRef.current ||
      reapplyingRef.current
    ) {
      return;
    }
    markDraftEdited(true);
    setSaveAttempted(false);
    setEditedName(null);
    setEditedAuthor(null);
    setEditedBasePath(null);
    setEditedLocales(null);
    setEditedSourceLocale(null);
    setEditedFooter(null);
    setEditedFooterLinks(null);
    setEditedParamsEnabled(null);
    setEditedDefaultLightbox(null);
    setEditedLocaleSwitcher(null);
    setEditedProtection(null);
    setEditedTheme(null);
    setStatus('idle');
    setFailureKind(undefined);
    setThemeStatus('idle');
    setThemeFailureKind(undefined);
  };

  const handleSave = (): void => {
    if (
      readOnly ||
      isV1 ||
      isSavingAny ||
      savingRef.current ||
      savingThemeRef.current ||
      reapplyingRef.current ||
      dirtyCount === 0
    ) {
      return;
    }
    if (hasValidationError) {
      setSaveAttempted(true);
      setStatus('failed');
      setFailureKind('schema');
      return;
    }
    setSaveAttempted(false);
    const savingTheme = themeDirty && props.schemaVersion !== 1 && editedTheme !== null;
    const sentSiteDirty = siteDirty;
    const sentLocalesDirty = localesDirty;
    const sentFooterDirty = footerDirty;
    const sentFooterLinksDirty = footerLinksDirty;
    const sentParamsDirty = paramsDirty;
    const sentDefaultLightboxDirty = defaultLightboxDirty;
    const sentLocaleSwitcherDirty = localeSwitcherDirty;
    const sentProtectionDirty = protectionDirty;
    const sentEditedName = editedName;
    const sentEditedAuthor = editedAuthor;
    const sentEditedBasePath = editedBasePath;
    const sentEditedLocales = editedLocales;
    const sentEditedSourceLocale = editedSourceLocale;
    const sentEditedFooter = editedFooter;
    const sentEditedFooterLinks = editedFooterLinks;
    const sentEditedParamsEnabled = editedParamsEnabled;
    const sentEditedDefaultLightbox = editedDefaultLightbox;
    const sentEditedLocaleSwitcher = editedLocaleSwitcher;
    const sentEditedProtection = editedProtection;
    const sentEditedTheme = editedTheme;
    const startRev = draftRevRef.current;
    const startThemeRev = themeRevRef.current;

    savingRef.current = true;
    setStatus('saving');
    setFailureKind(undefined);

    const includeSiteCore = sentSiteDirty || !savingTheme;
    const sitePatch: Record<string, unknown> = {};
    if (includeSiteCore) {
      sitePatch['name'] = trimmedName;
      sitePatch['author'] = trimmedAuthor;
      sitePatch['basePath'] = basePath;
      if (sentLocalesDirty) {
        sitePatch['locales'] = [...currentLocales];
        sitePatch['sourceLocale'] = currentSourceLocale;
      }
      if (sentFooterDirty) {
        sitePatch['footer'] = cleanFooterForSave(currentFooter);
      }
      if (sentFooterLinksDirty) {
        sitePatch['footerLinks'] = cleanFooterLinksForSave(currentFooterLinks);
      }
    }
    if (savingTheme && sentEditedTheme !== null) {
      sitePatch['theme'] = sentEditedTheme;
    }

    const patch: Record<string, unknown> = { site: sitePatch };
    if (
      sentParamsDirty ||
      sentDefaultLightboxDirty ||
      sentLocaleSwitcherDirty ||
      sentProtectionDirty
    ) {
      patch['settings'] = {
        params: { enabled: currentParamsEnabled },
        ...(sentDefaultLightboxDirty ? { defaultLightbox: currentDefaultLightbox } : {}),
        ...(sentLocaleSwitcherDirty ? { localeSwitcher: currentLocaleSwitcher } : {}),
        ...(sentProtectionDirty
          ? { mediaProtection: normalizeMediaProtection(currentProtection) }
          : {}),
      };
    }

    const savedDefaultLightbox = sentDefaultLightboxDirty ? currentDefaultLightbox : null;
    const savedLocaleSwitcher = sentLocaleSwitcherDirty ? currentLocaleSwitcher : null;
    const savedProtection = sentProtectionDirty
      ? normalizeMediaProtection(currentProtection)
      : null;
    void props
      .onSave(patch)
      .then((outcome) => {
        if (!aliveRef.current) {
          return;
        }
        if (outcome.ok) {
          if (includeSiteCore) {
            setEditedName((prev) => (prev === sentEditedName ? null : prev));
            setEditedAuthor((prev) => (prev === sentEditedAuthor ? null : prev));
            setEditedBasePath((prev) => (prev === sentEditedBasePath ? null : prev));
            if (sentLocalesDirty) {
              setEditedLocales((prev) => (prev === sentEditedLocales ? null : prev));
              setEditedSourceLocale((prev) => (prev === sentEditedSourceLocale ? null : prev));
            }
            if (sentFooterDirty) {
              setEditedFooter((prev) => (prev === sentEditedFooter ? null : prev));
            }
            if (sentFooterLinksDirty) {
              setEditedFooterLinks((prev) => (prev === sentEditedFooterLinks ? null : prev));
            }
          }
          if (sentParamsDirty) {
            setEditedParamsEnabled((prev) => (prev === sentEditedParamsEnabled ? null : prev));
          }
          if (sentDefaultLightboxDirty) {
            setEditedDefaultLightbox((prev) => (prev === sentEditedDefaultLightbox ? null : prev));
          }
          if (sentLocaleSwitcherDirty) {
            setEditedLocaleSwitcher((prev) => (prev === sentEditedLocaleSwitcher ? null : prev));
          }
          if (sentProtectionDirty) {
            setEditedProtection((prev) => (prev === sentEditedProtection ? null : prev));
          }
          if (savingTheme) {
            setEditedTheme((prev) => (prev === sentEditedTheme ? null : prev));
          }
          setStatus(draftRevRef.current === startRev ? 'saved' : 'idle');
          setFailureKind(undefined);
          if (savedDefaultLightbox !== null) {
            setLoadedDefaultLightbox(savedDefaultLightbox);
          }
          if (savedLocaleSwitcher !== null) {
            setLoadedLocaleSwitcher(savedLocaleSwitcher);
          }
          if (savedProtection !== null) {
            setLoadedMediaProtection(savedProtection);
          }
          if (savingTheme) {
            setThemeStatus(themeRevRef.current === startThemeRev ? 'saved' : 'idle');
            setThemeFailureKind(undefined);
          }
        } else {
          setStatus('failed');
          setFailureKind(outcome.errorKind);
        }
      })
      .catch(() => {
        if (!aliveRef.current) {
          return;
        }
        setStatus('failed');
        setFailureKind('env');
      })
      .finally(() => {
        savingRef.current = false;
      });
  };

  const handleSaveAndReapplyProtection = async (): Promise<void> => {
    if (
      readOnly ||
      isSavingAny ||
      reapplyingRef.current ||
      savingRef.current ||
      savingThemeRef.current ||
      props.schemaVersion === 1
    ) {
      return;
    }
    setReapplyError(null);
    setReapplySummary(null);
    if (protectionLogoMissing || (siteDirty && hasValidationError)) {
      setSaveAttempted(true);
      setStatus('failed');
      setFailureKind('schema');
      setReapplyError(errorKindLabels['schema']);
      return;
    }
    reapplyingRef.current = true;
    setReapplyingProtection(true);
    try {
      const normalized = normalizeMediaProtection(currentProtection);
      const sentSiteDirty = siteDirty;
      const sentLocalesDirty = localesDirty;
      const sentFooterDirty = footerDirty;
      const sentFooterLinksDirty = footerLinksDirty;
      const sentParamsDirty = paramsDirty;
      const sentDefaultLightboxDirty = defaultLightboxDirty;
      const sentLocaleSwitcherDirty = localeSwitcherDirty;
      const sentProtectionDirty = protectionDirty;
      const sentDefaultLightboxValue = currentDefaultLightbox;
      const sentLocaleSwitcherValue = currentLocaleSwitcher;
      const sentEditedName = editedName;
      const sentEditedAuthor = editedAuthor;
      const sentEditedBasePath = editedBasePath;
      const sentEditedLocales = editedLocales;
      const sentEditedSourceLocale = editedSourceLocale;
      const sentEditedFooter = editedFooter;
      const sentEditedFooterLinks = editedFooterLinks;
      const sentEditedParamsEnabled = editedParamsEnabled;
      const sentEditedDefaultLightbox = editedDefaultLightbox;
      const sentEditedLocaleSwitcher = editedLocaleSwitcher;
      const sentEditedProtection = editedProtection;
      const startRev = draftRevRef.current;

      if (
        sentProtectionDirty ||
        sentParamsDirty ||
        sentDefaultLightboxDirty ||
        sentLocaleSwitcherDirty ||
        sentSiteDirty
      ) {
        const sitePatch: Record<string, unknown> = {};
        if (sentSiteDirty) {
          sitePatch['name'] = trimmedName;
          sitePatch['author'] = trimmedAuthor;
          sitePatch['basePath'] = basePath;
          if (sentLocalesDirty) {
            sitePatch['locales'] = [...currentLocales];
            sitePatch['sourceLocale'] = currentSourceLocale;
          }
          if (sentFooterDirty) {
            sitePatch['footer'] = cleanFooterForSave(currentFooter);
          }
          if (sentFooterLinksDirty) {
            sitePatch['footerLinks'] = cleanFooterLinksForSave(currentFooterLinks);
          }
        }
        const outcome = await props.onSave({
          ...(Object.keys(sitePatch).length > 0 ? { site: sitePatch } : {}),
          settings: {
            params: { enabled: currentParamsEnabled },
            ...(sentDefaultLightboxDirty ? { defaultLightbox: sentDefaultLightboxValue } : {}),
            ...(sentLocaleSwitcherDirty ? { localeSwitcher: sentLocaleSwitcherValue } : {}),
            mediaProtection: normalized,
          },
        });
        if (!aliveRef.current) {
          return;
        }
        if (!outcome.ok) {
          setReapplyError(errorKindLabels[outcome.errorKind]);
          return;
        }
        setLoadedMediaProtection(normalized);
        if (sentDefaultLightboxDirty) {
          setLoadedDefaultLightbox(sentDefaultLightboxValue);
        }
        if (sentLocaleSwitcherDirty) {
          setLoadedLocaleSwitcher(sentLocaleSwitcherValue);
        }
        setEditedProtection((prev) => (prev === sentEditedProtection ? null : prev));
        if (sentParamsDirty) {
          setEditedParamsEnabled((prev) => (prev === sentEditedParamsEnabled ? null : prev));
        }
        if (sentDefaultLightboxDirty) {
          setEditedDefaultLightbox((prev) => (prev === sentEditedDefaultLightbox ? null : prev));
        }
        if (sentLocaleSwitcherDirty) {
          setEditedLocaleSwitcher((prev) => (prev === sentEditedLocaleSwitcher ? null : prev));
        }
        if (sentSiteDirty) {
          setEditedName((prev) => (prev === sentEditedName ? null : prev));
          setEditedAuthor((prev) => (prev === sentEditedAuthor ? null : prev));
          setEditedBasePath((prev) => (prev === sentEditedBasePath ? null : prev));
          if (sentLocalesDirty) {
            setEditedLocales((prev) => (prev === sentEditedLocales ? null : prev));
            setEditedSourceLocale((prev) => (prev === sentEditedSourceLocale ? null : prev));
          }
          if (sentFooterDirty) {
            setEditedFooter((prev) => (prev === sentEditedFooter ? null : prev));
          }
          if (sentFooterLinksDirty) {
            setEditedFooterLinks((prev) => (prev === sentEditedFooterLinks ? null : prev));
          }
        }
        setStatus(draftRevRef.current === startRev ? 'saved' : 'idle');
      }

      if (props.client !== undefined) {
        const reapplyRes = await props.client.reapplyMediaProtection();
        if (!aliveRef.current) {
          return;
        }
        if (!reapplyRes.ok) {
          setReapplyError(errorKindLabels[reapplyRes.errorKind]);
          return;
        }
        setReapplySummary(
          interpolate(messages.mediaProtection.reapplyResult, {
            total: reapplyRes.value.total,
            rebuilt: reapplyRes.value.rebuilt,
            cached: reapplyRes.value.cached,
          }),
        );
      }
      props.onBuildPreview?.();
    } catch {
      if (aliveRef.current) {
        setReapplyError(errorKindLabels['env']);
      }
    } finally {
      reapplyingRef.current = false;
      if (aliveRef.current) {
        setReapplyingProtection(false);
      }
    }
  };

  const handleSaveTheme = (): void => {
    if (
      readOnly ||
      props.schemaVersion === 1 ||
      isSavingAny ||
      savingRef.current ||
      savingThemeRef.current ||
      reapplyingRef.current ||
      !themeDirty ||
      editedTheme === null
    ) {
      return;
    }
    const sentEditedTheme = editedTheme;
    const startThemeRev = themeRevRef.current;
    savingThemeRef.current = true;
    setThemeStatus('saving');
    setThemeFailureKind(undefined);
    void props
      .onSave({ site: { theme: sentEditedTheme } })
      .then((outcome) => {
        if (!aliveRef.current) {
          return;
        }
        if (outcome.ok) {
          setEditedTheme((prev) => (prev === sentEditedTheme ? null : prev));
          const themeUnchanged = themeRevRef.current === startThemeRev;
          setThemeStatus(themeUnchanged ? 'saved' : 'idle');
          setThemeFailureKind(undefined);
          if (themeUnchanged && !nonThemeDirtyRef.current) {
            setStatus('saved');
            setFailureKind(undefined);
          }
        } else {
          setThemeStatus('failed');
          setThemeFailureKind(outcome.errorKind);
        }
      })
      .catch(() => {
        if (!aliveRef.current) {
          return;
        }
        setThemeStatus('failed');
        setThemeFailureKind('env');
      })
      .finally(() => {
        savingThemeRef.current = false;
      });
  };

  const scrollEndCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => {
      scrollEndCleanupRef.current?.();
      scrollEndCleanupRef.current = null;
      if (scrollSpyRafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(scrollSpyRafRef.current);
        scrollSpyRafRef.current = null;
      }
    };
  }, []);

  const jumpToChapter = (key: SettingsTabKey): void => {
    startTransition(() => {
      setActiveTab(key);
    });
    const container = scrollRef.current;
    if (container === null) {
      return;
    }
    scrollEndCleanupRef.current?.();
    scrollEndCleanupRef.current = null;

    let nextTop = 0;
    if (key !== 'app') {
      const target = container.querySelector<HTMLElement>(`#set-sec-${key}`);
      if (target === null) {
        return;
      }
      const containerRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      nextTop = Math.max(0, container.scrollTop + (targetRect.top - containerRect.top) - 20);
    }

    if (Math.abs(nextTop - container.scrollTop) < 1) {
      scrollLockUntilRef.current = 0;
      return;
    }

    const lockUntil = nowMs() + 1200;
    scrollLockUntilRef.current = lockUntil;
    const onScrollEnd = (): void => {
      if (scrollLockUntilRef.current === lockUntil) {
        scrollLockUntilRef.current = 0;
      }
      scrollEndCleanupRef.current = null;
    };
    container.addEventListener('scrollend', onScrollEnd, { once: true });
    scrollEndCleanupRef.current = () => {
      container.removeEventListener('scrollend', onScrollEnd);
    };
    container.scrollTo({ top: nextTop, behavior: 'smooth' });
  };

  const syncScrollSpyNow = useCallback((): void => {
    if (nowMs() < scrollLockUntilRef.current) {
      return;
    }
    const container = scrollRef.current;
    if (container === null) {
      return;
    }
    const chapters = Array.from(container.querySelectorAll<HTMLElement>('[data-sec-key]'));
    if (chapters.length === 0) {
      return;
    }
    let nextActive: SettingsTabKey = (chapters[0]?.dataset['secKey'] as SettingsTabKey) ?? 'app';
    const atBottom =
      container.scrollHeight > container.clientHeight + 24 &&
      container.scrollTop + container.clientHeight >= container.scrollHeight - 18;
    if (atBottom) {
      nextActive =
        (chapters[chapters.length - 1]?.dataset['secKey'] as SettingsTabKey) ?? 'history';
    } else {
      const containerTop = container.getBoundingClientRect().top;
      for (const sec of chapters) {
        if (sec.getBoundingClientRect().top - containerTop <= 88) {
          const k = sec.dataset['secKey'] as SettingsTabKey | undefined;
          if (k !== undefined) {
            nextActive = k;
          }
        }
      }
    }
    setActiveTab((prev) => (prev === nextActive ? prev : nextActive));
  }, []);

  const handleScrollSpy = useCallback((): void => {
    if (nowMs() < scrollLockUntilRef.current) {
      return;
    }
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      syncScrollSpyNow();
      return;
    }
    if (scrollSpyRafRef.current !== null) {
      return;
    }
    scrollSpyRafRef.current = window.requestAnimationFrame(() => {
      scrollSpyRafRef.current = null;
      syncScrollSpyNow();
    });
  }, [syncScrollSpyNow]);

  const siteTabs: readonly SettingsTabKey[] = [
    'site',
    'theme',
    ...(props.schemaVersion !== 1 ? (['protection'] as const) : []),
    'storage',
    ...(showAgentChapter ? (['agent'] as const) : []),
    ...(isServer ? (['account'] as const) : []),
    'history',
    'about',
  ];
  const visibleTabs: readonly SettingsTabKey[] = ['app', ...siteTabs];

  const navHorizontal = useSyncExternalStore(
    subscribeNarrowSettingsNav,
    getNarrowSettingsNavSnapshot,
    getNarrowSettingsNavServerSnapshot,
  );

  const settingsNavFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    orientation: navHorizontal ? 'horizontal' : 'vertical',
    activeKey: activeTab,
    activeSelector: '.settings-nav-btn[aria-selected="true"]',
    radius: 8,
    maxStretchPx: 18,
    keyboardNav: false,
    layoutKey: `${lang}:${navCollapsed ? '1' : '0'}:${visibleTabs.join(',')}:${navHorizontal ? 'h' : 'v'}`,
  });

  const settingsNavFade = useScrollEdgeFade<HTMLElement>({
    axis: 'x',
    ref: settingsNavRef,
    disabled: !navHorizontal,
    layoutKey: `${lang}:${visibleTabs.join(',')}:${navHorizontal ? 'h' : 'v'}`,
  });

  const footerLocaleFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: footerActiveLoc,
    activeSelector: '[aria-selected="true"]',
    layoutKey: `${lang}:${currentLocales.join(',')}`,
  });

  const footerLocaleFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: footerLocaleFluid.containerRef,
    layoutKey: `${lang}:${currentLocales.join(',')}`,
  });

  const localeModeFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'stretchy-pill',
    activeKey: currentLocaleSwitcher,
    activeSelector: '[aria-pressed="true"]',
    layoutKey: lang,
    disabled: props.schemaVersion === 1,
  });

  useTablistKeyboard(workbenchThemeGroupRef, {
    orientation: 'horizontal',
    itemSelector: '[role="radio"]',
  });

  const timeline = props.timeline;
  const allCommits = timeline?.status === 'ready' ? timeline.commits : [];
  const visibleCommits = historyExpanded ? allCommits : allCommits.slice(0, 10);

  let saveBarTone: 'ok' | 'warn' | 'err' = 'ok';
  let saveDotTone: 'ok' | 'warn' | 'gold' | 'danger' = 'ok';
  let saveBarText = copy.savedState;

  if (readOnly) {
    saveBarTone = 'warn';
    saveDotTone = 'warn';
    saveBarText = copy.readonlyBadge;
  } else if (status === 'saving') {
    saveBarTone = 'warn';
    saveDotTone = 'gold';
    saveBarText = messages.settings.saving;
  } else if (status === 'failed') {
    saveBarTone = 'err';
    saveDotTone = 'danger';
    saveBarText =
      failureKind !== undefined
        ? `${messages.settings.saveFailed}${messages.app.colon}${errorKindLabels[failureKind]}`
        : messages.settings.saveFailed;
  } else if (dirtyCount > 0 && hasBlockingValidationError) {
    saveBarTone = 'err';
    saveDotTone = 'danger';
    saveBarText = copy.invalidForm;
  } else if (dirtyCount > 0) {
    saveBarTone = 'warn';
    saveDotTone = 'warn';
    saveBarText = interpolate(copy.unsavedCount, { count: dirtyCount });
  }

  const resolveFocusedTabKey = (node: EventTarget | null): SettingsTabKey | null => {
    if (node === null || typeof node !== 'object') {
      return null;
    }
    const prefix = 'settings-tab-';
    const el = node as {
      readonly id?: unknown;
      readonly closest?: (selector: string) => { readonly id?: unknown } | null;
    };
    const rawId =
      typeof el.id === 'string' && el.id.startsWith(prefix)
        ? el.id
        : typeof el.closest === 'function'
          ? el.closest(`[id^="${prefix}"]`)?.id
          : undefined;
    if (typeof rawId !== 'string' || !rawId.startsWith(prefix)) {
      return null;
    }
    const candidate = rawId.slice(prefix.length);
    return visibleTabs.find((tab) => tab === candidate) ?? null;
  };

  const handleSettingsTabKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented) {
      return;
    }
    const prevKey = navHorizontal ? 'ArrowLeft' : 'ArrowUp';
    const nextKey = navHorizontal ? 'ArrowRight' : 'ArrowDown';
    const focusedTab =
      resolveFocusedTabKey(event.target) ??
      (typeof document !== 'undefined' ? resolveFocusedTabKey(document.activeElement) : null);
    const currentIndex = visibleTabs.indexOf(focusedTab ?? activeTab);
    if (currentIndex < 0) {
      return;
    }
    let nextIndex = -1;
    if (event.key === nextKey) {
      nextIndex = (currentIndex + 1) % visibleTabs.length;
    } else if (event.key === prevKey) {
      nextIndex = (currentIndex - 1 + visibleTabs.length) % visibleTabs.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = visibleTabs.length - 1;
    }
    if (nextIndex < 0) {
      return;
    }
    const targetTab = visibleTabs[nextIndex];
    if (targetTab === undefined) {
      return;
    }
    event.preventDefault();
    jumpToChapter(targetTab);
    if (typeof document !== 'undefined') {
      document.getElementById(`settings-tab-${targetTab}`)?.focus();
    }
  };

  return (
    <div
      className="settings-layout"
      data-left-collapsed={navCollapsed ? 'true' : 'false'}
      data-psb="settings-page"
    >
      <nav
        aria-label={copy.navAria}
        className={`settings-nav ${settingsNavFade.className}`}
        id="settings-nav"
        ref={settingsNavRef}
      >
        <div className="settings-nav-head">{copy.navTitle}</div>
        <div {...settingsNavFluid.railProps} className="settings-nav-list">
          {settingsNavFluid.indicator}
          <div className="settings-nav-group-label" id="settings-group-app">
            {copy.scopeApp}
          </div>
          <div
            aria-labelledby="settings-group-app"
            aria-orientation={navHorizontal ? 'horizontal' : 'vertical'}
            className="settings-nav-group-tabs"
            onKeyDown={handleSettingsTabKeyDown}
            role="tablist"
          >
            <button
              aria-controls="set-sec-app"
              aria-selected={activeTab === 'app'}
              className="settings-nav-btn"
              data-psb="settings-tab-app"
              id="settings-tab-app"
              onClick={() => {
                jumpToChapter('app');
              }}
              role="tab"
              tabIndex={activeTab === 'app' ? 0 : -1}
              type="button"
            >
              <NavTabIcon tab="app" />
              <span className="settings-nav-label">{copy.tabs.app}</span>
            </button>
          </div>

          <div className="settings-nav-divider" role="separator" />

          <div className="settings-nav-group-label" id="settings-group-site">
            {copy.scopeSite}
          </div>
          <div
            aria-labelledby="settings-group-site"
            aria-orientation={navHorizontal ? 'horizontal' : 'vertical'}
            className="settings-nav-group-tabs"
            onKeyDown={handleSettingsTabKeyDown}
            role="tablist"
          >
            {siteTabs.map((key) => (
              <button
                aria-controls={`set-sec-${key}`}
                aria-selected={activeTab === key}
                className="settings-nav-btn"
                data-psb={`settings-tab-${key}`}
                id={`settings-tab-${key}`}
                key={key}
                onClick={() => {
                  jumpToChapter(key);
                }}
                role="tab"
                tabIndex={activeTab === key ? 0 : -1}
                type="button"
              >
                <NavTabIcon tab={key} />
                <span className="settings-nav-label">{tabLabel(key, copy)}</span>
                {key === 'history' && allCommits.length > 0 ? (
                  <span className="settings-nav-cnt num">{allCommits.length}</span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      </nav>

      <div aria-label={copy.navTitle} className="settings-pane">
        <header className="settings-pane-head">
          <div className="settings-pane-crumb">
            <Tooltip content={navCollapsed ? copy.foldNavOpen : copy.foldNavClose}>
              <button
                aria-expanded={!navCollapsed}
                aria-label={navCollapsed ? copy.foldNavOpen : copy.foldNavClose}
                className="pane-fold-btn"
                data-psb="settings-toggle-nav"
                onClick={() => {
                  setNavCollapsed((prev) => !prev);
                }}
                type="button"
              >
                <PanelLeftIcon size={16} />
              </button>
            </Tooltip>
            <span className="settings-pane-root">{chapterScope(activeTab, copy)}</span>
            <span aria-hidden="true" className="settings-pane-sep">
              /
            </span>
            <h1 className="settings-pane-title">{tabLabel(activeTab, copy)}</h1>
          </div>

          <div className="settings-save-bar" data-psb="settings-save-bar">
            <span
              className="st-save-state st-save-state--with-dot"
              data-psb="settings-save-state"
              data-state={status}
              data-tone={saveBarTone}
              role="status"
            >
              {saveBarTone === 'ok' ? (
                <CheckIcon size={14} />
              ) : (
                <span aria-hidden="true" className="status-dot" data-tone={saveDotTone} />
              )}
              <span>{saveBarText}</span>
            </span>
            <button
              className="btn btn-sm btn-with-icon"
              data-psb="settings-discard"
              disabled={readOnly || isV1 || isSavingAny || dirtyCount === 0}
              hidden={dirtyCount === 0 || readOnly}
              onClick={handleDiscard}
              type="button"
            >
              <HistoryRestoreIcon size={14} />
              <span>{copy.discardChanges}</span>
            </button>
            <button
              className="btn btn-primary btn-sm btn-with-icon"
              data-psb="settings-save"
              data-testid="settings-save"
              disabled={
                readOnly || isV1 || isSavingAny || dirtyCount === 0 || hasBlockingValidationError
              }
              onClick={handleSave}
              type="button"
            >
              <SaveIcon size={14} />
              <span>{status === 'saving' ? messages.settings.saving : messages.settings.save}</span>
            </button>
          </div>
        </header>

        <div className="settings-scroll" onScroll={handleScrollSpy} ref={scrollRef}>
          <div className="settings-content">
            {/* 工作台：外观与偏好 */}
            <section className="st-chapter st-section" data-sec-key="app" id="set-sec-app">
              <header className="st-chapter-head">
                <h2 className="st-chapter-title">{copy.tabs.app}</h2>
              </header>

              <div className="st-subhead">
                <h3 className="st-subhead-label">{copy.subheads.interface}</h3>
              </div>

              <div className="st-row">
                <div className="st-row-info">
                  <span className="st-row-label" id="settings-workbench-theme-label">
                    {copy.themeLabel}
                  </span>
                </div>
                <div className="st-row-ctrl st-row-control">
                  <Select
                    ariaHidden
                    className="st-sr-mirror"
                    dataPsb="settings-workbench-theme"
                    id="settings-workbench-theme"
                    onValueChange={(nextValue) => {
                      handleThemeChange(nextValue);
                    }}
                    options={[
                      { value: 'dark', label: copy.themeDark },
                      { value: 'light', label: copy.themeLight },
                    ]}
                    tabIndex={-1}
                    value={effectiveTheme}
                  />
                  <div
                    aria-labelledby="settings-workbench-theme-label"
                    className="st-theme-swatches"
                    data-psb="settings-workbench-theme-cards"
                    ref={workbenchThemeGroupRef}
                    role="radiogroup"
                  >
                    {(
                      [
                        { id: 'dark', label: copy.themeDark },
                        { id: 'light', label: copy.themeLight },
                      ] as const
                    ).map((opt) => {
                      const active = effectiveTheme === opt.id;
                      return (
                        <button
                          aria-checked={active}
                          className={active ? 'st-theme-swatch is-active' : 'st-theme-swatch'}
                          data-psb={`settings-theme-${opt.id}`}
                          data-workbench-theme={opt.id}
                          key={opt.id}
                          onClick={() => {
                            handleThemeChange(opt.id);
                          }}
                          role="radio"
                          tabIndex={active ? 0 : -1}
                          type="button"
                        >
                          <span
                            aria-hidden="true"
                            className={`st-theme-swatch-mini st-theme-swatch-mini--${opt.id}`}
                          >
                            <span className="st-theme-swatch-rail" />
                            <span className="st-theme-swatch-stage">
                              <span className="st-theme-swatch-bar" />
                              <span className="st-theme-swatch-photo" />
                            </span>
                          </span>
                          <span className="st-theme-swatch-label">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {props.onToggleSidebar !== undefined && props.sidebarCollapsed !== undefined ? (
                <div className="st-row-spread">
                  <div className="st-row-spread-text st-row-info">
                    <span className="st-row-main">{copy.sidebarLabel}</span>
                  </div>
                  <div className="st-row-actions st-row-control">
                    <button
                      className="btn btn-sm"
                      data-psb="settings-toggle-sidebar"
                      onClick={props.onToggleSidebar}
                      type="button"
                    >
                      {props.sidebarCollapsed
                        ? copy.sidebarToggleExpand
                        : copy.sidebarToggleCollapse}
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="st-subhead">
                <h3 className="st-subhead-label">{messages.topbar.languageLabel}</h3>
              </div>
              <div className="st-theme-wrap" data-psb="settings-language-section">
                <LanguageSwitcher variant="cards" />
              </div>
            </section>

            {/* 当前站点：公开网站 */}
            <section className="st-chapter st-section" data-sec-key="site" id="set-sec-site">
              <header className="st-chapter-head">
                <h2 className="st-chapter-title">{copy.tabs.site}</h2>
              </header>

              {readOnly ? (
                <div className="st-callout" data-tone="warn" role="status">
                  <strong>{copy.readonlyBadge}</strong>
                  <span>{copy.readonlyNotice}</span>
                </div>
              ) : null}

              <div className="st-subhead">
                <h3 className="st-subhead-label">{messages.settings.siteCardTitle}</h3>
              </div>

              <div className="st-row">
                <div className="st-row-info">
                  <label className="st-row-label" htmlFor="settings-site-name">
                    {messages.settings.nameLabel}
                  </label>
                </div>
                <div className="st-row-ctrl st-row-control">
                  <input
                    aria-invalid={nameEmpty}
                    className="field-input"
                    data-testid="settings-site-name"
                    disabled={readOnly || isV1 || isSavingAny}
                    id="settings-site-name"
                    onChange={(event) => {
                      clearFeedback();
                      markDraftEdited();
                      setEditedName(event.target.value);
                    }}
                    value={name}
                  />
                  {nameEmpty ? (
                    <div className="st-inline-err" role="alert">
                      {messages.settings.nameRequired}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="st-row">
                <div className="st-row-info">
                  <label className="st-row-label" htmlFor="settings-site-author">
                    {messages.settings.authorLabel}
                  </label>
                </div>
                <div className="st-row-ctrl st-row-control">
                  <input
                    className="field-input"
                    data-testid="settings-site-author"
                    disabled={readOnly || isV1 || isSavingAny}
                    id="settings-site-author"
                    onChange={(event) => {
                      clearFeedback();
                      markDraftEdited();
                      setEditedAuthor(event.target.value);
                    }}
                    value={author}
                  />
                </div>
              </div>

              <div className="st-row">
                <div className="st-row-info">
                  <label className="st-row-label" htmlFor="settings-base-path">
                    {messages.settings.basePathLabel}
                  </label>
                  <div className="st-row-sub">{messages.settings.basePathHint}</div>
                </div>
                <div className="st-row-ctrl st-row-control">
                  <input
                    aria-invalid={basePathError !== null}
                    className="field-input num"
                    data-testid="settings-base-path"
                    disabled={readOnly || isV1 || isSavingAny}
                    id="settings-base-path"
                    onChange={(event) => {
                      clearFeedback();
                      markDraftEdited();
                      setEditedBasePath(event.target.value);
                    }}
                    placeholder="/photo"
                    value={basePath}
                  />
                  {basePathError !== null ? (
                    <div className="st-inline-err" role="alert">
                      {basePathError}
                    </div>
                  ) : null}
                  {failureKind !== undefined && !nameEmpty && basePathError === null ? (
                    <div className="st-inline-err" role="alert">
                      {`${messages.settings.saveFailed}${messages.app.colon}${errorKindLabels[failureKind]}`}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="st-subhead">
                <h3 className="st-subhead-label">{copy.subheads.locales}</h3>
              </div>

              {props.schemaVersion === 1 ? (
                <>
                  <dl className="st-fact-list" data-psb="settings-facts">
                    <Fact
                      label={messages.settings.rows.sourceLocale}
                      value={props.site.sourceLocale}
                    />
                    <Fact
                      label={messages.settings.rows.locales}
                      value={formatLocaleList(props.site.locales, lang)}
                    />
                    {showPresetRow ? (
                      <Fact label={messages.settings.rows.preset} value={presetValue} />
                    ) : null}
                  </dl>
                  <p className="st-hint">{messages.settings.readOnlyNote}</p>
                </>
              ) : (
                <>
                  <div className="st-theme-wrap" data-psb="settings-facts">
                    <SiteLocalesEditor
                      disabled={readOnly || isSavingAny}
                      locales={currentLocales}
                      onChange={(next) => {
                        clearFeedback();
                        markDraftEdited();
                        setEditedLocales(next.locales);
                        setEditedSourceLocale(next.sourceLocale);
                      }}
                      sourceLocale={currentSourceLocale}
                    />
                  </div>
                  <p className="st-hint">{copy.readOnlyNoteV2}</p>
                </>
              )}

              <div className="st-subhead">
                <h3 className="st-subhead-label">{copy.subheads.navigation}</h3>
              </div>

              <div className="st-row-spread">
                <div className="st-row-spread-text st-row-info">
                  <span className="st-row-main">{copy.navAndBoardLabel}</span>
                </div>
                <div className="st-row-actions st-row-control">
                  <a className="btn btn-sm" href="#/pages?view=board">
                    {copy.openBoard}
                  </a>
                  <a className="btn btn-sm" href="#/pages">
                    {copy.openPages}
                  </a>
                </div>
              </div>

              <div className="st-row st-row--wide">
                <div className="st-row-info">
                  <label className="st-row-label" htmlFor="settings-site-footer">
                    {copy.footerLabel}
                  </label>
                </div>
                <div className="st-row-ctrl st-row-control">
                  <div className="psb-footer-editor" data-psb="settings-footer-editor">
                    <div className="psb-locale-bar">
                      <div
                        {...footerLocaleFluid.railProps}
                        className={`psb-locale-pills ${footerLocaleFade.className}`}
                        role="tablist"
                      >
                        {footerLocaleFluid.indicator}
                        {currentLocales.map((loc) => {
                          const filled = (currentFooter[loc] ?? '').trim().length > 0;
                          return (
                            <button
                              aria-selected={footerActiveLoc === loc}
                              className={`psb-locale-pill${footerActiveLoc === loc ? ' is-active' : ''}`}
                              data-psb={`settings-footer-locale-${loc}`}
                              key={loc}
                              onClick={() => startTransition(() => setActiveFooterLocale(loc))}
                              role="tab"
                              type="button"
                            >
                              <span
                                aria-hidden="true"
                                className={`psb-locale-dot${filled ? ' is-filled' : ''}`}
                              />
                              <span>{localeDisplayName(loc)}</span>
                            </button>
                          );
                        })}
                      </div>
                      <span className="psb-locale-progress num" data-psb="settings-footer-progress">
                        {`${footerFilledCount}/${currentLocales.length}`}
                      </span>
                    </div>
                    <input
                      className="field-input"
                      data-psb="settings-footer-input"
                      disabled={readOnly || isSavingAny || props.schemaVersion === 1}
                      id="settings-site-footer"
                      onChange={(event) => {
                        clearFeedback();
                        markDraftEdited();
                        setEditedFooter({
                          ...currentFooter,
                          [footerActiveLoc]: event.target.value,
                        });
                      }}
                      placeholder={copy.footerPlaceholder}
                      title={(currentFooter[footerActiveLoc] ?? '') || undefined}
                      value={currentFooter[footerActiveLoc] ?? ''}
                    />
                  </div>
                </div>
              </div>

              {props.schemaVersion !== 1 ? (
                <div className="st-row st-row--wide">
                  <div className="st-row-info">
                    <span className="st-row-label">{copy.footerLinksLabel}</span>
                  </div>
                  <div className="st-row-ctrl st-row-control">
                    <SiteFooterLinksEditor
                      activeLocale={footerActiveLoc}
                      disabled={readOnly || isSavingAny}
                      items={currentFooterLinks}
                      locales={currentLocales}
                      onActiveLocaleChange={(loc) =>
                        startTransition(() => setActiveFooterLocale(loc))
                      }
                      onChange={(next) => {
                        clearFeedback();
                        markDraftEdited();
                        setEditedFooterLinks(next);
                      }}
                      sourceLocale={currentSourceLocale}
                      submitAttempted={saveAttempted}
                      uiLocale={lang}
                      validation={footerLinksValidation}
                    />
                  </div>
                </div>
              ) : null}

              {props.schemaVersion !== 1 ? (
                <div className="st-row">
                  <div className="st-row-info">
                    <span className="st-row-label">{copy.localeSwitcherLabel}</span>
                  </div>
                  <div className="st-row-ctrl st-row-control">
                    <div
                      {...localeModeFluid.railProps}
                      aria-label={copy.localeSwitcherLabel}
                      className="psb-locale-mode-group"
                      data-psb="settings-locale-switcher"
                      data-testid="settings-locale-switcher"
                      role="group"
                    >
                      {localeModeFluid.indicator}
                      {LOCALE_SWITCHER_MODES.map((mode) => {
                        const selected = currentLocaleSwitcher === mode;
                        return (
                          <button
                            aria-pressed={selected}
                            className="psb-locale-mode-btn"
                            data-psb={`settings-locale-switcher-option-${mode}`}
                            data-value={mode}
                            disabled={readOnly || isSavingAny}
                            key={mode}
                            onClick={() => {
                              clearFeedback();
                              markDraftEdited();
                              startTransition(() => {
                                setEditedLocaleSwitcher(mode);
                              });
                            }}
                            type="button"
                          >
                            <LocaleSwitcherModeIcon mode={mode} />
                            <span>{copy.localeSwitcherOptions[mode]}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : null}

              {props.schemaVersion !== 1 ? (
                <>
                  <div className="st-subhead">
                    <h3 className="st-subhead-label">{copy.subheads.gallery}</h3>
                  </div>
                  <div className="st-row-spread">
                    <div className="st-row-spread-text st-row-info">
                      <span className="st-row-main">{copy.defaultLightboxLabel}</span>
                    </div>
                    <div className="st-row-actions st-row-control">
                      <Switch
                        ariaLabel={copy.defaultLightboxLabel}
                        checked={currentDefaultLightbox}
                        dataPsb="settings-default-lightbox-switch"
                        disabled={readOnly || isSavingAny}
                        onCheckedChange={(checked) => {
                          clearFeedback();
                          markDraftEdited();
                          setEditedDefaultLightbox(checked);
                        }}
                        testId="settings-default-lightbox-switch"
                      />
                    </div>
                  </div>
                  {props.paramsEnabled !== undefined ? (
                    <div className="st-row-spread">
                      <div className="st-row-spread-text st-row-info">
                        <span className="st-row-main">{copy.paramsLabel}</span>
                        <span className="st-row-sub">{copy.paramsSub}</span>
                      </div>
                      <div className="st-row-actions st-row-control">
                        <Switch
                          ariaLabel={copy.paramsLabel}
                          checked={currentParamsEnabled}
                          dataPsb="settings-params-switch"
                          disabled={readOnly || isSavingAny}
                          onCheckedChange={(checked) => {
                            clearFeedback();
                            markDraftEdited();
                            setEditedParamsEnabled(checked);
                          }}
                        />
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}
            </section>

            {/* 当前站点：风格与外观 */}
            <section className="st-chapter st-section" data-sec-key="theme" id="set-sec-theme">
              <header className="st-chapter-head">
                <h2 className="st-chapter-title">{copy.tabs.theme}</h2>
              </header>

              <div className="st-theme-wrap" data-psb="settings-theme-card">
                <SiteThemePanel
                  disabled={readOnly || props.schemaVersion === 1 || isSavingAny}
                  onChange={(next) => {
                    markDraftEdited(true);
                    setEditedTheme(next);
                    clearFeedback();
                    if (themeStatus !== 'idle') {
                      setThemeStatus('idle');
                      setThemeFailureKind(undefined);
                    }
                  }}
                  value={activeTheme}
                />
                {props.schemaVersion === 1 ? <p className="st-hint">{copy.themeV1Hint}</p> : null}
                <div className="st-theme-actions">
                  <button
                    className="btn btn-sm btn-with-icon"
                    data-psb="settings-theme-save"
                    disabled={readOnly || props.schemaVersion === 1 || !themeDirty || isSavingAny}
                    onClick={handleSaveTheme}
                    type="button"
                  >
                    <SaveIcon size={14} />
                    <span>{themeStatus === 'saving' ? copy.themeSaving : copy.themeSave}</span>
                  </button>
                  {themeStatus === 'saved' ? (
                    <span className="st-inline-ok" role="status">
                      {copy.themeSaved}
                    </span>
                  ) : null}
                  {themeStatus === 'failed' && themeFailureKind !== undefined ? (
                    <span className="st-inline-err" role="alert">
                      {messages.settings.saveFailed}
                      {messages.app.colon}
                      {errorKindLabels[themeFailureKind]}
                    </span>
                  ) : null}
                </div>
              </div>

              {props.client === undefined ? null : (
                <BlocksStyleCard
                  flat
                  site={props.site}
                  {...(props.schemaVersion === undefined
                    ? {}
                    : { schemaVersion: props.schemaVersion })}
                />
              )}
            </section>

            {props.schemaVersion !== 1 ? (
              <section
                className="st-chapter st-section"
                data-sec-key="protection"
                id="set-sec-protection"
              >
                <header className="st-chapter-head">
                  <h2 className="st-chapter-title">{messages.mediaProtection.chapterTitle}</h2>
                </header>

                <MediaProtectionSection
                  disabled={readOnly || isSavingAny}
                  onChange={(next) => {
                    clearFeedback();
                    markDraftEdited();
                    setReapplySummary(null);
                    setReapplyError(null);
                    setEditedProtection(next);
                  }}
                  onSaveAndReapply={() => void handleSaveAndReapplyProtection()}
                  pngAssets={loadedAssets.filter((asset) => asset.mime === 'image/png')}
                  reapplyError={reapplyError}
                  reapplySummary={reapplySummary}
                  reapplying={reapplyingProtection}
                  sampleAsset={
                    loadedAssets.find(
                      (asset) =>
                        asset.mime.startsWith('image/') &&
                        Boolean(asset.exif?.camera || asset.exif?.lens || asset.exif?.focalLength),
                    ) ??
                    loadedAssets.find((asset) => asset.mime.startsWith('image/')) ??
                    null
                  }
                  siteAuthor={trimmedAuthor || props.site.author}
                  siteName={trimmedName || props.site.name}
                  value={currentProtection}
                />
              </section>
            ) : null}

            {/* 当前站点：目录与备份 */}
            <section className="st-chapter st-section" data-sec-key="storage" id="set-sec-storage">
              <header className="st-chapter-head">
                <h2 className="st-chapter-title">{copy.tabs.storage}</h2>
              </header>

              {props.counts === undefined ? null : (
                <div aria-label={copy.countsHeading} className="st-flat-metrics">
                  <div className="st-metric-col">
                    <span className="st-metric-k">{messages.overview.countsLabels.pages}</span>
                    <span className="st-metric-v num">{props.counts.pages}</span>
                  </div>
                  <div className="st-metric-col">
                    <span className="st-metric-k">{messages.overview.countsLabels.works}</span>
                    <span className="st-metric-v num">{props.counts.works}</span>
                  </div>
                  <div className="st-metric-col">
                    <span className="st-metric-k">
                      {messages.overview.countsLabels.collections}
                    </span>
                    <span className="st-metric-v num">{props.counts.collections}</span>
                  </div>
                  <div className="st-metric-col">
                    <span className="st-metric-k">{messages.overview.countsLabels.assets}</span>
                    <span className="st-metric-v num">{props.counts.assets}</span>
                  </div>
                </div>
              )}

              {!isServer ? (
                <>
                  <div className="st-subhead">
                    <h3 className="st-subhead-label">{copy.dirHeading}</h3>
                  </div>
                  <div className="st-row st-row--wide">
                    <div className="st-row-info">
                      <span className="st-row-label">{copy.dirPathLabel}</span>
                    </div>
                    <div className="st-row-ctrl st-row-control">
                      <div className="st-dir-actions">
                        {props.projectRoot !== undefined && props.projectRoot.length > 0 ? (
                          <input
                            aria-label={copy.dirPathLabel}
                            className="field-input num psb-st-dir-input"
                            readOnly
                            title={props.projectRoot}
                            value={props.projectRoot}
                          />
                        ) : null}
                        {props.projectRoot !== undefined && props.projectRoot.length > 0 ? (
                          <button
                            className="btn btn-sm"
                            onClick={() => {
                              const clipboard =
                                typeof navigator === 'undefined' ? undefined : navigator.clipboard;
                              if (clipboard !== undefined && props.projectRoot !== undefined) {
                                void clipboard
                                  .writeText(props.projectRoot)
                                  .then(() => {
                                    setDirCopied(true);
                                    if (typeof window !== 'undefined') {
                                      if (dirCopyTimerRef.current !== null) {
                                        window.clearTimeout(dirCopyTimerRef.current);
                                      }
                                      dirCopyTimerRef.current = window.setTimeout(() => {
                                        dirCopyTimerRef.current = null;
                                        setDirCopied(false);
                                      }, 2000);
                                    }
                                  })
                                  .catch(() => undefined);
                              }
                            }}
                            type="button"
                          >
                            {dirCopied ? copy.copiedDirPath : copy.copyDirPath}
                          </button>
                        ) : null}
                        {desktopBridgeAvailable ? (
                          <button
                            className="btn btn-sm btn-with-icon"
                            data-psb="settings-open-dir"
                            onClick={() => {
                              if (typeof window !== 'undefined') {
                                void window.psbDesktop?.revealInFolder('.').catch(() => undefined);
                              }
                            }}
                            type="button"
                          >
                            <FolderOpenIcon size={14} />
                            <span>{copy.openDir}</span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </>
              ) : null}

              {props.client !== undefined ? (
                <BackupArchiveSection
                  client={props.client}
                  isServer={isServer}
                  readOnly={readOnly}
                  {...(props.onRestored === undefined ? {} : { onRestored: props.onRestored })}
                />
              ) : null}

              {props.client !== undefined ? (
                <AssetTrashSection
                  readOnly={readOnly}
                  onChanged={() => {
                    void refreshAssetsOnly();
                    props.onAssetsChanged?.();
                  }}
                  {...(props.restoreRevision === undefined
                    ? {}
                    : { refreshKey: props.restoreRevision })}
                />
              ) : null}
            </section>

            {/* 桌面端专属：外部助手与检查更新 */}
            {showAgentChapter ? (
              <section className="st-chapter st-section" data-sec-key="agent" id="set-sec-agent">
                <header className="st-chapter-head">
                  <h2 className="st-chapter-title">{copy.tabs.agent}</h2>
                </header>

                <AiAssistantRedirectSection lang={lang} />

                {hasUpdateBridge && props.updateBridge != null ? (
                  <CheckUpdateSection bridge={props.updateBridge} />
                ) : null}
              </section>
            ) : null}

            {/* 自托管专属：账户与安全 */}
            {isServer ? (
              <section
                className="st-chapter st-section"
                data-sec-key="account"
                id="set-sec-account"
              >
                <header className="st-chapter-head">
                  <h2 className="st-chapter-title">{copy.tabs.account}</h2>
                </header>

                <div className="st-subhead">
                  <h3 className="st-subhead-label">{copy.subheads.security}</h3>
                </div>

                <div className="st-row">
                  <div className="st-row-info">
                    <span className="st-row-label">{copy.accountSessionLabel}</span>
                    <div className="st-row-sub">{copy.accountSessionSub}</div>
                  </div>
                  <div className="st-row-ctrl st-row-control">
                    <span
                      className={authenticated ? 'st-badge st-badge--live' : 'st-badge'}
                      data-tone={authenticated ? 'ok' : 'warn'}
                    >
                      {authenticated ? copy.accountSessionActive : copy.accountSessionInactive}
                    </span>
                  </div>
                </div>

                <div className="st-row">
                  <div className="st-row-info">
                    <span className="st-row-label">{copy.accountPasswordLabel}</span>
                    <div className="st-row-sub">{copy.accountPasswordSub}</div>
                  </div>
                  <div className="st-row-ctrl st-row-control">
                    <span className="st-ro-text num">
                      node apps/studio/scripts/server-password.mjs reset-password --project
                      &lt;dir&gt;
                    </span>
                  </div>
                </div>

                <ChangePasswordSection readOnly={readOnly} />

                <div className="st-row-spread">
                  <div className="st-row-spread-text st-row-info">
                    <span className="st-row-main">{copy.accountLogoutLabel}</span>
                    <span className="st-row-sub">{copy.accountLogoutSub}</span>
                  </div>
                  <div className="st-row-actions st-row-control">
                    <button
                      className="btn btn-danger btn-sm"
                      data-psb="settings-logout"
                      disabled={loggingOut}
                      onClick={() => {
                        if (loggingOut || loggingOutRef.current) {
                          return;
                        }
                        loggingOutRef.current = true;
                        setLoggingOut(true);
                        void onLogout().finally(() => {
                          loggingOutRef.current = false;
                          if (aliveRef.current) {
                            setLoggingOut(false);
                          }
                        });
                      }}
                      type="button"
                    >
                      {loggingOut ? copy.accountLoggingOut : messages.topbar.logout}
                    </button>
                  </div>
                </div>
              </section>
            ) : null}

            {/* 当前站点：版本历史 */}
            <section className="st-chapter st-section" data-sec-key="history" id="set-sec-history">
              <header className="st-chapter-head">
                <h2 className="st-chapter-title">{copy.tabs.history}</h2>
              </header>

              {timeline === undefined || timeline.status === 'loading' ? (
                <p className="st-hint">{copy.historyLoading}</p>
              ) : timeline.status === 'error' ? (
                <p className="st-hint" role="alert">
                  {copy.historyError}
                </p>
              ) : visibleCommits.length === 0 ? (
                <p className="st-hint">{copy.historyEmpty}</p>
              ) : (
                <>
                  <ul className="st-hist-list" data-psb="settings-history-list">
                    {visibleCommits.map((commit, index) => (
                      <li
                        className="st-hist-item psb-hist-item"
                        data-current={index === 0 ? 'true' : 'false'}
                        key={commit.id}
                      >
                        <div className="st-hist-main">
                          <div className="st-hist-title-line">
                            <span className="st-hist-title">
                              {formatCommitSummary(commit.summary, copy.historyDefaultTitle)}
                            </span>
                            {index === 0 ? (
                              <span className="st-badge" data-tone="gold">
                                {copy.historyCurrentBadge}
                              </span>
                            ) : null}
                          </div>
                          <div className="st-hist-meta">
                            <span className="num">
                              {formatDateTime(commit.date) || commit.date}
                            </span>
                            {commit.author.trim().length > 0 ? (
                              <>
                                <span>·</span>
                                <span>{commit.author}</span>
                              </>
                            ) : null}
                          </div>
                        </div>
                        <div className="psb-hist-actions">
                          <button
                            className="btn btn-sm btn-with-icon"
                            data-psb={`settings-history-restore-${commit.id.slice(0, 7)}`}
                            onClick={() =>
                              setRestoreCommitTarget({
                                id: commit.id,
                                summary: formatCommitSummary(
                                  commit.summary,
                                  copy.historyDefaultTitle,
                                ),
                                date: commit.date,
                                isCurrent: index === 0,
                              })
                            }
                            type="button"
                          >
                            {index === 0 ? (
                              <SplitDiffIcon size={14} />
                            ) : (
                              <HistoryRestoreIcon size={14} />
                            )}
                            <span>
                              {index === 0
                                ? lang === 'en'
                                  ? 'Diff'
                                  : lang === 'ja'
                                    ? '差分確認'
                                    : lang === 'zh-TW'
                                      ? '查看差異'
                                      : '查看差异'
                                : lang === 'en'
                                  ? 'Restore'
                                  : lang === 'ja'
                                    ? '復元確認'
                                    : lang === 'zh-TW'
                                      ? '檢視還原'
                                      : '查看恢复'}
                            </span>
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {allCommits.length > 10 && !historyExpanded ? (
                    <div className="st-hist-more-wrap">
                      <button
                        className="btn btn-sm"
                        onClick={() => {
                          setHistoryExpanded(true);
                        }}
                        type="button"
                      >
                        {interpolate(copy.historyShowMore, {
                          count: allCommits.length - 10,
                        })}
                      </button>
                    </div>
                  ) : null}
                </>
              )}
            </section>

            {/* 关于 Light Studio 与开源授权（AGPL-3.0 §5(d) & §13） */}
            <section
              className="st-chapter st-section"
              data-psb="settings-about-section"
              data-sec-key="about"
              id="set-sec-about"
            >
              <header className="st-chapter-head">
                <h2 className="st-chapter-title">{messages.settings.aboutSectionTitle}</h2>
              </header>

              <dl className="st-fact-list">
                <Fact
                  label={messages.settings.aboutProductLabel}
                  value={messages.settings.aboutProductValue}
                />
                <Fact
                  label={messages.settings.aboutLicenseLabel}
                  value={messages.settings.aboutLicenseValue}
                />
              </dl>

              <p className="st-hint">{messages.settings.aboutNotice}</p>

              <div className="st-about-actions">
                <a
                  className="btn btn-sm btn-with-icon"
                  data-psb="settings-about-source"
                  href={LIGHTSTUDIO_REPO_URL}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  <CodeIcon size={14} />
                  <span>{messages.settings.aboutSourceLink}</span>
                </a>
                <a
                  className="btn btn-sm btn-with-icon"
                  data-psb="settings-about-license"
                  href={LIGHTSTUDIO_LICENSE_URL}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  <FileTextIcon size={14} />
                  <span>{messages.settings.aboutLicenseLink}</span>
                </a>
                <a
                  className="btn btn-sm btn-with-icon"
                  data-psb="settings-about-notices"
                  href={LIGHTSTUDIO_NOTICES_URL}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  <InfoIcon size={14} />
                  <span>{messages.settings.aboutNoticesLink}</span>
                </a>
              </div>
            </section>
          </div>
        </div>
      </div>

      {restoreCommitTarget !== null ? (
        <TimelineRestoreModal
          commitDate={restoreCommitTarget.date}
          commitId={restoreCommitTarget.id}
          commitSummary={restoreCommitTarget.summary}
          isCurrent={restoreCommitTarget.isCurrent}
          onClose={() => setRestoreCommitTarget(null)}
          onRestored={() => {
            props.onRestored?.();
          }}
          readOnly={readOnly}
        />
      ) : null}
    </div>
  );
}

interface BackupDownloadReceipt {
  readonly fileName: string;
  readonly bytes: number;
  readonly createdAt: string;
}

/**
 * 自托管模式专属：「完整项目备份与迁移」无卡片细线区（POST /api/backup/archive）。
 */
function BackupArchiveSection(props: {
  readonly client: StudioClient;
  readonly isServer: boolean;
  readonly readOnly: boolean;
  readonly onRestored?: () => void;
}): ReactElement {
  const lang = useUiLanguage();
  const text = messages.settings;
  const copy = settingsCopy(lang);
  const restoreInputId = useId();
  const [includeGit, setIncludeGit] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [receipt, setReceipt] = useState<BackupDownloadReceipt | null>(null);
  const [errorKind, setErrorKind] = useState<ErrorKind | null>(null);

  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState<BackupRestoreProgress | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreReceipt, setRestoreReceipt] = useState<BackupRestoreCommitPayload | null>(null);
  const aliveRef = useRef(true);
  const downloadBusyRef = useRef(false);
  const restoreBusyRef = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const handleDownload = (): void => {
    if (downloading || restoring || downloadBusyRef.current || restoreBusyRef.current) {
      return;
    }
    downloadBusyRef.current = true;
    setDownloading(true);
    setErrorKind(null);
    void props.client
      .downloadBackupArchive({ includeGit })
      .then((result) => {
        if (!aliveRef.current) {
          return;
        }
        if (!result.ok) {
          setErrorKind(result.errorKind);
          return;
        }
        const { fileName, bytes, createdAt, blob } = result.value;
        if (
          blob !== undefined &&
          typeof document !== 'undefined' &&
          typeof URL !== 'undefined' &&
          typeof URL.createObjectURL === 'function'
        ) {
          const objectUrl = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = objectUrl;
          link.download = fileName;
          document.body.appendChild(link);
          link.click();
          link.remove();
          if (typeof URL.revokeObjectURL === 'function') {
            const scheduleRevoke =
              typeof window !== 'undefined' ? window.setTimeout.bind(window) : setTimeout;
            scheduleRevoke(() => {
              URL.revokeObjectURL(objectUrl);
            }, 60_000);
          }
        }
        setReceipt({ fileName, bytes, createdAt });
      })
      .catch(() => {
        if (!aliveRef.current) {
          return;
        }
        setErrorKind('env');
      })
      .finally(() => {
        downloadBusyRef.current = false;
        if (aliveRef.current) {
          setDownloading(false);
        }
      });
  };

  const handleRestoreFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const picked = event.target.files?.item(0) ?? null;
    event.currentTarget.value = '';
    setRestoreFile(picked);
    setConfirmReplace(false);
    setRestoreError(null);
    setRestoreReceipt(null);
    setRestoreProgress(null);
  };

  const handleRestore = (): void => {
    if (
      props.readOnly ||
      restoring ||
      downloading ||
      restoreBusyRef.current ||
      downloadBusyRef.current ||
      restoreFile === null ||
      !confirmReplace
    ) {
      return;
    }
    restoreBusyRef.current = true;
    setRestoring(true);
    setRestoreError(null);
    setRestoreReceipt(null);
    setRestoreProgress(null);
    void uploadAndRestoreBackup(props.client, restoreFile, {
      confirmReplace: true,
      onProgress: (next) => {
        if (aliveRef.current) {
          setRestoreProgress(next);
        }
      },
    })
      .then((result) => {
        if (!aliveRef.current) {
          return;
        }
        if (!result.ok) {
          setRestoreError(
            resolveBackupRestoreFailureText(result, text.restoreErrors, text.restoreFailed),
          );
          return;
        }
        setRestoreReceipt(result.value);
        setConfirmReplace(false);
        props.onRestored?.();
      })
      .catch(() => {
        if (!aliveRef.current) {
          return;
        }
        setRestoreError(text.restoreFailed);
      })
      .finally(() => {
        restoreBusyRef.current = false;
        if (aliveRef.current) {
          setRestoring(false);
          setRestoreProgress(null);
        }
      });
  };

  const progressText =
    restoreProgress === null ? null : formatRestoreProgressLabel(restoreProgress, text);

  return (
    <div data-psb="settings-backup-card">
      <div className="st-subhead">
        <h3 className="st-subhead-label">{text.backupCardTitle}</h3>
      </div>

      <div className="st-backup-card">
        <Switch
          checked={includeGit}
          dataPsb="settings-backup-include-git"
          disabled={downloading || restoring}
          label={text.backupIncludeGit}
          onCheckedChange={setIncludeGit}
        />
        <div className="st-backup-actions">
          <button
            className="btn btn-sm"
            data-psb="settings-backup-btn"
            disabled={downloading || restoring}
            onClick={handleDownload}
            type="button"
          >
            {downloading ? text.backupDownloading : text.backupDownload}
          </button>
        </div>
        {errorKind === null ? null : (
          <InlineAlert title={text.backupFailed} tone="danger">
            {errorKind === 'locked' ? copy.backupLockedHint : errorKindLabels[errorKind]}
          </InlineAlert>
        )}
        {receipt === null ? null : (
          <div className="st-backup-receipt" data-psb="settings-backup-result" role="status">
            <p className="st-inline-ok">
              {interpolate(text.backupDone, { file: receipt.fileName })}
            </p>
            <dl className="st-fact-list">
              <Fact label={copy.backupSizeLabel} value={formatBytes(receipt.bytes) || '0 B'} />
              <Fact
                label={copy.backupTimeLabel}
                value={formatDateTime(receipt.createdAt) || receipt.createdAt}
              />
            </dl>
          </div>
        )}

        {props.isServer ? (
          <div className="st-restore-section" data-psb="settings-restore-section">
            <h4 className="st-restore-heading">{text.restoreSectionTitle}</h4>
            <div className="st-restore-picker-row">
              <label className="btn btn-sm st-file-trigger" htmlFor={restoreInputId}>
                <input
                  accept=".tar.gz,.tgz,application/gzip,application/x-gzip"
                  className="st-sr-file-input"
                  data-psb="settings-restore-file"
                  disabled={props.readOnly || restoring || downloading}
                  id={restoreInputId}
                  onChange={handleRestoreFileChange}
                  type="file"
                />
                <span>{text.restorePickFile}</span>
              </label>
              <span className="st-restore-filename num" data-psb="settings-restore-filename">
                {restoreFile === null
                  ? text.restoreNoFile
                  : `${restoreFile.name} (${formatBytes(restoreFile.size)})`}
              </span>
            </div>
            <Checkbox
              checked={confirmReplace}
              dataPsb="settings-restore-confirm"
              disabled={props.readOnly || restoring || downloading || restoreFile === null}
              label={text.restoreConfirmLabel}
              onCheckedChange={setConfirmReplace}
            />
            <div className="st-backup-actions">
              <button
                className="btn btn-danger btn-sm"
                data-psb="settings-restore-btn"
                disabled={
                  props.readOnly ||
                  restoring ||
                  downloading ||
                  restoreFile === null ||
                  !confirmReplace
                }
                onClick={handleRestore}
                type="button"
              >
                {restoring ? text.restoreRunning : text.restoreSubmit}
              </button>
            </div>
            {progressText === null ? null : (
              <p className="st-hint" data-psb="settings-restore-progress" role="status">
                {progressText}
              </p>
            )}
            {restoreError === null ? null : (
              <InlineAlert title={text.restoreFailed} tone="danger">
                {restoreError}
              </InlineAlert>
            )}
            {restoreReceipt === null ? null : (
              <div className="st-backup-receipt" data-psb="settings-restore-result" role="status">
                <p className="st-inline-ok">
                  {interpolate(text.restoreDone, { site: restoreReceipt.siteName })}
                </p>
                <dl className="st-fact-list">
                  <Fact label={text.restoreSiteLabel} value={restoreReceipt.siteName} />
                  <Fact
                    label={text.restoreFilesLabel}
                    value={interpolate(text.restoreFilesValue, {
                      count: restoreReceipt.restoredFiles,
                    })}
                  />
                  <Fact
                    label={text.restoreGitLabel}
                    value={
                      restoreReceipt.gitRestored
                        ? text.restoreGitRestored
                        : restoreReceipt.initializedGit
                          ? text.restoreGitInitialized
                          : text.restoreGitNone
                    }
                  />
                  <Fact
                    label={text.restoreTimeLabel}
                    value={formatDateTime(restoreReceipt.restoredAt) || restoreReceipt.restoredAt}
                  />
                </dl>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 「检查更新」（ADR-0060，仅桌面端，无卡片扁平排版）。
 */
function CheckUpdateSection(props: { readonly bridge: UpdateCheckBridge }): ReactElement {
  useUiLanguage();
  const text = messages.settings;
  const [url, setUrl] = useState(() => {
    if (typeof localStorage === 'undefined') {
      return '';
    }
    try {
      return localStorage.getItem(UPDATE_URL_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateView>(null);
  const aliveRef = useRef(true);
  const checkingRef = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const runCheck = (): void => {
    const target = url.trim();
    if (checking || checkingRef.current) {
      return;
    }
    checkingRef.current = true;
    setChecking(true);
    void props.bridge
      .checkUpdate(target)
      .then((outcome) => {
        if (!aliveRef.current) {
          return;
        }
        setResult(
          outcome.ok
            ? outcome.updateAvailable
              ? {
                  kind: 'available',
                  version: outcome.manifest.latest,
                  downloadUrl: outcome.manifest.url,
                }
              : { kind: 'latest' }
            : { kind: 'failed', reason: outcome.reason },
        );
      })
      .catch(() => {
        if (!aliveRef.current) {
          return;
        }
        setResult({ kind: 'failed', reason: 'unreachable' });
      })
      .finally(() => {
        checkingRef.current = false;
        if (aliveRef.current) {
          setChecking(false);
        }
      });
  };

  return (
    <div data-psb="settings-update-section">
      <div className="st-subhead">
        <h3 className="st-subhead-label">{text.updateCardTitle}</h3>
      </div>

      <div className="st-row st-row--wide">
        <div className="st-row-info">
          <label className="st-row-label" htmlFor="settings-update-url">
            {text.updateUrlLabel}
          </label>
          <div className="st-row-sub">{text.updateUrlHint}</div>
        </div>
        <div className="st-row-ctrl st-row-control">
          <input
            className="field-input num"
            data-testid="settings-update-url"
            id="settings-update-url"
            onChange={(event) => {
              setUrl(event.target.value);
              if (typeof localStorage !== 'undefined') {
                try {
                  localStorage.setItem(UPDATE_URL_STORAGE_KEY, event.target.value);
                } catch {
                  // ignore storage quota/privacy errors
                }
              }
            }}
            spellCheck={false}
            value={url}
          />
          <div className="st-row-actions">
            <button
              className="btn btn-sm"
              data-testid="settings-update-check"
              disabled={checking}
              onClick={runCheck}
              type="button"
            >
              {checking ? text.updateChecking : text.updateCheck}
            </button>
          </div>
          {result === null ? null : result.kind === 'latest' ? (
            <p className="st-hint" data-testid="settings-update-result" role="status">
              {text.updateLatest}
            </p>
          ) : result.kind === 'available' ? (
            <p className="st-hint" data-testid="settings-update-result" role="status">
              {interpolate(text.updateAvailable, { version: result.version })}
              {result.downloadUrl === null ? null : (
                <>
                  {' '}
                  <button
                    className="btn btn-sm"
                    data-testid="settings-update-open"
                    onClick={() => {
                      void props.bridge
                        .openUpdatePage(result.downloadUrl ?? '')
                        .catch(() => undefined);
                    }}
                    type="button"
                  >
                    {text.updateOpenPage}
                  </button>
                </>
              )}
            </p>
          ) : (
            <p className="st-inline-err" data-testid="settings-update-result" role="alert">
              {text.updateFail[result.reason]}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * 「AI 助手」单行跳转卡：统一收口到 `#/ai` 接入向导与安全把关，移除旧双轨指令文本墙。
 */
function AiAssistantRedirectSection(props: { readonly lang?: Locale }): ReactElement {
  const copy = pickText(
    {
      'zh-CN': {
        title: 'AI 助手',
        desc: '接入向导、安全把关与连通检测已整合到 AI 助手页面',
        cta: '前往 AI 助手',
      },
      'zh-TW': {
        title: 'AI 助手',
        desc: '接入精靈、安全把關與連通檢測已整合至 AI 助手頁面',
        cta: '前往 AI 助手',
      },
      en: {
        title: 'AI Assistant',
        desc: 'Setup wizard, safety gate, and connection check live in AI Assistant',
        cta: 'Open AI Assistant',
      },
      ja: {
        title: 'AI アシスタント',
        desc: '接続ウィザード・安全ゲート・疎通確認は AI アシスタントに統合されました',
        cta: 'AI アシスタントへ',
      },
    },
    props.lang,
  );

  return (
    <div className="st-row-spread" data-psb="settings-ai-section">
      <div className="st-row-spread-text st-row-info">
        <span className="st-row-main">{copy.title}</span>
        <span className="st-row-sub">{copy.desc}</span>
      </div>
      <div className="st-row-actions st-row-control">
        <a
          className="btn btn-sm btn-with-icon"
          data-psb="settings-ai-redirect"
          href={routeToHash('ai')}
        >
          <SparklesIcon size={14} />
          <span>{copy.cta}</span>
        </a>
      </div>
    </div>
  );
}

function Fact(props: { readonly label: string; readonly value: string }): ReactElement {
  return (
    <div className="st-fact">
      <dt>{props.label}</dt>
      <dd>{props.value}</dd>
    </div>
  );
}
