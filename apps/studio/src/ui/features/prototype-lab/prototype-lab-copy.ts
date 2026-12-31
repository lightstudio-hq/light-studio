/**
 * 原型工坊四语言文案（ADR-0113 / Track 2B）：
 * - 覆盖 zh-CN、zh-TW、en、ja；
 * - 严禁任何括号与长段说明文字，所有按钮保持简短动作标签。
 */

import type { PrototypeStatusView, PrototypeVerdictView } from '../../data/prototype-client.js';
import type { StudioLang } from '../../i18n/locale-store.js';

export interface PrototypeLabCopy {
  readonly navLabel: string;
  readonly draftsHeading: string;
  readonly createButton: string;
  readonly deleteButton: string;
  readonly desktopLabel: string;
  readonly mobileLabel: string;
  readonly darkLabel: string;
  readonly lightLabel: string;
  readonly normalMotionLabel: string;
  readonly reducedMotionLabel: string;
  readonly swapPhotoLabel: string;
  readonly expandStageLabel: string;
  readonly collapseStageLabel: string;
  readonly checkHeading: string;
  readonly runCheckLabel: string;
  readonly autoFixLabel: string;
  readonly promoteLabel: string;
  readonly mountHomeLabel: string;
  readonly openProposalsLabel: string;
  readonly loadingLabel: string;
  readonly emptyTitle: string;
  readonly createFailedLabel: string;
  readonly checkErrorFallback: string;
  readonly stagedNotice: string;
  readonly committedNotice: string;
  readonly mountedNotice: string;
  readonly autoFixedNotice: string;
  readonly noIssueLabel: string;
  readonly steps: readonly [string, string, string, string];
  readonly statusLabels: Readonly<Record<PrototypeStatusView, string>>;
  readonly verdictLabels: Readonly<Record<PrototypeVerdictView | 'unchecked', string>>;
  readonly sourceLabels: Readonly<
    Record<'html' | 'css' | 'script' | 'visual' | 'manifest', string>
  >;
  readonly defaultDraftTitle: string;
}

const ZH_CN: PrototypeLabCopy = {
  navLabel: '原型工坊',
  draftsHeading: '组件草案',
  createButton: '新建原型',
  deleteButton: '删除草案',
  desktopLabel: '桌面',
  mobileLabel: '手机',
  darkLabel: '暗房',
  lightLabel: '纸白',
  normalMotionLabel: '正常动效',
  reducedMotionLabel: '减弱动效',
  swapPhotoLabel: '换图',
  expandStageLabel: '全宽预览',
  collapseStageLabel: '恢复分栏',
  checkHeading: '规范检查',
  runCheckLabel: '运行检查',
  autoFixLabel: '自动修复',
  promoteLabel: '转为正式',
  mountHomeLabel: '加入首页',
  openProposalsLabel: '看提案箱',
  loadingLabel: '读取中',
  emptyTitle: '暂无组件草案',
  createFailedLabel: '新建原型失败',
  checkErrorFallback: '检查未能完成',
  stagedNotice: '已进入提案箱等待确认',
  committedNotice: '已转为正式自定义板块',
  mountedNotice: '已挂载到首页布局',
  autoFixedNotice: '已完成确定性修复',
  noIssueLabel: '四维规范全部通过',
  steps: ['安全审计', '抽取契约', '生成预览', '入箱落盘'],
  statusLabels: {
    draft: '草稿',
    ready: '已过检',
    staged: '待确认',
    promoted: '已转正',
  },
  verdictLabels: {
    green: '绿灯通过',
    yellow: '黄灯提醒',
    red: '红灯拦截',
    unchecked: '待检查',
  },
  sourceLabels: {
    html: '结构',
    css: '样式',
    script: '脚本',
    visual: '视觉',
    manifest: '清单',
  },
  defaultDraftTitle: '交互组件草案',
};

const ZH_TW: PrototypeLabCopy = {
  navLabel: '原型工坊',
  draftsHeading: '元件草案',
  createButton: '新建原型',
  deleteButton: '刪除草案',
  desktopLabel: '桌面',
  mobileLabel: '手機',
  darkLabel: '暗房',
  lightLabel: '紙白',
  normalMotionLabel: '正常動效',
  reducedMotionLabel: '減弱動效',
  swapPhotoLabel: '換圖',
  expandStageLabel: '全寬預覽',
  collapseStageLabel: '恢復分欄',
  checkHeading: '規範檢查',
  runCheckLabel: '執行檢查',
  autoFixLabel: '自動修復',
  promoteLabel: '轉為正式',
  mountHomeLabel: '加入首頁',
  openProposalsLabel: '看提案箱',
  loadingLabel: '讀取中',
  emptyTitle: '暫無元件草案',
  createFailedLabel: '新建原型失敗',
  checkErrorFallback: '檢查未能完成',
  stagedNotice: '已進入提案箱等待確認',
  committedNotice: '已轉為正式自訂區塊',
  mountedNotice: '已掛載到首頁配置',
  autoFixedNotice: '已完成確定性修復',
  noIssueLabel: '四維規範全部通過',
  steps: ['安全審計', '抽取契約', '產生預覽', '入箱落盤'],
  statusLabels: {
    draft: '草稿',
    ready: '已過檢',
    staged: '待確認',
    promoted: '已轉正',
  },
  verdictLabels: {
    green: '綠燈通過',
    yellow: '黃燈提醒',
    red: '紅燈攔截',
    unchecked: '待檢查',
  },
  sourceLabels: {
    html: '結構',
    css: '樣式',
    script: '腳本',
    visual: '視覺',
    manifest: '清單',
  },
  defaultDraftTitle: '互動元件草案',
};

const EN: PrototypeLabCopy = {
  navLabel: 'Proto Lab',
  draftsHeading: 'Drafts',
  createButton: 'New',
  deleteButton: 'Delete',
  desktopLabel: 'Desktop',
  mobileLabel: 'Mobile',
  darkLabel: 'Dark',
  lightLabel: 'Paper',
  normalMotionLabel: 'Motion',
  reducedMotionLabel: 'Reduced',
  swapPhotoLabel: 'Swap',
  expandStageLabel: 'Expand Stage',
  collapseStageLabel: 'Show Panels',
  checkHeading: 'Audit',
  runCheckLabel: 'Check',
  autoFixLabel: 'Auto Fix',
  promoteLabel: 'Promote',
  mountHomeLabel: 'To Home',
  openProposalsLabel: 'Proposals',
  loadingLabel: 'Loading',
  emptyTitle: 'No prototype drafts yet',
  createFailedLabel: 'Failed to create draft',
  checkErrorFallback: 'Audit failed to run',
  stagedNotice: 'Staged in Proposals for approval',
  committedNotice: 'Promoted to formal custom block',
  mountedNotice: 'Mounted onto home page',
  autoFixedNotice: 'Deterministic fixes applied',
  noIssueLabel: 'All checks passed',
  steps: ['Audit', 'Schema', 'Thumbs', 'Stage'],
  statusLabels: {
    draft: 'Draft',
    ready: 'Ready',
    staged: 'Staged',
    promoted: 'Promoted',
  },
  verdictLabels: {
    green: 'Passed',
    yellow: 'Warning',
    red: 'Blocked',
    unchecked: 'Pending',
  },
  sourceLabels: {
    html: 'HTML',
    css: 'CSS',
    script: 'Script',
    visual: 'Visual',
    manifest: 'Manifest',
  },
  defaultDraftTitle: 'Interactive Draft',
};

const JA: PrototypeLabCopy = {
  navLabel: 'プロト工房',
  draftsHeading: '草案一覧',
  createButton: '新規作成',
  deleteButton: '草案削除',
  desktopLabel: 'PC',
  mobileLabel: 'スマホ',
  darkLabel: '暗室',
  lightLabel: '紙白',
  normalMotionLabel: '通常動き',
  reducedMotionLabel: '動き抑制',
  swapPhotoLabel: '画像切替',
  expandStageLabel: '全幅プレビュー',
  collapseStageLabel: 'パネル表示',
  checkHeading: '規範監査',
  runCheckLabel: '監査実行',
  autoFixLabel: '自動修復',
  promoteLabel: '正式化',
  mountHomeLabel: 'ホームへ',
  openProposalsLabel: '提案箱',
  loadingLabel: '読込中',
  emptyTitle: 'プロトタイプ草案なし',
  createFailedLabel: '草案作成に失敗',
  checkErrorFallback: '監査を完了できず',
  stagedNotice: '提案箱へ一時保存済み',
  committedNotice: '正式ブロックへ昇格完了',
  mountedNotice: 'ホームページへ配置完了',
  autoFixedNotice: '自動修復を適用済み',
  noIssueLabel: '全監査項目を通過',
  steps: ['安全監査', '契約抽出', '画像生成', '昇格保存'],
  statusLabels: {
    draft: '下書き',
    ready: '検証済',
    staged: '承認待ち',
    promoted: '正式化済',
  },
  verdictLabels: {
    green: '合格',
    yellow: '注意',
    red: '停止',
    unchecked: '未検査',
  },
  sourceLabels: {
    html: 'HTML',
    css: 'CSS',
    script: 'JS',
    visual: '視覚',
    manifest: '定義',
  },
  defaultDraftTitle: '試作コンポーネント',
};

const COPY_MAP: Readonly<Record<StudioLang, PrototypeLabCopy>> = {
  'zh-CN': ZH_CN,
  'zh-TW': ZH_TW,
  en: EN,
  ja: JA,
};

export function getPrototypeLabCopy(lang: StudioLang): PrototypeLabCopy {
  return COPY_MAP[lang] ?? ZH_CN;
}

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u9fff]/u;
const KANA_CHAR_RE = /[\u3040-\u30ff]/u;

/**
 * Resolve bilingual draft titles (e.g. "交互组件草案 1 / Interactive gallery prototype")
 * so only the active locale's title is displayed without ZH+EN double-stacking.
 */
export function resolvePrototypeTitle(rawTitle: string, lang: StudioLang): string {
  const trimmed = rawTitle.trim();
  if (trimmed.length === 0) {
    return trimmed;
  }
  const parts = trimmed
    .split(/\s*(?:\/|\||｜|\r?\n)\s*/u)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length < 2) {
    return trimmed;
  }
  const cjkParts = parts.filter((part) => CJK_CHAR_RE.test(part));
  const latinParts = parts.filter((part) => !CJK_CHAR_RE.test(part));
  if (cjkParts.length === 0 || latinParts.length === 0) {
    return trimmed;
  }
  if (lang === 'en') {
    return latinParts[0]!;
  }
  if (lang === 'ja') {
    return cjkParts.find((part) => KANA_CHAR_RE.test(part)) ?? cjkParts[0]!;
  }
  return cjkParts[0]!;
}
