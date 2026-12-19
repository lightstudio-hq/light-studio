/*
 * Electron preload（沙箱模式，ADR-0028 / D-147～D-149）。
 *
 * 为什么是纯 CJS 的 .cjs 而不是 .ts：探针实测 Electron 44 的沙箱 preload 不走
 * Node 的类型剥离（main.ts 能直接加载，preload.ts 直接语法错误），见 ADR-0028
 * 执行记录。构建时 sync-preload.mjs 把本文件拷进 dist，与编译产物同目录。
 *
 * 桥面是具名方法白名单（D-149：不提供通用 invoke 透传，每个通道可单独审阅）：
 * - getSession：同步取一次会话（sendSync，D-147——界面挂载前令牌已就位）；
 * - pickProject / openProject：选目录与切换项目（S3）；
 * - getRecentProjects / switchProject / newSiteFromApp：最近站点、直切与从工作台新建（阶段 3-1）；
 * - createProject / openSiteFromLauncher：首启启动页的新建/打开（W16 F1-03）；
 * - pickDirectory：导入页的照片来源目录（任意本机文件夹）；
 * - revealInFolder / getPathForFile / importPaths：拖拽导入与「在文件夹里显示」（S4）；
 * - checkUpdate / openUpdatePage：检查更新·手动提示（ADR-0060，不下载不执行）。
 */
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const session = ipcRenderer.sendSync('psb:session:sync');

contextBridge.exposeInMainWorld('psbDesktop', {
  platform: process.platform,
  getSession: () => session,
  getUiLanguage: () => ipcRenderer.sendSync('psb:ui-lang:sync'),
  setUiLanguage: (lang) => ipcRenderer.invoke('psb:ui-lang:set', lang),
  onUiLanguageChanged: (listener) => {
    if (typeof listener !== 'function') {
      return () => {};
    }
    const handler = (_event, lang) => {
      listener(lang);
    };
    ipcRenderer.on('psb:ui-lang:changed', handler);
    return () => {
      ipcRenderer.removeListener('psb:ui-lang:changed', handler);
    };
  },
  pickProject: () => ipcRenderer.invoke('psb:project:pick'),
  // 导入页的照片来源目录：任意本机文件夹，取消返回 null。
  pickDirectory: () => ipcRenderer.invoke('psb:directory:pick'),
  openProject: (root) => ipcRenderer.invoke('psb:project:open', root),
  // 阶段 3-1 顶栏与启动页最近站点管理：具名白名单通道。
  getRecentProjects: () => ipcRenderer.invoke('psb:project:recent'),
  removeRecentProject: (root) => ipcRenderer.invoke('psb:project:recent-remove', root),
  togglePinRecentProject: (root) => ipcRenderer.invoke('psb:project:recent-pin', root),
  openLogsFolder: () => ipcRenderer.invoke('psb:logs:open'),
  switchProject: (root) => ipcRenderer.invoke('psb:project:switch', root),
  newSiteFromApp: () => ipcRenderer.invoke('psb:site:new-from-app'),
  // 首启启动页（W16 F1-03 / 阶段 U2）：新建支持站点元数据、目录三态预检、可选首批照片与 .tar.gz 恢复。
  createProject: (payload) => ipcRenderer.invoke('psb:site:create', payload),
  openSiteFromLauncher: (dirPath) => ipcRenderer.invoke('psb:site:open', dirPath),
  pickNewSiteDirectory: () => ipcRenderer.invoke('psb:site:pick-new-dir'),
  inspectNewSiteDirectory: (dirPath) => ipcRenderer.invoke('psb:site:inspect-dir', dirPath),
  pickSeedFiles: () => ipcRenderer.invoke('psb:site:pick-seed-files'),
  pickSeedDirectory: () => ipcRenderer.invoke('psb:site:pick-seed-dir'),
  pickBackupArchive: () => ipcRenderer.invoke('psb:site:pick-backup'),
  restoreProject: (payload) => ipcRenderer.invoke('psb:site:restore', payload),
  // 「在文件夹里显示」：路径由主进程校验在项目根内才放行。
  revealInFolder: (target) => ipcRenderer.invoke('psb:reveal', target),
  // 拖拽：File → 绝对路径（Electron 32+ 官方路径，沙箱可用）；路径 → 来源目录。
  getPathForFile: (file) => webUtils.getPathForFile(file),
  importPaths: (paths) => ipcRenderer.invoke('psb:import:paths', paths),
  // 构建完成：主进程只在窗口不可见时发系统通知，返回是否发出。
  notifyBuildDone: () => ipcRenderer.invoke('psb:notify:build-done'),
  // 同步桌面标题栏原生窗口控制钮配色（dark / light）。
  setWindowTheme: (theme) => ipcRenderer.invoke('psb:window:theme', theme),
  // 检查更新·手动提示（ADR-0060）：只读清单 + 比版本，失败收敛为形态枚举；
  // 开下载页是独立通道，协议由主进程校验。
  checkUpdate: (url) => ipcRenderer.invoke('psb:update:check', url),
  openUpdatePage: (url) => ipcRenderer.invoke('psb:update:open-page', url),
  // AI 协作说明（ADR-0089）：本机生成的纯文本（含站点绝对目录与正式命令）。
  getAiInstructions: () => ipcRenderer.invoke('psb:ai:instructions'),
  // 第 2 期多平台同步保险箱与主进程安全中继（ADR-0106）：不向渲染进程回传明文密钥。
  deployVaultStatus: () => ipcRenderer.invoke('psb:deploy-vault:status'),
  deployVaultSave: (payload) => ipcRenderer.invoke('psb:deploy-vault:save', payload),
  deployVaultDelete: (profileKey) => ipcRenderer.invoke('psb:deploy-vault:delete', profileKey),
  deployRunWithSecret: (payload) => ipcRenderer.invoke('psb:deploy:run', payload),
});
