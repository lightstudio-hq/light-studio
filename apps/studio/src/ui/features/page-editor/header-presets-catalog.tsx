import type { ReactElement } from 'react';
import type { HeadingGroupId, HeadingPresetId } from '@psb/core-schema';
import { pickText, resolveLocale, type Locale } from '../../app/messages.js';
export interface HeadingGroupMeta {
  readonly id: HeadingGroupId;
  readonly nameZh: string;
  readonly nameEn: string;
  readonly names: Readonly<Record<Locale, string>>;
  readonly count: number;
}

export interface HeadingPresetMeta {
  readonly id: HeadingPresetId;
  readonly nameZh: string;
  readonly nameEn: string;
  readonly names: Readonly<Record<Locale, string>>;
  readonly group: HeadingGroupId;
  readonly thumb: string;
}

export const HEADING_GROUPS: readonly HeadingGroupMeta[] = [
  {
    id: 'minimal',
    nameZh: '极简轻量',
    nameEn: 'Minimal',
    names: { 'zh-CN': '极简轻量', 'zh-TW': '極簡輕量', en: 'Minimal', ja: 'ミニマル' },
    count: 6,
  },
  {
    id: 'editorial',
    nameZh: '标准编辑',
    nameEn: 'Editorial',
    names: { 'zh-CN': '标准编辑', 'zh-TW': '標準編輯', en: 'Editorial', ja: 'エディトリアル' },
    count: 11,
  },
  {
    id: 'poster',
    nameZh: '强张力海报',
    nameEn: 'Poster',
    names: { 'zh-CN': '强张力海报', 'zh-TW': '強張力海報', en: 'Poster', ja: 'ポスター' },
    count: 12,
  },
  {
    id: 'catalog',
    nameZh: '编目展签',
    nameEn: 'Catalog',
    names: { 'zh-CN': '编目展签', 'zh-TW': '編目展籤', en: 'Catalog', ja: 'カタログ' },
    count: 3,
  },
];

export const HEADING_PRESETS: readonly HeadingPresetMeta[] = [
  // Group 1: 极简轻量 (6)
  {
    id: 'light-subtitle-clean',
    nameZh: '轻量小标题',
    nameEn: 'Clean Subtitle',
    names: {
      'zh-CN': '轻量小标题',
      'zh-TW': '輕量小標題',
      en: 'Clean Subtitle',
      ja: 'クリーン小見出し',
    },
    group: 'minimal',
    thumb: 'sub-clean',
  },
  {
    id: 'light-section-tag',
    nameZh: '短线隔断签',
    nameEn: 'Section Tag',
    names: {
      'zh-CN': '短线隔断签',
      'zh-TW': '短線隔斷籤',
      en: 'Section Tag',
      ja: 'セクションタグ',
    },
    group: 'minimal',
    thumb: 'sec-tag',
  },
  {
    id: 'light-micro-footnote',
    nameZh: '等宽微注脚',
    nameEn: 'Micro Footnote',
    names: {
      'zh-CN': '等宽微注脚',
      'zh-TW': '等寬微註腳',
      en: 'Micro Footnote',
      ja: '等幅マイクロ注記',
    },
    group: 'minimal',
    thumb: 'micro-foot',
  },
  {
    id: 'lockup-minimal-stair',
    nameZh: '极简阶梯',
    nameEn: 'Minimal Stair',
    names: {
      'zh-CN': '极简阶梯',
      'zh-TW': '極簡階梯',
      en: 'Minimal Stair',
      ja: 'ミニマル階段組版',
    },
    group: 'minimal',
    thumb: 'stair',
  },
  {
    id: 'lockup-capsule-horizon',
    nameZh: '胶囊地平线',
    nameEn: 'Capsule Horizon',
    names: {
      'zh-CN': '胶囊地平线',
      'zh-TW': '膠囊地平線',
      en: 'Capsule Horizon',
      ja: 'カプセル地平線',
    },
    group: 'minimal',
    thumb: 'capsule',
  },
  {
    id: 'lockup-baseline',
    nameZh: '基线横齐',
    nameEn: 'Baseline',
    names: {
      'zh-CN': '基线横齐',
      'zh-TW': '基線橫齊',
      en: 'Baseline',
      ja: 'ベースライン揃え',
    },
    group: 'minimal',
    thumb: 'baseline',
  },

  // Group 2: 标准编辑 (11)
  {
    id: 'lockup-editorial',
    nameZh: '编辑部标准头',
    nameEn: 'Editorial Standard',
    names: {
      'zh-CN': '编辑部标准头',
      'zh-TW': '編輯部標準頭',
      en: 'Editorial Standard',
      ja: '標準エディトリアル',
    },
    group: 'editorial',
    thumb: 'editorial',
  },
  {
    id: 'lockup-stagger',
    nameZh: '错落双行',
    nameEn: 'Staggered',
    names: {
      'zh-CN': '错落双行',
      'zh-TW': '錯落雙行',
      en: 'Staggered',
      ja: '段違い二行',
    },
    group: 'editorial',
    thumb: 'stagger',
  },
  {
    id: 'lockup-split',
    nameZh: '左右双栏对望',
    nameEn: 'Split Columns',
    names: {
      'zh-CN': '左右双栏对望',
      'zh-TW': '左右雙欄對望',
      en: 'Split Columns',
      ja: '左右二段分割',
    },
    group: 'editorial',
    thumb: 'split',
  },
  {
    id: 'lockup-watermark',
    nameZh: '水印衬底',
    nameEn: 'Watermark',
    names: {
      'zh-CN': '水印衬底',
      'zh-TW': '浮水印襯底',
      en: 'Watermark',
      ja: '透かし背景',
    },
    group: 'editorial',
    thumb: 'watermark',
  },
  {
    id: 'lockup-index-rail',
    nameZh: '左侧索引轨',
    nameEn: 'Index Rail',
    names: {
      'zh-CN': '左侧索引轨',
      'zh-TW': '左側索引軌',
      en: 'Index Rail',
      ja: '左索引レール',
    },
    group: 'editorial',
    thumb: 'index-rail',
  },
  {
    id: 'lockup-monograph-folio',
    nameZh: '专著扉页',
    nameEn: 'Monograph Folio',
    names: {
      'zh-CN': '专著扉页',
      'zh-TW': '專著扉頁',
      en: 'Monograph Folio',
      ja: 'モノグラフ扉',
    },
    group: 'editorial',
    thumb: 'monograph',
  },
  {
    id: 'lockup-catalog-band',
    nameZh: '编目横带',
    nameEn: 'Catalog Band',
    names: {
      'zh-CN': '编目横带',
      'zh-TW': '編目橫帶',
      en: 'Catalog Band',
      ja: 'カタログ帯',
    },
    group: 'editorial',
    thumb: 'band',
  },
  {
    id: 'lockup-gallery-plinth',
    nameZh: '展台基座',
    nameEn: 'Gallery Plinth',
    names: {
      'zh-CN': '展台基座',
      'zh-TW': '展台基座',
      en: 'Gallery Plinth',
      ja: 'ギャラリー台座',
    },
    group: 'editorial',
    thumb: 'plinth',
  },
  {
    id: 'lockup-cinema-credit',
    nameZh: '影展片头铭',
    nameEn: 'Cinema Credit',
    names: {
      'zh-CN': '影展片头铭',
      'zh-TW': '影展片頭銘',
      en: 'Cinema Credit',
      ja: 'シネマクレジット',
    },
    group: 'editorial',
    thumb: 'cinema',
  },
  {
    id: 'lockup-asymmetric-folio',
    nameZh: '非对称对开',
    nameEn: 'Asymmetric Folio',
    names: {
      'zh-CN': '非对称对开',
      'zh-TW': '非對稱對開',
      en: 'Asymmetric Folio',
      ja: '非対称フォリオ',
    },
    group: 'editorial',
    thumb: 'asym',
  },
  {
    id: 'lockup-editorial-mast',
    nameZh: '刊头中轴',
    nameEn: 'Editorial Mast',
    names: {
      'zh-CN': '刊头中轴',
      'zh-TW': '刊頭中軸',
      en: 'Editorial Mast',
      ja: 'マストヘッド中軸',
    },
    group: 'editorial',
    thumb: 'mast',
  },

  // Group 3: 强张力海报 (12)
  {
    id: 'lockup-duotone-stroke',
    nameZh: '双色描边字',
    nameEn: 'Duotone Stroke',
    names: {
      'zh-CN': '双色描边字',
      'zh-TW': '雙色描邊字',
      en: 'Duotone Stroke',
      ja: '二色アウトライン',
    },
    group: 'poster',
    thumb: 'stroke',
  },
  {
    id: 'lockup-superscript-index',
    nameZh: '上标序号海报',
    nameEn: 'Superscript Index',
    names: {
      'zh-CN': '上标序号海报',
      'zh-TW': '上標序號海報',
      en: 'Superscript Index',
      ja: '上付き番号ポスター',
    },
    group: 'poster',
    thumb: 'super',
  },
  {
    id: 'lockup-diagonal-balance',
    nameZh: '对角张力',
    nameEn: 'Diagonal Balance',
    names: {
      'zh-CN': '对角张力',
      'zh-TW': '對角張力',
      en: 'Diagonal Balance',
      ja: '対角バランス',
    },
    group: 'poster',
    thumb: 'diag',
  },
  {
    id: 'lockup-band-backdrop',
    nameZh: '色带衬背',
    nameEn: 'Band Backdrop',
    names: {
      'zh-CN': '色带衬背',
      'zh-TW': '色帶襯背',
      en: 'Band Backdrop',
      ja: 'カラー帯背景',
    },
    group: 'poster',
    thumb: 'backdrop',
  },
  {
    id: 'lockup-giant-scale-clash',
    nameZh: '6:1 巨字反差',
    nameEn: 'Giant Scale Clash',
    names: {
      'zh-CN': '6:1 巨字反差',
      'zh-TW': '6:1 巨字反差',
      en: 'Giant Scale Clash',
      ja: '6:1 ジャイアント対比',
    },
    group: 'poster',
    thumb: 'giant',
  },
  {
    id: 'lockup-kinetic-cascade',
    nameZh: '阶梯瀑布字',
    nameEn: 'Kinetic Cascade',
    names: {
      'zh-CN': '阶梯瀑布字',
      'zh-TW': '階梯瀑布字',
      en: 'Kinetic Cascade',
      ja: '段階カスケード',
    },
    group: 'poster',
    thumb: 'cascade',
  },
  {
    id: 'lockup-right-flush-monograph',
    nameZh: '右齐专著',
    nameEn: 'Right-Flush Monograph',
    names: {
      'zh-CN': '右齐专著',
      'zh-TW': '右齊專著',
      en: 'Right-Flush Monograph',
      ja: '右揃えモノグラフ',
    },
    group: 'poster',
    thumb: 'right-flush',
  },
  {
    id: 'lockup-crosshair-folio',
    nameZh: '十字四象限',
    nameEn: 'Crosshair Folio',
    names: {
      'zh-CN': '十字四象限',
      'zh-TW': '十字四象限',
      en: 'Crosshair Folio',
      ja: 'クロスヘア四象限',
    },
    group: 'poster',
    thumb: 'crosshair',
  },
  {
    id: 'lockup-inverted-slab',
    nameZh: '反色展牌',
    nameEn: 'Inverted Slab',
    names: {
      'zh-CN': '反色展牌',
      'zh-TW': '反色展牌',
      en: 'Inverted Slab',
      ja: '反転スラブ',
    },
    group: 'poster',
    thumb: 'inverted',
  },
  {
    id: 'lockup-split-folio-serif',
    nameZh: '衬线分栏大字',
    nameEn: 'Split Folio Serif',
    names: {
      'zh-CN': '衬线分栏大字',
      'zh-TW': '襯線分欄大字',
      en: 'Split Folio Serif',
      ja: 'セリフ分割大見出し',
    },
    group: 'poster',
    thumb: 'split-serif',
  },
  {
    id: 'lockup-floating-index-tag',
    nameZh: '悬浮索引标牌',
    nameEn: 'Floating Index Tag',
    names: {
      'zh-CN': '悬浮索引标牌',
      'zh-TW': '懸浮索引標牌',
      en: 'Floating Index Tag',
      ja: 'フローティング索引タグ',
    },
    group: 'poster',
    thumb: 'float-tag',
  },
  {
    id: 'lockup-kunsthalle-poster',
    nameZh: '美术馆海报',
    nameEn: 'Kunsthalle Poster',
    names: {
      'zh-CN': '美术馆海报',
      'zh-TW': '美術館海報',
      en: 'Kunsthalle Poster',
      ja: '美術館ポスター',
    },
    group: 'poster',
    thumb: 'kunsthalle',
  },

  // Group 4: 编目展签 (3)
  {
    id: 'lockup-ledger-sheet',
    nameZh: '账本横线表',
    nameEn: 'Ledger Sheet',
    names: {
      'zh-CN': '账本横线表',
      'zh-TW': '帳本橫線表',
      en: 'Ledger Sheet',
      ja: '台帳罫線表',
    },
    group: 'catalog',
    thumb: 'ledger',
  },
  {
    id: 'lockup-bookplate-hanging',
    nameZh: '藏书票垂签',
    nameEn: 'Bookplate Hanging',
    names: {
      'zh-CN': '藏书票垂签',
      'zh-TW': '藏書票垂籤',
      en: 'Bookplate Hanging',
      ja: '蔵書票タグ',
    },
    group: 'catalog',
    thumb: 'bookplate',
  },
  {
    id: 'lockup-widescreen-split',
    nameZh: '宽银幕双栏签',
    nameEn: 'Widescreen Split',
    names: {
      'zh-CN': '宽银幕双栏签',
      'zh-TW': '寬銀幕雙欄籤',
      en: 'Widescreen Split',
      ja: 'ワイドスクリーン二段組',
    },
    group: 'catalog',
    thumb: 'widescreen',
  },
];

export const PRESET_BY_ID: ReadonlyMap<string, HeadingPresetMeta> = new Map(
  HEADING_PRESETS.map((preset) => [preset.id, preset] as const),
);

const INK = 'var(--psb-text)';
const MUTED = 'var(--psb-text-subtle)';
const GOLD = 'var(--psb-accent)';
const LINE = 'var(--psb-line-strong)';

function renderThumbGeometry(thumb: string): ReactElement {
  switch (thumb) {
    case 'sub-clean':
      return (
        <>
          <rect x="8" y="18" width="44" height="5" rx="1" fill={INK} />
          <rect x="8" y="27" width="68" height="3" rx="1" fill={MUTED} />
        </>
      );
    case 'sec-tag':
      return (
        <>
          <line x1="8" y1="22" x2="24" y2="22" stroke={GOLD} strokeWidth="1.5" />
          <rect x="29" y="19" width="42" height="5" rx="1" fill={INK} />
        </>
      );
    case 'micro-foot':
      return (
        <>
          <rect x="8" y="20" width="20" height="4" rx="1" fill={GOLD} />
          <rect x="34" y="20" width="54" height="4" rx="1" fill={MUTED} />
        </>
      );
    case 'stair':
      return (
        <>
          <rect x="8" y="11" width="22" height="3" rx="1" fill={GOLD} />
          <rect x="16" y="18" width="44" height="6" rx="1" fill={INK} />
          <rect x="28" y="28" width="50" height="3" rx="1" fill={MUTED} />
        </>
      );
    case 'capsule':
      return (
        <>
          <rect
            x="8"
            y="13"
            width="28"
            height="9"
            rx="4.5"
            fill="none"
            stroke={GOLD}
            strokeWidth="1"
          />
          <line x1="40" y1="17.5" x2="96" y2="17.5" stroke={LINE} strokeWidth="1" />
          <rect x="8" y="27" width="54" height="6" rx="1" fill={INK} />
        </>
      );
    case 'baseline':
      return (
        <>
          <rect x="8" y="16" width="42" height="9" rx="1" fill={INK} />
          <rect x="56" y="20" width="40" height="4" rx="1" fill={MUTED} />
          <line x1="8" y1="30" x2="96" y2="30" stroke={LINE} strokeWidth="1" />
        </>
      );
    case 'stagger':
      return (
        <>
          <rect x="8" y="10" width="40" height="6" rx="1" fill={INK} />
          <rect x="30" y="20" width="54" height="6" rx="1" fill={GOLD} />
          <rect x="30" y="30" width="42" height="3" rx="1" fill={MUTED} />
        </>
      );
    case 'split':
      return (
        <>
          <rect x="8" y="14" width="38" height="9" rx="1" fill={INK} />
          <line x1="52" y1="12" x2="52" y2="34" stroke={LINE} strokeWidth="1" />
          <rect x="58" y="14" width="38" height="3" rx="1" fill={GOLD} />
          <rect x="58" y="21" width="34" height="3" rx="1" fill={MUTED} />
        </>
      );
    case 'watermark':
      return (
        <>
          <rect x="16" y="8" width="72" height="24" rx="2" fill="var(--psb-accent-dim)" />
          <rect x="10" y="17" width="54" height="8" rx="1" fill={INK} />
          <rect x="10" y="28" width="36" height="3" rx="1" fill={GOLD} />
        </>
      );
    case 'index-rail':
      return (
        <>
          <line x1="18" y1="8" x2="18" y2="36" stroke={GOLD} strokeWidth="1.5" />
          <rect x="8" y="12" width="6" height="6" rx="1" fill={GOLD} />
          <rect x="24" y="13" width="52" height="7" rx="1" fill={INK} />
          <rect x="24" y="24" width="64" height="3" rx="1" fill={MUTED} />
        </>
      );
    case 'monograph':
      return (
        <>
          <rect x="28" y="10" width="48" height="3" rx="1" fill={GOLD} />
          <rect x="18" y="17" width="68" height="8" rx="1" fill={INK} />
          <line x1="34" y1="29" x2="70" y2="29" stroke={LINE} strokeWidth="1" />
        </>
      );
    case 'band':
      return (
        <>
          <rect
            x="6"
            y="12"
            width="92"
            height="20"
            rx="1"
            fill="var(--psb-hover-subtle)"
            stroke={LINE}
          />
          <rect x="12" y="17" width="46" height="6" rx="1" fill={INK} />
          <rect x="68" y="19" width="24" height="4" rx="1" fill={GOLD} />
        </>
      );
    case 'plinth':
      return (
        <>
          <rect x="10" y="11" width="48" height="7" rx="1" fill={INK} />
          <line x1="8" y1="24" x2="96" y2="24" stroke={GOLD} strokeWidth="1.5" />
          <rect x="10" y="28" width="36" height="3" rx="1" fill={MUTED} />
        </>
      );
    case 'cinema':
      return (
        <>
          <rect x="24" y="11" width="56" height="3" rx="1" fill={MUTED} />
          <rect x="14" y="18" width="76" height="7" rx="1" fill={INK} />
          <rect x="34" y="29" width="36" height="3" rx="1" fill={GOLD} />
        </>
      );
    case 'asym':
      return (
        <>
          <rect x="8" y="11" width="46" height="8" rx="1" fill={INK} />
          <rect x="54" y="24" width="42" height="6" rx="1" fill={GOLD} />
        </>
      );
    case 'mast':
      return (
        <>
          <line x1="8" y1="10" x2="96" y2="10" stroke={LINE} />
          <rect x="22" y="15" width="60" height="8" rx="1" fill={INK} />
          <line x1="8" y1="28" x2="96" y2="28" stroke={LINE} />
          <rect x="38" y="31" width="28" height="3" rx="1" fill={GOLD} />
        </>
      );
    case 'stroke':
      return (
        <>
          <rect x="8" y="11" width="50" height="10" rx="1" fill={INK} />
          <rect
            x="22"
            y="24"
            width="60"
            height="10"
            rx="1"
            fill="none"
            stroke={GOLD}
            strokeWidth="1.4"
          />
        </>
      );
    case 'super':
      return (
        <>
          <rect x="8" y="10" width="12" height="7" rx="1" fill={GOLD} />
          <rect x="23" y="14" width="66" height="13" rx="1" fill={INK} />
          <rect x="23" y="30" width="42" height="3" rx="1" fill={MUTED} />
        </>
      );
    case 'diag':
      return (
        <>
          <rect x="8" y="9" width="44" height="9" rx="1" fill={INK} />
          <rect x="52" y="24" width="44" height="9" rx="1" fill={GOLD} />
        </>
      );
    case 'backdrop':
      return (
        <>
          <rect x="6" y="16" width="92" height="14" rx="1" fill="var(--psb-accent-dim)" />
          <rect x="14" y="12" width="62" height="12" rx="1" fill={INK} />
        </>
      );
    case 'giant':
      return (
        <>
          <rect x="8" y="7" width="84" height="18" rx="1" fill={INK} />
          <rect x="8" y="29" width="28" height="4" rx="1" fill={GOLD} />
        </>
      );
    case 'cascade':
      return (
        <>
          <rect x="8" y="8" width="36" height="6" rx="1" fill={INK} />
          <rect x="22" y="17" width="44" height="6" rx="1" fill={INK} />
          <rect x="38" y="26" width="50" height="6" rx="1" fill={GOLD} />
        </>
      );
    case 'right-flush':
      return (
        <>
          <rect x="44" y="10" width="52" height="4" rx="1" fill={GOLD} />
          <rect x="24" y="17" width="72" height="9" rx="1" fill={INK} />
          <rect x="52" y="30" width="44" height="3" rx="1" fill={MUTED} />
        </>
      );
    case 'crosshair':
      return (
        <>
          <line x1="52" y1="6" x2="52" y2="38" stroke={LINE} />
          <line x1="6" y1="22" x2="98" y2="22" stroke={LINE} />
          <rect x="12" y="11" width="32" height="6" rx="1" fill={INK} />
          <rect x="58" y="26" width="32" height="6" rx="1" fill={GOLD} />
        </>
      );
    case 'inverted':
      return (
        <>
          <rect x="6" y="8" width="92" height="28" rx="2" fill="var(--psb-accent-solid)" />
          <rect x="14" y="15" width="54" height="8" rx="1" fill="var(--psb-accent-ink)" />
          <rect
            x="14"
            y="26"
            width="32"
            height="3"
            rx="1"
            fill="var(--psb-accent-ink)"
            fillOpacity={0.85}
          />
        </>
      );
    case 'split-serif':
      return (
        <>
          <rect x="8" y="10" width="42" height="14" rx="1" fill={INK} />
          <rect x="56" y="12" width="40" height="4" rx="1" fill={GOLD} />
          <rect x="56" y="20" width="34" height="4" rx="1" fill={MUTED} />
        </>
      );
    case 'float-tag':
      return (
        <>
          <rect x="68" y="8" width="28" height="9" rx="1" fill={GOLD} />
          <rect x="8" y="18" width="66" height="10" rx="1" fill={INK} />
          <rect x="8" y="31" width="40" height="3" rx="1" fill={MUTED} />
        </>
      );
    case 'kunsthalle':
      return (
        <>
          <rect x="8" y="7" width="24" height="3" rx="1" fill={GOLD} />
          <rect x="8" y="13" width="88" height="14" rx="1" fill={INK} />
          <line x1="8" y1="32" x2="96" y2="32" stroke={LINE} />
        </>
      );
    case 'ledger':
      return (
        <>
          <line x1="8" y1="10" x2="96" y2="10" stroke={LINE} />
          <rect x="8" y="13" width="46" height="6" rx="1" fill={INK} />
          <line x1="8" y1="23" x2="96" y2="23" stroke={LINE} />
          <rect x="8" y="26" width="26" height="4" rx="1" fill={GOLD} />
          <rect x="62" y="26" width="34" height="4" rx="1" fill={MUTED} />
          <line x1="8" y1="34" x2="96" y2="34" stroke={LINE} />
        </>
      );
    case 'bookplate':
      return (
        <>
          <rect
            x="26"
            y="6"
            width="52"
            height="30"
            rx="1"
            fill="none"
            stroke={GOLD}
            strokeWidth="1.2"
          />
          <rect x="34" y="14" width="36" height="6" rx="1" fill={INK} />
          <rect x="38" y="24" width="28" height="3" rx="1" fill={MUTED} />
        </>
      );
    case 'widescreen':
      return (
        <>
          <rect x="8" y="14" width="24" height="4" rx="1" fill={GOLD} />
          <rect x="36" y="13" width="42" height="8" rx="1" fill={INK} />
          <rect x="82" y="15" width="14" height="4" rx="1" fill={MUTED} />
          <line x1="8" y1="28" x2="96" y2="28" stroke={LINE} />
        </>
      );
    case 'editorial':
    default:
      return (
        <>
          <rect x="8" y="10" width="16" height="3" rx="1" fill={GOLD} />
          <rect x="8" y="17" width="52" height="7" rx="1" fill={INK} />
          <rect x="8" y="28" width="70" height="3" rx="1" fill={MUTED} />
        </>
      );
  }
}

export function renderHeadingThumbnailSvg(presetIdOrThumb: string): ReactElement {
  const preset = PRESET_BY_ID.get(presetIdOrThumb);
  const thumb = preset?.thumb ?? presetIdOrThumb;
  return (
    <svg viewBox="0 0 104 44" width="104" height="44" fill="none" aria-hidden="true">
      {renderThumbGeometry(thumb)}
    </svg>
  );
}

export function headingPresetName(id: string, locale: string): string {
  const preset = PRESET_BY_ID.get(id);
  if (preset === undefined) return id;
  return pickText(preset.names, resolveLocale(locale));
}
