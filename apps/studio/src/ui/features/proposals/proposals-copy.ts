/**
 * 提案箱视觉对比抽屉四语词典（zh-CN / zh-TW / en / ja）。
 * 约束：零括号、零冗余说明、中文短按钮 <= 8 字。
 */
import type { Locale } from '../../i18n/locale-store.js';

export interface ProposalsCopy {
  readonly drawerAria: string;
  readonly listHeading: string;
  readonly refreshBtn: string;
  readonly emptyList: string;
  readonly modeGroupAria: string;
  readonly modeWipe: string;
  readonly modeSplit: string;
  readonly modeDetails: string;
  readonly viewportGroupAria: string;
  readonly viewportDesktop: string;
  readonly viewportMobile: string;
  readonly closeBtn: string;
  readonly selectPrompt: string;
  readonly loadingPreview: string;
  readonly beforeTitle: string;
  readonly afterTitle: string;
  readonly sliderAria: string;
  readonly changesHeading: string;
  readonly emptyItems: string;
  readonly detailsEmpty: string;
  readonly detailSelected: string;
  readonly detailUnselected: string;
  readonly riskLow: string;
  readonly riskMedium: string;
  readonly riskHigh: string;
  readonly opCurateMedia: string;
  readonly opPublishSite: string;
  readonly opRecordDeployment: string;
  readonly opUpdatePageBlocks: string;
  readonly opUpdateSiteTheme: string;
  readonly opUpdateCopy: string;
  readonly opUpsertWork: string;
  readonly opDeleteWork: string;
  readonly opUpsertCollection: string;
  readonly opDeleteCollection: string;
  readonly opManageCollection: string;
  readonly opManagePage: string;
  readonly opDeletePage: string;
  readonly opUpdateMediaProtection: string;
  readonly opPromoteBlock: string;
  readonly opGenericChange: string;
  readonly fieldAsset: string;
  readonly fieldRating: string;
  readonly fieldPickFlag: string;
  readonly fieldRotation: string;
  readonly fieldFocalPoint: string;
  readonly fieldTitle: string;
  readonly fieldText: string;
  readonly fieldExif: string;
  readonly fieldMode: string;
  readonly fieldLocales: string;
  readonly fieldPlatform: string;
  readonly fieldAllowPartial: string;
  readonly fieldNoCommit: string;
  readonly fieldUrl: string;
  readonly fieldDomain: string;
  readonly fieldBasePath: string;
  readonly fieldProject: string;
  readonly fieldVersion: string;
  readonly fieldVerifyStatus: string;
  readonly fieldFilesCount: string;
  readonly fieldNote: string;
  readonly fieldTarget: string;
  readonly fieldSummary: string;
  readonly fieldMoreItems: string;
  readonly modeBuildLabel: string;
  readonly modePublishLabel: string;
  readonly boolYes: string;
  readonly boolNo: string;
  readonly applyBtn: string;
  readonly discardBtn: string;
  readonly statusPending: string;
  readonly statusApplied: string;
  readonly statusPartiallyApplied: string;
  readonly statusDiscarded: string;
  readonly errRevisionConflict: string;
  readonly errLocked: string;
  readonly errValidation: string;
  readonly errGeneric: string;
}

const ZH_CN: ProposalsCopy = {
  drawerAria: '提案箱',
  listHeading: '待审提案',
  refreshBtn: '刷新',
  emptyList: '暂无待审提案',
  modeGroupAria: '对比模式',
  modeWipe: '卷帘',
  modeSplit: '并排',
  modeDetails: '清单',
  viewportGroupAria: '视口宽度',
  viewportDesktop: '桌面',
  viewportMobile: '手机',
  closeBtn: '关闭',
  selectPrompt: '请选择左侧提案查看前后对比',
  loadingPreview: '正在生成页面对比预览',
  beforeTitle: '改前',
  afterTitle: '改后',
  sliderAria: '对比滑杆',
  changesHeading: '改动清单',
  emptyItems: '暂无改动项',
  detailsEmpty: '暂无结构化变更详情',
  detailSelected: '已选',
  detailUnselected: '未选',
  riskLow: '低风险',
  riskMedium: '中风险',
  riskHigh: '高风险',
  opCurateMedia: '照片整理',
  opPublishSite: '构建发布',
  opRecordDeployment: '上线记录',
  opUpdatePageBlocks: '页面板块',
  opUpdateSiteTheme: '全站主题',
  opUpdateCopy: '多语文案',
  opUpsertWork: '作品更新',
  opDeleteWork: '删除作品',
  opUpsertCollection: '合集更新',
  opDeleteCollection: '删除合集',
  opManageCollection: '合集调整',
  opManagePage: '页面调整',
  opDeletePage: '删除页面',
  opUpdateMediaProtection: '版权保护',
  opPromoteBlock: '板块晋升',
  opGenericChange: '站点改动',
  fieldAsset: '照片编号',
  fieldRating: '星级',
  fieldPickFlag: '旗标',
  fieldRotation: '旋转',
  fieldFocalPoint: '焦点',
  fieldTitle: '标题',
  fieldText: '说明',
  fieldExif: '参数',
  fieldMode: '方式',
  fieldLocales: '语言',
  fieldPlatform: '平台',
  fieldAllowPartial: '允许部分语言',
  fieldNoCommit: '跳过记录提交',
  fieldUrl: '网址',
  fieldDomain: '域名',
  fieldBasePath: '子路径',
  fieldProject: '项目或存储桶',
  fieldVersion: '版本',
  fieldVerifyStatus: '核验状态',
  fieldFilesCount: '文件数',
  fieldNote: '备注',
  fieldTarget: '目标',
  fieldSummary: '说明',
  fieldMoreItems: '另有未展开项',
  modeBuildLabel: '正式构建',
  modePublishLabel: '安全发布',
  boolYes: '是',
  boolNo: '否',
  applyBtn: '采纳',
  discardBtn: '丢弃',
  statusPending: '待审',
  statusApplied: '已采纳',
  statusPartiallyApplied: '部分采纳',
  statusDiscarded: '已丢弃',
  errRevisionConflict: '内容已变更，请刷新提案后重试',
  errLocked: '站点当前已锁定，请稍后重试',
  errValidation: '提案校验未通过，未写入正式文件',
  errGeneric: '操作未能完成，请重试',
};

const ZH_TW: ProposalsCopy = {
  drawerAria: '提案箱',
  listHeading: '待審提案',
  refreshBtn: '重新整理',
  emptyList: '暫無待審提案',
  modeGroupAria: '對比模式',
  modeWipe: '捲簾',
  modeSplit: '並排',
  modeDetails: '清單',
  viewportGroupAria: '視窗寬度',
  viewportDesktop: '桌面',
  viewportMobile: '手機',
  closeBtn: '關閉',
  selectPrompt: '請選擇左側提案檢視前後對比',
  loadingPreview: '正在產生頁面對比預覽',
  beforeTitle: '改前',
  afterTitle: '改後',
  sliderAria: '對比滑桿',
  changesHeading: '改動清單',
  emptyItems: '暫無改動項',
  detailsEmpty: '暫無結構化變更詳情',
  detailSelected: '已選',
  detailUnselected: '未選',
  riskLow: '低風險',
  riskMedium: '中風險',
  riskHigh: '高風險',
  opCurateMedia: '照片整理',
  opPublishSite: '建置發佈',
  opRecordDeployment: '上線紀錄',
  opUpdatePageBlocks: '頁面板塊',
  opUpdateSiteTheme: '全站主題',
  opUpdateCopy: '多語文案',
  opUpsertWork: '作品更新',
  opDeleteWork: '刪除作品',
  opUpsertCollection: '合集更新',
  opDeleteCollection: '刪除合集',
  opManageCollection: '合集調整',
  opManagePage: '頁面調整',
  opDeletePage: '刪除頁面',
  opUpdateMediaProtection: '版權保護',
  opPromoteBlock: '板塊晉升',
  opGenericChange: '站點改動',
  fieldAsset: '照片編號',
  fieldRating: '星等',
  fieldPickFlag: '旗標',
  fieldRotation: '旋轉',
  fieldFocalPoint: '焦點',
  fieldTitle: '標題',
  fieldText: '說明',
  fieldExif: '參數',
  fieldMode: '方式',
  fieldLocales: '語言',
  fieldPlatform: '平台',
  fieldAllowPartial: '允許部分語言',
  fieldNoCommit: '略過紀錄提交',
  fieldUrl: '網址',
  fieldDomain: '網域',
  fieldBasePath: '子路徑',
  fieldProject: '專案或儲存貯體',
  fieldVersion: '版本',
  fieldVerifyStatus: '核驗狀態',
  fieldFilesCount: '檔案數',
  fieldNote: '備註',
  fieldTarget: '目標',
  fieldSummary: '說明',
  fieldMoreItems: '另有未展開項',
  modeBuildLabel: '正式建置',
  modePublishLabel: '安全發佈',
  boolYes: '是',
  boolNo: '否',
  applyBtn: '採納',
  discardBtn: '丟棄',
  statusPending: '待審',
  statusApplied: '已採納',
  statusPartiallyApplied: '部分採納',
  statusDiscarded: '已丟棄',
  errRevisionConflict: '內容已變更，請重新整理提案後重試',
  errLocked: '站點目前已鎖定，請稍後重試',
  errValidation: '提案校驗未通過，未寫入正式檔案',
  errGeneric: '操作未能完成，請重試',
};

const EN: ProposalsCopy = {
  drawerAria: 'Proposals',
  listHeading: 'Pending',
  refreshBtn: 'Refresh',
  emptyList: 'No pending proposals',
  modeGroupAria: 'Diff mode',
  modeWipe: 'Wipe',
  modeSplit: 'Split',
  modeDetails: 'List',
  viewportGroupAria: 'Viewport width',
  viewportDesktop: 'Desktop',
  viewportMobile: 'Mobile',
  closeBtn: 'Close',
  selectPrompt: 'Select a proposal on the left to compare changes',
  loadingPreview: 'Rendering visual diff preview',
  beforeTitle: 'Before',
  afterTitle: 'After',
  sliderAria: 'Diff slider',
  changesHeading: 'Changes',
  emptyItems: 'No changes listed',
  detailsEmpty: 'No structured change details',
  detailSelected: 'Selected',
  detailUnselected: 'Unchecked',
  riskLow: 'Low risk',
  riskMedium: 'Medium risk',
  riskHigh: 'High risk',
  opCurateMedia: 'Curate media',
  opPublishSite: 'Publish site',
  opRecordDeployment: 'Deploy log',
  opUpdatePageBlocks: 'Page blocks',
  opUpdateSiteTheme: 'Site theme',
  opUpdateCopy: 'Copy text',
  opUpsertWork: 'Work edit',
  opDeleteWork: 'Delete work',
  opUpsertCollection: 'Collection edit',
  opDeleteCollection: 'Delete collection',
  opManageCollection: 'Collection',
  opManagePage: 'Page edit',
  opDeletePage: 'Delete page',
  opUpdateMediaProtection: 'Protection',
  opPromoteBlock: 'Promote block',
  opGenericChange: 'Site edit',
  fieldAsset: 'Asset',
  fieldRating: 'Rating',
  fieldPickFlag: 'Flag',
  fieldRotation: 'Rotation',
  fieldFocalPoint: 'Focal',
  fieldTitle: 'Title',
  fieldText: 'Caption',
  fieldExif: 'Camera',
  fieldMode: 'Mode',
  fieldLocales: 'Locales',
  fieldPlatform: 'Platform',
  fieldAllowPartial: 'Allow partial',
  fieldNoCommit: 'Skip commit',
  fieldUrl: 'URL',
  fieldDomain: 'Domain',
  fieldBasePath: 'Base path',
  fieldProject: 'Project',
  fieldVersion: 'Version',
  fieldVerifyStatus: 'Verify',
  fieldFilesCount: 'Files',
  fieldNote: 'Note',
  fieldTarget: 'Target',
  fieldSummary: 'Summary',
  fieldMoreItems: 'more items',
  modeBuildLabel: 'Build',
  modePublishLabel: 'Publish',
  boolYes: 'Yes',
  boolNo: 'No',
  applyBtn: 'Apply',
  discardBtn: 'Discard',
  statusPending: 'Pending',
  statusApplied: 'Applied',
  statusPartiallyApplied: 'Partial',
  statusDiscarded: 'Discarded',
  errRevisionConflict: 'Content changed, refresh proposals and try again',
  errLocked: 'Site is locked, try again shortly',
  errValidation: 'Proposal validation failed, no files written',
  errGeneric: 'Action failed, please try again',
};

const JA: ProposalsCopy = {
  drawerAria: '提案ボックス',
  listHeading: '確認待ち',
  refreshBtn: '更新',
  emptyList: '確認待ちの提案はありません',
  modeGroupAria: '比較モード',
  modeWipe: 'ワイプ',
  modeSplit: '並列',
  modeDetails: '一覧',
  viewportGroupAria: '画面幅',
  viewportDesktop: 'PC',
  viewportMobile: 'スマホ',
  closeBtn: '閉じる',
  selectPrompt: '左の一覧から提案を選ぶと前後比較を表示します',
  loadingPreview: '比較プレビューを生成中',
  beforeTitle: '変更前',
  afterTitle: '変更後',
  sliderAria: '比較スライダー',
  changesHeading: '変更項目',
  emptyItems: '変更項目はありません',
  detailsEmpty: '構造化された変更詳細はありません',
  detailSelected: '選択中',
  detailUnselected: '未選択',
  riskLow: '低リスク',
  riskMedium: '中リスク',
  riskHigh: '高リスク',
  opCurateMedia: '写真整理',
  opPublishSite: 'ビルド公開',
  opRecordDeployment: '公開記録',
  opUpdatePageBlocks: 'ブロック',
  opUpdateSiteTheme: 'テーマ',
  opUpdateCopy: '多言語文言',
  opUpsertWork: '作品更新',
  opDeleteWork: '作品削除',
  opUpsertCollection: '特集更新',
  opDeleteCollection: '特集削除',
  opManageCollection: '特集調整',
  opManagePage: 'ページ調整',
  opDeletePage: 'ページ削除',
  opUpdateMediaProtection: '透かし保護',
  opPromoteBlock: 'ブロック昇格',
  opGenericChange: 'サイト変更',
  fieldAsset: '写真ID',
  fieldRating: '評価',
  fieldPickFlag: 'フラグ',
  fieldRotation: '回転',
  fieldFocalPoint: '焦点',
  fieldTitle: 'タイトル',
  fieldText: '説明',
  fieldExif: '撮影情報',
  fieldMode: '実行種別',
  fieldLocales: '言語',
  fieldPlatform: '配信先',
  fieldAllowPartial: '一部言語を許可',
  fieldNoCommit: 'コミットなし',
  fieldUrl: 'URL',
  fieldDomain: 'ドメイン',
  fieldBasePath: 'サブパス',
  fieldProject: 'プロジェクト',
  fieldVersion: '版タグ',
  fieldVerifyStatus: '確認状態',
  fieldFilesCount: 'ファイル数',
  fieldNote: 'メモ',
  fieldTarget: '対象',
  fieldSummary: '概要',
  fieldMoreItems: '件の追加項目',
  modeBuildLabel: '本番ビルド',
  modePublishLabel: '安全公開',
  boolYes: 'はい',
  boolNo: 'いいえ',
  applyBtn: '反映',
  discardBtn: '破棄',
  statusPending: '確認待ち',
  statusApplied: '反映済',
  statusPartiallyApplied: '一部反映',
  statusDiscarded: '破棄済',
  errRevisionConflict: '内容が更新されています。提案を再読み込みしてください',
  errLocked: 'サイトがロック中です。しばらくしてから再試行してください',
  errValidation: '提案チェックに失敗したため書き込まれませんでした',
  errGeneric: '処理に失敗しました。もう一度お試しください',
};

const COPY_BY_LOCALE: Readonly<Record<Locale, ProposalsCopy>> = {
  'zh-CN': ZH_CN,
  'zh-TW': ZH_TW,
  en: EN,
  ja: JA,
};

export function getProposalsCopy(locale: Locale): ProposalsCopy {
  return COPY_BY_LOCALE[locale] ?? ZH_CN;
}

export function operationTextOf(operation: string, copy: ProposalsCopy): string {
  switch (operation) {
    case 'curate-media':
      return copy.opCurateMedia;
    case 'publish-site':
      return copy.opPublishSite;
    case 'record-deployment':
      return copy.opRecordDeployment;
    case 'update-page-blocks':
      return copy.opUpdatePageBlocks;
    case 'update-site-theme':
    case 'style-swap':
      return copy.opUpdateSiteTheme;
    case 'update-copy-i18n':
    case 'update-copy':
      return copy.opUpdateCopy;
    case 'upsert-work':
      return copy.opUpsertWork;
    case 'delete-work':
      return copy.opDeleteWork;
    case 'upsert-collection':
      return copy.opUpsertCollection;
    case 'delete-collection':
      return copy.opDeleteCollection;
    case 'manage-collection':
      return copy.opManageCollection;
    case 'upsert-page':
    case 'manage-page':
      return copy.opManagePage;
    case 'delete-page':
      return copy.opDeletePage;
    case 'update-media-protection':
      return copy.opUpdateMediaProtection;
    case 'promote-block':
      return copy.opPromoteBlock;
    default:
      return copy.opGenericChange;
  }
}
