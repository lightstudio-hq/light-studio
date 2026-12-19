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
