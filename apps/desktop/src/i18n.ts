/**
 * 桌面壳四语本地化目录（zh-CN / zh-TW / en / ja，自包含零外部依赖）。
 *
 * 严格遵守 D-144 边界：`apps/desktop` 不依赖任何 `@psb/*` 工作区包，
 * 因此本模块独立实现 BCP-47 协商、`ui-prefs.json` 读写与主进程/启动页文案表。
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { writeJsonAtomic } from './session.js';

export const DESKTOP_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja'] as const;

export type DesktopLocale = (typeof DESKTOP_LOCALES)[number];

export const DEFAULT_DESKTOP_LOCALE: DesktopLocale = 'zh-CN';

export const DESKTOP_LOCALE_NATIVE_NAMES: Readonly<Record<DesktopLocale, string>> = {
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  en: 'English',
  ja: '日本語',
};

export const UI_PREFS_FILENAME = 'ui-prefs.json';

export interface UiPrefs {
  readonly uiLocale: DesktopLocale;
}

export function isSupportedDesktopLocale(value: string): value is DesktopLocale {
  return (DESKTOP_LOCALES as readonly string[]).includes(value);
}

function negotiateSingleDesktopLocale(raw: string): DesktopLocale | null {
  const normalized = raw.trim().replace(/_/g, '-').toLowerCase();
  if (normalized === '') {
    return null;
  }
  if (
    normalized === 'zh-tw' ||
    normalized === 'zh-hk' ||
    normalized === 'zh-mo' ||
    normalized === 'zh-hant' ||
    normalized.startsWith('zh-hant-')
  ) {
    return 'zh-TW';
  }
  if (
    normalized === 'zh' ||
    normalized === 'zh-cn' ||
    normalized === 'zh-sg' ||
    normalized === 'zh-hans' ||
    normalized.startsWith('zh-hans-') ||
    normalized.startsWith('zh-')
  ) {
    return 'zh-CN';
  }
  if (normalized === 'en' || normalized.startsWith('en-')) {
    return 'en';
  }
  if (normalized === 'ja' || normalized.startsWith('ja-')) {
    return 'ja';
  }
  return null;
}

/**
 * 标准 BCP-47 语言协商：
 * `zh-Hant*`/`zh-TW`/`zh-HK`/`zh-MO` → `'zh-TW'`，
 * `zh*` → `'zh-CN'`，`en*` → `'en'`，`ja*` → `'ja'`。
 */
export function resolveDesktopLocale(
  input: string | readonly string[] | undefined | null,
  fallback: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): DesktopLocale {
  if (input === undefined || input === null) {
    return fallback;
  }
  const candidates = typeof input === 'string' ? [input] : input;
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') {
      continue;
    }
    const matched = negotiateSingleDesktopLocale(candidate);
    if (matched !== null) {
      return matched;
    }
  }
  return fallback;
}

export function desktopListSeparator(locale: DesktopLocale): string {
  return locale === 'en' ? ', ' : '、';
}

export function formatDesktopList(items: readonly string[], locale: DesktopLocale): string {
  return items.join(desktopListSeparator(locale));
}

export function parseUiPrefs(raw: string): DesktopLocale | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const rawLocale = (parsed as Record<string, unknown>)['uiLocale'];
  if (typeof rawLocale !== 'string') {
    return null;
  }
  return negotiateSingleDesktopLocale(rawLocale);
}

export async function readUiPrefs(
  userDataDir: string,
  systemFallback: string | readonly string[] = DEFAULT_DESKTOP_LOCALE,
): Promise<DesktopLocale> {
  const fallback = resolveDesktopLocale(systemFallback, DEFAULT_DESKTOP_LOCALE);
  try {
    const raw = await readFile(join(userDataDir, UI_PREFS_FILENAME), 'utf8');
    return parseUiPrefs(raw) ?? fallback;
  } catch {
    return fallback;
  }
}

export function readUiPrefsSync(
  userDataDir: string,
  systemFallback: string | readonly string[] = DEFAULT_DESKTOP_LOCALE,
): DesktopLocale {
  const fallback = resolveDesktopLocale(systemFallback, DEFAULT_DESKTOP_LOCALE);
  try {
    const raw = readFileSync(join(userDataDir, UI_PREFS_FILENAME), 'utf8');
    return parseUiPrefs(raw) ?? fallback;
  } catch {
    return fallback;
  }
}

export async function writeUiPrefs(userDataDir: string, locale: DesktopLocale): Promise<void> {
  const normalized = resolveDesktopLocale(locale);
  const payload: UiPrefs = { uiLocale: normalized };
  try {
    await writeJsonAtomic(join(userDataDir, UI_PREFS_FILENAME), payload);
  } catch {
    // 只读或受限环境下的偏好写盘失败不阻断界面运行。
  }
}

export function ensureDirSyncSafe(dir: string): void {
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    // 忽略目录创建异常。
  }
}

export interface DesktopMessages {
  readonly window: {
    readonly launcher: string;
    readonly studio: string;
    readonly openSiteSuffix: string;
  };
  readonly tray: {
    readonly openWorkbench: string;
    readonly recentSites: string;
    readonly noRecentSites: string;
    readonly openSite: string;
    readonly newSite: string;
    readonly quit: string;
  };
  readonly dialogs: {
    readonly selectFolderButton: string;
    readonly selectFileButton: string;
    readonly selectFilesButton: string;
    readonly pickProjectDirTitle: string;
    readonly pickPhotosTitle: string;
    readonly pickNewSiteDirTitle: string;
    readonly pickSeedFilesTitle: string;
    readonly photoFilesFilterName: string;
    readonly pickSeedDirTitle: string;
    readonly pickBackupArchiveTitle: string;
    readonly backupArchiveFilterName: string;
    readonly saveArchiveTitle: string;
    readonly saveArchiveButton: string;
    readonly pickRestoreDirTitle: string;
    readonly pickOpenSiteDirTitle: string;
  };
  readonly notifications: {
    readonly buildDoneTitle: string;
    readonly buildDoneBody: string;
  };
  readonly processLabels: {
    readonly apiService: string;
    readonly uiProcess: string;
    readonly kernelProcess: string;
  };
  readonly errors: {
    readonly notProjectRootTitle: string;
    readonly cliProjectMissingJson: (abs: string) => string;
    readonly pickedMissingJson: (remaining: number, picked: string) => string;
    readonly bootAlreadyRunning: string;
    readonly startupFailedTitle: string;
    readonly cannotConnectKernel: (detail: string) => string;
    readonly kernelRejectedOpen: (status: number, kindSuffix: string) => string;
    readonly switchingSiteBusy: string;
    readonly invalidSitePath: string;
    readonly siteDirInvalid: string;
    readonly actionCanceled: string;
    readonly processExitedTitle: (label: string) => string;
    readonly processExitedBody: (label: string, code: number | null) => string;
    readonly processRestartButton: string;
    readonly processOpenLogsButton: string;
    readonly processQuitButton: string;
    readonly busySwitchTitle: string;
    readonly busySwitchBody: string;
    readonly busySwitchCancelButton: string;
    readonly busySwitchForceButton: string;
  };
  readonly launcherErrors: {
    readonly invalidTemplate: string;
    readonly emptyName: string;
    readonly trailingDotName: string;
    readonly invalidSourceLocale: string;
    readonly invalidLocales: string;
    readonly invalidSeedDir: string;
    readonly seedStageFailed: (detail: string) => string;
    readonly invalidRestorePayload: string;
    readonly invalidArchiveExtension: string;
    readonly notAProject: string;
    readonly editorStartFailed: (root: string, detail: string) => string;
  };
  readonly aiInstructions: {
    readonly format: (input: {
      readonly root: string;
      readonly command: string;
      readonly git: string;
      readonly packaged: boolean;
      readonly portable?: boolean;
    }) => string;
  };
  readonly createProject: {
    readonly firstCommitRejected: string;
    readonly externalHistory: string;
    readonly indexUnaligned: string;
    readonly refUnknown: string;
    readonly initEnvelopeMissing: (exitCode: number | null) => string;
    readonly alreadyProject: string;
    readonly targetNotEmptyInit: string;
    readonly targetInvalid: string;
    readonly preconditionFailed: string;
    readonly bundledGitUnavailable: string;
    readonly gitUnavailable: string;
    readonly siteTemplateUnavailable: string;
    readonly noApprovedStyleFamily: string;
    readonly permissionDenied: string;
    readonly diskFull: string;
    readonly envUnsatisfied: string;
    readonly locked: string;
    readonly versionUnsupported: string;
    readonly schemaFailed: string;
    readonly internalError: string;
    readonly usageInvalid: string;
    readonly initFailed: (errorKind: string) => string;
    readonly missingProjectJson: string;
    readonly projectJsonNotObject: string;
    readonly wrongSchemaVersion: (version: unknown) => string;
    readonly bundledGitMissingPath: (command: string) => string;
    readonly cannotReadGitHistory: string;
    readonly gitHistoryCountInvalid: (count: string) => string;
    readonly missingGitHead: string;
    readonly gitHeadNotBranchRef: string;
    readonly gitRefMissing: (ref: string) => string;
    readonly isolationFailedDuringLaunch: (detail: string) => string;
    readonly targetNotEmptyPrecheck: string;
    readonly targetNotDirectoryPrecheck: string;
    readonly kernelMissing: string;
    readonly isolationFailedSuffix: (baseMessage: string) => string;
    readonly spawnFailed: (detail: string) => string;
    readonly timeoutUnconfirmed: string;
    readonly timeoutKept: (seconds: number) => string;
    readonly timeoutNotCreated: (seconds: number) => string;
    readonly verifyFailed: (reason: string) => string;
    readonly earlyExitUnconfirmed: string;
    readonly initResultLine: (message: string) => string;
    readonly cleanupForeignLock: string;
    readonly cleanupLockError: string;
    readonly cleanupReadDirError: (detail: string) => string;
    readonly cleanupKeptUnexpected: string;
    readonly cleanupVerifiedSuggestOpen: string;
    readonly cleanupRemoveDirError: (detail: string) => string;
    readonly auditKeptEmpty: string;
    readonly auditKeptNonEmpty: string;
    readonly auditForeignLock: string;
    readonly auditLockError: string;
    readonly auditRemainingContent: string;
  };
  readonly restoreProject: {
    readonly paxMissingDelimiter: string;
    readonly paxOutOfBounds: string;
    readonly paxInvalidSize: string;
    readonly illegalPath: (rawPath: string) => string;
    readonly illegalDrivePath: (rawPath: string) => string;
    readonly invalidFilePath: (rawPath: string) => string;
    readonly outOfBoundsSegment: (rawPath: string) => string;
    readonly forbiddenDir: (joined: string) => string;
    readonly nonWhitelistedFile: (joined: string) => string;
    readonly extractedTooLarge: string;
    readonly archiveIncomplete: string;
    readonly archiveFileTruncated: string;
    readonly archivePaddingTruncated: string;
    readonly invalidTarChecksum: string;
    readonly invalidEntrySize: string;
    readonly paxMetadataTooLarge: string;
    readonly globalPaxMetadataTooLarge: string;
    readonly gnuLongNameTooLarge: string;
    readonly forbiddenEntryType: (typeFlag: string) => string;
    readonly tooManyEntries: string;
    readonly blockExistingProject: string;
    readonly blockNonEmpty: string;
    readonly blockNotDirectory: string;
    readonly blockInvalidTarget: string;
    readonly missingProjectJson: string;
    readonly invalidProjectJson: string;
    readonly unsupportedSchemaVersion: (version: unknown) => string;
    readonly missingContentDir: string;
    readonly invalidArchiveExtension: string;
    readonly archiveNotFound: string;
    readonly archiveEmpty: string;
    readonly archiveTooLarge: string;
    readonly gitUnavailable: (command: string) => string;
    readonly fallbackSiteName: string;
    readonly invalidGitHistory: string;
    readonly gitInitFailed: string;
    readonly gitAddFailed: string;
    readonly gitCommitMessage: (siteName: string) => string;
    readonly gitCommitFailed: string;
    readonly invalidTarGzHeader: string;
    readonly restoreFailed: (detail: string) => string;
  };
  readonly services: {
    readonly waitForSessionTimeout: (timeoutMs: number, sessionFile: string) => string;
    readonly packagedKernelMissing: (kernelEntry: string) => string;
    readonly apiMissingPid: string;
    readonly apiExitedEarly: (exitCode: number | null, stderrTail: string) => string;
    readonly apiReadyTimeout: (timeoutMs: number, stderrTail: string) => string;
    readonly uiReadyTimeout: (uiPort: number) => string;
    readonly supervisorNoReport: string;
    readonly supervisorLastReport: (state: string) => string;
    readonly supervisorStartTimeout: (seconds: number) => string;
    readonly uiNotStarted: string;
  };
  readonly capture: {
    readonly bodyMustBeObject: string;
    readonly missingTarget: string;
    readonly htmlRequired: string;
    readonly baseUrlLoopbackOnly: string;
    readonly invalidCsp: string;
    readonly urlLoopbackOnly: string;
    readonly invalidTargetKind: string;
    readonly viewportsRequired: string;
    readonly viewportsTooMany: (max: number) => string;
    readonly viewportMustBeObject: string;
    readonly viewportSizeOutOfRange: (name: string) => string;
    readonly bodyTooLarge: string;
    readonly invalidJsonBody: string;
    readonly readRequestFailed: string;
    readonly readRequestAborted: string;
    readonly trayIconEmpty: (iconPath: string) => string;
  };
}

const ZH_CN_MESSAGES: DesktopMessages = {
  window: {
    launcher: 'Light Studio · 光影工坊',
    studio: 'Light Studio · 光影工坊',
    openSiteSuffix: ' · Light Studio · 光影工坊',
  },
  tray: {
    openWorkbench: '打开工作台',
    recentSites: '打开最近项目',
    noRecentSites: '（没有最近项目）',
    openSite: '切换/打开站点…',
    newSite: '新建站点…',
    quit: '退出',
  },
  dialogs: {
    selectFolderButton: '选择文件夹',
    selectFileButton: '选择文件',
    selectFilesButton: '选择照片',
    pickProjectDirTitle: '选择项目文件夹',
    pickPhotosTitle: '选择照片文件夹',
    pickNewSiteDirTitle: '新建站点：选择一个空文件夹',
    pickSeedFilesTitle: '添加首批照片文件（支持 JPG / PNG / WebP / TIFF / HEIC / RAW）',
    photoFilesFilterName: '摄影作品文件',
    pickSeedDirTitle: '选择包含首批照片的文件夹',
    pickBackupArchiveTitle: '选择要恢复的站点备份包（.tar.gz / .tgz）',
    backupArchiveFilterName: '站点备份压缩包 (.tar.gz / .tgz)',
    saveArchiveTitle: '保存站点备份包（.tar.gz）',
    saveArchiveButton: '保存备份',
    pickRestoreDirTitle: '恢复站点：选择一个空文件夹',
    pickOpenSiteDirTitle: '打开站点：选择包含 project.json 的文件夹',
  },
  notifications: {
    buildDoneTitle: '构建完成',
    buildDoneBody: '预览已更新，点击回到 Studio。',
  },
  processLabels: {
    apiService: 'API 服务',
    uiProcess: '界面',
    kernelProcess: '内核进程',
  },
  errors: {
    notProjectRootTitle: '不是项目根',
    cliProjectMissingJson: (abs) => `--project 指向的文件夹缺 project.json：\n${abs}`,
    pickedMissingJson: (remaining, picked) =>
      `所选文件夹缺 project.json（剩 ${String(remaining)} 次机会）：\n${picked}`,
    bootAlreadyRunning: '另一个启动流程正在进行，请稍后重试。',
    startupFailedTitle: '启动失败',
    cannotConnectKernel: (detail) => `无法连接内核服务：${detail}`,
    kernelRejectedOpen: (status, kindSuffix) =>
      `内核拒绝打开项目（HTTP ${String(status)}${kindSuffix}）`,
    switchingSiteBusy: '正在切换站点，请稍候。',
    invalidSitePath: '无效的站点路径。',
    siteDirInvalid: '该站点目录已失效或缺少 project.json，请选择其他站点。',
    actionCanceled: '操作已取消。',
    processExitedTitle: () => '本地服务意外停止',
    processExitedBody: (_label, code) =>
      `请尝试重启服务；若持续出现可打开日志目录排查（错误码 ${String(code)}）。`,
    processRestartButton: '重启服务',
    processOpenLogsButton: '打开日志目录',
    processQuitButton: '退出应用',
    busySwitchTitle: '当前站点正在写入数据',
    busySwitchBody:
      '检测到当前站点正在导入照片或保存数据。现在切换站点可能会中断写入并留下锁文件，建议等当前操作完成后再切换。',
    busySwitchCancelButton: '继续等待',
    busySwitchForceButton: '仍要切换',
  },
  launcherErrors: {
    invalidTemplate: '请选择一个网站搭配。',
    emptyName: '请填写网站名称，不能留空。',
    trailingDotName: '网站名称不能以英文句点结尾，请修改后再试。',
    invalidSourceLocale: '网站语言设置格式无效。',
    invalidLocales: '网站语言列表格式无效。',
    invalidSeedDir: '所选的首批照片文件夹不存在或不可读取，请重新选择。',
    seedStageFailed: (detail) => `准备首批照片临时副本失败，请检查磁盘空间后重试：${detail}`,
    invalidRestorePayload: '请先选择要恢复的备份包文件。',
    invalidArchiveExtension: '请选择有效的 .tar.gz 或 .tgz 站点备份包文件。',
    notAProject: '所选文件夹不是站点（缺少 project.json）。请选择由本工具创建的站点文件夹。',
    editorStartFailed: (root, detail) =>
      `站点已就绪（${root}），但编辑器启动失败：${detail}\n站点文件与首笔历史已保留，请用「打开站点」重新打开这个目录。`,
  },
  aiInstructions: {
    format: ({ root, command, git, packaged, portable }) => {
      const mode = portable ? '便携版' : packaged ? '安装版' : '开发态（源码仓库）';
      const portableNote = portable
        ? [
            '',
            '便携版提示：Windows 单文件便携版会在退出时删除临时解包目录，因此不提供固定的临时命令行或 Git 路径。',
            '如需外部 AI 长期调用命令行，请改用安装版（NSIS），或使用系统已安装的 git 做只读查看。',
          ]
        : [];
      return [
        `你是我的摄影建站助手。这是一个由「Light Studio（光影工坊）」创建的站点（${mode}）。`,
        '请只在下面的站点目录里工作，并使用下面给出的正式命令；不要另建项目或另造历史。',
        ...portableNote,
        '',
        `站点目录：${root}`,
        '',
        '正式命令行入口（与桌面使用同一套检查、写锁与正式历史规则）：',
        `${command} <命令> --root "${root}"`,
        '',
        '只读检查（退出码 0 表示通过；不要用其他方式改文件）：',
        `${command} check --root "${root}"`,
        '',
        '执行一项受保护的编辑（新建一个合集骨架）并自动记录一笔正式历史：',
        `${command} content collection create --root "${root}"`,
        '',
        '这个站点是 v2 格式：结构类命令（如 link set）在本阶段会被拒绝（退出码 6）；',
        '受保护的编辑用 content collection create / content work create，参数见 psb --help。',
        '',
        '查看当前改动（工作区相对最近一笔提交；只有一笔首提交的站点同样可用）：',
        `${git} -C "${root}" status --short --branch`,
        `${git} -C "${root}" diff HEAD`,
        '',
        '查看某一笔提交的内容（先用 log 找到提交哈希；HEAD 就是最近一笔）：',
        `${git} -C "${root}" log --oneline --decorate`,
        `${git} -C "${root}" show --stat HEAD`,
        `${git} -C "${root}" show HEAD`,
        '',
        '写入冲突处理：',
        '- 如果命令以退出码 3 或 errorKind "locked" 结束，说明桌面或 Studio 正在写这个站点：',
        '  先让我关闭桌面窗口与 Studio，再重试同一条命令。',
        '- 可以给写入命令加 --wait <秒>（0–300）等待锁释放；它只等待，不抢锁。',
        '- 不要手动删除 .lock；不要重建 .git、不要改写历史、不要用其他 Git 初始化或提交。',
        '- 正式记录只通过上面的命令行入口产生；随包 Git 只用于查看。',
        '',
        '这份说明由本机生成，路径只适用于这台电脑。',
      ].join('\n');
    },
  },
  createProject: {
    firstCommitRejected:
      '首提交里出现了不属于本次建站的内容，已拒绝生成，站点未创建。目标文件夹里已写入的内容已保留，请换一个空文件夹重试。',
    externalHistory:
      '目标文件夹里出现了不是本次新建产生的 Git 记录，已整体保留、未删除任何内容，站点未创建。请换一个空文件夹重试。',
    indexUnaligned: '站点初始化未完成，已保留文件夹现场未删任何文件；请另选空文件夹重试。',
    refUnknown: '站点初始化结果未能确认，已保留文件夹现场未删任何文件；请另选空文件夹重试。',
    initEnvelopeMissing: (exitCode) =>
      `初始化命令没有返回可解析的结果（退出码 ${String(exitCode)}），未创建站点。`,
    alreadyProject: '该文件夹已经是站点，请用「打开站点」。',
    targetNotEmptyInit:
      '所选文件夹不是空的。请选择一个空文件夹新建站点；已有站点请用「打开站点」。',
    targetInvalid: '该文件夹不能作为新站点（路径被占用或已是旧格式项目），未做任何改动。',
    preconditionFailed: '所选文件夹不满足新建条件，未做任何改动。',
    bundledGitUnavailable:
      '安装包自带的 Git 组件不可用（随包 Git 缺失或无法执行），站点未建成。请重新安装应用。',
    gitUnavailable:
      '初始化需要可用的 Git，但当前环境找不到或无法执行 Git，站点未建成。请安装 Git 后重试。',
    siteTemplateUnavailable: '所选搭配的资源缺失或未通过检查。可以改选空白站后重试。',
    noApprovedStyleFamily:
      '当前没有获准的站点风格族，无法新建站点。请联系工具维护者配置已准入的风格族。',
    permissionDenied: '没有写入所选文件夹的权限，站点未建成。请换一个有写权限的文件夹。',
    diskFull: '磁盘空间不足，站点未建成。',
    envUnsatisfied: '初始化环境不满足，站点未建成。',
    locked: '目标文件夹正在被其他窗口使用，请稍后再试。',
    versionUnsupported: '目标文件夹里的项目格式版本高于当前应用支持的版本，无法新建。',
    schemaFailed: '初始化写出的项目格式校验失败，站点未建成。',
    internalError: '初始化内部错误，站点未建成。',
    usageInvalid: '新建站点参数无效，请检查站点名称、语言或目录设置后重试。',
    initFailed: (errorKind) => `初始化失败（${errorKind}），站点未建成。`,
    missingProjectJson: '缺少可读的 project.json',
    projectJsonNotObject: 'project.json 不是 JSON 对象',
    wrongSchemaVersion: (version) => `project.json schemaVersion=${String(version)}，不是 2`,
    bundledGitMissingPath: (command) => `随包 Git 不可用：${command}`,
    cannotReadGitHistory: '无法读取站点 Git 历史',
    gitHistoryCountInvalid: (count) => `站点 Git 历史不是恰好 1 个提交（${count}）`,
    missingGitHead: '站点初始化未完成，已保留文件夹现场。',
    gitHeadNotBranchRef: '站点初始化未完成，已保留文件夹现场。',
    gitRefMissing: (ref) => `Git 引用 ${ref} 不存在（没有完成首提交）`,
    isolationFailedDuringLaunch: (detail) =>
      `初始化隔离环境没能启动（${detail}），且目标文件夹在这期间出现了内容；已保留现场，未删除任何文件。`,
    targetNotEmptyPrecheck: '所选文件夹不是空的，未做任何改动。请选择一个空文件夹新建站点。',
    targetNotDirectoryPrecheck: '所选路径不是文件夹，未做任何改动。',
    kernelMissing: '安装包缺少初始化内核，无法新建站点。请重新安装应用。',
    isolationFailedSuffix: (baseMessage) => `${baseMessage}请重新启动应用后再试。`,
    spawnFailed: (detail) => `无法启动初始化命令：${detail}`,
    timeoutUnconfirmed:
      '初始化超时，且无法确认初始化进程已经退出；已保留目标目录与锁，未删除任何文件。请稍后重试或手动结束该进程。',
    timeoutKept: (seconds) =>
      `初始化超时（${String(seconds)} 秒），未能确认是否完成；目标目录已保留，未删除任何无法证明归属的内容。请检查后再重试。`,
    timeoutNotCreated: (seconds) => `初始化超时（${String(seconds)} 秒），未创建站点。`,
    verifyFailed: (reason) => `初始化报告成功，但校验未通过：${reason}。`,
    earlyExitUnconfirmed:
      '初始化提前失败，且无法确认初始化进程已经退出；已保留目标目录与锁，未删除任何文件。请稍后重试或手动结束该进程。',
    initResultLine: (message) => `初始化结果：${message}`,
    cleanupForeignLock: '目标里存在无法证明属于本次初始化的 .lock，已整体保留，未删除任何文件。',
    cleanupLockError: '无法释放本轮初始化留下的 .lock（读取或删除失败），已保留现场。',
    cleanupReadDirError: (detail) => `无法读取目标目录（${detail}），已保留现场，未删除任何文件。`,
    cleanupKeptUnexpected:
      '目标目录里出现了不属于本次初始化的内容或无法证明归属，已全部保留，未删除任何文件。',
    cleanupVerifiedSuggestOpen: '目标文件夹已生成站点，请用「打开站点」确认。',
    cleanupRemoveDirError: (detail) => `无法移除空的根目录（${detail}），已保留现场。`,
    auditKeptEmpty: '已按首提交保护规则保留 .lock 与现场。',
    auditKeptNonEmpty: '已按首提交保护规则保留 .lock 与现场，未删除任何文件。',
    auditForeignLock: '目标里存在不是本轮持有的 .lock，已保留待人工确认。',
    auditLockError: '无法释放本轮初始化留下的 .lock，已保留现场，请人工确认。',
    auditRemainingContent: '目标目录仍有内容，请人工检查后再重试（本轮未删除任何文件）。',
  },
  restoreProject: {
    paxMissingDelimiter: '备份包文件损坏或格式不受支持，无法恢复。',
    paxOutOfBounds: '备份包文件损坏或格式不受支持，无法恢复。',
    paxInvalidSize: '备份包文件损坏或格式不受支持，无法恢复。',
    illegalPath: (rawPath) => `备份包包含非法路径：${rawPath}`,
    illegalDrivePath: (rawPath) => `备份包包含非法盘符路径：${rawPath}`,
    invalidFilePath: (rawPath) => `备份包包含无效文件路径：${rawPath}`,
    outOfBoundsSegment: (rawPath) => `备份包包含越界路径段：${rawPath}`,
    forbiddenDir: (joined) => `备份包包含禁止的目录：${joined}`,
    nonWhitelistedFile: (joined) => `备份包包含不在恢复白名单内的文件：${joined}`,
    extractedTooLarge: '备份包解压体积超出允许上限（2 GiB）',
    archiveIncomplete: '备份包数据不完整或提前结束',
    archiveFileTruncated: '备份包内的文件内容被截断',
    archivePaddingTruncated: '备份包填充块被截断',
    invalidTarChecksum: '备份包文件损坏或格式不受支持，无法恢复。',
    invalidEntrySize: '备份包文件损坏或格式不受支持，无法恢复。',
    paxMetadataTooLarge: '备份包文件损坏或格式不受支持，无法恢复。',
    globalPaxMetadataTooLarge: '备份包文件损坏或格式不受支持，无法恢复。',
    gnuLongNameTooLarge: '备份包文件损坏或格式不受支持，无法恢复。',
    forbiddenEntryType: () => '备份包包含不安全的文件项，已拒绝恢复。',
    tooManyEntries: '备份包内条目数量超出允许上限',
    blockExistingProject: '所选文件夹里已经有摄影站点，不能直接覆盖恢复。请改选一个空文件夹。',
    blockNonEmpty: '所选文件夹里已有其他文件，恢复站点需要一个空文件夹或尚不存在的文件夹。',
    blockNotDirectory: '所选路径不是文件夹，请换一个空文件夹重试。',
    blockInvalidTarget: '所选目标文件夹不可用，请换一个空文件夹重试。',
    missingProjectJson: '备份包内缺少可读取的 project.json',
    invalidProjectJson: '备份包内的 project.json 格式无效',
    unsupportedSchemaVersion: () => '备份包来自不兼容的旧版或新版格式，无法恢复。',
    missingContentDir: '备份包内缺少 content/ 内容目录',
    invalidArchiveExtension: '只支持恢复 .tar.gz 或 .tgz 格式的站点备份包。',
    archiveNotFound: '找不到所选的备份包文件，请重新选择。',
    archiveEmpty: '所选备份包是空文件，无法恢复。',
    archiveTooLarge: '所选备份包体积超出允许上限（512 MB，按 1024 进制计算），无法恢复。',
    gitUnavailable: (command) => `无法找到 Git 工具（${command}），暂不能恢复站点版本历史。`,
    fallbackSiteName: '已恢复站点',
    invalidGitHistory: '备份包内的版本历史目录（.git）已损坏或没有有效提交，已撤销恢复并清理现场。',
    gitInitFailed: '初始化站点版本历史失败，已撤销恢复并清理现场。',
    gitAddFailed: '整理恢复站点初始版本文件失败，已撤销恢复并清理现场。',
    gitCommitMessage: (siteName) => `restore: 从备份包恢复站点（${siteName}）`,
    gitCommitFailed: '写入恢复站点初始版本记录失败，已撤销恢复并清理现场。',
    invalidTarGzHeader: '所选文件不是有效的 .tar.gz 压缩备份包，已取消恢复。',
    restoreFailed: (detail) => `从备份包恢复失败：${detail}`,
  },
  services: {
    waitForSessionTimeout: (timeoutMs, sessionFile) =>
      `等待 API 就绪超时（${String(timeoutMs)}ms）：${sessionFile}`,
    packagedKernelMissing: (kernelEntry) => `安装包缺少内核：${kernelEntry}`,
    apiMissingPid: 'API 子进程启动失败（未拿到 pid）',
    apiExitedEarly: (exitCode, stderrTail) =>
      `API 子进程提前退出（退出码 ${String(exitCode)}）\n${stderrTail}`,
    apiReadyTimeout: (timeoutMs, stderrTail) =>
      `等待 API 就绪超时（${String(timeoutMs)}ms）\n${stderrTail}`,
    uiReadyTimeout: (uiPort) => `等待界面就绪超时（端口 ${String(uiPort)}）`,
    supervisorNoReport: '守护进程没有留下任何报告',
    supervisorLastReport: (state) => `守护进程最后报告：${state}`,
    supervisorStartTimeout: (seconds) => `守护进程在 ${String(seconds)} 秒内没有报告内核启动`,
    uiNotStarted: '界面未启动',
  },
  capture: {
    bodyMustBeObject: '请求体必须是 JSON 对象',
    missingTarget: '缺少 target 对象',
    htmlRequired: 'target.html 必须为非空字符串',
    baseUrlLoopbackOnly: 'target.baseUrl 仅允许 127.0.0.1 环回地址',
    invalidCsp: 'target.csp 必须是合法且不超过 2048 字符的单行字符串',
    urlLoopbackOnly: 'target.url 仅允许 127.0.0.1 环回 http(s) 地址',
    invalidTargetKind: 'target.kind 必须是 html 或 url',
    viewportsRequired: 'viewports 必须是非空数组',
    viewportsTooMany: (max) => `viewports 最多支持 ${String(max)} 个视口`,
    viewportMustBeObject: 'viewport 项必须是对象',
    viewportSizeOutOfRange: (name) => `viewport ${name} 尺寸超出允许范围（100..3840 × 100..4096）`,
    bodyTooLarge: '请求体过大',
    invalidJsonBody: '无效的 JSON 请求体',
    readRequestFailed: '读取请求失败',
    readRequestAborted: '读取请求中断',
    trayIconEmpty: (iconPath) => `系统托盘图标文件为空：${iconPath}`,
  },
};

const ZH_TW_MESSAGES: DesktopMessages = {
  window: {
    launcher: 'Light Studio · 光影工坊',
    studio: 'Light Studio · 光影工坊',
    openSiteSuffix: ' · Light Studio · 光影工坊',
  },
  tray: {
    openWorkbench: '開啟工作台',
    recentSites: '開啟最近專案',
    noRecentSites: '（沒有最近專案）',
    openSite: '切換/開啟網站…',
    newSite: '新建網站…',
    quit: '結束',
  },
  dialogs: {
    selectFolderButton: '選擇資料夾',
    selectFileButton: '選擇檔案',
    selectFilesButton: '選擇照片',
    pickProjectDirTitle: '選擇專案資料夾',
    pickPhotosTitle: '選擇照片資料夾',
    pickNewSiteDirTitle: '新建網站：選擇一個空資料夾',
    pickSeedFilesTitle: '新增首批照片檔案（支援 JPG / PNG / WebP / TIFF / HEIC / RAW）',
    photoFilesFilterName: '攝影作品檔案',
    pickSeedDirTitle: '選擇包含首批照片的資料夾',
    pickBackupArchiveTitle: '選擇要還原的網站備份封存檔（.tar.gz / .tgz）',
    backupArchiveFilterName: '網站備份壓縮檔 (.tar.gz / .tgz)',
    saveArchiveTitle: '儲存網站備份封存檔（.tar.gz）',
    saveArchiveButton: '儲存備份',
    pickRestoreDirTitle: '還原網站：選擇一個空資料夾',
    pickOpenSiteDirTitle: '開啟網站：選擇包含 project.json 的資料夾',
  },
  notifications: {
    buildDoneTitle: '建置完成',
    buildDoneBody: '預覽已更新，點擊回到 Studio。',
  },
  processLabels: {
    apiService: 'API 服務',
    uiProcess: '介面',
    kernelProcess: '核心處理程序',
  },
  errors: {
    notProjectRootTitle: '不是專案根目錄',
    cliProjectMissingJson: (abs) => `--project 指向的資料夾缺少 project.json：\n${abs}`,
    pickedMissingJson: (remaining, picked) =>
      `所選資料夾缺少 project.json（剩餘 ${String(remaining)} 次機會）：\n${picked}`,
    bootAlreadyRunning: '另一個啟動流程正在進行中，請稍後重試。',
    startupFailedTitle: '啟動失敗',
    cannotConnectKernel: (detail) => `無法連線核心服務：${detail}`,
    kernelRejectedOpen: (status, kindSuffix) =>
      `核心拒絕開啟專案（HTTP ${String(status)}${kindSuffix}）`,
    switchingSiteBusy: '正在切換網站，請稍候。',
    invalidSitePath: '無效的網站路徑。',
    siteDirInvalid: '該網站目錄已失效或缺少 project.json，請選擇其他網站。',
    actionCanceled: '操作已取消。',
    processExitedTitle: () => '本機服務意外停止',
    processExitedBody: (_label, code) =>
      `請嘗試重啟服務；若持續出現可開啟日誌目錄排查（錯誤碼 ${String(code)}）。`,
    processRestartButton: '重啟服務',
    processOpenLogsButton: '開啟日誌目錄',
    processQuitButton: '結束應用',
    busySwitchTitle: '目前網站正在寫入資料',
    busySwitchBody:
      '偵測到目前網站正在匯入照片或儲存資料。現在切換網站可能會中斷寫入並留下鎖定檔案，建議等目前操作完成後再切換。',
    busySwitchCancelButton: '繼續等待',
    busySwitchForceButton: '仍要切換',
  },
  launcherErrors: {
    invalidTemplate: '請選擇一個網站搭配。',
    emptyName: '請填寫網站名稱，不能留空。',
    trailingDotName: '網站名稱不能以英文句點結尾，請修改後再試。',
    invalidSourceLocale: '網站語言設定格式無效。',
    invalidLocales: '網站語言列表格式無效。',
    invalidSeedDir: '所選的首批照片資料夾不存在或無法讀取，請重新選擇。',
    seedStageFailed: (detail) => `準備首批照片暫存副本失敗，請檢查磁碟空間後重試：${detail}`,
    invalidRestorePayload: '請先選擇要還原的備份檔案。',
    invalidArchiveExtension: '請選擇有效的 .tar.gz 或 .tgz 網站備份封存檔。',
    notAProject: '所選資料夾不是網站（缺少 project.json）。請選擇由本工具建立的網站資料夾。',
    editorStartFailed: (root, detail) =>
      `網站已就緒（${root}），但編輯器啟動失敗：${detail}\n網站檔案與首筆歷史已保留，請用「開啟網站」重新開啟此目錄。`,
  },
  aiInstructions: {
    format: ({ root, command, git, packaged, portable }) => {
      const mode = portable ? '可攜版' : packaged ? '安裝版' : '開發態（原始碼倉庫）';
      const portableNote = portable
        ? [
            '',
            '可攜版提示：Windows 單檔可攜版會在結束時刪除暫存解壓縮目錄，因此不提供固定的暫存命令列或 Git 路徑。',
            '如需外部 AI 長期呼叫命令列，請改用安裝版，或使用系統已安裝的 git 進行唯讀檢視。',
          ]
        : [];
      return [
        `你是我的攝影建站助手。這是一個由「Light Studio（光影工坊）」建立的網站（${mode}）。`,
        '請只在下面的網站目錄內工作，並使用下方提供的正式命令；不要另建專案或另造歷史。',
        ...portableNote,
        '',
        `網站目錄：${root}`,
        '',
        '正式命令列入口（與桌面端使用同一套檢查、寫入鎖定與正式歷史規則）：',
        `${command} <命令> --root "${root}"`,
        '',
        '唯讀檢查（結束碼 0 表示通過；不要用其他方式修改檔案）：',
        `${command} check --root "${root}"`,
        '',
        '執行一項受保護的編輯（建立一個合集骨架）並自動記錄一筆正式歷史：',
        `${command} content collection create --root "${root}"`,
        '',
        '此網站為 v2 格式：結構類命令（如 link set）在本階段會被拒絕（結束碼 6）；',
        '受保護的編輯請用 content collection create / content work create，參數見 psb --help。',
        '',
        '檢視目前變更（工作區相對於最近一筆提交；僅有一筆首提交的網站同樣適用）：',
        `${git} -C "${root}" status --short --branch`,
        `${git} -C "${root}" diff HEAD`,
        '',
        '檢視某一筆提交的內容（先用 log 找到提交雜湊；HEAD 即最近一筆）：',
        `${git} -C "${root}" log --oneline --decorate`,
        `${git} -C "${root}" show --stat HEAD`,
        `${git} -C "${root}" show HEAD`,
        '',
        '寫入衝突處理：',
        '- 如果命令以結束碼 3 或 errorKind "locked" 結束，代表桌面端或 Studio 正在寫入此網站：',
        '  請先讓我關閉桌面視窗與 Studio，再重試同一條命令。',
        '- 可為寫入命令加上 --wait <秒>（0–300）等待鎖定釋放；它只等待，不搶鎖。',
        '- 不要手動刪除 .lock；不要重建 .git、不要改寫歷史、不要用其他 Git 初始化或提交。',
        '- 正式紀錄只透過上方命令列入口產生；隨包 Git 僅供檢視使用。',
        '',
        '此說明由本機產生，路徑僅適用於這台電腦。',
      ].join('\n');
    },
  },
  createProject: {
    firstCommitRejected:
      '首筆提交中出現了不屬於本次建站的內容，已拒絕產生，網站未建立。目標資料夾內已寫入的內容已保留，請換一個空資料夾重試。',
    externalHistory:
      '目標資料夾中出現了非本次新建產生的 Git 紀錄，已整體保留、未刪除任何內容，網站未建立。請換一個空資料夾重試。',
    indexUnaligned: '網站初始化未完成，已保留資料夾現場未刪任何檔案；請另選空資料夾重試。',
    refUnknown: '網站初始化結果未能確認，已保留資料夾現場未刪任何檔案；請另選空資料夾重試。',
    initEnvelopeMissing: (exitCode) =>
      `初始化命令沒有回傳可解析的結果（結束碼 ${String(exitCode)}），未建立網站。`,
    alreadyProject: '該資料夾已經是網站，請改用「開啟網站」。',
    targetNotEmptyInit:
      '所選資料夾不是空的。請選擇一個空資料夾新建網站；既有網站請用「開啟網站」。',
    targetInvalid: '該資料夾無法作為新網站（路徑被佔用或為舊格式專案），未做任何變動。',
    preconditionFailed: '所選資料夾不滿足新建條件，未做任何變動。',
    bundledGitUnavailable:
      '安裝包內建的 Git 元件無法使用（隨包 Git 缺失或無法執行），網站未建成。請重新安裝應用程式。',
    gitUnavailable:
      '初始化需要可用的 Git，但目前環境找不到或無法執行 Git，網站未建成。請安裝 Git 後重試。',
    siteTemplateUnavailable: '所選搭配的資源缺失或未通過檢查。可以改選空白站後重試。',
    noApprovedStyleFamily:
      '目前沒有獲准的網站風格族，無法新建網站。請聯絡工具維護者設定已准入的風格族。',
    permissionDenied: '沒有寫入所選資料夾的權限，網站未建成。請換一個有寫入權限的資料夾。',
    diskFull: '磁碟空間不足，網站未建成。',
    envUnsatisfied: '初始化環境不滿足，網站未建成。',
    locked: '目標資料夾正在被其他視窗使用，請稍後再試。',
    versionUnsupported: '目標資料夾內的專案格式版本高於目前應用程式支援的版本，無法新建。',
    schemaFailed: '初始化寫出的專案格式校驗失敗，網站未建成。',
    internalError: '初始化發生內部錯誤，網站未建成。',
    usageInvalid: '新建網站參數無效，請檢查網站名稱、語言或目錄設定後重試。',
    initFailed: (errorKind) => `初始化失敗（${errorKind}），網站未建成。`,
    missingProjectJson: '缺少可讀取的 project.json',
    projectJsonNotObject: 'project.json 不是 JSON 物件',
    wrongSchemaVersion: (version) => `project.json schemaVersion=${String(version)}，不是 2`,
    bundledGitMissingPath: (command) => `隨包 Git 無法使用：${command}`,
    cannotReadGitHistory: '無法讀取網站 Git 歷史',
    gitHistoryCountInvalid: (count) => `網站 Git 歷史不是恰好 1 個提交（${count}）`,
    missingGitHead: '網站初始化未完成，已保留資料夾現場。',
    gitHeadNotBranchRef: '網站初始化未完成，已保留資料夾現場。',
    gitRefMissing: (ref) => `Git 參照 ${ref} 不存在（沒有完成首筆提交）`,
    isolationFailedDuringLaunch: (detail) =>
      `初始化隔離環境未能啟動（${detail}），且目標資料夾在此期間出現了內容；已保留現場，未刪除任何檔案。`,
    targetNotEmptyPrecheck: '所選資料夾不是空的，未做任何變動。請選擇一個空資料夾新建網站。',
    targetNotDirectoryPrecheck: '所選路徑不是資料夾，未做任何變動。',
    kernelMissing: '安裝包缺少初始化核心，無法新建網站。請重新安裝應用程式。',
    isolationFailedSuffix: (baseMessage) => `${baseMessage}請重新啟動應用程式後再試。`,
    spawnFailed: (detail) => `無法啟動初始化命令：${detail}`,
    timeoutUnconfirmed:
      '初始化逾時，且無法確認初始化處理程序已經結束；已保留目標目錄與鎖定檔，未刪除任何檔案。請稍後重試或手動結束該處理程序。',
    timeoutKept: (seconds) =>
      `初始化逾時（${String(seconds)} 秒），未能確認是否完成；目標目錄已保留，未刪除任何無法證明歸屬的內容。請檢查後再重試。`,
    timeoutNotCreated: (seconds) => `初始化逾時（${String(seconds)} 秒），未建立網站。`,
    verifyFailed: (reason) => `初始化回報成功，但校驗未通過：${reason}。`,
    earlyExitUnconfirmed:
      '初始化提前失敗，且無法確認初始化處理程序已經結束；已保留目標目錄與鎖定檔，未刪除任何檔案。請稍後重試或手動結束該處理程序。',
    initResultLine: (message) => `初始化結果：${message}`,
    cleanupForeignLock: '目標中存在無法證明屬於本次初始化的 .lock，已整體保留，未刪除任何檔案。',
    cleanupLockError: '無法釋放本輪初始化留下的 .lock（讀取或刪除失敗），已保留現場。',
    cleanupReadDirError: (detail) => `無法讀取目標目錄（${detail}），已保留現場，未刪除任何檔案。`,
    cleanupKeptUnexpected:
      '目標目錄中出現了不屬於本次初始化的內容或無法證明歸屬，已全部保留，未刪除任何檔案。',
    cleanupVerifiedSuggestOpen: '目標資料夾已產生網站，請用「開啟網站」確認。',
    cleanupRemoveDirError: (detail) => `無法移除空的根目錄（${detail}），已保留現場。`,
    auditKeptEmpty: '已依首筆提交保護規則保留 .lock 與現場。',
    auditKeptNonEmpty: '已依首筆提交保護規則保留 .lock 與現場，未刪除任何檔案。',
    auditForeignLock: '目標中存在非本輪持有的 .lock，已保留待人工確認。',
    auditLockError: '無法釋放本輪初始化留下的 .lock，已保留現場，請人工確認。',
    auditRemainingContent: '目標目錄仍有內容，請人工檢查後再重試（本輪未刪除任何檔案）。',
  },
  restoreProject: {
    paxMissingDelimiter: '備份封存檔損壞或格式不受支援，無法還原。',
    paxOutOfBounds: '備份封存檔損壞或格式不受支援，無法還原。',
    paxInvalidSize: '備份封存檔損壞或格式不受支援，無法還原。',
    illegalPath: (rawPath) => `備份封存檔包含非法路徑：${rawPath}`,
    illegalDrivePath: (rawPath) => `備份封存檔包含非法磁碟機路徑：${rawPath}`,
    invalidFilePath: (rawPath) => `備份封存檔包含無效檔案路徑：${rawPath}`,
    outOfBoundsSegment: (rawPath) => `備份封存檔包含越界路徑區段：${rawPath}`,
    forbiddenDir: (joined) => `備份封存檔包含禁止的目錄：${joined}`,
    nonWhitelistedFile: (joined) => `備份封存檔包含不在還原白名單內的檔案：${joined}`,
    extractedTooLarge: '備份封存檔解壓縮體積超出允許上限（2 GiB）',
    archiveIncomplete: '備份封存檔資料不完整或提前結束',
    archiveFileTruncated: '備份封存檔內的檔案內容遭到截斷',
    archivePaddingTruncated: '備份封存檔填充區塊遭到截斷',
    invalidTarChecksum: '備份封存檔損壞或格式不受支援，無法還原。',
    invalidEntrySize: '備份封存檔損壞或格式不受支援，無法還原。',
    paxMetadataTooLarge: '備份封存檔損壞或格式不受支援，無法還原。',
    globalPaxMetadataTooLarge: '備份封存檔損壞或格式不受支援，無法還原。',
    gnuLongNameTooLarge: '備份封存檔損壞或格式不受支援，無法還原。',
    forbiddenEntryType: () => '備份封存檔包含不安全的檔案項目，已拒絕還原。',
    tooManyEntries: '備份封存檔內條目數量超出允許上限',
    blockExistingProject: '所選資料夾內已有攝影網站，不能直接覆蓋還原。請改選一個空資料夾。',
    blockNonEmpty: '所選資料夾內已有其他檔案，還原網站需要一個空資料夾或尚不存在的資料夾。',
    blockNotDirectory: '所選路徑不是資料夾，請換一個空資料夾重試。',
    blockInvalidTarget: '所選目標資料夾無法使用，請換一個空資料夾重試。',
    missingProjectJson: '備份封存檔內缺少可讀取的 project.json',
    invalidProjectJson: '備份封存檔內的 project.json 格式無效',
    unsupportedSchemaVersion: () => '備份封存檔來自不相容的格式版本，無法還原。',
    missingContentDir: '備份封存檔內缺少 content/ 內容目錄',
    invalidArchiveExtension: '只支援還原 .tar.gz 或 .tgz 格式的網站備份封存檔。',
    archiveNotFound: '找不到所選的備份檔案，請重新選擇。',
    archiveEmpty: '所選備份封存檔是空檔案，無法還原。',
    archiveTooLarge: '所選備份封存檔體積超出允許上限（512 MB，按 1024 進制計算），無法還原。',
    gitUnavailable: (command) => `無法找到 Git 工具（${command}），暫時無法還原網站版本歷史。`,
    fallbackSiteName: '已還原網站',
    invalidGitHistory:
      '備份封存檔內的版本歷史目錄（.git）已損壞或沒有有效提交，已撤銷還原並清理現場。',
    gitInitFailed: '初始化網站版本歷史失敗，已撤銷還原並清理現場。',
    gitAddFailed: '整理還原網站初始版本檔案失敗，已撤銷還原並清理現場。',
    gitCommitMessage: (siteName) => `restore: 從備份封存檔還原網站（${siteName}）`,
    gitCommitFailed: '寫入還原網站初始版本紀錄失敗，已撤銷還原並清理現場。',
    invalidTarGzHeader: '所選檔案不是有效的 .tar.gz 壓縮備份封存檔，已取消還原。',
    restoreFailed: (detail) => `從備份封存檔還原失敗：${detail}`,
  },
  services: {
    waitForSessionTimeout: (timeoutMs, sessionFile) =>
      `等待 API 就緒逾時（${String(timeoutMs)}ms）：${sessionFile}`,
    packagedKernelMissing: (kernelEntry) => `安裝包缺少核心：${kernelEntry}`,
    apiMissingPid: 'API 子處理程序啟動失敗（未取得 pid）',
    apiExitedEarly: (exitCode, stderrTail) =>
      `API 子處理程序提前結束（結束碼 ${String(exitCode)}）\n${stderrTail}`,
    apiReadyTimeout: (timeoutMs, stderrTail) =>
      `等待 API 就緒逾時（${String(timeoutMs)}ms）\n${stderrTail}`,
    uiReadyTimeout: (uiPort) => `等待介面就緒逾時（連接埠 ${String(uiPort)}）`,
    supervisorNoReport: '守護處理程序沒有留下任何報告',
    supervisorLastReport: (state) => `守護處理程序最後報告：${state}`,
    supervisorStartTimeout: (seconds) => `守護處理程序在 ${String(seconds)} 秒內沒有回報核心啟動`,
    uiNotStarted: '介面未啟動',
  },
  capture: {
    bodyMustBeObject: '請求主體必須是 JSON 物件',
    missingTarget: '缺少 target 物件',
    htmlRequired: 'target.html 必須為非空字串',
    baseUrlLoopbackOnly: 'target.baseUrl 僅允許 127.0.0.1 本機環回位址',
    invalidCsp: 'target.csp 必須是合法且不超過 2048 字元的單行字串',
    urlLoopbackOnly: 'target.url 僅允許 127.0.0.1 本機環回 http(s) 位址',
    invalidTargetKind: 'target.kind 必須是 html 或 url',
    viewportsRequired: 'viewports 必須是非空陣列',
    viewportsTooMany: (max) => `viewports 最多支援 ${String(max)} 個視埠`,
    viewportMustBeObject: 'viewport 項目必須是物件',
    viewportSizeOutOfRange: (name) => `viewport ${name} 尺寸超出允許範圍（100..3840 × 100..4096）`,
    bodyTooLarge: '請求主體過大',
    invalidJsonBody: '無效的 JSON 請求主體',
    readRequestFailed: '讀取請求失敗',
    readRequestAborted: '讀取請求中斷',
    trayIconEmpty: (iconPath) => `系統匣圖示檔案為空：${iconPath}`,
  },
};

const EN_MESSAGES: DesktopMessages = {
  window: {
    launcher: 'Light Studio',
    studio: 'Light Studio',
    openSiteSuffix: ' · Light Studio',
  },
  tray: {
    openWorkbench: 'Open Workbench',
    recentSites: 'Recent Sites',
    noRecentSites: '(No recent sites)',
    openSite: 'Switch / Open Site…',
    newSite: 'New Site…',
    quit: 'Quit',
  },
  dialogs: {
    selectFolderButton: 'Select Folder',
    selectFileButton: 'Select File',
    selectFilesButton: 'Select Photos',
    pickProjectDirTitle: 'Choose Site Folder',
    pickPhotosTitle: 'Choose Photos Folder',
    pickNewSiteDirTitle: 'New Site: Choose an Empty Folder',
    pickSeedFilesTitle: 'Add Initial Photos (JPG / PNG / WebP / TIFF / HEIC / RAW)',
    photoFilesFilterName: 'Photography Files',
    pickSeedDirTitle: 'Choose a Folder Containing Initial Photos',
    pickBackupArchiveTitle: 'Choose a Site Backup Archive (.tar.gz / .tgz)',
    backupArchiveFilterName: 'Site Backup Archive (.tar.gz / .tgz)',
    saveArchiveTitle: 'Save Site Backup Archive (.tar.gz)',
    saveArchiveButton: 'Save Backup',
    pickRestoreDirTitle: 'Restore Site: Choose an Empty Folder',
    pickOpenSiteDirTitle: 'Open Site: Choose a Folder Containing project.json',
  },
  notifications: {
    buildDoneTitle: 'Build complete',
    buildDoneBody: 'Preview is updated. Click to return to Studio.',
  },
  processLabels: {
    apiService: 'API service',
    uiProcess: 'Studio UI',
    kernelProcess: 'Kernel process',
  },
  errors: {
    notProjectRootTitle: 'Not a site folder',
    cliProjectMissingJson: (abs) =>
      `The folder passed to --project does not contain project.json:\n${abs}`,
    pickedMissingJson: (remaining, picked) =>
      `The selected folder is missing project.json (${String(remaining)} attempt(s) left):\n${picked}`,
    bootAlreadyRunning: 'Another startup flow is already running. Please try again shortly.',
    startupFailedTitle: 'Startup failed',
    cannotConnectKernel: (detail) => `Could not connect to kernel service: ${detail}`,
    kernelRejectedOpen: (status, kindSuffix) =>
      `Kernel rejected opening the project (HTTP ${String(status)}${kindSuffix})`,
    switchingSiteBusy: 'Already switching sites. Please wait.',
    invalidSitePath: 'Invalid site path.',
    siteDirInvalid:
      'This site folder is no longer valid or is missing project.json. Choose another site.',
    actionCanceled: 'Canceled.',
    processExitedTitle: () => 'Local service stopped unexpectedly',
    processExitedBody: (_label, code) =>
      `Try restarting the service. If it keeps happening, open the logs folder (error code ${String(code)}).`,
    processRestartButton: 'Restart',
    processOpenLogsButton: 'Open Logs',
    processQuitButton: 'Quit',
    busySwitchTitle: 'Site write in progress',
    busySwitchBody:
      'An import or write operation is currently running on this site. Switching sites now may interrupt it and leave a lock file behind.',
    busySwitchCancelButton: 'Keep waiting',
    busySwitchForceButton: 'Switch anyway',
  },
  launcherErrors: {
    invalidTemplate: 'Please select a starter kit.',
    emptyName: 'Please enter a site name.',
    trailingDotName: 'Site name cannot end with a period. Please adjust and try again.',
    invalidSourceLocale: 'Invalid site language setting.',
    invalidLocales: 'Invalid site language list.',
    invalidSeedDir: 'The selected photos folder does not exist or cannot be read.',
    seedStageFailed: (detail) =>
      `Failed to prepare temporary copies of seed photos (check free disk space): ${detail}`,
    invalidRestorePayload: 'Please choose a backup archive file first.',
    invalidArchiveExtension: 'Please choose a valid .tar.gz or .tgz site backup archive.',
    notAProject:
      'The selected folder is not a site (missing project.json). Choose a site folder created by this app.',
    editorStartFailed: (root, detail) =>
      `The site is ready (${root}), but the workbench failed to start: ${detail}\nYour site files and initial commit are preserved. Use "Open Site" to reopen this folder.`,
  },
  aiInstructions: {
    format: ({ root, command, git, packaged, portable }) => {
      const mode = portable
        ? 'Portable build'
        : packaged
          ? 'Packaged build'
          : 'Development workspace';
      const portableNote = portable
        ? [
            '',
            'Portable build note: Windows single-file portable unpacks CLI/Git into a temporary directory deleted on exit, so no ephemeral path is listed here.',
            'For persistent external AI CLI workflows, use the installer build or system git for read-only inspection.',
          ]
        : [];
      return [
        `You are my photography site assistant. This site was created with Light Studio (${mode}).`,
        'Work only inside the site directory below and use the official commands listed here; do not re-create the project or rewrite history.',
        ...portableNote,
        '',
        `Site directory: ${root}`,
        '',
        'Official CLI entry (shares checks, write locks, and commit rules with the desktop app):',
        `${command} <command> --root "${root}"`,
        '',
        'Read-only check (exit code 0 means pass; do not edit files through other tools):',
        `${command} check --root "${root}"`,
        '',
        'Perform a protected edit (create a collection skeleton) and record an official commit:',
        `${command} content collection create --root "${root}"`,
        '',
        'This site uses v2 schema: structural commands (such as link set) are rejected at this stage (exit code 6).',
        'Use content collection create / content work create for protected edits; see psb --help for flags.',
        '',
        'Inspect current changes (works even with a single initial commit):',
        `${git} -C "${root}" status --short --branch`,
        `${git} -C "${root}" diff HEAD`,
        '',
        'Inspect a specific commit (use log to find hashes; HEAD is the latest commit):',
        `${git} -C "${root}" log --oneline --decorate`,
        `${git} -C "${root}" show --stat HEAD`,
        `${git} -C "${root}" show HEAD`,
        '',
        'Write-lock conflict handling:',
        '- If a command exits with code 3 or errorKind "locked", the desktop window or Studio is writing to this site:',
        '  ask me to close the desktop window and Studio, then retry the exact command.',
        '- Pass --wait <seconds> (0-300) to write commands to wait for lock release without stealing locks.',
        '- Do not delete .lock manually; do not re-init .git, rewrite history, or commit with another Git tool.',
        '- Official records are produced only via the CLI above; bundled Git is for inspection only.',
        '',
        'Generated locally; paths apply only to this computer.',
      ].join('\n');
    },
  },
  createProject: {
    firstCommitRejected:
      'Unexpected files appeared in the initial commit, so site creation was aborted. Existing files in the target folder were kept; choose an empty folder and try again.',
    externalHistory:
      'Pre-existing Git history was found in the target folder. Nothing was deleted and the site was not created; choose an empty folder and try again.',
    indexUnaligned:
      'Site setup did not finish. The folder was preserved intact; please try a new empty folder.',
    refUnknown:
      'Site setup result could not be confirmed. The folder was preserved intact; please try a new empty folder.',
    initEnvelopeMissing: (exitCode) =>
      `Initialization did not return a parseable result (exit code ${String(exitCode)}). Site was not created.`,
    alreadyProject: 'This folder already contains a site. Use "Open Site" instead.',
    targetNotEmptyInit:
      'The selected folder is not empty. Choose an empty folder for a new site, or use "Open Site" for an existing one.',
    targetInvalid:
      'This folder cannot be initialized as a new site (path is occupied or legacy format). No changes were made.',
    preconditionFailed: 'The selected folder does not meet preconditions. No changes were made.',
    bundledGitUnavailable:
      'The bundled Git component is unavailable or failed to run. Please reinstall the application.',
    gitUnavailable:
      'Git is required for initialization, but Git could not be found or executed. Please install Git and try again.',
    siteTemplateUnavailable:
      'Assets for the selected starter kit are missing or failed verification. Try creating a Blank Site instead.',
    noApprovedStyleFamily:
      'No approved style family is available. Please contact the maintainer to configure approved style families.',
    permissionDenied:
      'Permission denied when writing to the selected folder. Choose a folder with write access.',
    diskFull: 'Insufficient disk space. Site was not created.',
    envUnsatisfied: 'Environment requirements were not met. Site was not created.',
    locked: 'This folder is being used by another window. Please try again shortly.',
    versionUnsupported:
      'The target folder uses a project schema version newer than this app supports.',
    schemaFailed: 'Project schema validation failed after initialization. Site was not created.',
    internalError: 'Internal error during initialization. Site was not created.',
    usageInvalid:
      'Invalid site creation parameters. Check the site name, language, or folder settings and try again.',
    initFailed: (errorKind) => `Initialization failed (${errorKind}). Site was not created.`,
    missingProjectJson: 'Missing readable project.json',
    projectJsonNotObject: 'project.json is not a JSON object',
    wrongSchemaVersion: (version) => `project.json schemaVersion=${String(version)}, expected 2`,
    bundledGitMissingPath: (command) => `Bundled Git is unavailable: ${command}`,
    cannotReadGitHistory: 'Unable to read site Git history',
    gitHistoryCountInvalid: (count) => `Expected exactly 1 initial Git commit, found ${count}`,
    missingGitHead: 'Site setup did not finish; folder contents were preserved.',
    gitHeadNotBranchRef: 'Site setup did not finish; folder contents were preserved.',
    gitRefMissing: (ref) => `Git ref ${ref} does not exist (initial commit incomplete)`,
    isolationFailedDuringLaunch: (detail) =>
      `Could not start the isolated init environment (${detail}), and files appeared in the target folder; everything was kept untouched.`,
    targetNotEmptyPrecheck:
      'The selected folder is not empty; no changes were made. Please choose an empty folder.',
    targetNotDirectoryPrecheck: 'The selected path is not a folder; no changes were made.',
    kernelMissing:
      'The initialization kernel is missing from this installation. Please reinstall the app.',
    isolationFailedSuffix: (baseMessage) => `${baseMessage} Restart the app and try again.`,
    spawnFailed: (detail) => `Failed to launch initialization command: ${detail}`,
    timeoutUnconfirmed:
      'Initialization timed out and process exit could not be confirmed. Target folder and lock were preserved untouched; try again later or end the process manually.',
    timeoutKept: (seconds) =>
      `Initialization timed out (${String(seconds)}s) and completion could not be confirmed. The target folder was preserved without deleting unverified files.`,
    timeoutNotCreated: (seconds) =>
      `Initialization timed out (${String(seconds)}s). Site was not created.`,
    verifyFailed: (reason) =>
      `Initialization reported success, but verification failed: ${reason}.`,
    earlyExitUnconfirmed:
      'Initialization failed early and process exit could not be confirmed. Target folder and lock were preserved untouched.',
    initResultLine: (message) => `Initialization result: ${message}`,
    cleanupForeignLock:
      'Found a .lock that could not be proven to belong to this run. Everything was preserved untouched.',
    cleanupLockError:
      'Could not remove the .lock left by this run (read or delete failed); files were preserved.',
    cleanupReadDirError: (detail) =>
      `Could not read target folder (${detail}); files were preserved untouched.`,
    cleanupKeptUnexpected:
      'Files appeared in the target folder that could not be attributed to this run; everything was preserved untouched.',
    cleanupVerifiedSuggestOpen: 'A site was created in this folder. Use "Open Site" to confirm it.',
    cleanupRemoveDirError: (detail) =>
      `Could not remove empty root folder (${detail}); preserved as-is.`,
    auditKeptEmpty: 'Preserved .lock and folder per initial-commit safety rules.',
    auditKeptNonEmpty:
      'Preserved .lock and files per initial-commit safety rules without deleting anything.',
    auditForeignLock: 'Found a .lock held by another process; preserved for manual inspection.',
    auditLockError: 'Could not remove the .lock left by this run; preserved for manual inspection.',
    auditRemainingContent:
      'The target folder still contains files; please inspect before retrying (nothing was deleted).',
  },
  restoreProject: {
    paxMissingDelimiter: 'This backup archive is damaged or unsupported.',
    paxOutOfBounds: 'This backup archive is damaged or unsupported.',
    paxInvalidSize: 'This backup archive is damaged or unsupported.',
    illegalPath: (rawPath) => `Backup archive contains an illegal path: ${rawPath}`,
    illegalDrivePath: (rawPath) => `Backup archive contains an illegal drive path: ${rawPath}`,
    invalidFilePath: (rawPath) => `Backup archive contains an invalid file path: ${rawPath}`,
    outOfBoundsSegment: (rawPath) => `Backup archive contains an out-of-bounds path: ${rawPath}`,
    forbiddenDir: (joined) => `Backup archive contains a forbidden directory: ${joined}`,
    nonWhitelistedFile: (joined) => `Backup archive contains a disallowed file: ${joined}`,
    extractedTooLarge: 'Extracted archive size exceeds the 2 GiB limit',
    archiveIncomplete: 'Backup archive is incomplete or ended unexpectedly',
    archiveFileTruncated: 'A file entry inside the backup archive is truncated',
    archivePaddingTruncated: 'Tar padding block in backup archive is truncated',
    invalidTarChecksum: 'This backup archive is damaged or unsupported.',
    invalidEntrySize: 'This backup archive is damaged or unsupported.',
    paxMetadataTooLarge: 'This backup archive is damaged or unsupported.',
    globalPaxMetadataTooLarge: 'This backup archive is damaged or unsupported.',
    gnuLongNameTooLarge: 'This backup archive is damaged or unsupported.',
    forbiddenEntryType: () => 'This backup archive contains unsafe files and was rejected.',
    tooManyEntries: 'Backup archive exceeds the maximum allowed entry count',
    blockExistingProject:
      'The selected folder already contains a photography site and cannot be overwritten. Choose an empty folder.',
    blockNonEmpty:
      'The selected folder is not empty. Restoring requires an empty or non-existent folder.',
    blockNotDirectory: 'The selected path is not a folder. Choose an empty folder and try again.',
    blockInvalidTarget:
      'The selected target folder is unavailable. Choose an empty folder and try again.',
    missingProjectJson: 'Backup archive is missing a readable project.json',
    invalidProjectJson: 'project.json inside the backup archive is invalid',
    unsupportedSchemaVersion: () => 'This backup archive uses an incompatible format version.',
    missingContentDir: 'Backup archive is missing the content/ directory',
    invalidArchiveExtension: 'Only .tar.gz or .tgz site backup archives are supported.',
    archiveNotFound: 'Selected backup archive was not found. Please pick it again.',
    archiveEmpty: 'The selected backup archive is empty and cannot be restored.',
    archiveTooLarge: 'The selected backup archive exceeds the 512 MB limit (1024-based).',
    gitUnavailable: (command) =>
      `Git executable not found (${command}); unable to restore site version history.`,
    fallbackSiteName: 'Restored Site',
    invalidGitHistory:
      'The .git history in the backup archive is corrupted or has no valid commits. Restore was rolled back.',
    gitInitFailed: 'Failed to initialize site Git history. Restore was rolled back.',
    gitAddFailed: 'Failed to stage restored site files for Git. Restore was rolled back.',
    gitCommitMessage: (siteName) => `restore: Restore site from backup (${siteName})`,
    gitCommitFailed: 'Failed to write initial commit for restored site. Restore was rolled back.',
    invalidTarGzHeader: 'The selected file is not a valid .tar.gz archive. Restore was canceled.',
    restoreFailed: (detail) => `Failed to restore from backup archive: ${detail}`,
  },
  services: {
    waitForSessionTimeout: (timeoutMs, sessionFile) =>
      `Timed out waiting for API ready (${String(timeoutMs)}ms): ${sessionFile}`,
    packagedKernelMissing: (kernelEntry) => `Packaged kernel is missing: ${kernelEntry}`,
    apiMissingPid: 'Failed to start API child process (no pid assigned)',
    apiExitedEarly: (exitCode, stderrTail) =>
      `API process exited early (exit code ${String(exitCode)})\n${stderrTail}`,
    apiReadyTimeout: (timeoutMs, stderrTail) =>
      `Timed out waiting for API ready (${String(timeoutMs)}ms)\n${stderrTail}`,
    uiReadyTimeout: (uiPort) => `Timed out waiting for Studio UI ready (port ${String(uiPort)})`,
    supervisorNoReport: 'Supervisor left no report',
    supervisorLastReport: (state) => `Last supervisor status: ${state}`,
    supervisorStartTimeout: (seconds) =>
      `Supervisor did not report kernel start within ${String(seconds)}s`,
    uiNotStarted: 'Studio UI failed to start',
  },
  capture: {
    bodyMustBeObject: 'Request body must be a JSON object',
    missingTarget: 'Missing target object',
    htmlRequired: 'target.html must be a non-empty string',
    baseUrlLoopbackOnly: 'target.baseUrl must be a 127.0.0.1 loopback URL',
    invalidCsp: 'target.csp must be a single-line string of at most 2048 characters',
    urlLoopbackOnly: 'target.url must be a 127.0.0.1 loopback http(s) URL',
    invalidTargetKind: 'target.kind must be "html" or "url"',
    viewportsRequired: 'viewports must be a non-empty array',
    viewportsTooMany: (max) => `viewports supports at most ${String(max)} viewport(s)`,
    viewportMustBeObject: 'Each viewport item must be an object',
    viewportSizeOutOfRange: (name) =>
      `viewport ${name} size is outside the allowed range (100..3840 × 100..4096)`,
    bodyTooLarge: 'Request body is too large',
    invalidJsonBody: 'Invalid JSON request body',
    readRequestFailed: 'Failed to read request body',
    readRequestAborted: 'Request body stream aborted',
    trayIconEmpty: (iconPath) => `Tray icon image is empty: ${iconPath}`,
  },
};

const JA_MESSAGES: DesktopMessages = {
  window: {
    launcher: 'Light Studio',
    studio: 'Light Studio',
    openSiteSuffix: ' · Light Studio',
  },
  tray: {
    openWorkbench: 'ワークベンチを開く',
    recentSites: '最近のサイト',
    noRecentSites: '（最近のサイトはありません）',
    openSite: 'サイトを切り替え/開く…',
    newSite: '新規サイト…',
    quit: '終了',
  },
  dialogs: {
    selectFolderButton: 'フォルダーを選択',
    selectFileButton: 'ファイルを選択',
    selectFilesButton: '写真を選択',
    pickProjectDirTitle: 'サイトフォルダーを選択',
    pickPhotosTitle: '写真フォルダーを選択',
    pickNewSiteDirTitle: '新規サイト：空のフォルダーを選択',
    pickSeedFilesTitle: '最初の写真ファイルを追加（JPG / PNG / WebP / TIFF / HEIC / RAW 対応）',
    photoFilesFilterName: '写真ファイル',
    pickSeedDirTitle: '最初の写真が含まれるフォルダーを選択',
    pickBackupArchiveTitle: '復元するサイトバックアップ（.tar.gz / .tgz）を選択',
    backupArchiveFilterName: 'サイトバックアップ (.tar.gz / .tgz)',
    saveArchiveTitle: 'サイトバックアップを保存（.tar.gz）',
    saveArchiveButton: 'バックアップを保存',
    pickRestoreDirTitle: 'サイト復元：空のフォルダーを選択',
    pickOpenSiteDirTitle: 'サイトを開く：project.json を含むフォルダーを選択',
  },
  notifications: {
    buildDoneTitle: 'ビルド完了',
    buildDoneBody: 'プレビューが更新されました。クリックして Studio に戻ります。',
  },
  processLabels: {
    apiService: 'API サービス',
    uiProcess: 'スタジオ UI',
    kernelProcess: 'カーネルプロセス',
  },
  errors: {
    notProjectRootTitle: 'サイトルートではありません',
    cliProjectMissingJson: (abs) =>
      `--project に指定されたフォルダーに project.json がありません：\n${abs}`,
    pickedMissingJson: (remaining, picked) =>
      `選択したフォルダーに project.json がありません（残り ${String(remaining)} 回）：\n${picked}`,
    bootAlreadyRunning: '別の起動処理が進行中です。しばらくしてから再試行してください。',
    startupFailedTitle: '起動に失敗しました',
    cannotConnectKernel: (detail) => `カーネルサービスに接続できません：${detail}`,
    kernelRejectedOpen: (status, kindSuffix) =>
      `カーネルがプロジェクトを開けませんでした（HTTP ${String(status)}${kindSuffix}）`,
    switchingSiteBusy: 'サイトを切り替え中です。しばらくお待ちください。',
    invalidSitePath: '無効なサイトパスです。',
    siteDirInvalid:
      'このサイトフォルダーは無効か project.json がありません。別のサイトを選択してください。',
    actionCanceled: 'キャンセルされました。',
    processExitedTitle: () => 'ローカルサービスが予期せず停止しました',
    processExitedBody: (_label, code) =>
      `再起動を試してください。繰り返し発生する場合はログフォルダーを確認してください（エラーコード ${String(code)}）。`,
    processRestartButton: '再起動',
    processOpenLogsButton: 'ログを開く',
    processQuitButton: '終了',
    busySwitchTitle: '現在のサイトで書き込み処理が進行中です',
    busySwitchBody:
      '写真の取り込みまたは保存が進行中です。今サイトを切り替えると処理が中断され、ロックファイルが残る可能性があります。',
    busySwitchCancelButton: '完了を待つ',
    busySwitchForceButton: 'このまま切り替える',
  },
  launcherErrors: {
    invalidTemplate: 'スターターテンプレートを選択してください。',
    emptyName: 'サイト名を入力してください。',
    trailingDotName: 'サイト名の末尾にピリオドは使えません。修正して再試行してください。',
    invalidSourceLocale: 'サイト言語の設定形式が無効です。',
    invalidLocales: 'サイト言語リストの形式が無効です。',
    invalidSeedDir: '選択した写真フォルダーが存在しないか読み取れません。選び直してください。',
    seedStageFailed: (detail) =>
      `初期写真の一時コピー作成に失敗しました（ディスク空き容量を確認してください）：${detail}`,
    invalidRestorePayload: '先に復元するバックアップファイルを選択してください。',
    invalidArchiveExtension: '有効な .tar.gz または .tgz バックアップファイルを選択してください。',
    notAProject:
      '選択したフォルダーはサイトではありません（project.json がありません）。本アプリで作成したサイトを選択してください。',
    editorStartFailed: (root, detail) =>
      `サイトは準備できましたが（${root}）、ワークベンチの起動に失敗しました：${detail}\nサイトファイルと初回コミットは保持されています。「サイトを開く」からこのフォルダーを開き直してください。`,
  },
  aiInstructions: {
    format: ({ root, command, git, packaged, portable }) => {
      const mode = portable
        ? 'ポータブル版'
        : packaged
          ? 'インストール版'
          : '開発モード（ソースリポジトリ）';
      const portableNote = portable
        ? [
            '',
            'ポータブル版の注意：Windows 単一ファイル版は終了時に一時展開ディレクトリを削除するため、一時パスはここに記載していません。',
            '外部 AI から継続的に CLI を利用する場合は、インストール版またはシステムにインストールされた git の読み取り専用操作をご利用ください。',
          ]
        : [];
      return [
        `あなたは私の写真サイト制作アシスタントです。これは「Light Studio」で作成されたサイトです（${mode}）。`,
        '以下のサイトディレクトリ内のみで作業し、指定された公式コマンドのみを使用してください。別のプロジェクトや履歴を作らないでください。',
        ...portableNote,
        '',
        `サイトディレクトリ：${root}`,
        '',
        '公式 CLI エントリー（デスクトップ版と同じ検証・ロック・履歴ルールを使用）：',
        `${command} <コマンド> --root "${root}"`,
        '',
        '読み取り専用チェック（終了コード 0 で合格。他の手段でファイルを編集しないでください）：',
        `${command} check --root "${root}"`,
        '',
        '保護された編集（新しいコレクションのひな型を作成し公式コミットを記録）：',
        `${command} content collection create --root "${root}"`,
        '',
        'このサイトは v2 形式です。構造変更コマンド（link set 等）はこの段階では拒否されます（終了コード 6）。',
        '保護された編集には content collection create / content work create を使用してください（引数は psb --help を参照）。',
        '',
        '現在の変更を確認（初回コミットのみのサイトでも使用可能）：',
        `${git} -C "${root}" status --short --branch`,
        `${git} -C "${root}" diff HEAD`,
        '',
        '特定のコミット内容を確認（log でハッシュを確認。HEAD が最新）：',
        `${git} -C "${root}" log --oneline --decorate`,
        `${git} -C "${root}" show --stat HEAD`,
        `${git} -C "${root}" show HEAD`,
        '',
        '書き込みロック競合への対処：',
        '- 終了コード 3 または errorKind "locked" で失敗した場合、デスクトップまたは Studio が書き込み中です。',
        '  私にデスクトップウィンドウと Studio を閉じてもらってから同じコマンドを再試行してください。',
        '- --wait <秒>（0–300）を付けるとロックを奪わずに解除を待機できます。',
        '- .lock を手動削除したり、.git の再初期化や履歴書き換え、別ツールでのコミットは行わないでください。',
        '- 公式記録は上記の CLI からのみ作成し、同梱 Git は閲覧用途にのみ使用してください。',
        '',
        'この案内はこの PC 向けにローカル生成されたものです。',
      ].join('\n');
    },
  },
  createProject: {
    firstCommitRejected:
      '初回コミットに今回のサイト作成以外のファイルが含まれたため中断しました。対象フォルダーの内容は保持されています。空のフォルダーを選び直してください。',
    externalHistory:
      '対象フォルダーに既存の Git 履歴が見つかりました。何も削除せず作成を中止しました。空のフォルダーで再試行してください。',
    indexUnaligned:
      'サイトの初期設定が完了しませんでした。フォルダーは削除せず保持しています。別の空フォルダーでお試しください。',
    refUnknown:
      'サイトの初期設定結果を確認できませんでした。フォルダーは削除せず保持しています。別の空フォルダーでお試しください。',
    initEnvelopeMissing: (exitCode) =>
      `初期化コマンドが解析可能な結果を返しませんでした（終了コード ${String(exitCode)}）。サイトは作成されていません。`,
    alreadyProject: 'このフォルダーはすでにサイトです。「サイトを開く」を使用してください。',
    targetNotEmptyInit:
      '選択したフォルダーは空ではありません。新規作成には空のフォルダーを選ぶか、既存サイトなら「サイトを開く」をご利用ください。',
    targetInvalid:
      'このフォルダーは新規サイトとして使用できません（パス占有または旧形式プロジェクト）。変更は行っていません。',
    preconditionFailed: '選択したフォルダーは作成条件を満たしていません。変更は行っていません。',
    bundledGitUnavailable:
      '同梱の Git コンポーネントが利用できないか実行できません。アプリを再インストールしてください。',
    gitUnavailable:
      '初期化には Git が必要ですが、実行可能な Git が見つかりません。Git をインストールして再試行してください。',
    siteTemplateUnavailable:
      '選択したスターターのアセットが不足しているか検証に通りませんでした。「空のサイト」で再試行できます。',
    noApprovedStyleFamily:
      '承認済みのスタイルファミリーがありません。管理者にお問い合わせください。',
    permissionDenied:
      '選択したフォルダーへの書き込み権限がありません。書き込み可能なフォルダーを選び直してください。',
    diskFull: 'ディスク容量が不足しているため、サイトを作成できませんでした。',
    envUnsatisfied: '初期化環境の条件を満たしていないため、サイトを作成できませんでした。',
    locked: '対象フォルダーは別のウィンドウで使用中です。しばらくしてから再試行してください。',
    versionUnsupported:
      '対象フォルダーのプロジェクト形式バージョンが、現在のアプリでサポートされているバージョンより新しいため作成できません。',
    schemaFailed: '初期化後のプロジェクトスキーマ検証に失敗しました。サイトは作成されていません。',
    internalError: '初期化中に内部エラーが発生しました。サイトは作成されていません。',
    usageInvalid:
      'サイト作成のパラメータが無効です。サイト名・言語・フォルダ設定を確認して再試行してください。',
    initFailed: (errorKind) => `初期化に失敗しました（${errorKind}）。サイトは作成されていません。`,
    missingProjectJson: '読み取り可能な project.json がありません',
    projectJsonNotObject: 'project.json が JSON オブジェクトではありません',
    wrongSchemaVersion: (version) =>
      `project.json の schemaVersion=${String(version)} です（2 が必要）`,
    bundledGitMissingPath: (command) => `同梱 Git を利用できません：${command}`,
    cannotReadGitHistory: 'サイトの Git 履歴を読み取れません',
    gitHistoryCountInvalid: (count) =>
      `サイトの Git 履歴がちょうど 1 コミットではありません（${count}）`,
    missingGitHead: 'サイトの初期設定が完了しませんでした。フォルダーは保持しています。',
    gitHeadNotBranchRef: 'サイトの初期設定が完了しませんでした。フォルダーは保持しています。',
    gitRefMissing: (ref) => `Git 参照 ${ref} が存在しません（初回コミット未完了）`,
    isolationFailedDuringLaunch: (detail) =>
      `隔離初期化環境を起動できませんでした（${detail}）。対象フォルダーに内容が現れたため、ファイルを削除せずそのまま保持しました。`,
    targetNotEmptyPrecheck:
      '選択したフォルダーは空ではありません。変更は行っていません。空のフォルダーを選択してください。',
    targetNotDirectoryPrecheck: '選択したパスはフォルダーではありません。変更は行っていません。',
    kernelMissing:
      'このインストールに初期化カーネルが含まれていません。アプリを再インストールしてください。',
    isolationFailedSuffix: (baseMessage) =>
      `${baseMessage} アプリを再起動してから再試行してください。`,
    spawnFailed: (detail) => `初期化コマンドを起動できませんでした：${detail}`,
    timeoutUnconfirmed:
      '初期化がタイムアウトし、プロセスの終了を確認できませんでした。対象フォルダーとロックは保持されています。時間をおいて再試行するか手動でプロセスを終了してください。',
    timeoutKept: (seconds) =>
      `初期化がタイムアウトしました（${String(seconds)} 秒）。完了を確認できないため、対象フォルダーを削除せずそのまま保持しました。確認後に再試行してください。`,
    timeoutNotCreated: (seconds) =>
      `初期化がタイムアウトしました（${String(seconds)} 秒）。サイトは作成されていません。`,
    verifyFailed: (reason) => `初期化は成功と報告されましたが検証に失敗しました：${reason}。`,
    earlyExitUnconfirmed:
      '初期化が途中で失敗し、プロセスの終了を確認できませんでした。対象フォルダーとロックはそのまま保持されています。',
    initResultLine: (message) => `初期化結果：${message}`,
    cleanupForeignLock:
      '今回の実行に属すると証明できない .lock が見つかりました。何も削除せず保持しました。',
    cleanupLockError:
      '今回の初期化で残った .lock を解放できませんでした（読み取りまたは削除失敗）。現状を保持しました。',
    cleanupReadDirError: (detail) =>
      `対象フォルダーを読み取れませんでした（${detail}）。何も削除せず保持しました。`,
    cleanupKeptUnexpected:
      '今回の初期化で生成されたと証明できない内容がフォルダー内に見つかったため、何も削除せずすべて保持しました。',
    cleanupVerifiedSuggestOpen:
      '対象フォルダーにサイトが作成されています。「サイトを開く」で確認してください。',
    cleanupRemoveDirError: (detail) =>
      `空のルートフォルダーを削除できませんでした（${detail}）。現状を保持しました。`,
    auditKeptEmpty: '初回コミット保護ルールに従い、.lock と現状を保持しました。',
    auditKeptNonEmpty: '初回コミット保護ルールに従い、.lock とファイルを一切削除せず保持しました。',
    auditForeignLock: '別プロセスが保持する .lock が見つかったため、手動確認用に保持しました。',
    auditLockError: '今回の初期化で残った .lock を解放できなかったため、手動確認用に保持しました。',
    auditRemainingContent:
      '対象フォルダーにファイルが残っています。確認してから再試行してください（ファイルは削除していません）。',
  },
  restoreProject: {
    paxMissingDelimiter: 'バックアップファイルが破損しているか未対応の形式です。',
    paxOutOfBounds: 'バックアップファイルが破損しているか未対応の形式です。',
    paxInvalidSize: 'バックアップファイルが破損しているか未対応の形式です。',
    illegalPath: (rawPath) => `バックアップに不正なパスが含まれています：${rawPath}`,
    illegalDrivePath: (rawPath) => `バックアップに不正なドライブパスが含まれています：${rawPath}`,
    invalidFilePath: (rawPath) => `バックアップに無効なファイルパスが含まれています：${rawPath}`,
    outOfBoundsSegment: (rawPath) =>
      `バックアップに範囲外パスセグメントが含まれています：${rawPath}`,
    forbiddenDir: (joined) => `バックアップに禁止されたディレクトリが含まれています：${joined}`,
    nonWhitelistedFile: (joined) => `バックアップに復元許可外のファイルが含まれています：${joined}`,
    extractedTooLarge: 'バックアップの展開サイズが上限（2 GiB）を超えています',
    archiveIncomplete: 'バックアップデータが不完全か途中で終了しています',
    archiveFileTruncated: 'バックアップ内のファイル内容が途中で切れています',
    archivePaddingTruncated: 'バックアップのパディングブロックが途中で切れています',
    invalidTarChecksum: 'バックアップファイルが破損しているか未対応の形式です。',
    invalidEntrySize: 'バックアップファイルが破損しているか未対応の形式です。',
    paxMetadataTooLarge: 'バックアップファイルが破損しているか未対応の形式です。',
    globalPaxMetadataTooLarge: 'バックアップファイルが破損しているか未対応の形式です。',
    gnuLongNameTooLarge: 'バックアップファイルが破損しているか未対応の形式です。',
    forbiddenEntryType: () => 'バックアップに安全でないファイルが含まれるため拒否しました。',
    tooManyEntries: 'バックアップ内のエントリ数が上限を超えています',
    blockExistingProject:
      '選択したフォルダーにはすでに写真サイトが存在し、上書き復元できません。空のフォルダーを選び直してください。',
    blockNonEmpty:
      '選択したフォルダーに他のファイルがあります。復元には空のフォルダーまたは未作成のフォルダーが必要です。',
    blockNotDirectory:
      '選択したパスはフォルダーではありません。空のフォルダーで再試行してください。',
    blockInvalidTarget:
      '選択した対象フォルダーは使用できません。空のフォルダーで再試行してください。',
    missingProjectJson: 'バックアップ内に読み取り可能な project.json がありません',
    invalidProjectJson: 'バックアップ内の project.json 形式が無効です',
    unsupportedSchemaVersion: () => 'このバックアップは非対応の形式バージョンです。',
    missingContentDir: 'バックアップ内に content/ ディレクトリがありません',
    invalidArchiveExtension: '.tar.gz または .tgz 形式のサイトバックアップのみ復元できます。',
    archiveNotFound: '選択したバックアップファイルが見つかりません。選び直してください。',
    archiveEmpty: '選択したバックアップファイルは空のため復元できません。',
    archiveTooLarge: '選択したバックアップのサイズが上限（512 MB・1024 進法）を超えています。',
    gitUnavailable: (command) =>
      `Git ツールが見つかりません（${command}）。サイトのバージョン履歴を復元できません。`,
    fallbackSiteName: '復元されたサイト',
    invalidGitHistory:
      'バックアップ内の .git 履歴が破損しているか有効なコミットがないため、復元を取り消しました。',
    gitInitFailed: 'サイト履歴の初期化に失敗したため、復元を取り消しました。',
    gitAddFailed: '復元ファイルのステージングに失敗したため、復元を取り消しました。',
    gitCommitMessage: (siteName) => `restore: バックアップからサイトを復元（${siteName}）`,
    gitCommitFailed: '復元サイトの初回コミット記録に失敗したため、復元を取り消しました。',
    invalidTarGzHeader:
      '選択したファイルは有効な .tar.gz アーカイブではないため、復元を中止しました。',
    restoreFailed: (detail) => `バックアップからの復元に失敗しました：${detail}`,
  },
  services: {
    waitForSessionTimeout: (timeoutMs, sessionFile) =>
      `API の準備待機がタイムアウトしました（${String(timeoutMs)}ms）：${sessionFile}`,
    packagedKernelMissing: (kernelEntry) => `パッケージにカーネルがありません：${kernelEntry}`,
    apiMissingPid: 'API 子プロセスの起動に失敗しました（PID を取得できません）',
    apiExitedEarly: (exitCode, stderrTail) =>
      `API 子プロセスが早期終了しました（終了コード ${String(exitCode)}）\n${stderrTail}`,
    apiReadyTimeout: (timeoutMs, stderrTail) =>
      `API の準備待機がタイムアウトしました（${String(timeoutMs)}ms）\n${stderrTail}`,
    uiReadyTimeout: (uiPort) =>
      `スタジオ UI の準備待機がタイムアウトしました（ポート ${String(uiPort)}）`,
    supervisorNoReport: '監視プロセスからレポートが出力されませんでした',
    supervisorLastReport: (state) => `監視プロセスの最終状態：${state}`,
    supervisorStartTimeout: (seconds) =>
      `監視プロセスが ${String(seconds)} 秒以内にカーネル起動を報告しませんでした`,
    uiNotStarted: 'UI が起動しませんでした',
  },
  capture: {
    bodyMustBeObject: 'リクエスト本文は JSON オブジェクトである必要があります',
    missingTarget: 'target オブジェクトがありません',
    htmlRequired: 'target.html は空でない文字列である必要があります',
    baseUrlLoopbackOnly: 'target.baseUrl には 127.0.0.1 ループバック URL のみ指定できます',
    invalidCsp: 'target.csp は制御文字を含まない 2048 文字以内の文字列である必要があります',
    urlLoopbackOnly: 'target.url には 127.0.0.1 ループバック http(s) URL のみ指定できます',
    invalidTargetKind: 'target.kind は html または url である必要があります',
    viewportsRequired: 'viewports は空でない配列である必要があります',
    viewportsTooMany: (max) => `viewports は最大 ${String(max)} 件まで指定できます`,
    viewportMustBeObject: '各 viewport 項目はオブジェクトである必要があります',
    viewportSizeOutOfRange: (name) =>
      `viewport ${name} のサイズが許容範囲外です（100..3840 × 100..4096）`,
    bodyTooLarge: 'リクエスト本文が大きすぎます',
    invalidJsonBody: '無効な JSON リクエスト本文です',
    readRequestFailed: 'リクエストの読み込みに失敗しました',
    readRequestAborted: 'リクエストの読み込みが中断されました',
    trayIconEmpty: (iconPath) => `トレイアイコン画像が空です：${iconPath}`,
  },
};

const DESKTOP_MESSAGE_TABLES: Readonly<Record<DesktopLocale, DesktopMessages>> = {
  'zh-CN': ZH_CN_MESSAGES,
  'zh-TW': ZH_TW_MESSAGES,
  en: EN_MESSAGES,
  ja: JA_MESSAGES,
};

export function getDesktopMessages(
  locale: DesktopLocale = DEFAULT_DESKTOP_LOCALE,
): DesktopMessages {
  return DESKTOP_MESSAGE_TABLES[locale] ?? ZH_CN_MESSAGES;
}

export function formatStudioWindowTitle(locale: DesktopLocale, siteName?: string | null): string {
  const m = getDesktopMessages(locale);
  const trimmed = siteName?.trim() ?? '';
  if (trimmed.length === 0) {
    return m.window.studio;
  }
  return `${trimmed}${m.window.openSiteSuffix}`;
}

export function fallbackSiteNameFromRoot(root: string, locale: DesktopLocale): string {
  const name = basename(root);
  return name.length > 0 ? name : getDesktopMessages(locale).restoreProject.fallbackSiteName;
}
