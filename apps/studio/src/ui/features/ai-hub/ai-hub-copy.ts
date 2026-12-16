/**
 * `#/ai`「AI 建站助手」专用四语词典（zh-CN / zh-TW / en / ja）（ADR-0103 / D-304）。
 *
 * 严格隔离在 `features/ai-hub/` 内，不触碰并行线独占的 `i18n/messages/*.ts`。
 * 所有用户可见文案一律使用摄影师日常语言，零工程行话。
 */

import type { Locale } from '../../i18n/locale-store.js';
import type { McpClientId } from '../../data/types.js';

export type AiHubClientTabId = McpClientId | 'generic';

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

export interface AiHubWishCard {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly prompt: string;
}

export interface AiHubCopy {
  readonly navLabel: string;
  readonly pageTitle: string;
  readonly pageSubtitle: string;
  readonly siteStatsTemplate: string;
  readonly stepsTitle: string;
  readonly steps: readonly {
    readonly num: string;
    readonly title: string;
    readonly desc: string;
  }[];
  readonly connectTitle: string;
  readonly connectSubtitle: string;
  readonly serverModeNoticeTitle: string;
  readonly serverModeNoticeBody: string;
  readonly loadingPresets: string;
  readonly loadPresetsFailed: string;
  readonly retryBtn: string;
  readonly configPathLabel: string;
  readonly configStatusFound: string;
  readonly configStatusNew: string;
  readonly configStatusServer: string;
  readonly copyConfigBtn: string;
  readonly copiedBtn: string;
  readonly copyFailedHint: string;
  readonly autoApplyBtn: string;
  readonly autoApplyingBtn: string;
  readonly genericHint: string;
  readonly applySuccessCreated: string;
  readonly applySuccessUpdated: string;
  readonly applyRestartTip: string;
  readonly applyBackupLabel: string;
  readonly applyInvalidFileError: string;
  readonly applyDesktopOnlyError: string;
  readonly applyGenericError: string;
  readonly clientLabels: Readonly<Record<AiHubClientTabId, string>>;
  readonly clientNotes: Readonly<Record<AiHubClientTabId, string>>;
  readonly wishesTitle: string;
  readonly wishesSubtitle: string;
  readonly copyWishBtn: string;
  readonly buildWishes: (site: AiHubSiteContext) => readonly AiHubWishCard[];
}

const ZH_CN: AiHubCopy = {
  navLabel: 'AI 建站助手',
  pageTitle: 'AI 建站助手',
  pageSubtitle:
    '把你电脑上装好的 AI 软件连到当前摄影站点，发一句话就能帮你理照片、搭首页、配风格。',
  siteStatsTemplate: '当前站点：{siteName} · {assets} 张照片 · {works} 件作品 · {pages} 个页面',
  stepsTitle: '三步开始使用',
  steps: [
    { num: '1', title: '选你常用的 AI 软件', desc: '点选下面你电脑上已经安装好的助手软件。' },
    {
      num: '2',
      title: '一键写入或复制连接配置',
      desc: '点一次自动写入设置（会先备份原文件），或复制代码贴进设置页。',
    },
    {
      num: '3',
      title: '挑一张心愿卡发给 AI',
      desc: '重启一下 AI 软件，复制下面任意卡片里的指令发送给它。',
    },
  ],
  connectTitle: '连接你的电脑 AI 软件',
  connectSubtitle: '无需申请密钥、无需联网上传原图，全部在你本地电脑安全读写。',
  serverModeNoticeTitle: '网页管理模式提示',
  serverModeNoticeBody:
    '当前工作台运行在远程服务器上，为了保护安全不会读写服务器本地软件配置。请在自己电脑上使用本地站点副本，或复制下方配置片段并把路径换成你电脑上的站点文件夹地址。',
  loadingPresets: '正在准备连接配置…',
  loadPresetsFailed: '暂时没读取到连接配置。',
  retryBtn: '重试',
  configPathLabel: '配置文件位置',
  configStatusFound: '已检测到原配置（写入前会自动保留一份备份）',
  configStatusNew: '尚未创建（将为你新建并保留目录结构）',
  configStatusServer: '远程网页模式仅提供手动复制片段',
  copyConfigBtn: '复制配置',
  copiedBtn: '已复制',
  copyFailedHint: '未能自动写入剪贴板，请直接选中上方文本框内容复制。',
  autoApplyBtn: '一键自动配置到此 AI 工具（自动先备份原配置）',
  autoApplyingBtn: '正在安全写入…',
  genericHint: '如果你的 AI 软件支持标准扩展工具配置，可把这段 JSON 粘进它的设置里。',
  applySuccessCreated: '已新建配置文件并接入当前摄影站点。',
  applySuccessUpdated: '已安全合并写入配置文件，原有的其他工具设置全部保留。',
  applyRestartTip: '请完全退出并重新打开该 AI 软件，新接入的站点助手即可生效。',
  applyBackupLabel: '已提前备份原配置到：',
  applyInvalidFileError:
    '目标配置文件格式有损坏，为防丢失已中止写入，原文件一字未动。请先修正或手动粘贴下方配置。',
  applyDesktopOnlyError: '网页服务器模式下不可自动改写宿主软件配置，请使用左侧复制按钮手动配置。',
  applyGenericError: '写入配置文件失败，请检查文件权限或改用手动复制配置。',
  clientLabels: {
    'claude-desktop': 'Claude Desktop',
    cursor: 'Cursor',
    windsurf: 'Windsurf',
    codex: 'Codex CLI',
    generic: '通用 JSON',
  },
  clientNotes: {
    'claude-desktop': '写入桌面版 Claude 的本机配置，保留你已有的其他扩展。',
    cursor: '写入 Cursor 全局工具配置，可在任意对话里直接召唤本站点。',
    windsurf: '写入 Windsurf 的本机配置，重启编辑器即可识别当前站点。',
    codex: '自动合并写入 Codex 的 TOML 配置文件，保留你原有的其他设置。',
    generic: '适用于其他支持本机连接配置的 AI 桌面软件。',
  },
  wishesTitle: '摄影师常用心愿卡（点一下即复制）',
  wishesSubtitle: '已自动填入你当前站点的名称、目录与数量，直接粘贴到 AI 对话框即可运行。',
  copyWishBtn: '复制指令',
  buildWishes: (site) => [
    {
      id: 'organize-photos',
      title: '1. 帮我清理未归档照片并分好合集',
      summary: '让 AI 扫描站内还没做成作品的照片，按拍摄题材与画幅给出分组与封面建议。',
      prompt: `请连接我本地的摄影站点「${site.siteName}」（目录：${site.projectRoot}）。\n先只读查看站点概览和所有照片素材（目前共 ${site.assetCount} 张照片、${site.workCount} 件作品、${site.collectionCount} 个合集），找出还没归档做成作品的照片。\n请按拍摄时间和画幅给出合理的单图/组照拆分方案、建议合集名字和封面图，先让我确认后再帮我创建并做一次全站检查。`,
    },
    {
      id: 'curate-home',
      title: '2. 给我挑几套高定风格首页板块并搭好',
      summary: '从 597 套官方精装板块里按首页场景筛选开场大图、专题导览与精选作品网格。',
      prompt: `请查看我站点「${site.siteName}」（当前风格：${site.styleFamilyId ?? '默认'}，${site.pageCount} 个页面）的页面列表与首页编号。\n请从官方板块库里按 homepage 场景帮我挑选一套开场主视觉、专题入口和精选作品网格，列出几个好看的搭配方案给我选；我选定后请用安全方式更新首页并帮我生成本地预览。`,
    },
    {
      id: 'bilingual-copy',
      title: '3. 帮我给作品补齐双语简介并查漏补缺',
      summary: '批量检查哪些作品缺标题或英文说明、有没有误标，整理清单后再统一完善。',
      prompt: `请帮我检查摄影站点「${site.siteName}」（站点语言：${site.locales.join(' / ')}）里的全部作品和页面。\n1）列出缺少英文或中文简介的作品、标题过长的条目、以及只有 1 张照片的组照；\n2）结合记录里的相机参数和已填写文字帮我草拟自然克制的双语简介（不要编造没有记录的拍摄地点和参数）；\n我确认文案后，再执行一次全站检查确认没有阻塞错误。`,
    },
    {
      id: 'new-series',
      title: '4. 把最近一组照片做成专题画廊与组照',
      summary: '挑选同一主题照片组成连贯组照，建新合集并关联到画廊页面里展示。',
      prompt: `请帮我看看「${site.siteName}」（目录：${site.projectRoot}）里现有的照片和合集，挑出适合单独讲故事的一组照片做成「组照作品」，并为它建一个清晰的合集。\n请先告诉我推荐的组照顺序、封面照片和合集名称，得到我确认后再写入站点并运行一次检查。`,
    },
    {
      id: 'switch-theme',
      title: '5. 换成暗房或瑞士杂志感视觉主题',
      summary: '一键调整全站配色盘、字体搭配、圆角、按钮套件与字号比例，再看预览效果。',
      prompt: `请读取站点「${site.siteName}」目前的主题设置和可用外观选项（配色盘、字体搭配、圆角、按钮套件、字号比例）。\n我想让网站更有暗房胶片感或瑞士设计画册感，请给我推荐 2 套完整搭配方案并说明各自气质；等我挑好后，帮我切换全站主题并重新生成预览供我查看。`,
    },
    {
      id: 'pre-publish',
      title: '6. 发布前帮我做一次彻底自检并准备导出',
      summary: '按正式发布标准全站体检，用大白话逐条解释问题，确认无误后再构建或打包。',
      prompt: `请对摄影站点「${site.siteName}」（目录：${site.projectRoot}）执行一次最严格的发布前自检。\n如果有卡住不能发布的问题或提醒项，请用我能听懂的大白话列出「哪一页/哪张图出了什么问题、该怎么改」；如果全部通过，请告诉我当前预览状态并问我是否立刻正式构建导出压缩包。`,
    },
    {
      id: 'deploy-first-launch',
      title: '7. 把网站发到免费托管或云存储并记入档案单',
      summary: '先跑上线前体检并看平台，待我登录确认后上传，等待公网生效再做无缓存巡检。',
      prompt: `请帮我把摄影站点「${site.siteName}」（目录：${site.projectRoot}）正式发布上网：\n1）先调 psb_get_deployments 查看历史记录，并跑 psb_deploy_check 做上线前本地包体检（核对文件数是否超 1,000 个和子路径是否对齐）；\n2）根据我的目标平台（Cloudflare Pages / GitHub Pages / 阿里云 OSS）给出操作步骤，涉及浏览器登录授权、选项目名/域名或覆盖线上版前先停下来让我确认；\n3）上传后等平台公网生效，再跑一次带正式网址的 psb_deploy_check 无缓存巡检，全部正常后用 psb_record_deployment 记进本地无密钥上线档案单。`,
    },
    {
      id: 'deploy-incremental-update',
      title: '8. 改图后原地覆盖更新线上网站',
      summary: '先读上线档案单认准上次网址与平台，清干净废弃旧图后再同步更新并复验。',
      prompt: `请帮我把摄影站点「${site.siteName}」（目录：${site.projectRoot}）的最新改动覆盖更新到之前上线的地址：\n1）先用 psb_get_deployments 读出上次发在哪个平台、项目名/存储桶和正式网址；\n2）正式构建并用 psb_deploy_check 校验本地包；\n3）更新前让我确认本次新增/移除的文件范围，注意清理废弃旧图以免残留；传完待公网刷新后，再用原正式网址跑一次 psb_deploy_check 并更新档案单记录。`,
    },
    {
      id: 'deploy-troubleshoot',
      title: '9. 网站上线后打不开或图片异常排障',
      summary: '贴入已上线网址做无缓存公网体检，用大白话指出是不是漏了子目录开关或域名绑定。',
      prompt: `我的摄影站点「${site.siteName}」（目录：${site.projectRoot}）上线后遇到打不开、变下载或图片裂图问题。\n请先询问我已上线的完整网址，然后调用 psb_deploy_check（填入该网址和对应平台）做无缓存巡检，并用大白话告诉我哪一步配置出了问题（如是否上传错目录层级、未开子目录默认页、未绑自定义域名导致下载附件，或子路径不一致）以及具体怎么改。`,
    },
  ],
};

const ZH_TW: AiHubCopy = {
  navLabel: 'AI 建站助手',
  pageTitle: 'AI 建站助手',
  pageSubtitle:
    '把你電腦上裝好的 AI 軟體連到目前攝影站點，發一句話就能幫你理照片、搭首頁、配風格。',
  siteStatsTemplate: '目前站點：{siteName} · {assets} 張照片 · {works} 件作品 · {pages} 個頁面',
  stepsTitle: '三步開始使用',
  steps: [
    { num: '1', title: '選你常用的 AI 軟體', desc: '點選下方你電腦上已經安裝好的助手軟體。' },
    {
      num: '2',
      title: '一鍵寫入或複製連線設定',
      desc: '點一次自動寫入設定（會先備份原檔），或複製設定碼貼進設定頁。',
    },
    {
      num: '3',
      title: '挑一張心願卡發給 AI',
      desc: '重新啟動一下 AI 軟體，複製下方任意卡片裡的指令傳送給它。',
    },
  ],
  connectTitle: '連線你的電腦 AI 軟體',
  connectSubtitle: '無需申請金鑰、無需連網上傳原圖，全部在你本機電腦安全讀寫。',
  serverModeNoticeTitle: '網頁管理模式提示',
  serverModeNoticeBody:
    '目前工作台執行在遠端伺服器上，為了保護安全不會讀寫伺服器本機軟體設定。請在自己電腦上使用本機站點副本，或複製下方設定片段並把路徑換成你電腦上的站點資料夾位置。',
  loadingPresets: '正在準備連線設定…',
  loadPresetsFailed: '暫時無法讀取連線設定。',
  retryBtn: '重試',
  configPathLabel: '設定檔位置',
  configStatusFound: '已偵測到原設定（寫入前會自動保留一份備份）',
  configStatusNew: '尚未建立（將為你新建並保留目錄結構）',
  configStatusServer: '遠端網頁模式僅提供手動複製片段',
  copyConfigBtn: '複製設定',
  copiedBtn: '已複製',
  copyFailedHint: '未能自動寫入剪貼簿，請直接選取上方文字框內容複製。',
  autoApplyBtn: '一鍵自動設定到此 AI 工具（自動先備份原設定）',
  autoApplyingBtn: '正在安全寫入…',
  genericHint: '如果你的 AI 軟體支援標準擴充工具設定，可把這段 JSON 貼進它的設定中。',
  applySuccessCreated: '已新建設定檔並接入目前攝影站點。',
  applySuccessUpdated: '已安全合併寫入設定檔，原有的其他工具設定全部保留。',
  applyRestartTip: '請完全關閉並重新開啟該 AI 軟體，新接入的站點助手即可生效。',
  applyBackupLabel: '已提前備份原設定至：',
  applyInvalidFileError:
    '目標設定檔格式損壞，為防遺失已中止寫入，原檔一字未動。請先修正或手動貼上下方設定。',
  applyDesktopOnlyError: '網頁伺服器模式下不可自動改寫宿主軟體設定，請使用左側複製按鈕手動設定。',
  applyGenericError: '寫入設定檔失敗，請檢查檔案權限或改用手動複製設定。',
  clientLabels: {
    'claude-desktop': 'Claude Desktop',
    cursor: 'Cursor',
    windsurf: 'Windsurf',
    codex: 'Codex CLI',
    generic: '通用 JSON',
  },
  clientNotes: {
    'claude-desktop': '寫入桌面版 Claude 的本機設定，保留你既有的其他擴充。',
    cursor: '寫入 Cursor 全域工具設定，可在任意對話中直接呼叫本站點。',
    windsurf: '寫入 Windsurf 的本機設定，重新啟動編輯器即可辨識目前站點。',
    codex: '自動合併寫入 Codex 的 TOML 設定檔，保留你原有的其他設定。',
    generic: '適用於其他支援本機連線設定的 AI 桌面軟體。',
  },
  wishesTitle: '攝影師常用心願卡（點一下即複製）',
  wishesSubtitle: '已自動填入你目前站點的名稱、目錄與數量，直接貼到 AI 對話框即可執行。',
  copyWishBtn: '複製指令',
  buildWishes: (site) => [
    {
      id: 'organize-photos',
      title: '1. 幫我整理未歸檔照片並分好合集',
      summary: '讓 AI 掃描站內還沒做成作品的照片，依拍攝題材與畫幅給出分組與封面建議。',
      prompt: `請連線我本機的攝影站點「${site.siteName}」（目錄：${site.projectRoot}）。\n先唯讀查看站點概覽與所有照片素材（目前共 ${site.assetCount} 張照片、${site.workCount} 件作品、${site.collectionCount} 個合集），找出還沒歸檔做成作品的照片。\n請依拍攝時間與畫幅給出合理的單圖/組照拆分方案、建議合集名稱與封面圖，先讓我確認後再幫我建立並做一次全站檢查。`,
    },
    {
      id: 'curate-home',
      title: '2. 幫我挑幾套高定風格首頁板塊並搭好',
      summary: '從 597 套官方精裝板塊中依首頁情境篩選開場大圖、專題導覽與精選作品網格。',
      prompt: `請查看我站點「${site.siteName}」（目前風格：${site.styleFamilyId ?? '預設'}，${site.pageCount} 個頁面）的頁面清單與首頁編號。\n請從官方板塊庫依 homepage 情境幫我挑選一套開場主視覺、專題入口與精選作品網格，列出幾個好看的搭配方案給我選；我選定後請以安全方式更新首頁並幫我產生本機預覽。`,
    },
    {
      id: 'bilingual-copy',
      title: '3. 幫我補齊作品雙語簡介並查漏補缺',
      summary: '批次檢查哪些作品缺標題或英文說明、有沒有誤標，整理清單後再統一完善。',
      prompt: `請幫我檢查攝影站點「${site.siteName}」（站點語言：${site.locales.join(' / ')}）裡的全部作品與頁面。\n1）列出缺少英文或中文簡介的作品、標題過長的條目，以及只有 1 張照片的組照；\n2）結合紀錄裡的相機參數與已填文字幫我草擬自然克制的雙語簡介（切勿編造未記錄的拍攝地點與參數）；\n我確認文案後，再執行一次全站檢查確認沒有阻塞錯誤。`,
    },
    {
      id: 'new-series',
      title: '4. 把最近一組照片做成專題畫廊與組照',
      summary: '挑選同一主題照片組成連貫組照，建新合集並關聯到畫廊頁面中展示。',
      prompt: `請幫我看看「${site.siteName}」（目錄：${site.projectRoot}）裡現有的照片與合集，挑出適合單獨說故事的一組照片做成「組照作品」，並為它建一個清楚的合集。\n請先告訴我推薦的組照順序、封面照片與合集名稱，獲得我確認後再寫入站點並執行一次檢查。`,
    },
    {
      id: 'switch-theme',
      title: '5. 換成暗房或瑞士雜誌感視覺主題',
      summary: '一鍵調整全站配色盤、字體搭配、圓角、按鈕套件與字號比例，再看預覽效果。',
      prompt: `請讀取站點「${site.siteName}」目前的主題設定與可用外觀選項（配色盤、字體搭配、圓角、按鈕套件、字號比例）。\n我想讓網站更有暗房膠片感或瑞士設計畫冊感，請給我推薦 2 套完整搭配方案並說明各自氣質；等我挑好後，幫我切換全站主題並重新產生預覽供我檢視。`,
    },
    {
      id: 'pre-publish',
      title: '6. 發布前幫我做一次徹底自檢並準備匯出',
      summary: '依正式發布標準全站健檢，用白話逐條解釋問題，確認無誤後再建置或打包。',
      prompt: `請對攝影站點「${site.siteName}」（目錄：${site.projectRoot}）執行一次最嚴格的發布前自檢。\n如果有卡住不能發布的問題或提醒項，請用我能聽懂的白話列出「哪一頁/哪張圖出了什麼問題、該怎麼改」；如果全部通過，請告訴我目前預覽狀態並問我是否立刻正式建置匯出壓縮檔。`,
    },
    {
      id: 'deploy-first-launch',
      title: '7. 把網站發到免費託管或雲儲存並記入檔案單',
      summary: '先跑上線前體檢並看平台，待我登入確認後上傳，等公網生效再做無快取巡檢。',
      prompt: `請幫我把攝影站點「${site.siteName}」（目錄：${site.projectRoot}）正式發布上網：\n1）先呼叫 psb_get_deployments 查看歷史紀錄，並跑 psb_deploy_check 做上線前本地包體檢（核對檔案數是否超過 1,000 個與子路徑是否對齊）；\n2）依目標平台（Cloudflare Pages / GitHub Pages / 阿里雲 OSS）說明步驟，涉及瀏覽器登入授權、選專案名/網域或覆蓋線上版前先停下來讓我確認；\n3）上傳後待公網生效，再用正式網址跑一次 psb_deploy_check 無快取巡檢，全部正常後用 psb_record_deployment 記入無金鑰上線檔案單。`,
    },
    {
      id: 'deploy-incremental-update',
      title: '8. 改圖後原地覆蓋更新線上網站',
      summary: '先讀上線檔案單認準上次網址與平台，清乾淨廢棄舊圖後再同步並複驗。',
      prompt: `請幫我把攝影站點「${site.siteName}」（目錄：${site.projectRoot}）的最新改動覆蓋更新到先前上線的地址：\n1）先用 psb_get_deployments 讀出上次發在哪個平台、專案名/儲存桶與正式網址；\n2）正式建置並用 psb_deploy_check 校驗本地包；\n3）更新前讓我確認本次新增/移除的檔案範圍，注意清除廢棄舊圖避免殘留；傳完待公網刷新後，再用原正式網址跑一次 psb_deploy_check 並更新檔案單。`,
    },
    {
      id: 'deploy-troubleshoot',
      title: '9. 網站上線後打不開或圖片異常排障',
      summary: '貼入已上線網址做無快取公網體檢，用白話指出是否漏了子目錄開關或網域綁定。',
      prompt: `我的攝影站點「${site.siteName}」（目錄：${site.projectRoot}）上線後遇到打不開、變下載或圖片破圖問題。\n請先詢問我已上線的完整網址，然後呼叫 psb_deploy_check（填入該網址與對應平台）做無快取巡檢，並用白話告訴我哪一步設定出了問題（如是否傳錯目錄層級、未開子目錄預設頁、未綁自訂網域導致下載附件，或子路徑不一致）以及具體怎麼改。`,
    },
  ],
};

const EN: AiHubCopy = {
  navLabel: 'AI Assistant',
  pageTitle: 'AI Site Assistant',
  pageSubtitle:
    'Connect the AI desktop app you already use to this photography site so it can organize photos, arrange pages, and tune your theme in plain conversation.',
  siteStatsTemplate: 'Active site: {siteName} · {assets} photos · {works} works · {pages} pages',
  stepsTitle: 'Three simple steps',
  steps: [
    {
      num: '1',
      title: 'Pick your AI app',
      desc: 'Choose the AI assistant installed on your computer.',
    },
    {
      num: '2',
      title: 'Apply or copy setup',
      desc: 'Click automatic setup (backs up your existing file first), or copy the snippet.',
    },
    {
      num: '3',
      title: 'Send a prompt card',
      desc: 'Restart your AI app, then copy any prompt card below and send it.',
    },
  ],
  connectTitle: 'Connect your desktop AI app',
  connectSubtitle:
    'No API keys, no cloud uploads — everything runs locally against your site folder.',
  serverModeNoticeTitle: 'Web server mode notice',
  serverModeNoticeBody:
    'This workbench is running in remote server mode, so automatic editing of host app settings is disabled for safety. Use a local copy on your computer or replace the placeholder path in the snippet below.',
  loadingPresets: 'Preparing connection presets…',
  loadPresetsFailed: 'Could not load connection presets.',
  retryBtn: 'Retry',
  configPathLabel: 'Config file location',
  configStatusFound: 'Existing config detected (a backup will be saved first)',
  configStatusNew: 'Not created yet (will be created safely)',
  configStatusServer: 'Manual copy only in remote server mode',
  copyConfigBtn: 'Copy config',
  copiedBtn: 'Copied',
  copyFailedHint: 'Could not copy automatically — please select the text above and copy it.',
  autoApplyBtn: 'One-click setup for this AI app (auto-backup first)',
  autoApplyingBtn: 'Saving safely…',
  genericHint: 'Use this snippet if your AI app accepts standard local assistant tool settings.',
  applySuccessCreated: 'Created config file and connected this photography site.',
  applySuccessUpdated: 'Safely updated config file while keeping all your existing entries.',
  applyRestartTip: 'Fully quit and reopen the AI app for the new connection to appear.',
  applyBackupLabel: 'Backup saved to:',
  applyInvalidFileError:
    'The existing config file appears malformed, so nothing was overwritten. Please fix it or copy the snippet manually.',
  applyDesktopOnlyError:
    'Automatic setup is disabled in remote server mode. Please copy the snippet manually.',
  applyGenericError: 'Failed to update config file. Check file permissions or copy manually.',
  clientLabels: {
    'claude-desktop': 'Claude Desktop',
    cursor: 'Cursor',
    windsurf: 'Windsurf',
    codex: 'Codex CLI',
    generic: 'Generic JSON',
  },
  clientNotes: {
    'claude-desktop':
      'Updates Claude Desktop config on this machine while preserving existing tools.',
    cursor: 'Updates Cursor global MCP config so any chat can work on this site.',
    windsurf: 'Updates Windsurf config; restart the editor to detect the site.',
    codex: 'Safely merges into Codex config.toml while keeping your existing settings.',
    generic: 'For any other desktop AI client supporting local MCP connections.',
  },
  wishesTitle: 'Photographer Prompt Cards (Click to Copy)',
  wishesSubtitle: 'Pre-filled with your current site name, folder path, and counts.',
  copyWishBtn: 'Copy prompt',
  buildWishes: (site) => [
    {
      id: 'organize-photos',
      title: '1. Sort unarchived photos into collections',
      summary: 'Scan unassigned photos and suggest single works, series groupings, and covers.',
      prompt: `Please connect to my local photography site "${site.siteName}" (folder: ${site.projectRoot}).\nFirst inspect the site overview and photo assets (${site.assetCount} photos, ${site.workCount} works, ${site.collectionCount} collections) in read-only mode to find unassigned photos.\nPropose single vs. series groupings, collection names, and cover picks by subject and aspect ratio. Wait for my confirmation before creating anything, then run a site check.`,
    },
    {
      id: 'curate-home',
      title: '2. Curate editorial blocks for my homepage',
      summary:
        'Pick a hero opening, topic navigation, and featured work grid from 597 official blocks.',
      prompt: `Inspect pages and collections on "${site.siteName}" (style: ${site.styleFamilyId ?? 'default'}, ${site.pageCount} pages) to locate the homepage.\nSearch the official block catalog for homepage hero, category guide, and featured work grid blocks, and propose 2 layout options. Once I choose one, update the homepage safely and build a local preview.`,
    },
    {
      id: 'bilingual-copy',
      title: '3. Audit bilingual captions and missing details',
      summary: 'Find works missing translations, overly long titles, or single-photo series.',
      prompt: `Please review all works and pages on "${site.siteName}" (locales: ${site.locales.join(' / ')}).\n1) List works missing translations, titles that exceed limits, and any series with only 1 photo;\n2) Draft restrained bilingual descriptions based only on recorded notes and EXIF (never invent unrecorded locations).\nAfter I approve the copy, run a full check.`,
    },
    {
      id: 'new-series',
      title: '4. Turn recent shots into a series & gallery',
      summary: 'Group related frames into a cohesive series and assign them to a collection.',
      prompt: `Check the photos and collections in "${site.siteName}" (folder: ${site.projectRoot}) and recommend a cohesive group of photos to turn into a new series work inside a dedicated collection.\nShare the suggested frame order, cover photo, and collection name first, then save after I confirm.`,
    },
    {
      id: 'switch-theme',
      title: '5. Switch to a darkroom or Swiss editorial theme',
      summary:
        'Update site palette, font pairing, corner radius, button kit, and typography scale.',
      prompt: `Read the available theme options and current settings of "${site.siteName}".\nSuggest 2 curated combinations of palette, font pairing, corner radius, button kit, and scale preset for a darkroom or Swiss monograph look. Once I pick one, apply it and rebuild the preview.`,
    },
    {
      id: 'pre-publish',
      title: '6. Run pre-publish check & prepare export',
      summary:
        'Check everything with strict publish rules and explain any blockers in plain language.',
      prompt: `Run a strict pre-publish check on "${site.siteName}" (folder: ${site.projectRoot}).\nIf any blocking issues or warnings appear, explain in plain words which page or photo needs attention and how to fix it. If everything passes, summarize the status and ask before running publish or zip export.`,
    },
    {
      id: 'deploy-first-launch',
      title: '7. Launch online to static hosting & log ledger',
      summary:
        'Inspect package limits first, pause for your login/domain approval, then verify the live URL.',
      prompt: `Help me deploy my photography site "${site.siteName}" (folder: ${site.projectRoot}) online:\n1) Call psb_get_deployments first, then run psb_deploy_check to verify file count (especially the 1,000-file web drag-and-drop limit) and basePath;\n2) Guide me through deploying to my chosen platform (Cloudflare Pages / GitHub Pages / Alibaba Cloud OSS), stopping for my explicit confirmation before browser login, project/domain choices, or overwriting live production;\n3) Once live, verify the final production URL uncached via psb_deploy_check and save a secret-free record using psb_record_deployment.`,
    },
    {
      id: 'deploy-incremental-update',
      title: '8. Update an existing live site cleanly',
      summary:
        'Read the local ledger for your last target URL, sync changes cleanly, and re-verify online.',
      prompt: `Update the already-deployed live site for "${site.siteName}" (folder: ${site.projectRoot}):\n1) Read psb_get_deployments to locate my previous platform, project/bucket, basePath, and live URL;\n2) Rebuild and run psb_deploy_check before uploading;\n3) Confirm the added/removed files with me so stale assets do not linger, wait for live propagation, then re-verify the same URL with psb_deploy_check and record the update via psb_record_deployment.`,
    },
    {
      id: 'deploy-troubleshoot',
      title: '9. Diagnose a broken live URL or image issue',
      summary:
        'Probe your live site uncached to spot wrong folder depth, download headers, or cache rules.',
      prompt: `My deployed site for "${site.siteName}" (folder: ${site.projectRoot}) has an issue opening pages or loading images.\nPlease ask for my live URL, run psb_deploy_check against that URL and platform, and explain in plain language what failed (for example: wrong upload folder level, missing subdirectory default page, attachment download header on a default bucket domain, or mismatched basePath) and how to fix it.`,
    },
  ],
};

const JA: AiHubCopy = {
  navLabel: 'AI サイトアシスタント',
  pageTitle: 'AI サイトアシスタント',
  pageSubtitle:
    'お使いの PC にある AI アプリを現在の写真サイトに接続し、写真の整理・トップページ構成・テーマ調整を自然な会話で任せられます。',
  siteStatsTemplate:
    '対象サイト：{siteName} · 写真 {assets} 枚 · 作品 {works} 点 · ページ {pages} 件',
  stepsTitle: '3 ステップで開始',
  steps: [
    {
      num: '1',
      title: '使う AI アプリを選ぶ',
      desc: 'PC にインストール済みのアシスタントを選択します。',
    },
    {
      num: '2',
      title: '自動設定または設定をコピー',
      desc: '自動設定ボタン（元ファイルを先にバックアップ）か、コピーで設定に貼り付けます。',
    },
    {
      num: '3',
      title: 'ウィッシュカードを送る',
      desc: 'AI アプリを再起動し、下のカードから指示をコピーして送信します。',
    },
  ],
  connectTitle: 'PC の AI アプリを接続',
  connectSubtitle: 'API キー不要・クラウド送信なし。すべてローカル環境で安全に動作します。',
  serverModeNoticeTitle: 'Web サーバーモードの案内',
  serverModeNoticeBody:
    '現在はリモートサーバーモードで動作しているため、安全のためホスト側設定の自動書き換えは無効です。ローカル版をお使いいただくか、下のスニペット内のパスをご自身の環境に合わせてご利用ください。',
  loadingPresets: '接続設定を準備しています…',
  loadPresetsFailed: '接続設定を取得できませんでした。',
  retryBtn: '再試行',
  configPathLabel: '設定ファイルの場所',
  configStatusFound: '既存の設定を検出（書き込み前に自動バックアップします）',
  configStatusNew: '未作成（フォルダごと安全に新規作成します）',
  configStatusServer: 'リモートモードでは手動コピーのみ利用可能',
  copyConfigBtn: '設定をコピー',
  copiedBtn: 'コピー済み',
  copyFailedHint: '自動コピーできない場合は、上のテキストを選択してコピーしてください。',
  autoApplyBtn: 'この AI ツールにワンクリック自動設定（先に自動バックアップ）',
  autoApplyingBtn: '安全に書き込み中…',
  genericHint: 'ローカルの標準拡張ツール設定に対応した他の AI アプリでご利用いただけます。',
  applySuccessCreated: '設定ファイルを新規作成し、現在のサイトを接続しました。',
  applySuccessUpdated: '既存の設定をすべて残したまま安全に追記しました。',
  applyRestartTip: '反映のため、対象の AI アプリを一度完全に終了して再起動してください。',
  applyBackupLabel: 'バックアップ保存先：',
  applyInvalidFileError:
    '既存の設定ファイルの形式が破損しているため、保護のため上書きを中止しました。修正するか手動で貼り付けてください。',
  applyDesktopOnlyError:
    'サーバーモードでは自動書き込みできません。コピーボタンから手動設定してください。',
  applyGenericError:
    '設定ファイルの書き込みに失敗しました。権限を確認するか手動でコピーしてください。',
  clientLabels: {
    'claude-desktop': 'Claude Desktop',
    cursor: 'Cursor',
    windsurf: 'Windsurf',
    codex: 'Codex CLI',
    generic: '汎用 JSON',
  },
  clientNotes: {
    'claude-desktop': '他の拡張設定を残したまま、ローカルの Claude Desktop 設定を更新します。',
    cursor: 'Cursor のグローバル設定を更新し、どのチャットからもこのサイトを操作できます。',
    windsurf: 'Windsurf の設定を更新します。エディタ再起動後に有効になります。',
    codex: '他の設定を保持したまま Codex の TOML 設定ファイルへ安全に統合します。',
    generic: 'ローカル接続設定に対応するその他のデスクトップ AI ツール向けです。',
  },
  wishesTitle: '写真家向けウィッシュカード（クリックでコピー）',
  wishesSubtitle: '現在のサイト名・フォルダパス・件数を自動で差し込んでいます。',
  copyWishBtn: '指示をコピー',
  buildWishes: (site) => [
    {
      id: 'organize-photos',
      title: '1. 未整理の写真を分類してコレクションを作る',
      summary: '作品化されていない写真をスキャンし、単写真・組写真とカバー写真の案を提案します。',
      prompt: `ローカルの写真サイト「${site.siteName}」（フォルダ：${site.projectRoot}）に接続してください。\nまず読み取り専用でサイト概要と写真素材（現在 写真 ${site.assetCount} 枚・作品 ${site.workCount} 点・コレクション ${site.collectionCount} 件）を確認し、未分類の写真を探してください。\nテーマや縦横比に応じた単写真/組写真の分け方、コレクション名、カバー写真を提案し、私の承認後に作成とチェックを実行してください。`,
    },
    {
      id: 'curate-home',
      title: '2. トップページ向けの洗練されたブロック構成を組む',
      summary: '597 種の公式ブロックから導入ビジュアル・特集導線・厳選グリッドを選びます。',
      prompt: `「${site.siteName}」（現在のスタイル：${site.styleFamilyId ?? '標準'}、ページ数：${site.pageCount}）のページ一覧を確認し、トップページを特定してください。\n公式ブロックカタログから homepage 向けのヒーロー・特集導線・作品グリッドを選び、2 つの構成案を提示してください。選択後に安全に更新し、ローカルプレビューを生成してください。`,
    },
    {
      id: 'bilingual-copy',
      title: '3. 多言語キャプションと記入漏れをチェックする',
      summary: '翻訳不足や長すぎるタイトル、1 枚だけの組写真などを洗い出します。',
      prompt: `「${site.siteName}」（対応言語：${site.locales.join(' / ')}）の全作品とページを点検してください。\n1）多言語説明が不足している作品、長すぎるタイトル、1 枚のみの組写真を一覧化してください；\n2）記録済みの情報のみを使って自然なキャプション案を作成してください（未記録の撮影地は推測しないでください）。\n承認後に全体チェックを実行してください。`,
    },
    {
      id: 'new-series',
      title: '4. 最近の写真を組写真とギャラリーにまとめる',
      summary: '同じ主題の写真でストーリー性のある組写真を作り、新しいコレクションへ追加します。',
      prompt: `「${site.siteName}」（フォルダ：${site.projectRoot}）の写真とコレクションを確認し、組写真としてまとめるのに適した写真群と新しいコレクション案を提案してください。\n順番・カバー写真・名前を確認した後で保存し、チェックを実行してください。`,
    },
    {
      id: 'switch-theme',
      title: '5. 暗室風やスイス写真集風のテーマに切り替える',
      summary: 'カラーパレット・フォント・角丸・ボタンキット・文字サイズ比率をまとめて調整します。',
      prompt: `「${site.siteName}」の現在のテーマ設定と利用可能なオプションを確認してください。\n暗室フィルム調またはスイスデザイン誌風の組み合わせを 2 案提案し、決定後にテーマを適用してプレビューを再生成してください。`,
    },
    {
      id: 'pre-publish',
      title: '6. 公開前の厳密チェックと書き出し準備をする',
      summary: '公開基準で全サイトを検査し、問題点をわかりやすい言葉で説明します。',
      prompt: `「${site.siteName}」（フォルダ：${site.projectRoot}）に対して公開レベルのチェックを実行してください。\n問題が見つかった場合は「どのページ・写真の何が原因でどう直すか」をわかりやすく説明し、問題なければ公開または ZIP 書き出しを進めてよいか確認してください。`,
    },
    {
      id: 'deploy-first-launch',
      title: '7. 静的ホスティングへ公開して履歴を残す',
      summary: '事前診断のあと承認を待って公開し、反映後にキャッシュなしで本番 URL を確認します。',
      prompt: `「${site.siteName}」（フォルダ：${site.projectRoot}）をオンライン公開するのを手伝ってください：\n1）まず psb_get_deployments で過去の履歴を確認し、psb_deploy_check で公開前診断（1,000 ファイル上限や basePath の一致など）を実行してください；\n2）目標プラットフォーム（Cloudflare Pages / GitHub Pages / Alibaba Cloud OSS）に応じた手順を案内し、ログイン承認・ドメイン選択・本番上書きの前には必ず私の確認を待ってください；\n3）公開反映後、同じ本番 URL を psb_deploy_check で再検査し、問題なければ秘密情報なしで psb_record_deployment に記録してください。`,
    },
    {
      id: 'deploy-incremental-update',
      title: '8. 更新した写真で公開中サイトを上書き更新する',
      summary:
        '公開台帳から前回の URL と設定を読み取り、不要ファイルを残さず更新して再検証します。',
      prompt: `「${site.siteName}」（フォルダ：${site.projectRoot}）の最新変更を公開済みサイトへ上書き更新してください：\n1）psb_get_deployments で前回のプラットフォーム・公開先名・本番 URL を確認してください；\n2）ビルドして psb_deploy_check で事前確認してください；\n3）古い不要ファイルが残らないよう増減ファイルを確認させてからアップロードし、反映後に元の本番 URL を psb_deploy_check で検証して履歴を更新してください。`,
    },
    {
      id: 'deploy-troubleshoot',
      title: '9. 公開サイトが開かない・画像が出ない原因を調べる',
      summary:
        '公開 URL をキャッシュなしで診断し、階層ミスや添付ダウンロード化をわかりやすく説明します。',
      prompt: `「${site.siteName}」（フォルダ：${site.projectRoot}）の公開サイトでページが開けない、または画像が表示されない問題があります。\n私に本番 URL を尋ねたうえで、対象 URL とプラットフォームを指定して psb_deploy_check を実行し、原因（アップロード階層の間違い、サブフォルダ既定ページ未設定、独自ドメイン未設定によるダウンロード化、basePath 不一致など）と直し方をわかりやすく説明してください。`,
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
