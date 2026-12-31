import { pickText, type Locale } from '../i18n/locale-store.js';
import type { StarterTemplateId } from './onboarding-helpers.js';

export interface StarterTemplateDetailCopy {
  readonly pages: readonly string[];
  readonly look: string;
}

export interface OnboardingExtraCopy {
  readonly serverPill: string;
  readonly themeToLight: string;
  readonly themeToDark: string;
  readonly securityBarLogin: string;
  readonly securityBarSetup: string;
  readonly lockoutHintActive: string;
  readonly languageLabel: string;
  readonly languageCurrent: string;
  readonly languageHint: string;
  readonly previewSummaryTitle: string;
  readonly previewHeadingPages: string;
  readonly previewHeadingLook: string;
  readonly previewToggleShow: string;
  readonly previewToggleHide: string;
  readonly starterDetails: Readonly<Record<StarterTemplateId, StarterTemplateDetailCopy>>;
  readonly dropzonePrompt: string;
  readonly dropzoneSub: string;
  readonly clearFile: string;
}

const zhCNExtraCopy: OnboardingExtraCopy = {
  serverPill: '自托管工作台',
  themeToLight: '浅色界面',
  themeToDark: '深色界面',
  securityBarLogin: '连续输错 5 次将暂停登录 15 分钟 · 已启用安全会话保护',
  securityBarSetup: '管理密码仅用于解锁当前自托管工作台，建议不少于 8 位',
  lockoutHintActive: '为保护网站与图库安全，当前暂时锁定，倒计时结束后会自动恢复输入。',
  languageLabel: '默认站点语言',
  languageCurrent: '仅简体中文',
  languageHint: '新建后随时可在工作台「设置」里补充或管理其他站点语言。',
  previewSummaryTitle: '当前搭配结构与风格',
  previewHeadingPages: '初始页面构成',
  previewHeadingLook: '视觉与排版特点',
  previewToggleShow: '展开搭配详情',
  previewToggleHide: '收起搭配详情',
  starterDetails: {
    'swiss-editorial-portfolio': {
      pages: ['封面目录页', '刊物专栏', '双拼对照集', '作者档案与联系'],
      look: '暖纸白画布 · 建筑细线分栏 · 编目档案排版',
    },
    'soft-minimal-gallery': {
      pages: ['画廊首页', '原比例瀑布流', '单作细览页', '联系与约拍'],
      look: '美术馆柔光白 · 微弧边角 · 大留白呼吸感',
    },
    'darkroom-narrative': {
      pages: ['影调序幕', '时间轴暗房长卷', '底片检视厅', '关于与展览'],
      look: '深墨暗房影调 · 柔雾渐变转场 · 检片剧场体验',
    },
    'swiss-exhibition-chronicle': {
      pages: ['折屏展厅入口', '空间长廊专题', '跨年时间轴', '履历与联系'],
      look: '影院深灰 · 折屏开场视窗 · 结构化编年刻度',
    },
    'soft-minimal-monograph': {
      pages: ['藏书扉页导览', '主题画册目录', '光桌看片台', '出版与联系'],
      look: '柔光暖纸 · 柔弧细边按钮 · 藏书级跨页阅读节奏',
    },
    blank: {
      pages: ['基础首页'],
      look: '干净素底骨架 · 自由增减页面与栏目结构',
    },
  },
  dropzonePrompt: '把站点备份包（.tar.gz 或 .tgz）拖到这里，或点击选择文件',
  dropzoneSub: '仅恢复站点内容，不影响当前登录密码。',
  clearFile: '清除重选',
};

const zhTWExtraCopy: OnboardingExtraCopy = {
  serverPill: '自託管工作台',
  themeToLight: '淺色介面',
  themeToDark: '深色介面',
  securityBarLogin: '連續輸錯 5 次將暫停登入 15 分鐘 · 已啟用安全工作階段保護',
  securityBarSetup: '管理密碼僅用於解鎖目前自託管工作台，建議不少於 8 位字元',
  lockoutHintActive: '為保護網站與圖庫安全，目前暫時鎖定，倒數結束後會自動恢復輸入。',
  languageLabel: '預設網站語言',
  languageCurrent: '僅簡體中文',
  languageHint: '新建後隨時可在工作台「設定」裡補充或管理其他網站語言。',
  previewSummaryTitle: '目前搭配結構與風格',
  previewHeadingPages: '初始頁面構成',
  previewHeadingLook: '視覺與排版特色',
  previewToggleShow: '展開搭配詳情',
  previewToggleHide: '收合搭配詳情',
  starterDetails: {
    'swiss-editorial-portfolio': {
      pages: ['封面目錄頁', '刊物專欄', '雙拼對照集', '作者檔案與聯絡'],
      look: '暖紙白畫布 · 建築細線分欄 · 編目檔案排版',
    },
    'soft-minimal-gallery': {
      pages: ['藝廊首頁', '原比例瀑布流', '單作細覽頁', '聯絡與約拍'],
      look: '美術館柔光白 · 微弧邊角 · 大留白呼吸感',
    },
    'darkroom-narrative': {
      pages: ['影調序幕', '時間軸暗房長卷', '底片檢視廳', '關於與展覽'],
      look: '深墨暗房影調 · 柔霧漸層轉場 · 檢片劇場體驗',
    },
    'swiss-exhibition-chronicle': {
      pages: ['折屏展廳入口', '空間長廊專題', '跨年時間軸', '履歷與聯絡'],
      look: '影院深灰 · 折屏開場視窗 · 結構化編年刻度',
    },
    'soft-minimal-monograph': {
      pages: ['藏書扉頁導覽', '主題畫冊目錄', '光桌看片台', '出版與聯絡'],
      look: '柔光暖紙 · 柔弧細邊按鈕 · 藏書級跨頁閱讀節奏',
    },
    blank: {
      pages: ['基礎首頁'],
      look: '乾淨素底骨架 · 自由增減頁面與欄目結構',
    },
  },
  dropzonePrompt: '把網站備份包（.tar.gz 或 .tgz）拖到這裡，或點擊選擇檔案',
  dropzoneSub: '僅還原網站內容，不影響目前登入密碼。',
  clearFile: '清除重選',
};

const enExtraCopy: OnboardingExtraCopy = {
  serverPill: 'Self-hosted Workbench',
  themeToLight: 'Light theme',
  themeToDark: 'Dark theme',
  securityBarLogin: 'Locks for 15 minutes after 5 failed attempts · Protected session cookie',
  securityBarSetup: 'This password protects access to your self-hosted studio workbench.',
  lockoutHintActive:
    'Sign-in is temporarily paused to protect your library and unlocks automatically when the timer reaches zero.',
  languageLabel: 'Default language',
  languageCurrent: 'Simplified Chinese',
  languageHint: 'Additional site languages can be enabled anytime later in Site Settings.',
  previewSummaryTitle: 'Selected starter structure & look',
  previewHeadingPages: 'Starter pages',
  previewHeadingLook: 'Visual & typography',
  previewToggleShow: 'Show starter details',
  previewToggleHide: 'Hide starter details',
  starterDetails: {
    'swiss-editorial-portfolio': {
      pages: ['Index Cover', 'Editorial Columns', 'Diptych Pairs', 'Profile & Contact'],
      look: 'Warm paper ground, crisp Swiss hairlines, catalog typography.',
    },
    'soft-minimal-gallery': {
      pages: ['Gallery Home', 'Aspect Grid', 'Work Detail', 'Contact'],
      look: 'Soft museum white, gentle corners, generous breathing room.',
    },
    'darkroom-narrative': {
      pages: ['Opening Plate', 'Timeline Scroll', 'Negative Theater', 'Exhibition Note'],
      look: 'Deep darkroom ink, soft tone transitions, theatrical sequence.',
    },
    'swiss-exhibition-chronicle': {
      pages: ['Folding Stage', 'Corridor Essays', 'Chronicle Axis', 'CV & Contact'],
      look: 'Cinema slate, folded viewport opening, chronological ticks.',
    },
    'soft-minimal-monograph': {
      pages: ['Monograph Title', 'Slipcase Index', 'Light-table', 'Colophon'],
      look: 'Warm archival paper, soft-arc buttons, book-like pacing.',
    },
    blank: {
      pages: ['Starter Home'],
      look: 'Minimal clean frame ready to compose from scratch.',
    },
  },
  dropzonePrompt: 'Drop a .tar.gz or .tgz backup archive here, or pick a file',
  dropzoneSub: 'Restores site content only; your current login password stays unchanged.',
  clearFile: 'Clear selection',
};

const jaExtraCopy: OnboardingExtraCopy = {
  serverPill: 'セルフホストスタジオ',
  themeToLight: 'ライト配色',
  themeToDark: 'ダーク配色',
  securityBarLogin: '5 回連続失敗すると 15 分間ロックされます · セッション保護有効',
  securityBarSetup: '管理パスワードはこのセルフホストワークベンチのロック解除にのみ使われます。',
  lockoutHintActive:
    'サイトとライブラリー保護のため一時停止中です。カウント終了後に自動で再開されます。',
  languageLabel: '初期サイト言語',
  languageCurrent: '簡体字中国語（標準）',
  languageHint: '作成後はいつでもワークベンチ「設定」からサイト言語を追加・管理できます。',
  previewSummaryTitle: '選択中の構成とデザイン',
  previewHeadingPages: '初期ページ構成',
  previewHeadingLook: 'ビジュアルと組版の特徴',
  previewToggleShow: '構成の詳細を開く',
  previewToggleHide: '構成の詳細を閉じる',
  starterDetails: {
    'swiss-editorial-portfolio': {
      pages: ['カバー目次', '編集コラム', '見開き対照集', '作者プロフィール・連絡先'],
      look: 'ウォームペーパー地 · スイス細罫線グリッド · カタログ書体',
    },
    'soft-minimal-gallery': {
      pages: ['ギャラリーホーム', '原比率グリッド', '作品詳細', '連絡・撮影依頼'],
      look: 'ミュージアムホワイト · なめらかな角丸 · ゆとりの余白',
    },
    'darkroom-narrative': {
      pages: ['序幕プレート', 'タイムライン長巻', 'ネガシアター', '展示ノート'],
      look: '深墨暗室トーン · 柔らかなグラデーション遷移 · シアター体験',
    },
    'swiss-exhibition-chronicle': {
      pages: ['見開きステージ', '回廊エッセイ', '年表タイムライン', '経歴・連絡先'],
      look: 'シネマスレート · 折屏オープニング · 構造化された年代目盛り',
    },
    'soft-minimal-monograph': {
      pages: ['蔵書タイトル', '帙入り目次', 'ライトテーブル', '奥付・連絡先'],
      look: 'ウォームアーカイブ紙 · 柔らかな角丸ボタン · 画集のような閲覧リズム',
    },
    blank: {
      pages: ['ベースホーム'],
      look: '余計な装飾のない素地フレーム · 自由にページと構成を追加',
    },
  },
  dropzonePrompt: '.tar.gz または .tgz バックアップをドロップ、またはファイルを選択',
  dropzoneSub: 'サイト内容のみを復元し、現在のログインパスワードには影響しません。',
  clearFile: '選択をクリア',
};

export const ONBOARDING_EXTRA_TABLES: Readonly<Record<Locale, OnboardingExtraCopy>> = {
  'zh-CN': zhCNExtraCopy,
  'zh-TW': zhTWExtraCopy,
  en: enExtraCopy,
  ja: jaExtraCopy,
};

export function getOnboardingCopy(lang?: Locale): OnboardingExtraCopy {
  return pickText(ONBOARDING_EXTRA_TABLES, lang);
}
